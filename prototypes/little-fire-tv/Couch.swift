import Foundation
#if os(macOS)
import AppKit
private typealias PlainView = NSView
#else
import UIKit
private typealias PlainView = UIView
#endif

/// Two players on one screen. The second has a copy of the game of their own, in a view of its own, and this passes
/// text between the two copies as `GameLink` does between two homes. It decides nothing: the first player's copy says
/// when to start the second and how to share the screen (`shared/arcade/little-fire/net/couch.ts`).
@MainActor
final class Couch {
    private let first: NativeGameView
    private let start: (@escaping (String) -> Void) throws -> NativeGameView
    /// How many are playing at this screen.
    private let playersChanged: (Int) -> Void
    private let hear: (String) -> Void
    private(set) var second: NativeGameView?
    private var view = "whole"
    /// The first copy has only the left half.
    private var halved = false
    /// Which change of the view this is, for one that comes before the last is done.
    private var turn = 0
    /// Covers the start and the end of a run.
    private let curtain = PlainView()
    /// Between the two halves.
    private let post = PlainView()

    /// `start`: the second player's view, given where to send its messages. `hear`: those of them that are the app's to act on.
    init(first: NativeGameView, start: @escaping (@escaping (String) -> Void) throws -> NativeGameView,
         players: @escaping (Int) -> Void, hear: @escaping (String) -> Void) {
        self.first = first
        self.start = start
        self.playersChanged = players
        self.hear = hear
        for cover in [curtain, post] {
            #if os(macOS)
            cover.wantsLayer = true
            #else
            cover.isUserInteractionEnabled = false
            #endif
            Self.layer(cover).backgroundColor = CGColor(srgbRed: 0x09 / 255.0, green: 0x08 / 255.0, blue: 0x0c / 255.0, alpha: 1)
        }
    }

    /// `boot` for the second copy: the first one's, without what is the first player's own.
    static func boot(from boot: [String: Any], fx: [String: Any]?, controller: String) -> String {
        var boot = boot
        boot["save"] = nil
        boot["second"] = true
        boot["controller"] = controller
        // The lowest rank, so the first copy hosts.
        boot["link"] = ["rank": 0, "auto": (boot["link"] as? [String: Any])?["auto"] ?? false]
        if let fx { boot["fx"] = fx }
        return String(decoding: (try? JSONSerialization.data(withJSONObject: boot)) ?? Data(), as: UTF8.self)
    }

    private static func json(_ fields: [String: Any]) -> String {
        String(decoding: (try? JSONSerialization.data(withJSONObject: fields)) ?? Data(), as: UTF8.self)
    }
    private static func read(_ json: String) -> [String: Any] {
        (try? JSONSerialization.jsonObject(with: Data(json.utf8))) as? [String: Any] ?? [:]
    }

    /// A controller without a player has come or gone.
    func spare(_ button: String?) {
        var news: [String: Any] = ["type": "couch", "is": "waiting"]
        if let button { news["button"] = button }
        first.tell(Self.json(news))
    }
    func knock() { if second == nil { first.tell(Self.json(["type": "couch", "is": "knock"])) } }

    /// A message from the first copy. True when it was for this, and nobody else needs it.
    func handle(_ json: String) -> Bool {
        if json.hasPrefix("{\"type\":\"couch\"") {
            let wish = Self.read(json)
            if wish["do"] as? String == "open" { open() } else if second != nil, let view = wish["view"] as? String { show(view) }
            return true
        }
        guard let second else { return false }
        if json.hasPrefix("{\"type\":\"link\"") {
            relay(json, from: "one", to: second)
            return true
        }
        if json.hasPrefix("{\"type\":\"fx\"") { second.command(json) }
        return false
    }

    private func relay(_ json: String, from: String, to: NativeGameView) {
        let wish = Self.read(json)
        switch wish["do"] as? String {
        case "send": to.tell(Self.json(["type": "link", "is": "got", "from": from, "text": wish["text"] ?? ""]))
        // Not from inside the message of a view about to go.
        case "leave": Task { @MainActor [weak self] in self?.close() }
        case "log": print("FELAG", from, wish["text"] ?? "")
        default: break
        }
    }

    private func open() {
        guard second == nil, let stage = first.superview else { return }
        let began = CACurrentMediaTime()
        do {
            let made = try start { [weak self] json in
                guard let self else { return }
                if json.hasPrefix("{\"type\":\"link\"") { relay(json, from: "two", to: first) } else { hear(json) }
            }
            second = made
            made.share(0.5)
            #if os(macOS)
            stage.addSubview(made, positioned: .above, relativeTo: first)
            stage.addSubview(post, positioned: .above, relativeTo: made)
            stage.addSubview(curtain, positioned: .above, relativeTo: post)
            #else
            stage.insertSubview(made, aboveSubview: first)
            stage.insertSubview(post, aboveSubview: made)
            stage.insertSubview(curtain, aboveSubview: post)
            #endif
            Self.layer(curtain).opacity = 0
        } catch {
            print("COUCH could not start a second player:", error)
            return
        }
        print(String(format: "COUCH second player's copy made in %.0f ms", (CACurrentMediaTime() - began) * 1000))
        playersChanged(2)
        show("whole")
        second?.setRunning(true)
        for (view, me, other) in [(first, "one", "two"), (second!, "two", "one")] {
            view.tell(Self.json(["type": "link", "is": "found", "me": me, "couch": true]))
            view.tell(Self.json(["type": "link", "is": "here", "id": other]))
        }
    }

    /// Either player has left: the first has the screen again.
    private func close() {
        guard let gone = second else { return }
        second = nil
        turn += 1
        halved = false
        gone.removeFromSuperview()
        post.removeFromSuperview()
        first.tell(Self.json(["type": "link", "is": "gone", "id": "two"]))
        first.tell(Self.json(["type": "couch", "is": "view", "side": 0]))
        view = "whole"
        first.share(1, place: layout)
        playersChanged(1)
    }

    /// The half that changes has its new picture ready under or over the other before that one follows, so the
    /// screen is never without one.
    private func show(_ next: String) {
        if Self.byItself { print("COUCH view", next) }
        guard let second else { return }
        turn += 1
        let now = turn, was = view
        view = next
        // Where the first copy draws for both, the second has no buttons to press.
        second.passesTouches = next == "whole"
        if next == "split" {
            tell(second, side: 1)
            second.share(0.5, shown: { [weak self] in
                guard let self, turn == now else { return }
                tell(first, side: 0)
                halved = true
                first.share(0.5, place: layout)
            })
        } else if halved {
            tell(first, side: 0)
            halved = false
            first.share(1, place: layout, shown: { [weak self] in
                guard let self, turn == now else { return }
                tell(second, side: 1)
            })
        } else {
            if next != was { blink() }
            tell(first, side: 0)
            tell(second, side: 1)
            layout()
        }
    }

    private func tell(_ game: NativeGameView, side: Int) {
        game.tell(Self.json(["type": "couch", "is": "view", "side": side, "view": view]))
    }

    /// Places the views; the app calls it when the screen's size changes.
    func layout() {
        guard let stage = first.superview?.bounds, stage.width > 0 else { return }
        let half = (stage.width / 2).rounded(.down)
        first.frame = halved ? CGRect(x: 0, y: 0, width: half, height: stage.height) : stage
        second?.frame = CGRect(x: stage.width - half, y: 0, width: half, height: stage.height)
        curtain.frame = stage
        post.frame = CGRect(x: stage.width / 2 - 2, y: 0, width: 4, height: stage.height)
        post.isHidden = !halved
        first.performLayout()
        second?.performLayout()
    }

    /// The game of the player in that seat.
    func game(_ seat: Int) -> NativeGameView? { seat == 0 ? first : second }

    /// `--couch`: nobody at the controllers. Both heroes play by themselves, as with `--felag`.
    static let byItself = ProcessInfo.processInfo.arguments.contains("--couch")
    func startByItself() {
        guard Self.byItself else { return }
        spare("A")
        Timer.scheduledTimer(withTimeInterval: 2, repeats: true) { [weak self] _ in
            MainActor.assumeIsolated { self?.knock() }
        }
    }

    func setRunning(_ running: Bool) { second?.setRunning(running) }

    private static func layer(_ view: PlainView) -> CALayer {
        #if os(macOS)
        view.layer!
        #else
        view.layer
        #endif
    }

    private func blink() {
        let fade = CAKeyframeAnimation(keyPath: "opacity")
        fade.values = [1, 1, 0]
        fade.keyTimes = [0, 0.4, 1]
        fade.duration = 0.4
        Self.layer(curtain).add(fade, forKey: "blink")
    }
}
