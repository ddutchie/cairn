import Foundation

@main enum Check {
    static func main() {
        let packet = LinkPacket(.block, sequence: 4_000_000_000, time: 12345.678901, size: 256_000)
        let data = packet.encoded(paddedTo: 400), back = LinkPacket(data)!
        precondition(data.count == 400 && packet.encoded().count == LinkPacket.headerSize)
        precondition(back.kind == .block && back.sequence == packet.sequence && back.time == packet.time && back.size == packet.size)
        // Data slices keep their old indices.
        precondition(LinkPacket((Data([9]) + data).dropFirst())?.sequence == packet.sequence)
        precondition(LinkPacket(Data([1, 2])) == nil && LinkPacket(Data(repeating: 0xff, count: 40)) == nil)

        var window = LinkWindow()
        precondition(window.loss == nil && window.summary.contains("lost -"))
        for sequence: UInt32 in [12, 10, 11, 14, 19] { window.snapshot(sequence) }
        precondition(window.loss == 0.5)
        for value in 1...100 { window.trip(Double(value) / 1000, reliable: false) }
        precondition(window.summary.contains("fast 51/96/100 guaranteed -/-/-"), window.summary)
        print("wire checks pass")
    }
}
