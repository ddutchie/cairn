import AppKit

// Run the shipping view without an Electron host, user settings or saves.
@MainActor func launch() throws {
    let app = NSApplication.shared
    app.setActivationPolicy(.accessory)
    let args = CommandLine.arguments
    guard args.count >= 4 else {
        throw NSError(domain: "fire-compare", code: 2,
                      userInfo: [NSLocalizedDescriptionKey: "Usage: capture <output.png> <NativeGame.js> <spec-json> [--capture N]"])
    }
    let output = URL(fileURLWithPath: args[1])
    let spec = try JSONSerialization.jsonObject(with: Data(args[3].utf8)) as! [String: Any]
    let crispArg = args.firstIndex(of: "--crisp").flatMap { args.indices.contains($0 + 1) ? args[$0 + 1] : nil }
    let density = CGFloat(Int(crispArg ?? "2") ?? 2)
    let scale = density / (NSScreen.main?.backingScaleFactor ?? 2)
    let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: CGFloat(spec["width"] as! Int) * scale,
                                             height: CGFloat(spec["height"] as! Int) * scale),
                          styleMask: .borderless, backing: .buffered, defer: false)
    let view = try NativeGameView(resource: "NativeGame", scriptURL: URL(fileURLWithPath: args[2]), boot: args[3])
    view.frame = window.contentView!.bounds
    window.contentView!.addSubview(view)
    view.report = { print($0) }
    view.captureHandler = { data in
        do { try data.write(to: output, options: .atomic); exit(0) }
        catch { print(error); exit(1) }
    }
    window.orderFrontRegardless()
    view.setRunning(true)
    DispatchQueue.main.asyncAfter(deadline: .now() + 45) { exit(2) }
    app.run()
}
try MainActor.assumeIsolated { try launch() }
