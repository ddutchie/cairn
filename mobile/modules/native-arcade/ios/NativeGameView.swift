import Foundation
import ImageIO
@preconcurrency import Metal
#if canImport(MetalFX)
import MetalFX
#endif
import os
import QuartzCore
import simd
#if os(iOS) || os(tvOS)
import UIKit
typealias PlatformView = UIView
typealias PlatformEdgeInsets = UIEdgeInsets
#else
import AppKit
typealias PlatformView = NSView
typealias PlatformEdgeInsets = NSEdgeInsets
#endif

/// The engine belongs to this serial queue. Only immutable requests and replies cross to the view.
private final class NativeTerrainWorker: @unchecked Sendable {
    private let queue = DispatchQueue(label: "cairn.terrain", qos: .userInitiated)
    private let source: String
    private var engine: ScriptEngine?

    init(source: String) { self.source = source }

    func submit(_ request: String, complete: @escaping @Sendable (String?) -> Void) {
        queue.async { [self] in
            autoreleasepool {
                if engine == nil {
                    engine = ScriptEngines.make()
                    try? engine?.run(source: source)
                }
                complete(engine?.callGlobal("buildTerrainJSON", request))
            }
        }
    }
}

/// JS profile spans per frame (NativeGame.js `spanIndex` writes into a 32-float
/// profile; both sides grow together). File scope: a `static let` would be
/// main-actor isolated and unusable in `BenchPhase`'s nonisolated defaults.
private let kProfileSpans = 32

@MainActor
final class NativeGameView: PlatformView {
    private nonisolated static let signposter = OSSignposter(subsystem: "dev.cairn.arcade", category: .pointsOfInterest)
    #if os(iOS) || os(tvOS)
    override class var layerClass: AnyClass { CAMetalLayer.self }
    private var metalLayer: CAMetalLayer { layer as! CAMetalLayer }
    #else
    private let metalLayer = CAMetalLayer()
    override var isFlipped: Bool { true }
    // Keyboard focus stays with the host page (Cairn's WebContents), which
    // forwards keys over `arcade:key` and keeps Escape for its own menu.
    override var acceptsFirstResponder: Bool { false }
    #endif

    var report: ((String) -> Void)?
    var perf: (([String: Any]) -> Void)?
    // tvOS has no EDR opt-in on CAMetalLayer, so headroom over white (limit 2) is either
    // clipped or, on an HDR output, shown as over-bright and washed out. Stay in SDR there.
    #if os(tvOS)
    private static let defaultHDR = false
    #else
    private static let defaultHDR = true
    #endif
    var hdr = defaultHDR {
        didSet {
            #if !os(tvOS)
            metalLayer.wantsExtendedDynamicRangeContent = hdr
            #endif
        }
    }
    #if os(iOS) || os(tvOS)
    var hudInsets: PlatformEdgeInsets = .zero {
        didSet { if hudInsets != oldValue { setNeedsLayout() } }
    }
    #else
    var hudInsets = NSEdgeInsets(top: 0, left: 0, bottom: 0, right: 0) {
        didSet { needsLayout = true }
    }
    #endif
    /// After init, every call into the game script goes through here, off the main thread.
    private let script: NativeGameScript
    /// A second, game-less copy of the script on its own VM and queue, only for rendering sounds:
    /// an ambience bed takes 150–300 ms to synthesize on an A12, which on the game queue held the
    /// next frame back by as long. Built off the main thread; sounds asked for before it is ready
    /// wait for it, and render on the game queue only if it cannot be built.
    private var audioScript: NativeGameScript?
    private var audioWaiting: [(String, String, @MainActor @Sendable (Double, Data) -> Void)]? = []
    /// The script's last frame, copied out and waiting to be encoded.
    private var readyFrame: FrameData?
    private var scriptBusy = false
    /// Live game views in this process: more than one means a closed game was never freed.
    nonisolated(unsafe) static var live = 0
    private let device: MTLDevice
    private let queue: MTLCommandQueue
    /// The builds of a scene shader. `plain` is the game as played. `full` adds the debug views, and `cut` the
    /// camera cutaway's discard as well, for the shadows view: a shader that can discard turns off the GPU's
    /// hidden-surface removal for everything it draws, so every overlapping wall was shaded in full.
    private enum SceneBuild: Int { case plain, full, cut }
    private enum SceneSurface: Int, CaseIterable {
        case land = 1, grass, river, world, mesh
        /// Cave water and polished props, drawn as resident meshes (`transform[5].y > 0.5`): RT reflections and foam
        /// stay on a pipeline of their own so other meshes don't pay the RT intersector's register cost.
        case waterMesh
        var vertex: String {
            switch self {
            case .land: "nativeLandVertex"
            case .grass: "nativeGrassVertex"
            case .river: "nativeRiverVertex"
            case .world: "nativeWorldVertex"
            case .mesh, .waterMesh: "nativeMeshVertex"
            }
        }
        /// `nativeKind` in the shader.
        var kind: Int32 { Int32(min(rawValue, 4)) }
        var tracesWater: Bool { self == .river || self == .waterMesh }
    }
    private let plainPipelines: [SceneSurface: MTLRenderPipelineState]
    /// `full` and `cut` are compiled when a debug view first asks for them.
    private var debugPipelines: [String: MTLRenderPipelineState] = [:]
    private let makeScenePipeline: (SceneSurface, SceneBuild) throws -> MTLRenderPipelineState
    private var sceneBuild = SceneBuild.plain
    private func scenePipeline(_ surface: SceneSurface) -> MTLRenderPipelineState {
        let plain = plainPipelines[surface]!
        if sceneBuild == .plain { return plain }
        let key = "\(surface) \(sceneBuild)"
        if let made = debugPipelines[key] { return made }
        let made = (try? makeScenePipeline(surface, sceneBuild)) ?? plain
        debugPipelines[key] = made
        return made
    }
    /// While the cutaway is on, a depth-only prepass (`nativeCutDepth`) does the cut, then the scene is
    /// shaded once per pixel by the discard-free pipelines against that depth (`depthEqualState`).
    private let cutDepthPipelines: [String: MTLRenderPipelineState]
    /// Depth-only pre-pass pipelines (no color attachments) for same-frame depth-buffer RT shadows + Early-Z.
    private let depthOnlyPipelines: [String: MTLRenderPipelineState]
    /// Land, river and water meshes drawn again for what they mirror (nativeReflectFragment); empty without ray tracing.
    private let reflectPipelines: [MTLRenderPipelineState]
    private var reflectMap: MTLTexture?
    private let cutDepthOnlyPipelines: [String: MTLRenderPipelineState]
    private let depthEqualState: MTLDepthStencilState
    private let grassEnabled = !ProcessInfo.processInfo.arguments.contains("--no-grass")
    private let shadowWorldPipeline: MTLRenderPipelineState
    private let shadowCasterPipeline: MTLRenderPipelineState
    private let shadowMeshPipeline: MTLRenderPipelineState
    private let directionalShadows = !ProcessInfo.processInfo.arguments.contains("--no-directional-shadows")
    private let shadowDebug = ProcessInfo.processInfo.arguments.contains("--shadow-debug")
    private let shadowDepth: MTLTexture
    private let pointWorldPipeline: MTLRenderPipelineState
    private let pointCasterPipeline: MTLRenderPipelineState
    private let pointMeshPipeline: MTLRenderPipelineState
    private let pointDepth: MTLTexture
    private let pointShadows = !ProcessInfo.processInfo.arguments.contains("--no-point-shadows")
    private let pointDebug = ProcessInfo.processInfo.arguments.contains("--point-shadow-debug")
    private static let pointTileSize = 256
    private let residentMeshes = !ProcessInfo.processInfo.arguments.contains("--stream-meshes")
    private let metalSway = !ProcessInfo.processInfo.arguments.contains("--cpu-sway")
    private let residentRiver = !ProcessInfo.processInfo.arguments.contains("--stream-river")
    private let overlayPipeline: MTLRenderPipelineState
    private let skyPipeline: MTLRenderPipelineState
    private let billboardPipeline: MTLRenderPipelineState
    private let skyDepthState: MTLDepthStencilState
    private let billboardDepthState: MTLDepthStencilState
    private let skyEnabled = !ProcessInfo.processInfo.arguments.contains("--flat-sky")
    private var backdropTexture: MTLTexture?
    private var backdropBytes: MTLBuffer?
    private var billboards: MTLBuffer?
    // Hardware ray tracing for reflections and foam; `--no-rt` is the control (sky-tinted fallback).
    private let rayScene: NativeRayScene?
    /// `--quality low|balanced|high` (default high), the WebGL arcade's tier names. Low keeps the
    /// raster passes (shadow maps, screen-space AO, fog); balanced adds ray-traced reflections,
    /// foam and denoised GI, depth of field and wide bloom; high adds traced shadows with bent trees.
    /// The flag's low starts without ray tracing at all; low from the menu or from heat, on a GPU that
    /// has it, keeps the traced light and renders fewer pixels (see `tracing`).
    /// `--no-…` flags still turn single features off. `--adaptive-quality` steps down a tier while
    /// the phone is at thermal state serious or worse, and back up after 20 s cooler.
    enum Quality: Int, Comparable {
        case low, balanced, high
        static func < (a: Quality, b: Quality) -> Bool { a.rawValue < b.rawValue }
        var name: String { ["low", "balanced", "high"][rawValue] }
    }
    private static let startQuality: Quality = {
        let args = ProcessInfo.processInfo.arguments
        if let i = args.firstIndex(of: "--quality"), i + 1 < args.count {
            return ["low": .low, "balanced": .balanced][args[i + 1]] ?? .high
        }
        // Default to high across platforms (non-RT boxes clamp to low when rayScene is nil;
        // adaptiveQuality still steps down high -> balanced if a fanless device ever gets warm).
        return .high
    }()
    private var targetQuality = startQuality
    private var quality = startQuality
    private let adaptiveQuality: Bool
    private var coolSince: CFTimeInterval = 0
    private var hotStepAt: CFTimeInterval = 0
    private let allowRTGI = !ProcessInfo.processInfo.arguments.contains("--no-rt-gi")
    /// Passes switched off from the perf HUD's settings rows (fx.passesOff), to inspect each one.
    private var passOff: Set<String> = []
    private func passOn(_ key: String) -> Bool { !passOff.contains(key) }
    /// Ray tracing stays on at every quality where the GPU has it: on the A19, SSGI and shadow maps
    /// took a third more GPU time than the traced passes they stood in for, so a hot device got hotter.
    /// There, low traces the same light over fewer pixels (`taauRatio`).
    private var tracing: Bool { rayScene != nil }
    private var rtGI: Bool { allowRTGI && tracing && passOn("rtgi") }
    /// `--gpu-timers`: per-pass GPU time in each report.
    private var gpuTimers: NativeGPUTimers?
    /// Ray-traced surface shadows (sun and every point light); the maps stay for fog and the fallback.
    private let allowRTShadows = !ProcessInfo.processInfo.arguments.contains("--no-rt-shadows")
    private var rtShadows: Bool { allowRTShadows && quality >= .high && passOn("rtshadows") }
    // Denoised GI: accumulated history and frame count (ping-pong), blur scratch, result.
    private var giHistory: [MTLTexture] = []
    private var giCount: [MTLTexture] = []
    private var giTemp: MTLTexture?
    private var giFinal: MTLTexture?
    private var giFrame = 0
    private var giValid = false
    private var giTracePipeline: MTLRenderPipelineState?
    // Half-res same-frame depth-buffer RT shadows: ping-pong history + edge-aware filtered mask (.rgba8Unorm).
    private var rtShadowTracePipeline: MTLRenderPipelineState?
    private var rtShadowFilterPipeline: MTLRenderPipelineState?
    private var rtShadowHistory: [MTLTexture] = []
    private var rtShadowFinal: MTLTexture?
    private var rtShadowFrame = 0
    private var rtShadowValid = false
    private var shadowMapFrame = 0
    private var shadowMapsValid = false
    // GI probe grid (nativeProbeUpdate): two ping-pong ambient-cube textures round the hero.
    private var probePipeline: MTLComputePipelineState?
    private var probeTextures: [MTLTexture] = []
    private var probeFlip = 0
    private var probeFrame: Float = 0
    private var probeReset = true
    private var probeCenter: [Double]?
    private var probeDebugPipeline: MTLRenderPipelineState?
    private var acousticsPipeline: MTLComputePipelineState?
    private var hearingPipeline: MTLComputePipelineState?
    /// The grid the last probe update used, for the debug view (drawn before this frame's update).
    private var lastProbeGrid = [SIMD4<Float>](repeating: .zero, count: 2)
    private static let probeN = 24, probeNZ = 6
    private static let probeSpacing: Float = 12, probeSpacingZ: Float = 8
    private static let probesOn = !ProcessInfo.processInfo.arguments.contains("--no-probes")
    private var giFilterPipeline: MTLRenderPipelineState?
    /// Screen-space GI where there is no traced GI (no ray tracing, or Low on a device that has it).
    /// `--no-ssgi` turns it off (the screen-space AO pass comes back).
    private var ssgiPipeline: MTLRenderPipelineState?
    /// World-space 3D radiance volume (64×64×24) for non-RT off-screen GI bounce (ports WebGL's radiance-vol.ts).
    private var radVolPipeline: MTLComputePipelineState?
    private var radVolTextures: [MTLTexture] = []
    private var radVolIdx = 0
    private var radVolOrigin = SIMD3<Float>.zero
    private var radVolValid = false
    private static let allowSSGI = !ProcessInfo.processInfo.arguments.contains("--no-ssgi")
    private static let allowRadVol = !ProcessInfo.processInfo.arguments.contains("--no-radvol")
    private static let allowSSR = !ProcessInfo.processInfo.arguments.contains("--no-ssr")
    /// The filter's frame counts for screen-space GI: one texture held at 8 (no accumulation).
    private var ssgiCountReady = false
    // Pass views: `--view NAME` shows one pass's output in place of the frame (post passes
    // off, TAA still accumulating). `--view-cycle` steps through them every 3 s;
    // `--capture-views` writes Documents/view-NAME.png for each, one second apart.
    static let passViews = ["final", "ao", "gi", "gi-raw", "reflect", "foam", "albedo", "normal", "light", "probes", "shadow", "rays", "specocc"]
    static let probeView = 9
    /// The fog march on its own (the --fog-debug resolve), chosen at runtime.
    static let raysView = 11
    private static let fixedView: Int = {
        let args = ProcessInfo.processInfo.arguments
        guard let i = args.firstIndex(of: "--view"), i + 1 < args.count else { return 0 }
        return passViews.firstIndex(of: args[i + 1]) ?? 0
    }()
    private static let viewCycle = ProcessInfo.processInfo.arguments.contains("--view-cycle")
    private static let captureViews = ProcessInfo.processInfo.arguments.contains("--capture-views")
    private var requestedView: Int?
    private var passView = 0
    private static let freezeFrame = captureViews ? viewWarmup : argInt("--freeze") ?? 0
    private static let viewWarmup = 600
    private let presentPipeline: MTLRenderPipelineState
    private let bloomExtractPipeline: MTLRenderPipelineState
    private let bloomBlurPipeline: MTLRenderPipelineState
    private let bloomAddPipeline: MTLRenderPipelineState
    private let bloomEnabled = !ProcessInfo.processInfo.arguments.contains("--no-bloom")
    private let aoPipeline: MTLRenderPipelineState
    private let aoEnabled = !ProcessInfo.processInfo.arguments.contains("--no-ao")
    private let aoDebug = ProcessInfo.processInfo.arguments.contains("--ao-debug")
    private let fogPipeline: MTLRenderPipelineState
    /// The march for the usual frame (`nativePlainFog`); `fogPipeline` covers every other one.
    private let plainFogPipeline: MTLRenderPipelineState
    private var plainFog = false
    private let fogResolvePipeline: MTLRenderPipelineState
    private let fogDebugPipeline: MTLRenderPipelineState
    private let fogEnabled = !ProcessInfo.processInfo.arguments.contains("--no-fog")
    private let fogDebug = ProcessInfo.processInfo.arguments.contains("--fog-debug")
    private var fogVolume: MTLTexture?
    /// Fog history (half res, ping-pong) for the temporal resolve; needs TAA's previous camera.
    private var fogHistory: [MTLTexture] = []
    private var fogFrame = 0
    private var fogValid = false
    /// Fog at the full render size instead of half (`--fog-full`), and a forced march step count (`--fog-steps`).
    private static let grainScreen = !ProcessInfo.processInfo.arguments.contains("--grain-game")
    private static let fogFull = ProcessInfo.processInfo.arguments.contains("--fog-full")
    private static let fogSteps = argInt("--fog-steps")
    /// `--shadow-rays N`: at most N point lights trace a shadow ray (profiling).
    private static let shadowRaysArg = argInt("--shadow-rays")
    /// `--ssgi-slices N` (1-3): SSGI directions a frame, over the settings' choice.
    private static let ssgiSlicesArg = argInt("--ssgi-slices").map { min(3, max(1, $0)) }
    /// Ray-traced shadows on a checkerboard: each pixel traces every other frame and borrows its
    /// horizontal neighbour's answer in between, so half the rays; TAA blends the two.
    private static let shadowChecker = !ProcessInfo.processInfo.arguments.contains("--shadow-full")
    private let fogTemporal = !ProcessInfo.processInfo.arguments.contains("--no-fog-temporal")
    private let skipBlobShadows = !ProcessInfo.processInfo.arguments.contains("--blob-shadows")
    private var bloomA: MTLTexture?
    /// The lit scene with mips, for SSGI's cone-style prefiltered bounce taps (aogi.ts `tapLod`).
    private var ssgiScene: MTLTexture?
    /// Black 1×1 stand-in for a pass input that is off (SSGI's bloom without bloom).
    private lazy var blackTexture: MTLTexture? = {
        let d = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: .rgba16Float, width: 1, height: 1, mipmapped: false)
        d.usage = .shaderRead
        d.storageMode = .shared
        let t = device.makeTexture(descriptor: d)
        var zero = [UInt16](repeating: 0, count: 4)
        t?.replace(region: MTLRegionMake2D(0, 0, 1, 1), mipmapLevel: 0, withBytes: &zero, bytesPerRow: 8)
        return t
    }()
    private var bloomB: MTLTexture?
    /// Wide bloom (fb.bloomWide): the half-res bloom blurred again at quarter res, for a soft halo.
    private var wideA: MTLTexture?
    private var wideB: MTLTexture?
    private let depthState: MTLDepthStencilState
    private var depth: MTLTexture?
    private var color: MTLTexture?
    private struct TerrainChunk {
        let buffer: MTLBuffer
        let vertices: Int
        let bounds: SIMD4<Float>?
    }
    private let flatTerrain = ProcessInfo.processInfo.arguments.contains("--flat-terrain")
    private var terrainChunks: [String: TerrainChunk] = [:]
    private var uploadedTerrainVertices = 0
    private var river: MTLBuffer?
    private var riverCount = 0
    private var grassTemplate: MTLBuffer?
    private var grassTemplateCount = 0
    private var grass: MTLBuffer?
    private var grassBufferCount = 0
    private var grassCount = 0
    private var puddleTexture: MTLTexture?
    private var blueNoise: MTLTexture?
    private var puddleBytes: MTLBuffer?
    private var shadowCasters: MTLBuffer?
    private var meshes: [Int: (buffer: MTLBuffer, vertices: Int)] = [:]
    private var instances: MTLBuffer?
    private var world: MTLBuffer?
    private var overlay: MTLBuffer?
    private var uniforms: MTLBuffer?
    private var drawLink: CADisplayLink?
    /// CADisplayLink retains its target, so pointing it at the view kept closed
    /// games alive (`deinit` never ran). The proxy breaks the cycle with a weak view.
    @MainActor
    private final class DisplayLinkProxy: NSObject {
        weak var view: NativeGameView?
        @objc func tick(_ link: CADisplayLink) { view?.tick(link) }
    }
    // Buffers JS rewrites every frame rotate through three slots, so the CPU can
    // build frame N+1 while the GPU still reads frame N. `--serial` is the control.
    private struct FrameBuffers { var uniforms, world, overlay, instances, shadowCasters, billboards: MTLBuffer? }
    private var frameBuffers = [FrameBuffers](repeating: FrameBuffers(), count: 3)
    private var frameSlot = 0
    private var inFlight = 0
    // When nextDrawable blocks, every drawable is queued for display: the game has
    // drifted a refresh ahead and stays there, adding a frame of latency. Skipping
    // one tick lets the display drain the queue.
    private var drainNext = false
    private let maxInFlight = ProcessInfo.processInfo.arguments.contains("--serial") ? 1 : 2
    // Temporal AA. The scene renders at `--crisp N` × game pixels (1, 2 or 4) with a
    // sub-pixel jitter; the resolve blends it into a history at the same size, or, with
    // `--taau`, renders at half that size per side and rebuilds the full size over frames.
    // `--no-taa` is the control. Uniform floats 268–287 carry the TAA inputs:
    // u[67] = this and last frame's jitter (NDC), u[68...71] = last frame's camera.
    private static func argInt(_ name: String) -> Int? {
        let args = ProcessInfo.processInfo.arguments
        guard let i = args.firstIndex(of: name), i + 1 < args.count else { return nil }
        return Int(args[i + 1])
    }
    private static let defaultTaaOn = !ProcessInfo.processInfo.arguments.contains("--no-taa")
    /// Traced GI on the full render grid instead of half (about 1.4 ms more on the Duo).
    private static let giFull = ProcessInfo.processInfo.arguments.contains("--gi-full")
    #if os(iOS)
    private static let defaultCrisp = [1, 2, 3, 4].contains(argInt("--crisp") ?? 3) ? argInt("--crisp") ?? 3 : 3
    #else
    private static let defaultCrisp = [1, 2, 3, 4].contains(argInt("--crisp") ?? 1) ? argInt("--crisp") ?? 1 : 1
    #endif
    private static let crispForced = argInt("--crisp") != nil
    /// `--pixel-scale N`: points per game pixel (default: screen height / 320, so 3 on a 1080p TV).
    /// Smaller shows more of the world at a higher resolution.
    private static let pixelScaleOverride = argInt("--pixel-scale")
    /// `--bench-exit`: quit once the bench summary is written (device runs end on their own).
    private static let benchExit = ProcessInfo.processInfo.arguments.contains("--bench-exit")
    #if os(iOS)
    private static let defaultUpscale = !ProcessInfo.processInfo.arguments.contains("--no-taau")
    #else
    private static let defaultUpscale = ProcessInfo.processInfo.arguments.contains("--taau")
    #endif
    /// Optional launch override for TAAU render-to-output ratio per side (`--taau-pct 50` or `67`).
    private static let taauRatioOverride: Double? = {
        if let pct = argInt("--taau-pct"), pct >= 40, pct <= 90 {
            return pct == 67 ? (2.0 / 3.0) : Double(pct) / 100.0
        }
        return nil
    }()
    /// TAAU render-to-output ratio per side: 67% (1.5× FSR2 Quality) on iOS, macOS, and RT Apple TV (A19),
    /// 50% on non-RT Apple TV (A12) where 640×360 → 720p is needed to hold 60 fps. With ray tracing it
    /// follows `ladder` down while the GPU runs late.
    private var taauRatio: Double {
        if let override = Self.taauRatioOverride { return override }
        if tracing { return ResolutionLadder.steps[resolutionStep] }
        #if os(tvOS)
        return 0.5
        #else
        return 2.0 / 3.0
        #endif
    }
    /// Render sizes to fall back through when the GPU cannot finish a frame in time. A hot chip runs at under
    /// half its clock long before the system reports much heat, so this goes by the frames themselves.
    struct ResolutionLadder {
        /// Scene size over output size per side. Fog, bounced light, shadows and reflections shrink with it.
        static let steps = [2.0 / 3.0, 0.58, 0.5, 0.42]
        /// Low quality starts here.
        static let lowStep = 2
        private(set) var step = 0
        private var times: [Double] = []
        private var settling = 0
        private var steadySince: CFTimeInterval = 0
        private var roseAt: CFTimeInterval = -.infinity
        private var wait: CFTimeInterval = 20

        /// One frame's GPU time. True when the step changed. `floor` is the least step the quality allows;
        /// `mayRise` is false while the device is hot or its frame rate is capped.
        mutating func note(_ ms: Double, now: CFTimeInterval, budget: Double, floor: Int, mayRise: Bool) -> Bool {
            if settling > 0 { settling -= 1; return false }
            times.append(ms)
            guard times.count >= 24 else { return false }
            // The median, so one slow frame changes nothing.
            let late = times.sorted()[times.count / 2] > budget
            times.removeAll(keepingCapacity: true)
            let at = max(step, floor)
            if late {
                steadySince = now
                // Rising brought this on: leave longer before the next try.
                if now - roseAt < 10 { wait = min(wait * 2, 240); roseAt = -.infinity }
                guard at < Self.steps.count - 1 else { return false }
                move(to: at + 1)
                return true
            }
            if steadySince == 0 { steadySince = now }
            // GPU time cannot say how much room there is, as the clock slows to fill it, so try and see.
            guard mayRise, step > floor, now - steadySince > wait else { return false }
            // The last rise held, so the next one need not wait so long.
            if roseAt.isFinite, now - roseAt > 60 { wait = 20 }
            move(to: step - 1)
            steadySince = now
            roseAt = now
            return true
        }

        private mutating func move(to next: Int) {
            step = next
            settling = 12
            times.removeAll(keepingCapacity: true)
        }
    }
    private var ladder = ResolutionLadder()
    /// `--res-step N` holds one step of the ladder; `--no-dynamic-res` holds whatever the quality asks for.
    private static let forcedStep = argInt("--res-step").map { min(max($0, 0), ResolutionLadder.steps.count - 1) }
    private static let dynamicRes = forcedStep == nil && !ProcessInfo.processInfo.arguments.contains("--no-dynamic-res")
    private var resolutionFloor: Int { quality < .balanced ? ResolutionLadder.lowStep : 0 }
    private var resolutionStep: Int { Self.forcedStep ?? max(ladder.step, resolutionFloor) }
    private var taaOn = defaultTaaOn
    private var crisp = defaultCrisp
    private var upscaleOn = defaultUpscale
    private var taau: Bool { taaOn && crisp >= 2 && upscaleOn }
    /// Scene size over game pixels: `crisp * taauRatio` under TAAU, else `crisp`.
    private var renderScale: Double { taau ? Double(crisp) * taauRatio : Double(crisp) }
    private static let sharpen = Float(argInt("--sharpen") ?? 25) / 100
    @inline(__always)
    static func srgbToLinear(_ x: Float) -> Float {
        let v = max(0, x)
        return v <= 0.04045 ? v / 12.92 : pow((v + 0.055) / 1.055, 2.4)
    }

    @inline(__always)
    private static func linearizeRGB(_ u: UnsafeMutablePointer<Float>, _ i: Int) {
        u[i] = srgbToLinear(u[i])
        u[i + 1] = srgbToLinear(u[i + 1])
        u[i + 2] = srgbToLinear(u[i + 2])
    }

    /// u[0...120], then the light grid: u[121] and 16 × 16 cells of 16 bits (nativeLightMask).
    private static let uniformFloats = 484 + 4 + 128

    /// `--no-light-grid`: every cell takes in every light, to time what the grid saves.
    private static let gridOff = ProcessInfo.processInfo.arguments.contains("--no-light-grid")
    /// Which of up to 16 lights can reach each cell of a grid laid over all of them, so a pixel or a ray
    /// skips the rest. A cell takes in every light that touches it; none reaches past the grid's edge.
    private static func lightGrid(_ u: UnsafeMutablePointer<Float>) {
        let count = min(16, max(0, Int(u[43])))
        let lights = (0..<count).map { i -> SIMD3<Float> in
            let at = i < 8 ? 44 + i * 8 : 368 + (i - 8) * 8
            // A unit to spare for rounding, and never less than a flame's own glow (rtNearLight).
            return SIMD3(u[at], u[at + 1], max(u[at + 3], 4) + 1)
        }
        var low = SIMD2<Float>(repeating: .greatestFiniteMagnitude), high = -low
        for l in lights {
            low = simd_min(low, SIMD2(l.x - l.z, l.y - l.z))
            high = simd_max(high, SIMD2(l.x + l.z, l.y + l.z))
        }
        if lights.isEmpty { low = .zero; high = .one }
        let cell = (high - low) / 16
        u[484] = low.x; u[485] = low.y; u[486] = 1 / cell.x; u[487] = 1 / cell.y
        UnsafeMutableRawPointer(u + 488).withMemoryRebound(to: UInt16.self, capacity: 256) { cells in
            for y in 0..<16 {
                for x in 0..<16 {
                    let a = low + SIMD2(Float(x), Float(y)) * cell
                    var bits: UInt16 = 0
                    for (i, l) in lights.enumerated() {
                        let at = SIMD2(l.x, l.y)
                        if gridOff || simd_distance_squared(at, simd_clamp(at, a, a + cell)) < l.z * l.z { bits |= 1 << UInt16(i) }
                    }
                    cells[y * 16 + x] = bits
                }
            }
        }
    }
    // `--camera-motion` ignores each mover's own motion (u[72].x = 0), the control.
    private static let objectMotion: Float = ProcessInfo.processInfo.arguments.contains("--camera-motion") ? 0 : 1
    private var depthTargets: [MTLTexture] = []
    // Per pixel: rg = uv offset to last frame, b = last frame's view depth, a = 1 where written.
    private var motion: MTLTexture?
    // `--frame-gen`: MetalFX frame interpolation (iOS 26). Real frames render at 60 and every
    // other 120 Hz refresh shows one generated between the last two, then the newer real one.
    // color = the finished real frames (current and previous), ui = the HUD alone.
    // Shelved: the interpolation cost more GPU than a real frame on the Duo (see the EDR README,
    // "Frame generation in the game"). Off unless launched with the flag.
    private static let frameGen = ProcessInfo.processInfo.arguments.contains("--frame-gen")
    // `--frame-gen-30` is the 60 Hz screen's version, to time it on the Apple TV: 30 real + 30 generated.
    // Frames are finished and interpolated at the render size; `--frame-gen-full` uses the output size.
    // Timed there in rain: a generated frame costs about half a real one at 720p, about 0.9 of one at 1080p.
    private static let frameGen30 = ProcessInfo.processInfo.arguments.contains("--frame-gen-30")
    private static let frameGenFull = ProcessInfo.processInfo.arguments.contains("--frame-gen-full")
    // `--metalfx`: Apple's temporal scaler in place of our own resolve, to compare time and look. The sky
    // writes no motion, so it smears under a moving camera. Off: on the A19 Apple TV it took about 2.5 times
    // our resolve and finish together (2026-12-24), and its look has not been judged.
    private static let metalFXScaler = ProcessInfo.processInfo.arguments.contains("--metalfx")
    private var fxScaler: AnyObject?
    private var fg: (color: [MTLTexture], ui: MTLTexture, output: MTLTexture)?
    private var fgInterpolator: AnyObject?
    private var fgUnsupported = false
    private var fgCurrent = 0
    private var fgHistory = false
    private var fgShowReal = false
    // Presents this second: real frames and generated ones (for the perf overlay).
    private var fgReal = 0
    private var fgGenerated = 0
    private var genTimes: [Double] = []
    // The game's colour grade: R, G and B curves in one row (256 or 512 entries).
    private var gradeTexture: MTLTexture?
    private var gradeEntries: Float = 255
    private var history: [MTLTexture] = []
    /// Depth of field (WebGL's dof.ts): two half-res blur targets over TAA's resolved frame.
    private var dofA: MTLTexture?
    private var dofB: MTLTexture?
    /// Half-res blur amount with the near-field spill, so the full-res finish reads one tap.
    private var dofCoc: MTLTexture?
    private let dofPipeline: MTLRenderPipelineState
    private let dofCocPipeline: MTLRenderPipelineState
    private let allowDOF = !ProcessInfo.processInfo.arguments.contains("--no-dof")
    private var dofEnabled: Bool { allowDOF && quality >= .balanced && passOn("dof") }
    /// `--focus DIST` forces a close-up focus at that view depth (to test DOF outside the shots).
    private static let forcedFocus = argInt("--focus")
    private var historyValid = false
    private var taaFrame = 0
    private var prevCamera = [Float](repeating: 0, count: 16)
    private var prevJitter = SIMD2<Float>(0, 0)
    private let taaPipeline: MTLRenderPipelineState
    // `--capture N` writes the presented frame N to Documents/capture.png (8-bit sRGB).
    #if os(macOS)
    var captureHandler: (@Sendable (Data) -> Void)?
    #endif
    private static let captureFrame = argInt("--capture") ?? 0
    /// `--shots N`: a picture every N seconds, into `--shots-to`. A second player's view numbers its own.
    private static let shotEvery = argInt("--shots") ?? 0
    private var shots = 0
    private let shotName = NativeGameView.live > 0 ? "two" : "one"
    private func takeShot(_ command: MTLCommandBuffer, _ texture: MTLTexture) {
        guard Self.shotEvery > 0, Int(Date().timeIntervalSinceReferenceDate) / Self.shotEvery != shots else { return }
        if shots > 0 { encodeCapture(command, texture, name: "shot-\(shots)-\(shotName)") }
        shots = Int(Date().timeIntervalSinceReferenceDate) / Self.shotEvery
    }
    private var presentedCount = 0
    private let finishPipeline: MTLRenderPipelineState
    /// The inset debug picture (fx.inset): one buffer drawn small in a corner over the full frame,
    /// so every pass keeps running while you look at it.
    private var insetPipeline: MTLRenderPipelineState?
    private var inset = "off"
    private var width = 233
    private var height = 320
    private var lastResize: [Double] = []
    private var lastTime: CFTimeInterval = 0
    private var bank: CFTimeInterval = 0
    private var frames = 0
    private var reportStart: CFTimeInterval = 0
    private var buildTimes: [Double] = []
    private var recordTimes: [Double] = []
    private var invokeTimes: [Double] = []
    private var convertTimes: [Double] = []
    /// JS profile spans per frame (NativeGame.js `spanIndex` writes these; both sides grow together).
    /// A file-scope constant because a static `let` is main-actor isolated and
    /// unusable in the `BenchPhase` struct's nonisolated defaults.
    private var profileTotals = [Double](repeating: 0, count: kProfileSpans)
    /// `--bench-cave`: per-phase timings of the scripted camp → cavern run, summarised at "done".
    private struct BenchPhase {
        var start: CFTimeInterval = 0, end: CFTimeInterval = 0
        var cpu: [Double] = [], js: [Double] = [], upload: [Double] = [], gpu: [Double] = [], gaps: [Double] = []
        /// The slowest frame: its CPU ms, then its JS spans.
        var peak: [Double] = []
        /// The bench bot's own time (pathing, choices), kept out of the sim span.
        var bot: [Double] = []
        /// The slowest frame's whole draw, its packing after the draw, and how many meshes it first sent.
        var peakExtra: [Double] = []
        var missed = 0
        var profile = [Double](repeating: 0, count: kProfileSpans)
        var profileFrames = 0
        /// GPU time per pass over the phase (`NativeGPUTimers.report`).
        var passes: String?
    }
    private var benchPhase: String?
    /// The perf overlay is showing (fx.perfOverlay). With it hidden and no bench running, the
    /// per-frame profile, the once-a-second report and the onPerf event are skipped: they cost
    /// a burst of main-thread work (and a React re-render) every second for numbers nobody sees.
    /// `--perf-log` or `--gpu-timers` keep them for runs read from the device log.
    private var perfOverlay = false
    private let perfLog = ProcessInfo.processInfo.arguments.contains("--perf-log") || ProcessInfo.processInfo.arguments.contains("--gpu-timers")
    private var profiling: Bool { perfOverlay || perfLog || benchPhase != nil }
    private var benchOrder: [String] = []
    private var benchStats: [String: BenchPhase] = [:]
    private var benchReported = false
    private var benchNote: String?
    private var benchFrameExtra: [Double] = []
    private var peakProfile: [Double] = []
    private var peakPropsProfile: [Double] = []
    private var peakLandProfile: [Double] = []
    private var peakActorProfile: [Double] = []
    private var gpuTimes: [Double] = []
    private var profileFrames = 0
    private var lastInstanceCount = 0
    // ProMotion pacing. `--60`, `setMaxRate(60)`, or thermal adaptation caps to 60 Hz for cooler thermals.
    private var userMaxRate: Float = ProcessInfo.processInfo.arguments.contains("--60") ? 60 : 120
    private var thermalCap60 = false
    // `.serious` heat goes further, to 40: a third of the 120 Hz panel, so every frame still holds
    // for the same three refreshes (even pacing), for about a third less GPU work than 60.
    private var thermalCap40 = false
    /// Last resort on a 60 Hz panel once quality is already low: an even 30.
    private var thermalCap30 = false
    /// `--fps 30|60|120`: the rate to run at whatever the app asks for (benches).
    private static let fpsArg = argInt("--fps").map { Float($0) }
    private var maxRate: Float { thermalCap30 ? 30 : thermalCap40 ? 40 : thermalCap60 ? 60 : min(userMaxRate, 120) }
    // Frame generation fills in a 60 Hz cap (the user's or the thermal one): the panel runs at
    // 120, 60 real + 60 generated. Uncapped, the game renders every refresh itself as before.
    // When warm, iOS can hold the panel at 60 whatever the link asks for; generating then would
    // halve the real rate (30 + 30), so it only runs while refreshes really come at 120.
    private var frameGenWanted: Bool { (Self.frameGen || Self.frameGen30) && !fgUnsupported && maxRate <= 60 }
    private var frameGenActive: Bool { frameGenWanted && (Self.frameGen30 || refresh < 0.012) }
    private var displayRate: Float { frameGenWanted ? (Self.frameGen30 ? 60 : 120) : maxRate }
    private var activeTouches: [ObjectIdentifier: Int] = [:]
    private var nextTouchId = 1
    private var lastTick: CFTimeInterval = 0
    private var lastPresent: CFTimeInterval = 0
    private var refresh: Double = 1.0 / 60
    private var pace = Pace()
    private struct Pace {
        var ticks = 0, missedTicks = 0, busySkips = 0, aheadSkips = 0, overBudget = 0, missedPresents = 0, scriptNotReady = 0
        var maxTickGapMS = 0.0
        var cpuTimes: [Double] = [], drawableWaits: [Double] = [], presentGaps: [Double] = [], mainWaits: [Double] = []
    }

    /// The game script: in the app bundle (the prototype) or the pod's NativeArcade resource bundle.
    static func scriptURL(_ resource: String) -> URL? {
        if let url = Bundle.main.url(forResource: resource, withExtension: "js") { return url }
        let owner = Bundle(for: NativeGameView.self)
        guard let pod = owner.url(forResource: "NativeArcade", withExtension: "bundle").flatMap(Bundle.init(url:)) else { return nil }
        return pod.url(forResource: resource, withExtension: "js")
    }

    private static func loadSpriteTexture(device: MTLDevice, queue: MTLCommandQueue, url: URL) -> MTLTexture? {
        guard let src = CGImageSourceCreateWithURL(url as CFURL, nil),
              let cg = CGImageSourceCreateImageAtIndex(src, 0, nil) else { return nil }
        let w = cg.width, h = cg.height
        guard w > 0, h > 0 else { return nil }
        var rgba = [UInt8](repeating: 0, count: w * h * 4)
        guard let space = CGColorSpace(name: CGColorSpace.sRGB),
              let ctx = CGContext(
                  data: &rgba,
                  width: w,
                  height: h,
                  bitsPerComponent: 8,
                  bytesPerRow: w * 4,
                  space: space,
                  bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
              ) else { return nil }
        ctx.draw(cg, in: CGRect(x: 0, y: 0, width: w, height: h))
        // overlayPipeline uses straight sourceAlpha blending; un-premultiply once on load.
        for i in stride(from: 0, to: rgba.count, by: 4) {
            let a = Int(rgba[i + 3])
            if a > 0 && a < 255 {
                rgba[i] = UInt8(min(255, (Int(rgba[i]) * 255 + a / 2) / a))
                rgba[i + 1] = UInt8(min(255, (Int(rgba[i + 1]) * 255 + a / 2) / a))
                rgba[i + 2] = UInt8(min(255, (Int(rgba[i + 2]) * 255 + a / 2) / a))
            }
        }
        let desc = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: .rgba8Unorm_srgb, width: w, height: h, mipmapped: true)
        desc.usage = .shaderRead
        guard let tex = device.makeTexture(descriptor: desc) else { return nil }
        rgba.withUnsafeBytes {
            tex.replace(region: MTLRegionMake2D(0, 0, w, h), mipmapLevel: 0, withBytes: $0.baseAddress!, bytesPerRow: w * 4)
        }
        if let cmd = queue.makeCommandBuffer(), let blit = cmd.makeBlitCommandEncoder() {
            blit.generateMipmaps(for: tex)
            blit.endEncoding()
            cmd.commit()
        }
        return tex
    }

    private static func splashLogoURL() -> URL? {
        if let url = Bundle.main.url(forResource: "steam-logo", withExtension: "png") { return url }
        let owner = Bundle(for: NativeGameView.self)
        if let pod = owner.url(forResource: "NativeArcade", withExtension: "bundle").flatMap(Bundle.init(url:)),
           let url = pod.url(forResource: "steam-logo", withExtension: "png") {
            return url
        }
        #if os(macOS)
        let cwd = FileManager.default.currentDirectoryPath
        for rel in ["/mobile/modules/native-arcade/ios/steam-logo.png", "/prototypes/little-fire-steam/artwork/steam-logo.png"] {
            let path = cwd + rel
            if FileManager.default.fileExists(atPath: path) {
                return URL(fileURLWithPath: path)
            }
        }
        #endif
        return nil
    }

    private func setupSplashOverlay() {
        let overlay = SplashOverlayView(frame: .zero)
        overlay.translatesAutoresizingMaskIntoConstraints = false
        #if os(iOS) || os(tvOS)
        overlay.backgroundColor = UIColor(red: 0x12 / 255.0, green: 0x10 / 255.0, blue: 0x16 / 255.0, alpha: 1)
        overlay.isUserInteractionEnabled = false
        #else
        overlay.wantsLayer = true
        overlay.layer?.backgroundColor = CGColor(srgbRed: 0x12 / 255.0, green: 0x10 / 255.0, blue: 0x16 / 255.0, alpha: 1)
        #endif
        addSubview(overlay)
        NSLayoutConstraint.activate([
            overlay.leadingAnchor.constraint(equalTo: leadingAnchor),
            overlay.trailingAnchor.constraint(equalTo: trailingAnchor),
            overlay.topAnchor.constraint(equalTo: topAnchor),
            overlay.bottomAnchor.constraint(equalTo: bottomAnchor),
        ])

        if let logoURL = Self.splashLogoURL() {
            #if os(iOS) || os(tvOS)
            if let image = UIImage(contentsOfFile: logoURL.path) {
                let logoView = UIImageView(image: image)
                logoView.contentMode = .scaleAspectFit
                logoView.translatesAutoresizingMaskIntoConstraints = false
                overlay.addSubview(logoView)
                var constraints = [
                    logoView.centerXAnchor.constraint(equalTo: overlay.centerXAnchor),
                    logoView.centerYAnchor.constraint(equalTo: overlay.centerYAnchor),
                    logoView.widthAnchor.constraint(lessThanOrEqualTo: overlay.widthAnchor, multiplier: 0.55),
                    logoView.heightAnchor.constraint(lessThanOrEqualTo: overlay.heightAnchor, multiplier: 0.45),
                    logoView.widthAnchor.constraint(lessThanOrEqualToConstant: 360),
                ]
                if image.size.height > 0 {
                    constraints.append(logoView.widthAnchor.constraint(equalTo: logoView.heightAnchor, multiplier: image.size.width / image.size.height))
                }
                NSLayoutConstraint.activate(constraints)
            }
            #else
            if let image = NSImage(contentsOf: logoURL) {
                let logoView = NSImageView(image: image)
                logoView.imageScaling = .scaleProportionallyUpOrDown
                logoView.translatesAutoresizingMaskIntoConstraints = false
                overlay.addSubview(logoView)
                var constraints = [
                    logoView.centerXAnchor.constraint(equalTo: overlay.centerXAnchor),
                    logoView.centerYAnchor.constraint(equalTo: overlay.centerYAnchor),
                    logoView.widthAnchor.constraint(lessThanOrEqualTo: overlay.widthAnchor, multiplier: 0.55),
                    logoView.heightAnchor.constraint(lessThanOrEqualTo: overlay.heightAnchor, multiplier: 0.45),
                    logoView.widthAnchor.constraint(lessThanOrEqualToConstant: 360),
                ]
                if image.size.height > 0 {
                    constraints.append(logoView.widthAnchor.constraint(equalTo: logoView.heightAnchor, multiplier: image.size.width / image.size.height))
                }
                NSLayoutConstraint.activate(constraints)
            }
            #endif
        }
        splashOverlay = overlay
    }

    private func dismissSplashIfNeeded() {
        guard !didDismissSplash else { return }
        didDismissSplash = true
        guard let overlay = splashOverlay else { return }
        splashOverlay = nil
        #if os(iOS) || os(tvOS)
        UIView.animate(withDuration: 0.25, delay: 0, options: .curveEaseOut) {
            overlay.alpha = 0
        } completion: { _ in
            overlay.removeFromSuperview()
        }
        #else
        NSAnimationContext.runAnimationGroup({ ctx in
            ctx.duration = 0.25
            ctx.timingFunction = CAMediaTimingFunction(name: .easeOut)
            overlay.animator().alphaValue = 0
        }, completionHandler: {
            Task { @MainActor in
                overlay.removeFromSuperview()
            }
        })
        #endif
    }

    /// `boot` is an ArcadeBootPayload as JSON (shared/arcade/bridge.ts); nil runs the Night 8
    /// fixture. `post` receives the game's GameToHostMsg JSON on the main thread.
    init(resource: String, scriptURL explicitURL: URL? = nil, boot: String? = nil, prepareAudio: Bool = true, splash: Bool = true, post: ((String) -> Void)? = nil) throws {
        guard let device = MTLCreateSystemDefaultDevice(), let queue = device.makeCommandQueue(),
              let engine = ScriptEngines.make(),
              let url = explicitURL ?? Self.scriptURL(resource) else {
            throw NativeGameError.unavailable
        }
        self.device = device
        self.queue = queue
        self.adaptiveQuality = boot != nil || ProcessInfo.processInfo.arguments.contains("--adaptive-quality")
        engine.installClock()
        #if os(tvOS)
        // Apple TV picks quality and resolution per model; the menu keeps only the look toggles.
        engine.setGlobal("nativeLockedGraphics", true)
        #elseif os(iOS)
        // Embedded Expo iOS app exposes its own JS-side settings UI; hide the in-game GFX menu.
        engine.setGlobal("nativeHideGraphicsMenu", true)
        #else
        // The Mac prototype can run as each Apple TV (GFX → DEVICE), to look at and bench each one.
        engine.setGlobal("nativeDevicePicker", true)
        #endif
        if let post {
            // The script runs on its own queue; messages go out on the main thread.
            engine.setGlobal("nativeArcadePost") { message in
                DispatchQueue.main.async { post(message) }
            }
        }
        try engine.run(contentsOf: url)
        self.script = NativeGameScript(engine: engine)
        _ = try engine.call("boot", [boot as Any? ?? NSNull()], copying: false)
        if ProcessInfo.processInfo.arguments.contains("--cave") || ProcessInfo.processInfo.arguments.contains("--cave-water") {
            engine.tell("setCave", [ProcessInfo.processInfo.arguments.contains("--cave-water")])
        }
        let launchArgs = ProcessInfo.processInfo.arguments
        let nightBench = launchArgs.firstIndex(of: "--bench-night").map { i in i + 1 < launchArgs.count ? Int(launchArgs[i + 1]) ?? 8 : 8 }
        if launchArgs.contains("--bench-cave") || nightBench != nil {
            if let nightBench { engine.tell("startNightBench", [nightBench, Self.argString("--bench-minutes").flatMap(Double.init) ?? 0]) }
            else { engine.tell("startBench") }
            #if os(iOS) || os(tvOS)
            // Nobody should touch the screen during a run: a tap takes over from the bench bot.
            DispatchQueue.main.async { UIApplication.shared.isIdleTimerDisabled = true }
            #endif
        }
        if let realm = Self.argString("--realm") {
            engine.tell("setRealm", [realm, Self.argString("--hero") ?? "melee"])
        }
        if ProcessInfo.processInfo.arguments.contains("--shadow-day") {
            engine.tell("setDaylight")
        }
        if ProcessInfo.processInfo.arguments.contains("--cozy-night") {
            let exitAfterFrames = ProcessInfo.processInfo.arguments.contains("--cozy-exit") ? 180 : 0
            engine.tell("setCozyNight", [exitAfterFrames])
        }
        if ProcessInfo.processInfo.arguments.contains("--cozy-cycle") {
            engine.tell("setCozyCycle")
        }
        let edgeWalk = ProcessInfo.processInfo.arguments.contains("--edge-walk")
        if edgeWalk || ProcessInfo.processInfo.arguments.contains("--terrain-walk") {
            engine.tell("setTerrainWalk", [edgeWalk])
        }
        if ProcessInfo.processInfo.arguments.contains("--uncached-ridge") {
            engine.tell("disableRidgeCache")
        }
        if let weather = Self.argString("--weather") { engine.tell("setWeather", [weather]) }
        if ProcessInfo.processInfo.arguments.contains("--wet-ground") {
            engine.tell("setWetGround", [Self.argString("--wet-part") ?? ""])
        }
        #if os(macOS)
        // `--tier a12|a15|a19|custom` wins over the saved GFX → DEVICE, for benches.
        deviceTier = Self.argString("--tier") ?? boot.flatMap { Self.deviceFromPayload($0) } ?? "custom"
        #endif
        let rt = !ProcessInfo.processInfo.arguments.contains("--no-rt") && Self.startQuality >= .balanced &&
            Self.tierAllowsRT(deviceTier) && device.supportsRaytracing && device.supportsRaytracingFromRender
        let compileOptions = MTLCompileOptions()
        compileOptions.preserveInvariance = true
        // Apple GPUs can blend the authored mist directly against the tile's scene colour.
        #if targetEnvironment(simulator)
        // The simulator's device says it can, then refuses the shader.
        let fetch = false
        #else
        let fetch = device.supportsFamily(.apple1)
        #endif
        compileOptions.preprocessorMacros = ["NATIVE_FETCH": NSNumber(value: fetch ? 1 : 0)]
        let lib = try device.makeLibrary(source: (rt ? "#define NATIVE_RT 1\n" : "#define NATIVE_RT 0\n") + Self.shaders, options: compileOptions)
        rayScene = rt ? try NativeRayScene(device: device, library: lib) : nil
        if !rt {
            targetQuality = .low
            quality = .low
        } else if ProcessInfo.processInfo.arguments.contains("--hot") {
            // The low tier with ray tracing, as a device at its hottest runs it (to time it cool).
            targetQuality = .low
            quality = .low
        } else if deviceTier != "custom" {
            // An A19 runs high; the saved quality belongs to CUSTOM.
            targetQuality = .high
            quality = .high
        } else if let boot, let q = Self.qualityFromPayload(boot, nestedKey: "fx") {
            targetQuality = q
            quality = q
        }
        if let boot, let fx = Self.fxFromPayload(boot) {
            // Launch flags (`--crisp N`, `--taau`) win over the saved settings, for benches.
            // Diagnostic pass toggles (`passesOff`, `passView`, `inset`) always reset on launch.
            if let c = fx.crisp, !Self.crispForced { crisp = c }
            if let t = fx.taa { taaOn = t }
            if let u = fx.upscale, !Self.crispForced { upscaleOn = u }
            if let o = fx.perfOverlay { perfOverlay = o }
        }
        #if os(tvOS)
        // See lockTVResolution (self isn't available before super.init).
        if !Self.crispForced { crisp = rt ? 3 : 2; upscaleOn = rt || Self.tvUpscale; taaOn = true }
        #else
        if deviceTier != "custom", !Self.crispForced {
            crisp = rt ? 3 : 2; upscaleOn = rt || deviceTier == "a12"; taaOn = true
        }
        if deviceTier != "custom" {
            print("Running as Apple TV \(deviceTier.uppercased()): ray tracing \(rt ? "on" : "off"), Crisp \(crisp)×\(upscaleOn ? " via TAAU" : "")")
        }
        #endif
        #if os(tvOS)
        print("Apple TV \(Self.tvModel): ray tracing \(rt ? "on" : "off"), \(rt ? "Crisp 3× (1080p) via TAAU, quality from settings" : Self.tvUpscale ? "Crisp 2× via TAAU" : "Crisp 2× native")")
        #endif
        let args = ProcessInfo.processInfo.arguments
        gpuTimers = args.contains("--gpu-timers") || args.contains("--bench-cave") || args.contains("--bench-night") ? NativeGPUTimers(device: device, slots: 3) : nil
        rayScene?.timers = gpuTimers
        print("Ray tracing: \(rt ? "on" : "off") (supported \(device.supportsRaytracing), from render \(device.supportsRaytracingFromRender))")
        func pipeline(_ vertex: String, _ fragment: String, depth: Bool = false, motion: Bool = false, blend: Bool = false, additive: Bool = false, multiply: Bool = false, premultiplied: Bool = false, plainFog: Bool? = nil, cutaway: Bool? = nil, inlineRTShadows: Bool = false, waterRT: Bool = false, kind: Int32 = 4, plain: Bool = false) throws -> MTLRenderPipelineState {
            let descriptor = MTLRenderPipelineDescriptor()
            descriptor.vertexFunction = lib.makeFunction(name: vertex)
            if var cut = cutaway {
                let constants = MTLFunctionConstantValues()
                constants.setConstantValue(&cut, type: .bool, index: 0)
                var inlineShadows = inlineRTShadows
                var waterReflections = waterRT
                constants.setConstantValue(&inlineShadows, type: .bool, index: 1)
                constants.setConstantValue(&waterReflections, type: .bool, index: 2)
                var surfaceKind = kind, plainView = plain
                constants.setConstantValue(&surfaceKind, type: .int, index: 3)
                constants.setConstantValue(&plainView, type: .bool, index: 4)
                descriptor.fragmentFunction = try lib.makeFunction(name: fragment, constantValues: constants)
            } else if var plainFog {
                let constants = MTLFunctionConstantValues()
                constants.setConstantValue(&plainFog, type: .bool, index: 5)
                descriptor.fragmentFunction = try lib.makeFunction(name: fragment, constantValues: constants)
            } else {
                descriptor.fragmentFunction = lib.makeFunction(name: fragment)
            }
            descriptor.colorAttachments[0].pixelFormat = .rgba16Float
            if depth { descriptor.depthAttachmentPixelFormat = .depth32Float }
            if motion { descriptor.colorAttachments[1].pixelFormat = .rgba16Float }
            if blend || additive || multiply || premultiplied {
                descriptor.colorAttachments[0].isBlendingEnabled = true
                descriptor.colorAttachments[0].sourceRGBBlendFactor = multiply ? .destinationColor : additive || premultiplied ? .one : .sourceAlpha
                descriptor.colorAttachments[0].destinationRGBBlendFactor = multiply ? .zero : additive ? .one : .oneMinusSourceAlpha
            }
            return try device.makeRenderPipelineState(descriptor: descriptor)
        }
        func shadowPipeline(_ vertex: String, point: Bool = false) throws -> MTLRenderPipelineState {
            let descriptor = MTLRenderPipelineDescriptor()
            descriptor.vertexFunction = lib.makeFunction(name: vertex)
            if point {
                guard let fragment = lib.makeFunction(name: "nativePointDepth") else { throw NativeGameError.unavailable }
                descriptor.fragmentFunction = fragment
            }
            descriptor.depthAttachmentPixelFormat = .depth32Float
            return try device.makeRenderPipelineState(descriptor: descriptor)
        }
        let shadowTexture = MTLTextureDescriptor.texture2DDescriptor(
            pixelFormat: .depth32Float, width: 1024, height: 1024, mipmapped: false
        )
        shadowTexture.usage = [.renderTarget, .shaderRead]
        shadowTexture.storageMode = .private
        guard let shadowDepth = device.makeTexture(descriptor: shadowTexture) else { throw NativeGameError.unavailable }
        self.shadowDepth = shadowDepth
        shadowWorldPipeline = try shadowPipeline("nativeShadowWorld")
        shadowCasterPipeline = try shadowPipeline("nativeShadowCaster")
        shadowMeshPipeline = try shadowPipeline("nativeShadowMesh")
        let pointTexture = MTLTextureDescriptor.texture2DDescriptor(
            pixelFormat: .depth32Float, width: Self.pointTileSize * 6, height: Self.pointTileSize, mipmapped: false
        )
        pointTexture.usage = [.renderTarget, .shaderRead]
        pointTexture.storageMode = .private
        guard let pointDepth = device.makeTexture(descriptor: pointTexture) else { throw NativeGameError.unavailable }
        self.pointDepth = pointDepth
        pointWorldPipeline = try shadowPipeline("nativePointWorld", point: true)
        pointCasterPipeline = try shadowPipeline("nativePointCaster", point: true)
        pointMeshPipeline = try shadowPipeline("nativePointMesh", point: true)
        let makeScene: (SceneSurface, SceneBuild) throws -> MTLRenderPipelineState = {
            try pipeline($0.vertex, "nativeWorldFragment", depth: true, motion: true, cutaway: $1 == .cut,
                         waterRT: $0.tracesWater, kind: $0.kind, plain: $1 == .plain)
        }
        makeScenePipeline = makeScene
        plainPipelines = try Dictionary(uniqueKeysWithValues: SceneSurface.allCases.map { ($0, try makeScene($0, .plain)) })
        reflectPipelines = rt ? try ["nativeLandVertex", "nativeRiverVertex", "nativeMeshVertex"].map { try pipeline($0, "nativeReflectFragment") } : []
        var cutDepth: [String: MTLRenderPipelineState] = [:]
        for vertex in ["nativeWorldVertex", "nativeLandVertex", "nativeRiverVertex", "nativeGrassVertex", "nativeMeshVertex"] {
            let descriptor = MTLRenderPipelineDescriptor()
            descriptor.vertexFunction = lib.makeFunction(name: vertex)
            descriptor.fragmentFunction = lib.makeFunction(name: "nativeCutDepth")
            descriptor.colorAttachments[0].pixelFormat = .rgba16Float
            descriptor.colorAttachments[0].writeMask = []
            descriptor.colorAttachments[1].pixelFormat = .rgba16Float
            descriptor.colorAttachments[1].writeMask = []
            descriptor.depthAttachmentPixelFormat = .depth32Float
            cutDepth[vertex] = try device.makeRenderPipelineState(descriptor: descriptor)
        }
        cutDepthPipelines = cutDepth
        var depthOnly: [String: MTLRenderPipelineState] = [:]
        var cutDepthOnly: [String: MTLRenderPipelineState] = [:]
        for vertex in ["nativeWorldVertex", "nativeLandVertex", "nativeRiverVertex", "nativeGrassVertex", "nativeMeshVertex"] {
            let d = MTLRenderPipelineDescriptor()
            d.vertexFunction = lib.makeFunction(name: vertex)
            d.depthAttachmentPixelFormat = .depth32Float
            depthOnly[vertex] = try device.makeRenderPipelineState(descriptor: d)
            d.fragmentFunction = lib.makeFunction(name: "nativeCutDepth")
            cutDepthOnly[vertex] = try device.makeRenderPipelineState(descriptor: d)
        }
        depthOnlyPipelines = depthOnly
        cutDepthOnlyPipelines = cutDepthOnly
        overlayPipeline = try pipeline("nativeHUDVertex", "nativeHUDFragment", blend: true)
        skyPipeline = try pipeline("nativeFullscreenVertex", "nativeSky", depth: true, motion: true)
        var giTrace: MTLRenderPipelineState?, giFilter: MTLRenderPipelineState?
        var rtShadowTrace: MTLRenderPipelineState?, rtShadowFilter: MTLRenderPipelineState?
        var probeUpdate: MTLComputePipelineState?
        var acousticsUpdate: MTLComputePipelineState?
        var hearingUpdate: MTLComputePipelineState?
        if rt {
            if let fn = lib.makeFunction(name: "nativeProbeUpdate") {
                probeUpdate = try device.makeComputePipelineState(function: fn)
            }
            if let fn = lib.makeFunction(name: "nativeAcoustics") {
                acousticsUpdate = try device.makeComputePipelineState(function: fn)
            }
            if let fn = lib.makeFunction(name: "nativeHearing") {
                hearingUpdate = try device.makeComputePipelineState(function: fn)
            }
            giTrace = try pipeline("nativeFullscreenVertex", "nativeGITrace", motion: true)
            giFilter = try pipeline("nativeFullscreenVertex", "nativeGIFilter")
            func rtShadowPipe(_ frag: String) throws -> MTLRenderPipelineState {
                let d = MTLRenderPipelineDescriptor()
                d.vertexFunction = lib.makeFunction(name: "nativeFullscreenVertex")
                d.fragmentFunction = lib.makeFunction(name: frag)
                d.colorAttachments[0].pixelFormat = .rgba8Unorm
                return try device.makeRenderPipelineState(descriptor: d)
            }
            rtShadowTrace = try rtShadowPipe("nativeRTShadowTrace")
            rtShadowFilter = try rtShadowPipe("nativeRTShadowFilter")
        }
        let sprites = MTLRenderPipelineDescriptor()
        sprites.vertexFunction = lib.makeFunction(name: "nativeBillboardVertex")
        sprites.fragmentFunction = lib.makeFunction(name: "nativeBillboardFragment")
        sprites.depthAttachmentPixelFormat = .depth32Float
        sprites.colorAttachments[0].pixelFormat = .rgba16Float
        sprites.colorAttachments[0].isBlendingEnabled = true
        sprites.colorAttachments[0].sourceRGBBlendFactor = .sourceAlpha
        sprites.colorAttachments[0].destinationRGBBlendFactor = .oneMinusSourceAlpha
        sprites.colorAttachments[0].sourceAlphaBlendFactor = .one
        sprites.colorAttachments[0].destinationAlphaBlendFactor = .oneMinusSourceAlpha
        // The motion target keeps the surface's motion and adds 2 to alpha: the reactive mark.
        sprites.colorAttachments[1].pixelFormat = .rgba16Float
        sprites.colorAttachments[1].writeMask = .alpha
        sprites.colorAttachments[1].isBlendingEnabled = true
        sprites.colorAttachments[1].sourceAlphaBlendFactor = .one
        sprites.colorAttachments[1].destinationAlphaBlendFactor = .one
        billboardPipeline = try device.makeRenderPipelineState(descriptor: sprites)
        var probeDebug: MTLRenderPipelineState?
        if let pv = lib.makeFunction(name: "nativeProbeDebugVertex"), let pf = lib.makeFunction(name: "nativeProbeDebugFragment") {
            sprites.vertexFunction = pv
            sprites.fragmentFunction = pf
            probeDebug = try? device.makeRenderPipelineState(descriptor: sprites)
        }
        presentPipeline = try pipeline("nativeFullscreenVertex", "nativePresentFragment")
        taaPipeline = try pipeline("nativeFullscreenVertex", "nativeTAA")
        finishPipeline = try pipeline("nativeFullscreenVertex", "nativeFinish")
        insetPipeline = try? pipeline("nativeFullscreenVertex", "nativeInset")
        dofPipeline = try pipeline("nativeFullscreenVertex", "nativeDOF")
        dofCocPipeline = try pipeline("nativeFullscreenVertex", "nativeDOFCoc")
        bloomExtractPipeline = try pipeline("nativeFullscreenVertex", "nativeBloomExtract")
        bloomBlurPipeline = try pipeline("nativeFullscreenVertex", "nativeBloomBlur")
        bloomAddPipeline = try pipeline("nativeFullscreenVertex", "nativeBloomAdd", additive: true)
        aoPipeline = try pipeline("nativeFullscreenVertex", "nativeAO", multiply: !aoDebug)
        fogPipeline = try pipeline("nativeFullscreenVertex", "nativeVolume", plainFog: false)
        plainFogPipeline = try pipeline("nativeFullscreenVertex", "nativeVolume", plainFog: true)
        fogResolvePipeline = try pipeline("nativeFullscreenVertex", fogDebug ? "nativeVolumeDebug" : "nativeVolumeResolve",
                                          premultiplied: !fogDebug)
        fogDebugPipeline = try pipeline("nativeFullscreenVertex", "nativeVolumeDebug", premultiplied: false)
        let descriptor = MTLDepthStencilDescriptor()
        descriptor.depthCompareFunction = .less
        descriptor.isDepthWriteEnabled = true
        guard let depthState = device.makeDepthStencilState(descriptor: descriptor) else {
            throw NativeGameError.unavailable
        }
        self.depthState = depthState
        descriptor.isDepthWriteEnabled = false
        guard let billboardDepthState = device.makeDepthStencilState(descriptor: descriptor) else {
            throw NativeGameError.unavailable
        }
        self.billboardDepthState = billboardDepthState
        // Exactly equal: with less-equal, a part the prepass cut away still drew over what lay
        // behind it, depending on draw order (flickering see-through ghosts).
        descriptor.depthCompareFunction = .equal
        guard let depthEqualState = device.makeDepthStencilState(descriptor: descriptor) else {
            throw NativeGameError.unavailable
        }
        self.depthEqualState = depthEqualState
        descriptor.depthCompareFunction = .less
        descriptor.depthCompareFunction = .always
        guard let skyDepthState = device.makeDepthStencilState(descriptor: descriptor) else {
            throw NativeGameError.unavailable
        }
        self.skyDepthState = skyDepthState
        super.init(frame: .zero)
        if prepareAudio {
            Self.makeAudioScript(url: url) { [weak self] audio in
                guard let self else { return }
                self.audioScript = audio
                let waiting = self.audioWaiting ?? []
                self.audioWaiting = nil
                for (method, name, done) in waiting { self.renderAudio(method, name, done: done) }
            }
        } else {
            audioWaiting = nil
        }
        Self.live += 1
        giTracePipeline = giTrace
        rtShadowTracePipeline = rtShadowTrace
        rtShadowFilterPipeline = rtShadowFilter
        probePipeline = probeUpdate
        acousticsPipeline = acousticsUpdate
        hearingPipeline = hearingUpdate
        probeDebugPipeline = probeDebug
        giFilterPipeline = giFilter ?? (try? pipeline("nativeFullscreenVertex", "nativeGIFilter"))
        ssgiPipeline = try? pipeline("nativeFullscreenVertex", "nativeSSGI")
        if let radFn = lib.makeFunction(name: "nativeRadVolUpdate") {
            radVolPipeline = try? device.makeComputePipelineState(function: radFn)
        }
        if !ProcessInfo.processInfo.arguments.contains("--sync-terrain"),
           let source = engine.property("terrainWorkerSource") as? String {
            let worker = NativeTerrainWorker(source: source)
            engine.setGlobal("nativeTerrainRequest") { [weak self] payload in
                worker.submit(payload) { [weak self] reply in
                    self?.script.call("terrainReady", [reply ?? ""])
                }
            }
            engine.tell("enableBackgroundTerrain")
        }
        let blank = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: .r8Unorm, width: 1, height: 1, mipmapped: false)
        blank.usage = .shaderRead
        puddleTexture = device.makeTexture(descriptor: blank)
        if let logoURL = Self.splashLogoURL() {
            hudSpriteTexture = Self.loadSpriteTexture(device: device, queue: queue, url: logoURL)
        }
        engine.setGlobal("nativeHasHudSprite", hudSpriteTexture != nil)
        grassTemplateCount = copy((engine.property("grassTemplate") as? FrameTypedArray)?.data, into: &grassTemplate) / 16
        if let encoded = engine.property("blueNoise") as? String,
           let data = Data(base64Encoded: encoded) {
            let side = Int(engine.property("blueNoiseSize") as? Double ?? 64)
            let slices = max(1, Int(engine.property("blueNoiseSlices") as? Double ?? 1))
            let tall = side * slices
            let noise = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: .rg8Unorm, width: side, height: tall, mipmapped: false)
            noise.usage = .shaderRead
            if data.count == side * tall * 2, let texture = device.makeTexture(descriptor: noise) {
                data.withUnsafeBytes { texture.replace(region: MTLRegionMake2D(0, 0, side, tall), mipmapLevel: 0,
                                                       withBytes: $0.baseAddress!, bytesPerRow: side * 2) }
                blueNoise = texture
            }
        }
        metalLayer.device = device
        metalLayer.isOpaque = true
        metalLayer.pixelFormat = .rgba16Float
        metalLayer.colorspace = CGColorSpace(name: CGColorSpace.extendedLinearSRGB)
        #if !os(tvOS)
        metalLayer.wantsExtendedDynamicRangeContent = hdr
        #endif
        metalLayer.framebufferOnly = Self.captureFrame == 0 && !Self.captureViews && Self.shotEvery == 0
        #if os(iOS)
        isMultipleTouchEnabled = true
        #elseif os(macOS)
        wantsLayer = true
        layer = metalLayer
        metalLayer.contentsScale = NSScreen.main?.backingScaleFactor ?? 2
        #endif
        if splash { setupSplashOverlay() }
    }

    required init?(coder: NSCoder) { nil }

    /// How much of the screen this view has: two players split it, and what the light costs, between two views.
    private var screenShare = 1.0
    /// A change of the view's part of the screen that waits for the first picture drawn for it. `stale`: frames the
    /// script had begun before it, still to be shown as they were.
    private struct Reshare { var stale: Int; let share: Double; let shown: @MainActor @Sendable () -> Void }
    private var reshare: Reshare?
    /// Called once the frame being encoded is done.
    private var onDrawn: (@MainActor @Sendable () -> Void)?
    /// Frames of the world since the view last showed only words.
    private var worldFrames = 0

    /// Gives the view another part of the screen without a gap in the picture. `place` moves it; it keeps what it
    /// shows, at its own size, until the first frame the script begins from now on, and `shown` follows that one.
    func share(_ share: Double, place: () -> Void = {}, shown: @escaping @MainActor @Sendable () -> Void = {}) {
        metalLayer.contentsGravity = .left
        guard drawLink != nil, color != nil else {
            reshare = nil
            screenShare = share
            place()
            performLayout()
            shown()
            return
        }
        reshare = Reshare(stale: framesBegun, share: share, shown: shown)
        place()
        performLayout()
    }

    private var framesBegun: Int { (scriptBusy ? 1 : 0) + (readyFrame == nil ? 0 : 1) }

    /// Before a frame is encoded: makes the change it was drawn for.
    private func settleShare() {
        guard readyFrame != nil, let next = reshare else { return }
        if next.stale > 0 { reshare!.stale -= 1; return }
        reshare = nil
        onDrawn = next.shown
        let same = screenShare == next.share
        screenShare = next.share
        fitTargets(rebuild: !same)
    }

    private func takeDrawn() -> (@MainActor @Sendable () -> Void)? {
        defer { onDrawn = nil }
        return onDrawn
    }
    /// Lets touches and clicks through to the view behind.
    var passesTouches = false
    #if os(macOS)
    override func hitTest(_ point: NSPoint) -> NSView? { passesTouches ? nil : super.hitTest(point) }
    #else
    override func point(inside point: CGPoint, with event: UIEvent?) -> Bool { !passesTouches && super.point(inside: point, with: event) }
    #endif

    private var splashOverlay: PlatformView?
    private var didDismissSplash = false
    private var hudSpriteTexture: MTLTexture?

    private final class SplashOverlayView: PlatformView {
        #if os(macOS)
        override func hitTest(_ point: NSPoint) -> NSView? { nil }
        #endif
    }

    // `live` is only read for the perf report, so a racy decrement here is harmless.
    deinit { Self.live -= 1 }

    /// A view dropped from the hierarchy while running would otherwise keep its
    /// display link (and its proxy) firing until the process ends.
    override func removeFromSuperview() {
        setRunning(false)
        super.removeFromSuperview()
    }

    private func applyDisplayRate() {
        let rate = displayRate
        drawLink?.preferredFrameRateRange = Self.rateRange(rate)
    }

    private static func rateRange(_ rate: Float) -> CAFrameRateRange {
        CAFrameRateRange(minimum: rate > 60 ? 80 : rate, maximum: rate, preferred: rate)
    }

    var tracesRays: Bool { rayScene != nil }

    func setMaxRate(_ rate: Float) {
        let wanted = Self.fpsArg ?? rate
        let clamped: Float = wanted <= 30 ? 30 : wanted <= 60 ? 60 : 120
        guard userMaxRate != clamped else { return }
        userMaxRate = clamped
        applyDisplayRate()
    }

    func setRunning(_ running: Bool) {
        if running && drawLink == nil {
            lastTime = 0
            lastTick = 0
            lastPresent = 0
            pace = Pace()
            bank = 0
            reportStart = 0
            #if os(iOS) || os(tvOS)
            let proxy = DisplayLinkProxy()
            proxy.view = self
            let link = CADisplayLink(target: proxy, selector: #selector(DisplayLinkProxy.tick))
            #else
            let link = displayLink(target: self, selector: #selector(tick))
            #endif
            link.preferredFrameRateRange = Self.rateRange(displayRate)
            link.add(to: .main, forMode: .common)
            drawLink = link
        } else if !running {
            drawLink?.invalidate()
            drawLink = nil
            activeTouches.removeAll()
            script.call("touch", ["cancel", 0, 0, 0])
        }
    }

    #if os(iOS) || os(tvOS)
    override func layoutSubviews() {
        super.layoutSubviews()
        performLayout()
    }
    #else
    override func layout() {
        super.layout()
        performLayout()
    }
    #endif

    func performLayout() {
        #if os(tvOS)
        // Cap the drawable at 1080p: on Apple TV 4K (scale 2) the finish pass would
        // otherwise shade 3840×2160 every frame. The display hardware upscales for free.
        let screenScale: CGFloat = 1
        #elseif os(iOS)
        let screenScale = window?.windowScene?.screen.scale ?? traitCollection.displayScale
        #else
        let screenScale = window?.backingScaleFactor ?? NSScreen.main?.backingScaleFactor ?? 2
        #endif
        metalLayer.contentsScale = screenScale
        screenSize = CGSize(width: bounds.width * screenScale, height: bounds.height * screenScale)
        if reshare == nil { metalLayer.drawableSize = screenSize }
        guard bounds.width > 0, bounds.height > 0 else { return }
        let scale = Self.pixelScaleOverride.map { CGFloat(max(1, $0)) }
            ?? max(1, min((bounds.height / 320).rounded(), floor(bounds.width / 160)))
        let w = max(1, Int(bounds.width / scale)), h = max(1, Int(bounds.height / scale))
        let resize = [Double(w), Double(h), hudInsets.top, hudInsets.bottom, hudInsets.left, hudInsets.right, scale]
        guard resize != lastResize else { return }
        lastResize = resize
        reshare?.stale = framesBegun
        script.call("resize", resize)
        if reshare == nil { fitTargets() }
    }
    private var screenSize = CGSize.zero

    /// The drawable and the render targets, for the size the script was last given.
    private func fitTargets(rebuild: Bool = false) {
        guard lastResize.count > 1 else { return }
        if metalLayer.drawableSize != screenSize { metalLayer.drawableSize = screenSize }
        let w = Int(lastResize[0]), h = Int(lastResize[1])
        guard rebuild || color == nil || w != width || h != height else { return }
        width = w
        height = h
        rebuildTargets()
    }

    private func rebuildTargets() {
        let w = width, h = height
        guard w > 0, h > 0 else { return }
        let rw = taau ? max(1, Int((Double(w * crisp) * taauRatio).rounded())) : w * crisp
        let rh = taau ? max(1, Int((Double(h * crisp) * taauRatio).rounded())) : h * crisp
        // Cap soft post-process & GI grids at 1× game size so Crisp 4× only supersamples scene + TAA.
        let postW = min(max(rw / 2, 1), w), postH = min(max(rh / 2, 1), h)
        // Aspect-preserving pixel caps for low-frequency ray-marched/traced grids so 67% TAAU (720p)
        // stays sharp on primary geometry without inflating fog/GI/shadow cost by 1.78×.
        // The caps are for the 67% scene; a smaller one keeps the same proportions.
        let gridShare = (tracing && taau ? min(1, pow(taauRatio * 1.5, 2)) : 1) * screenShare
        func capBudget(_ cw: Int, _ ch: Int, maxPixels full: Int) -> (Int, Int) {
            let px = cw * ch, maxPixels = Int(Double(full) * gridShare)
            guard px > maxPixels else { return (cw, ch) }
            let s = sqrt(Double(maxPixels) / Double(px))
            return (max(1, Int((Double(cw) * s).rounded())), max(1, Int((Double(ch) * s).rounded())))
        }
        let targetUse: MTLTextureUsage = [.renderTarget, .shaderRead]
        color = target(.rgba16Float, targetUse, rw, rh)
        reflectMap = reflectPipelines.isEmpty ? nil : target(.rgba16Float, targetUse, max(rw / 2, 1), max(rh / 2, 1))
        depth = target(.depth32Float, targetUse, rw, rh)
        motion = target(.rgba16Float, targetUse, rw, rh)
        if taaOn {
            depthTargets = [depth, target(.depth32Float, targetUse, rw, rh)].compactMap { $0 }
            let scaling = Self.metalFXScaler && taau
            history = (0..<2).compactMap { _ in target(.rgba16Float, scaling ? targetUse.union(.shaderWrite) : targetUse, w * crisp, h * crisp) }
            fxScaler = scaling ? makeScaler(rw, rh, w * crisp, h * crisp) : nil
            dofA = target(.rgba16Float, targetUse, max(w * crisp / 2, 1), max(h * crisp / 2, 1))
            dofB = target(.rgba16Float, targetUse, max(w * crisp / 2, 1), max(h * crisp / 2, 1))
            dofCoc = target(.rgba16Float, targetUse, max(w * crisp / 2, 1), max(h * crisp / 2, 1))
        } else {
            depthTargets = []
            history = []
            dofA = nil; dofB = nil; dofCoc = nil
        }
        historyValid = false
        if fogEnabled || fogDebug {
            let (fw, fh) = Self.fogFull ? (rw, rh) : capBudget(postW, postH, maxPixels: 384 * 216)
            fogVolume = target(.rgba16Float, targetUse, fw, fh)
            fogHistory = taaOn && fogTemporal
                ? (0..<2).compactMap { _ in target(.rgba16Float, targetUse, fw, fh) } : []
            fogValid = false
        }
        if taaOn && rayScene != nil && rtGI {
            let (gw, gh) = Self.giFull ? (min(rw, w * 2), min(rh, h * 2)) : capBudget(postW, postH, maxPixels: 480 * 270)
            giHistory = (0..<2).compactMap { _ in target(.rgba16Float, targetUse, gw, gh) }
            giCount = (0..<2).compactMap { _ in target(.rgba16Float, targetUse, gw, gh) }
            giTemp = target(.rgba16Float, targetUse, gw, gh)
            giFinal = target(.rgba16Float, targetUse, gw, gh)
            giValid = false
            radVolValid = false
            rtShadowValid = false
            shadowMapsValid = false
            ssgiScene = nil
        } else if taaOn && Self.allowSSGI && aoEnabled {
            // Screen-space GI: cap to ~480×270 (matching RT GI's budget) so Crisp 2× native
            // doesn't pay 1.8× more SSGI pixels than RT GI.
            let (sw, sh) = capBudget(postW, postH, maxPixels: 480 * 270)
            giHistory = []
            giCount = target(.rgba16Float, targetUse, sw, sh).map { [$0] } ?? []
            giTemp = target(.rgba16Float, targetUse, sw, sh)
            giFinal = target(.rgba16Float, targetUse, sw, sh)
            let sceneMips = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: .rgba16Float, width: max(1, rw), height: max(1, rh), mipmapped: true)
            sceneMips.mipmapLevelCount = min(sceneMips.mipmapLevelCount, 6)
            sceneMips.usage = [.shaderRead, .renderTarget]
            sceneMips.storageMode = .private
            ssgiScene = device.makeTexture(descriptor: sceneMips)
            ssgiCountReady = false
            giValid = false
            radVolValid = false
            rtShadowValid = false
            shadowMapsValid = false
        } else {
            giHistory = []; giCount = []; giTemp = nil; giFinal = nil; ssgiScene = nil
            giValid = false
            radVolValid = false
            rtShadowValid = false
            shadowMapsValid = false
        }
        if rayScene != nil && allowRTShadows {
            let (shW, shH) = capBudget(postW, postH, maxPixels: 480 * 270)
            rtShadowHistory = (0..<2).compactMap { _ in target(.rgba8Unorm, targetUse, shW, shH) }
            rtShadowFinal = target(.rgba8Unorm, targetUse, shW, shH)
            rtShadowValid = false
        } else {
            rtShadowHistory = []; rtShadowFinal = nil; rtShadowValid = false
        }
        if bloomEnabled {
            bloomA = target(.rgba16Float, targetUse, postW, postH)
            bloomB = target(.rgba16Float, targetUse, postW, postH)
            wideA = target(.rgba16Float, targetUse, max(postW / 2, 1), max(postH / 2, 1))
            wideB = target(.rgba16Float, targetUse, max(postW / 2, 1), max(postH / 2, 1))
        }
    }

    private func makeScaler(_ rw: Int, _ rh: Int, _ ow: Int, _ oh: Int) -> AnyObject? {
        #if canImport(MetalFX)
        guard #available(iOS 26.0, macOS 26.0, tvOS 27.2, *) else { return nil }
        let d = MTLFXTemporalScalerDescriptor()
        d.colorTextureFormat = .rgba16Float
        d.depthTextureFormat = .depth32Float
        d.motionTextureFormat = .rgba16Float
        d.outputTextureFormat = .rgba16Float
        d.inputWidth = rw; d.inputHeight = rh
        d.outputWidth = ow; d.outputHeight = oh
        d.requiresSynchronousInitialization = true
        let made = MTLFXTemporalScalerDescriptor.supportsDevice(device) ? d.makeTemporalScaler(device: device) : nil
        print("MetalFX scaler \(rw)x\(rh) to \(ow)x\(oh): \(made == nil ? "unavailable" : "on")")
        return made
        #else
        return nil
        #endif
    }

    /// Resolves with MetalFX into `output`; false when it isn't in use.
    private func encodeScaler(_ command: MTLCommandBuffer, _ color: MTLTexture, _ depth: MTLTexture, _ output: MTLTexture, jitter: SIMD2<Float>) -> Bool {
        #if canImport(MetalFX)
        guard #available(iOS 26.0, macOS 26.0, tvOS 27.2, *), let fx = fxScaler as? MTLFXTemporalScaler, let motion else { return false }
        fx.colorTexture = color
        fx.depthTexture = depth
        fx.motionTexture = motion
        fx.outputTexture = output
        fx.motionVectorScaleX = Float(motion.width)
        fx.motionVectorScaleY = Float(motion.height)
        // Where the sample sits is the opposite of how far the picture moved (jitter: NDC, y up).
        fx.jitterOffsetX = -jitter.x * Float(color.width) / 2
        fx.jitterOffsetY = jitter.y * Float(color.height) / 2
        fx.isDepthReversed = false
        fx.reset = !historyValid
        fx.encode(commandBuffer: command)
        return true
        #else
        return false
        #endif
    }

    private func encodeHUD(_ encoder: MTLRenderCommandEncoder) {
        guard let overlay, hudCount > 0 else { return }
        encoder.setRenderPipelineState(overlayPipeline)
        var size = SIMD2<Float>(Float(width), Float(height))
        encoder.setVertexBytes(&size, length: MemoryLayout<SIMD2<Float>>.size, index: 1)
        encoder.setVertexBuffer(overlay, offset: 0, index: 0)
        encoder.setFragmentTexture(hudSpriteTexture ?? puddleTexture, index: 0)
        encoder.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: 6, instanceCount: hudCount)
    }
    private var hudCount = 0

    /// Generation runs at the resolved game size (not the screen's), then scales up nearest like
    /// the normal present: a full-screen interpolation cost as much GPU time as the real frame.
    /// Makes (or remakes, on a resize) the frame-generation targets and interpolator; false
    /// when MetalFX frame interpolation isn't available, which turns `--frame-gen` off.
    private func prepareFrameGen(input: MTLTexture, output: MTLTexture) -> Bool {
        if fgUnsupported { return false }
        if let fg, fg.output.width == output.width, fg.output.height == output.height,
           fgInputSize == SIMD2(input.width, input.height) { return true }
        #if canImport(MetalFX)
        guard #available(iOS 26.0, macOS 26.0, tvOS 27.2, *) else { return disableFrameGen("needs iOS 26") }
        let d = MTLFXFrameInterpolatorDescriptor()
        d.colorTextureFormat = .rgba16Float
        d.outputTextureFormat = .rgba16Float
        d.depthTextureFormat = .depth32Float
        d.motionTextureFormat = .rgba16Float
        d.uiTextureFormat = .rgba16Float
        d.inputWidth = input.width; d.inputHeight = input.height
        d.outputWidth = output.width; d.outputHeight = output.height
        guard MTLFXFrameInterpolatorDescriptor.supportsDevice(device),
              let fi = d.makeFrameInterpolator(device: device) else { return disableFrameGen("not supported on this device") }
        let use: MTLTextureUsage = [.renderTarget, .shaderRead, .shaderWrite]
        func make(_ extra: MTLTextureUsage) -> MTLTexture? {
            let t = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: .rgba16Float, width: output.width, height: output.height, mipmapped: false)
            t.usage = use.union(extra)
            t.storageMode = .private
            return device.makeTexture(descriptor: t)
        }
        guard let a = make(fi.colorTextureUsage), let b = make(fi.colorTextureUsage),
              let ui = make(fi.uiTextureUsage), let out = make(fi.outputTextureUsage) else { return disableFrameGen("no targets") }
        NSLog("FRAME GEN on: input %dx%d output %dx%d (depth usage %lu, motion usage %lu)", input.width, input.height,
              output.width, output.height, fi.depthTextureUsage.rawValue, fi.motionTextureUsage.rawValue)
        fg = ([a, b], ui, out)
        fgInterpolator = fi
        fgInputSize = SIMD2(input.width, input.height)
        fgHistory = false
        fgShowReal = false
        return true
        #else
        return disableFrameGen("no MetalFX")
        #endif
    }
    private var fgInputSize = SIMD2<Int>(0, 0)

    private func disableFrameGen(_ why: String) -> Bool {
        NSLog("FRAME GEN off: %@", why)
        fgUnsupported = true
        fg = nil
        applyDisplayRate()
        return false
    }

    /// After the real frame is finished into `fg.color[fgCurrent]`: the HUD into its own texture,
    /// then the generated frame between the previous real one and this onto the screen (this one
    /// shows on the next refresh), or this one straight away when there's no history yet.
    private func encodeFrameGen(_ command: MTLCommandBuffer, to drawable: CAMetalDrawable, depth: MTLTexture,
                                jitter: SIMD2<Float>, u: UnsafeMutablePointer<Float>) -> MTLCommandBuffer? {
        guard let fg, let gen = queue.makeCommandBuffer() else { return nil }
        let hud = MTLRenderPassDescriptor()
        hud.colorAttachments[0].texture = fg.ui
        hud.colorAttachments[0].loadAction = .clear
        hud.colorAttachments[0].clearColor = MTLClearColor(red: 0, green: 0, blue: 0, alpha: 0)
        hud.colorAttachments[0].storeAction = .store
        if let encoder = command.makeRenderCommandEncoder(descriptor: hud) {
            encodeHUD(encoder)
            encoder.endEncoding()
        }
        let current = fg.color[fgCurrent]
        var generated = false
        #if canImport(MetalFX)
        if fgHistory, #available(iOS 26.0, macOS 26.0, tvOS 27.2, *), let fi = fgInterpolator as? MTLFXFrameInterpolator, let motion {
            fi.colorTexture = current
            fi.prevColorTexture = fg.color[fgCurrent ^ 1]
            fi.depthTexture = depth
            fi.motionTexture = motion
            // Motion is a uv offset to last frame (y down), so pixels are uv × the render size.
            fi.motionVectorScaleX = Float(motion.width)
            fi.motionVectorScaleY = Float(motion.height)
            fi.jitterOffsetX = jitter.x * Float(depth.width) / 2
            fi.jitterOffsetY = -jitter.y * Float(depth.height) / 2
            fi.deltaTime = Self.frameGen30 ? 1.0 / 30 : 1.0 / 60
            // u[70].w = near plane; u[69].w = 1 / tan(vertical fov / 2).
            fi.nearPlane = max(u[283], 0.01)
            fi.farPlane = 4000
            fi.fieldOfView = 2 * atan(1 / max(u[279], 0.001)) * 180 / .pi
            fi.aspectRatio = Float(width) / Float(max(height, 1))
            fi.isDepthReversed = false
            fi.uiTexture = fg.ui
            fi.isUITextureComposited = false
            fi.shouldResetHistory = false
            fi.outputTexture = fg.output
            fi.encode(commandBuffer: gen)
            generated = true
        }
        #endif
        if generated {
            showFrameGen(gen, fg.output, on: drawable, hud: false)
            fgShowReal = true
            fgGenerated += 1
        } else {
            showFrameGen(gen, current, on: drawable, hud: true)
            fgCurrent ^= 1
            fgReal += 1
        }
        fgHistory = true
        return gen
    }

    private func showFrameGen(_ command: MTLCommandBuffer, _ source: MTLTexture, on drawable: CAMetalDrawable, hud: Bool) {
        let pass = MTLRenderPassDescriptor()
        pass.colorAttachments[0].texture = drawable.texture
        pass.colorAttachments[0].loadAction = .dontCare
        pass.colorAttachments[0].storeAction = .store
        guard let encoder = command.makeRenderCommandEncoder(descriptor: pass) else { return }
        encoder.setRenderPipelineState(presentPipeline)
        var limit: Float = 1000
        encoder.setFragmentBytes(&limit, length: MemoryLayout<Float>.size, index: 0)
        encoder.setFragmentTexture(source, index: 0)
        encoder.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: 3)
        if hud { encodeHUD(encoder) }
        encoder.endEncoding()
    }

    /// Only this player's words and buttons, over the view behind, which draws the world for both.
    private func presentWords() {
        guard let command = queue.makeCommandBuffer(), let drawable = metalLayer.nextDrawable() else { return }
        let pass = MTLRenderPassDescriptor()
        pass.colorAttachments[0].texture = drawable.texture
        pass.colorAttachments[0].loadAction = .clear
        pass.colorAttachments[0].clearColor = MTLClearColorMake(0, 0, 0, 0)
        pass.colorAttachments[0].storeAction = .store
        guard let encoder = command.makeRenderCommandEncoder(descriptor: pass) else { return }
        encodeHUD(encoder)
        encoder.endEncoding()
        takeShot(command, drawable.texture)
        command.present(drawable)
        inFlight += 1
        let drawn = takeDrawn()
        command.addCompletedHandler { [weak self] _ in
            Task { @MainActor [weak self] in
                self?.inFlight -= 1
                drawn?()
            }
        }
        command.commit()
    }

    /// The refresh after a generated frame: the real frame it led up to, with its HUD.
    private func presentHeldReal() {
        fgShowReal = false
        guard let fg, let command = queue.makeCommandBuffer(), let drawable = metalLayer.nextDrawable() else { return }
        showFrameGen(command, fg.color[fgCurrent], on: drawable, hud: true)
        fgCurrent ^= 1
        fgReal += 1
        command.present(drawable)
        #if !targetEnvironment(simulator)
        drawable.addPresentedHandler { [weak self] shown in
            let time = shown.presentedTime
            guard time > 0 else { return }
            Task { @MainActor [weak self] in self?.notePresent(time) }
        }
        #endif
        inFlight += 1
        command.addCompletedHandler { [weak self] buffer in
            let gpuMS = max(0, buffer.gpuEndTime - buffer.gpuStartTime) * 1000
            let success = buffer.status == .completed
            Task { @MainActor [weak self] in
                guard let self else { return }
                self.inFlight -= 1
                if success {
                    self.dismissSplashIfNeeded()
                    self.countFrame(gpuMS: gpuMS)
                }
            }
        }
        command.commit()
    }

    private func target(_ format: MTLPixelFormat, _ usage: MTLTextureUsage, _ w: Int, _ h: Int) -> MTLTexture? {
        let descriptor = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: format, width: max(1, w), height: max(1, h), mipmapped: false)
        descriptor.usage = usage
        descriptor.storageMode = .private
        return device.makeTexture(descriptor: descriptor)
    }

    /// Where captures go: Documents, or Caches on tvOS, where an app may write nowhere else.
    private nonisolated static var dumpFolder: URL? {
        if let folder = argString("--shots-to") { return URL(fileURLWithPath: folder, isDirectory: true) }
        #if os(tvOS)
        return FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first
        #else
        return FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first
        #endif
    }

    private static let step = 1.0 / 60.0

    private func copy(_ data: Data?, into buffer: inout MTLBuffer?) -> Int {
        guard let data, !data.isEmpty else { return 0 }
        if buffer == nil || buffer!.length < data.count {
            buffer = device.makeBuffer(length: max(data.count, (buffer?.length ?? 0) * 2), options: .storageModeShared)
        }
        guard let buffer else { return 0 }
        data.withUnsafeBytes { buffer.contents().copyMemory(from: $0.baseAddress!, byteCount: data.count) }
        return data.count
    }

    /// Starts the script's next frame on its queue; the result is encoded on a later tick.
    private func runScriptFrame(_ link: CADisplayLink) {
        bank += lastTime == 0 ? Self.step : min(4 * Self.step, link.timestamp - lastTime)
        lastTime = link.timestamp
        // `--freeze N` (and `--capture-views`, from the end of warm-up) holds the simulation, so every
        // pass view shows the same frame and TAA converges the traced noise.
        let frozen = Self.freezeFrame > 0 && presentedCount >= Self.freezeFrame
        // At most two steps a frame. A slow frame drops its backlog rather than running four steps
        // next time, which made that frame slow too and kept the game stuck below the display rate.
        let steps = frozen ? 0 : min(2, Int(bank / Self.step))
        bank -= Double(steps) * Self.step
        if frozen { bank = 0 } else if bank >= Self.step { bank = bank.truncatingRemainder(dividingBy: Self.step) }
        scriptBusy = true
        script.frame([steps, bank / Self.step, residentRiver, residentMeshes, skipBlobShadows, metalSway, directionalShadows,
                      shadowDebug, pointShadows, pointDebug, flatTerrain]) { [weak self] frame, error in
            guard let self else { return }
            scriptBusy = false
            if let error {
                report?(error)
                setRunning(false)
                return
            }
            if let frame, frame.mainQueuedAt > 0 {
                let mainWait = (CACurrentMediaTime() - frame.mainQueuedAt) * 1000
                pace.mainWaits.append(mainWait)
                if mainWait > 4 {
                    Self.signposter.emitEvent("mainDeliverLate", "\(String(format: "%.1f ms", mainWait), privacy: .public)")
                }
            }
            readyFrame = frame
        }
    }

    @objc private func tick(_ link: CADisplayLink) {
        let tickState = Self.signposter.beginInterval("tick")
        defer { Self.signposter.endInterval("tick", tickState) }
        // Refreshes the main thread never saw: the previous tick ran past them.
        let interval = link.targetTimestamp - link.timestamp
        if interval > 0.002 { refresh = interval }
        if lastTick > 0 {
            pace.ticks += 1
            let gap = link.timestamp - lastTick
            let gapMS = gap * 1000
            if gapMS > pace.maxTickGapMS { pace.maxTickGapMS = gapMS }
            let missed = max(0, Int((gap / refresh).rounded()) - 1)
            if missed > 0 {
                pace.missedTicks += missed
                Self.signposter.emitEvent("lateTick", "\(String(format: "%d ticks (%.1f ms)", missed, gapMS), privacy: .public)")
            }
        }
        lastTick = link.timestamp
        if inFlight >= maxInFlight { pace.busySkips += 1; return }
        if fgShowReal {
            // Keep the script busy on the shown-real refresh too, so the next real frame is ready
            // in time (it otherwise only started on real refreshes, and one slow step halved the rate).
            if !scriptBusy && readyFrame == nil { runScriptFrame(link) }
            presentHeldReal()
            return
        }
        if drainNext { drainNext = false; pace.aheadSkips += 1; return }
        settleShare()
        let taa = taaOn && depthTargets.count == 2 && history.count == 2
        if taa { depth = depthTargets[taaFrame & 1] }
        guard let color, let depth, window != nil else { return }
        // Pipelined: the script runs the next frame on its own queue while this encodes the last one,
        // so the main thread only uploads and encodes.
        let ready = readyFrame
        readyFrame = nil
        if !scriptBusy { runScriptFrame(link) }
        guard let frame = ready else {
            pace.scriptNotReady += 1
            Self.signposter.emitEvent("scriptNotReady")
            return
        }
        frameSlot = (frameSlot + 1) % frameBuffers.count
        let slot = frameBuffers[frameSlot]
        uniforms = slot.uniforms; world = slot.world; overlay = slot.overlay
        instances = slot.instances; shadowCasters = slot.shadowCasters; billboards = slot.billboards
        defer {
            frameBuffers[frameSlot] = FrameBuffers(uniforms: uniforms, world: world, overlay: overlay,
                                                   instances: instances, shadowCasters: shadowCasters,
                                                   billboards: billboards)
        }
        let start = CACurrentMediaTime()
        let recorded = start
        if (uniforms?.length ?? 0) < Self.uniformFloats * 4 {
            uniforms = device.makeBuffer(length: Self.uniformFloats * 4, options: .storageModeShared)
        }
        guard copy(frame.bytes("uniforms"), into: &uniforms) == 268 * 4,
              let uniformBuffer = uniforms else { return }
        probeCenter = frame.doubles("probeCenter")
        if frame.bool("cut") {
            probeReset = true
            historyValid = false
            fgHistory = false
            giValid = false
            radVolValid = false
            rtShadowValid = false
            shadowMapsValid = false
            fogValid = false
        }
        let wordsOnly = frame.bool("wordsOnly")
        // Opaque again only when its words are off the screen: what is clear in them would turn black.
        worldFrames = wordsOnly ? 0 : min(worldFrames + 1, 9)
        let opaque = !wordsOnly && (metalLayer.isOpaque || worldFrames > 8)
        if metalLayer.isOpaque != opaque { metalLayer.isOpaque = opaque }
        if wordsOnly {
            hudCount = copy(frame.bytes("overlay"), into: &overlay) / 32
            presentWords()
            return
        }
        let frameUniforms = uniformBuffer.contents().assumingMemoryBound(to: Float.self)
        // u[108] = camera cutaway (hero chest, amount), from NativeGame.js.
        let cutaway = frame.doubles("cutaway") ?? []
        for i in 0..<4 { frameUniforms[432 + i] = Float(cutaway.count == 4 ? cutaway[i] : 0) }
        // u[109].x = puddle level (standing water, lingers after the ground dries).
        frameUniforms[436] = Float(frame.num("puddleLevel") ?? 0)
        // u[109].y = rain falling now (raindrop rings); u[110...113] = heat shimmer columns over fires.
        frameUniforms[437] = Float(frame.num("rain") ?? 0)
        // u[109].z = northern lights (snowy nights), 0..1.
        frameUniforms[438] = Float(frame.num("aurora") ?? 0)
        // u[109].w = the wider cutaway for a cave bridge deck.
        frameUniforms[439] = Float(frame.num("deckCutaway") ?? 0)
        let heat = frame.doubles("heat") ?? []
        for i in 0..<16 { frameUniforms[440 + i] = Float(heat.count == 16 ? heat[i] : 0) }
        if let extra = frame.doubles("extraLights"), extra.count == 64 {
            for i in 0..<64 { frameUniforms[368 + i] = Float(extra[i]) }
        }
        Self.lightGrid(frameUniforms)
        let jitter = taa ? Self.halton(taaFrame, phases: taau ? Self.jitterPhases(taauRatio) : 8) * SIMD2<Float>(2 / Float(color.width), 2 / Float(color.height)) : .zero
        frameUniforms[268] = jitter.x
        frameUniforms[269] = jitter.y
        frameUniforms[270] = prevJitter.x
        frameUniforms[271] = prevJitter.y
        for i in 0..<16 { frameUniforms[272 + i] = historyValid ? prevCamera[i] : frameUniforms[i] }
        frameUniforms[288] = Self.objectMotion
        // u[73] = grade (on, saturation, top entry); u[74] = post (bloom, vignette, grain, seed).
        updateGrade(frame.doubles("grade"))
        let hasGrade = frame.bool("hasGrade") && gradeTexture != nil
        frameUniforms[292] = hasGrade ? 1 : 0
        frameUniforms[293] = Float(frame.num("gradeSat") ?? 1)
        frameUniforms[294] = gradeEntries
        let post = frame.doubles("post")
        let bloomWide = ProcessInfo.processInfo.arguments.contains("--no-bloom-wide") || quality < .balanced ? 0
            : Float(frame.num("bloomWide") ?? 0)
        for i in 0..<4 { frameUniforms[296 + i] = Float(post?.count == 4 ? post![i] : 0) }
        // u[75...77] = sky: top (0..255) + horizon row, horizon + dither, clouds + on + custom backdrop.
        let sky = frame.doubles("sky")
        let hasSky = skyEnabled && sky?.count == 12
        for i in 0..<12 { frameUniforms[300 + i] = Float(hasSky ? sky![i] : 0) }
        frameUniforms[310] = hasSky ? 1 : 0
        var hasBackdrop = false
        if let backdrop = frame.bytes("backdrop") {
            let bw = Int(frame.num("backdropW") ?? 0)
            let bh = Int(frame.num("backdropH") ?? 0)
            hasBackdrop = updateBackdrop(backdrop, width: bw, height: bh)
        }
        frameUniforms[311] = hasBackdrop ? 1 : 0
        // u[80...90] = fog extras: wake velocities and the spot cone.
        let fogExtra = frame.doubles("fog")
        for i in 0..<48 { frameUniforms[320 + i] = Float(fogExtra?.count == 48 ? fogExtra![i] : 0) }
        // Linearize all light & atmosphere color uniforms once per frame (u[115].xyz keeps sRGB sunCol for sky dome).
        frameUniforms[460] = frameUniforms[32]
        frameUniforms[461] = frameUniforms[33]
        frameUniforms[462] = frameUniforms[34]
        frameUniforms[463] = 0
        // u[116...120]: display-space mist ambient and the four shaft colours.
        // Save before linearising so the fog march never converts colour per step.
        if frameUniforms[31] > 0 {
            for c in 0..<3 {
                let sky = frameUniforms[20 + c] * 0.55 + frameUniforms[40 + c] * 0.45
                frameUniforms[464 + c] = frameUniforms[184 + c] * 0.62 + sky * 0.38
                for i in 0..<4 { frameUniforms[468 + i * 4 + c] = frameUniforms[48 + i * 8 + c] }
            }
        }
        Self.linearizeRGB(frameUniforms, 16)  // u[4]: water/cave fallback & clear
        Self.linearizeRGB(frameUniforms, 20)  // u[5]: sky ambient
        Self.linearizeRGB(frameUniforms, 24)  // u[6]: ground ambient
        Self.linearizeRGB(frameUniforms, 32)  // u[8]: sun/moon directional
        Self.linearizeRGB(frameUniforms, 40)  // u[10]: distance fog
        Self.linearizeRGB(frameUniforms, 184) // u[46]: volumetric fog ambient
        Self.linearizeRGB(frameUniforms, 360) // u[90]: volumetric spot cone
        for i in 0..<8 {
            Self.linearizeRGB(frameUniforms, 48 + i * 8)   // u[12 + i*2]: point lights 0..7
            Self.linearizeRGB(frameUniforms, 372 + i * 8)  // u[93 + i*2]: extra point lights 8..15
        }
        let billboardCount = copy(frame.bytes("billboards"), into: &billboards) / 48
        let waterFoam = Float(frame.num("foam") ?? 0)
        if let map = frame.bytes("puddleMap") {
            updatePuddles(map, side: Int(frameUniforms[265]))
        }
        if let removals = frame.strings("terrainRemovals") {
            for key in removals { terrainChunks.removeValue(forKey: key) }
        }
        do {
            for chunk in frame.list("terrainUpdates") {
                guard let key = chunk.str("key") else { continue }
                var buffer: MTLBuffer?
                let vertices = copy(chunk.bytes("triangles"), into: &buffer) / 64 * 3
                let values = chunk.doubles("bounds")
                let bounds = values.flatMap { $0.count == 4 ? SIMD4<Float>(Float($0[0]), Float($0[1]), Float($0[2]), Float($0[3])) : nil }
                if let buffer, vertices > 0 {
                    terrainChunks[key] = TerrainChunk(buffer: buffer, vertices: vertices, bounds: bounds)
                    uploadedTerrainVertices += vertices
                }
            }
        }
        if let cells = frame.bytes("river") {
            var fresh: MTLBuffer?
            riverCount = copy(cells, into: &fresh) / 32
            river = fresh
        }
        if grassEnabled && passOn("grass"), let tufts = frame.bytes("grass") {
            var fresh: MTLBuffer?
            grassBufferCount = copy(tufts, into: &fresh) / 24
            grass = fresh
        }
        // High draws every tuft; Balanced and below draw the game's smaller set, as WebGL does.
        let requestedGrass = Int((quality >= .high ? frame.num("grassCount") : frame.num("grassBalancedCount") ?? frame.num("grassCount")) ?? 0)
        grassCount = min(requestedGrass, grassBufferCount)
        do {
            // A mesh ID can be recycled for a different mesh, so a stale buffer under it is never kept. If the new
            // buffer could not be allocated, tell JS to forget those meshes: it then re-sends their triangles the
            // next time it draws them, instead of treating them as resident and leaving them invisible.
            var failedUploads: [Double] = []
            for mesh in frame.list("newMeshes") {
                guard let id = mesh.num("id") else { continue }
                var buffer: MTLBuffer?
                let triangles = mesh.bytes("triangles")
                let vertices = copy(triangles, into: &buffer) / 80 * 3
                if let buffer, vertices > 0 { meshes[Int(id)] = (buffer, vertices) }
                else {
                    meshes.removeValue(forKey: Int(id))
                    if let triangles, triangles.count >= 80 { failedUploads.append(id) }
                }
            }
            if !failedUploads.isEmpty { script.call("meshUploadFailed", [failedUploads]) }
        }
        let instanceCount = copy(frame.bytes("instances"), into: &instances) / 96
        lastInstanceCount = instanceCount
        let batches = frame.doubles("batches")?.map { Int($0) } ?? []
        let dynamicCount = copy(frame.bytes("world"), into: &world) / 64 * 3
        let overlayCount = copy(frame.bytes("overlay"), into: &overlay) / 32
        hudCount = overlayCount
        let casterCount = copy(frame.bytes("shadowCasters"), into: &shadowCasters) / 12
        guard !terrainChunks.isEmpty || dynamicCount > 0 || hasBackdrop, let command = queue.makeCommandBuffer() else { return }
        let is2DOnly = hasBackdrop && terrainChunks.isEmpty && dynamicCount == 0 && overlayCount == 0
        let taaActive = taa && !is2DOnly
        gpuTimers?.begin(slot: frameSlot)
        let recordMS = frame.jsMS
        if profiling, let timings = frame.doubles("profile"),
           timings.count == profileTotals.count {
            for i in timings.indices { profileTotals[i] += timings[i] }
            profileFrames += 1
            if recordMS > (peakProfile.first ?? 0) { peakProfile = [recordMS] + timings }
            if peakPropsProfile.isEmpty || timings[4] > peakPropsProfile[4] { peakPropsProfile = timings }
            if peakLandProfile.isEmpty || timings[11] > peakLandProfile[11] { peakLandProfile = timings }
            if peakActorProfile.isEmpty || timings[5] > peakActorProfile[5] { peakActorProfile = timings }
        }
        if profiling {
            recordTimes.append(recordMS)
            invokeTimes.append(frame.invokeMS)
            convertTimes.append(frame.convertMS)
            buildTimes.append((CACurrentMediaTime() - recorded) * 1000)
        }
        if let name = frame.str("bench") {
            if let note = frame.str("benchNote") { benchNote = note }
            benchFrameExtra = ["drawMs", "packMs", "newMeshCount", "outboxMs", "preSimMs", "totalMs", "simLoopMs", "benchBotMs", "steps"].map { frame.num($0) ?? 0 }
            if name != "done", let bot = frame.num("benchBotMs") { benchStats[name]?.bot.append(bot) }
            noteBench(name, jsMS: recordMS, uploadMS: (CACurrentMediaTime() - recorded) * 1000,
                      profile: frame.doubles("profile"))
        }

        stepQuality()
        if !is2DOnly, let rayScene {
            // Static resident BLASes avoid 60+ bent-tree compute dispatches and ~28 BVH rebuilds/s
            // across all platforms; raster rendering in `scene` still applies full Metal wind sway.
            rayScene.bendSwaying = false
            let focus = SIMD2<Float>(frameUniforms[0] + frameUniforms[12] * 140, frameUniforms[1] + frameUniforms[13] * 140)
            rayScene.update(command, slot: frameSlot,
                            terrain: terrainChunks.values.map { .init(buffer: $0.buffer, triangles: $0.vertices / 3, stride: 16) },
                            meshes: meshes.mapValues { .init(buffer: $0.buffer, triangles: $0.vertices / 3, stride: 20) },
                            dynamic: world.map { .init(buffer: $0, triangles: dynamicCount / 3, stride: 16) },
                            instances: instances, batches: batches, instanceCount: instanceCount,
                            focus: focus)
        }
        let traced = !is2DOnly && rayScene?.top != nil
        let useScreenRTShadows = traced && allowRTShadows && passOn("rtshadows") &&
            !shadowDebug && !pointDebug && rtShadowTracePipeline != nil && rtShadowFilterPipeline != nil &&
            rtShadowHistory.count == 2 && rtShadowFinal != nil
        // With RT shadows (screen-space or inline), both surface shadows and fog trace rtScene directly — skip shadow maps.
        let skipShadowMaps = is2DOnly || (traced && (rtShadows || useScreenRTShadows) && !shadowDebug && !pointDebug)
        if skipShadowMaps {
            shadowMapsValid = false
        } else {
            // Alternate sun and point shadow maps (30 Hz each) after initial populate to halve shadow-map cost on non-RT GPUs.
            let refreshBoth = !shadowMapsValid || shadowDebug || pointDebug
            let drawSun = frameUniforms[108] > 0.5 && (refreshBoth || (shadowMapFrame & 1) == 0)
            let drawPoint = frameUniforms[110] > 0.5 && (refreshBoth || (shadowMapFrame & 1) == 1)
            if drawSun {
                encodeShadowMap(command, point: false, uniforms: uniformBuffer, dynamicCount: dynamicCount,
                                casterCount: casterCount, batches: batches, instanceCount: instanceCount)
            }
            if drawPoint {
                encodeShadowMap(command, point: true, uniforms: uniformBuffer, dynamicCount: dynamicCount,
                                casterCount: casterCount, batches: batches, instanceCount: instanceCount)
            }
            shadowMapFrame += 1
            shadowMapsValid = true
        }
        frameUniforms[312] = traced ? 1 : 0
        frameUniforms[313] = waterFoam
        frameUniforms[314] = traced && rtGI ? Float(frame.num("gi") ?? 1) : 0
        frameUniforms[315] = Float(presentedCount % 64)
        // Views change after a 5 s warm-up; each holds 3 s (cycle) or 1 s (captures).
        let viewFrames = Self.captureViews ? 120 : 360
        let viewStep = presentedCount >= Self.viewWarmup ? (presentedCount - Self.viewWarmup) / viewFrames : -1
        let previousView = passView
        if Self.viewCycle || Self.captureViews {
            passView = viewStep < 0 ? 0 : viewStep % Self.passViews.count
        } else {
            passView = requestedView ?? Self.fixedView
        }
        if passView != previousView {
            historyValid = false
            print("Pass view: \(Self.passViews[passView])")
        }
        let captureView = Self.captureViews && viewStep >= 0 && viewStep < Self.passViews.count &&
            (presentedCount - Self.viewWarmup) % viewFrames == viewFrames - 1
        // The probe and rays views are the final image with probes or the fog march drawn over it; the shaders see view 0.
        let raysView = passView == Self.raysView
        frameUniforms[316] = Float(passView == Self.probeView || raysView ? 0 : passView)
        if passView != 0 || aoDebug || shadowDebug || pointDebug || fogDebug { frameUniforms[292] = 0 }
        let giOn = !is2DOnly && traced && rtGI && taaActive && giHistory.count == 2 && giFinal != nil
        let ssgiOn = !giOn && !is2DOnly && Self.allowSSGI && aoEnabled && passOn("ssgi") && taaActive && !(traced && rtGI) &&
            ssgiPipeline != nil && giFinal != nil && giTemp != nil && !giCount.isEmpty
        if ssgiOn { frameUniforms[314] = Float(frame.num("gi") ?? 1) } else if !giOn { giValid = false }
        frameUniforms[317] = (giOn || ssgiOn) && giValid ? 1 : 0
        let ssrOn = Self.allowSSR && passOn("ssr") && taaActive && historyValid && history.count == 2 && !traced && !is2DOnly
        frameUniforms[456] = ssrOn ? 1 : 0
        frameUniforms[457] = Self.shadowChecker && passOn("checker") ? 1 : 0
        // SSGI slices a frame (u[114].z): fewer cost less, and the rotation over frames fills in.
        // Auto: one without ray tracing (A12: 0.86 ms against 2.0 for three, A19 in A12 mode),
        // three where SSGI is only the fallback for RT GI.
        let autoSlices = rayScene == nil ? 1 : 3
        frameUniforms[458] = Float(Self.ssgiSlicesArg ?? (passOff.contains("ssgi-1") ? 1 : passOff.contains("ssgi-2") ? 2 : passOff.contains("ssgi-3") ? 3 : autoSlices))
        // u[79].w: inline forward shadow rays (0 when using screen-space depth-buffer RT shadows or shadow maps).
        let maxShadowRays = min(2, Int(frame.num("shadowRays") ?? 4))
        frameUniforms[319] = (!useScreenRTShadows && traced && rtShadows) ? Float(Self.shadowRaysArg.map { min($0, Int(frame.num("shadowRays") ?? 4)) } ?? maxShadowRays) : 0
        // u[114].w: half-res depth-buffer RT shadow mask (0 = off, 1 = sun + light 0, 2 = sun + lights 0..1).
        frameUniforms[459] = useScreenRTShadows ? (quality >= .high ? 2 : 1) : 0
        let isolateShadow = shadowDebug || pointDebug || (passView != 0 && !raysView)
        let cutawayOn = frameUniforms[435] > 0.01
        // The shadows view tints the cut instead of removing it, so it keeps the discarding shader.
        let cutInShader = cutawayOn && passView == 10
        // Little Fire's colours (u[7].w), no lighthouse (u[88].w), no traced light shafts (u[79].w).
        plainFog = frameUniforms[31] > 0.5 && frameUniforms[355] <= 0.5 && frameUniforms[319] <= 0.5
        sceneBuild = cutInShader ? .cut : frameUniforms[316] == 0 && !isolateShadow && traced == (rayScene != nil) ? .plain : .full
        // The shadow and lighting views sample the same RT texture as the final image.
        let depthPrePassOn = useScreenRTShadows && (!isolateShadow || passView == 10 || passView == 8)
        if !useScreenRTShadows || !depthPrePassOn { rtShadowValid = false }
        if depthPrePassOn {
            let prepass = MTLRenderPassDescriptor()
            prepass.depthAttachment.texture = depth
            prepass.depthAttachment.loadAction = .clear
            prepass.depthAttachment.storeAction = .store
            prepass.depthAttachment.clearDepth = 1
            gpuTimers?.render(prepass, "depth")
            if let preEncoder = command.makeRenderCommandEncoder(descriptor: prepass) {
                preEncoder.setDepthStencilState(depthState)
                preEncoder.setVertexBuffer(uniformBuffer, offset: 0, index: 1)
                if cutawayOn && !cutInShader {
                    preEncoder.setFragmentBuffer(uniformBuffer, offset: 0, index: 1)
                    preEncoder.setFragmentTexture(blueNoise ?? puddleTexture, index: 7)
                }
                let table = (cutawayOn && !cutInShader) ? cutDepthOnlyPipelines : depthOnlyPipelines
                if let p = table["nativeLandVertex"] { preEncoder.setRenderPipelineState(p); drawTerrain(preEncoder) }
                if let world, dynamicCount > 0, let p = table["nativeWorldVertex"] {
                    preEncoder.setRenderPipelineState(p)
                    preEncoder.setVertexBuffer(world, offset: 0, index: 0)
                    preEncoder.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: dynamicCount)
                }
                if let river, riverCount > 0, let p = table["nativeRiverVertex"] {
                    preEncoder.setRenderPipelineState(p)
                    preEncoder.setVertexBuffer(river, offset: 0, index: 0)
                    preEncoder.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: 6, instanceCount: riverCount)
                }
                if let p = table["nativeMeshVertex"] {
                    drawMeshBatches(preEncoder, pipeline: p, batches: batches, instanceCount: instanceCount)
                }
                // Skip grass in the depth pre-pass: 4,000+ blades don't occlude big geometry,
                // so drawing them once in `scene` with `.less` saves double vertex work.
                preEncoder.endEncoding()
            }
            if useScreenRTShadows {
                encodeRTShadows(command, depth: depth, prevDepth: depthTargets[(taaFrame + 1) & 1], uniforms: uniformBuffer)
            }
        }
        if traced {
            // u[109].x, the puddle level: nativePuddleMask finds no puddle at or under 0.12.
            encodeReflections(command, depthReady: depthPrePassOn, uniforms: uniformBuffer, puddles: frameUniforms[436] > 0.12,
                              riverCount: riverCount, batches: batches, instanceCount: instanceCount)
        }
        let scene = MTLRenderPassDescriptor()
        scene.colorAttachments[0].texture = color
        scene.colorAttachments[0].loadAction = .clear
        scene.colorAttachments[0].storeAction = .store
        // u[4].xyz is already linearized above.
        scene.colorAttachments[0].clearColor = MTLClearColorMake(Double(frameUniforms[16]), Double(frameUniforms[17]), Double(frameUniforms[18]), 1)
        scene.depthAttachment.texture = depth
        scene.colorAttachments[1].texture = motion
        scene.colorAttachments[1].loadAction = .clear
        scene.colorAttachments[1].clearColor = MTLClearColorMake(0, 0, 0, 0)
        scene.colorAttachments[1].storeAction = taa ? .store : .dontCare
        scene.depthAttachment.loadAction = depthPrePassOn ? .load : .clear
        // Traced AO replaces the screen-space pass (`--no-rt-gi` brings it back).
        let drawAO = !is2DOnly && ((aoEnabled && passOn("ao")) || aoDebug) && !isolateShadow && !fogDebug && !(traced && rtGI && !aoDebug) && !(ssgiOn && !aoDebug)
        if let steps = Self.fogSteps { frameUniforms[194] = Float(steps) }
        let drawFog = !is2DOnly && ((fogEnabled && passOn("fog")) || fogDebug) && !isolateShadow && !aoDebug && frameUniforms[187] > 0
        let fogTemporalOn = drawFog && taaActive && fogHistory.count == 2
        frameUniforms[318] = fogTemporalOn ? 1 : 0
        if !fogTemporalOn { fogValid = false }
        scene.depthAttachment.storeAction = drawAO || drawFog || taa ? .store : .dontCare
        scene.depthAttachment.clearDepth = 1
        gpuTimers?.render(scene, "scene")
        guard let sceneEncoder = command.makeRenderCommandEncoder(descriptor: scene) else { return }
        sceneEncoder.setDepthStencilState(depthState)
        sceneEncoder.setVertexBuffer(uniformBuffer, offset: 0, index: 1)
        sceneEncoder.setFragmentBuffer(uniformBuffer, offset: 0, index: 1)
        sceneEncoder.setFragmentTexture(shadowDepth, index: 3)
        sceneEncoder.setFragmentTexture(pointDepth, index: 4)
        sceneEncoder.setFragmentTexture(puddleTexture, index: 5)
        sceneEncoder.setFragmentTexture(blueNoise ?? puddleTexture, index: 7)
        sceneEncoder.setFragmentTexture(giFinal ?? puddleTexture, index: 8)
        sceneEncoder.setFragmentTexture(taa ? depthTargets[(taaFrame + 1) & 1] : shadowDepth, index: 9)
        sceneEncoder.setFragmentTexture(giHistory.first ?? puddleTexture, index: 10)
        sceneEncoder.setFragmentTexture(backdropTexture ?? puddleTexture, index: 11)
        sceneEncoder.setFragmentTexture(ssrOn ? history[(taaFrame + 1) & 1] : puddleTexture, index: 12)
        sceneEncoder.setFragmentTexture(rtShadowFinal ?? puddleTexture, index: 13)
        sceneEncoder.setFragmentTexture(reflectMap ?? puddleTexture, index: 14)
        if let rayScene, let top = rayScene.top, let materials = rayScene.materials {
            sceneEncoder.setFragmentAccelerationStructure(top, bufferIndex: 2)
            sceneEncoder.setFragmentBuffer(materials, offset: 0, index: 3)
            sceneEncoder.useResources(rayScene.resident, usage: .read, stages: .fragment)
        }
        if passView != 0 { scene.colorAttachments[0].clearColor = MTLClearColorMake(0, 0, 0, 1) }
        if (hasSky || hasBackdrop) && passView == 0 {
            // The sky first, behind everything: no depth test or write, no motion (TAA reprojects it).
            sceneEncoder.setDepthStencilState(skyDepthState)
            sceneEncoder.setRenderPipelineState(skyPipeline)
            sceneEncoder.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: 3)
            sceneEncoder.setDepthStencilState(depthState)
        }
        func drawGeometry(_ pick: (String, MTLRenderPipelineState) -> MTLRenderPipelineState, includeGrass: Bool = true) {
            sceneEncoder.setRenderPipelineState(pick("nativeLandVertex", scenePipeline(.land)))
            drawTerrain(sceneEncoder)
            if let world, dynamicCount > 0 {
                sceneEncoder.setRenderPipelineState(pick("nativeWorldVertex", scenePipeline(.world)))
                sceneEncoder.setVertexBuffer(world, offset: 0, index: 0)
                sceneEncoder.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: dynamicCount)
            }
            if let river, riverCount > 0 {
                sceneEncoder.setRenderPipelineState(pick("nativeRiverVertex", scenePipeline(.river)))
                sceneEncoder.setVertexBuffer(river, offset: 0, index: 0)
                sceneEncoder.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: 6, instanceCount: riverCount)
            }
            drawMeshBatches(sceneEncoder, pipeline: pick("nativeMeshVertex", scenePipeline(.mesh)),
                            waterPipeline: pick("nativeMeshVertex", scenePipeline(.waterMesh)),
                            batches: batches, instanceCount: instanceCount)
            if includeGrass, let grass, let grassTemplate, grassCount > 0, grassTemplateCount > 0 {
                sceneEncoder.setRenderPipelineState(pick("nativeGrassVertex", scenePipeline(.grass)))
                sceneEncoder.setVertexBuffer(grass, offset: 0, index: 0)
                sceneEncoder.setVertexBuffer(grassTemplate, offset: 0, index: 2)
                sceneEncoder.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: grassTemplateCount, instanceCount: grassCount)
            }
        }
        if depthPrePassOn {
            // Depth already populated for terrain, world, river, meshes: shade with Early-Z (.equal),
            // then draw grass once with normal .less depth testing.
            sceneEncoder.setDepthStencilState(depthEqualState)
            drawGeometry({ _, shade in shade }, includeGrass: false)
            sceneEncoder.setDepthStencilState(depthState)
            if let grass, let grassTemplate, grassCount > 0, grassTemplateCount > 0 {
                sceneEncoder.setRenderPipelineState(scenePipeline(.grass))
                sceneEncoder.setVertexBuffer(grass, offset: 0, index: 0)
                sceneEncoder.setVertexBuffer(grassTemplate, offset: 0, index: 2)
                sceneEncoder.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: grassTemplateCount, instanceCount: grassCount)
            }
        } else if cutawayOn && !cutInShader {
            // Depth first, with the cut; then shade only what survived, once per pixel.
            drawGeometry { vertex, shade in cutDepthPipelines[vertex] ?? shade }
            sceneEncoder.setDepthStencilState(depthEqualState)
            drawGeometry { _, shade in shade }
            sceneEncoder.setDepthStencilState(depthState)
        } else {
            drawGeometry { _, shade in shade }
        }
        if let billboards, billboardCount > 0, !isolateShadow {
            // Depth-tested, no depth write, alpha blended; they mark themselves reactive for TAA.
            sceneEncoder.setDepthStencilState(billboardDepthState)
            sceneEncoder.setRenderPipelineState(billboardPipeline)
            sceneEncoder.setVertexBuffer(billboards, offset: 0, index: 0)
            sceneEncoder.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: 6, instanceCount: billboardCount)
        }
        if passView == Self.probeView, let probeDebugPipeline, probeTextures.count == 2, lastProbeGrid[1].z > 0.5 {
            sceneEncoder.setDepthStencilState(billboardDepthState)
            sceneEncoder.setRenderPipelineState(probeDebugPipeline)
            sceneEncoder.setVertexBuffer(uniformBuffer, offset: 0, index: 1)
            sceneEncoder.setVertexBytes(&lastProbeGrid, length: 32, index: 4)
            sceneEncoder.setFragmentBuffer(uniformBuffer, offset: 0, index: 1)
            sceneEncoder.setFragmentBytes(&lastProbeGrid, length: 32, index: 4)
            sceneEncoder.setFragmentTexture(probeTextures[probeFlip], index: 0)
            sceneEncoder.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: 6,
                                        instanceCount: Self.probeN * Self.probeN * Self.probeNZ)
        }
        sceneEncoder.endEncoding()
        if giOn { encodeGI(command, depth: depth, prevDepth: depthTargets[(taaFrame + 1) & 1], uniforms: uniformBuffer) }
        if ssgiOn { encodeSSGI(command, scene: color, depth: depth, prevDepth: depthTargets[(taaFrame + 1) & 1], uniforms: uniformBuffer) }
        if let acoustic = frame.doubles("acoustic"), acoustic.count == 7 {
            encodeAcoustics(command, uniforms: uniformBuffer, probe: acoustic)
        }
        if let hearing = frame.doubles("hearing"), hearing.count == 7 {
            encodeHearing(command, uniforms: uniformBuffer, request: hearing)
        }
        if drawAO { encodeAO(command, scene: color, depth: depth, uniforms: uniformBuffer) }
        if drawFog { encodeFog(command, scene: color, depth: depth, uniforms: uniformBuffer, temporal: fogTemporalOn) }
        if !is2DOnly && !isolateShadow && !aoDebug && !fogDebug && !raysView { encodeBloom(command, scene: color, strength: frameUniforms[296], wide: bloomWide) }

        func drawHUD(_ encoder: MTLRenderCommandEncoder) { encodeHUD(encoder) }
        let limit: Float = hdr ? 2 : 1
        var source = color
        // Close-up focus (GEAR, a trade, the cozy fire): view depth and amount, from fb.focus.
        let focusPair = frame.doubles("focus")
        var focus = SIMD2<Float>(Float(focusPair?.first ?? 0), Float(focusPair?.last ?? 0))
        if let forced = Self.forcedFocus { focus = SIMD2(Float(forced), 1) }
        let dofOn = taaActive && dofEnabled && passView == 0 && focus.x > 0 && focus.y > 0.01 && dofA != nil
        if taaActive {
            // Resolve before the HUD, so the HUD never enters the history.
            let resolved = history[taaFrame & 1]
            if !encodeScaler(command, color, depth, resolved, jitter: jitter) {
                let pass = MTLRenderPassDescriptor()
                pass.colorAttachments[0].texture = resolved
                pass.colorAttachments[0].loadAction = .dontCare
                pass.colorAttachments[0].storeAction = .store
                gpuTimers?.render(pass, "taa")
                guard let encoder = command.makeRenderCommandEncoder(descriptor: pass) else { return }
                encoder.setRenderPipelineState(taaPipeline)
                encoder.setFragmentTexture(color, index: 0)
                encoder.setFragmentTexture(depth, index: 1)
                encoder.setFragmentTexture(depthTargets[(taaFrame + 1) & 1], index: 2)
                encoder.setFragmentTexture(history[(taaFrame + 1) & 1], index: 3)
                encoder.setFragmentTexture(motion, index: 4)
                encoder.setFragmentBuffer(uniformBuffer, offset: 0, index: 1)
                var params = SIMD4<Float>(historyValid ? 1 : 0, 1.5, limit, taau ? 1 : 0)
                encoder.setFragmentBytes(&params, length: MemoryLayout<SIMD4<Float>>.size, index: 0)
                encoder.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: 3)
                encoder.endEncoding()
            }
            source = resolved
            if dofOn, let dofA, let dofB, let dofCoc {
                let cocPass = MTLRenderPassDescriptor()
                cocPass.colorAttachments[0].texture = dofCoc
                cocPass.colorAttachments[0].loadAction = .dontCare
                cocPass.colorAttachments[0].storeAction = .store
                gpuTimers?.render(cocPass, "dof")
                guard let coc = command.makeRenderCommandEncoder(descriptor: cocPass) else { return }
                coc.setRenderPipelineState(dofCocPipeline)
                coc.setFragmentTexture(depth, index: 1)
                coc.setFragmentBuffer(uniformBuffer, offset: 0, index: 1)
                coc.setFragmentBytes(&focus, length: 8, index: 2)
                coc.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: 3)
                coc.endEncoding()
                // Separable 9-tap Gaussian, each tap weighted by its own blur amount; reach in
                // half-res texels, about the same on screen at any size (dof.ts).
                let reach = 0.9 * Float(dofA.height) / 160
                for (src, dst, step, first) in [(resolved, dofA, SIMD2<Float>(reach, 0), Float(1)),
                                                 (dofA, dofB, SIMD2<Float>(0, reach), Float(0))] {
                    let pass = MTLRenderPassDescriptor()
                    pass.colorAttachments[0].texture = dst
                    pass.colorAttachments[0].loadAction = .dontCare
                    pass.colorAttachments[0].storeAction = .store
                    gpuTimers?.render(pass, "dof")
                    guard let blur = command.makeRenderCommandEncoder(descriptor: pass) else { return }
                    blur.setRenderPipelineState(dofPipeline)
                    blur.setFragmentTexture(src, index: 0)
                    blur.setFragmentTexture(depth, index: 1)
                    blur.setFragmentBuffer(uniformBuffer, offset: 0, index: 1)
                    var params = SIMD4<Float>(step.x / Float(dst.width), step.y / Float(dst.height), first, 0)
                    blur.setFragmentBytes(&params, length: 16, index: 0)
                    blur.setFragmentBytes(&focus, length: 8, index: 2)
                    blur.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: 3)
                    blur.endEncoding()
                }
            }
        }

        let drawableState = Self.signposter.beginInterval("drawableWait")
        let drawableStart = CACurrentMediaTime()
        guard let drawable = metalLayer.nextDrawable() else {
            Self.signposter.endInterval("drawableWait", drawableState)
            return
        }
        let drawableWait = (CACurrentMediaTime() - drawableStart) * 1000
        Self.signposter.endInterval("drawableWait", drawableState)
        pace.drawableWaits.append(drawableWait)
        // Waiting on a drawable at 120 Hz means the GPU queue is ahead of the display, so the next
        // tick is skipped to drain it. At 60 Hz that wait is ordinary vsync pacing; skipping a whole
        // 16.7 ms tick there halved the rate (60 FPS mode sat at 20-40 while uncapped ran 80-120).
        if !frameGenActive { fgHistory = false; fgShowReal = false }
        let fgOn = frameGenActive && taaActive && prepareFrameGen(input: depth, output: Self.frameGenFull ? history[0] : depth)
        drainNext = drawableWait > 1 && maxRate > 60 && !fgOn
        let present = MTLRenderPassDescriptor()
        present.colorAttachments[0].texture = fgOn ? fg!.color[fgCurrent] : drawable.texture
        present.colorAttachments[0].loadAction = .dontCare
        present.colorAttachments[0].storeAction = .store
        gpuTimers?.render(present, "finish")
        guard let encoder = command.makeRenderCommandEncoder(descriptor: present) else { return }
        // Always run finishPipeline (heat shimmer, vignette, grain, tone limit) even when TAA is off,
        // so toggling Temporal AA doesn't disable post-processing or drop the crisp HUD pass.
        encoder.setRenderPipelineState(finishPipeline)
        let clean = passView != 0 || is2DOnly
        var finish = SIMD4<Float>(limit, taau ? Self.sharpen : 0, clean ? 0 : frameUniforms[297], clean ? 0 : frameUniforms[298])
        // Grain sized on the display (a 720p-sized cell), not one per game pixel, which grows to blotches
        // on a large fullscreen window. Passed as a negative cell size; `--grain-game` restores the old grain.
        // Little Fire uses one noise sample per output pixel, including tall phone screens.
        let cell = frameUniforms[31] > 0 ? Float(1) : max(1, (Float(drawable.texture.height) / 720).rounded())
        let grainCell = Self.grainScreen ? -cell : Float(crisp)
        var finishSeed = SIMD4<Float>(frameUniforms[299], grainCell, dofOn ? focus.x : 0, dofOn ? focus.y : 0)
        encoder.setFragmentBytes(&finish, length: MemoryLayout<SIMD4<Float>>.size, index: 0)
        encoder.setFragmentBytes(&finishSeed, length: MemoryLayout<SIMD4<Float>>.size, index: 1)
        encoder.setFragmentBuffer(uniformBuffer, offset: 0, index: 2)
        encoder.setFragmentTexture(dofB ?? source, index: 1)
        encoder.setFragmentTexture(dofCoc ?? source, index: 2)
        encoder.setFragmentTexture(gradeTexture ?? source, index: 3)
        encoder.setFragmentTexture(source, index: 0)
        encoder.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: 3)
        if !fgOn { drawInset(encoder, width: present.colorAttachments[0].texture!.width, height: present.colorAttachments[0].texture!.height) }
        if !fgOn { drawHUD(encoder) }
        encoder.endEncoding()
        // The interpolation and its present go in their own command buffer, so the overlay can
        // show its GPU time apart from the real frame's.
        let genCommand = fgOn ? encodeFrameGen(command, to: drawable, depth: depth, jitter: jitter, u: frameUniforms) : nil
        let presenter = genCommand ?? command
        presentedCount += 1
        if presentedCount == Self.captureFrame {
            #if os(macOS)
            if let state = frame.str("captureState") { print("Capture state " + state); fflush(stdout) }
            #endif
            encodeCapture(command, drawable.texture)
        }
        takeShot(command, drawable.texture)
        if captureView { encodeCapture(command, drawable.texture, name: "view-" + Self.passViews[passView]) }
        // At 60 each frame holds the screen for at least ~85% of a 60 Hz period (~14.2 ms), which
        // keeps a 120 Hz panel from showing 8 ms / 25 ms judder while leaving ~2.5 ms of margin so
        // sub-millisecond vsync jitter doesn't push presentation past 16.67 ms to 33.34 ms.
        #if targetEnvironment(simulator)
        presenter.present(drawable)
        #else
        if fgOn { presenter.present(drawable) } else if maxRate <= 30 {
            // A frame's GPU work takes one refresh or two here. Shown as soon as they are done, frames
            // land unevenly, so each waits for the refresh after the one its own tick was aiming at.
            // (Aiming at that one itself still left a late frame every second or so.)
            command.present(drawable, atTime: link.targetTimestamp + 1.0 / 60 - 0.004)
        } else if maxRate <= 60 { command.present(drawable, afterMinimumDuration: 0.85 / Double(maxRate)) } else { command.present(drawable) }
        #endif
        #if !targetEnvironment(simulator)
        // The simulator has no presented-time callbacks; its pacing lines read zero.
        drawable.addPresentedHandler { [weak self] shown in
            let time = shown.presentedTime
            guard time > 0 else { return }
            Task { @MainActor [weak self] in self?.notePresent(time) }
        }
        #endif
        inFlight += 1
        let gpuState = Self.signposter.beginInterval("gpuFrame", id: Self.signposter.makeSignpostID())
        let drawn = takeDrawn()
        command.addCompletedHandler { [weak self] buffer in
            Self.signposter.endInterval("gpuFrame", gpuState)
            let success = buffer.status == .completed
            let gpuMS = max(0, buffer.gpuEndTime - buffer.gpuStartTime) * 1000
            Task { @MainActor [weak self] in
                guard let self else { return }
                self.inFlight -= 1
                if success {
                    self.dismissSplashIfNeeded()
                    self.countFrame(gpuMS: gpuMS)
                }
                drawn?()
            }
        }
        gpuTimers?.finish(command, note: String(format: "cutaway %@ · %d lights · %d instances · %d dynamic tris · %d overlay quads · %@",
                                                cutInShader ? "on" : "off", Int(frameUniforms[43]), instanceCount, dynamicCount / 3, overlayCount,
                                                frame.str("gpuNote") ?? ""))
        command.commit()
        if let genCommand {
            genCommand.addCompletedHandler { [weak self] buffer in
                // The real frame is submitted first and overlaps it: count only the time past its end.
                let ms = max(0, buffer.gpuEndTime - max(buffer.gpuStartTime, command.gpuEndTime)) * 1000
                Task { @MainActor [weak self] in self?.genTimes.append(ms) }
            }
            genCommand.commit()
        }
        if taa {
            for i in 0..<16 { prevCamera[i] = frameUniforms[i] }
            prevJitter = jitter
            historyValid = true
            taaFrame += 1
        }
        let cpuMS = (CACurrentMediaTime() - start) * 1000
        pace.cpuTimes.append(cpuMS)
        if cpuMS > refresh * 1000 { pace.overBudget += 1 }
    }

    /// The inset picture: a third of the screen wide, bottom right, above the HUD's bottom row.
    private func drawInset(_ encoder: MTLRenderCommandEncoder, width: Int, height: Int) {
        guard inset != "off", let insetPipeline else { return }
        // mode: 0 rgb, 1 rgb × 2 (GI, as the GI view), 2 alpha (AO)
        let source: (MTLTexture?, Float) = {
            switch inset {
            case "gi": return (giFinal, 1)
            case "ao": return (giFinal, 2)
            case "bloom": return (bloomA, 0)
            case "fog": return (fogHistory.first ?? fogVolume, 0)
            case "scene": return (ssgiScene, 0)
            default: return (nil, 0)
            }
        }()
        guard let texture = source.0 else { return }
        let w = Double(width) / 3, h = w * Double(height) / Double(width)
        let pad = Double(height) * 0.12
        encoder.setViewport(MTLViewport(originX: Double(width) - w - Double(height) * 0.02, originY: Double(height) - h - pad,
                                        width: w, height: h, znear: 0, zfar: 1))
        encoder.setRenderPipelineState(insetPipeline)
        var mode = source.1
        encoder.setFragmentBytes(&mode, length: 4, index: 0)
        encoder.setFragmentTexture(texture, index: 0)
        encoder.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: 3)
        encoder.setViewport(MTLViewport(originX: 0, originY: 0, width: Double(width), height: Double(height), znear: 0, zfar: 1))
    }

    private func encodeCapture(_ command: MTLCommandBuffer, _ texture: MTLTexture, name: String = "capture") {
        let w = texture.width, h = texture.height, row = w * 8
        guard texture.pixelFormat == .rgba16Float,
              let buffer = device.makeBuffer(length: row * h, options: .storageModeShared),
              let blit = command.makeBlitCommandEncoder() else { return }
        blit.copy(from: texture, sourceSlice: 0, sourceLevel: 0, sourceOrigin: MTLOrigin(x: 0, y: 0, z: 0),
                  sourceSize: MTLSize(width: w, height: h, depth: 1), to: buffer,
                  destinationOffset: 0, destinationBytesPerRow: row, destinationBytesPerImage: row * h)
        blit.endEncoding()
        #if os(macOS)
        let handler = captureHandler
        #endif
        let autoExit = Self.captureViews && name == "view-" + (Self.passViews.last ?? "")
        command.addCompletedHandler { _ in
            func halfToFloat(_ h: UInt16) -> Float {
                let sign = UInt32(h & 0x8000) << 16
                let exp = UInt32((h >> 10) & 0x1F)
                let mant = UInt32(h & 0x03FF)
                if exp == 0 {
                    if mant == 0 { return Float(bitPattern: sign) }
                    return Float(bitPattern: sign) + Float(mant) * 5.9604645e-8
                }
                if exp == 31 {
                    return Float(bitPattern: sign | 0x7F80_0000 | (mant << 13))
                }
                return Float(bitPattern: sign | ((exp + 112) << 23) | (mant << 13))
            }
            let half = buffer.contents().assumingMemoryBound(to: UInt16.self)
            var bytes = [UInt8](repeating: 255, count: w * h * 4)
            var bad = 0
            for i in 0..<(w * h) {
                // NaN or infinite shows magenta, so a pass view points at where it starts.
                if !(0..<3).allSatisfy({ halfToFloat(half[i * 4 + $0]).isFinite }) {
                    bad += 1
                    bytes[i * 4] = 255; bytes[i * 4 + 1] = 0; bytes[i * 4 + 2] = 255
                    continue
                }
                for c in 0..<3 {
                    let x = min(max(halfToFloat(half[i * 4 + c]), 0), 1)
                    let srgb = x <= 0.0031308 ? x * 12.92 : 1.055 * pow(x, 1 / 2.4) - 0.055
                    bytes[i * 4 + c] = UInt8(srgb * 255 + 0.5)
                }
            }
            guard let provider = CGDataProvider(data: Data(bytes) as CFData),
                  let image = CGImage(width: w, height: h, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: w * 4,
                                      space: CGColorSpace(name: CGColorSpace.sRGB)!,
                                      bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.noneSkipLast.rawValue),
                                      provider: provider, decode: nil, shouldInterpolate: false, intent: .defaultIntent),
                  let png: Data = {
                      #if os(iOS) || os(tvOS)
                      return UIImage(cgImage: image).pngData() ?? Data()
                      #else
                      return NSBitmapImageRep(cgImage: image).representation(using: .png, properties: [:]) ?? Data()
                      #endif
                  }(),
                  !png.isEmpty else { return }
            #if os(macOS)
            if let handler { handler(png); return }
            #endif
            guard let docs = Self.dumpFolder else { return }
            try? png.write(to: docs.appendingPathComponent(name + ".png"))
            print("Captured \(name) (\(w)×\(h)), \(bad) non-finite pixels")
            fflush(stdout)
            #if os(macOS)
            if autoExit {
                DispatchQueue.main.async { NSApp.terminate(nil) }
            }
            #endif
        }
    }

    private func updateGrade(_ values: [Double]?) {
        guard let values, values.count == 768 || values.count == 1536 else { return }
        let bytes = values.map { UInt8(clamping: Int($0)) }
        let n = bytes.count / 3
        var rgba = [UInt8](repeating: 255, count: n * 4)
        for i in 0..<n { rgba[i * 4] = bytes[i]; rgba[i * 4 + 1] = bytes[n + i]; rgba[i * 4 + 2] = bytes[2 * n + i] }
        let descriptor = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: .rgba8Unorm, width: n, height: 1, mipmapped: false)
        descriptor.usage = .shaderRead
        guard let texture = device.makeTexture(descriptor: descriptor) else { return }
        texture.replace(region: MTLRegionMake2D(0, 0, n, 1), mipmapLevel: 0, withBytes: rgba, bytesPerRow: n * 4)
        // A new texture each time: an in-flight frame may still read the old one.
        gradeTexture = texture
        gradeEntries = Float(n - 1)
    }

    /// Halton (2, 3) over 8 frames, in pixels within ±0.5.
    /// Frames in the jitter sequence: 8 for each output pixel a render pixel covers (18 at 67%, 32 at 50%),
    /// so upscaling samples near every output pixel's centre.
    private static func jitterPhases(_ ratio: Double) -> Int { max(8, Int((8 / (ratio * ratio)).rounded())) }
    private static func halton(_ frame: Int, phases: Int) -> SIMD2<Float> {
        func h(_ n: Int, _ b: Int) -> Float {
            var f: Float = 1, r: Float = 0, k = n
            while k > 0 { f /= Float(b); r += f * Float(k % b); k /= b }
            return r
        }
        let n = frame % phases + 1
        return SIMD2<Float>(h(n, 2) - 0.5, h(n, 3) - 0.5)
    }

    private func notePresent(_ time: CFTimeInterval) {
        if lastPresent > 0 {
            let gap = time - lastPresent
            pace.presentGaps.append(gap * 1000)
            pace.missedPresents += max(0, Int((gap / refresh).rounded()) - 1)
            if let phase = benchPhase, phase != "done" {
                benchStats[phase]?.gaps.append(gap * 1000)
                benchStats[phase]?.missed += max(0, Int((gap / refresh).rounded()) - 1)
            }
        }
        lastPresent = time
    }

    private func paceReport() -> String {
        func pct(_ values: [Double], _ q: Double) -> Double {
            let ordered = values.sorted()
            return ordered.isEmpty ? 0 : ordered[Int(Double(ordered.count - 1) * q)]
        }
        let p = pace
        let hz = Int((1 / refresh).rounded())
        let info = ProcessInfo.processInfo
        #if os(iOS) || os(tvOS)
        let screenMax = window?.windowScene?.screen.maximumFramesPerSecond ?? 0
        #else
        let screenMax = window?.screen?.maximumFramesPerSecond ?? 60
        #endif
        let limits = "screen max \(screenMax) · low power \(info.isLowPowerModeEnabled ? "on" : "off") · thermal \(info.thermalState.rawValue) · quality \(quality.name)"
        let mode = (Self.objectMotion > 0 ? "" : "camera motion only · ") + (!taaOn ? "TAA off" : taau ? "TAAU \(renderScale.formatted())× → \(crisp)× · sharpen \(Self.sharpen)" : "TAA \(crisp)×")
        return mode + " · " + String(format: "Pacing · %d Hz panel (cap %d) · %d presented · %d refreshes missed · ",
                      hz, Int(maxRate), p.presentGaps.count, p.missedPresents) + limits
            + String(format: "\nPresent gap p50 %.2f · p95 %.2f · p99 %.2f · max %.2f ms",
                     pct(p.presentGaps, 0.5), pct(p.presentGaps, 0.95), pct(p.presentGaps, 0.99), p.presentGaps.max() ?? 0)
            + String(format: "\nMiss causes: CPU frame over %.1f ms %d · main thread late %d ticks (max gap %.1f ms) · script not ready %d · previous frame on GPU %d · drained %d · drawable wait p95 %.2f ms · main deliver p95 %.2f max %.2f ms",
                     refresh * 1000, p.overBudget, p.missedTicks, p.maxTickGapMS, p.scriptNotReady, p.busySkips, p.aheadSkips, pct(p.drawableWaits, 0.95), pct(p.mainWaits, 0.95), p.mainWaits.max() ?? 0)
            + String(format: "\nCPU frame (JS + upload + encode) p50 %.2f · p95 %.2f · p99 %.2f ms",
                     pct(p.cpuTimes, 0.5), pct(p.cpuTimes, 0.95), pct(p.cpuTimes, 0.99))
    }

    /// Without `pipeline`, only the water batches.
    private func drawMeshBatches(_ encoder: MTLRenderCommandEncoder, pipeline: MTLRenderPipelineState?,
                                 waterPipeline: MTLRenderPipelineState? = nil,
                                 batches: [Int], instanceCount: Int) {
        guard let instances, instanceCount > 0, batches.count.isMultiple(of: 3) else { return }
        let useWaterSplit = waterPipeline != nil && waterPipeline !== pipeline
        let floats = useWaterSplit ? instances.contents().assumingMemoryBound(to: Float.self) : nil
        var activeWater: Bool?
        if !useWaterSplit, let pipeline { encoder.setRenderPipelineState(pipeline) }
        for i in stride(from: 0, to: batches.count, by: 3) {
            let index = batches[i + 1], count = batches[i + 2]
            guard let mesh = meshes[batches[i]], index >= 0, count > 0,
                  index + count <= instanceCount else { continue }
            if let floats, let waterPipeline {
                var isWater = false
                for k in 0..<count where floats[(index + k) * 24 + 21] > 0.5 { isWater = true; break }
                guard let state = isWater ? waterPipeline : pipeline else { continue }
                if activeWater != isWater {
                    encoder.setRenderPipelineState(state)
                    activeWater = isWater
                }
            }
            encoder.setVertexBuffer(mesh.buffer, offset: 0, index: 0)
            encoder.setVertexBuffer(instances, offset: index * 96, index: 2)
            encoder.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: mesh.vertices, instanceCount: count)
        }
    }

    /// What water and puddles mirror, before the scene that samples it. Nothing is drawn, only cleared, when all is dry.
    private func encodeReflections(_ command: MTLCommandBuffer, depthReady: Bool, uniforms: MTLBuffer,
                                   puddles: Bool, riverCount: Int, batches: [Int], instanceCount: Int) {
        guard reflectPipelines.count == 3, let reflectMap, let depth,
              let rayScene, let top = rayScene.top, let materials = rayScene.materials else { return }
        let pass = MTLRenderPassDescriptor()
        pass.colorAttachments[0].texture = reflectMap
        pass.colorAttachments[0].loadAction = .clear
        pass.colorAttachments[0].clearColor = MTLClearColorMake(0, 0, 0, 0)
        pass.colorAttachments[0].storeAction = .store
        gpuTimers?.render(pass, "reflect")
        guard let encoder = command.makeRenderCommandEncoder(descriptor: pass) else { return }
        encoder.label = "reflect"
        var params = SIMD2<Float>(Float(depth.width) / Float(reflectMap.width), depthReady ? 1 : 0)
        encoder.setVertexBuffer(uniforms, offset: 0, index: 1)
        encoder.setFragmentBuffer(uniforms, offset: 0, index: 1)
        encoder.setFragmentBytes(&params, length: MemoryLayout<SIMD2<Float>>.size, index: 4)
        encoder.setFragmentTexture(puddleTexture, index: 5)
        encoder.setFragmentTexture(depth, index: 9)
        encoder.setFragmentAccelerationStructure(top, bufferIndex: 2)
        encoder.setFragmentBuffer(materials, offset: 0, index: 3)
        encoder.useResources(rayScene.resident, usage: .read, stages: .fragment)
        if puddles {
            encoder.setRenderPipelineState(reflectPipelines[0])
            drawTerrain(encoder)
        }
        if let river, riverCount > 0 {
            encoder.setRenderPipelineState(reflectPipelines[1])
            encoder.setVertexBuffer(river, offset: 0, index: 0)
            encoder.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: 6, instanceCount: riverCount)
        }
        drawMeshBatches(encoder, pipeline: nil, waterPipeline: reflectPipelines[2], batches: batches, instanceCount: instanceCount)
        encoder.endEncoding()
    }

    private func encodeShadowMap(_ command: MTLCommandBuffer, point: Bool, uniforms: MTLBuffer,
                                 dynamicCount: Int, casterCount: Int, batches: [Int], instanceCount: Int) {
        let pass = MTLRenderPassDescriptor()
        pass.depthAttachment.texture = point ? pointDepth : shadowDepth
        pass.depthAttachment.loadAction = .clear
        pass.depthAttachment.storeAction = .store
        pass.depthAttachment.clearDepth = 1
        gpuTimers?.render(pass, point ? "point map" : "sun map")
        guard let encoder = command.makeRenderCommandEncoder(descriptor: pass) else { return }
        encoder.setDepthStencilState(depthState)
        encoder.setVertexBuffer(uniforms, offset: 0, index: 1)
        var light: SIMD4<Float>?
        if point {
            let data = uniforms.contents().assumingMemoryBound(to: Float.self)
            let offset = 44 + (Int(data[110]) - 1) * 8
            light = SIMD4<Float>(data[offset], data[offset + 1], data[offset + 2], data[offset + 3])
        }
        if point { encoder.setFragmentBuffer(uniforms, offset: 0, index: 1) }
        for face in 0..<(point ? 6 : 1) {
            if point {
                let tile = Self.pointTileSize
                encoder.setViewport(MTLViewport(originX: Double(face * tile), originY: 0,
                                                width: Double(tile), height: Double(tile), znear: 0, zfar: 1))
                encoder.setScissorRect(MTLScissorRect(x: face * tile, y: 0, width: tile, height: tile))
                var faceIndex = UInt32(face)
                encoder.setVertexBytes(&faceIndex, length: MemoryLayout<UInt32>.size, index: 3)
            }
            encoder.setRenderPipelineState(point ? pointWorldPipeline : shadowWorldPipeline)
            drawTerrain(encoder, light: light)
            if let world, dynamicCount > 0 {
                encoder.setVertexBuffer(world, offset: 0, index: 0)
                encoder.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: dynamicCount)
            }
            if let shadowCasters, casterCount > 0 {
                encoder.setRenderPipelineState(point ? pointCasterPipeline : shadowCasterPipeline)
                encoder.setVertexBuffer(shadowCasters, offset: 0, index: 0)
                encoder.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: casterCount)
            }
            drawMeshBatches(encoder, pipeline: point ? pointMeshPipeline : shadowMeshPipeline,
                            batches: batches, instanceCount: instanceCount)
        }
        encoder.endEncoding()
    }

    private func drawTerrain(_ encoder: MTLRenderCommandEncoder, light: SIMD4<Float>? = nil) {
        for chunk in terrainChunks.values {
            if let light, let box = chunk.bounds {
                let dx = max(box.x - light.x, 0, light.x - box.z)
                let dy = max(box.y - light.y, 0, light.y - box.w)
                if dx * dx + dy * dy > light.w * light.w { continue }
            }
            encoder.setVertexBuffer(chunk.buffer, offset: 0, index: 0)
            encoder.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: chunk.vertices)
        }
    }

    private func updatePuddles(_ map: Data, side: Int) {
        guard side > 0, copy(map, into: &puddleBytes) == side * side, let puddleBytes else { return }
        let descriptor = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: .rg8Unorm, width: side, height: side, mipmapped: false)
        descriptor.usage = .shaderRead
        guard let texture = device.makeTexture(descriptor: descriptor) else { return }
        // Red is the game's mark. Green says a cell that can hold water (128 up) is this one or beside it,
        // so the shader leaves dry ground after one read.
        let marks = puddleBytes.contents().assumingMemoryBound(to: UInt8.self)
        var texels = [UInt8](repeating: 0, count: side * side * 2)
        for y in 0..<side {
            for x in 0..<side {
                let mark = marks[y * side + x]
                texels[(y * side + x) * 2] = mark
                guard mark >= 128 else { continue }
                for ny in max(0, y - 1)...min(side - 1, y + 1) {
                    for nx in max(0, x - 1)...min(side - 1, x + 1) { texels[(ny * side + nx) * 2 + 1] = 255 }
                }
            }
        }
        texture.replace(region: MTLRegionMake2D(0, 0, side, side), mipmapLevel: 0, withBytes: texels, bytesPerRow: side * 2)
        puddleTexture = texture
    }

    private func updateBackdrop(_ pixels: Data, width bw: Int, height bh: Int) -> Bool {
        let expected = bw * bh * 4
        guard bw > 0, bh > 0, copy(pixels, into: &backdropBytes) == expected, let backdropBytes else { return false }
        if backdropTexture?.width != bw || backdropTexture?.height != bh {
            let descriptor = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: .rgba8Unorm, width: bw, height: bh, mipmapped: false)
            descriptor.usage = .shaderRead
            backdropTexture = device.makeTexture(descriptor: descriptor)
        }
        guard let texture = backdropTexture else { return false }
        texture.replace(region: MTLRegionMake2D(0, 0, bw, bh), mipmapLevel: 0, withBytes: backdropBytes.contents(), bytesPerRow: bw * 4)
        return true
    }

    private func encodeBloom(_ command: MTLCommandBuffer, scene: MTLTexture, strength: Float, wide: Float) {
        guard let bloomA, let bloomB, strength > 0 else { return }
        // The game's bloom setting (Little Fire: 0.38 by day to 0.72 at night).
        var bloomGain = 0.45 * strength / 0.72
        // x = main gain, y = wide gain (comp.ts: bloom × 1.15 + wide × fb.bloomWide).
        var gains = SIMD2<Float>(bloomGain, 0)
        func pass(_ pipeline: MTLRenderPipelineState, source: MTLTexture, target: MTLTexture,
                  load: MTLLoadAction = .dontCare, step: SIMD2<Float> = .zero) {
            let descriptor = MTLRenderPassDescriptor()
            descriptor.colorAttachments[0].texture = target
            descriptor.colorAttachments[0].loadAction = load
            descriptor.colorAttachments[0].storeAction = .store
            gpuTimers?.render(descriptor, pipeline === bloomAddPipeline ? "bloom add" : "bloom")
            guard let encoder = command.makeRenderCommandEncoder(descriptor: descriptor) else { return }
            encoder.setRenderPipelineState(pipeline)
            encoder.setFragmentTexture(source, index: 0)
            var direction = step
            encoder.setFragmentBytes(&direction, length: MemoryLayout<SIMD2<Float>>.size, index: 0)
            encoder.setFragmentBytes(&bloomGain, length: MemoryLayout<Float>.size, index: 1)
            encoder.setFragmentBytes(&gains, length: 8, index: 2)
            encoder.setFragmentTexture(wideB ?? source, index: 1)
            encoder.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: 3)
            encoder.endEncoding()
        }
        pass(bloomExtractPipeline, source: scene, target: bloomA)
        pass(bloomBlurPipeline, source: bloomA, target: bloomB, step: SIMD2<Float>(1 / Float(bloomA.width), 0))
        pass(bloomBlurPipeline, source: bloomB, target: bloomA, step: SIMD2<Float>(0, 1 / Float(bloomA.height)))
        if wide > 0.005, let wideA, let wideB {
            pass(bloomBlurPipeline, source: bloomA, target: wideA, step: SIMD2<Float>(1.375 / Float(wideA.width), 0))
            pass(bloomBlurPipeline, source: wideA, target: wideB, step: SIMD2<Float>(0, 1.375 / Float(wideA.height)))
            gains.y = bloomGain * wide / 1.15
        }
        // Blend into the scene before drawing the HUD at SDR white.
        pass(bloomAddPipeline, source: bloomA, target: scene, load: .load)
    }

    private func encodeGI(_ command: MTLCommandBuffer, depth: MTLTexture, prevDepth: MTLTexture, uniforms: MTLBuffer) {
        guard let rayScene, let top = rayScene.top, let materials = rayScene.materials,
              let giTemp, let giFinal, giHistory.count == 2, giCount.count == 2,
              let giTracePipeline, let giFilterPipeline, let motion else { return }
        func pass(_ targets: [MTLTexture], _ pipeline: MTLRenderPipelineState,
                  _ body: (MTLRenderCommandEncoder) -> Void) {
            let descriptor = MTLRenderPassDescriptor()
            for (i, texture) in targets.enumerated() {
                descriptor.colorAttachments[i].texture = texture
                descriptor.colorAttachments[i].loadAction = .dontCare
                descriptor.colorAttachments[i].storeAction = .store
            }
            gpuTimers?.render(descriptor, "gi")
            guard let encoder = command.makeRenderCommandEncoder(descriptor: descriptor) else { return }
            encoder.setRenderPipelineState(pipeline)
            encoder.setFragmentBuffer(uniforms, offset: 0, index: 1)
            body(encoder)
            encoder.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: 3)
            encoder.endEncoding()
        }
        let cur = giFrame & 1, prev = (giFrame + 1) & 1
        // The probe grid first: every probe traces its rays and blends into the other texture.
        var grid = [SIMD4<Float>](repeating: .zero, count: 2)
        var probes: MTLTexture = puddleTexture!
        if Self.probesOn && passOn("probes"), let probePipeline, let center = probeCenter, center.count == 3 {
            if probeTextures.isEmpty {
                let w = Self.probeN * 6, h = Self.probeN * Self.probeNZ
                let d = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: .rgba16Float, width: w, height: h, mipmapped: false)
                d.usage = [.shaderRead, .shaderWrite]
                d.storageMode = .shared
                let zeros = [UInt16](repeating: 0, count: w * h * 4)
                probeTextures = (0..<2).compactMap { _ in
                    let t = device.makeTexture(descriptor: d)
                    t?.replace(region: MTLRegionMake2D(0, 0, w, h), mipmapLevel: 0, withBytes: zeros, bytesPerRow: w * 8)
                    return t
                }
            }
            if probeTextures.count == 2, let encoder = command.makeComputeCommandEncoder() {
                let half = SIMD3<Float>(Float(Self.probeN / 2), Float(Self.probeN / 2), Float(Self.probeNZ / 2))
                let origin = SIMD3<Float>((Float(center[0]) / Self.probeSpacing).rounded(.down),
                                          (Float(center[1]) / Self.probeSpacing).rounded(.down),
                                          (Float(center[2]) / Self.probeSpacingZ).rounded(.down)) - half
                grid[0] = SIMD4<Float>(origin, Self.probeSpacing)
                grid[1] = SIMD4<Float>(Self.probeSpacingZ, probeFrame, 1, probeReset ? 1 : 0)
                encoder.setComputePipelineState(probePipeline)
                encoder.setTexture(probeTextures[probeFlip], index: 0)
                encoder.setTexture(probeTextures[1 - probeFlip], index: 1)
                encoder.setBuffer(uniforms, offset: 0, index: 1)
                encoder.setBytes(&grid, length: 32, index: 4)
                encoder.setAccelerationStructure(top, bufferIndex: 2)
                encoder.setBuffer(materials, offset: 0, index: 3)
                encoder.useResources(rayScene.resident, usage: .read)
                let count = Self.probeN * Self.probeN * Self.probeNZ
                encoder.dispatchThreads(MTLSize(width: count, height: 1, depth: 1),
                                        threadsPerThreadgroup: MTLSize(width: 64, height: 1, depth: 1))
                encoder.endEncoding()
                probeFlip = 1 - probeFlip
                probes = probeTextures[probeFlip]
                probeFrame += 1
                probeReset = false
                grid[1].w = 0
                lastProbeGrid = grid
            }
        }
        // Fused trace + temporal accumulation: avoids writing/reading an intermediate giRaw buffer.
        let baseRays: Float = quality >= .high ? 2 : 1
        pass([giHistory[cur], giCount[cur]], giTracePipeline) { e in
            var params = SIMD4<Float>(Float(giHistory[cur].width), Float(giHistory[cur].height), giValid ? 1 : 0, baseRays)
            e.setFragmentBytes(&params, length: MemoryLayout<SIMD4<Float>>.size, index: 0)
            e.setFragmentTexture(depth, index: 0)
            e.setFragmentTexture(prevDepth, index: 1)
            e.setFragmentTexture(giHistory[prev], index: 2)
            e.setFragmentTexture(giCount[prev], index: 3)
            e.setFragmentTexture(motion, index: 4)
            e.setFragmentTexture(blueNoise ?? puddleTexture, index: 7)
            e.setFragmentTexture(probes, index: 5)
            e.setFragmentBytes(&grid, length: 32, index: 4)
            e.setFragmentAccelerationStructure(top, bufferIndex: 2)
            e.setFragmentBuffer(materials, offset: 0, index: 3)
            e.useResources(rayScene.resident, usage: .read, stages: .fragment)
        }
        for (source, target, step) in [(giHistory[cur], giTemp, Float(1)), (giTemp, giFinal, Float(2))] {
            pass([target], giFilterPipeline) { e in
                e.setFragmentTexture(source, index: 0)
                e.setFragmentTexture(depth, index: 1)
                e.setFragmentTexture(giCount[cur], index: 2)
                var reach = step
                e.setFragmentBytes(&reach, length: 4, index: 0)
            }
        }
        giFrame += 1
        giValid = true
    }

    private func encodeRTShadows(_ command: MTLCommandBuffer, depth: MTLTexture, prevDepth: MTLTexture, uniforms: MTLBuffer) {
        guard let rayScene, let top = rayScene.top, let materials = rayScene.materials,
              let rtShadowFinal, rtShadowHistory.count == 2,
              let rtShadowTracePipeline, let rtShadowFilterPipeline else { return }
        let cur = rtShadowFrame & 1, prev = (rtShadowFrame + 1) & 1
        func pass(_ target: MTLTexture, _ pipeline: MTLRenderPipelineState, _ body: (MTLRenderCommandEncoder) -> Void) {
            let desc = MTLRenderPassDescriptor()
            desc.colorAttachments[0].texture = target
            desc.colorAttachments[0].loadAction = .dontCare
            desc.colorAttachments[0].storeAction = .store
            gpuTimers?.render(desc, "rt shadows")
            guard let e = command.makeRenderCommandEncoder(descriptor: desc) else { return }
            e.setRenderPipelineState(pipeline)
            e.setFragmentBuffer(uniforms, offset: 0, index: 1)
            body(e)
            e.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: 3)
            e.endEncoding()
        }
        let pointLights: Float = quality >= .high ? 2 : 1
        pass(rtShadowHistory[cur], rtShadowTracePipeline) { e in
            var params = SIMD4<Float>(Float(rtShadowHistory[cur].width), Float(rtShadowHistory[cur].height), rtShadowValid ? 1 : 0, pointLights)
            e.setFragmentBytes(&params, length: MemoryLayout<SIMD4<Float>>.size, index: 0)
            e.setFragmentTexture(depth, index: 0)
            e.setFragmentTexture(prevDepth, index: 1)
            e.setFragmentTexture(rtShadowHistory[prev], index: 2)
            e.setFragmentTexture(blueNoise ?? puddleTexture, index: 7)
            e.setFragmentAccelerationStructure(top, bufferIndex: 2)
            e.setFragmentBuffer(materials, offset: 0, index: 3)
            e.useResources(rayScene.resident, usage: .read, stages: .fragment)
        }
        pass(rtShadowFinal, rtShadowFilterPipeline) { e in
            e.setFragmentTexture(rtShadowHistory[cur], index: 0)
            e.setFragmentTexture(depth, index: 1)
        }
        rtShadowFrame += 1
        rtShadowValid = true
    }

    /// Answers the game's acoustic probe (NativeGame.js requestAcoustics) with the 16×16 echo grid,
    /// traced against the ray-tracing scene; the bytes go back once the GPU has finished. Without
    /// ray tracing (Low) it answers empty so the game doesn't wait.
    private func encodeAcoustics(_ command: MTLCommandBuffer, uniforms: MTLBuffer, probe: [Double]) {
        let script = script
        guard let acousticsPipeline, let rayScene, let top = rayScene.top, let materials = rayScene.materials,
              let out = device.makeBuffer(length: 16 * 16 * 4, options: .storageModeShared),
              let encoder = command.makeComputeCommandEncoder() else {
            script.call("acousticResult", [[Int]()])
            return
        }
        var params = [SIMD4<Float>(Float(probe[0]), Float(probe[1]), Float(probe[2]), Float(probe[6])),
                      SIMD4<Float>(Float(probe[3]), Float(probe[4]), Float(probe[5]), 0)]
        encoder.setComputePipelineState(acousticsPipeline)
        encoder.setBuffer(uniforms, offset: 0, index: 1)
        encoder.setBytes(&params, length: 32, index: 4)
        encoder.setBuffer(out, offset: 0, index: 5)
        encoder.setAccelerationStructure(top, bufferIndex: 2)
        encoder.setBuffer(materials, offset: 0, index: 3)
        encoder.useResources(rayScene.resident, usage: .read)
        encoder.dispatchThreads(MTLSize(width: 16, height: 16, depth: 1), threadsPerThreadgroup: MTLSize(width: 16, height: 16, depth: 1))
        encoder.endEncoding()
        nonisolated(unsafe) let result = out
        command.addCompletedHandler { _ in
            let bytes = UnsafeBufferPointer(start: result.contents().assumingMemoryBound(to: UInt8.self), count: 16 * 16 * 4)
            script.call("acousticResult", [bytes.map { Int($0) }])
        }
    }

    /// The hearing map (NativeGame.js requestHearing → nativeHearing): sent back as 1089 floats once
    /// the GPU is done, or empty without ray tracing.
    private func encodeHearing(_ command: MTLCommandBuffer, uniforms: MTLBuffer, request: [Double]) {
        let script = script
        let count = 1089
        guard let hearingPipeline, let rayScene, let top = rayScene.top, let materials = rayScene.materials,
              let out = device.makeBuffer(length: count * 4, options: .storageModeShared),
              let encoder = command.makeComputeCommandEncoder() else {
            script.call("hearingResult", [[Double]()])
            return
        }
        var params = [SIMD4<Float>(Float(request[0]), Float(request[1]), Float(request[2]), Float(request[3])),
                      SIMD4<Float>(Float(request[4]), Float(request[5]), Float(request[6]), 0)]
        encoder.setComputePipelineState(hearingPipeline)
        encoder.setBuffer(uniforms, offset: 0, index: 1)
        encoder.setBytes(&params, length: 32, index: 4)
        encoder.setBuffer(out, offset: 0, index: 5)
        encoder.setAccelerationStructure(top, bufferIndex: 2)
        encoder.setBuffer(materials, offset: 0, index: 3)
        encoder.useResources(rayScene.resident, usage: .read)
        encoder.dispatchThreads(MTLSize(width: count, height: 1, depth: 1), threadsPerThreadgroup: MTLSize(width: 64, height: 1, depth: 1))
        encoder.endEncoding()
        nonisolated(unsafe) let result = out
        command.addCompletedHandler { _ in
            let values = UnsafeBufferPointer(start: result.contents().assumingMemoryBound(to: Float.self), count: count)
            script.call("hearingResult", [values.map { Double($0) }])
        }
    }

    private func ensureRadVol() -> Bool {
        if radVolTextures.count == 2 { return true }
        let d = MTLTextureDescriptor()
        d.textureType = .type3D
        d.pixelFormat = .rgba16Float
        d.width = 64
        d.height = 64
        d.depth = 24
        d.usage = [.shaderRead, .shaderWrite]
        d.storageMode = .private
        guard let a = device.makeTexture(descriptor: d), let b = device.makeTexture(descriptor: d) else { return false }
        radVolTextures = [a, b]
        radVolIdx = 0
        radVolValid = false
        return true
    }

    /// Screen-space GI (nativeSSGI) into giTemp, then one edge-aware filter pass into giFinal.
    private func encodeSSGI(_ command: MTLCommandBuffer, scene: MTLTexture, depth: MTLTexture, prevDepth: MTLTexture,
                            uniforms: MTLBuffer) {
        guard let ssgiPipeline, let giFilterPipeline, let giTemp, let giFinal, let counts = giCount.first,
              let sceneMips = ssgiScene, sceneMips.width == scene.width, sceneMips.height == scene.height,
              ensureRadVol(),
              let blit = command.makeBlitCommandEncoder() else { return }
        // A debug view draws itself into the scene target: keep gathering from the last lit frame,
        // or the GI view would show the bounce of its own grey picture.
        if passView == 0 {
            blit.copy(from: scene, sourceSlice: 0, sourceLevel: 0, to: sceneMips, destinationSlice: 0, destinationLevel: 0, sliceCount: 1, levelCount: 1)
            blit.generateMipmaps(for: sceneMips)
        }
        blit.endEncoding()
        // Update the rolling 64×64×24 world-space radiance volume (single compute pass) for off-screen GI bounce.
        if passView == 0, Self.allowRadVol, passOn("radvol"), let radVolPipeline,
           let compute = command.makeComputeCommandEncoder() {
            let u = uniforms.contents().assumingMemoryBound(to: Float.self)
            let eye = SIMD3<Float>(u[0], u[1], u[2])
            let fwd = SIMD3<Float>(u[12], u[13], u[14])
            let focusDist: Float = fwd.z < -0.05 ? max(100, min(240, eye.z / max(0.25, -fwd.z))) : 140
            let focus = eye + fwd * focusDist
            let newOrigin = SIMD3<Float>(
                ((focus.x - 160) / 5).rounded() * 5,
                ((focus.y - 160) / 5).rounded() * 5,
                ((focus.z - 96 * 0.28) / 4).rounded() * 4
            )
            let readIdx = radVolIdx
            let writeIdx = 1 - radVolIdx
            var radParams: [SIMD4<Float>] = [
                SIMD4<Float>(newOrigin.x, newOrigin.y, newOrigin.z, radVolValid ? 1 : 0),
                SIMD4<Float>(radVolOrigin.x, radVolOrigin.y, radVolOrigin.z, 0)
            ]
            compute.setComputePipelineState(radVolPipeline)
            compute.setTexture(radVolTextures[readIdx], index: 0)
            compute.setTexture(radVolTextures[writeIdx], index: 1)
            compute.setTexture(sceneMips, index: 2)
            compute.setTexture(depth, index: 3)
            compute.setTexture(pointDepth, index: 4)
            compute.setBytes(&radParams, length: MemoryLayout<SIMD4<Float>>.stride * 2, index: 0)
            compute.setBuffer(uniforms, offset: 0, index: 1)
            compute.dispatchThreadgroups(MTLSize(width: 8, height: 8, depth: 6),
                                         threadsPerThreadgroup: MTLSize(width: 8, height: 8, depth: 4))
            compute.endEncoding()
            radVolOrigin = newOrigin
            radVolIdx = writeIdx
            radVolValid = true
        }
        if !ssgiCountReady {
            let clear = MTLRenderPassDescriptor()
            clear.colorAttachments[0].texture = counts
            clear.colorAttachments[0].loadAction = .clear
            clear.colorAttachments[0].clearColor = MTLClearColorMake(8, 8, 8, 8)
            clear.colorAttachments[0].storeAction = .store
            command.makeRenderCommandEncoder(descriptor: clear)?.endEncoding()
            ssgiCountReady = true
        }
        func pass(_ target: MTLTexture, _ pipeline: MTLRenderPipelineState, _ body: (MTLRenderCommandEncoder) -> Void) {
            let descriptor = MTLRenderPassDescriptor()
            descriptor.colorAttachments[0].texture = target
            descriptor.colorAttachments[0].loadAction = .dontCare
            descriptor.colorAttachments[0].storeAction = .store
            gpuTimers?.render(descriptor, "ssgi")
            guard let encoder = command.makeRenderCommandEncoder(descriptor: descriptor) else { return }
            encoder.setRenderPipelineState(pipeline)
            encoder.setFragmentBuffer(uniforms, offset: 0, index: 1)
            body(encoder)
            encoder.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: 3)
            encoder.endEncoding()
        }
        pass(giTemp, ssgiPipeline) { e in
            var params = SIMD4<Float>(Float(giTemp.width), Float(giTemp.height), Self.ssgiGain, Float(giFrame % 64))
            e.setFragmentBytes(&params, length: MemoryLayout<SIMD4<Float>>.size, index: 0)
            e.setFragmentTexture(depth, index: 0)
            e.setFragmentTexture(sceneMips, index: 1)
            // Last frame's bloom (this frame's comes after), for bright emitters' reach.
            e.setFragmentTexture((bloomEnabled ? bloomA : nil) ?? blackTexture, index: 4)
            // Last frame's filtered result, before the filter below overwrites it: the history.
            e.setFragmentTexture(giFinal, index: 2)
            e.setFragmentTexture(prevDepth, index: 3)
            e.setFragmentTexture(blueNoise ?? puddleTexture, index: 7)
            e.setFragmentTexture(radVolTextures[radVolIdx], index: 8)
            var valid: Float = giValid ? 1 : 0
            e.setFragmentBytes(&valid, length: 4, index: 2)
            var radOrg = SIMD4<Float>(radVolOrigin.x, radVolOrigin.y, radVolOrigin.z,
                                      (Self.allowRadVol && passOn("radvol") && radVolValid) ? 1 : 0)
            e.setFragmentBytes(&radOrg, length: MemoryLayout<SIMD4<Float>>.size, index: 3)
        }
        pass(giFinal, giFilterPipeline) { e in
            e.setFragmentTexture(giTemp, index: 0)
            e.setFragmentTexture(depth, index: 1)
            e.setFragmentTexture(counts, index: 2)
            var reach: Float = 1
            e.setFragmentBytes(&reach, length: 4, index: 0)
        }
        giFrame += 1
        giValid = true
    }
    /// Bounce strength for screen-space GI; `--ssgi-gain N` (percent) to tune. With linear→sRGB
    /// conversion + rtBounce-matched chroma/emissive boost, 150 matches the traced GI bounce level.
    private static let ssgiGain = Float(argInt("--ssgi-gain") ?? 150) / 100

    private func encodeAO(_ command: MTLCommandBuffer, scene: MTLTexture, depth: MTLTexture, uniforms: MTLBuffer) {
        let pass = MTLRenderPassDescriptor()
        pass.colorAttachments[0].texture = scene
        pass.colorAttachments[0].loadAction = aoDebug ? .dontCare : .load
        pass.colorAttachments[0].storeAction = .store
        gpuTimers?.render(pass, "ao")
        guard let encoder = command.makeRenderCommandEncoder(descriptor: pass) else { return }
        encoder.setRenderPipelineState(aoPipeline)
        encoder.setFragmentTexture(depth, index: 0)
        encoder.setFragmentBuffer(uniforms, offset: 0, index: 1)
        encoder.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: 3)
        encoder.endEncoding()
    }

    private func encodeFog(_ command: MTLCommandBuffer, scene: MTLTexture, depth: MTLTexture, uniforms: MTLBuffer,
                           temporal: Bool) {
        guard let fogVolume else { return }
        let cur = temporal ? fogHistory[fogFrame & 1] : fogVolume
        let prev = temporal ? fogHistory[(fogFrame + 1) & 1] : fogVolume
        let pass = MTLRenderPassDescriptor()
        pass.colorAttachments[0].texture = cur
        pass.colorAttachments[0].loadAction = .dontCare
        pass.colorAttachments[0].storeAction = .store
        gpuTimers?.render(pass, "fog")
        guard let march = command.makeRenderCommandEncoder(descriptor: pass) else { return }
        march.setRenderPipelineState(plainFog && (rayScene == nil || rayScene?.top != nil) ? plainFogPipeline : fogPipeline)
        march.setFragmentTexture(depth, index: 0)
        march.setFragmentTexture(prev, index: 2)
        march.setFragmentTexture(shadowDepth, index: 3)
        march.setFragmentTexture(pointDepth, index: 4)
        march.setFragmentTexture(blueNoise ?? puddleTexture, index: 7)
        march.setFragmentBuffer(uniforms, offset: 0, index: 1)
        var params = SIMD2<Float>(temporal && fogValid ? 1 : 0, rayScene?.top != nil ? 1 : 0)
        march.setFragmentBytes(&params, length: MemoryLayout<SIMD2<Float>>.size, index: 0)
        if let rayScene, let top = rayScene.top, let materials = rayScene.materials {
            march.setFragmentAccelerationStructure(top, bufferIndex: 2)
            march.setFragmentBuffer(materials, offset: 0, index: 3)
            march.useResources(rayScene.resident, usage: .read, stages: .fragment)
        }
        march.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: 3)
        march.endEncoding()
        if temporal {
            fogFrame += 1
            fogValid = true
        }

        pass.colorAttachments[0].texture = scene
        let debug = fogDebug || passView == Self.raysView
        pass.colorAttachments[0].loadAction = debug ? .dontCare : .load
        gpuTimers?.render(pass, "fog")
        guard let resolve = command.makeRenderCommandEncoder(descriptor: pass) else { return }
        resolve.setRenderPipelineState(debug ? fogDebugPipeline : fogResolvePipeline)
        resolve.setFragmentTexture(depth, index: 0)
        resolve.setFragmentTexture(cur, index: 1)
        resolve.setFragmentBuffer(uniforms, offset: 0, index: 1)
        resolve.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: 3)
        resolve.endEncoding()
    }

    /// Adaptive thermal control: step 120 → 60 Hz first at `.fair` (or `high → balanced` on 60 Hz
    /// displays to shed RT shadows before overheating), then step down at `.serious`/`.critical` with
    /// a 10 s cooldown between steps so each tier has time to cool, and recover in reverse after 20 s.
    private func stepQuality() {
        guard adaptiveQuality else { return }
        let now = CACurrentMediaTime()
        switch ProcessInfo.processInfo.thermalState {
        case .fair:
            coolSince = now
            if userMaxRate > 60 && !thermalCap60 {
                thermalCap60 = true
                hotStepAt = now
                applyDisplayRate()
                print("Pacing: 60 Hz (warm)")
            } else if (thermalCap60 || userMaxRate <= 60) && quality > .balanced && now - hotStepAt > 10 {
                setLiveQuality(.balanced)
                hotStepAt = now
                print("Quality: \(quality.name) (warm)")
            }
        case .serious, .critical:
            coolSince = now
            guard now - hotStepAt > 10 else { return }
            if userMaxRate > 60 && !thermalCap60 {
                thermalCap60 = true
                hotStepAt = now
                applyDisplayRate()
                print("Pacing: 60 Hz (hot)")
            } else if userMaxRate > 60 && !thermalCap40 {
                // 40 Hz only paces evenly on a 120 Hz panel; on a 60 Hz one it
                // presents at 30, so a 60 Hz screen sheds quality first and
                // drops to an even 30 only as a last resort.
                thermalCap40 = true
                hotStepAt = now
                applyDisplayRate()
                print("Pacing: 40 Hz (hot)")
            } else if quality > .low {
                setLiveQuality(Quality(rawValue: quality.rawValue - 1)!)
                hotStepAt = now
                print("Quality: \(quality.name) (hot)")
            } else if userMaxRate <= 60 && userMaxRate > 30 && !thermalCap30, ProcessInfo.processInfo.thermalState == .critical || now - hotStepAt > 45 {
                // Half the frames is the last resort: low needs a while to show in the temperature.
                thermalCap30 = true
                hotStepAt = now
                applyDisplayRate()
                print("Pacing: 30 Hz (hot)")
            }
        default:
            // Frame rate comes back before quality: a lower cap is the bigger hit.
            if thermalCap30 || thermalCap40, now - coolSince > 20 {
                thermalCap30 = false
                thermalCap40 = false
                applyDisplayRate()
                coolSince = now
                print("Pacing: \(Int(maxRate)) Hz (cooler)")
            } else if quality < targetQuality, now - coolSince > 20 {
                setLiveQuality(Quality(rawValue: quality.rawValue + 1)!)
                coolSince = now
                print("Quality: \(quality.name) (cooler)")
            } else if thermalCap60, quality == targetQuality, now - coolSince > 20 {
                thermalCap60 = false
                applyDisplayRate()
                coolSince = now
                print("Pacing: \(Int(maxRate)) Hz (cooler)")
            }
        }
    }

    private static func qualityFromPayload(_ json: String, nestedKey: String) -> Quality? {
        guard let data = json.data(using: .utf8),
              let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let nested = root[nestedKey] as? [String: Any],
              let name = nested["quality"] as? String else { return nil }
        switch name {
        case "low": return .low
        case "balanced": return .balanced
        case "high": return .high
        default: return nil
        }
    }

    private static func passViewFromPayload(_ json: String, nestedKey: String) -> Int? {
        guard let data = json.data(using: .utf8),
              let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let nested = root[nestedKey] as? [String: Any],
              let name = nested["debug3d"] as? String else { return nil }
        switch name {
        case "off", "final": return 0
        case "ao": return 1
        case "gi": return 2
        case "gi-raw": return 3
        case "ssr", "reflect": return 4
        case "foam": return 5
        case "albedo": return 6
        case "normal": return 7
        case "scene", "light": return 8
        case "probes": return probeView
        case "shadow": return 10
        case "rays": return raysView
        case "specocc": return 12
        default: return 0
        }
    }

    private static func fxFromPayload(_ json: String) -> (crisp: Int?, taa: Bool?, upscale: Bool?, perfOverlay: Bool?, passesOff: [String]?, inset: String?)? {
        guard let data = json.data(using: .utf8),
              let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let fx = root["fx"] as? [String: Any] else { return nil }
        var c: Int? = nil
        if let raw = fx["crisp"] as? Int {
            c = [2, 3, 4].contains(raw) ? raw : 1
        }
        return (c, fx["taa"] as? Bool, fx["upscale"] as? Bool, fx["perfOverlay"] as? Bool, fx["passesOff"] as? [String], fx["inset"] as? String)
    }

    private func applyQuality(_ next: Quality) {
        let clamped: Quality = rayScene == nil ? .low : next
        targetQuality = clamped
        setLiveQuality(clamped)
        coolSince = CACurrentMediaTime()
    }

    /// Ray-traced GI and SSGI need different targets, so a quality change that flips RT GI
    /// (a thermal step, a menu change, the Mac DEVICE row) rebuilds them.
    private func setLiveQuality(_ next: Quality) {
        let step = resolutionStep, ratio = taauRatio
        quality = next
        if resolutionStep != step || taauRatio != ratio, color != nil { rebuildTargets() }
    }

    /// Renders smaller as soon as frames run late on the GPU, and larger again once they have not for a while.
    private func stepResolution(gpuMS: Double) {
        guard adaptiveQuality, Self.dynamicRes, Self.taauRatioOverride == nil, tracing, taau else { return }
        let before = resolutionStep
        let changed = ladder.note(gpuMS, now: CACurrentMediaTime(), budget: 1000 / Double(min(maxRate, 60)), floor: resolutionFloor,
                                  mayRise: ProcessInfo.processInfo.thermalState.rawValue <= 1 && !thermalCap30 && !thermalCap40)
        guard changed, resolutionStep != before, color != nil else { return }
        rebuildTargets()
        print("Resolution: \(Int((taauRatio * 100).rounded()))% (\(resolutionStep > before ? "GPU late" : "steady"))")
    }

    private func countFrame(gpuMS: Double) {
        stepResolution(gpuMS: gpuMS)
        guard profiling else {
            if reportStart != 0 { resetPerfStats(at: 0) }
            // Pacing samples still collect each frame; keep them from piling up unread.
            if pace.cpuTimes.count + pace.presentGaps.count > 480 { pace = Pace() }
            return
        }
        gpuTimes.append(gpuMS)
        if let phase = benchPhase, phase != "done" { benchStats[phase]?.gpu.append(gpuMS) }
        let now = CACurrentMediaTime()
        if reportStart == 0 { reportStart = now; return }
        frames += 1
        guard now - reportStart >= 1 else { return }
        let fps = Double(frames) / (now - reportStart)
        let span = now - reportStart
        let realFps = Double(fgReal) / span, genFps = Double(fgGenerated) / span
        let genMs = p95(genTimes), genMean = genTimes.reduce(0, +) / Double(max(genTimes.count, 1))
        genTimes.removeAll(keepingCapacity: true)
        let fgLine = !frameGenActive ? "" : String(format: " (%.0f real + %.0f generated%@ · interpolation mean %.2f P95 %.2f ms)", Double(fgReal) / span,
                                               Double(fgGenerated) / span, thermalCap60 ? " · warm" : "", genMean, genMs)
        fgReal = 0; fgGenerated = 0
        func p95(_ values: [Double]) -> Double {
            let ordered = values.sorted()
            return ordered.isEmpty ? 0 : ordered[Int(Double(ordered.count - 1) * 0.95)]
        }
        let mean = profileTotals.map { $0 / Double(max(1, profileFrames)) }
        let breakdown = String(format: "Mean ms: sim %.2f · setup %.2f · terrain %.2f · camp %.2f · props %.2f · actors %.2f · effects %.2f · world overlay %.2f · HUD %.2f · blit %.2f · terrain pack %.2f",
                               mean[0], mean[1], mean[2], mean[3], mean[4], mean[5], mean[6],
                               mean[19], mean[20], max(0, mean[7] - mean[9]), mean[9])
        let riverReport = String(format: " · land cache %.2f · river %.2f ms · %d resident cells · %d instances",
                                 mean[11], mean[10], riverCount, lastInstanceCount)
        let message = String(format: "Metal · %d×%d · %.1f scene fps%@\nP95 JS build %.2f (invoke %.2f · convert %.2f) · upload %.2f · GPU %.2f ms",
                             width, height, fps, fgLine, p95(recordTimes), p95(invokeTimes), p95(convertTimes), p95(buildTimes), p95(gpuTimes))
            + "\n" + breakdown + riverReport + String(format: " · blobs %.2f ms · bloom %@ · sway %@ · sun map %@ · point map %@", mean[12], bloomEnabled ? "on" : "off", metalSway ? "Metal" : "CPU", directionalShadows ? "on" : "off", pointShadows ? "on" : "off")
        let props = String(format: "Props mean ms: rocks %.2f · scatter %.2f · grass %.2f (%d tufts) · decor %.2f · trees %.2f · drops %.2f",
                           mean[13], mean[14], mean[15], grassCount, mean[16], mean[17], mean[18])
        let camp = String(format: "Camp mean ms: tent %.2f · fire %.2f · village %.2f · npcs %.2f · torches %.2f",
                          mean[27], mean[28], mean[29], mean[30], mean[31])
        var peak = ""
        if peakProfile.count == profileTotals.count + 1 {
            peak = String(format: "\nSlowest JS frame %.2f ms · sim %.2f · terrain %.2f (land rebuild %.2f) · props %.2f · actors %.2f · world overlay %.2f · HUD %.2f · terrain pack %.2f",
                          peakProfile[0], peakProfile[1], peakProfile[3], peakProfile[12], peakProfile[5],
                          peakProfile[6], peakProfile[20], peakProfile[21], peakProfile[10])
            peak += String(format: "\nSlow-frame props %.2f rocks · %.2f scatter · %.2f grass · %.2f decor · %.2f trees · %.2f drops (ms)",
                           peakProfile[14], peakProfile[15], peakProfile[16], peakProfile[17], peakProfile[18], peakProfile[19])
            // The pack spans are inside blit. Count each top-level span only once.
            let measured = peakProfile[1...8].reduce(0, +) + peakProfile[20] + peakProfile[21]
            peak += String(format: "\nSlow-frame setup %.2f · camp %.2f · effects %.2f · blit %.2f · unmeasured %.2f ms",
                           peakProfile[2], peakProfile[4], peakProfile[7], peakProfile[8], max(0, peakProfile[0] - measured))
        }
        if !peakPropsProfile.isEmpty, !peakLandProfile.isEmpty {
            let p = peakPropsProfile
            let l = peakLandProfile
            peak += String(format: "\nPeak props %.2f ms · rocks %.2f · scatter %.2f · grass %.2f · decor %.2f · trees %.2f · drops %.2f",
                           p[4], p[13], p[14], p[15], p[16], p[17], p[18])
            peak += String(format: "\nPeak land %.2f ms · material %.2f · coverage %.2f",
                           l[11], l[21], l[22])
        }
        if !peakActorProfile.isEmpty {
            let a = peakActorProfile
            peak += String(format: "\nPeak actors %.2f ms · foes %.2f · wildlife %.2f · projectiles/particles %.2f · hero %.2f",
                           a[5], a[23], a[24], a[25], a[26])
        }
        let terrainStatus = script.terrainStatus
        let fullReport = message + "\n" + paceReport() + "\n" + script.drainQueueReport() + "\n" + props + "\n" + camp + peak + "\nRay tracing \(rayScene == nil ? "off" : "\(rayScene!.instanceCount) instances, \(rayScene!.bentCount) bent, \(rayScene!.bentRebuilds) rebuilds") · Terrain buffers \(terrainChunks.count) · uploaded \(uploadedTerrainVertices / 3) tris · \(terrainStatus)"
        report?(fullReport)
        let renderW = color?.width ?? width
        let renderH = color?.height ?? height
        let outW = history.first?.width ?? renderW
        let outH = history.first?.height ?? renderH
        perf?([
            "fps": fps,
            "realFps": frameGenActive ? realFps : 0,
            "genFps": frameGenActive ? genFps : 0,
            "genMs": frameGenActive ? genMs : 0,
            "jsMs": p95(recordTimes),
            "uploadMs": p95(buildTimes),
            "gpuMs": p95(gpuTimes),
            "missed": pace.missedPresents,
            "quality": quality.name,
            "thermal": ProcessInfo.processInfo.thermalState.rawValue,
            "rt": rayScene != nil,
            "width": width,
            "height": height,
            "renderW": renderW,
            "renderH": renderH,
            "outW": outW,
            "outH": outH,
            "taa": taaOn,
            "taau": taau,
            "taauPct": Int((taauRatio * 100).rounded()),
            "crisp": crisp,
            "instances": lastInstanceCount,
            "liveViews": Self.live,
            "report": fullReport,
        ])
        rayScene?.bentRebuilds = 0
        // A bench run reads the pass timings per phase instead.
        if let gpuTimers, benchPhase == nil { report?(gpuTimers.report()) }
        resetPerfStats(at: now)
    }

    /// Clears the report window's samples; `at` 0 also stops the window until profiling resumes.
    private func resetPerfStats(at now: CFTimeInterval) {
        frames = 0
        fgReal = 0; fgGenerated = 0
        reportStart = now
        buildTimes.removeAll(keepingCapacity: true)
        recordTimes.removeAll(keepingCapacity: true)
        invokeTimes.removeAll(keepingCapacity: true)
        convertTimes.removeAll(keepingCapacity: true)
        peakProfile.removeAll(keepingCapacity: true)
        peakPropsProfile.removeAll(keepingCapacity: true)
        peakLandProfile.removeAll(keepingCapacity: true)
        peakActorProfile.removeAll(keepingCapacity: true)
        gpuTimes.removeAll(keepingCapacity: true)
        pace = Pace()
        profileTotals = [Double](repeating: 0, count: profileTotals.count)
        profileFrames = 0
        uploadedTerrainVertices = 0
    }

    /// Apply Metal-side graphics settings from a JSON payload containing an `fx` object
    /// (without bouncing the command back into JS — used by both `command(_:)` and in-game settings).
    /// Apple TV without ray tracing (A12/A15): Crisp 2× through TAAU, rendering 640×360 and
    /// rebuilding 1280×720 over frames. Measured on an A12: the same frame rate as 1× (about 14.8 ms
    /// GPU), where plain Crisp 2× took 21 ms and 4× (TAAU) 35 ms, so saved or menu Crisp levels are
    /// held here. `--crisp N` / `--taau` still override, for benches.
    private func lockTVResolution() {
        #if os(tvOS)
        guard !Self.crispForced else { return }
        // Ray-traced boxes (A19): Crisp 3× through TAAU, 960×540 rebuilt to exactly the 1080p
        // drawable (4× built 2560×1440 only for the finish pass to shrink it). Without RT: Crisp 2×.
        crisp = rayScene != nil ? 3 : 2
        upscaleOn = rayScene != nil || Self.tvUpscale
        taaOn = true
        #endif
    }

    /// The Mac prototype's GFX → DEVICE: "custom", or the Apple TV ("a12", "a15", "a19") it runs as.
    /// Always "custom" on iOS and tvOS (tvOS picks by its own model).
    private var deviceTier = "custom"
    /// Ray tracing per tier: the A12 and A15 have none; CUSTOM and the A19 use it where the GPU can.
    private static func tierAllowsRT(_ tier: String) -> Bool { tier != "a12" && tier != "a15" }
    private static func deviceFromPayload(_ json: String) -> String? {
        guard let data = json.data(using: .utf8),
              let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let fx = root["fx"] as? [String: Any],
              let device = fx["device"] as? String, ["custom", "a12", "a15", "a19"].contains(device) else { return nil }
        return device
    }
    private nonisolated static func argString(_ flag: String) -> String? {
        let args = ProcessInfo.processInfo.arguments
        guard let i = args.firstIndex(of: flag), i + 1 < args.count else { return nil }
        return args[i + 1]
    }
    /// The Mac running as an Apple TV holds that box's resolution, as `lockTVResolution` does on tvOS:
    /// A19 Crisp 3× via TAAU, A15 Crisp 2× native, A12 Crisp 2× via TAAU.
    private func lockMacTier() {
        #if os(macOS)
        guard deviceTier != "custom", !Self.crispForced else { return }
        crisp = rayScene != nil ? 3 : 2
        upscaleOn = rayScene != nil || deviceTier == "a12"
        taaOn = true
        #endif
    }
    #if os(macOS)
    /// Starts the prototype again with the same launch flags (the new DEVICE is already saved).
    private func relaunch() {
        guard let exe = Bundle.main.executableURL else { return }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) {
            let next = Process()
            next.executableURL = exe
            next.arguments = Array(CommandLine.arguments.dropFirst())
            do { try next.run() } catch { print("Relaunch failed: \(error)"); return }
            exit(0)
        }
    }
    #endif

    /// The Apple TV's model ("AppleTV11,1"), or the `--tv-model` override for testing on another box.
    private static let tvModel: String = {
        let args = ProcessInfo.processInfo.arguments
        if let i = args.firstIndex(of: "--tv-model"), i + 1 < args.count { return args[i + 1] }
        var size = 0
        sysctlbyname("hw.machine", nil, &size, nil, 0)
        var name = [CChar](repeating: 0, count: max(size, 1))
        sysctlbyname("hw.machine", &name, &size, nil, 0)
        let bytes = name.prefix(while: { $0 != 0 }).map { UInt8(bitPattern: $0) }
        return String(decoding: bytes, as: UTF8.self)
    }()
    /// Without ray tracing, tvOS renders Crisp 2×. The A12 (AppleTV11,x and older) upscales it from 1×
    /// with TAAU, measured to hold 60 there; later chips without RT (the A15, AppleTV14,x) render 2× natively,
    /// which cost the A12 about 21 ms and should fit an A15's faster GPU.
    private static let tvUpscale: Bool = {
        let digits = tvModel.drop(while: { !$0.isNumber }).prefix(while: { $0.isNumber })
        guard tvModel.hasPrefix("AppleTV"), let major = Int(digits) else { return true }
        return major <= 11
    }()

    func applyMetalFx(_ json: String) {
        #if os(macOS)
        if let next = Self.deviceFromPayload(json), next != deviceTier, Self.argString("--tier") == nil {
            // Ray tracing is compiled into the shaders at launch, so a tier that flips it restarts.
            if Self.tierAllowsRT(next) != Self.tierAllowsRT(deviceTier) { relaunch(); return }
            deviceTier = next
            if next != "custom" { applyQuality(.high) }
        }
        #endif
        if deviceTier == "custom", let q = Self.qualityFromPayload(json, nestedKey: "fx") {
            applyQuality(q)
        }
        if let view = Self.passViewFromPayload(json, nestedKey: "fx") {
            requestedView = view
        }
        if let fx = Self.fxFromPayload(json) {
            let prev = (crisp, taaOn, upscaleOn)
            // Launch flags (`--crisp N`, `--taau`) win over the saved settings, for benches.
            if let c = fx.crisp, !Self.crispForced { crisp = c }
            if let t = fx.taa { taaOn = t }
            if let u = fx.upscale, !Self.crispForced { upscaleOn = u }
            if let o = fx.perfOverlay { perfOverlay = o }
            if let i = fx.inset { inset = i }
            if let off = fx.passesOff {
                // RT GI and SSGI need different targets: rebuild when the GI mode flips.
                let hadGI = rtGI
                passOff = Set(off)
                if rtGI != hadGI, color != nil { rebuildTargets() }
            }
            lockTVResolution()
            lockMacTier()
            if (crisp, taaOn, upscaleOn) != prev, color != nil {
                rebuildTargets()
            }
        }
    }

    /// A HostToGameMsg as JSON (resize, pause, calm, fx, wake).
    func command(_ json: String) {
        applyMetalFx(json)
        script.call("command", [json])
    }

    /// News for the game alone (`LinkNews`), many times a second: nothing in it is about the picture.
    func tell(_ json: String) { script.call("command", [json]) }

    func sendKey(_ code: String, down: Bool) {
        script.call("key", [code, down])
    }

    func sendStick(_ x: Double, _ y: Double) {
        script.call("stick", [x, y])
    }

    /// Prototype only: a new run inside a World Tree realm, or in the dream camp ("camp").
    func startRealm(_ id: String, hero: String) {
        script.call("setRealm", [id, hero])
    }

    func setController(_ connected: Bool) {
        script.call("setController", [connected ? "gamepad" : "none"])
    }

    func setControllerMode(_ mode: String) {
        script.call("setController", [mode])
    }

    /// Renders a synth SFX or ambience loop on the JS queue and returns `(sampleRate, Float32 PCM bytes)`.
    nonisolated static func makeAudioScript(url: URL, ready: @escaping @MainActor @Sendable (NativeGameScript?) -> Void) {
        DispatchQueue.global(qos: .utility).async {
            let engine = ScriptEngines.make()
            engine?.installClock()
            guard let engine, (try? engine.run(contentsOf: url)) != nil else {
                print("Audio script unavailable; sounds render on the game queue")
                DispatchQueue.main.async { ready(nil) }
                return
            }
            let audio = NativeGameScript(engine: engine, label: "cairn.game.audio", qos: .utility)
            DispatchQueue.main.async { ready(audio) }
        }
    }

    func renderAudio(_ method: String, _ name: String, done: @escaping @MainActor @Sendable (Double, Data) -> Void) {
        if audioWaiting != nil {
            audioWaiting?.append((method, name, done))
            return
        }
        (audioScript ?? script).request(method, [name]) { data in
            guard let data, let rate = data.num("rate"), let bytes = data.bytes("pcm"), !bytes.isEmpty else {
                // Let the engine clear its in-flight entry and retry on the next cue.
                done(0, Data())
                return
            }
            done(rate, bytes)
        }
    }

    #if os(iOS)
    /// Keep ancestor gesture recognizers (React Native's touch handler, stack swipe-back) from
    /// cancelling multi-touch game input on this Metal view.
    override func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
        false
    }

    /// Each changed touch, with a lossless monotonic id, in game pixels: the game sorts steering from its button.
    private func sendTouches(_ touches: Set<UITouch>, kind: String) {
        guard bounds.width > 0, bounds.height > 0 else { return }
        for touch in touches {
            let key = ObjectIdentifier(touch)
            let id: Int
            if let existing = activeTouches[key] {
                id = existing
            } else {
                guard kind == "down" else { continue }
                id = nextTouchId
                nextTouchId += 1
                activeTouches[key] = id
            }
            if kind == "up" { activeTouches.removeValue(forKey: key) }
            let p = touch.location(in: self)
            script.call("touch", [kind, id, p.x * CGFloat(width) / bounds.width, p.y * CGFloat(height) / bounds.height])
        }
    }

    override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent?) {
        // Playing by hand: drop a controller's button hints until it is used again.
        setController(false)
        sendTouches(touches, kind: "down")
    }
    override func touchesMoved(_ touches: Set<UITouch>, with event: UIEvent?) { sendTouches(touches, kind: "move") }
    override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent?) { sendTouches(touches, kind: "up") }
    override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent?) { sendTouches(touches, kind: "up") }
    #elseif os(macOS)
    private var lastMouseGame = CGPoint.zero
    private var trackingArea: NSTrackingArea?

    override func updateTrackingAreas() {
        super.updateTrackingAreas()
        if let existing = trackingArea { removeTrackingArea(existing) }
        let area = NSTrackingArea(
            rect: bounds,
            options: [.mouseMoved, .activeInKeyWindow, .inVisibleRect],
            owner: self,
            userInfo: nil
        )
        addTrackingArea(area)
        trackingArea = area
    }

    private func gamePoint(for event: NSEvent) -> CGPoint {
        guard bounds.width > 0, bounds.height > 0 else { return .zero }
        let p = convert(event.locationInWindow, from: nil)
        return CGPoint(x: p.x * CGFloat(width) / bounds.width, y: p.y * CGFloat(height) / bounds.height)
    }

    override func mouseDown(with event: NSEvent) {
        setController(false)
        let p = gamePoint(for: event)
        lastMouseGame = p
        script.call("down", [p.x, p.y])
    }

    override func mouseDragged(with event: NSEvent) {
        let p = gamePoint(for: event)
        let dx = p.x - lastMouseGame.x, dy = p.y - lastMouseGame.y
        lastMouseGame = p
        script.call("move", [p.x, p.y, dx, dy])
    }

    override func mouseMoved(with event: NSEvent) {
        let p = gamePoint(for: event)
        let dx = p.x - lastMouseGame.x, dy = p.y - lastMouseGame.y
        lastMouseGame = p
        script.call("move", [p.x, p.y, dx, dy])
    }

    override func mouseUp(with event: NSEvent) {
        script.call("up")
    }

    override func keyDown(with event: NSEvent) {
        if event.modifierFlags.contains(.command) {
            super.keyDown(with: event)
            return
        }
        setController(false)
        if let code = Self.domKeyCode(for: event) { sendKey(code, down: true) }
    }

    override func keyUp(with event: NSEvent) {
        if event.modifierFlags.contains(.command) {
            super.keyUp(with: event)
            return
        }
        if let code = Self.domKeyCode(for: event) { sendKey(code, down: false) }
    }

    private static func domKeyCode(for event: NSEvent) -> String? {
        switch event.keyCode {
        case 49: return "Space"
        case 53: return "Escape"
        case 36, 76: return "Enter"
        case 48: return event.modifierFlags.contains(.shift) ? "TabPrev" : "Tab"
        case 123: return "ArrowLeft"
        case 124: return "ArrowRight"
        case 125: return "ArrowDown"
        case 126: return "ArrowUp"
        case 56, 60: return "ShiftLeft"
        case 50: return "Backquote"
        default: break
        }
        guard let ch = event.charactersIgnoringModifiers?.uppercased().first else { return nil }
        if ch >= "A" && ch <= "Z" { return "Key\(ch)" }
        if ch >= "0" && ch <= "9" { return "Digit\(ch)" }
        return nil
    }
    #endif

    private func noteBench(_ name: String, jsMS: Double, uploadMS: Double, profile: [Double]?) {
        let cpuMS = jsMS + uploadMS
        let now = CACurrentMediaTime()
        if name != benchPhase {
            // Reading the timers also resets them, so each phase gets its own passes.
            let passes = gpuTimers?.report()
            if let previous = benchPhase { benchStats[previous]?.end = now; benchStats[previous]?.passes = passes }
            benchPhase = name
            if name != "done", benchStats[name] == nil {
                benchOrder.append(name)
                benchStats[name] = BenchPhase(start: now)
            }
            report?("Bench phase: \(name) · thermal \(ProcessInfo.processInfo.thermalState.rawValue)")
        }
        if name == "done" {
            if !benchReported {
                benchReported = true
                writeBenchSummary()
                if Self.benchExit { DispatchQueue.main.asyncAfter(deadline: .now() + 1) { exit(0) } }
            }
            return
        }
        benchStats[name]?.cpu.append(cpuMS)
        benchStats[name]?.js.append(jsMS)
        benchStats[name]?.upload.append(uploadMS)
        if let profile, profile.count == kProfileSpans, cpuMS > (benchStats[name]?.peak.first ?? 0) {
            benchStats[name]?.peak = [cpuMS, jsMS, uploadMS] + profile
            benchStats[name]?.peakExtra = benchFrameExtra
        }
        if let profile, profile.count == kProfileSpans {
            for i in profile.indices { benchStats[name]?.profile[i] += profile[i] }
            benchStats[name]?.profileFrames += 1
        }
    }

    /// One block per phase: frame rate, CPU and GPU percentiles, missed refreshes and the JS spans.
    /// Logged and written to Documents/bench.txt.
    private func writeBenchSummary() {
        func pct(_ values: [Double], _ p: Double) -> Double {
            let o = values.sorted()
            return o.isEmpty ? 0 : o[Int(Double(o.count - 1) * p)]
        }
        var text = "BENCH \(benchOrder.first == "dusk" ? "night" : "cave") · quality \(quality.name) · \(width)×\(height) · thermal \(ProcessInfo.processInfo.thermalState.rawValue)\(benchNote.map { " · " + $0 } ?? "")\n"
        for name in benchOrder {
            guard let b = benchStats[name] else { continue }
            let secs = max(0.001, b.end - b.start)
            let n = Double(max(1, b.profileFrames))
            let m = b.profile.map { $0 / n }
            // Hitches (one gap over 100 ms: a load or room change) are counted apart, so the
            // fps and missed figures show steady-state cost and stay comparable between runs.
            let hitches = b.gaps.filter { $0 > 100 }
            let refreshMS = refresh * 1000
            let hitchMissed = hitches.reduce(0) { $0 + max(0, Int(($1 / refreshMS).rounded()) - 1) }
            let steadySecs = max(0.001, secs - hitches.reduce(0, +) / 1000)
            let steadyGaps = b.gaps.filter { $0 <= 100 }
            text += String(format: "[%@] %.1f s · %.1f fps · missed %d · hitches %d (%.0f ms total, max %.2f ms) · gap p95 %.2f max %.2f ms\n",
                           name, secs, Double(b.cpu.count - hitches.count) / steadySecs, max(0, b.missed - hitchMissed),
                           hitches.count, hitches.reduce(0, +), hitches.max() ?? 0, pct(steadyGaps, 0.95), steadyGaps.max() ?? 0)
            text += String(format: "  CPU frame p50 %.2f p95 %.2f p99 %.2f · GPU p50 %.2f p95 %.2f p99 %.2f ms\n",
                           pct(b.cpu, 0.5), pct(b.cpu, 0.95), pct(b.cpu, 0.99), pct(b.gpu, 0.5), pct(b.gpu, 0.95), pct(b.gpu, 0.99))
            text += String(format: "  JS mean ms: sim %.2f · setup %.2f · terrain %.2f · camp %.2f · props %.2f · actors %.2f · effects %.2f · overlay %.2f · HUD %.2f · blit %.2f\n",
                           m[0], m[1], m[2], m[3], m[4], m[5], m[6], m[19], m[20], m[7])
            text += String(format: "  (bench bot mean %.2f max %.2f ms, in JS but not in sim)\n", b.bot.reduce(0, +) / Double(max(1, b.bot.count)), b.bot.max() ?? 0)
            if let passes = b.passes { text += "  \(passes)\n" }
            text += String(format: "  JS p95 %.2f p99 %.2f · upload+encode p95 %.2f p99 %.2f ms\n",
                           pct(b.js, 0.95), pct(b.js, 0.99), pct(b.upload, 0.95), pct(b.upload, 0.99))
            if b.peak.count == kProfileSpans + 3 {
                let k = Array(b.peak[3...])
                text += String(format: "  Slowest frame %.2f ms (JS %.2f, upload %.2f): sim %.2f · terrain %.2f (land cache %.2f) · props %.2f · actors %.2f · effects %.2f · blit %.2f\n",
                               b.peak[0], b.peak[1], b.peak[2], k[0], k[2], k[11], k[4], k[5], k[6], k[7])
                if b.peakExtra.count == 9 {
                    let e = b.peakExtra
                    text += String(format: "  Slowest frame's JS: total %.2f · before sim %.2f · outbox (events, save) %.2f · whole draw %.2f · pack %.2f ms · %.0f new meshes\n", e[5], e[4], e[3], e[0], e[1], e[2])
                    text += String(format: "  Slowest frame's sim loop %.2f (bot %.2f) over %.0f steps\n", e[6], e[7], e[8])
                }
            }
        }
        report?(text)
        NSLog("%@", text)
        if let docs = Self.dumpFolder {
            try? text.write(to: docs.appendingPathComponent("bench.txt"), atomically: true, encoding: .utf8)
        }
    }


}
