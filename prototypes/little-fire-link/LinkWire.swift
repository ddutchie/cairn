import Foundation

/// The test's messages. A header of one kind byte, a sequence number and the sender's clock, then padding.
struct LinkPacket {
    enum Kind: UInt8 { case snapshot = 1, ping, pong, reliablePing, reliablePong, block, blockReceived }
    static let headerSize = 17

    var kind: Kind
    var sequence: UInt32
    /// The first sender's clock, in seconds. A reply carries it back unchanged, so only one clock is ever compared.
    var time: Double
    /// Size of the block a `blockReceived` answers.
    var size: UInt32 = 0

    func encoded(paddedTo length: Int = 0) -> Data {
        var data = Data([kind.rawValue])
        for value in [sequence, size] { withUnsafeBytes(of: value.littleEndian) { data.append(contentsOf: $0) } }
        withUnsafeBytes(of: time.bitPattern.littleEndian) { data.append(contentsOf: $0) }
        if data.count < length { data.append(Data(repeating: 0x5a, count: length - data.count)) }
        return data
    }

    init(_ kind: Kind, sequence: UInt32, time: Double, size: UInt32 = 0) {
        self.kind = kind; self.sequence = sequence; self.time = time; self.size = size
    }

    init?(_ data: Data) {
        let bytes = [UInt8](data.prefix(Self.headerSize))
        guard bytes.count == Self.headerSize, let kind = Kind(rawValue: bytes[0]) else { return nil }
        func read(_ range: Range<Int>) -> UInt64 { bytes[range].reversed().reduce(0) { $0 << 8 | UInt64($1) } }
        self.init(kind, sequence: UInt32(read(1..<5)), time: Double(bitPattern: read(9..<17)), size: UInt32(read(5..<9)))
    }
}

/// What one player's connection did since the last report.
struct LinkWindow {
    private var firstSequence: UInt32?
    private var lastSequence: UInt32 = 0
    private var received = 0
    private var trips: [Double] = []
    private var reliableTrips: [Double] = []
    private(set) var longestSilence = 0.0

    mutating func snapshot(_ sequence: UInt32) {
        firstSequence = min(firstSequence ?? sequence, sequence)
        lastSequence = max(lastSequence, sequence)
        received += 1
    }
    mutating func trip(_ seconds: Double, reliable: Bool) {
        if reliable { reliableTrips.append(seconds) } else { trips.append(seconds) }
    }
    mutating func silence(_ seconds: Double) { longestSilence = max(longestSilence, seconds) }

    /// Share of snapshots that never arrived, between the first and last one that did.
    var loss: Double? {
        guard let firstSequence, received > 0 else { return nil }
        return max(0, 1 - Double(received) / Double(lastSequence - firstSequence + 1))
    }

    static func percentile(_ values: [Double], _ share: Double) -> Double? {
        guard !values.isEmpty else { return nil }
        return values.sorted()[min(values.count - 1, Int(Double(values.count) * share))]
    }

    var summary: String {
        func ms(_ value: Double?) -> String { value.map { String(format: "%.0f", $0 * 1000) } ?? "-" }
        func line(_ values: [Double]) -> String {
            "\(ms(Self.percentile(values, 0.5)))/\(ms(Self.percentile(values, 0.95)))/\(ms(values.max()))"
        }
        let lost = loss.map { String(format: "%.1f%%", $0 * 100) } ?? "-"
        return "round trip ms (mid/95%/worst) fast \(line(trips)) guaranteed \(line(reliableTrips)) | snapshots \(received) lost \(lost) | longest silence \(ms(longestSilence)) ms"
    }
}
