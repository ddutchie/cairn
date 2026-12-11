import CryptoKit
import Foundation
import PhononTTS

/// Unpacks the model archive Phonon publishes (a zip of one folder). iOS has no
/// call for reading a zip, so this reads the few parts of the format it needs.
enum PhononArchive {
  static func install(zip: URL, sha256: String, to directory: URL) throws {
    let data = try Data(contentsOf: zip, options: .mappedIfSafe)
    let digest = SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
    guard digest == sha256 else { throw PhononError(description: "The download didn't match its checksum.") }

    // Unpacked beside the destination and renamed, so a half-unpacked model never looks installed.
    let files = FileManager.default
    var staging = directory.deletingLastPathComponent().appendingPathComponent(directory.lastPathComponent + ".partial")
    try? files.removeItem(at: staging)
    defer { try? files.removeItem(at: staging) }
    try files.createDirectory(at: staging, withIntermediateDirectories: true)
    try unzip(data, into: staging)
    var excluded = URLResourceValues()
    excluded.isExcludedFromBackup = true
    try staging.setResourceValues(excluded)
    try? files.removeItem(at: directory)
    try files.moveItem(at: staging, to: directory)
  }

  private static func unzip(_ data: Data, into root: URL) throws {
    let damaged = PhononError(description: "The model archive is damaged.")
    func number(_ at: Int, _ bytes: Int) throws -> Int {
      guard at >= 0, at + bytes <= data.count else { throw damaged }
      return (0..<bytes).reduce(0) { $0 | Int(data[at + $1]) << (8 * $1) }
    }
    // The list of files is found from the record at the very end.
    var end = data.count - 22
    while end >= 0, try number(end, 4) != 0x0605_4b50 { end -= 1 }
    guard end >= 0 else { throw damaged }
    var entry = try number(end + 16, 4)
    for _ in 0..<(try number(end + 10, 2)) {
      guard try number(entry, 4) == 0x0201_4b50 else { throw damaged }
      let method = try number(entry + 10, 2)
      let packed = try number(entry + 20, 4)
      let size = try number(entry + 24, 4)
      let nameLength = try number(entry + 28, 2)
      let local = try number(entry + 42, 4)
      guard entry + 46 + nameLength <= data.count else { throw damaged }
      let name = String(decoding: data.subdata(in: (entry + 46)..<(entry + 46 + nameLength)), as: UTF8.self)
      entry += 46 + nameLength + (try number(entry + 30, 2)) + (try number(entry + 32, 2))

      // Everything sits in one top folder, which is dropped.
      let parts = name.split(separator: "/").dropFirst()
      if name.hasSuffix("/") || parts.isEmpty { continue }
      guard !parts.contains("..") else { throw damaged }
      let start = local + 30 + (try number(local + 26, 2)) + (try number(local + 28, 2))
      guard start + packed <= data.count else { throw damaged }
      try autoreleasepool {
        let body = data.subdata(in: start..<(start + packed))
        let content: Data
        switch method {
        case 0: content = body
        case 8: content = try (body as NSData).decompressed(using: .zlib) as Data
        default: throw damaged
        }
        guard content.count == size else { throw damaged }
        let target = root.appendingPathComponent(parts.joined(separator: "/"))
        try FileManager.default.createDirectory(at: target.deletingLastPathComponent(), withIntermediateDirectories: true)
        try content.write(to: target)
      }
    }
  }
}
