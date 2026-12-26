import Foundation
import GameController
import CoreHaptics

/// Maps any MFi / Xbox / PlayStation / Switch Pro controller (`GCExtendedGamepad`)
/// as well as the Apple TV Siri Remote (`GCMicroGamepad`) onto `NativeGameView`'s
/// analog stick (`sendStick`) and keyboard actions (`sendKey`).
///
/// There is one seat, or two while two players share the screen (`Couch`). Each always
/// prefers an extended game controller, and falls back to the Siri Remote when there is none.
/// A controller without a seat only says when its player would like one.
/// Works identically on macOS and tvOS (no AppKit/UIKit dependencies).
@MainActor
final class GameControllerDriver {
    /// One player's controller, and what it is doing.
    private final class Seat {
        var controller: GCController?
        var isExtended: Bool { controller?.extendedGamepad != nil }
        /// Codes held down by the controller (a count: A and RT both send Space), released on detach.
        var held: [String: Int] = [:]
        var rtDown = false, ltDown = false
        var engine: CHHapticEngine?
        var player: CHHapticPatternPlayer?

        func stopFeedback() {
            try? player?.stop(atTime: CHHapticTimeImmediate)
            player = nil
            engine?.stop(completionHandler: nil)
            engine = nil
        }
    }

    private let sendKey: (Int, String, Bool) -> Void
    private let sendStick: (Int, Double, Double) -> Void
    private let onStatus: (Int, String?) -> Void
    /// A controller without a seat has come or gone (its button to join with), and has had that button pressed.
    var onSpare: ((String?) -> Void)?
    var onKnock: (() -> Void)?

    private var observers: [NSObjectProtocol] = []
    private var seats = [Seat()]
    /// The last to ask for a seat gets the second one.
    private var knocker: GCController?
    private var spareButton: String?
    private var acceptingFeedback = true

    func setFeedbackActive(_ active: Bool) {
        acceptingFeedback = active
        if !active { seats.forEach { $0.stopFeedback() } }
    }

    private struct Feedback: Decodable {
        struct Pulse: Decodable {
            let delayMs, durationMs: Double
            let intensity, sharpness: Float
        }
        let pulses: [Pulse]
    }

    /// Only the controller in that seat. Siri Remote and unsupported pads stay silent.
    func playFeedback(_ json: String, seat index: Int = 0) {
        guard acceptingFeedback, index < seats.count, seats[index].isExtended, let hardware = seats[index].controller?.haptics,
              let feedback = try? JSONDecoder().decode(Feedback.self, from: Data(json.utf8)) else { return }
        let seat = seats[index]
        if seat.engine == nil { seat.engine = hardware.createEngine(withLocality: .default) }
        guard let engine = seat.engine else { return }
        do {
            let events = feedback.pulses.map { pulse in
                CHHapticEvent(eventType: .hapticContinuous, parameters: [
                    CHHapticEventParameter(parameterID: .hapticIntensity, value: pulse.intensity),
                    CHHapticEventParameter(parameterID: .hapticSharpness, value: pulse.sharpness)
                ], relativeTime: pulse.delayMs / 1000, duration: pulse.durationMs / 1000)
            }
            let pattern = try CHHapticPattern(events: events, parameters: [])
            try engine.start()
            try? seat.player?.stop(atTime: CHHapticTimeImmediate)
            seat.player = try engine.makePlayer(with: pattern)
            try seat.player?.start(atTime: CHHapticTimeImmediate)
        } catch {
            // Interruptions and controller disconnects invalidate players. Recreate on demand.
            seat.stopFeedback()
        }
    }

    /// `"gamepad"` for an extended controller, `"remote"` for an Apple TV Siri Remote, or `"none"`.
    func mode(_ index: Int = 0) -> String {
        guard index < seats.count, seats[index].controller != nil else { return "none" }
        return seats[index].isExtended ? "gamepad" : "remote"
    }

    init(
        onKey: @escaping (Int, String, Bool) -> Void,
        onStick: @escaping (Int, Double, Double) -> Void,
        onStatus: @escaping (Int, String?) -> Void
    ) {
        self.sendKey = onKey
        self.sendStick = onStick
        self.onStatus = onStatus
    }

    func start() {
        let nc = NotificationCenter.default
        observers.append(nc.addObserver(forName: .GCControllerDidConnect, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.syncControllers() }
        })
        observers.append(nc.addObserver(forName: .GCControllerDidDisconnect, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.syncControllers() }
        })
        syncControllers()
        GCController.startWirelessControllerDiscovery(completionHandler: nil)
    }

    /// The second player takes or leaves their place.
    func setPlayers(_ count: Int) {
        guard count != seats.count else { return }
        if count > seats.count {
            seats.append(Seat())
            if let knocker, GCController.controllers().contains(where: { $0 === knocker }), !seats.contains(where: { $0.controller === knocker }) {
                attach(knocker, seats.count - 1)
            }
        } else {
            detach(seats.count - 1)
            seats.removeLast()
        }
        syncControllers()
    }

    private func syncControllers() {
        let all = GCController.controllers()
        for (i, seat) in seats.enumerated() {
            if let active = seat.controller, !all.contains(where: { $0 === active }) { detach(i) }
        }
        func spare(_ kind: (GCController) -> Bool) -> GCController? {
            all.first { one in kind(one) && !seats.contains { $0.controller === one } }
        }
        for (i, seat) in seats.enumerated() where !seat.isExtended {
            // Prefer an extended gamepad over a Siri Remote (microGamepad) whenever one is free.
            if let pad = spare({ $0.extendedGamepad != nil }) {
                if seat.controller != nil { detach(i) }
                attach(pad, i)
            } else if seat.controller == nil, let remote = spare({ $0.extendedGamepad == nil && $0.microGamepad != nil }) {
                attach(remote, i)
            }
        }
        var button: String?
        for one in all where seats.count == 1 && !seats.contains(where: { $0.controller === one }) {
            if let pad = one.extendedGamepad {
                button = "A"
                listenForKnock(one, pad.buttonA)
            } else if let remote = one.microGamepad {
                button = button ?? "OK"
                listenForKnock(one, remote.buttonA)
            }
        }
        if button != spareButton { spareButton = button; onSpare?(button) }
    }

    /// Taking a seat gives the button its place in the game.
    private func listenForKnock(_ controller: GCController, _ button: GCControllerButtonInput) {
        let id = ObjectIdentifier(controller)
        button.pressedChangedHandler = { [weak self] _, _, pressed in
            guard pressed else { return }
            Task { @MainActor in
                guard let self, self.seat(id) == nil, let one = GCController.controllers().first(where: { ObjectIdentifier($0) == id }) else { return }
                self.knocker = one
                self.onKnock?()
            }
        }
    }

    func stop() {
        seats.forEach { $0.stopFeedback(); $0.controller = nil }
        GCController.stopWirelessControllerDiscovery()
        for obs in observers { NotificationCenter.default.removeObserver(obs) }
        observers.removeAll()
    }

    private func attach(_ controller: GCController, _ index: Int) {
        seats[index].controller = controller
        if let gp = controller.extendedGamepad {
            attachExtended(controller, gp)
            onStatus(index, controller.vendorName ?? "Game Controller")
        } else if let mg = controller.microGamepad {
            attachMicro(controller, mg)
            onStatus(index, controller.vendorName ?? "Siri Remote")
        }
    }

    private func attachExtended(_ controller: GCController, _ gp: GCExtendedGamepad) {
        let id = ObjectIdentifier(controller)

        // Left thumbstick: pure 360-degree analog vector (the sim handles menu stick-nav when a menu is open).
        gp.leftThumbstick.valueChangedHandler = { [weak self] _, x, y in
            Task { @MainActor in
                self?.stick(id, Double(x), Double(y))
            }
        }

        // D-pad: exact directional presses (menus, oaths, gear, camps, and movement).
        gp.dpad.up.pressedChangedHandler = { [weak self] _, _, pressed in
            Task { @MainActor in self?.key(id, "ArrowUp", pressed) }
        }
        gp.dpad.down.pressedChangedHandler = { [weak self] _, _, pressed in
            Task { @MainActor in self?.key(id, "ArrowDown", pressed) }
        }
        gp.dpad.left.pressedChangedHandler = { [weak self] _, _, pressed in
            Task { @MainActor in self?.key(id, "ArrowLeft", pressed) }
        }
        gp.dpad.right.pressedChangedHandler = { [weak self] _, _, pressed in
            Task { @MainActor in self?.key(id, "ArrowRight", pressed) }
        }

        // Face buttons: A = Attack/Confirm, X = Interact, B = Cancel/Back, Y = Hero/Gear Sheet.
        gp.buttonA.pressedChangedHandler = { [weak self] _, _, pressed in
            Task { @MainActor in self?.key(id, "Space", pressed) }
        }
        gp.buttonX.pressedChangedHandler = { [weak self] _, _, pressed in
            Task { @MainActor in self?.key(id, "KeyE", pressed) }
        }
        gp.buttonB.pressedChangedHandler = { [weak self] _, _, pressed in
            Task { @MainActor in self?.key(id, "Escape", pressed) }
        }
        gp.buttonY.pressedChangedHandler = { [weak self] _, _, pressed in
            Task { @MainActor in self?.key(id, "KeyC", pressed) }
        }

        // Shoulders: LB previous tab, RB next tab (and toggle Map when sheet is closed).
        gp.leftShoulder.pressedChangedHandler = { [weak self] _, _, pressed in
            Task { @MainActor in self?.key(id, "TabPrev", pressed) }
        }
        gp.rightShoulder.pressedChangedHandler = { [weak self] _, _, pressed in
            Task { @MainActor in self?.key(id, "Tab", pressed) }
        }

        // Triggers: RT = Attack/Confirm, LT = Valhalla toggle on title.
        gp.rightTrigger.valueChangedHandler = { [weak self] _, value, _ in
            Task { @MainActor in
                guard let self, let index = self.seat(id) else { return }
                let now = value > 0.35
                if now != self.seats[index].rtDown {
                    self.seats[index].rtDown = now
                    self.key(id, "Space", now)
                }
            }
        }
        gp.leftTrigger.valueChangedHandler = { [weak self] _, value, _ in
            Task { @MainActor in
                guard let self, let index = self.seat(id) else { return }
                let now = value > 0.35
                if now != self.seats[index].ltDown {
                    self.seats[index].ltDown = now
                    self.key(id, "KeyV", now)
                }
            }
        }

        // Menu = Map (or Graphics on title); Options / View / Share = Graphics Settings anywhere.
        gp.buttonMenu.pressedChangedHandler = { [weak self] _, _, pressed in
            Task { @MainActor in self?.key(id, "KeyM", pressed) }
        }
        gp.buttonOptions?.pressedChangedHandler = { [weak self] _, _, pressed in
            Task { @MainActor in self?.key(id, "KeyG", pressed) }
        }
    }

    /// Apple TV Siri Remote (`GCMicroGamepad`) 1-button mapping:
    /// - Touch surface / Clickpad ring: 360° analog movement (+ menu navigation)
    /// - Clickpad Center (`buttonA`): Context-aware Play Action (Feed fire, Trade, Cave, Drain, Break, Pry, Confirm, or Swing)
    /// - Play / Pause (`buttonX`): Pause & open Unified Menu (HERO · GEAR · CAMP · MAP · GFX; or Graphics on Title)
    /// - Back / Menu (`buttonMenu`): Back / Close panel
    private func attachMicro(_ controller: GCController, _ mg: GCMicroGamepad) {
        let id = ObjectIdentifier(controller)
        mg.reportsAbsoluteDpadValues = true
        mg.allowsRotation = false

        mg.dpad.valueChangedHandler = { [weak self] _, x, y in
            Task { @MainActor in
                self?.stick(id, Double(x), Double(y))
            }
        }
        // A ring click can report both a direction and buttonA, in either order.
        // Keep the physical click distinct until the menu has seen the whole gesture.
        mg.buttonA.pressedChangedHandler = { [weak self] _, _, pressed in
            Task { @MainActor in self?.key(id, "RemoteClick", pressed) }
        }
        mg.buttonX.pressedChangedHandler = { [weak self] _, _, pressed in
            Task { @MainActor in self?.key(id, "KeyC", pressed) }
        }
        mg.buttonMenu.pressedChangedHandler = { [weak self] _, _, pressed in
            Task { @MainActor in self?.key(id, "Escape", pressed) }
        }
    }

    private func seat(_ id: ObjectIdentifier) -> Int? { seats.firstIndex { $0.controller.map(ObjectIdentifier.init) == id } }

    /// Input from a controller without a seat (a Siri Remote after a gamepad
    /// took over, or one that disconnected) is dropped: its handlers stay set on the device.
    private func key(_ id: ObjectIdentifier, _ code: String, _ down: Bool) {
        guard let index = seat(id) else { return }
        let n = seats[index].held[code, default: 0]
        if down { seats[index].held[code] = n + 1 } else if n > 0 { seats[index].held[code] = n - 1 == 0 ? nil : n - 1 } else { return }
        sendKey(index, code, down)
    }

    private func stick(_ id: ObjectIdentifier, _ x: Double, _ y: Double) {
        guard let index = seat(id) else { return }
        sendStick(index, x, y)
    }

    private func detach(_ index: Int) {
        let seat = seats[index]
        guard seat.controller != nil else { return }
        seat.stopFeedback()
        seat.controller = nil
        // Release whatever was held, so a pad that dies mid-press doesn't leave the hero walking or attacking.
        for (code, n) in seat.held where code != "RemoteClick" { for _ in 0..<n { sendKey(index, code, false) } }
        seat.held.removeAll()
        seat.rtDown = false
        seat.ltDown = false
        sendStick(index, 0, 0)
        onStatus(index, nil)
    }
}
