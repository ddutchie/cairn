import Foundation
@preconcurrency import Metal

/// Per-pass GPU time (`--gpu-timers`): each pass's descriptor gets a timestamp at its start and its
/// end (stage-boundary counters, the kind Apple GPUs sample). When a frame completes its samples are
/// resolved, converted to milliseconds, and averaged per pass name until the next report.
@MainActor
final class NativeGPUTimers {
    private static let capacity = 160
    private let device: MTLDevice
    private let buffers: [MTLCounterSampleBuffer]
    private var names: [[String]]
    private var slot = 0
    /// Milliseconds per pass name since the last report.
    private var sums: [String: Double] = [:]
    private var order: [String] = []
    private var frames = 0
    /// The slowest frames since the last report: GPU ms, each pass's ms, and what the frame held.
    private var worst: [(ms: Double, passes: [(String, Double)], note: String)] = []
    private static let worstKept = 5

    init?(device: MTLDevice, slots: Int) {
        guard device.supportsCounterSampling(.atStageBoundary),
              let set = device.counterSets?.first(where: { $0.name == MTLCommonCounterSet.timestamp.rawValue }) else { return nil }
        var made: [MTLCounterSampleBuffer] = []
        for _ in 0..<slots {
            let descriptor = MTLCounterSampleBufferDescriptor()
            descriptor.counterSet = set
            descriptor.sampleCount = Self.capacity
            descriptor.storageMode = .shared
            guard let buffer = try? device.makeCounterSampleBuffer(descriptor: descriptor) else { return nil }
            made.append(buffer)
        }
        self.device = device
        buffers = made
        names = Array(repeating: [], count: slots)
    }

    /// Starts recording a frame into `slot` (the frame's own buffers, reused once it completes).
    func begin(slot: Int) {
        self.slot = slot
        names[slot].removeAll(keepingCapacity: true)
    }

    private func next(_ name: String) -> (MTLCounterSampleBuffer, Int)? {
        let index = names[slot].count * 2
        guard index + 1 < Self.capacity else { return nil }
        names[slot].append(name)
        return (buffers[slot], index)
    }

    func render(_ descriptor: MTLRenderPassDescriptor, _ name: String) {
        guard let (buffer, index) = next(name) else { return }
        let a = descriptor.sampleBufferAttachments[0]!
        a.sampleBuffer = buffer
        a.startOfVertexSampleIndex = index
        a.endOfVertexSampleIndex = MTLCounterDontSample
        a.startOfFragmentSampleIndex = MTLCounterDontSample
        a.endOfFragmentSampleIndex = index + 1
    }

    func compute(_ name: String) -> MTLComputePassDescriptor {
        let descriptor = MTLComputePassDescriptor()
        if let (buffer, index) = next(name) {
            let a = descriptor.sampleBufferAttachments[0]!
            a.sampleBuffer = buffer
            a.startOfEncoderSampleIndex = index
            a.endOfEncoderSampleIndex = index + 1
        }
        return descriptor
    }

    func structure(_ name: String) -> MTLAccelerationStructurePassDescriptor {
        let descriptor = MTLAccelerationStructurePassDescriptor()
        if let (buffer, index) = next(name) {
            let a = descriptor.sampleBufferAttachments[0]!
            a.sampleBuffer = buffer
            a.startOfEncoderSampleIndex = index
            a.endOfEncoderSampleIndex = index + 1
        }
        return descriptor
    }

    /// Resolves this frame's samples once `command` completes, then folds them into the averages.
    func finish(_ command: MTLCommandBuffer, note: String = "") {
        let buffer = buffers[slot], frameNames = names[slot]
        guard !frameNames.isEmpty else { return }
        command.addCompletedHandler { [weak self] done in
            guard done.status == .completed,
                  let data = try? buffer.resolveCounterRange(0..<(frameNames.count * 2)) else { return }
            let ticks = data.withUnsafeBytes { Array($0.bindMemory(to: MTLCounterResultTimestamp.self)).map(\.timestamp) }
            let frameMS = max(0, done.gpuEndTime - done.gpuStartTime) * 1000
            Task { @MainActor [weak self] in self?.add(frameNames, ticks, frameMS, note) }
        }
    }

    /// Passes overlap (the next pass's vertex work runs under this one's fragments), so a pass is
    /// charged only the time it adds past the latest end so far, in submission order. The charges
    /// then add up to the frame's span, which the command buffer's own GPU time calibrates.
    private func add(_ frameNames: [String], _ ticks: [UInt64], _ frameMS: Double, _ note: String) {
        var spans: [(String, UInt64, UInt64)] = []
        for (i, name) in frameNames.enumerated() {
            let a = ticks[i * 2], b = ticks[i * 2 + 1]
            guard a != MTLCounterErrorValue, b != MTLCounterErrorValue, b >= a else { continue }
            spans.append((name, a, b))
        }
        guard let first = spans.map(\.1).min(), let last = spans.map(\.2).max(), last > first else { return }
        let msPerTick = frameMS / Double(last - first)
        var reached = first
        var passes: [(String, Double)] = []
        var idle: [(String, UInt64)] = []
        for (name, a, b) in spans {
            // A pass that starts after everything before it finished: the GPU sat idle in between.
            if a > reached, a - reached > 0 {
                let label = "idle before \(name)"
                idle.append((label, a - reached))
                // Work with no pass of its own (MetalFX) shows here.
                if sums[label] == nil { order.append(label) }
                sums[label, default: 0] += Double(a - reached) * msPerTick
            }
            let added = b > max(a, reached) ? b - max(a, reached) : 0
            reached = max(reached, b)
            if sums[name] == nil { order.append(name) }
            let ms = Double(added) * msPerTick
            sums[name, default: 0] += ms
            if let i = passes.firstIndex(where: { $0.0 == name }) { passes[i].1 += ms } else { passes.append((name, ms)) }
        }
        if worst.count < Self.worstKept || frameMS > worst[worst.count - 1].ms {
            var sorted = passes.sorted { $0.1 > $1.1 }
            for (label, ticks) in idle.sorted(by: { $0.1 > $1.1 }).prefix(2).reversed()
            where Double(ticks) * msPerTick > 0.25 { sorted.insert((label, Double(ticks) * msPerTick), at: 0) }
            worst.append((frameMS, sorted, note))
            worst.sort { $0.ms > $1.ms }
            if worst.count > Self.worstKept { worst.removeLast() }
        }
        frames += 1
    }

    /// Average ms per frame for each pass since the last report, most expensive first.
    func report() -> String {
        guard frames > 0 else { return "GPU passes: no samples" }
        let rows = order.map { ($0, sums[$0]! / Double(frames)) }.filter { $0.1 >= 0.05 || !$0.0.hasPrefix("idle") }.sorted { $0.1 > $1.1 }
        var text = "GPU passes (ms/frame): " + rows.map { String(format: "%@ %.2f", $0.0, $0.1) }.joined(separator: " · ")
        for w in worst {
            text += String(format: "\n    slow GPU frame %.2f ms: ", w.ms)
                + w.passes.prefix(7).map { String(format: "%@ %.2f", $0.0, $0.1) }.joined(separator: " · ")
                + (w.note.isEmpty ? "" : "\n      " + w.note)
        }
        worst.removeAll(keepingCapacity: true)
        sums.removeAll(keepingCapacity: true)
        order.removeAll(keepingCapacity: true)
        frames = 0
        return text
    }
}
