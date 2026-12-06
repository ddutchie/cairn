import Foundation
import GameController

/// Maps any MFi / Xbox / PlayStation / Switch Pro controller (`GCController`)
/// onto `NativeGameView`'s analog stick (`sendStick`) and keyboard actions (`sendKey`).
///
/// Works identically on macOS and tvOS (no AppKit/UIKit dependencies).
@MainActor
final class GameControllerDriver {
    private let onKey: (String, Bool) -> Void
    private let onStick: (Double, Double) -> Void
    private let onStatus: (String?) -> Void

    private var observers: [NSObjectProtocol] = []
    private var activeController: GCController?
    private var rtDown = false
    private var ltDown = false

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
        if activeController == nil, let next = all.first(where: { $0.extendedGamepad != nil }) {
            attach(next)
        }
    }

    func stop() {
        GCController.stopWirelessControllerDiscovery()
        for obs in observers { NotificationCenter.default.removeObserver(obs) }
        observers.removeAll()
        activeController = nil
    }

    private func attach(_ controller: GCController) {
        guard let gp = controller.extendedGamepad else { return }
        activeController = controller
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

    private func detach(_ controller: GCController) {
        if activeController === controller {
            activeController = nil
            onStick(0, 0)
            onStatus(GCController.controllers().first?.vendorName)
            if let fallback = GCController.controllers().first(where: { $0 !== controller }) {
                attach(fallback)
            }
        }
    }
}
