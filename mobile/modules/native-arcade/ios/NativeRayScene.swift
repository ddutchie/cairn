import Foundation
import Metal

/// Hardware ray tracing over the native scene: reflections, foam, AO, GI and shadows.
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
    /// Only sway-bend instances within this world radius of the camera focus; distant trees trace unbent (kind 2).
    private static let bentRadiusSq: Float = 260 * 260

    private struct Built { var structure: MTLAccelerationStructure; let records: MTLBuffer; let stride: Int }
    private final class PendingCompact: @unchecked Sendable {
        let key: ObjectIdentifier
        let source: MTLAccelerationStructure
        let sizeBuffer: MTLBuffer
        var ready = false
        var compacted: MTLAccelerationStructure?
        var done = false
        init(key: ObjectIdentifier, source: MTLAccelerationStructure, sizeBuffer: MTLBuffer) {
            self.key = key
            self.source = source
            self.sizeBuffer = sizeBuffer
        }
    }
    private final class CompactAttempt: @unchecked Sendable {
        let pc: PendingCompact
        let compact: MTLAccelerationStructure
        init(pc: PendingCompact, compact: MTLAccelerationStructure) {
            self.pc = pc
            self.compact = compact
        }
    }
    private enum TransformSource {
        case identity
        case instance(Int)
    }
    private struct Entry {
        let structure: UInt32
        let place: TransformSource
        let rows: TransformSource
        let built: Built
        let kind: UInt32
        let style: SIMD4<Float>
    }
    private struct BentMaterial {
        let instanceIndex: Int
        let built: Built
        let style: SIMD4<Float>
    }
    private struct Slot {
        var positions: MTLBuffer?
        var dynamic: MTLAccelerationStructure?
        var dynamicScratch: MTLBuffer?
        var descriptors: MTLBuffer?
        var materials: MTLBuffer?
        var top: MTLAccelerationStructure?
        var topScratch: MTLBuffer?
    }

    /// All swaying instances, bent in world space, as one structure with a geometry per instance:
    /// rebuilt when the set of instances changes shape, refit otherwise.
    private struct BentSlot {
        var positions: MTLBuffer?
        var structure: MTLAccelerationStructure?
        var scratch: MTLBuffer?
        var layout: [Int] = []
    }

    private let device: MTLDevice
    private let extract: MTLComputePipelineState
    private let bend: MTLComputePipelineState
    private var bentSlots = [BentSlot](repeating: BentSlot(), count: 3)
    private var statics: [ObjectIdentifier: Built] = [:]
    private var pendingCompactions: [PendingCompact] = []
    private var slots = [Slot](repeating: Slot(), count: 3)
    private(set) var top: MTLAccelerationStructure?
    private(set) var materials: MTLBuffer?
    /// Everything the instance structure and material table reference; the scene pass makes it resident.
    private(set) var resident: [MTLResource] = []
    private(set) var instanceCount = 0
    private(set) var builtThisFrame = 0
    /// Swaying instances traced bent this frame.
    private(set) var bentCount = 0
    var timers: NativeGPUTimers?
    /// Frames since the last report that rebuilt the bent structure instead of refitting it.
    var bentRebuilds = 0
    /// `--no-rt-bend`: trace swaying instances unbent (kind 2), as before.
    private let allowBend = !ProcessInfo.processInfo.arguments.contains("--no-rt-bend")
    /// Set per frame by the quality tier.
    var bendSwaying = true
    private var bendOn: Bool { allowBend && bendSwaying }

    init(device: MTLDevice, library: MTLLibrary) throws {
        guard let function = library.makeFunction(name: "nativeExtractPositions"),
              let bent = library.makeFunction(name: "nativeExtractBent") else {
            throw NSError(domain: "NativeRayScene", code: 1)
        }
        self.device = device
        extract = try device.makeComputePipelineState(function: function)
        bend = try device.makeComputePipelineState(function: bent)
    }

    struct Source { let buffer: MTLBuffer; let triangles: Int; let stride: Int }

    /// Builds what is new and the per-frame structures into `command`, before the scene pass.
    func update(_ command: MTLCommandBuffer, slot slotIndex: Int, terrain: [Source], meshes: [Int: Source],
                dynamic: Source?, instances: MTLBuffer?, batches: [Int], instanceCount meshInstances: Int,
                focus: SIMD2<Float>? = nil) {
        builtThisFrame = 0
        var slot = slots[slotIndex]
        defer { slots[slotIndex] = slot }

        // Primitive structures that don't exist yet: new terrain chunks and meshes.
        var live = Set<ObjectIdentifier>()
        var pending: [(Source, MTLBuffer, MTLAccelerationStructure, MTLBuffer, MTLPrimitiveAccelerationStructureDescriptor, PendingCompact?)] = []
        var newCompactions: [PendingCompact] = []
        func ensure(_ source: Source) {
            let key = ObjectIdentifier(source.buffer)
            live.insert(key)
            guard statics[key] == nil, source.triangles > 0,
                  let positions = device.makeBuffer(length: source.triangles * 36, options: .storageModePrivate) else { return }
            let descriptor = Self.primitive(positions, triangles: source.triangles, fast: false)
            let sizes = device.accelerationStructureSizes(descriptor: descriptor)
            guard let structure = device.makeAccelerationStructure(size: sizes.accelerationStructureSize),
                  let scratch = device.makeBuffer(length: max(sizes.buildScratchBufferSize, 16), options: .storageModePrivate) else { return }
            let compact: PendingCompact?
            if let sizeBuf = device.makeBuffer(length: MemoryLayout<UInt32>.size, options: .storageModeShared) {
                sizeBuf.contents().storeBytes(of: UInt32(0), as: UInt32.self)
                let pc = PendingCompact(key: key, source: structure, sizeBuffer: sizeBuf)
                newCompactions.append(pc)
                compact = pc
            } else {
                compact = nil
            }
            statics[key] = Built(structure: structure, records: source.buffer, stride: source.stride)
            pending.append((source, positions, structure, scratch, descriptor, compact))
        }
        for source in terrain { ensure(source) }
        for source in meshes.values { ensure(source) }
        statics = statics.filter { live.contains($0.key) }
        if !newCompactions.isEmpty {
            pendingCompactions.append(contentsOf: newCompactions)
            let batchToMark = newCompactions
            command.addCompletedHandler { _ in
                Task { @MainActor in
                    for pc in batchToMark { pc.ready = true }
                }
            }
        }
        // Apply completed compactions and gather static BLASes whose build finished on a prior frame.
        var readyToCompact: [CompactAttempt] = []
        if !pendingCompactions.isEmpty {
            var remaining: [PendingCompact] = []
            for pc in pendingCompactions {
                guard live.contains(pc.key) else { continue }
                if pc.done {
                    if let compact = pc.compacted, statics[pc.key]?.structure === pc.source {
                        statics[pc.key]?.structure = compact
                    }
                    continue
                }
                if !pc.ready {
                    remaining.append(pc)
                    continue
                }
                let compactedSize = Int(pc.sizeBuffer.contents().load(as: UInt32.self))
                if compactedSize > 0, compactedSize < pc.source.size,
                   let compact = device.makeAccelerationStructure(size: compactedSize) {
                    readyToCompact.append(CompactAttempt(pc: pc, compact: compact))
                    // Keep pending until the compaction command actually commits and finishes.
                    remaining.append(pc)
                }
            }
            pendingCompactions = remaining
        }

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
                    pending.append((dynamic, positions, structure, scratch, descriptor, nil))
                    dynamicBuilt = Built(structure: structure, records: dynamic.buffer, stride: dynamic.stride)
                }
            }
        }

        // Swaying instances within `bentRadiusSq` of the camera focus: trace bent; distant swaying instances trace unbent (kind 2).
        var bentJobs: [(source: Source, instance: Int)] = []
        let instanceFloats = instances?.contents().assumingMemoryBound(to: Float.self)
        func isNearFocus(_ t: UnsafePointer<Float>) -> Bool {
            guard let focus else { return true }
            let dx = t[3] - focus.x, dy = t[7] - focus.y
            return dx * dx + dy * dy <= Self.bentRadiusSq
        }
        if bendOn, let floats = instanceFloats, batches.count.isMultiple(of: 3) {
            for i in stride(from: 0, to: batches.count, by: 3) {
                let first = batches[i + 1], count = batches[i + 2]
                guard let mesh = meshes[batches[i]], statics[ObjectIdentifier(mesh.buffer)] != nil,
                      first >= 0, count > 0, first + count <= meshInstances else { continue }
                for k in first..<(first + count) {
                    let t = floats + k * 24
                    if (t[16] != 0 || t[17] != 0 || t[18] != 0) && isNearFocus(t) { bentJobs.append((mesh, k)) }
                }
            }
        }
        let layout = bentJobs.map { $0.source.triangles }
        let bentTriangles = layout.reduce(0, +)
        var bent = bentSlots[slotIndex]
        defer { bentSlots[slotIndex] = bent }
        var bentDescriptor: MTLPrimitiveAccelerationStructureDescriptor?
        var refitBent = false
        if bentTriangles > 0 {
            if (bent.positions?.length ?? 0) < bentTriangles * 36 {
                bent.positions = device.makeBuffer(length: bentTriangles * 36 * 3 / 2, options: .storageModePrivate)
                bent.layout = []
            }
            if let positions = bent.positions {
                let descriptor = Self.bentPrimitive(positions, layout: layout)
                refitBent = bent.layout == layout && bent.structure != nil
                if !refitBent {
                    let sizes = device.accelerationStructureSizes(descriptor: descriptor)
                    if (bent.structure?.size ?? 0) < sizes.accelerationStructureSize {
                        bent.structure = device.makeAccelerationStructure(size: sizes.accelerationStructureSize * 3 / 2)
                    }
                    let scratchSize = max(sizes.buildScratchBufferSize, sizes.refitScratchBufferSize, 16)
                    if (bent.scratch?.length ?? 0) < scratchSize {
                        bent.scratch = device.makeBuffer(length: scratchSize * 3 / 2, options: .storageModePrivate)
                    }
                }
                if bent.structure != nil && bent.scratch != nil { bentDescriptor = descriptor }
            }
        }
        let bentCount = bentDescriptor == nil ? 0 : bentJobs.count
        self.bentCount = bentCount

        if !pending.isEmpty || bentCount > 0 || !readyToCompact.isEmpty {
            if !pending.isEmpty || bentCount > 0 {
                guard let compute = timers.map({ command.makeComputeCommandEncoder(descriptor: $0.compute("rt extract")) })
                        ?? command.makeComputeCommandEncoder() else { return }
                if bentCount > 0, let instances, let positions = bent.positions {
                    compute.setComputePipelineState(bend)
                    var start = 0
                    for job in bentJobs {
                        compute.setBuffer(job.source.buffer, offset: 0, index: 0)
                        compute.setBuffer(positions, offset: start * 36, index: 1)
                        start += job.source.triangles
                        var params = SIMD2<UInt32>(UInt32(job.source.stride), UInt32(job.source.triangles))
                        compute.setBytes(&params, length: MemoryLayout<SIMD2<UInt32>>.size, index: 2)
                        compute.setBuffer(instances, offset: job.instance * 24 * 4, index: 3)
                        compute.dispatchThreads(MTLSize(width: job.source.triangles, height: 1, depth: 1),
                                                threadsPerThreadgroup: MTLSize(width: 64, height: 1, depth: 1))
                    }
                }
                compute.setComputePipelineState(extract)
                for (source, positions, _, _, _, _) in pending {
                    compute.setBuffer(source.buffer, offset: 0, index: 0)
                    compute.setBuffer(positions, offset: 0, index: 1)
                    var params = SIMD2<UInt32>(UInt32(source.stride), UInt32(source.triangles))
                    compute.setBytes(&params, length: MemoryLayout<SIMD2<UInt32>>.size, index: 2)
                    compute.dispatchThreads(MTLSize(width: source.triangles, height: 1, depth: 1),
                                            threadsPerThreadgroup: MTLSize(width: 64, height: 1, depth: 1))
                }
                compute.endEncoding()
            }
            guard let builder = timers.map({ command.makeAccelerationStructureCommandEncoder(descriptor: $0.structure("rt build")) })
                    ?? command.makeAccelerationStructureCommandEncoder() else { return }
            for (_, _, structure, scratch, descriptor, compact) in pending {
                builder.build(accelerationStructure: structure, descriptor: descriptor,
                              scratchBuffer: scratch, scratchBufferOffset: 0)
                if let compact {
                    builder.writeCompactedSize(accelerationStructure: structure, buffer: compact.sizeBuffer, offset: 0)
                }
            }
            for attempt in readyToCompact {
                builder.copyAndCompact(sourceAccelerationStructure: attempt.pc.source, destinationAccelerationStructure: attempt.compact)
            }
            if !readyToCompact.isEmpty {
                let completedBatch = readyToCompact
                command.addCompletedHandler { _ in
                    Task { @MainActor in
                        for attempt in completedBatch {
                            attempt.pc.compacted = attempt.compact
                            attempt.pc.done = true
                        }
                    }
                }
            }
            if let bentDescriptor, let structure = bent.structure, let scratch = bent.scratch {
                if refitBent {
                    builder.refit(sourceAccelerationStructure: structure, descriptor: bentDescriptor,
                                  destinationAccelerationStructure: nil, scratchBuffer: scratch, scratchBufferOffset: 0)
                } else {
                    builder.build(accelerationStructure: structure, descriptor: bentDescriptor,
                                  scratchBuffer: scratch, scratchBufferOffset: 0)
                    bent.layout = layout
                    bentRebuilds += 1
                }
            }
            builder.endEncoding()
            builtThisFrame = pending.count
        }

        // Instances: terrain and dynamic triangles in place, each mesh instance with its transform (zero per-instance heap allocs).
        var structures: [MTLAccelerationStructure] = []
        var structureIndex: [ObjectIdentifier: UInt32] = [:]
        var entries: [Entry] = []
        entries.reserveCapacity(terrain.count + meshInstances + 2)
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
            entries.append(Entry(structure: index(of: built), place: .identity, rows: .identity, built: built, kind: 0, style: .zero))
        }
        if let dynamicBuilt {
            entries.append(Entry(structure: index(of: dynamicBuilt), place: .identity, rows: .identity, built: dynamicBuilt, kind: 0, style: .zero))
        }
        // Bent instances get no instance of their own: one instance (placed last) covers them all,
        // and a hit's material is at instance_id + geometry_id, so their table rows follow it.
        var bentMaterials: [BentMaterial] = []
        bentMaterials.reserveCapacity(bentCount)
        if let floats = instanceFloats, batches.count.isMultiple(of: 3) {
            for i in stride(from: 0, to: batches.count, by: 3) {
                let first = batches[i + 1], count = batches[i + 2]
                guard let mesh = meshes[batches[i]], let built = statics[ObjectIdentifier(mesh.buffer)],
                      first >= 0, count > 0, first + count <= meshInstances else { continue }
                let structure = index(of: built)
                for k in first..<(first + count) {
                    let t = floats + k * 24
                    let style = SIMD4(t[12], t[13], t[14], t[15])
                    if t[16] != 0 || t[17] != 0 || t[18] != 0 {
                        if bentCount > 0 && isNearFocus(t) {
                            bentMaterials.append(BentMaterial(instanceIndex: k, built: built, style: style))
                        } else {
                            entries.append(Entry(structure: structure, place: .instance(k), rows: .instance(k), built: built, kind: 2, style: style))
                        }
                    } else {
                        entries.append(Entry(structure: structure, place: .instance(k), rows: .instance(k), built: built, kind: 1, style: style))
                    }
                }
            }
        }
        let bentIndex = bentMaterials.isEmpty ? nil : bent.structure.map { structure -> UInt32 in
            let next = UInt32(structures.count)
            structures.append(structure)
            return next
        }
        let instanceTotal = entries.count + (bentIndex == nil ? 0 : 1)
        let tableTotal = entries.count + (bentIndex == nil ? 0 : bentMaterials.count)
        instanceCount = tableTotal
        guard instanceTotal > 0 else { top = nil; materials = nil; resident = []; return }

        let descriptorBytes = instanceTotal * Self.descriptorStride
        if (slot.descriptors?.length ?? 0) < descriptorBytes {
            slot.descriptors = device.makeBuffer(length: descriptorBytes * 3 / 2, options: .storageModeShared)
        }
        if (slot.materials?.length ?? 0) < tableTotal * Self.materialStride {
            slot.materials = device.makeBuffer(length: tableTotal * Self.materialStride * 3 / 2, options: .storageModeShared)
        }
        guard let descriptors = slot.descriptors, let table = slot.materials else { return }
        var records: [ObjectIdentifier: MTLBuffer] = [:]
        if let bentIndex {
            for material in bentMaterials {
                entries.append(Entry(structure: bentIndex, place: .identity, rows: .instance(material.instanceIndex), built: material.built, kind: 1, style: material.style))
            }
        }
        for (i, entry) in entries.enumerated() {
            records[ObjectIdentifier(entry.built.records)] = entry.built.records
            // Table rows past the first bent one belong to the shared bent instance: no descriptor.
            let firstBent = instanceTotal - 1
            let describe = bentIndex == nil || i <= firstBent
            if describe {
                // MTLAccelerationStructureInstanceDescriptor: a column-major 4×3 transform, then
                // options, mask, intersection function table offset and structure index.
                let d = descriptors.contents().advanced(by: i * Self.descriptorStride)
                let m = d.assumingMemoryBound(to: Float.self)
                switch entry.place {
                case .identity:
                    m[0] = 1; m[1] = 0; m[2] = 0
                    m[3] = 0; m[4] = 1; m[5] = 0
                    m[6] = 0; m[7] = 0; m[8] = 1
                    m[9] = 0; m[10] = 0; m[11] = 0
                case .instance(let k):
                    let t = instanceFloats! + k * 24
                    for column in 0..<4 { for row in 0..<3 { m[column * 3 + row] = t[row * 4 + column] } }
                }
                let words = d.advanced(by: 48).assumingMemoryBound(to: UInt32.self)
                words[0] = MTLAccelerationStructureInstanceOptions([.opaque, .disableTriangleCulling]).rawValue
                words[1] = 0xFF
                words[2] = 0
                words[3] = entry.structure
            }
            let e = table.contents().advanced(by: i * Self.materialStride)
            let f = e.assumingMemoryBound(to: Float.self)
            switch entry.rows {
            case .identity:
                f[0] = 1; f[1] = 0; f[2] = 0; f[3] = 0
                f[4] = 0; f[5] = 1; f[6] = 0; f[7] = 0
                f[8] = 0; f[9] = 0; f[10] = 1; f[11] = 0
            case .instance(let k):
                let t = instanceFloats! + k * 24
                for j in 0..<12 { f[j] = t[j] }
            }
            e.advanced(by: 48).storeBytes(of: entry.built.records.gpuAddress, as: UInt64.self)
            e.advanced(by: 56).storeBytes(of: UInt32(entry.built.stride), as: UInt32.self)
            e.advanced(by: 60).storeBytes(of: entry.kind, as: UInt32.self)
            e.advanced(by: 64).storeBytes(of: entry.style, as: SIMD4<Float>.self)
        }

        let instanced = MTLInstanceAccelerationStructureDescriptor()
        instanced.instanceDescriptorBuffer = descriptors
        instanced.instanceDescriptorStride = Self.descriptorStride
        instanced.instanceCount = instanceTotal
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
              let builder = timers.map({ command.makeAccelerationStructureCommandEncoder(descriptor: $0.structure("rt top")) })
                    ?? command.makeAccelerationStructureCommandEncoder() else { return }
        builder.build(accelerationStructure: topStructure, descriptor: instanced, scratchBuffer: scratch, scratchBufferOffset: 0)
        builder.endEncoding()
        top = topStructure
        materials = table
        resident = structures as [MTLResource] + Array(records.values) as [MTLResource]
    }

    private static func bentPrimitive(_ positions: MTLBuffer, layout: [Int]) -> MTLPrimitiveAccelerationStructureDescriptor {
        var start = 0
        let descriptor = MTLPrimitiveAccelerationStructureDescriptor()
        descriptor.geometryDescriptors = layout.map { triangles in
            let geometry = MTLAccelerationStructureTriangleGeometryDescriptor()
            geometry.vertexBuffer = positions
            geometry.vertexBufferOffset = start * 36
            geometry.vertexStride = 12
            geometry.vertexFormat = .float3
            geometry.triangleCount = triangles
            geometry.opaque = true
            start += triangles
            return geometry
        }
        descriptor.usage = [.preferFastBuild, .refit]
        return descriptor
    }

    private static func primitive(_ positions: MTLBuffer, triangles: Int, fast: Bool,
                                  refit: Bool = false) -> MTLPrimitiveAccelerationStructureDescriptor {
        let geometry = MTLAccelerationStructureTriangleGeometryDescriptor()
        geometry.vertexBuffer = positions
        geometry.vertexStride = 12
        geometry.vertexFormat = .float3
        geometry.triangleCount = triangles
        geometry.opaque = true
        let descriptor = MTLPrimitiveAccelerationStructureDescriptor()
        descriptor.geometryDescriptors = [geometry]
        if fast { descriptor.usage = refit ? [.preferFastBuild, .refit] : .preferFastBuild }
        return descriptor
    }
}
