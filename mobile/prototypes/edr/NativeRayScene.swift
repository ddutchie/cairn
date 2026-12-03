import Foundation
import Metal

/// Hardware ray tracing over the native scene, for reflections and water foam.
///
/// One primitive acceleration structure per terrain chunk and per resident mesh
/// (built once, when it arrives), one for the dynamic triangles (rebuilt each
/// frame), and an instance structure over all of them (rebuilt each frame, with
/// each mesh instance's transform). A parallel material table, indexed by the
/// hit's instance id, points each instance at its own triangle records, so a hit
/// reads its colour, emission and lighting flags straight from the buffers the
/// raster passes draw.
@MainActor
final class NativeRayScene {
    /// Bytes per material entry: rows (3 × float4), records address, stride, kind, style (float4).
    static let materialStride = 80
    private static let descriptorStride = MemoryLayout<MTLAccelerationStructureInstanceDescriptor>.stride

    private struct Built { let structure: MTLAccelerationStructure; let records: MTLBuffer; let stride: Int }
    private struct Slot {
        var positions: MTLBuffer?
        var dynamic: MTLAccelerationStructure?
        var dynamicScratch: MTLBuffer?
        var descriptors: MTLBuffer?
        var materials: MTLBuffer?
        var top: MTLAccelerationStructure?
        var topScratch: MTLBuffer?
    }

    private let device: MTLDevice
    private let extract: MTLComputePipelineState
    private var statics: [ObjectIdentifier: Built] = [:]
    private var slots = [Slot](repeating: Slot(), count: 3)
    private(set) var top: MTLAccelerationStructure?
    private(set) var materials: MTLBuffer?
    /// Everything the instance structure and material table reference; the scene pass makes it resident.
    private(set) var resident: [MTLResource] = []
    private(set) var instanceCount = 0
    private(set) var builtThisFrame = 0

    init(device: MTLDevice, library: MTLLibrary) throws {
        guard let function = library.makeFunction(name: "nativeExtractPositions") else {
            throw NSError(domain: "NativeRayScene", code: 1)
        }
        self.device = device
        extract = try device.makeComputePipelineState(function: function)
    }

    struct Source { let buffer: MTLBuffer; let triangles: Int; let stride: Int }

    /// Builds what is new and the per-frame structures into `command`, before the scene pass.
    func update(_ command: MTLCommandBuffer, slot slotIndex: Int, terrain: [Source], meshes: [Int: Source],
                dynamic: Source?, instances: MTLBuffer?, batches: [Int], instanceCount meshInstances: Int) {
        builtThisFrame = 0
        var slot = slots[slotIndex]
        defer { slots[slotIndex] = slot }

        // Primitive structures that don't exist yet: new terrain chunks and meshes.
        var live = Set<ObjectIdentifier>()
        var pending: [(Source, MTLBuffer, MTLAccelerationStructure, MTLBuffer, MTLPrimitiveAccelerationStructureDescriptor)] = []
        func ensure(_ source: Source) {
            let key = ObjectIdentifier(source.buffer)
            live.insert(key)
            guard statics[key] == nil, source.triangles > 0,
                  let positions = device.makeBuffer(length: source.triangles * 36, options: .storageModePrivate) else { return }
            let descriptor = Self.primitive(positions, triangles: source.triangles, fast: false)
            let sizes = device.accelerationStructureSizes(descriptor: descriptor)
            guard let structure = device.makeAccelerationStructure(size: sizes.accelerationStructureSize),
                  let scratch = device.makeBuffer(length: max(sizes.buildScratchBufferSize, 16), options: .storageModePrivate) else { return }
            statics[key] = Built(structure: structure, records: source.buffer, stride: source.stride)
            pending.append((source, positions, structure, scratch, descriptor))
        }
        for source in terrain { ensure(source) }
        for source in meshes.values { ensure(source) }
        statics = statics.filter { live.contains($0.key) }

        // The dynamic triangles: same path, into this slot's reusable buffers.
        var dynamicBuilt: Built?
        if let dynamic, dynamic.triangles > 0 {
            if (slot.positions?.length ?? 0) < dynamic.triangles * 36 {
                slot.positions = device.makeBuffer(length: dynamic.triangles * 36 * 3 / 2, options: .storageModePrivate)
            }
            if let positions = slot.positions {
                let descriptor = Self.primitive(positions, triangles: dynamic.triangles, fast: true)
                let sizes = device.accelerationStructureSizes(descriptor: descriptor)
                if (slot.dynamic?.size ?? 0) < sizes.accelerationStructureSize {
                    slot.dynamic = device.makeAccelerationStructure(size: sizes.accelerationStructureSize * 3 / 2)
                }
                if (slot.dynamicScratch?.length ?? 0) < sizes.buildScratchBufferSize {
                    slot.dynamicScratch = device.makeBuffer(length: max(sizes.buildScratchBufferSize * 3 / 2, 16), options: .storageModePrivate)
                }
                if let structure = slot.dynamic, let scratch = slot.dynamicScratch {
                    pending.append((dynamic, positions, structure, scratch, descriptor))
                    dynamicBuilt = Built(structure: structure, records: dynamic.buffer, stride: dynamic.stride)
                }
            }
        }

        if !pending.isEmpty {
            guard let compute = command.makeComputeCommandEncoder() else { return }
            compute.setComputePipelineState(extract)
            for (source, positions, _, _, _) in pending {
                compute.setBuffer(source.buffer, offset: 0, index: 0)
                compute.setBuffer(positions, offset: 0, index: 1)
                var params = SIMD2<UInt32>(UInt32(source.stride), UInt32(source.triangles))
                compute.setBytes(&params, length: MemoryLayout<SIMD2<UInt32>>.size, index: 2)
                compute.dispatchThreads(MTLSize(width: source.triangles, height: 1, depth: 1),
                                        threadsPerThreadgroup: MTLSize(width: 64, height: 1, depth: 1))
            }
            compute.endEncoding()
            guard let builder = command.makeAccelerationStructureCommandEncoder() else { return }
            for (_, _, structure, scratch, descriptor) in pending {
                builder.build(accelerationStructure: structure, descriptor: descriptor,
                              scratchBuffer: scratch, scratchBufferOffset: 0)
            }
            builder.endEncoding()
            builtThisFrame = pending.count
        }

        // Instances: terrain and dynamic triangles in place, each mesh instance with its transform.
        var structures: [MTLAccelerationStructure] = []
        var structureIndex: [ObjectIdentifier: UInt32] = [:]
        var entries: [(UInt32, [Float], Built, UInt32, SIMD4<Float>)] = []
        let identity: [Float] = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]
        func index(of built: Built) -> UInt32 {
            let key = ObjectIdentifier(built.structure)
            if let found = structureIndex[key] { return found }
            let next = UInt32(structures.count)
            structures.append(built.structure)
            structureIndex[key] = next
            return next
        }
        for source in terrain {
            guard let built = statics[ObjectIdentifier(source.buffer)] else { continue }
            entries.append((index(of: built), identity, built, 0, .zero))
        }
        if let dynamicBuilt { entries.append((index(of: dynamicBuilt), identity, dynamicBuilt, 0, .zero)) }
        if let instances, batches.count.isMultiple(of: 3) {
            let floats = instances.contents().assumingMemoryBound(to: Float.self)
            for i in stride(from: 0, to: batches.count, by: 3) {
                let first = batches[i + 1], count = batches[i + 2]
                guard let mesh = meshes[batches[i]], let built = statics[ObjectIdentifier(mesh.buffer)],
                      first >= 0, count > 0, first + count <= meshInstances else { continue }
                let structure = index(of: built)
                for k in first..<(first + count) {
                    let t = floats + k * 24
                    // Kind 2: the raster bends this instance (sway), so its traced copy sits off the drawn surface.
                    let sways = t[16] != 0 || t[17] != 0 || t[18] != 0
                    entries.append((structure, (0..<12).map { t[$0] }, built, sways ? 2 : 1, SIMD4(t[12], t[13], t[14], t[15])))
                }
            }
        }
        instanceCount = entries.count
        guard !entries.isEmpty else { top = nil; materials = nil; resident = []; return }

        let descriptorBytes = entries.count * Self.descriptorStride
        if (slot.descriptors?.length ?? 0) < descriptorBytes {
            slot.descriptors = device.makeBuffer(length: descriptorBytes * 3 / 2, options: .storageModeShared)
        }
        if (slot.materials?.length ?? 0) < entries.count * Self.materialStride {
            slot.materials = device.makeBuffer(length: entries.count * Self.materialStride * 3 / 2, options: .storageModeShared)
        }
        guard let descriptors = slot.descriptors, let table = slot.materials else { return }
        var records: [ObjectIdentifier: MTLBuffer] = [:]
        for (i, entry) in entries.enumerated() {
            let (structure, rows, built, kind, style) = entry
            records[ObjectIdentifier(built.records)] = built.records
            // MTLAccelerationStructureInstanceDescriptor: a column-major 4×3 transform, then
            // options, mask, intersection function table offset and structure index.
            let d = descriptors.contents().advanced(by: i * Self.descriptorStride)
            let m = d.assumingMemoryBound(to: Float.self)
            for column in 0..<4 { for row in 0..<3 { m[column * 3 + row] = rows[row * 4 + column] } }
            let words = d.advanced(by: 48).assumingMemoryBound(to: UInt32.self)
            words[0] = MTLAccelerationStructureInstanceOptions([.opaque, .disableTriangleCulling]).rawValue
            words[1] = 0xFF
            words[2] = 0
            words[3] = structure
            let e = table.contents().advanced(by: i * Self.materialStride)
            let f = e.assumingMemoryBound(to: Float.self)
            for j in 0..<12 { f[j] = rows[j] }
            e.advanced(by: 48).storeBytes(of: built.records.gpuAddress, as: UInt64.self)
            e.advanced(by: 56).storeBytes(of: UInt32(built.stride), as: UInt32.self)
            e.advanced(by: 60).storeBytes(of: kind, as: UInt32.self)
            e.advanced(by: 64).storeBytes(of: style, as: SIMD4<Float>.self)
        }

        let instanced = MTLInstanceAccelerationStructureDescriptor()
        instanced.instanceDescriptorBuffer = descriptors
        instanced.instanceDescriptorStride = Self.descriptorStride
        instanced.instanceCount = entries.count
        instanced.instancedAccelerationStructures = structures
        instanced.usage = .preferFastBuild
        let sizes = device.accelerationStructureSizes(descriptor: instanced)
        if (slot.top?.size ?? 0) < sizes.accelerationStructureSize {
            slot.top = device.makeAccelerationStructure(size: sizes.accelerationStructureSize * 3 / 2)
        }
        if (slot.topScratch?.length ?? 0) < sizes.buildScratchBufferSize {
            slot.topScratch = device.makeBuffer(length: max(sizes.buildScratchBufferSize * 3 / 2, 16), options: .storageModePrivate)
        }
        guard let topStructure = slot.top, let scratch = slot.topScratch,
              let builder = command.makeAccelerationStructureCommandEncoder() else { return }
        builder.build(accelerationStructure: topStructure, descriptor: instanced, scratchBuffer: scratch, scratchBufferOffset: 0)
        builder.endEncoding()
        top = topStructure
        materials = table
        resident = structures as [MTLResource] + Array(records.values) as [MTLResource]
    }

    private static func primitive(_ positions: MTLBuffer, triangles: Int, fast: Bool) -> MTLPrimitiveAccelerationStructureDescriptor {
        let geometry = MTLAccelerationStructureTriangleGeometryDescriptor()
        geometry.vertexBuffer = positions
        geometry.vertexStride = 12
        geometry.vertexFormat = .float3
        geometry.triangleCount = triangles
        geometry.opaque = true
        let descriptor = MTLPrimitiveAccelerationStructureDescriptor()
        descriptor.geometryDescriptors = [geometry]
        if fast { descriptor.usage = .preferFastBuild }
        return descriptor
    }
}
