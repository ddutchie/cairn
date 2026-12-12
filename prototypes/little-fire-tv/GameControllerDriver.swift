import Foundation
import GameController
import CoreHaptics

/// Maps any MFi / Xbox / PlayStation / Switch Pro controller (`GCExtendedGamepad`)
/// as well as the Apple TV Siri Remote (`GCMicroGamepad`) onto `NativeGameView`'s
/// analog stick (`sendStick`) and keyboard actions (`sendKey`).
///
/// Always prefers an extended game controller when both are present, and falls back
/// to the Siri Remote automatically when no extended controller is connected.
/// Works identically on macOS and tvOS (no AppKit/UIKit dependencies).
@MainActor
final class GameControllerDriver {
    private let sendKey: (String, Bool) -> Void
    private let sendStick: (Double, Double) -> Void
    /// Codes held down by the active controller (a count: A and RT both send Space), released on detach.
    private var held: [String: Int] = [:]
    private let onStatus: (String?) -> Void

    private var observers: [NSObjectProtocol] = []
    private var activeController: GCController?
    private var activeIsExtended = false
    private var engine: CHHapticEngine?
    private var player: CHHapticPatternPlayer?
    private var acceptingFeedback = true

    func setFeedbackActive(_ active: Bool) {
        acceptingFeedback = active
        if !active { stopFeedback() }
    }

    private func stopFeedback() {
        try? player?.stop(atTime: CHHapticTimeImmediate)
        player = nil
        engine?.stop(completionHandler: nil)
        engine = nil
    }

    private struct Feedback: Decodable {
        struct Pulse: Decodable {
            let delayMs, durationMs: Double
            let intensity, sharpness: Float
        }
        let pulses: [Pulse]
    }

    /// Only use the controller that owns input. Siri Remote and unsupported pads stay silent.
    func playFeedback(_ json: String) {
        guard acceptingFeedback, activeIsExtended, let hardware = activeController?.haptics,
              let feedback = try? JSONDecoder().decode(Feedback.self, from: Data(json.utf8)) else { return }
        if engine == nil { engine = hardware.createEngine(withLocality: .default) }
        guard let engine else { return }
        do {
            let events = feedback.pulses.map { pulse in
                CHHapticEvent(eventType: .hapticContinuous, parameters: [
                    CHHapticEventParameter(parameterID: .hapticIntensity, value: pulse.intensity),
                    CHHapticEventParameter(parameterID: .hapticSharpness, value: pulse.sharpness)
                ], relativeTime: pulse.delayMs / 1000, duration: pulse.durationMs / 1000)
            }
            let pattern = try CHHapticPattern(events: events, parameters: [])
            try engine.start()
            try? player?.stop(atTime: CHHapticTimeImmediate)
            player = try engine.makePlayer(with: pattern)
            try player?.start(atTime: CHHapticTimeImmediate)
        } catch {
            // Interruptions and controller disconnects invalidate players. Recreate on demand.
            stopFeedback()
        }
    }
    /// `"gamepad"` for an extended controller, `"remote"` for an Apple TV Siri Remote, or `"none"`.
    var currentMode: String {
        guard activeController != nil else { return "none" }
        return activeIsExtended ? "gamepad" : "remote"
    }
    private var rtDown = false
    private var ltDown = false

    init(
        onKey: @escaping (String, Bool) -> Void,
        onStick: @escaping (Double, Double) -> Void,
        onStatus: @escaping (String?) -> Void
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

    private func syncControllers() {
        let all = GCController.controllers()
        if let active = activeController, !all.contains(where: { $0 === active }) {
            detach(active)
        }
        // Prefer an extended gamepad over a Siri Remote (microGamepad) whenever one is connected.
        if let extended = all.first(where: { $0.extendedGamepad != nil }) {
            if activeController !== extended {
                if let current = activeController { detach(current) }
                attach(extended)
            }
            return
        }
        if activeController == nil, let micro = all.first(where: { $0.microGamepad != nil }) {
            attach(micro)
        }
    }

    func stop() {
        stopFeedback()
        GCController.stopWirelessControllerDiscovery()
        for obs in observers { NotificationCenter.default.removeObserver(obs) }
        observers.removeAll()
        activeController = nil
        activeIsExtended = false
    }

    private func attach(_ controller: GCController) {
        if let gp = controller.extendedGamepad {
            attachExtended(controller, gp)
        } else if let mg = controller.microGamepad {
            attachMicro(controller, mg)
        }
    }

    private func attachExtended(_ controller: GCController, _ gp: GCExtendedGamepad) {
        let id = ObjectIdentifier(controller)
        activeController = controller
        activeIsExtended = true
        onStatus(controller.vendorName ?? "Game Controller")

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
                guard let self else { return }
                let now = value > 0.35
                if now != self.rtDown {
                    self.rtDown = now
                    self.key(id, "Space", now)
                }
            }
        }
        gp.leftTrigger.valueChangedHandler = { [weak self] _, value, _ in
            Task { @MainActor in
                guard let self else { return }
                let now = value > 0.35
                if now != self.ltDown {
                    self.ltDown = now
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
        activeController = controller
        activeIsExtended = false
        mg.reportsAbsoluteDpadValues = true
        mg.allowsRotation = false
        onStatus(controller.vendorName ?? "Siri Remote")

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

    /// Input from a controller that is no longer the active one (a Siri Remote after a gamepad
    /// took over, or one that disconnected) is dropped: its handlers stay set on the device.
    private func key(_ id: ObjectIdentifier, _ code: String, _ down: Bool) {
        guard let active = activeController, ObjectIdentifier(active) == id else { return }
        let n = held[code, default: 0]
        if down { held[code] = n + 1 } else if n > 0 { held[code] = n - 1 == 0 ? nil : n - 1 } else { return }
        sendKey(code, down)
    }

    private func stick(_ id: ObjectIdentifier, _ x: Double, _ y: Double) {
        guard let active = activeController, ObjectIdentifier(active) == id else { return }
        sendStick(x, y)
    }

    private func detach(_ controller: GCController) {
        if activeController === controller {
            stopFeedback()
            activeController = nil
            activeIsExtended = false
            // Release whatever was held, so a pad that dies mid-press doesn't leave the hero walking or attacking.
            for (code, n) in held where code != "RemoteClick" { for _ in 0..<n { sendKey(code, false) } }
            held.removeAll()
            rtDown = false
            ltDown = false
            sendStick(0, 0)
            onStatus(nil)
        }
    }
}
