// cairn-phonon: the natural voice on Macs with Apple silicon.
//
// Phonon (the engine the iPhone app uses) in a small helper process, so speech
// runs on Core ML and the Neural Engine and never holds up Cairn's main process.
// Built by scripts/build-phonon-mac.js together with Phonon's own Phonon.swift
// and its PhononCore static library; spoken to by electron/voice/phonon.ts.
//
// Requests: one JSON object per line on stdin.
//   {"id":1,"op":"load","dir":"/path/to/model"}
//   {"id":2,"op":"speak","text":"Hello.","voice":"Zoey"}
// Replies on stdout, one frame each: a little-endian UInt32 length and that many
// bytes of JSON ({"id":1,"ok":true} or {"id":1,"ok":false,"error":"…"}), then a
// UInt32 byte count and that many bytes of mono float32 PCM at 24 kHz (0 bytes
// unless it was a successful speak). The helper exits when stdin closes.
import Foundation

struct Request: Decodable {
    let id: Int
    let op: String
    let dir: String?
    let text: String?
    let voice: String?
}

struct Header: Encodable {
    let id: Int
    let ok: Bool
    var error: String?
    var sampleRate: Double?
}

let out = FileHandle.standardOutput

func reply(_ header: Header, pcm: [Float] = []) {
    var frame = Data()
    let json = (try? JSONEncoder().encode(header)) ?? Data("{\"id\":\(header.id),\"ok\":false}".utf8)
    var n = UInt32(json.count).littleEndian
    frame.append(Data(bytes: &n, count: 4))
    frame.append(json)
    var bytes = UInt32(pcm.count * MemoryLayout<Float>.size).littleEndian
    frame.append(Data(bytes: &bytes, count: 4))
    pcm.withUnsafeBufferPointer { frame.append(Data(buffer: $0)) }
    out.write(frame)
}

var tts: Phonon?
var loadedDir: String?
var currentVoice: String?

while let line = readLine(strippingNewline: true) {
    guard !line.isEmpty else { continue }
    guard let req = try? JSONDecoder().decode(Request.self, from: Data(line.utf8)) else {
        reply(Header(id: -1, ok: false, error: "Couldn't read the request."))
        continue
    }
    do {
        switch req.op {
        case "load":
            guard let dir = req.dir else { throw PhononError(description: "No model folder given.") }
            if loadedDir != dir || tts == nil {
                tts = nil
                tts = try await Phonon.load(models: URL(fileURLWithPath: dir, isDirectory: true), language: .english)
                loadedDir = dir
                currentVoice = nil
            }
            reply(Header(id: req.id, ok: true))
        case "speak":
            guard let tts else { throw PhononError(description: "The natural voice isn't loaded.") }
            if let wanted = req.voice, wanted != currentVoice, tts.voices.contains(wanted) {
                try await tts.setVoice(wanted)
                currentVoice = wanted
            }
            let samples = try await tts.synthesize(req.text ?? "")
            reply(Header(id: req.id, ok: true, sampleRate: Phonon.sampleRate), pcm: samples)
        case "unload":
            tts = nil
            loadedDir = nil
            currentVoice = nil
            reply(Header(id: req.id, ok: true))
        default:
            throw PhononError(description: "Unknown request \(req.op).")
        }
    } catch {
        reply(Header(id: req.id, ok: false, error: "\(error)"))
    }
}
