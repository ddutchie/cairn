import GameKit
import SwiftUI

#if os(macOS)
typealias PlatformViewController = NSViewController
#else
typealias PlatformViewController = UIViewController
#endif

@main struct LinkProbeApp: App {
    @StateObject private var link = Link()
    @Environment(\.scenePhase) private var phase

    var body: some Scene {
        WindowGroup {
            LinkScreen(link: link)
                .onAppear { link.start() }
                .onChange(of: phase) { _, now in link.note("this app is now \(now)") }
        }
    }
}

/// Signs in to Game Center, finds players and measures the connection to each. Everything it learns goes to the log.
final class Link: NSObject, ObservableObject {
    static let snapshotsPerSecond = 15.0
    static let snapshotBytes = 400
    static let blockSizes = [1_000, 8_000, 16_000, 64_000, 100_000, 256_000]

    @Published private(set) var lines: [String] = []
    @Published private(set) var status = "Starting"
    @Published private(set) var signedIn = false
    @Published private(set) var searching = false
    @Published private(set) var connected = false

    private struct Peer {
        var name: String
        var window = LinkWindow()
        var lastHeard = CACurrentMediaTime()
        var quiet = false
    }

    private var match: GKMatch?
    private var peers: [String: Peer] = [:]
    private var timers: [Timer] = []
    private var sequence: UInt32 = 0
    private var started = false
    private var searchBegan = 0.0
    #if os(macOS)
    private var awake: NSObjectProtocol?
    #endif
    private let auto = ProcessInfo.processInfo.arguments.contains("--auto")
    private let stamp: DateFormatter = { let f = DateFormatter(); f.dateFormat = "HH:mm:ss.SSS"; return f }()
    private let file: FileHandle? = {
        // tvOS keeps no Documents folder for apps, so the log lives in Caches on both.
        guard let folder = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first else { return nil }
        let url = folder.appendingPathComponent("link-log.txt")
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        if !FileManager.default.fileExists(atPath: url.path) { FileManager.default.createFile(atPath: url.path, contents: nil) }
        let handle = try? FileHandle(forWritingTo: url)
        _ = try? handle?.seekToEnd()
        return handle
    }()

    func note(_ text: String) {
        let line = "\(stamp.string(from: Date())) \(text)"
        print("LINK", line)
        try? file?.write(contentsOf: Data((line + "\n").utf8))
        lines.append(line)
        if lines.count > 200 { lines.removeFirst(lines.count - 200) }
    }

    // MARK: Signing in

    func start() {
        guard !started else { return }
        started = true
        setlinebuf(stdout) // so a log sent to a file is up to date
        #if os(macOS)
        awake = ProcessInfo.processInfo.beginActivity(options: [.userInitiated, .idleDisplaySleepDisabled], reason: "Measuring a connection")
        let system = "macOS \(ProcessInfo.processInfo.operatingSystemVersionString)"
        #else
        UIApplication.shared.isIdleTimerDisabled = true
        let system = "\(UIDevice.current.systemName) \(UIDevice.current.systemVersion)"
        #endif
        note("=== \(system), \(Bundle.main.bundleIdentifier ?? "?")")
        note("Game Center allows \(GKMatchRequest.maxPlayersAllowedForMatch(of: .peerToPeer)) players in a direct match")
        status = "Signing in to Game Center"
        GKLocalPlayer.local.authenticateHandler = { [weak self] screen, error in
            DispatchQueue.main.async { self?.authenticated(screen, error) }
        }
    }

    private func authenticated(_ screen: PlatformViewController?, _ error: Error?) {
        if let screen { note("Game Center wants a sign-in"); present(screen); return }
        if let error { note("sign-in failed: \(describe(error))") }
        let now = GKLocalPlayer.local.isAuthenticated
        guard now != signedIn || !now else { return }
        signedIn = now
        status = now ? "Signed in" : "Not signed in. Check Settings, Game Center"
        guard now else { return }
        // A short code instead of the name: two devices with the same code are the same player, and cannot match.
        let code = GKLocalPlayer.local.gamePlayerID.utf8.reduce(UInt32(2_166_136_261)) { ($0 ^ UInt32($1)) &* 16_777_619 } % 10_000
        note("signed in as player code \(code), multiplayer restricted: \(GKLocalPlayer.local.isMultiplayerGamingRestricted)")
        GKLocalPlayer.local.register(self)
        if auto { find() }
    }

    // MARK: Finding players

    private var request: GKMatchRequest {
        let request = GKMatchRequest()
        request.minPlayers = 2
        request.maxPlayers = 3
        return request
    }

    func find() {
        guard signedIn, !searching, match == nil else { return }
        searching = true
        searchBegan = CACurrentMediaTime()
        status = "Looking for players"
        note("joined the queue")
        GKMatchmaker.shared().findMatch(for: request) { [weak self] match, error in
            DispatchQueue.main.async {
                guard let self, self.searching else { match?.disconnect(); return }
                self.searching = false
                if let match {
                    self.note(String(format: "match found after %.1f s", CACurrentMediaTime() - self.searchBegan))
                    self.begin(match)
                } else {
                    self.status = "No match"
                    self.note("queue failed: \(error.map(self.describe) ?? "no reason given")")
                }
            }
        }
    }

    func invite() {
        guard signedIn, !searching, match == nil, let screen = GKMatchmakerViewController(matchRequest: request) else { return }
        screen.matchmakerDelegate = self
        note("opened the invitation screen")
        present(screen)
    }

    func stop() {
        if searching { GKMatchmaker.shared().cancel(); searching = false; note("left the queue") }
        if match != nil { note("left the match") }
        end("Signed in")
    }

    private func end(_ status: String) {
        timers.forEach { $0.invalidate() }
        timers = []
        report()
        match?.delegate = nil
        match?.disconnect()
        match = nil
        peers = [:]
        connected = false
        self.status = status
    }

    // MARK: Measuring

    private func begin(_ found: GKMatch) {
        guard match == nil else { found.disconnect(); return }
        match = found
        connected = true
        sequence = 0
        found.delegate = self
        found.players.forEach { arrived($0) }
        waitingStatus()
        every(1 / Self.snapshotsPerSecond) { $0.sendSnapshot() }
        every(0.5) { $0.send(.reliablePing, .reliable) }
        every(0.25) { $0.listenForSilence() }
        every(10) { $0.report() }
        // Once the first readings are in, so the big messages do not disturb them.
        timers.append(Timer.scheduledTimer(withTimeInterval: 25, repeats: false) { [weak self] _ in self?.sendBlocks() })
    }

    private func every(_ seconds: Double, _ work: @escaping (Link) -> Void) {
        timers.append(Timer.scheduledTimer(withTimeInterval: seconds, repeats: true) { [weak self] _ in self.map(work) })
    }

    private func waitingStatus() {
        guard let match else { return }
        let waiting = match.expectedPlayerCount
        status = "Connected to \(peers.count)" + (waiting > 0 ? ", waiting for \(waiting)" : "")
    }

    private func arrived(_ player: GKPlayer) {
        guard peers[player.gamePlayerID] == nil else { return }
        // Numbers, not account names: the log is meant to be passed around.
        peers[player.gamePlayerID] = Peer(name: "player \(peers.count + 2)")
        note("\(peers[player.gamePlayerID]!.name) connected, still expecting \(match?.expectedPlayerCount ?? 0)")
        chooseHost()
    }

    private func chooseHost() {
        guard let match, match.expectedPlayerCount == 0 else { return }
        match.chooseBestHostingPlayer { [weak self] player in
            DispatchQueue.main.async {
                guard let self else { return }
                let name = player.map { $0.gamePlayerID == GKLocalPlayer.local.gamePlayerID ? "this device" : self.peers[$0.gamePlayerID]?.name ?? "someone unknown" }
                self.note("Game Center's best host: \(name ?? "no answer")")
            }
        }
    }

    private func sendSnapshot() {
        send(.snapshot, .unreliable, padding: Self.snapshotBytes)
        if sequence % 3 == 0 { send(.ping, .unreliable) }
    }

    private func send(_ kind: LinkPacket.Kind, _ mode: GKMatch.SendDataMode, padding: Int = 0) {
        guard let match, !peers.isEmpty else { return }
        if kind == .snapshot { sequence += 1 }
        let packet = LinkPacket(kind, sequence: sequence, time: CACurrentMediaTime())
        do { try match.sendData(toAllPlayers: packet.encoded(paddedTo: padding), with: mode) }
        catch { note("could not send \(kind): \(describe(error))") }
    }

    func sendBlocks() {
        guard let match, !peers.isEmpty else { return }
        for size in Self.blockSizes {
            let packet = LinkPacket(.block, sequence: 0, time: CACurrentMediaTime(), size: UInt32(size))
            do { try match.sendData(toAllPlayers: packet.encoded(paddedTo: size), with: .reliable); note("sent a block of \(size) bytes") }
            catch { note("a block of \(size) bytes was refused: \(describe(error))") }
        }
    }

    private func listenForSilence() {
        let now = CACurrentMediaTime()
        for id in peers.keys where !peers[id]!.quiet && now - peers[id]!.lastHeard > 2 {
            peers[id]!.quiet = true
            note("\(peers[id]!.name) has gone quiet")
        }
    }

    private func report() {
        for id in peers.keys.sorted() {
            note("\(peers[id]!.name): \(peers[id]!.window.summary)")
            peers[id]!.window = LinkWindow()
        }
    }

    private func received(_ data: Data, from id: String, at now: Double) {
        guard var peer = peers[id], let packet = LinkPacket(data) else { return }
        let gap = now - peer.lastHeard
        peer.window.silence(gap)
        peer.lastHeard = now
        if peer.quiet { peer.quiet = false; note(String(format: "%@ is back after %.1f s", peer.name, gap)) }
        switch packet.kind {
        case .snapshot: peer.window.snapshot(packet.sequence)
        case .pong: peer.window.trip(now - packet.time, reliable: false)
        case .reliablePong: peer.window.trip(now - packet.time, reliable: true)
        case .blockReceived: note(String(format: "%@ has the block of %d bytes, %.0f ms there and back", peer.name, packet.size, (now - packet.time) * 1000))
        case .block: note("\(peer.name) sent a block of \(packet.size) bytes, \(data.count) arrived")
        case .ping, .reliablePing: break
        }
        peers[id] = peer
    }

    #if os(macOS)
    private func present(_ screen: PlatformViewController) {
        guard let window = NSApp.keyWindow ?? NSApp.windows.first(where: \.isVisible) else { note("nowhere to show a Game Center screen"); return }
        let dialogs = GKDialogController.shared()
        dialogs.parentWindow = window
        // Sign-in hands over a plain screen, matchmaking one that Game Center shows itself.
        if let screen = screen as? NSViewController & GKViewController { dialogs.present(screen) }
        else { window.contentViewController?.presentAsSheet(screen) }
    }

    private func dismiss(_ screen: PlatformViewController) { GKDialogController.shared().dismiss(screen) }
    #else
    private func dismiss(_ screen: PlatformViewController) { screen.dismiss(animated: true) }

    private func present(_ screen: PlatformViewController) {
        let window = UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.keyWindow }.first
        var top = window?.rootViewController
        while let next = top?.presentedViewController { top = next }
        if let top { top.present(screen, animated: true) } else { note("nowhere to show a Game Center screen") }
    }
    #endif

    private func describe(_ error: Error) -> String {
        let error = error as NSError
        let cause = (error.userInfo[NSUnderlyingErrorKey] as? NSError).map { " (\($0.domain) \($0.code): \($0.localizedDescription))" } ?? ""
        return "\(error.localizedDescription) [\(error.domain) \(error.code)]\(cause)"
    }
}

// Game Center does not promise which thread these arrive on.
extension Link: GKMatchDelegate {
    func match(_ match: GKMatch, didReceive data: Data, fromRemotePlayer player: GKPlayer) {
        let now = CACurrentMediaTime(), id = player.gamePlayerID
        // Answer at once, so the round trip measures the connection and not this app's queue.
        if let packet = LinkPacket(data) {
            let answer: (LinkPacket.Kind, GKMatch.SendDataMode)? = switch packet.kind {
            case .ping: (.pong, .unreliable)
            case .reliablePing: (.reliablePong, .reliable)
            case .block: (.blockReceived, .reliable)
            default: nil
            }
            if let (kind, mode) = answer {
                try? match.send(LinkPacket(kind, sequence: packet.sequence, time: packet.time, size: packet.size).encoded(), to: [player], dataMode: mode)
            }
        }
        DispatchQueue.main.async { self.received(data, from: id, at: now) }
    }

    func match(_ match: GKMatch, player: GKPlayer, didChange state: GKPlayerConnectionState) {
        DispatchQueue.main.async {
            guard match === self.match else { return }
            if state == .connected { self.arrived(player) }
            else if let peer = self.peers[player.gamePlayerID] {
                self.note(String(format: "%@ disconnected, last heard %.1f s before", peer.name, CACurrentMediaTime() - peer.lastHeard))
                self.peers[player.gamePlayerID] = nil
            }
            self.waitingStatus()
        }
    }

    func match(_ match: GKMatch, didFailWithError error: Error?) {
        DispatchQueue.main.async {
            guard match === self.match else { return }
            self.note("the match failed: \(error.map(self.describe) ?? "no reason given")")
            self.end("The match failed")
        }
    }
}

extension Link: GKMatchmakerViewControllerDelegate, GKLocalPlayerListener {
    func matchmakerViewControllerWasCancelled(_ screen: GKMatchmakerViewController) {
        dismiss(screen)
        note("closed the invitation screen")
    }
    func matchmakerViewController(_ screen: GKMatchmakerViewController, didFailWithError error: Error) {
        dismiss(screen)
        note("invitation failed: \(describe(error))")
    }
    func matchmakerViewController(_ screen: GKMatchmakerViewController, didFind match: GKMatch) {
        dismiss(screen)
        note("match found by invitation")
        begin(match)
    }
    func player(_ player: GKPlayer, didAccept invite: GKInvite) {
        DispatchQueue.main.async {
            self.note("accepted an invitation")
            self.stop()
            guard let screen = GKMatchmakerViewController(invite: invite) else { return }
            screen.matchmakerDelegate = self
            self.present(screen)
        }
    }
}

private struct LinkScreen: View {
    @ObservedObject var link: Link

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text("Little Fire link test").font(.headline)
            Text(link.status).font(.title3)
            HStack(spacing: 16) {
                if link.connected {
                    Button("Send blocks") { link.sendBlocks() }
                    Button("Leave") { link.stop() }
                } else if link.searching {
                    Button("Stop looking") { link.stop() }
                } else {
                    Button("Find players") { link.find() }
                    Button("Invite") { link.invite() }
                }
            }
            .buttonStyle(.borderedProminent)
            .disabled(!link.signedIn)
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 4) {
                    ForEach(Array(link.lines.enumerated().reversed()), id: \.offset) { Text($0.element) }
                }
                .font(.caption.monospaced())
                .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
        .padding()
    }
}
