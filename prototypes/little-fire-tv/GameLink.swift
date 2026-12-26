@preconcurrency import GameKit

#if os(macOS)
import AppKit
typealias PlatformViewController = NSViewController
#else
import UIKit
typealias PlatformViewController = UIViewController
#endif

/// Something of Game Center's on its way to the main thread, used nowhere else after.
private struct Handed<Thing>: @unchecked Sendable { let thing: Thing }

/// Carries a fellowship over Game Center: finds players, and passes text between their games. It decides
/// nothing (`shared/arcade/little-fire/net/session.ts` does) and speaks `LinkWish` and `LinkNews` (`shared/arcade/bridge.ts`).
@MainActor
final class GameLink: NSObject {
    private let tell: (String) -> Void
    private var match: GKMatch? {
        didSet {
            #if !os(macOS)
            // A screensaver pauses the game, and with it everyone else's. Someone watching the fire presses nothing.
            UIApplication.shared.isIdleTimerDisabled = match != nil
            #endif
        }
    }
    private var players: [String: GKPlayer] = [:]
    /// Waiting for sign-in, and what to do then.
    private var pending: Wish?
    private var signingIn = false
    /// Game Center's answer comes once; after a no, only the device's Settings can sign in.
    private var signInRefused = false
    private var signInScreen: PlatformViewController?
    private var searching = false
    /// Every search is numbered, so an answer to one given up is thrown away.
    private var search = 0
    private var invitation: GKMatchmakerViewController?
    /// Once a player has used it, sign in at launch: invitations only reach a signed-in app.
    private static let usedKey = "felagUsed"

    private struct Wish: Decodable {
        let type, `do`: String
        let version: Int?
        let to, text: String?
        let sure: Bool?
    }

    /// `boot["link"]`: the Apple TV hosts before a Mac, and either before a phone, which may be locked at any moment.
    static var boot: [String: Any] {
        #if os(tvOS)
        let rank = 3
        #elseif os(macOS)
        let rank = 2
        #else
        let rank = 1
        #endif
        return ["rank": rank, "auto": ProcessInfo.processInfo.arguments.contains { ["--felag", "--couch"].contains($0) }]
    }

    init(tell: @escaping (String) -> Void) {
        self.tell = tell
        super.init()
        if UserDefaults.standard.bool(forKey: Self.usedKey) { signIn() }
    }

    /// True when the message was for this, and nobody else needs it.
    func handle(_ json: String) -> Bool {
        guard json.hasPrefix("{\"type\":\"link\"") else { return false }
        guard let wish = try? JSONDecoder().decode(Wish.self, from: Data(json.utf8)) else { return true }
        switch wish.do {
        case "send": send(wish)
        case "find", "invite": look(wish)
        case "more": more(wish.version ?? 0)
        case "close": if let match { GKMatchmaker.shared().finishMatchmaking(for: match) }
        case "leave": leave()
        case "log": print("FELAG", wish.text ?? "")
        default: break
        }
        return true
    }

    private func news(_ fields: [String: Any]) {
        var fields = fields
        fields["type"] = "link"
        guard let data = try? JSONSerialization.data(withJSONObject: fields) else { return }
        tell(String(decoding: data, as: UTF8.self))
    }

    private func refuse(_ why: String, _ error: Error? = nil, final: Bool = false) {
        if let error { print("FELAG", why, error) }
        news(["is": "refused", "why": why, "final": final])
    }

    // MARK: Signing in

    private func signIn() {
        guard !signingIn else { return }
        signingIn = true
        GKLocalPlayer.local.authenticateHandler = { [weak self] screen, error in
            MainActor.assumeIsolated { self?.signedIn(screen, error) }
        }
    }

    private func signedIn(_ screen: PlatformViewController?, _ error: Error?) {
        // Only interrupt with a sign-in someone asked for.
        if let screen { if pending != nil { present(screen) } else { signInScreen = screen }; return }
        signInScreen = nil
        guard GKLocalPlayer.local.isAuthenticated else {
            signInRefused = true
            if pending != nil { pending = nil; refuse("SIGN IN TO GAME CENTER IN SETTINGS", error, final: true) }
            return
        }
        UserDefaults.standard.set(true, forKey: Self.usedKey)
        GKLocalPlayer.local.register(self)
        if let wish = pending { pending = nil; look(wish) }
    }

    // MARK: Finding players

    private func request(_ version: Int) -> GKMatchRequest {
        let request = GKMatchRequest()
        request.minPlayers = 2
        request.maxPlayers = 3
        // Apps that could not understand each other are never matched.
        request.playerGroup = version
        return request
    }

    private func look(_ wish: Wish) {
        let me = GKLocalPlayer.local
        guard me.isAuthenticated else {
            guard !signInRefused else { return refuse("SIGN IN TO GAME CENTER IN SETTINGS", final: true) }
            pending = wish
            if let signInScreen { present(signInScreen) }
            return signIn()
        }
        guard !me.isMultiplayerGamingRestricted else { return refuse("THIS ACCOUNT MAY NOT PLAY WITH OTHERS", final: true) }
        guard match == nil, !searching else { return }
        let request = request(wish.version ?? 0)
        if wish.do == "invite" {
            guard let screen = GKMatchmakerViewController(matchRequest: request) else { return refuse("COULD NOT INVITE FRIENDS", final: true) }
            screen.matchmakerDelegate = self
            invitation = screen
            return present(screen)
        }
        searching = true
        search += 1
        let mine = search
        GKMatchmaker.shared().findMatch(for: request) { [weak self] match, error in
            let found = Handed(thing: match)
            DispatchQueue.main.async {
                guard let self, self.searching, self.search == mine else { found.thing?.disconnect(); return }
                self.searching = false
                if let match = found.thing { self.begin(match) } else { self.refuse("COULD NOT REACH GAME CENTER", error) }
            }
        }
    }

    private func more(_ version: Int) {
        guard let match, players.count < 2 else { return }
        // Nobody else about is no failure.
        GKMatchmaker.shared().addPlayers(to: match, matchRequest: request(version)) { error in
            if let error { print("FELAG no third player:", error.localizedDescription) }
        }
    }

    private func leave() {
        pending = nil
        search += 1
        if searching { GKMatchmaker.shared().cancel(); searching = false }
        if let invitation { dismiss(invitation); self.invitation = nil }
        match?.delegate = nil
        match?.disconnect()
        match = nil
        players = [:]
    }

    private func begin(_ found: GKMatch) {
        leave()
        match = found
        found.delegate = self
        news(["is": "found", "me": GKLocalPlayer.local.gamePlayerID])
        found.players.forEach(arrived)
    }

    private func isCurrent(_ id: ObjectIdentifier) -> Bool { match.map(ObjectIdentifier.init) == id }

    private func arrived(_ player: GKPlayer) {
        guard players[player.gamePlayerID] == nil else { return }
        players[player.gamePlayerID] = player
        news(["is": "here", "id": player.gamePlayerID])
    }

    private func send(_ wish: Wish) {
        guard let match, let to = wish.to, let player = players[to], let text = wish.text else { return }
        // The game sends again whatever is not confirmed, so a refusal here only costs time.
        try? match.send(Data(text.utf8), to: [player], dataMode: wish.sure == true ? .reliable : .unreliable)
    }

    // MARK: Game Center's own screens

    private func present(_ screen: PlatformViewController) {
        #if os(macOS)
        guard let window = NSApp.keyWindow ?? NSApp.windows.first(where: \.isVisible) else { return }
        let dialogs = GKDialogController.shared()
        dialogs.parentWindow = window
        // Sign-in hands over a plain screen, matchmaking one that Game Center shows itself.
        if let screen = screen as? NSViewController & GKViewController { dialogs.present(screen) }
        else { window.contentViewController?.presentAsSheet(screen) }
        #else
        let window = UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.keyWindow }.first
        var top = window?.rootViewController
        while let next = top?.presentedViewController { top = next }
        top?.present(screen, animated: true)
        #endif
    }

    private func dismiss(_ screen: PlatformViewController) {
        #if os(macOS)
        GKDialogController.shared().dismiss(screen)
        #else
        screen.dismiss(animated: true)
        #endif
    }
}

// Game Center does not promise which thread these arrive on.
extension GameLink: GKMatchDelegate {
    nonisolated func match(_ match: GKMatch, didReceive data: Data, fromRemotePlayer player: GKPlayer) {
        let from = player.gamePlayerID, text = String(decoding: data, as: UTF8.self), match = ObjectIdentifier(match)
        DispatchQueue.main.async {
            guard self.isCurrent(match) else { return }
            self.news(["is": "got", "from": from, "text": text])
        }
    }

    nonisolated func match(_ match: GKMatch, player: GKPlayer, didChange state: GKPlayerConnectionState) {
        let match = ObjectIdentifier(match), who = Handed(thing: player)
        DispatchQueue.main.async {
            guard self.isCurrent(match) else { return }
            let id = who.thing.gamePlayerID
            if state == .connected { self.arrived(who.thing) }
            else if state == .disconnected, self.players.removeValue(forKey: id) != nil {
                self.news(["is": "gone", "id": id])
            }
        }
    }

    nonisolated func match(_ match: GKMatch, didFailWithError error: Error?) {
        let match = ObjectIdentifier(match)
        DispatchQueue.main.async {
            guard self.isCurrent(match) else { return }
            self.refuse("THE CONNECTION BROKE", error)
        }
    }
}

extension GameLink: GKMatchmakerViewControllerDelegate, GKLocalPlayerListener {
    nonisolated func matchmakerViewControllerWasCancelled(_ screen: GKMatchmakerViewController) {
        DispatchQueue.main.async { self.closed(screen, why: "") }
    }
    nonisolated func matchmakerViewController(_ screen: GKMatchmakerViewController, didFailWithError error: Error) {
        DispatchQueue.main.async { self.closed(screen, why: "COULD NOT INVITE FRIENDS") }
    }
    nonisolated func matchmakerViewController(_ screen: GKMatchmakerViewController, didFind match: GKMatch) {
        let found = Handed(thing: match)
        DispatchQueue.main.async { self.begin(found.thing) }
    }
    private func closed(_ screen: GKMatchmakerViewController, why: String) {
        dismiss(screen)
        invitation = nil
        refuse(why, final: true)
    }
    nonisolated func player(_ player: GKPlayer, didAccept invite: GKInvite) {
        let accepted = Handed(thing: invite)
        DispatchQueue.main.async {
            guard self.match == nil, let screen = GKMatchmakerViewController(invite: accepted.thing) else { return }
            self.leave()
            screen.matchmakerDelegate = self
            self.invitation = screen
            self.present(screen)
        }
    }
}
