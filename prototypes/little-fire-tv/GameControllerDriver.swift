import Foundation
import GameController

/// Maps any MFi / Xbox / PlayStation / Switch Pro controller (`GCExtendedGamepad`)
/// as well as the Apple TV Siri Remote (`GCMicroGamepad`) onto `NativeGameView`'s
/// analog stick (`sendStick`) and keyboard actions (`sendKey`).
///
/// Always prefers an extended game controller when both are present, and falls back
/// to the Siri Remote automatically when no extended controller is connected.
/// Works identically on macOS and tvOS (no AppKit/UIKit dependencies).
@MainActor
final class GameControllerDriver {
    private let onKey: (String, Bool) -> Void
    private let onStick: (Double, Double) -> Void
    private let onStatus: (String?) -> Void

    private var observers: [NSObjectProtocol] = []
    private var activeController: GCController?
    private var activeIsExtended = false
    /// `"gamepad"` for an extended controller, `"remote"` for an Apple TV Siri Remote, or `"none"`.
    var currentMode: String {
        guard activeController != nil else { return "none" }
        return activeIsExtended ? "gamepad" : "remote"
    }
    private var rtDown = false
    private var ltDown = false
    private var remoteMenuHoldTask: Task<Void, Never>?

    init(
        onKey: @escaping (String, Bool) -> Void,
        onStick: @escaping (Double, Double) -> Void,
        onStatus: @escaping (String?) -> Void
    ) {
        self.onKey = onKey
        self.onStick = onStick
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
        remoteMenuHoldTask?.cancel()
        remoteMenuHoldTask = nil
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
        activeController = controller
        activeIsExtended = true
        onStatus(controller.vendorName ?? "Game Controller")

        // Left thumbstick: pure 360-degree analog vector (the sim handles menu stick-nav when a menu is open).
        gp.leftThumbstick.valueChangedHandler = { [weak self] _, x, y in
            Task { @MainActor in
                self?.onStick(Double(x), Double(y))
            }
        }

        // D-pad: exact directional presses (menus, oaths, gear, camps, and movement).
        gp.dpad.up.pressedChangedHandler = { [weak self] _, _, pressed in
            Task { @MainActor in self?.onKey("ArrowUp", pressed) }
        }
        gp.dpad.down.pressedChangedHandler = { [weak self] _, _, pressed in
            Task { @MainActor in self?.onKey("ArrowDown", pressed) }
        }
        gp.dpad.left.pressedChangedHandler = { [weak self] _, _, pressed in
            Task { @MainActor in self?.onKey("ArrowLeft", pressed) }
        }
        gp.dpad.right.pressedChangedHandler = { [weak self] _, _, pressed in
            Task { @MainActor in self?.onKey("ArrowRight", pressed) }
        }

        // Face buttons: A = Attack/Confirm, X = Interact, B = Cancel/Back, Y = Hero/Gear Sheet.
        gp.buttonA.pressedChangedHandler = { [weak self] _, _, pressed in
            Task { @MainActor in self?.onKey("Space", pressed) }
        }
        gp.buttonX.pressedChangedHandler = { [weak self] _, _, pressed in
            Task { @MainActor in self?.onKey("KeyE", pressed) }
        }
        gp.buttonB.pressedChangedHandler = { [weak self] _, _, pressed in
            Task { @MainActor in self?.onKey("Escape", pressed) }
        }
        gp.buttonY.pressedChangedHandler = { [weak self] _, _, pressed in
            Task { @MainActor in self?.onKey("KeyC", pressed) }
        }

        // Shoulders: cycle Hero / Gear / Camp tabs (and toggle Map when sheet is closed).
        gp.leftShoulder.pressedChangedHandler = { [weak self] _, _, pressed in
            Task { @MainActor in self?.onKey("Tab", pressed) }
        }
        gp.rightShoulder.pressedChangedHandler = { [weak self] _, _, pressed in
            Task { @MainActor in self?.onKey("Tab", pressed) }
        }

        // Triggers: RT = Attack/Confirm, LT = Valhalla toggle on title.
        gp.rightTrigger.valueChangedHandler = { [weak self] _, value, _ in
            Task { @MainActor in
                guard let self else { return }
                let now = value > 0.35
                if now != self.rtDown {
                    self.rtDown = now
                    self.onKey("Space", now)
                }
            }
        }
        gp.leftTrigger.valueChangedHandler = { [weak self] _, value, _ in
            Task { @MainActor in
                guard let self else { return }
                let now = value > 0.35
                if now != self.ltDown {
                    self.ltDown = now
                    self.onKey("KeyV", now)
                }
            }
        }

        // Menu = Map (or Graphics on title); Options / View / Share = Graphics Settings anywhere.
        gp.buttonMenu.pressedChangedHandler = { [weak self] _, _, pressed in
            Task { @MainActor in self?.onKey("KeyM", pressed) }
        }
        gp.buttonOptions?.pressedChangedHandler = { [weak self] _, _, pressed in
            Task { @MainActor in self?.onKey("KeyG", pressed) }
        }
    }

    /// Apple TV Siri Remote (`GCMicroGamepad`) mapping:
    /// - Touch surface / Clickpad ring: 360° analog movement (+ menu navigation)
    /// - Clickpad Center (`buttonA`): Attack / Chop / Confirm
    /// - Play / Pause (`buttonX`): Interact (Feed fire, Trade, Enter cave, Place torch)
    /// - Back / Menu (`buttonMenu`): Back / Close on press; hold 0.45s to open Hero Sheet (or Graphics on title)
    private func attachMicro(_ controller: GCController, _ mg: GCMicroGamepad) {
        activeController = controller
        activeIsExtended = false
        mg.reportsAbsoluteDpadValues = true
        mg.allowsRotation = false
        onStatus(controller.vendorName ?? "Siri Remote")

        mg.dpad.valueChangedHandler = { [weak self] _, x, y in
            Task { @MainActor in
                self?.onStick(Double(x), Double(y))
            }
        }
        mg.buttonA.pressedChangedHandler = { [weak self] _, _, pressed in
            Task { @MainActor in self?.onKey("Space", pressed) }
        }
        mg.buttonX.pressedChangedHandler = { [weak self] _, _, pressed in
            Task { @MainActor in self?.onKey("KeyE", pressed) }
        }
        mg.buttonMenu.pressedChangedHandler = { [weak self] _, _, pressed in
            Task { @MainActor in
                guard let self else { return }
                if pressed {
                    self.onKey("Escape", true)
                    self.remoteMenuHoldTask?.cancel()
                    self.remoteMenuHoldTask = Task { @MainActor [weak self] in
                        try? await Task.sleep(nanoseconds: 450_000_000)
                        guard !Task.isCancelled, let self else { return }
                        self.onKey("KeyC", true)
                        self.onKey("KeyC", false)
                    }
                } else {
                    self.remoteMenuHoldTask?.cancel()
                    self.remoteMenuHoldTask = nil
                    self.onKey("Escape", false)
                }
            }
        }
    }

    private func detach(_ controller: GCController) {
        if activeController === controller {
            remoteMenuHoldTask?.cancel()
            remoteMenuHoldTask = nil
            activeController = nil
            activeIsExtended = false
            onStick(0, 0)
            onStatus(nil)
        }
    }
}
