import JavaScriptCore
@preconcurrency import Metal
#if canImport(MetalFX)
import MetalFX
#endif
import QuartzCore
#if os(iOS) || os(tvOS)
import UIKit
typealias PlatformView = UIView
typealias PlatformEdgeInsets = UIEdgeInsets
#else
import AppKit
typealias PlatformView = NSView
typealias PlatformEdgeInsets = NSEdgeInsets
#endif

/// The context belongs to this serial queue. Only immutable requests and replies cross to the view.
private final class NativeTerrainWorker: @unchecked Sendable {
    private let queue = DispatchQueue(label: "cairn.terrain", qos: .userInitiated)
    private let source: String
    private var context: JSContext?

    init(source: String) { self.source = source }

    func submit(_ request: String, complete: @escaping @Sendable (String?) -> Void) {
        queue.async { [self] in
            autoreleasepool {
                if context == nil {
                    context = JSContext()
                    context?.evaluateScript(source)
                }
                context?.exception = nil
                let reply = context?.objectForKeyedSubscript("buildTerrainJSON")?.call(withArguments: [request])
                complete(context?.exception == nil && reply?.isString == true ? reply?.toString() : nil)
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
    private let context: JSContext
    private let game: JSValue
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
    /// Each scene pipeline twice: without the camera cutaway's discard (index 0) and with it (1). A
    /// shader that can discard turns off the GPU's hidden-surface removal for everything it draws, so
    /// every overlapping wall was shaded in full (over every light); the cut one is used only while
    /// the cutaway is on.
    private let worldPipelines: [MTLRenderPipelineState]
    private let landPipelines: [MTLRenderPipelineState]
    private let riverPipelines: [MTLRenderPipelineState]
    private let grassPipelines: [MTLRenderPipelineState]
    private let meshPipelines: [MTLRenderPipelineState]
    private var cutawayPass = 0
    /// While the cutaway is on, a depth-only prepass (`nativeCutDepth`) does the cut, then the scene is
    /// shaded once per pixel by the discard-free pipelines against that depth (`depthEqualState`).
    private let cutDepthPipelines: [String: MTLRenderPipelineState]
    /// Depth-only pre-pass pipelines (no color attachments) for same-frame depth-buffer RT shadows + Early-Z.
    private let depthOnlyPipelines: [String: MTLRenderPipelineState]
    private let cutDepthOnlyPipelines: [String: MTLRenderPipelineState]
    private let depthEqualState: MTLDepthStencilState
    private var worldPipeline: MTLRenderPipelineState { worldPipelines[cutawayPass] }
    private var landPipeline: MTLRenderPipelineState { landPipelines[cutawayPass] }
    private var riverPipeline: MTLRenderPipelineState { riverPipelines[cutawayPass] }
    private var grassPipeline: MTLRenderPipelineState { grassPipelines[cutawayPass] }
    private var meshPipeline: MTLRenderPipelineState { meshPipelines[cutawayPass] }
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
        #if os(tvOS)
        // Fanless Apple TV 4K holds sustained 60 fps without thermal throttling at balanced
        // (keeps RT GI, volumetric fog, 1080p TAAU, and shadow maps; skips RT shadows).
        return .balanced
        #else
        return .high
        #endif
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
    private var rtGI: Bool { allowRTGI && quality >= .balanced && passOn("rtgi") }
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
    private static let allowSSGI = !ProcessInfo.processInfo.arguments.contains("--no-ssgi")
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
    private static let defaultCrisp = [1, 2, 3, 4].contains(argInt("--crisp") ?? 1) ? argInt("--crisp") ?? 1 : 1
    private static let crispForced = argInt("--crisp") != nil
    /// `--pixel-scale N`: points per game pixel (default: screen height / 320, so 3 on a 1080p TV).
    /// Smaller shows more of the world at a higher resolution.
    private static let pixelScaleOverride = argInt("--pixel-scale")
    /// `--bench-exit`: quit once the bench summary is written (device runs end on their own).
    private static let benchExit = ProcessInfo.processInfo.arguments.contains("--bench-exit")
    private static let defaultUpscale = ProcessInfo.processInfo.arguments.contains("--taau")
    private var taaOn = defaultTaaOn
    private var crisp = defaultCrisp
    private var upscaleOn = defaultUpscale
    private var taau: Bool { taaOn && crisp >= 2 && upscaleOn }
    /// Scene size over game pixels: half the output under TAAU (Crisp 3× renders 1.5×), else the output.
    private var renderScale: Double { taau ? Double(crisp) / 2 : Double(crisp) }
    private static let sharpen = Float(argInt("--sharpen") ?? 25) / 100
    private static let uniformFloats = 464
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
    private static let captureFrame = argInt("--capture") ?? 0
    private var presentedCount = 0
    private let finishPipeline: MTLRenderPipelineState
    /// The inset debug picture (fx.inset): one buffer drawn small in a corner over the full frame,
    /// so every pass keeps running while you look at it.
    private var insetPipeline: MTLRenderPipelineState?
    private var inset = "off"
    private var width = 233
    private var height = 320
    private var lastResize: [Int] = []
    private var lastTime: CFTimeInterval = 0
    private var bank: CFTimeInterval = 0
    private var frames = 0
    private var reportStart: CFTimeInterval = 0
    private var buildTimes: [Double] = []
    private var recordTimes: [Double] = []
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
    private var maxRate: Float { thermalCap30 ? 30 : thermalCap40 ? 40 : thermalCap60 ? 60 : min(userMaxRate, 120) }
    // Frame generation fills in a 60 Hz cap (the user's or the thermal one): the panel runs at
    // 120, 60 real + 60 generated. Uncapped, the game renders every refresh itself as before.
    // When warm, iOS can hold the panel at 60 whatever the link asks for; generating then would
    // halve the real rate (30 + 30), so it only runs while refreshes really come at 120.
    private var frameGenWanted: Bool { Self.frameGen && !fgUnsupported && maxRate <= 60 }
    private var frameGenActive: Bool { frameGenWanted && refresh < 0.012 }
    private var displayRate: Float { frameGenWanted ? 120 : maxRate }
    private var activeTouches: [ObjectIdentifier: Int] = [:]
    private var nextTouchId = 1
    private var lastTick: CFTimeInterval = 0
    private var lastPresent: CFTimeInterval = 0
    private var refresh: Double = 1.0 / 60
    private var pace = Pace()
    private struct Pace {
        var ticks = 0, missedTicks = 0, busySkips = 0, aheadSkips = 0, overBudget = 0, missedPresents = 0
        var cpuTimes: [Double] = [], drawableWaits: [Double] = [], presentGaps: [Double] = []
    }

    /// The game script: in the app bundle (the prototype) or the pod's NativeArcade resource bundle.
    private static func scriptURL(_ resource: String) -> URL? {
        if let url = Bundle.main.url(forResource: resource, withExtension: "js") { return url }
        let owner = Bundle(for: NativeGameView.self)
        guard let pod = owner.url(forResource: "NativeArcade", withExtension: "bundle").flatMap(Bundle.init(url:)) else { return nil }
        return pod.url(forResource: resource, withExtension: "js")
    }

    /// `boot` is an ArcadeBootPayload as JSON (shared/arcade/bridge.ts); nil runs the Night 8
    /// fixture. `post` receives the game's GameToHostMsg JSON on the main thread.
    init(resource: String, scriptURL explicitURL: URL? = nil, boot: String? = nil, post: ((String) -> Void)? = nil) throws {
        guard let device = MTLCreateSystemDefaultDevice(), let queue = device.makeCommandQueue(),
              let context = JSContext(),
              let url = explicitURL ?? Self.scriptURL(resource) else {
            throw NativeGameError.unavailable
        }
        self.context = context
        self.device = device
        self.queue = queue
        self.adaptiveQuality = boot != nil || ProcessInfo.processInfo.arguments.contains("--adaptive-quality")
        let now: @convention(block) () -> Double = { CACurrentMediaTime() * 1000 }
        context.setObject(now, forKeyedSubscript: "nativeClockMS" as NSString)
        context.evaluateScript("globalThis.performance = { now: nativeClockMS }")
        #if os(tvOS)
        // Apple TV picks quality and resolution per model; the menu keeps only the look toggles.
        context.evaluateScript("globalThis.nativeLockedGraphics = true")
        #elseif os(iOS)
        // Embedded Expo iOS app exposes its own JS-side settings UI; hide the in-game GFX menu.
        context.evaluateScript("globalThis.nativeHideGraphicsMenu = true")
        #else
        // The Mac prototype can run as each Apple TV (GFX → DEVICE), to look at and bench each one.
        context.evaluateScript("globalThis.nativeDevicePicker = true")
        #endif
        if let post {
            // The script runs on its own queue; messages go out on the main thread.
            let send: @convention(block) (String) -> Void = { message in
                DispatchQueue.main.async { post(message) }
            }
            context.setObject(send, forKeyedSubscript: "nativeArcadePost" as NSString)
        }
        context.evaluateScript(try String(contentsOf: url, encoding: .utf8), withSourceURL: url)
        if let exception = context.exception { throw NativeGameError.script(exception.toString()) }
        guard let game = context.objectForKeyedSubscript("nativeGame"), !game.isUndefined else {
            throw NativeGameError.unavailable
        }
        self.game = game
        self.script = NativeGameScript(context: context, game: game)
        game.invokeMethod("boot", withArguments: [boot as Any? ?? NSNull()])
        if let exception = context.exception { throw NativeGameError.script(exception.toString()) }
        if ProcessInfo.processInfo.arguments.contains("--cave") || ProcessInfo.processInfo.arguments.contains("--cave-water") {
            game.invokeMethod("setCave", withArguments: [ProcessInfo.processInfo.arguments.contains("--cave-water")])
        }
        let launchArgs = ProcessInfo.processInfo.arguments
        let nightBench = launchArgs.firstIndex(of: "--bench-night").map { i in i + 1 < launchArgs.count ? Int(launchArgs[i + 1]) ?? 8 : 8 }
        if launchArgs.contains("--bench-cave") || nightBench != nil {
            if let nightBench { game.invokeMethod("startNightBench", withArguments: [nightBench]) }
            else { game.invokeMethod("startBench", withArguments: []) }
            #if os(iOS) || os(tvOS)
            // Nobody should touch the screen during a run: a tap takes over from the bench bot.
            DispatchQueue.main.async { UIApplication.shared.isIdleTimerDisabled = true }
            #endif
        }
        if ProcessInfo.processInfo.arguments.contains("--shadow-day") {
            game.invokeMethod("setDaylight", withArguments: [])
        }
        if ProcessInfo.processInfo.arguments.contains("--cozy-night") {
            let exitAfterFrames = ProcessInfo.processInfo.arguments.contains("--cozy-exit") ? 180 : 0
            game.invokeMethod("setCozyNight", withArguments: [exitAfterFrames])
        }
        if ProcessInfo.processInfo.arguments.contains("--cozy-cycle") {
            game.invokeMethod("setCozyCycle", withArguments: [])
        }
        let edgeWalk = ProcessInfo.processInfo.arguments.contains("--edge-walk")
        if edgeWalk || ProcessInfo.processInfo.arguments.contains("--terrain-walk") {
            game.invokeMethod("setTerrainWalk", withArguments: [edgeWalk])
        }
        if ProcessInfo.processInfo.arguments.contains("--uncached-ridge") {
            game.invokeMethod("disableRidgeCache", withArguments: [])
        }
        if ProcessInfo.processInfo.arguments.contains("--wet-ground") {
            game.invokeMethod("setWetGround", withArguments: [])
        }
        #if os(macOS)
        // `--tier a12|a15|a19|custom` wins over the saved GFX → DEVICE, for benches.
        deviceTier = Self.argString("--tier") ?? boot.flatMap { Self.deviceFromPayload($0) } ?? "custom"
        #endif
        let rt = !ProcessInfo.processInfo.arguments.contains("--no-rt") && Self.startQuality >= .balanced &&
            Self.tierAllowsRT(deviceTier) && device.supportsRaytracing && device.supportsRaytracingFromRender
        let compileOptions = MTLCompileOptions()
        compileOptions.preserveInvariance = true
        let lib = try device.makeLibrary(source: (rt ? "#define NATIVE_RT 1\n" : "#define NATIVE_RT 0\n") + Self.shaders, options: compileOptions)
        rayScene = rt ? try NativeRayScene(device: device, library: lib) : nil
        if !rt {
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
        func pipeline(_ vertex: String, _ fragment: String, depth: Bool = false, motion: Bool = false, blend: Bool = false, additive: Bool = false, multiply: Bool = false, premultiplied: Bool = false, cutaway: Bool? = nil, inlineRTShadows: Bool = false, waterRT: Bool = false) throws -> MTLRenderPipelineState {
            let descriptor = MTLRenderPipelineDescriptor()
            descriptor.vertexFunction = lib.makeFunction(name: vertex)
            if var cut = cutaway {
                let constants = MTLFunctionConstantValues()
                constants.setConstantValue(&cut, type: .bool, index: 0)
                var inlineShadows = inlineRTShadows
                var waterReflections = waterRT
                constants.setConstantValue(&inlineShadows, type: .bool, index: 1)
                constants.setConstantValue(&waterReflections, type: .bool, index: 2)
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
        func scenePair(_ vertex: String, waterRT: Bool = false) throws -> [MTLRenderPipelineState] {
            try [false, true].map { try pipeline(vertex, "nativeWorldFragment", depth: true, motion: true, cutaway: $0, inlineRTShadows: false, waterRT: waterRT) }
        }
        worldPipelines = try scenePair("nativeWorldVertex")
        landPipelines = try scenePair("nativeLandVertex", waterRT: true)
        riverPipelines = try scenePair("nativeRiverVertex", waterRT: true)
        grassPipelines = try scenePair("nativeGrassVertex")
        meshPipelines = try scenePair("nativeMeshVertex")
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
        fogPipeline = try pipeline("nativeFullscreenVertex", "nativeVolume")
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
        Self.makeAudioScript(url: url) { [weak self] audio in
            guard let self else { return }
            self.audioScript = audio
            let waiting = self.audioWaiting ?? []
            self.audioWaiting = nil
            for (method, name, done) in waiting { self.renderAudio(method, name, done: done) }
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
        if !ProcessInfo.processInfo.arguments.contains("--sync-terrain"),
           let source = game.objectForKeyedSubscript("terrainWorkerSource")?.toString() {
            let worker = NativeTerrainWorker(source: source)
            let request: @convention(block) (String) -> Void = { [weak self] payload in
                worker.submit(payload) { [weak self] reply in
                    self?.script.call("terrainReady", [reply ?? ""])
                }
            }
            context.setObject(request, forKeyedSubscript: "nativeTerrainRequest" as NSString)
            game.invokeMethod("enableBackgroundTerrain", withArguments: [])
        }
        let blank = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: .r8Unorm, width: 1, height: 1, mipmapped: false)
        blank.usage = .shaderRead
        puddleTexture = device.makeTexture(descriptor: blank)
        grassTemplateCount = copy(game.objectForKeyedSubscript("grassTemplate"), into: &grassTemplate) / 16
        if let encoded = game.objectForKeyedSubscript("blueNoise")?.toString(),
           let data = Data(base64Encoded: encoded) {
            let side = Int(game.objectForKeyedSubscript("blueNoiseSize")?.toInt32() ?? 64)
            let slices = max(1, Int(game.objectForKeyedSubscript("blueNoiseSlices")?.toInt32() ?? 1))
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
        metalLayer.framebufferOnly = Self.captureFrame == 0 && !Self.captureViews
        #if os(iOS)
        isMultipleTouchEnabled = true
        #elseif os(macOS)
        wantsLayer = true
        layer = metalLayer
        metalLayer.contentsScale = NSScreen.main?.backingScaleFactor ?? 2
        #endif
    }

    required init?(coder: NSCoder) { nil }

    // `live` is only read for the perf report, so a racy decrement here is harmless.
    deinit { Self.live -= 1 }

    private func applyDisplayRate() {
        let rate = displayRate
        drawLink?.preferredFrameRateRange = Self.rateRange(rate)
    }

    private static func rateRange(_ rate: Float) -> CAFrameRateRange {
        CAFrameRateRange(minimum: rate > 60 ? 80 : rate, maximum: rate, preferred: rate)
    }

    func setMaxRate(_ rate: Float) {
        let clamped: Float = rate <= 60 ? 60 : 120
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
            let link = CADisplayLink(target: self, selector: #selector(tick))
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
        metalLayer.contentsScale = screenScale
        #endif
        metalLayer.drawableSize = CGSize(width: bounds.width * screenScale, height: bounds.height * screenScale)
        guard bounds.width > 0, bounds.height > 0 else { return }
        let scale = Self.pixelScaleOverride.map { CGFloat(max(1, $0)) }
            ?? max(1, min((bounds.height / 320).rounded(), floor(bounds.width / 160)))
        let w = max(1, Int(bounds.width / scale)), h = max(1, Int(bounds.height / scale))
        let resize = [w, h, Int(ceil(hudInsets.top / scale)), Int(ceil(hudInsets.bottom / scale)),
                      Int(ceil(hudInsets.left / scale)), Int(ceil(hudInsets.right / scale))]
        guard resize != lastResize else { return }
        lastResize = resize
        script.call("resize", resize)
        if color == nil || w != width || h != height {
            width = w
            height = h
            rebuildTargets()
        }
    }

    private func rebuildTargets() {
        let w = width, h = height
        guard w > 0, h > 0 else { return }
        let rw = taau ? w * crisp / 2 : w * crisp, rh = taau ? h * crisp / 2 : h * crisp
        // Cap soft post-process & GI grids at 1× game size so Crisp 4× only supersamples scene + TAA.
        let postW = min(max(rw / 2, 1), w), postH = min(max(rh / 2, 1), h)
        let targetUse: MTLTextureUsage = [.renderTarget, .shaderRead]
        color = target(.rgba16Float, targetUse, rw, rh)
        depth = target(.depth32Float, targetUse, rw, rh)
        motion = target(.rgba16Float, targetUse, rw, rh)
        if taaOn {
            depthTargets = [depth, target(.depth32Float, targetUse, rw, rh)].compactMap { $0 }
            history = (0..<2).compactMap { _ in target(.rgba16Float, targetUse, w * crisp, h * crisp) }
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
            let fw = Self.fogFull ? rw : postW, fh = Self.fogFull ? rh : postH
            fogVolume = target(.rgba16Float, targetUse, fw, fh)
            fogHistory = taaOn && fogTemporal
                ? (0..<2).compactMap { _ in target(.rgba16Float, targetUse, fw, fh) } : []
            fogValid = false
        }
        if taaOn && rayScene != nil && rtGI {
            let gw = Self.giFull ? min(rw, w * 2) : postW, gh = Self.giFull ? min(rh, h * 2) : postH
            giHistory = (0..<2).compactMap { _ in target(.rgba16Float, targetUse, gw, gh) }
            giCount = (0..<2).compactMap { _ in target(.rgba16Float, targetUse, gw, gh) }
            giTemp = target(.rgba16Float, targetUse, gw, gh)
            giFinal = target(.rgba16Float, targetUse, gw, gh)
            giValid = false
            rtShadowValid = false
            ssgiScene = nil
        } else if taaOn && Self.allowSSGI && aoEnabled {
            // Screen-space GI: one result read by next frame's scene, a filter scratch and the
            // filter's (constant) frame counts.
            giHistory = []
            giCount = target(.rgba16Float, targetUse, postW, postH).map { [$0] } ?? []
            giTemp = target(.rgba16Float, targetUse, postW, postH)
            giFinal = target(.rgba16Float, targetUse, postW, postH)
            let sceneMips = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: .rgba16Float, width: max(1, rw), height: max(1, rh), mipmapped: true)
            sceneMips.mipmapLevelCount = min(sceneMips.mipmapLevelCount, 6)
            sceneMips.usage = [.shaderRead, .renderTarget]
            sceneMips.storageMode = .private
            ssgiScene = device.makeTexture(descriptor: sceneMips)
            ssgiCountReady = false
            giValid = false
            rtShadowValid = false
        } else {
            giHistory = []; giCount = []; giTemp = nil; giFinal = nil; ssgiScene = nil
            giValid = false
            rtShadowValid = false
        }
        if rayScene != nil && allowRTShadows {
            rtShadowHistory = (0..<2).compactMap { _ in target(.rgba8Unorm, targetUse, postW, postH) }
            rtShadowFinal = target(.rgba8Unorm, targetUse, postW, postH)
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

    private func encodeHUD(_ encoder: MTLRenderCommandEncoder) {
        guard let overlay, hudCount > 0 else { return }
        encoder.setRenderPipelineState(overlayPipeline)
        var size = SIMD2<Float>(Float(width), Float(height))
        encoder.setVertexBytes(&size, length: MemoryLayout<SIMD2<Float>>.size, index: 1)
        encoder.setVertexBuffer(overlay, offset: 0, index: 0)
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
        guard #available(iOS 26.0, macOS 26.0, tvOS 27.1, *) else { return disableFrameGen("needs iOS 26") }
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
        if fgHistory, #available(iOS 26.0, macOS 26.0, tvOS 27.1, *), let fi = fgInterpolator as? MTLFXFrameInterpolator, let motion {
            fi.colorTexture = current
            fi.prevColorTexture = fg.color[fgCurrent ^ 1]
            fi.depthTexture = depth
            fi.motionTexture = motion
            // Motion is a uv offset to last frame (y down), so pixels are uv × the render size.
            fi.motionVectorScaleX = Float(motion.width)
            fi.motionVectorScaleY = Float(motion.height)
            fi.jitterOffsetX = jitter.x * Float(depth.width) / 2
            fi.jitterOffsetY = -jitter.y * Float(depth.height) / 2
            fi.deltaTime = 1.0 / 60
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
                if success { self.countFrame(gpuMS: gpuMS) }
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

    private func copy(_ value: JSValue?, into buffer: inout MTLBuffer?) -> Int {
        guard let value, !value.isNull, !value.isUndefined,
              let object = JSValueToObject(context.jsGlobalContextRef, value.jsValueRef, nil) else { return 0 }
        let length = JSObjectGetTypedArrayByteLength(context.jsGlobalContextRef, object, nil)
        guard length > 0 else { return 0 }
        if buffer == nil || buffer!.length < length {
            buffer = device.makeBuffer(length: max(length, (buffer?.length ?? 0) * 2), options: .storageModeShared)
        }
        // The JS pointer is valid only until the next JavaScriptCore API call.
        guard let bytes = JSObjectGetTypedArrayBytesPtr(context.jsGlobalContextRef, object, nil), let buffer else { return 0 }
        buffer.contents().copyMemory(from: bytes, byteCount: length)
        return length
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
            readyFrame = frame
        }
    }

    @objc private func tick(_ link: CADisplayLink) {
        // Refreshes the main thread never saw: the previous tick ran past them.
        let interval = link.targetTimestamp - link.timestamp
        if interval > 0.002 { refresh = interval }
        if lastTick > 0 {
            pace.ticks += 1
            pace.missedTicks += max(0, Int(((link.timestamp - lastTick) / refresh).rounded()) - 1)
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
        let taa = taaOn && depthTargets.count == 2 && history.count == 2
        if taa { depth = depthTargets[taaFrame & 1] }
        guard let color, let depth, window != nil else { return }
        // Pipelined: the script runs the next frame on its own queue while this encodes the last one,
        // so the main thread only uploads and encodes.
        let ready = readyFrame
        readyFrame = nil
        if !scriptBusy { runScriptFrame(link) }
        guard let frame = ready else { return }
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
            rtShadowValid = false
            fogValid = false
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
        let jitter = taa ? Self.halton(taaFrame) * SIMD2<Float>(2 / Float(color.width), 2 / Float(color.height)) : .zero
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
        if !is2DOnly, let rayScene, quality >= .balanced {
            #if os(macOS)
            rayScene.bendSwaying = quality >= .high
            #else
            // Static resident BLASes avoid 60+ bent-tree compute dispatches and ~28 BVH rebuilds/s
            // on mobile/tvOS GPUs; raster rendering in `scene` still applies full Metal wind sway.
            rayScene.bendSwaying = false
            #endif
            let focus = SIMD2<Float>(frameUniforms[0] + frameUniforms[12] * 140, frameUniforms[1] + frameUniforms[13] * 140)
            rayScene.update(command, slot: frameSlot,
                            terrain: terrainChunks.values.map { .init(buffer: $0.buffer, triangles: $0.vertices / 3, stride: 16) },
                            meshes: meshes.mapValues { .init(buffer: $0.buffer, triangles: $0.vertices / 3, stride: 20) },
                            dynamic: world.map { .init(buffer: $0, triangles: dynamicCount / 3, stride: 16) },
                            instances: instances, batches: batches, instanceCount: instanceCount,
                            focus: focus)
        }
        let traced = !is2DOnly && quality >= .balanced && rayScene?.top != nil
        let useScreenRTShadows = traced && allowRTShadows && quality >= .balanced && passOn("rtshadows") &&
            !shadowDebug && !pointDebug && rtShadowTracePipeline != nil && rtShadowFilterPipeline != nil &&
            rtShadowHistory.count == 2 && rtShadowFinal != nil
        // With RT shadows (screen-space or inline), both surface shadows and fog trace rtScene directly — skip shadow maps.
        let skipShadowMaps = is2DOnly || (traced && (rtShadows || useScreenRTShadows) && !shadowDebug && !pointDebug)
        if !skipShadowMaps && frameUniforms[108] > 0.5 {
            encodeShadowMap(command, point: false, uniforms: uniformBuffer, dynamicCount: dynamicCount,
                            casterCount: casterCount, batches: batches, instanceCount: instanceCount)
        }
        if !skipShadowMaps && frameUniforms[110] > 0.5 {
            encodeShadowMap(command, point: true, uniforms: uniformBuffer, dynamicCount: dynamicCount,
                            casterCount: casterCount, batches: batches, instanceCount: instanceCount)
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
        #if os(macOS)
        let maxShadowRays = Int(frame.num("shadowRays") ?? 4)
        #else
        // tvOS/iOS: 2 RT-shadowed point lights (matching caves), temporally accumulated by TAAU.
        let maxShadowRays = min(2, Int(frame.num("shadowRays") ?? 4))
        #endif
        frameUniforms[319] = (!useScreenRTShadows && traced && rtShadows) ? Float(Self.shadowRaysArg.map { min($0, Int(frame.num("shadowRays") ?? 4)) } ?? maxShadowRays) : 0
        // u[114].w: half-res depth-buffer RT shadow mask (0 = off, 1 = sun + light 0, 2 = sun + lights 0..1).
        frameUniforms[459] = useScreenRTShadows ? (quality >= .high ? 2 : 1) : 0
        let isolateShadow = shadowDebug || pointDebug || (passView != 0 && !raysView)
        let cutawayOn = frameUniforms[435] > 0.01
        // The shadows view tints the cut instead of removing it, so it keeps the discarding shader.
        cutawayPass = cutawayOn && passView == 10 ? 1 : 0
        let depthPrePassOn = useScreenRTShadows && !isolateShadow
        if !depthPrePassOn { rtShadowValid = false }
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
                if cutawayOn && cutawayPass == 0 {
                    preEncoder.setFragmentBuffer(uniformBuffer, offset: 0, index: 1)
                    preEncoder.setFragmentTexture(blueNoise ?? puddleTexture, index: 7)
                }
                let table = (cutawayOn && cutawayPass == 0) ? cutDepthOnlyPipelines : depthOnlyPipelines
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
            encodeRTShadows(command, depth: depth, prevDepth: depthTargets[(taaFrame + 1) & 1], uniforms: uniformBuffer)
        }
        let scene = MTLRenderPassDescriptor()
        scene.colorAttachments[0].texture = color
        scene.colorAttachments[0].loadAction = .clear
        scene.colorAttachments[0].storeAction = .store
        func linear(_ x: Float) -> Double { x <= 0.04045 ? Double(x / 12.92) : pow(Double((x + 0.055) / 1.055), 2.4) }
        scene.colorAttachments[0].clearColor = MTLClearColorMake(linear(frameUniforms[16]), linear(frameUniforms[17]), linear(frameUniforms[18]), 1)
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
        sceneEncoder.setFragmentTexture(gradeTexture ?? puddleTexture, index: 6)
        sceneEncoder.setFragmentTexture(blueNoise ?? puddleTexture, index: 7)
        sceneEncoder.setFragmentTexture(giFinal ?? puddleTexture, index: 8)
        sceneEncoder.setFragmentTexture(taa ? depthTargets[(taaFrame + 1) & 1] : shadowDepth, index: 9)
        sceneEncoder.setFragmentTexture(giHistory.first ?? puddleTexture, index: 10)
        sceneEncoder.setFragmentTexture(backdropTexture ?? puddleTexture, index: 11)
        sceneEncoder.setFragmentTexture(ssrOn ? history[(taaFrame + 1) & 1] : puddleTexture, index: 12)
        sceneEncoder.setFragmentTexture(rtShadowFinal ?? puddleTexture, index: 13)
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
            sceneEncoder.setRenderPipelineState(pick("nativeLandVertex", landPipeline))
            drawTerrain(sceneEncoder)
            if let world, dynamicCount > 0 {
                sceneEncoder.setRenderPipelineState(pick("nativeWorldVertex", worldPipeline))
                sceneEncoder.setVertexBuffer(world, offset: 0, index: 0)
                sceneEncoder.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: dynamicCount)
            }
            if let river, riverCount > 0 {
                sceneEncoder.setRenderPipelineState(pick("nativeRiverVertex", riverPipeline))
                sceneEncoder.setVertexBuffer(river, offset: 0, index: 0)
                sceneEncoder.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: 6, instanceCount: riverCount)
            }
            drawMeshBatches(sceneEncoder, pipeline: pick("nativeMeshVertex", meshPipeline), batches: batches, instanceCount: instanceCount)
            if includeGrass, let grass, let grassTemplate, grassCount > 0, grassTemplateCount > 0 {
                sceneEncoder.setRenderPipelineState(pick("nativeGrassVertex", grassPipeline))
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
                sceneEncoder.setRenderPipelineState(grassPipeline)
                sceneEncoder.setVertexBuffer(grass, offset: 0, index: 0)
                sceneEncoder.setVertexBuffer(grassTemplate, offset: 0, index: 2)
                sceneEncoder.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: grassTemplateCount, instanceCount: grassCount)
            }
        } else if cutawayOn && cutawayPass == 0 {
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

        let drawableStart = CACurrentMediaTime()
        guard let drawable = metalLayer.nextDrawable() else { return }
        let drawableWait = (CACurrentMediaTime() - drawableStart) * 1000
        pace.drawableWaits.append(drawableWait)
        // Waiting on a drawable at 120 Hz means the GPU queue is ahead of the display, so the next
        // tick is skipped to drain it. At 60 Hz that wait is ordinary vsync pacing; skipping a whole
        // 16.7 ms tick there halved the rate (60 FPS mode sat at 20-40 while uncapped ran 80-120).
        if !frameGenActive { fgHistory = false; fgShowReal = false }
        let fgOn = frameGenActive && taaActive && prepareFrameGen(input: depth, output: depth)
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
        let grainCell = Self.grainScreen ? -max(1, (Float(drawable.texture.height) / 720).rounded()) : Float(crisp)
        var finishSeed = SIMD4<Float>(frameUniforms[299], grainCell, dofOn ? focus.x : 0, dofOn ? focus.y : 0)
        encoder.setFragmentBytes(&finish, length: MemoryLayout<SIMD4<Float>>.size, index: 0)
        encoder.setFragmentBytes(&finishSeed, length: MemoryLayout<SIMD4<Float>>.size, index: 1)
        encoder.setFragmentBuffer(uniformBuffer, offset: 0, index: 2)
        encoder.setFragmentTexture(dofB ?? source, index: 1)
        encoder.setFragmentTexture(dofCoc ?? source, index: 2)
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
        if presentedCount == Self.captureFrame { encodeCapture(command, drawable.texture) }
        if captureView { encodeCapture(command, drawable.texture, name: "view-" + Self.passViews[passView]) }
        // At 60 each frame holds the screen for at least one 60 Hz period, so a 120 Hz panel can't
        // show some frames for 8 ms and others for 25 (even 60 on average, but it judders).
        #if targetEnvironment(simulator)
        presenter.present(drawable)
        #else
        if fgOn { presenter.present(drawable) } else if maxRate <= 60 { command.present(drawable, afterMinimumDuration: 1.0 / Double(maxRate)) } else { command.present(drawable) }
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
        command.addCompletedHandler { [weak self] buffer in
            let success = buffer.status == .completed
            let gpuMS = max(0, buffer.gpuEndTime - buffer.gpuStartTime) * 1000
            Task { @MainActor [weak self] in
                guard let self else { return }
                self.inFlight -= 1
                if success { self.countFrame(gpuMS: gpuMS) }
            }
        }
        gpuTimers?.finish(command, note: String(format: "cutaway %@ · %d lights · %d instances · %d dynamic tris · %d overlay quads · %@",
                                                cutawayPass == 1 ? "on" : "off", Int(frameUniforms[43]), instanceCount, dynamicCount / 3, overlayCount,
                                                frame.str("gpuNote") ?? ""))
        command.commit()
        if let genCommand {
            genCommand.addCompletedHandler { [weak self] buffer in
                let ms = max(0, buffer.gpuEndTime - buffer.gpuStartTime) * 1000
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
                  !png.isEmpty,
                  let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first else { return }
            try? png.write(to: docs.appendingPathComponent(name + ".png"))
            print("Captured \(name) (\(w)×\(h)), \(bad) non-finite pixels")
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
    private static func halton(_ frame: Int) -> SIMD2<Float> {
        func h(_ n: Int, _ b: Int) -> Float {
            var f: Float = 1, r: Float = 0, k = n
            while k > 0 { f /= Float(b); r += f * Float(k % b); k /= b }
            return r
        }
        let n = frame % 8 + 1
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
            + String(format: "\nMiss causes: CPU frame over %.1f ms %d · main thread late %d ticks · previous frame on GPU %d · drained %d · drawable wait p95 %.2f ms",
                     refresh * 1000, p.overBudget, p.missedTicks, p.busySkips, p.aheadSkips, pct(p.drawableWaits, 0.95))
            + String(format: "\nCPU frame (JS + upload + encode) p50 %.2f · p95 %.2f · p99 %.2f ms",
                     pct(p.cpuTimes, 0.5), pct(p.cpuTimes, 0.95), pct(p.cpuTimes, 0.99))
    }

    private func drawMeshBatches(_ encoder: MTLRenderCommandEncoder, pipeline: MTLRenderPipelineState,
                                 batches: [Int], instanceCount: Int) {
        guard let instances, instanceCount > 0, batches.count.isMultiple(of: 3) else { return }
        encoder.setRenderPipelineState(pipeline)
        for i in stride(from: 0, to: batches.count, by: 3) {
            let index = batches[i + 1], count = batches[i + 2]
            guard let mesh = meshes[batches[i]], index >= 0, count > 0,
                  index + count <= instanceCount else { continue }
            encoder.setVertexBuffer(mesh.buffer, offset: 0, index: 0)
            encoder.setVertexBuffer(instances, offset: index * 96, index: 2)
            encoder.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: mesh.vertices, instanceCount: count)
        }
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
        let descriptor = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: .r8Unorm, width: side, height: side, mipmapped: false)
        descriptor.usage = .shaderRead
        guard let texture = device.makeTexture(descriptor: descriptor) else { return }
        texture.replace(region: MTLRegionMake2D(0, 0, side, side), mipmapLevel: 0, withBytes: puddleBytes.contents(), bytesPerRow: side)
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

    /// Screen-space GI (nativeSSGI) into giTemp, then one edge-aware filter pass into giFinal.
    private func encodeSSGI(_ command: MTLCommandBuffer, scene: MTLTexture, depth: MTLTexture, prevDepth: MTLTexture,
                            uniforms: MTLBuffer) {
        guard let ssgiPipeline, let giFilterPipeline, let giTemp, let giFinal, let counts = giCount.first,
              let sceneMips = ssgiScene, sceneMips.width == scene.width, sceneMips.height == scene.height,
              let blit = command.makeBlitCommandEncoder() else { return }
        // A debug view draws itself into the scene target: keep gathering from the last lit frame,
        // or the GI view would show the bounce of its own grey picture.
        if passView == 0 {
            blit.copy(from: scene, sourceSlice: 0, sourceLevel: 0, to: sceneMips, destinationSlice: 0, destinationLevel: 0, sliceCount: 1, levelCount: 1)
            blit.generateMipmaps(for: sceneMips)
        }
        blit.endEncoding()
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
            var valid: Float = giValid ? 1 : 0
            e.setFragmentBytes(&valid, length: 4, index: 2)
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
    /// Bounce strength for screen-space GI; `--ssgi-gain N` (percent) to tune. At the WebGL scale
    /// (100) nearby colour (grass, bark) was lost under the sky light; 250 matches the traced GI.
    private static let ssgiGain = Float(argInt("--ssgi-gain") ?? 250) / 100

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
        march.setRenderPipelineState(fogPipeline)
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
        resolve.setFragmentTexture(shadowDepth, index: 3)
        resolve.setFragmentTexture(pointDepth, index: 4)
        resolve.setFragmentBuffer(uniforms, offset: 0, index: 1)
        if let rayScene, let top = rayScene.top, let materials = rayScene.materials {
            resolve.setFragmentAccelerationStructure(top, bufferIndex: 2)
            resolve.setFragmentBuffer(materials, offset: 0, index: 3)
            resolve.useResources(rayScene.resident, usage: .read, stages: .fragment)
        }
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
            } else if userMaxRate <= 60 && quality > .balanced && now - hotStepAt > 10 {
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
            } else if userMaxRate <= 60 && !thermalCap30 {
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
            c = raw == 4 ? 4 : raw == 2 ? 2 : 1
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
        let hadGI = rtGI
        quality = next
        if rtGI != hadGI, color != nil { rebuildTargets() }
    }

    private func countFrame(gpuMS: Double) {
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
        let genMs = p95(genTimes)
        genTimes.removeAll(keepingCapacity: true)
        let fgLine = !frameGenActive ? "" : String(format: " (%.0f real + %.0f generated%@ · interpolation P95 %.2f ms)", Double(fgReal) / span,
                                               Double(fgGenerated) / span, thermalCap60 ? " · warm" : "", genMs)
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
        let message = String(format: "Metal · %d×%d · %.1f scene fps%@\nP95 JS build %.2f · upload %.2f · GPU %.2f ms",
                             width, height, fps, fgLine, p95(recordTimes), p95(buildTimes), p95(gpuTimes))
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
        perf?([
            "fps": fps,
            "realFps": frameGenActive ? realFps : 0,
            "genFps": frameGenActive ? genFps : 0,
            "genMs": frameGenActive ? genMs : 0,
            "jsMs": p95(recordTimes),
            "uploadMs": p95(buildTimes),
            "gpuMs": p95(gpuTimes),
            "quality": quality.name,
            "thermal": ProcessInfo.processInfo.thermalState.rawValue,
            "rt": rayScene != nil && quality >= .balanced,
            "width": width,
            "height": height,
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
    private static func argString(_ flag: String) -> String? {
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
        return String(cString: name)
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
            let hadGI = rtGI
            applyQuality(q)
            if rtGI != hadGI, color != nil { rebuildTargets() }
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

    func sendKey(_ code: String, down: Bool) {
        script.call("key", [code, down])
    }

    func sendStick(_ x: Double, _ y: Double) {
        script.call("stick", [x, y])
    }

    func setController(_ connected: Bool) {
        script.call("setController", [connected ? "gamepad" : "none"])
    }

    func setControllerMode(_ mode: String) {
        script.call("setController", [mode])
    }

    /// Renders a synth SFX or ambience loop on the JS queue and returns `(sampleRate, Float32 PCM bytes)`.
    private nonisolated static func makeAudioScript(url: URL, ready: @escaping @MainActor @Sendable (NativeGameScript?) -> Void) {
        DispatchQueue.global(qos: .utility).async {
            guard let source = try? String(contentsOf: url, encoding: .utf8), let context = JSContext() else {
                DispatchQueue.main.async { ready(nil) }
                return
            }
            let now: @convention(block) () -> Double = { CACurrentMediaTime() * 1000 }
            context.setObject(now, forKeyedSubscript: "nativeClockMS" as NSString)
            context.evaluateScript("globalThis.performance = { now: nativeClockMS }")
            context.evaluateScript(source, withSourceURL: url)
            guard context.exception == nil, let game = context.objectForKeyedSubscript("nativeGame"), !game.isUndefined else {
                print("Audio script unavailable; sounds render on the game queue")
                DispatchQueue.main.async { ready(nil) }
                return
            }
            nonisolated(unsafe) let audio = NativeGameScript(context: context, game: game, label: "cairn.game.audio", qos: .utility)
            DispatchQueue.main.async { ready(audio) }
        }
    }

    func renderAudio(_ method: String, _ name: String, done: @escaping @MainActor @Sendable (Double, Data) -> Void) {
        if audioWaiting != nil {
            audioWaiting?.append((method, name, done))
            return
        }
        (audioScript ?? script).request(method, [name]) { data in
            guard let data, let rate = data.num("rate"), let bytes = data.bytes("pcm"), !bytes.isEmpty else { return }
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

    override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent?) { sendTouches(touches, kind: "down") }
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
            report?("Bench phase: \(name)")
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
        if let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first {
            try? text.write(to: docs.appendingPathComponent("bench.txt"), atomically: true, encoding: .utf8)
        }
    }

    private enum NativeGameError: Error { case unavailable, script(String) }

    static let shaders = """
    #include <metal_stdlib>
    using namespace metal;

    float3 nativeLinear(float3 rgb) {
        rgb = max(rgb, 0.0);
        return select(rgb / 12.92, pow((rgb + 0.055) / 1.055, float3(2.4)), rgb > 0.04045);
    }
    struct WorldOut {
        // Invariant: the cutaway's depth prepass and the shading pass must land on the same depth.
        float4 position [[position, invariant]];
        float3 world;
        float3 normal [[flat]];
        float4 material;
        float3 flags [[flat]];
        float z;
        // Unjittered clip x, y and view depth now, and last frame (camera and own motion).
        float3 cur;
        float3 prev;
    };
    float3 nativeViewClip(float3 p, float4 eye, float4 right, float4 up, float4 fwd) {
        float3 d = p - eye.xyz;
        return float3(dot(d, right.xyz) * eye.w, dot(d, up.xyz) * right.w, dot(d, fwd.xyz));
    }
    float3 nativeNowClip(float3 p, constant float4* u) { return nativeViewClip(p, u[0], u[1], u[2], u[3]); }
    float3 nativePrevClip(float3 p, constant float4* u) { return nativeViewClip(p, u[68], u[69], u[70], u[71]); }
    // Decode NativeGame.js motionCode(): how far the mover moved since last frame.
    float3 nativeMotion(float code, constant float4* u) {
        if (code < 0.5 || u[72].x < 0.5) return float3(0.0);
        uint c = uint(code) - 1u;
        return float3(c & 255u, (c >> 8) & 255u, (c >> 16) & 255u) * (16.0 / 254.0) - 8.0;
    }
    WorldOut nativeTriangle(uint id, const device float* vertices, constant float4* u, float land) {
        const device float* v = vertices + (id / 3) * 16;
        float3 a = float3(v[0], v[1], v[2]), b = float3(v[3], v[4], v[5]), c = float3(v[6], v[7], v[8]);
        float3 crossNormal = cross(b - a, c - a);
        float3 normal = crossNormal * rsqrt(max(dot(crossNormal, crossNormal), 1e-12));
        float3 p = id % 3 == 0 ? a : id % 3 == 1 ? b : c;
        float3 d = p - u[0].xyz;
        float z = dot(d, u[3].xyz);
        float n = u[2].w, f = u[3].w;
        return {float4(dot(d, u[1].xyz) * u[0].w + u[67].x * z, dot(d, u[2].xyz) * u[1].w + u[67].y * z, f * (z - n) / (f - n), z),
                p, normal, float4(float3(v[9], v[10], v[11]) / 255.0, v[12]), float3(v[13], v[14], land), z,
                nativeNowClip(p, u), nativePrevClip(p - (land > 0.5 ? float3(0.0) : nativeMotion(v[15], u)), u)};
    }
    vertex WorldOut nativeWorldVertex(uint id [[vertex_id]], const device float* vertices [[buffer(0)]],
                                       constant float4* u [[buffer(1)]]) {
        return nativeTriangle(id, vertices, u, 0.0);
    }
    vertex WorldOut nativeLandVertex(uint id [[vertex_id]], const device float* vertices [[buffer(0)]],
                                      constant float4* u [[buffer(1)]]) {
        return nativeTriangle(id, vertices, u, 1.0);
    }
    float3 nativePlace(float3 p, const device float4* transform) {
        float4 h = float4(p, 1.0);
        return float3(dot(h, transform[0]), dot(h, transform[1]), dot(h, transform[2]));
    }
    float3 nativeBentPlace(float3 local, float weight, const device float4* transform) {
        float3 world = nativePlace(local, transform);
        float4 sway = transform[4];
        float height = max(0.0, local.z) * sway.w;
        float w = weight < 0.0 ? height * height : weight;
        world += sway.xyz * w;
        if (sway.z != 0.0 && w > 0.0) world.z = max(transform[2].w + 0.1, world.z);
        return world;
    }
    float4 nativeShadowPosition(float3 p, constant float4* u) {
        float4 clip = float4x4(u[28], u[29], u[30], u[31]) * float4(p, 1.0);
        clip.z = (clip.z + clip.w) * 0.5;
        return clip;
    }
    vertex float4 nativeShadowWorld(uint id [[vertex_id]], const device float* vertices [[buffer(0)]],
                                     constant float4* u [[buffer(1)]]) {
        const device float* v = vertices + (id / 3) * 16;
        if (v[14] < 0.5) return float4(2, 2, 2, 1);
        const device float* p = v + (id % 3) * 3;
        return nativeShadowPosition(float3(p[0], p[1], p[2]), u);
    }
    vertex float4 nativeShadowCaster(uint id [[vertex_id]], const device packed_float3* vertices [[buffer(0)]],
                                      constant float4* u [[buffer(1)]]) {
        return nativeShadowPosition(float3(vertices[id]), u);
    }
    vertex float4 nativeShadowMesh(uint id [[vertex_id]], uint instance [[instance_id]],
                                    const device float* vertices [[buffer(0)]], constant float4* u [[buffer(1)]],
                                    const device float4* instances [[buffer(2)]]) {
        const device float4* transform = instances + instance * 6;
        if (transform[3].w < 0.5) return float4(2, 2, 2, 1);
        const device float* v = vertices + (id / 3) * 20;
        uint i = id % 3;
        const device float* p = v + i * 3;
        return nativeShadowPosition(nativeBentPlace(float3(p[0], p[1], p[2]), v[16 + i], transform), u);
    }
    float4 nativePointLight(constant float4* u) {
        return u[11 + (int(u[27].z) - 1) * 2];
    }
    float3 nativePointFace(float3 v, uint face) {
        switch (face) {
            case 0: return float3(v.y, v.z, v.x);
            case 1: return float3(-v.y, v.z, -v.x);
            case 2: return float3(-v.x, v.z, v.y);
            case 3: return float3(v.x, v.z, -v.y);
            case 4: return float3(v.x, v.y, -v.z);
            default: return float3(v.x, -v.y, v.z);
        }
    }
    struct PointShadowOut { float4 position [[position]]; float3 relative; };
    PointShadowOut nativePointPosition(float3 world, constant float4* u, uint face) {
        float4 light = nativePointLight(u);
        float3 relative = world - light.xyz;
        float3 axis = nativePointFace(relative, face);
        constexpr float nearClip = 3.0;
        return {float4(axis.xy, light.w * (axis.z - nearClip) / (light.w - nearClip), axis.z), relative};
    }
    vertex PointShadowOut nativePointWorld(uint id [[vertex_id]], const device float* vertices [[buffer(0)]],
                                           constant float4* u [[buffer(1)]], constant uint& face [[buffer(3)]]) {
        const device float* v = vertices + (id / 3) * 16;
        if (v[14] < 0.5) return {float4(2, 2, 2, 1), float3(0)};
        const device float* p = v + (id % 3) * 3;
        return nativePointPosition(float3(p[0], p[1], p[2]), u, face);
    }
    vertex PointShadowOut nativePointCaster(uint id [[vertex_id]], const device packed_float3* vertices [[buffer(0)]],
                                            constant float4* u [[buffer(1)]], constant uint& face [[buffer(3)]]) {
        return nativePointPosition(float3(vertices[id]), u, face);
    }
    vertex PointShadowOut nativePointMesh(uint id [[vertex_id]], uint instance [[instance_id]],
                                          const device float* vertices [[buffer(0)]], constant float4* u [[buffer(1)]],
                                          const device float4* instances [[buffer(2)]], constant uint& face [[buffer(3)]]) {
        const device float4* transform = instances + instance * 6;
        if (transform[3].w < 0.5) return {float4(2, 2, 2, 1), float3(0)};
        const device float* v = vertices + (id / 3) * 20;
        uint i = id % 3;
        const device float* p = v + i * 3;
        return nativePointPosition(nativeBentPlace(float3(p[0], p[1], p[2]), v[16 + i], transform), u, face);
    }
    struct PointDepthOut { float value [[depth(any)]]; };
    fragment PointDepthOut nativePointDepth(PointShadowOut in [[stage_in]],
                                            constant float4* u [[buffer(1)]]) {
        // Keep the fire ring from shadowing the whole camp.
        if (length(in.relative.xy) < u[8].w) discard_fragment();
        return {saturate(length(in.relative) / nativePointLight(u).w)};
    }
    vertex WorldOut nativeMeshVertex(uint id [[vertex_id]], uint instance [[instance_id]],
                                      const device float* vertices [[buffer(0)]], constant float4* u [[buffer(1)]],
                                      const device float4* instances [[buffer(2)]]) {
        const device float* v = vertices + (id / 3) * 20;
        const device float4* transform = instances + instance * 6;
        float3 a = nativePlace(float3(v[0], v[1], v[2]), transform);
        float3 b = nativePlace(float3(v[3], v[4], v[5]), transform);
        float3 c = nativePlace(float3(v[6], v[7], v[8]), transform);
        float3 originalNormal = cross(b - a, c - a);
        bool backface = dot(originalNormal, u[0].xyz - a) < 0.0;
        if (any(transform[4].xyz != float3(0.0))) {
            a = nativeBentPlace(float3(v[0], v[1], v[2]), v[16], transform);
            b = nativeBentPlace(float3(v[3], v[4], v[5]), v[17], transform);
            c = nativeBentPlace(float3(v[6], v[7], v[8]), v[18], transform);
        }
        float3 p = id % 3 == 0 ? a : id % 3 == 1 ? b : c;
        float3 normal = cross(b - a, c - a);
        normal *= rsqrt(max(dot(normal, normal), 1e-12));
        float3 d = p - u[0].xyz;
        float z = dot(d, u[3].xyz);
        float nearClip = u[2].w, farClip = u[3].w;
        float4 clip = float4(dot(d, u[1].xyz) * u[0].w + u[67].x * z, dot(d, u[2].xyz) * u[1].w + u[67].y * z,
                             farClip * (z - nearClip) / (farClip - nearClip), z);
        if (backface) clip = float4(2.0, 2.0, 2.0, 1.0);
        float4 style = transform[3];
        float emission = style.y < 0.0 ? v[12] : style.y;
        float tint = style.y < 0.0 && emission > 0.0 ? max(style.x, 1.15) : style.x;
        float3 color = saturate(float3(v[9], v[10], v[11]) * (tint / 255.0));
        bool waterMesh = transform[5].y > 0.5 && abs(normal.z) > 0.88;
        return {clip, p, normal, float4(color, waterMesh ? -1.0 : emission), float3(style.zw, 0.0), z,
                nativeNowClip(p, u), nativePrevClip(p - nativeMotion(transform[5].x, u), u)};
    }
    vertex WorldOut nativeRiverVertex(uint id [[vertex_id]], uint instance [[instance_id]],
                                       const device float4* cells [[buffer(0)]], constant float4* u [[buffer(1)]]) {
        constexpr float2 corners[6] = {float2(0,0), float2(1,0), float2(1,1),
                                        float2(0,0), float2(1,1), float2(0,1)};
        float4 cell = cells[instance * 2];
        float3 p = float3(cell.xy + corners[id] * cell.z, cell.w);
        float3 d = p - u[0].xyz;
        float z = dot(d, u[3].xyz);
        float n = u[2].w, f = u[3].w;
        return {float4(dot(d, u[1].xyz) * u[0].w + u[67].x * z, dot(d, u[2].xyz) * u[1].w + u[67].y * z, f * (z - n) / (f - n), z),
                p, float3(0,0,1), float4(cells[instance * 2 + 1].xyz, -1.0), float3(1.0,1.0,0.0), z,
                nativeNowClip(p, u), nativePrevClip(p, u)};
    }
    // u[80...87] = wake velocities (two per float4), u[88...90] = spot (pos + on, dir + cos, colour + range).
    float2 fogWakeVelocity(uint i, constant float4* u) {
        float4 pair = u[80 + i / 2];
        return (i & 1) ? pair.zw : pair.xy;
    }
    vertex WorldOut nativeGrassVertex(uint id [[vertex_id]], uint instance [[instance_id]],
                                       const device packed_float3* tufts [[buffer(0)]],
                                       constant float4* u [[buffer(1)]], const device float4* blades [[buffer(2)]]) {
        float3 origin = float3(tufts[instance * 2]);
        float3 style = float3(tufts[instance * 2 + 1]);
        float4 lod = u[65];
        float edgeFade = 1.0 - smoothstep(lod.z, lod.w, distance(origin.xy, lod.xy));
        if (edgeFade <= 0.001) return {float4(2,2,2,1), float3(0), float3(0,0,1), float4(0), float3(0), 0};
        float4 blade = blades[id];
        bool reed = style.z > 0.5 && style.z < 1.5;
        bool tall = style.z > 1.5;
        float4 focus = u[32];
        float nearHero = focus.z > 0.0 ? 1.0 - smoothstep(focus.z * 0.35, focus.z, distance(origin.xy, focus.xy)) : 0.0;
        float3 shape = reed ? float3(0.72, 0.72, 1.45) : tall ? float3(1.6, 1.6, mix(2.6, 0.9, nearHero)) : float3(1.0);
        float3 local = blade.xyz * shape * (style.x * edgeFade);
        float c = cos(style.y), s = sin(style.y);
        float3 p = origin + float3(c * local.x - s * local.y, s * local.x + c * local.y, local.z);
        if (blade.w > 0.0) {
            float time = u[5].w;
            float gust = 0.65 + 0.35 * sin(time * 1.9 + dot(origin.xy, float2(0.045, 0.032)));
            float flutter = 0.35 * sin(time * 3.4 + dot(origin.xy, float2(0.11, -0.09)));
            float2 sway = focus.w * float2(gust + flutter, 0.42 * (gust - flutter * 0.5));
            // Wakes (grass.ts): part the blades radially, push them along a mover's velocity,
            // and flatten them underfoot. u[49...64] = wakes, u[80...87] = their velocities.
            float dz = 0.0;
            for (uint w = 0; w < uint(u[48].w); w++) {
                float4 wk = u[49 + w];
                float2 d = origin.xy - wk.xy;
                float d2 = dot(d, d);
                if (d2 >= wk.z * wk.z) continue;
                float dist = sqrt(d2);
                float k = 1.0 - dist / max(wk.z, 1.0);
                float fk = k * k * wk.w;
                float2 dir = dist > 0.1 ? d / dist : float2(1.0, 0.0);
                sway += (dir * 6.8 + fogWakeVelocity(w, u) * 1.6) * fk;
                if (dist < 11.0) dz -= (1.0 - dist / 11.0) * 4.2 * wk.w;
            }
            p.xy += edgeFade * clamp(sway, -9.5, 9.5);
            p.z = max(origin.z + 0.25, p.z + clamp(dz, -5.0, 0.0) * blade.w * blade.w * edgeFade);
        }
        float3 root = reed ? float3(62,82,40) : tall ? float3(58,80,38) : float3(68,92,44);
        float3 tip = reed ? float3(138,146,74) : tall ? float3(156,164,82) : float3(134,168,78);
        float tint = 0.88 + 0.24 * fract(sin(dot(origin.xy, float2(12.9898, 78.233))) * 43758.5453);
        float3 color = mix(root, tip, blade.w) * (tint / 255.0);
        float3 normal = normalize(float3((p.xy - origin.xy) * 0.14, 1.0));
        float3 d = p - u[0].xyz;
        float z = dot(d, u[3].xyz);
        float n = u[2].w, f = u[3].w;
        return {float4(dot(d, u[1].xyz) * u[0].w + u[67].x * z, dot(d, u[2].xyz) * u[1].w + u[67].y * z, f * (z - n) / (f - n), z),
                p, normal, float4(color, 0.0), float3(1.0,1.0,0.0), z,
                nativeNowClip(p, u), nativePrevClip(p, u)};
    }
    float nativeSunVisibility(float3 world, float3 normal, constant float4* u, depth2d<float> shadowMap) {
        if (u[27].x < 0.5) return 1.0;
        float3 p = nativeShadowPosition(world + normal * 1.15, u).xyz;
        float2 uv = p.xy * float2(0.5, -0.5) + 0.5;
        float edge = min(min(uv.x, 1.0 - uv.x), min(uv.y, 1.0 - uv.y));
        if (edge <= 0.01 || p.z <= 0.0 || p.z >= 1.0) return 1.0;
        constexpr sampler depthCompare(filter::linear, address::clamp_to_edge, compare_func::less_equal);
        float2 step = 1.5 / float2(shadowMap.get_width(), shadowMap.get_height());
        float z = p.z - 0.0028;
        float vis = shadowMap.sample_compare(depthCompare, uv, z);
        vis += shadowMap.sample_compare(depthCompare, uv + float2(step.x, 0.0), z);
        vis += shadowMap.sample_compare(depthCompare, uv - float2(step.x, 0.0), z);
        vis += shadowMap.sample_compare(depthCompare, uv + float2(0.0, step.y), z);
        vis += shadowMap.sample_compare(depthCompare, uv - float2(0.0, step.y), z);
        return mix(1.0, vis * 0.2, smoothstep(0.01, 0.10, edge));
    }
    uint nativePointFaceIndex(float3 relative) {
        float3 a = abs(relative);
        if (a.z >= max(a.x, a.y)) return relative.z < 0.0 ? 4 : 5;
        if (a.x >= a.y) return relative.x >= 0.0 ? 0 : 1;
        return relative.y >= 0.0 ? 2 : 3;
    }
    float nativePointVisibility(float3 world, float3 normal, float4 light, depth2d<float> pointMap) {
        float3 relative = world - light.xyz;
        float r = length(relative);
        if (r <= 6.0 || r >= light.w) return 1.0;
        float texel = 1.0 / float(pointMap.get_height());
        // The filter covers more world space farther from the light.
        float footprint = 2.0 * r * texel;
        float3 biased = relative + normal * (0.65 + footprint);
        uint face = nativePointFaceIndex(biased);
        float3 axis = nativePointFace(biased, face);
        float2 uv = axis.xy / axis.z * float2(0.5, -0.5) + 0.5;
        constexpr sampler depthCompare(filter::linear, address::clamp_to_edge, compare_func::less_equal);
        constexpr float2 offsets[5] = {float2(0), float2(1,0), float2(-1,0), float2(0,1), float2(0,-1)};
        float compareDepth = (length(biased) - 1.25 - footprint) / light.w;
        float visibility = 0.0;
        for (uint i = 0; i < 5; i++) {
            float2 tap = clamp(uv + offsets[i] * 1.25 * texel, texel, 1.0 - texel);
            visibility += pointMap.sample_compare(depthCompare, float2((float(face) + tap.x) / 6.0, tap.y), compareDepth);
        }
        return visibility * 0.2;
    }
    // As landShelter (puddle.ts): 1..120 in the puddle map is rain shelter (tree crowns, tent, fires).
    float nativeLandShelter(float2 world, float3 wet, texture2d<float> map) {
        if (wet.y <= 0.0) return 0.0;
        int2 cell = int2(floor((world + wet.z) * (wet.y / (2.0 * wet.z))));
        if (any(cell < 0) || any(cell >= int(wet.y))) return 0.0;
        float v = map.read(uint2(cell)).r;
        return v > 0.0 && v < 0.5 ? saturate(v * (255.0 / 120.0)) : 0.0;
    }
    // As rainRings (puddle.ts): a drop per 3-unit cell now and then, its ring spreading over ~1 s.
    float2 nativeRainRings(float2 world, float time, float rain) {
        if (rain <= 0.01) return 0.0;
        float2 g = world / 3.0;
        float2 first = floor(g - 0.5);
        float2 slope = 0.0;
        for (int i = 0; i < 4; i++) {
            float2 c = first + float2(float(i & 1), float(i >> 1));
            float h = fract(sin(dot(c, float2(127.1, 311.7))) * 43758.5453);
            float h2 = fract(sin(dot(c, float2(269.5, 183.3))) * 43758.5453);
            float life = time * 1.1 + h * 7.0;
            float ph = fract(life);
            if (fract(sin(floor(life) * 12.9898 + h2 * 78.233) * 43758.5453) > rain * 0.85) continue;
            float2 d = world - (c + 0.25 + 0.5 * float2(h, h2)) * 3.0;
            float r = length(d);
            float x = (r - ph * 1.8) / 0.32;
            float w = exp(-x * x) * (1.0 - ph) * (1.0 - ph);
            slope += (r > 0.001 ? d / r : float2(0.0)) * (w * sin(x * 2.4) * 0.55);
        }
        return slope;
    }
    // As skyRainbow (sky.ts), on 0..255 colours.
    float3 nativeRainbow(float3 ray, float3 sunDir, float k) {
        if (k <= 0.0 || ray.z <= 0.0 || sunDir.z <= 0.02) return 0.0;
        float a = acos(clamp(dot(ray, -sunDir), -1.0, 1.0));
        float x = (a - 0.695) / 0.04;
        float3 band = saturate(float3(1.0 - abs(x - 0.85) * 2.2, 1.0 - abs(x - 0.45) * 2.2, 1.0 - abs(x - 0.05) * 2.2));
        float inside = smoothstep(0.0, -1.5, x) * smoothstep(-8.0, -1.5, x) * 0.12;
        float fade = smoothstep(0.0, 0.06, ray.z) * (1.0 - smoothstep(0.35, 0.75, ray.z));
        return (band * float3(255.0, 225.0, 255.0) * 0.32 + inside * 255.0) * fade * k;
    }
    // As PUDDLE_GLSL: level is the puddle level (u[109].x), deeper marks fill first.
    float nativePuddleCellFill(float fill, float mark) {
        float depth = saturate((mark - 0.55) / 0.45);
        return saturate((fill - (1.0 - depth) * 0.55) / 0.45);
    }
    float nativePuddleMask(float2 world, float3 wet, float level, texture2d<float> map) {
        if (level <= 0.12) return 0.0;
        float2 grid = (world + wet.z) * (wet.y / (2.0 * wet.z));
        if (any(grid < 0.0) || any(grid >= wet.y)) return 0.0;
        float fill = smoothstep(0.12, 0.95, level);
        int2 first = int2(floor(grid - 0.5));
        float closest = -1.0;
        float second = -1.0;
        float strength = 0.0;
        for (int i = 0; i < 4; i++) {
            int2 cell = first + int2(i & 1, i >> 1);
            if (any(cell < 0) || any(cell >= int(wet.y))) continue;
            float mark = map.read(uint2(cell)).r;
            if (mark < 0.5) continue;
            float2 offset = (grid - (float2(cell) + 0.5)) * float2(1.0, 1.10);
            float d = length(offset);
            float cf = nativePuddleCellFill(fill, mark);
            if (cf <= 0.0) continue;
            float radius = mix(0.12, 0.45, cf) * mix(0.84, 1.0, mark);
            float margin = radius - d;
            second = max(second, min(margin, closest));
            closest = max(closest, margin);
            strength = max(strength, mark * sqrt(cf) * (1.0 - smoothstep(0.48, 0.78, d)));
        }
        float blend = 0.52 * fill * fill;
        float overlap = max(blend - (closest - second), 0.0);
        float joined = closest + overlap * overlap / max(4.0 * blend, 0.001);
        return strength * smoothstep(-0.065, 0.0, joined);
    }
    // The game's colour grade, as enh-port.ts: per channel on 0-255 (or 0-511) steps,
    // saturation first, with lit energy above white kept as headroom.
    // The sky as SKY_DOME_GLSL and ENH_SKY_FS (sky.ts), colours 0..255 like the sky uniforms.
    float skyHash(float2 p) {
        p = fract(p * float2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
    }
    float skyNoise(float2 p) {
        float2 i = floor(p), f = fract(p);
        float2 w = f * f * (3.0 - 2.0 * f);
        return mix(mix(skyHash(i), skyHash(i + float2(1.0, 0.0)), w.x),
                   mix(skyHash(i + float2(0.0, 1.0)), skyHash(i + float2(1.0, 1.0)), w.x), w.y);
    }
    float skyFbm(float2 p) {
        float v = 0.0, a = 0.5;
        for (int i = 0; i < 4; i++) {
            v += skyNoise(p) * a;
            p = p * 2.03 + float2(17.1, 9.2);
            a *= 0.5;
        }
        return v;
    }
    float3 skyStars(float3 d, float3 top, float time, float cell) {
        float topLuma = dot(top, float3(0.299, 0.587, 0.114));
        if (topLuma >= 58.0 || d.z <= 0.04) return float3(0.0);
        // Chunky pixel stars: one in about eight cells of 8 screen pixels holds a star, placed
        // anywhere in its cell. Most are 2-pixel squares; one in four is a sparkle (a square
        // with a cross whose arms pulse as it twinkles). Water mirrors them as it mirrors the sky.
        float size = cell * 8.0;
        float3 g = d / size;
        float3 c = floor(g);
        float r = fract(sin(dot(c, float3(12.9898, 78.233, 37.719))) * 43758.5453);
        if (r <= 0.88) return float3(0.0);
        // Measure across the two axes the direction is least aligned with, in cell units.
        float3 a = abs(d);
        float3 f = fract(g) - 0.5;
        float2 q = a.z >= a.x && a.z >= a.y ? f.xy : a.x >= a.y ? f.yz : f.xz;
        float2 jit = float2(fract(r * 91.7), fract(r * 37.3)) * 0.4 - 0.2;
        // In pixels from the star's centre, snapped so its edges land on pixels.
        float2 px = floor((q - jit) * 8.0 + 0.5);
        float2 ap = abs(px);
        float tw = 0.55 + 0.45 * sin(time * 2.4 + r * 628.0);
        bool sparkle = r > 0.97;
        float k = 0.0;
        if (max(ap.x, ap.y) <= (sparkle ? 1.0 : 0.0)) k = sparkle ? 1.0 : 0.75;
        else if (sparkle && min(ap.x, ap.y) == 0.0 && max(ap.x, ap.y) <= 1.0 + floor(tw * 2.5)) k = 0.6;
        if (k == 0.0) return float3(0.0);
        float fade = smoothstep(0.04, 0.35, d.z) * clamp((58.0 - topLuma) / 38.0, 0.0, 1.0);
        return float3(195.0, 215.0, 255.0) * (k * (sparkle ? 1.0 : tw) * fade);
    }
    float skyLow(float3 sunDir) {
        return smoothstep(-0.22, 0.0, sunDir.z) * (1.0 - smoothstep(0.08, 0.5, sunDir.z));
    }
    float skyMoonK(float3 sunCol) {
        return clamp((0.3 - dot(sunCol, float3(0.299, 0.587, 0.114))) / 0.2, 0.0, 1.0);
    }
    float3 skyTint(float moonK) { return mix(float3(1.0, 0.42, 0.16), float3(0.55, 0.66, 0.95), moonK); }
    float3 skyScatter(float3 d, float3 sunDir, float3 sunCol) {
        float lum = dot(sunCol, float3(0.299, 0.587, 0.114));
        if (lum < 0.02) return float3(0.0);
        float moonK = skyMoonK(sunCol);
        float low = skyLow(sunDir);
        float3 tint = skyTint(moonK);
        float mu = max(dot(d, sunDir), 0.0);
        float mie = pow(mu, mix(12.0, 4.5, low)) * (0.35 + 0.4 * low) + pow(mu, 96.0) * 0.85;
        float3 glowCol = mix(sunCol, tint * max(lum, 0.12) * 1.5, low * (1.0 - 0.5 * moonK));
        float3 col = glowCol * (mie * 90.0);
        float band = pow(1.0 - clamp(d.z, 0.0, 1.0), 7.0);
        float hl = length(d.xy), sl = length(sunDir.xy);
        float az = hl > 1e-4 && sl > 1e-4 ? dot(d.xy / hl, sunDir.xy / sl) * 0.5 + 0.5 : 0.5;
        col += tint * 255.0 * band * low * (0.12 + 0.55 * az * az) * mix(1.0, 0.3, moonK);
        return col;
    }
    float4 skyClouds(float3 d, float3 top, float3 hor, float3 sunDir, float3 sunCol, float time, float cover) {
        if (cover <= 0.001 || d.z <= 0.02) return float4(0.0);
        float2 p = d.xy / (d.z + 0.08) * 3.2 + float2(time * 0.022, time * 0.009);
        float n = skyFbm(p);
        // Pixel-art clouds: crisper edges than a soft fade, coverage in three steps (wisp, half,
        // solid) and light in three bands (shade, mid, sunlit), so they read as drawn shapes.
        float edge = 1.0 - cover * 0.7;
        float a = smoothstep(edge - 0.03, edge + 0.09, n) * smoothstep(0.02, 0.16, d.z);
        a = floor(a * 3.0 + 0.35) / 3.0;
        if (a <= 0.001) return float4(0.0);
        float lit = clamp((n - skyFbm(p + sunDir.xy * 0.18)) * 4.0 + 0.5, 0.0, 1.0);
        lit = floor(lit * 2.99) / 2.0;
        float day = clamp(dot(top, float3(0.299, 0.587, 0.114)) / 140.0, 0.0, 1.0);
        float3 base = mix(hor, top, 0.25) * mix(0.62, 1.0, day) + float3(70.0) * day;
        float3 sun = sunCol * 255.0 * (0.18 + 0.32 * lit) * mix(0.4, 1.0, day);
        float moonK = skyMoonK(sunCol);
        float low = skyLow(sunDir);
        float toward = max(dot(normalize(d), sunDir), 0.0);
        float3 under = skyTint(moonK) * 255.0 * low * (0.18 + 0.4 * lit) * (0.5 + 0.5 * toward) * mix(1.0, 0.25, moonK);
        float storm = smoothstep(0.55, 1.0, cover);
        // Thick middles darken a step, like a cloud's shaded belly.
        float belly = step(edge + 0.22, n) * 0.12;
        float3 col = (base + sun + under * (1.0 - 0.6 * storm)) * (1.0 - 0.38 * storm) * (1.0 - belly);
        col = mix(col, float3(dot(col, float3(0.333))), 0.35 * storm);
        return float4(col, a * mix(0.85, 0.97, storm));
    }
    // Hardware ray tracing (NativeRayScene.swift): reflections and foam on water and wet ground.
    // u[78] = (on, water foam, 0, 0).
    kernel void nativeExtractPositions(const device float* records [[buffer(0)]], device float* out [[buffer(1)]],
                                       constant uint2& p [[buffer(2)]], uint i [[thread_position_in_grid]]) {
        if (i >= p.y) return;
        const device float* v = records + i * p.x;
        for (uint k = 0; k < 9; k++) out[i * 9 + k] = v[k];
    }
    // A swaying instance's triangles bent as its vertex shader bends them, in world space.
    kernel void nativeExtractBent(const device float* records [[buffer(0)]], device float* out [[buffer(1)]],
                                  constant uint2& p [[buffer(2)]], const device float4* transform [[buffer(3)]],
                                  uint i [[thread_position_in_grid]]) {
        if (i >= p.y) return;
        const device float* v = records + i * p.x;
        for (uint k = 0; k < 3; k++) {
            float3 w = nativeBentPlace(float3(v[k * 3], v[k * 3 + 1], v[k * 3 + 2]), v[16 + k], transform);
            out[i * 9 + k * 3] = w.x; out[i * 9 + k * 3 + 1] = w.y; out[i * 9 + k * 3 + 2] = w.z;
        }
    }
    // Northern lights (u[109].z, snowy nights): two curtains hanging low over the sky. Each
    // has a sharp green hem that wanders round the horizon, fading upward into violet, and is
    // streaked with vertical rays that drift. Sampled on a 3-pixel grid of azimuth and height
    // and lit in four steps, so it reads as pixel art; only on a dark sky.
    float3 nativeAurora(float3 d, float3 top, float time, float k, float cell) {
        if (k <= 0.001 || d.z <= 0.02) return float3(0.0);
        float dark = clamp((70.0 - dot(top, float3(0.299, 0.587, 0.114))) / 40.0, 0.0, 1.0);
        if (dark <= 0.0) return float3(0.0);
        float step3 = cell * 3.0;
        float el = floor(d.z / step3) * step3;
        float az = atan2(d.y, d.x);
        float azStep = step3 / max(length(d.xy), 0.2);
        az = floor(az / azStep) * azStep;
        float3 col = 0.0;
        for (int b = 0; b < 2; b++) {
            float off = float(b) * 2.1;
            float hem = 0.09 + 0.07 * float(b) + 0.05 * sin(az * 2.0 + time * 0.07 + off) + 0.025 * sin(az * 5.0 - time * 0.12 + off);
            float span = pow(0.5 + 0.5 * sin(az * 1.0 + off * 1.7 + time * 0.02), 2.0);
            float above = el - hem;
            float curtain = above >= 0.0 ? exp(-above / 0.16) : exp(-above * above / 0.0003);
            float ray1 = 0.5 + 0.5 * sin(az * 120.0 + skyNoise(float2(az * 9.0 + off, time * 0.25)) * 9.0);
            float ray2 = 0.5 + 0.5 * sin(az * 47.0 - time * 0.4 + off);
            float rays = 0.5 + 0.5 * ray1 * (0.5 + 0.5 * ray2);
            float light = curtain * rays * span * (0.7 + 0.3 * sin(time * 0.5 + az * 3.0 + off));
            light = floor(min(light * 1.3, 1.0) * 4.0 + 0.25) / 4.0;
            float3 tint = mix(float3(80.0, 255.0, 160.0), float3(170.0, 90.0, 255.0), smoothstep(0.04, 0.28, max(above, 0.0)));
            col += tint * light;
        }
        return col * (k * dark * 0.6);
    }
    // Everything in the sky over its base gradient `col` (0..255), seen along `ray`: stars,
    // scattering, the sun or moon disc, clouds and the rainbow. `cell` is the size of one pixel
    // in direction units (the stars' grid and the moon's mottling). The screen sky and every
    // reflection (rtSky) go through this, so water mirrors what is overhead. `glow` is the
    // headroom over white that the bloom picks up.
    float3 nativeSkyDetail(float3 col, float3 ray, float cell, constant float4* u, thread float3& glow) {
        float3 top = u[75].xyz, hor = u[76].xyz;
        float time = u[5].w;
        float3 sunDir = u[7].xyz, sunCol = u[8].xyz;
        float sunLuma = dot(sunCol, float3(0.299, 0.587, 0.114));
        float sd = max(dot(ray, sunDir), 0.0);
        col += skyStars(ray, top, time, cell);
        float3 aurora = nativeAurora(ray, top, time, u[109].z, cell);
        col += aurora;
        glow += aurora * (0.35 / 255.0);
        col += skyScatter(ray, sunDir, sunCol);
        if (sunLuma > 0.08) glow += sunCol * (pow(sd, 48.0) * 0.45);
        // The sun by day, the moon by night.
        float moonK = clamp((0.3 - sunLuma) / 0.2, 0.0, 1.0);
        float cosR = mix(0.99939, 0.99896, moonK);
        if (sd > cosR) {
            float3 disc = mix(float3(255.0, 252.0, 240.0), float3(232.0, 238.0, 248.0), moonK);
            if (moonK > 0.01) {
                // Mottled in 4-pixel blocks across the disc's face.
                float3 t1 = normalize(cross(sunDir, abs(sunDir.z) < 0.9 ? float3(0.0, 0.0, 1.0) : float3(1.0, 0.0, 0.0)));
                float3 t2 = cross(sunDir, t1);
                float2 q = floor(float2(dot(ray, t1), dot(ray, t2)) / (cell * 4.0)) + 7.0;
                if (fract(sin(dot(q, float2(12.9898, 78.233))) * 43758.5453) > 0.55) disc *= 0.86;
            }
            float limbU = clamp((sd - cosR) / max(1.0 - cosR, 0.0001), 0.0, 1.0);
            float limb = limbU * limbU * (3.0 - 2.0 * limbU);
            col = mix(col, disc, limb);
            glow += disc / 255.0 * (limb * (0.9 - moonK * 0.45));
        }
        float4 cloud = skyClouds(ray, top, hor, sunDir, sunCol, time, u[77].x);
        col = mix(col, cloud.rgb, cloud.a);
        glow *= 1.0 - cloud.a;
        col += nativeRainbow(ray, sunDir, u[77].y) * (1.0 - 0.5 * cloud.a);
        return col;
    }
    // The sky a reflection or GI ray sees, 0..1 sRGB. With `glow` it gets the full sky, sun and
    // moon included; the GI and sky-light callers use the overload without them, so a ray that
    // happens to hit the sun's disc doesn't light the ground like a lamp.
    float3 rtSky(float3 d, constant float4* u, thread float3& glow) {
        if (u[77].z < 0.5) return u[4].xyz;
        float3 top = u[75].xyz, hor = u[76].xyz;
        float3 col = mix(hor, top, smoothstep(0.0, 0.6, d.z));
        // About the screen's pixel size, so stars and the moon's face read as they do overhead.
        col = nativeSkyDetail(col, d, 2.0 / max(u[0].w * u[9].z * 0.5, 1.0), u, glow);
        return saturate(col / 255.0);
    }
    float3 rtSky(float3 d, constant float4* u) {
        if (u[77].z < 0.5) return u[4].xyz;
        float3 top = u[75].xyz, hor = u[76].xyz;
        float3 col = mix(hor, top, smoothstep(0.0, 0.6, d.z)) + skyScatter(d, u[7].xyz, u[8].xyz);
        float4 cloud = skyClouds(d, top, hor, u[7].xyz, u[8].xyz, u[5].w, u[77].x);
        return saturate(mix(col, cloud.rgb, cloud.a) / 255.0);
    }
    inline float4 nativeLightPos(int i, constant float4* u) { return i < 8 ? u[11 + i * 2] : u[92 + (i - 8) * 2]; }
    inline float4 nativeLightCol(int i, constant float4* u) { return i < 8 ? u[12 + i * 2] : u[93 + (i - 8) * 2]; }
    #if NATIVE_RT
    using namespace metal::raytracing;
    struct RTMaterial { float4 rows[3]; const device float* records; uint stride; uint kind; float4 style; };
    struct RTHit { bool hit; float t; float3 p; float3 n; float3 color; float emission; float sunK; bool lit; bool sway; bool back; };
    // Shadow rays: any hit will do, so the traversal stops at the first one and nothing is shaded.
    bool rtOccluded(float3 o, float3 d, float tMax, instance_acceleration_structure scene) {
        ray r(o, d, 0.02, tMax);
        intersector<triangle_data, instancing> isect;
        isect.assume_geometry_type(geometry_type::triangle);
        isect.force_opacity(forced_opacity::opaque);
        isect.accept_any_intersection(true);
        return isect.intersect(r, scene).type == intersection_type::triangle;
    }
    RTHit rtCast(float3 o, float3 d, float tMax, instance_acceleration_structure scene,
                 const device RTMaterial* materials) {
        ray r(o, d, 0.02, tMax);
        intersector<triangle_data, instancing> isect;
        isect.assume_geometry_type(geometry_type::triangle);
        isect.force_opacity(forced_opacity::opaque);
        auto h = isect.intersect(r, scene);
        RTHit out;
        out.hit = h.type == intersection_type::triangle;
        if (!out.hit) return out;
        const device RTMaterial& m = materials[h.instance_id + h.geometry_id];
        const device float* v = m.records + h.primitive_id * m.stride;
        float3 a = float3(dot(float4(v[0], v[1], v[2], 1.0), m.rows[0]), dot(float4(v[0], v[1], v[2], 1.0), m.rows[1]), dot(float4(v[0], v[1], v[2], 1.0), m.rows[2]));
        float3 b = float3(dot(float4(v[3], v[4], v[5], 1.0), m.rows[0]), dot(float4(v[3], v[4], v[5], 1.0), m.rows[1]), dot(float4(v[3], v[4], v[5], 1.0), m.rows[2]));
        float3 c = float3(dot(float4(v[6], v[7], v[8], 1.0), m.rows[0]), dot(float4(v[6], v[7], v[8], 1.0), m.rows[1]), dot(float4(v[6], v[7], v[8], 1.0), m.rows[2]));
        float3 n = cross(b - a, c - a);
        n *= rsqrt(max(dot(n, n), 1e-12));
        out.back = dot(n, d) > 0.0;
        out.n = out.back ? -n : n;
        out.t = h.distance;
        out.p = o + d * h.distance;
        out.sway = m.kind == 2;
        if (m.kind >= 1) {
            float emission = m.style.y < 0.0 ? v[12] : m.style.y;
            float tint = m.style.y < 0.0 && emission > 0.0 ? max(m.style.x, 1.15) : m.style.x;
            out.color = saturate(float3(v[9], v[10], v[11]) * (tint / 255.0));
            out.emission = emission;
            out.sunK = m.style.z;
            out.lit = m.style.w > 0.5;
        } else {
            out.color = float3(v[9], v[10], v[11]) / 255.0;
            out.emission = v[12];
            out.sunK = v[13];
            out.lit = v[14] > 0.5;
        }
        return out;
    }
    // The hit lit as the world shader lights it, without its shadows (rtShade: then fogged by its view depth).
    float3 rtLit(RTHit h, constant float4* u) {
        float3 light = float3(1.0);
        if (h.lit) {
            light = mix(u[6].xyz, u[5].xyz, h.n.z * 0.5 + 0.5);
            light += u[8].xyz * max(dot(h.n, u[7].xyz), 0.0) * h.sunK;
            for (int i = 0; i < int(u[10].w); i++) {
                float4 p = nativeLightPos(i, u), c = nativeLightCol(i, u);
                float3 delta = p.xyz - h.p;
                float d = length(delta);
                float reach = saturate(1.0 - d / max(p.w, 0.01));
                float face = 0.45 + 0.55 * max(0.0, dot(delta / max(d, 0.01), h.n));
                light += c.xyz * (c.w * reach * reach * face);
            }
        }
        return h.color * (light + max(0.0, h.emission));
    }
    // Bounce light for traced GI: point lights (fire, lantern, torches) count `pointGain` times, and the
    // surface's colour is pushed further from grey so what it bounces is tinted by what it is.
    // How far round a point light its flame's glowing cubes reach.
    constant float RT_FLAME_R = 3.0;
    bool rtNearLight(float3 q, constant float4* u) {
        for (int i = 0; i < int(u[10].w); i++) {
            if (distance(nativeLightPos(i, u).xyz, q) < RT_FLAME_R + 1.0) return true;
        }
        return false;
    }
    // How likely the light-aimed GI ray picks light i from q: brightness over distance², 0 out of reach.
    float rtLightWeight(int i, float3 q, constant float4* u) {
        float4 lp = nativeLightPos(i, u), c = nativeLightCol(i, u);
        float d2 = max(distance_squared(lp.xyz, q), 1.0);
        if (d2 > lp.w * lp.w) return 0.0;
        return max(0.0, c.w) * dot(c.xyz, float3(0.299, 0.587, 0.114)) / d2;
    }
    float3 rtBounce(RTHit h, constant float4* u, float pointGain, bool skipGlow = false) {
        float3 light = float3(1.0);
        if (h.lit) {
            light = mix(u[6].xyz, u[5].xyz, h.n.z * 0.5 + 0.5);
            light += u[8].xyz * max(dot(h.n, u[7].xyz), 0.0) * h.sunK;
            for (int i = 0; i < int(u[10].w); i++) {
                float4 p = nativeLightPos(i, u), c = nativeLightCol(i, u);
                float3 delta = p.xyz - h.p;
                float d = length(delta);
                float reach = saturate(1.0 - d / max(p.w, 0.01));
                float face = 0.45 + 0.55 * max(0.0, dot(delta / max(d, 0.01), h.n));
                light += c.xyz * (c.w * reach * reach * face * pointGain);
            }
        }
        float l = dot(h.color, float3(0.299, 0.587, 0.114));
        float3 tint = max(l + (h.color - l) * 1.6, 0.0);
        // Glowing cubes (flames, embers, lit windows) are far brighter than the walls they light:
        // in GI their glow counts several times over, more in the dark.
        float emit = skipGlow ? 0.0 : max(0.0, h.emission) * (1.0 + 2.0 * pointGain);
        return tint * (light + emit);
    }
    // GI probe grid (a light DDGI): PROBE_N × PROBE_N × PROBE_NZ probes round the hero, each an ambient
    // cube (six directions) of incoming light, kept in a toroidal texture so the grid scrolls without
    // copying. Texel (face + 6·(x mod N), (y mod N) + N·(z mod NZ)); faces 0…2 carry the probe's world
    // cell in alpha (a stale texel is one whose cell differs), face 3's alpha is 0 for a probe in rock.
    // grid[0] = (origin cell x, y, z, spacing), grid[1] = (vertical spacing, frame, on, 0).
    constant int PROBE_N = 24;
    constant int PROBE_NZ = 6;
    uint2 probeTexel(int3 cell, int face) {
        int3 m = int3(((cell.x % PROBE_N) + PROBE_N) % PROBE_N, ((cell.y % PROBE_N) + PROBE_N) % PROBE_N,
                      ((cell.z % PROBE_NZ) + PROBE_NZ) % PROBE_NZ);
        return uint2(face + 6 * m.x, m.y + PROBE_N * m.z);
    }
    float3 probeCellPos(int3 cell, constant float4* grid) {
        return float3(float(cell.x) * grid[0].w, float(cell.y) * grid[0].w, float(cell.z) * grid[1].x);
    }
    bool probeLive(texture2d<float> probes, int3 cell) {
        float4 a = probes.read(probeTexel(cell, 0)), b = probes.read(probeTexel(cell, 1));
        float4 c = probes.read(probeTexel(cell, 2)), d = probes.read(probeTexel(cell, 3));
        return a.a == float(cell.x & 2047) && b.a == float(cell.y & 2047) && c.a == float(cell.z & 2047) && d.a > 0.5;
    }
    float3 probeEval(texture2d<float> probes, int3 cell, float3 n) {
        float3 n2 = n * n;
        return n2.x * probes.read(probeTexel(cell, n.x >= 0.0 ? 0 : 1)).rgb
             + n2.y * probes.read(probeTexel(cell, n.y >= 0.0 ? 2 : 3)).rgb
             + n2.z * probes.read(probeTexel(cell, n.z >= 0.0 ? 4 : 5)).rgb;
    }
    // Light arriving at q (normal n) from the eight probes round it: trilinear, leaning away from
    // probes behind the surface, skipping stale probes and probes in rock. 0 off the grid.
    float3 probeIrradiance(texture2d<float> probes, constant float4* grid, float3 q, float3 n) {
        if (grid[1].z < 0.5) return 0.0;
        float3 g = float3(q.x / grid[0].w, q.y / grid[0].w, q.z / grid[1].x);
        int3 base = int3(floor(g));
        float3 f = g - float3(base);
        int3 lo = int3(grid[0].xyz);
        float3 sum = 0.0;
        float wSum = 0.0;
        for (int i = 0; i < 8; i++) {
            int3 o = int3(i & 1, (i >> 1) & 1, i >> 2);
            int3 cell = base + o;
            int3 local = cell - lo;
            if (any(local < 0) || local.x >= PROBE_N || local.y >= PROBE_N || local.z >= PROBE_NZ) continue;
            if (!probeLive(probes, cell)) continue;
            float3 tri = mix(1.0 - f, f, float3(o));
            float3 dir = normalize(probeCellPos(cell, grid) - q + n * 0.5);
            float wrap = (dot(dir, n) + 1.0) * 0.5;
            float w = tri.x * tri.y * tri.z * (wrap * wrap + 0.05);
            sum += probeEval(probes, cell, n) * w;
            wSum += w;
        }
        return wSum > 1e-4 ? sum / wSum : 0.0;
    }
    // One thread per probe: 12 rays in a spherical Fibonacci spiral, turned a new way each frame; each
    // hit brings its own light plus what the grid held there last frame (so bounces build up without
    // limit), misses bring the sky. Blended into last frame's value for that cell.
    kernel void nativeProbeUpdate(texture2d<float> old [[texture(0)]],
                                  texture2d<float, access::write> next [[texture(1)]],
                                  constant float4* u [[buffer(1)]], constant float4* grid [[buffer(4)]],
                                  instance_acceleration_structure rtScene [[buffer(2)]],
                                  const device RTMaterial* rtMaterials [[buffer(3)]],
                                  uint id [[thread_position_in_grid]]) {
        if (id >= uint(PROBE_N * PROBE_N * PROBE_NZ)) return;
        int3 local = int3(int(id) % PROBE_N, (int(id) / PROBE_N) % PROBE_N, int(id) / (PROBE_N * PROBE_N));
        int3 cell = int3(grid[0].xyz) + local;
        float3 pos = probeCellPos(cell, grid);
        float dark = 1.0 - saturate(dot(u[5].xyz, float3(0.299, 0.587, 0.114)) * 4.0);
        float3 lumW = float3(0.299, 0.587, 0.114);
        float skyScale = dot(u[5].xyz, lumW) / max(dot(rtSky(float3(0.0, 0.0, 1.0), u), lumW), 0.02);
        float spin = fract(grid[1].y * 0.618034) * 6.2831853;
        float cs = cos(spin), sn = sin(spin);
        const int RAYS = 12;
        float3 acc[6];
        float wAcc[6];
        for (int f = 0; f < 6; f++) { acc[f] = float3(0.0); wAcc[f] = 0.0; }
        int backs = 0;
        for (int k = 0; k < RAYS; k++) {
            float zk = 1.0 - (float(k) + 0.5) * 2.0 / float(RAYS);
            float rk = sqrt(max(0.0, 1.0 - zk * zk));
            float ang = float(k) * 2.3999632 + fract(grid[1].y * 0.7548777) * 2.3999632;
            float3 d = float3(rk * cos(ang), rk * sin(ang), zk);
            d = float3(d.x * cs - d.z * sn, d.y, d.x * sn + d.z * cs);
            RTHit h = rtCast(pos, d, mix(64.0, 96.0, dark), rtScene, rtMaterials);
            float3 L;
            if (!h.hit) {
                L = rtSky(d, u) * skyScale * 0.5;
            } else {
                if (h.back) backs++;
                L = h.back ? float3(0.0) : rtBounce(h, u, 1.0 + 1.5 * dark);
                if (!h.back) {
                    float l = dot(h.color, lumW);
                    L += max(l + (h.color - l) * 1.6, 0.0) * probeIrradiance(old, grid, h.p, h.n) * 0.9;
                }
            }
            float3 axes[6] = {float3(1, 0, 0), float3(-1, 0, 0), float3(0, 1, 0), float3(0, -1, 0), float3(0, 0, 1), float3(0, 0, -1)};
            for (int f = 0; f < 6; f++) {
                float w = max(0.0, dot(d, axes[f]));
                acc[f] += L * w;
                wAcc[f] += w;
            }
        }
        // A probe inside rock sees mostly the backs of faces: mark it dead so nothing reads it.
        float alive = backs * 10 > RAYS * 6 ? 0.0 : 1.0;
        bool fresh = grid[1].w > 0.5 || !(old.read(probeTexel(cell, 0)).a == float(cell.x & 2047)
                     && old.read(probeTexel(cell, 1)).a == float(cell.y & 2047)
                     && old.read(probeTexel(cell, 2)).a == float(cell.z & 2047));
        float keep = fresh ? 0.0 : 0.9;
        float tags[6] = {float(cell.x & 2047), float(cell.y & 2047), float(cell.z & 2047), alive, 0.0, 0.0};
        for (int f = 0; f < 6; f++) {
            float3 now = wAcc[f] > 0.0 ? acc[f] / wAcc[f] : 0.0;
            float3 prev = old.read(probeTexel(cell, f)).rgb;
            next.write(float4(mix(now, prev, keep), tags[f]), probeTexel(cell, f));
        }
    }
    // Acoustic echoes: WebGL's ACOUSTICS_FS (shared/arcade/gpu/shaders/acoustics.ts) on the ray tracer.
    // One thread per cell of a 16×16 grid over the view, rows bottom-up as WebGL's G-buffer: find the
    // wall the camera ray lands on, and how strongly a sound from `source` would reflect off it to
    // `listener`, if neither leg is blocked. Writes RGBA8 (strength, delay / 96 ms, pan, confidence).
    // a = (source xyz, units per metre), b = (listener xyz, 0).
    kernel void nativeAcoustics(constant float4* u [[buffer(1)]], constant float4* probe [[buffer(4)]],
                                device uchar4* out [[buffer(5)]],
                                instance_acceleration_structure rtScene [[buffer(2)]],
                                const device RTMaterial* rtMaterials [[buffer(3)]],
                                uint2 gid [[thread_position_in_grid]]) {
        const int GRID = 16;
        const float MAX_ECHO = 96.0;
        if (gid.x >= uint(GRID) || gid.y >= uint(GRID)) return;
        uint index = gid.y * uint(GRID) + gid.x;
        out[index] = uchar4(0);
        float2 uv = (float2(gid) + 0.5) / float(GRID);
        // Bottom-up rows: uv.y = 0 is the bottom of the view.
        float3 dir = normalize(u[3].xyz + u[1].xyz * ((uv.x * 2.0 - 1.0) / u[0].w) + u[2].xyz * ((uv.y * 2.0 - 1.0) / u[1].w));
        RTHit h = rtCast(u[0].xyz, dir, u[3].w, rtScene, rtMaterials);
        if (!h.hit || h.sway) return;
        float3 n = h.n;
        // Prefer walls and rock faces over ground and small props near the hero.
        if (abs(n.z) > 0.72) return;
        float3 src = probe[0].xyz, lis = probe[1].xyz;
        float upm = probe[0].w;
        float3 point = h.p;
        float3 fromSource = point - src, toListener = lis - point;
        float sourceDistance = length(fromSource), listenerDistance = length(toListener);
        if (min(sourceDistance, listenerDistance) < 1.4 * upm) return;
        float pathMeters = (sourceDistance + listenerDistance) / upm;
        float delay = (pathMeters - distance(src, lis) / upm) * (1000.0 / 343.0);
        if (delay < 10.0 || delay > MAX_ECHO) return;
        float confidence = smoothstep(0.83, 0.995, dot(reflect(fromSource / sourceDistance, n), toListener / listenerDistance));
        if (confidence < 0.06) { out[index] = uchar4(0, 0, 0, 1); return; }
        // Each leg is blocked if rock lies between: start past the speaker's own body, stop short of the wall.
        float3 d1 = fromSource / sourceDistance, d2 = -toListener / listenerDistance;
        float skip = 1.2 * upm, stop = 0.6 * upm;
        if (rtOccluded(src + d1 * skip, d1, max(0.05, sourceDistance - skip - stop), rtScene)
            || rtOccluded(lis + d2 * skip, d2, max(0.05, listenerDistance - skip - stop), rtScene)) {
            out[index] = uchar4(0, 0, 0, 1);
            return;
        }
        float strength = confidence / (1.0 + pathMeters * 0.065);
        float pan = dot(-toListener / listenerDistance, u[1].xyz);
        float4 v = saturate(float4(strength, delay / MAX_ECHO, pan * 0.5 + 0.5, confidence));
        out[index] = uchar4(round(v * 255.0));
    }
    // Hearing map (TracedHearing in soundscape.ts), one kernel, 1024 + 64 + 1 threads:
    //   0…1023: a 32 × 32 grid round the hero; 1 where rock lies between the hero's head and a spot
    //           6 units over the ground there (found with a ray straight down).
    //   1024…1087: 64 rays from the head over the sphere; how far each went (-1 if nothing in 160).
    //   1088: 1 if something lies between the camera and the hero's chest (the camera cutaway).
    // h[0] = (head xyz, grid spacing), h[1] = (grid origin x, y, hero feet z, 0).
    kernel void nativeHearing(constant float4* u [[buffer(1)]], constant float4* h [[buffer(4)]],
                              device float* out [[buffer(5)]],
                              instance_acceleration_structure rtScene [[buffer(2)]],
                              const device RTMaterial* rtMaterials [[buffer(3)]],
                              uint id [[thread_position_in_grid]]) {
        float3 head = h[0].xyz;
        if (id < 1024u) {
            float2 xy = h[1].xy + (float2(id % 32u, id / 32u) + 0.5) * h[0].w;
            RTHit g = rtCast(float3(xy, head.z + 80.0), float3(0.0, 0.0, -1.0), 240.0, rtScene, rtMaterials);
            float3 target = float3(xy, g.hit ? g.p.z + 6.0 : h[1].z + 6.0);
            float3 to = target - head;
            float len = length(to);
            out[id] = (len > 6.0 && rtOccluded(head + to / len * 2.0, to / len, len - 4.0, rtScene)) ? 1.0 : 0.0;
        } else if (id < 1088u) {
            float k = float(id - 1024u);
            float zk = 1.0 - (k + 0.5) / 32.0;
            float rk = sqrt(max(0.0, 1.0 - zk * zk));
            float3 d = float3(rk * cos(k * 2.3999632), rk * sin(k * 2.3999632), zk);
            RTHit r = rtCast(head + d * 1.5, d, 160.0, rtScene, rtMaterials);
            out[id] = r.hit ? r.t + 1.5 : -1.0;
        } else if (id == 1088u) {
            float3 chest = float3(head.xy, h[1].z + 7.0);
            float3 to = chest - u[0].xyz;
            float len = length(to);
            // Stop well short of the chest, so the hero's own head and hat don't count as in the way.
            out[id] = (len > 24.0 && rtOccluded(u[0].xyz, to / len, len - 18.0, rtScene)) ? 1.0 : 0.0;
        }
    }
    float3 rtShade(RTHit h, constant float4* u) {
        float3 lit = rtLit(h, u);
        float z = dot(h.p - u[0].xyz, u[3].xyz);
        float fog = clamp((z - u[9].x) / max(1.0, u[9].y - u[9].x), 0.0, 0.85);
        return mix(lit, u[10].xyz, fog);
    }
    #define RT_PARAMS , instance_acceleration_structure rtScene, const device RTMaterial* rtMaterials
    #define RT_ARGS , rtScene, rtMaterials
    #define RT_BIND , instance_acceleration_structure rtScene [[buffer(2)]], const device RTMaterial* rtMaterials [[buffer(3)]]
    #else
    #define RT_PARAMS
    #define RT_ARGS
    #define RT_BIND
    #endif
    float nativeHash12(float2 p) {
        float3 p3 = fract(float3(p.xyx) * 0.1031);
        p3 += dot(p3, p3.yzx + 33.33);
        return fract((p3.x + p3.y) * p3.z);
    }
    float3 nativeGrade(float3 srgb, float3 lit, float fog, constant float4* u, texture2d<float> grade) {
        float4 g = u[73];
        float3 c = clamp(floor(srgb * 255.0 + 0.5), 0.0, g.z);
        float3 headroom = max(lit - 1.0, 0.0) * (1.0 - fog);
        if (g.x < 0.5) return c / 255.0 + headroom;
        float l = dot(c, float3(0.299, 0.587, 0.114));
        c = clamp(floor(l + (c - l) * g.y), 0.0, g.z);
        return float3(grade.read(uint2(c.r, 0)).r, grade.read(uint2(c.g, 0)).g, grade.read(uint2(c.b, 0)).b) + headroom;
    }
    // The water surface's slope at `wp` (world xy times the water scale): a gentle swell plus three
    // finer ripple layers at turning angles, each about twice as fine and weaker. Wind (u[32].w,
    // the grass sway: 0 calm .. ~10 storm) sets how choppy the small layers are, so calm water
    // reads glassy and a storm reads rough.
    float2 nativeWaterSlope(float2 wp, float time, constant float4* u) {
        float chop = saturate(abs(u[32].w) / 10.0);
        float2 sd = normalize(float2(0.8, 0.6));
        float2 slope = sd * cos(dot(wp, sd) * 0.07 - time * 0.9) * 0.06;
        const float2 dirs[3] = {float2(0.94, 0.34), float2(-0.42, 0.91), float2(0.62, -0.78)};
        const float3 layer[3] = {float3(0.17, 1.7, 0.07), float3(0.33, 2.6, 0.05), float3(0.64, 3.8, 0.035)};
        float gain = mix(0.3, 1.35, chop);
        for (int k = 0; k < 3; k++) {
            float f = dot(wp, dirs[k]) * layer[k].x - time * layer[k].y * mix(0.7, 1.2, chop);
            slope += dirs[k] * cos(f + float(k) * 1.7) * layer[k].z * gain;
        }
        return slope;
    }
    // Wake ripples on water and rain puddles from the shared wake field (u[49...64] + u[80...87]).
    float2 nativeWaterWake(float2 p, float time, constant float4* u, thread float& wakeFoam) {
        uint count = uint(u[48].w);
        if (count == 0u) return float2(0.0);
        float2 slope = float2(0.0);
        // u[66].w: ripple frequency (1 outdoors, finer in the cave); 0 before the game sets it.
        float waterScale = u[66].w > 0.0 ? u[66].w : 1.0;
        for (uint w = 0; w < count; w++) {
            float4 wk = u[49 + w];
            float2 d = p - wk.xy;
            float r = max(wk.z, 1.0);
            float d2 = dot(d, d);
            if (d2 >= r * r) continue;
            float dist = sqrt(d2);
            float uDist = dist / r;
            float env = (1.0 - uDist) * (1.0 - uDist) * wk.w;
            float2 dir = dist > 0.1 ? d / dist : float2(1.0, 0.0);
            float2 vel = fogWakeVelocity(w, u);
            float speed = length(vel);
            float phase = dist * 0.48 * waterScale - time * 5.2;
            float ring = cos(phase) * env * (0.22 + min(speed, 2.5) * 0.12);
            slope += dir * ring;
            if (speed > 0.15) {
                float2 vd = vel / speed;
                float along = dot(dir, vd);
                float perp = abs(dir.x * vd.y - dir.y * vd.x);
                float vWave = sin((perp * 1.4 - along * 0.65) * dist * 0.42 * waterScale - time * 6.0) * env * min(speed, 2.5) * 0.14;
                slope += dir * vWave;
            }
            float crest = max(0.0, sin(phase) * 0.5 + 0.5) * smoothstep(0.06, 0.24, uDist);
            wakeFoam += crest * env * (0.16 + min(speed, 2.5) * 0.28);
        }
        return clamp(slope, -0.45, 0.45);
    }
    float sunFacingView(float3 n, constant float4* u) { return 0.5 + 0.5 * max(dot(n, u[7].xyz), 0.0); }
    // Compiled out of scene pipelines that don't need them (drops register pressure on TBDR GPUs).
    constant bool nativeCutaway [[function_constant(0)]];
    constant bool nativeInlineRTShadows [[function_constant(1)]];
    constant bool nativeWaterRT [[function_constant(2)]];
    half4 nativeWorldShade(WorldOut in, constant float4* u, depth2d<float> shadowMap,
                           depth2d<float> pointMap, texture2d<float> puddleMap, texture2d<float> grade,
                           texture2d<float> blueNoise, texture2d<float> giMap, depth2d<float> giDepth,
                           texture2d<float> giRaw, texture2d<float> prevColor, texture2d<half> rtShadowMap RT_PARAMS) {
        float3 n = in.normal;
        bool traced = NATIVE_RT && u[78].x > 0.5;
        // Pass views (u[79].x): 1 AO, 2 GI (bounce + sky, denoised), 3 GI before denoising, 4 reflections, 5 foam, 6 albedo, 7 normal, 8 light.
        int passView = int(u[79].x);
        float viewAO = 1.0, viewFoam = 0.0, viewReflectK = 0.0, viewSun = 1.0, viewPoint = 1.0, viewSpecOcc = -1.0;
        float3 viewGI = 0.0, viewReflect = 0.0, viewSky = 0.0;
        float3 base = in.material.xyz;
        float puddle = 0.0, propWet = 0.0;
        float wakeFoam = 0.0;
        if (in.flags.z > 0.5) {
            for (int i = 0; i < int(u[33].x); i++) {
                float4 mark = u[34 + i];
                float2 delta = in.world.xy - mark.xy;
                float d2 = dot(delta, delta);
                if (d2 < mark.z * mark.z) base *= 1.0 - mark.w * (1.0 - sqrt(d2) / mark.z);
            }
            float3 wet = u[66].xyz;
            puddle = nativePuddleMask(in.world.xy, wet, u[109].x, puddleMap);
            float shelter = nativeLandShelter(in.world.xy, wet, puddleMap);
            base *= (1.0 - 0.22 * wet.x * (1.0 - 0.85 * shelter)) * (1.0 - 0.16 * puddle);
            if (puddle > 0.02) {
                float puddleFoam = 0.0;
                float2 ws = nativeWaterWake(in.world.xy, u[4].w, u, puddleFoam) * 0.7 + nativeRainRings(in.world.xy, u[4].w, u[109].y);
                n = normalize(n + float3(ws * puddle, 0.0));
            }
        } else if (in.material.w >= 0.0 && in.material.w < 0.01) {
            // Props and creatures soak in the rain too, their tops most (u[66].x is 0 underground).
            propWet = u[66].x * (0.55 + 0.45 * max(n.z, 0.0));
            base *= 1.0 - 0.16 * propWet;
        }
        bool river = in.material.w < 0.0;
        if (river) {
            float2 p = in.world.xy;
            float time = u[4].w;
            float2 wp = p * (u[66].w > 0.0 ? u[66].w : 1.0);
            float wave = sin(time * 1.15 + dot(wp, float2(0.11, 0.14)));
            float2 ws = nativeWaterWake(p, time, u, wakeFoam) + nativeRainRings(p, time, u[109].y);
            n = normalize(float3(nativeWaterSlope(wp, time, u) + ws, 1.0));
            float fresnel = 1.0 - saturate(normalize(u[0].xyz - in.world).z);
            if (!traced) base = mix(base, u[4].xyz, 0.08 + 0.34 * fresnel * fresnel);
            base += wave * (float3(3.0, 7.0, 7.0) / 255.0);
        }
        if (dot(n, u[0].xyz - in.world) < 0.0) n = -n;
        if (u[27].w > 0.5) {
            float visibility = u[27].z > 0.5 && in.flags.y > 0.5
                ? nativePointVisibility(in.world, n, nativePointLight(u), pointMap) : 1.0;
            return half4(half3(visibility), 1.0);
        }
        float3 light = float3(1.0);
        if (in.flags.y > 0.5) {
            light = mix(u[6].xyz, u[5].xyz, n.z * 0.5 + 0.5);
            if (u[78].z > 0.0 && !river && u[79].y > 0.5) {
                // Last frame's GI: denoised traced GI (nativeGITrace → Temporal → Filter) or, without
                // ray tracing, screen-space GI (nativeSSGI → Filter). Read where this surface was
                // then; skipped where something else was there.
                constexpr sampler s(filter::linear, address::clamp_to_edge);
                float2 puv = in.prev.xy / max(in.prev.z, 1e-4) * float2(0.5, -0.5) + 0.5;
                if (in.prev.z > u[70].w && all(puv > 0.0) && all(puv < 1.0)) {
                    float od = giDepth.sample(s, puv + float2(u[67].z, -u[67].w) * 0.5);
                    float nz = u[70].w, fz = u[71].w;
                    float oldZ = nz * fz / (fz - od * (fz - nz));
                    if (od < 1.0 && abs(oldZ - in.prev.z) < max(0.8, in.prev.z * 0.04)) {
                        float4 g = giMap.sample(s, puv);
                        viewAO = g.a;
                        viewGI = g.rgb;
                        light = light * g.a * (u[77].z > 0.5 ? 0.5 : 1.0) + g.rgb;
                    }
                }
            }
            float sunFacing = max(dot(n, u[7].xyz), 0.0);
            bool tracedShadows = false;
            float2 shadowXi = 0.5;
            #if NATIVE_RT
            tracedShadows = nativeInlineRTShadows && traced && u[79].w > 0.5;
            // One ray per light per pixel, jittered by blue noise stepped each frame (R2): TAA
            // averages them into soft penumbrae.
            if (tracedShadows) shadowXi = fract(blueNoise.read(uint2(in.position.xy) & 63u).gr
                                                + u[78].w * float2(0.7548777, 0.5698403));
            #endif
            // Checkerboard (u[114].y): this pixel traces only when it is the tracer this frame and
            // takes its horizontal neighbour's answer otherwise (quad_shuffle_xor 1). Each shuffle
            // sits outside any per-pixel branch, so the whole quad reaches it.
            bool checker = false, tracer = true;
            #if NATIVE_RT
            checker = nativeInlineRTShadows && tracedShadows && u[114].y > 0.5;
            tracer = !checker || ((uint(in.position.x) ^ uint(in.position.y) ^ uint(u[78].w)) & 1u) == 0u;
            #endif
            float visibility = 1.0;
            bool screenRT = u[114].w > 0.5;
            half3 screenVis = half3(1.0h);
            if (screenRT) {
                constexpr sampler rtS(filter::linear, address::clamp_to_edge);
                float2 suv = in.position.xy / float2(giDepth.get_width(), giDepth.get_height());
                screenVis = rtShadowMap.sample(rtS, suv).rgb;
            }
            if (sunFacing > 0.0 && !tracedShadows) {
                visibility = screenRT ? (u[27].x > 0.5 ? float(screenVis.r) : 1.0) : nativeSunVisibility(in.world, n, u, shadowMap);
            }
            #if NATIVE_RT
            if (nativeInlineRTShadows) {
                float sunHit = 0.0;
                if (tracer && sunFacing > 0.0 && tracedShadows && u[27].x > 0.5) {
                    // The sun as a disc about 1.4° across.
                    float3 sd = u[7].xyz;
                    float3 t1 = normalize(cross(sd, abs(sd.z) < 0.9 ? float3(0.0, 0.0, 1.0) : float3(1.0, 0.0, 0.0)));
                    float3 t2 = cross(sd, t1);
                    float r = 0.012 * sqrt(shadowXi.x), phi = 6.2831853 * shadowXi.y;
                    float3 dir = normalize(sd + t1 * (r * cos(phi)) + t2 * (r * sin(phi)));
                    sunHit = rtOccluded(in.world + n * 0.15, dir, 400.0, rtScene) ? 1.0 : 0.0;
                }
                if (checker) { float other = quad_shuffle_xor(sunHit, 1); if (!tracer) sunHit = other; }
                if (sunFacing > 0.0 && tracedShadows && u[27].x > 0.5) visibility = 1.0 - sunHit;
            }
            #endif
            if (u[27].y > 0.5) return half4(half3(visibility), 1.0);
            viewSun = sunFacing > 0.0 ? visibility : 0.0;
            light += u[8].xyz * sunFacing * in.flags.x * mix(0.42, 1.0, visibility);
            for (int i = 0; i < int(u[10].w); i++) {
                float4 p = nativeLightPos(i, u);
                float3 delta = p.xyz - in.world;
                float d = length(delta);
                float reach = saturate(1.0 - d / max(p.w, 0.01));
                // Reject whole groups so every lane participating in the
                // checkerboard shadow shuffle still reaches it together.
                if (simd_all(reach == 0.0)) continue;
                float4 c = nativeLightCol(i, u);
                float face = 0.45 + 0.55 * max(0.0, dot(delta / max(d, 0.01), n));
                float pointVisibility = 1.0;
                if (screenRT && reach > 0.0) {
                    if (i == 0) pointVisibility = mix(0.22, 1.0, float(screenVis.g));
                    else if (i == 1 && u[114].w > 1.5) pointVisibility = mix(0.22, 1.0, float(screenVis.b));
                } else if (!tracedShadows && i + 1 == int(u[27].z) && reach > 0.0) {
                    pointVisibility = mix(0.22, 1.0, nativePointVisibility(in.world, n, p, pointMap));
                }
                #if NATIVE_RT
                if (nativeInlineRTShadows) {
                    // Trace shadows for the top 4 lights (sorted by reach/priority); remaining cave lights shade without shadow rays.
                    // Weak light gets no ray, but the shadow fades out over 2-5% of full light instead of
                    // stopping at a hard edge: at dusk, with the sun gone, a hard cutoff showed as a pale,
                    // flickering cut-out where the shadow ended.
                    float hole = (i + 1 == int(u[27].z)) ? max(2.0, u[8].w) : 10.0;
                    float strength = c.w * reach * reach * face;
                    bool wants = tracedShadows && i < int(u[79].w) && d > hole + 2.0 && strength > 0.02;
                    float pointHit = 0.0;
                    if (tracer && wants) {
                        float z = shadowXi.x * 2.0 - 1.0, phi = 6.2831853 * shadowXi.y;
                        // Rays aim at a ball the size of the flame (wider for big fires), so shadows
                        // soften with distance from the light like an area light's.
                        float flame = mix(1.5, RT_FLAME_R, saturate((p.w - 40.0) / 80.0));
                        float3 ball = float3(sqrt(max(0.0, 1.0 - z * z)) * float2(cos(phi), sin(phi)), z) * flame;
                        float3 to = p.xyz + ball - in.world;
                        float len = length(to);
                        if (len > hole && rtOccluded(in.world + n * 0.15, to / len, len - hole, rtScene)) pointHit = 1.0;
                    }
                    if (checker && i < int(u[79].w)) { float other = quad_shuffle_xor(pointHit, 1); if (!tracer) pointHit = other; }
                    if (wants && pointHit > 0.5) pointVisibility = mix(1.0, 0.22, smoothstep(0.02, 0.05, strength));
                }
                #endif
                light += c.xyz * (c.w * reach * reach * face * pointVisibility);
                if (reach > 0.05) viewPoint = min(viewPoint, pointVisibility);
            }
        }
        float fog = clamp((in.z - u[9].x) / max(1.0, u[9].y - u[9].x), 0.0, 0.85);
        float3 lit = base * (light + max(0.0, in.material.w));
        float3 view = normalize(u[0].xyz - in.world);
        float fresnel = 1.0 - saturate(dot(n, view));
        float3 srgb;
        // The sun or moon mirrored in water: headroom over white for the bloom, as the sky's own glow.
        float3 reflectGlow = 0.0;
        // Screen-space reflections without ray tracing (u[114].x): last frame's resolved colour.
        float3 ssrColor = 0.0;
        float ssrK = 0.0;
        #if NATIVE_RT
        if (nativeWaterRT && traced && (river || puddle > 0.02)) {
            // As comp.ts SSR: water mirrors from 0.5 even seen from above, wet ground from 0.28.
            // A ray never leaves the screen here: what it misses is the sky.
            float3 r = reflect(-view, n);
            float3 skyGlow = 0.0;
            float3 reflection = rtSky(r, u, skyGlow);
            if (r.z > -0.2) {
                RTHit h = rtCast(in.world + n * 0.15, r, 420.0, rtScene, rtMaterials);
                if (h.hit) { reflection = rtShade(h, u); skyGlow = 0.0; }
            }
            float fBase = river ? 0.5 : 0.28;
            float k = (fBase + (1.0 - fBase) * pow(fresnel, 4.0)) * (river ? 1.0 : saturate(puddle)) * 0.78;
            // Specular occlusion: wet ground in a crevice (low GI occlusion) can't see the sky it would mirror.
            if (!river) k *= saturate(viewAO * 1.4);
            viewSpecOcc = river ? 1.0 : saturate(viewAO * 1.4);
            srgb = mix(mix(lit, u[10].xyz, fog), reflection, k);
            reflectGlow = skyGlow * k;
            viewReflect = reflection;
            viewReflectK = k;
        } else
        #endif
        {
            lit = mix(lit, u[4].xyz, puddle * (0.18 + 0.38 * fresnel * fresnel * fresnel) + propWet * 0.14 * fresnel * fresnel);
            srgb = mix(lit, u[10].xyz, fog);
            if (u[114].x > 0.5 && (river || puddle > 0.02)) {
                // March the mirrored ray through last frame's depth; a hit reads last frame's colour.
                float3 r = reflect(-view, n);
                float nz = u[70].w, fz = u[71].w;
                float jit = blueNoise.read(uint2(in.position.xy) & uint2(blueNoise.get_width() - 1, blueNoise.get_height() - 1)).r;
                float t = 1.5 + jit * 1.5;
                constexpr sampler ls(filter::linear, address::clamp_to_edge);
                for (int i = 0; i < 16; i++) {
                    float3 p = in.world + n * 0.15 + r * t;
                    float3 d = p - u[68].xyz;
                    float pz = dot(d, u[71].xyz);
                    if (pz <= nz) break;
                    float2 ndc = float2(dot(d, u[69].xyz) * u[68].w, dot(d, u[70].xyz) * u[69].w) / pz;
                    if (abs(ndc.x) > 1.0 || abs(ndc.y) > 1.0) break;
                    float2 puv = float2(ndc.x * 0.5 + 0.5, 0.5 - ndc.y * 0.5);
                    float od = giDepth.sample(ls, puv + float2(u[67].z, -u[67].w) * 0.5);
                    float oldZ = nz * fz / (fz - od * (fz - nz));
                    float behind = pz - oldZ;
                    if (behind > 0.3 && behind < max(4.0, t * 0.35)) {
                        float2 e = saturate((1.0 - abs(ndc)) * 6.0);
                        ssrColor = prevColor.sample(ls, puv).rgb;
                        ssrK = e.x * e.y * saturate(1.0 - float(i) / 16.0 + 0.4);
                        break;
                    }
                    t *= 1.35;
                }
                float fBase = river ? 0.5 : 0.28;
                float k = (fBase + (1.0 - fBase) * pow(fresnel, 4.0)) * (river ? 1.0 : saturate(puddle)) * 0.78;
                // A ray that misses (most, from the high camera) sees the sky, as the traced path and comp.ts.
                float3 skyGlow = 0.0;
                float3 sky = rtSky(r, u, skyGlow);
                srgb = mix(srgb, sky, k * (1.0 - fog));
                reflectGlow = skyGlow * k * (1.0 - ssrK) * (1.0 - fog);
                viewReflect = mix(sky, ssrColor, ssrK);
                ssrK *= k * (1.0 - fog);
                viewReflectK = k;
            }
        }
        if (river && u[78].y > 0.0 && (traced || u[114].x > 0.5)) {
            // Foam where water meets anything at its level (comp.ts): eight directions around the
            // point find banks, rocks, posts and legs within 12 units. A bank or a wading hero fills
            // several; a leaf or a bird one at most. Traced: level rays a unit above the surface.
            // Without ray tracing: last frame's depth, a surface standing near the water's height.
            float contact = 0.0, hits = 0.0;
            float spin = fract(blueNoise.read(uint2(in.position.xy) & 63u).r + u[78].w * 0.618034) * 0.785;
            constexpr sampler fs(filter::nearest, address::clamp_to_edge);
            for (int k = 0; k < 8; k++) {
                float a = float(k) * 0.785398 + spin;
                float c = 0.0;
                #if NATIVE_RT
                if (nativeWaterRT && traced) {
                    RTHit h = rtCast(in.world + float3(0.0, 0.0, 1.0), float3(cos(a), sin(a), 0.0), 12.0, rtScene, rtMaterials);
                    if (h.hit) c = 1.0 - smoothstep(0.0, 12.0, h.t);
                } else
                #endif
                {
                    for (int j = 1; j <= 3 && c == 0.0; j++) {
                        float dist = float(j) * 4.0;
                        float3 q = in.world + float3(cos(a), sin(a), 0.0) * dist;
                        float3 d = q - u[68].xyz;
                        float pz = dot(d, u[71].xyz);
                        if (pz <= u[70].w) break;
                        float2 ndc = float2(dot(d, u[69].xyz) * u[68].w, dot(d, u[70].xyz) * u[69].w) / pz;
                        if (abs(ndc.x) > 1.0 || abs(ndc.y) > 1.0) break;
                        float2 puv = float2(ndc.x * 0.5 + 0.5, 0.5 - ndc.y * 0.5);
                        float od = giDepth.sample(fs, puv + float2(u[67].z, -u[67].w) * 0.5);
                        float nz = u[70].w, fz = u[71].w;
                        float oldZ = nz * fz / (fz - od * (fz - nz));
                        // What stood in front of the water there, and how high it is above the water.
                        float above = (u[68].z + d.z * (oldZ / pz)) - in.world.z;
                        if (pz - oldZ > 0.6 && above > 0.3 && above < 12.0) c = 1.0 - smoothstep(0.0, 12.0, dist - 2.0);
                    }
                }
                contact = max(contact, c);
                hits += step(0.15, c);
            }
            contact *= smoothstep(0.5, 2.0, hits);
            float t = u[5].w;
            float2 fp = in.world.xy * 0.16;
            float nz = 0.5 + 0.25 * sin(fp.x * 1.7 + t * 1.3 + sin(fp.y * 1.3 - t * 0.7) * 2.0)
                           + 0.25 * sin(fp.y * 2.3 - t * 1.1 + sin(fp.x * 1.9 + t) * 1.5);
            float lap = 0.5 + 0.5 * sin(contact * 9.0 - t * 2.2);
            float foamK = smoothstep(0.45, 0.85, contact * (0.75 + 0.35 * lap) + (nz - 0.5) * 0.55);
            foamK = max(foamK, smoothstep(0.86, 0.97, nz) * 0.35) * u[78].y;
            foamK = clamp(foamK + wakeFoam * 0.65, 0.0, 0.9);
            float lum = dot(srgb, float3(0.299, 0.587, 0.114));
            srgb = mix(srgb, min(mix(srgb, float3(lum * 1.6 + 0.16), 0.85), float3(1.0)), foamK);
            viewFoam = foamK;
        } else if (river && wakeFoam > 0.01) {
            float foamK = clamp(wakeFoam * 0.65, 0.0, 0.75);
            float lum = dot(srgb, float3(0.299, 0.587, 0.114));
            srgb = mix(srgb, min(mix(srgb, float3(lum * 1.6 + 0.16), 0.85), float3(1.0)), foamK);
            viewFoam = foamK;
        }
        if (passView != 0) {
            float3 v = passView == 1 ? float3(viewAO)
                     : passView == 2 ? viewGI * 2.0
                     : passView == 3 ? giRaw.read(uint2(in.position.xy / float2(giDepth.get_width(), giDepth.get_height())
                                                       * float2(giRaw.get_width(), giRaw.get_height()))).rgb * 2.0
                     : passView == 4 ? viewReflect * viewReflectK
                     : passView == 5 ? float3(viewFoam) + float3(0.0, 0.0, river ? 0.15 : 0.0)
                     : passView == 6 ? base
                     : passView == 7 ? n * 0.5 + 0.5
                     // 10 shadows: sun visibility in red and blue, the worst point-light shadow in green
                     // (white lit by both, magenta in a fire's shadow, green in the sun's).
                     : passView == 10 ? float3(viewSun, viewPoint, viewSun) * (0.35 + 0.65 * saturate(sunFacingView(n, u)))
                     // 12 specular occlusion on wet ground and water (white sees the sky, black can't); dry ground dark blue.
                     : passView == 12 ? (viewSpecOcc < 0.0 ? float3(0.03, 0.04, 0.12) : float3(viewSpecOcc))
                     : light * 0.5;
            return half4(half3(nativeLinear(saturate(v))), 1.0);
        }
        float3 graded = nativeLinear(nativeGrade(srgb, lit, fog, u, grade));
        if (ssrK > 0.0) graded = mix(graded, min(ssrColor, 4.0), ssrK);
        return half4(half3(graded + reflectGlow), 1.0);
    }

    struct WorldTargets { half4 color [[color(0)]]; half4 motion [[color(1)]]; };
    // Camera cutaway (u[108] = hero chest xyz, amount): when the ray tracer finds something between
    // the camera and the hero, what lies in a tube round that line, nearer than the hero and above
    // their feet, is screen-doored away. Below cave decks, the wider opening has a solid core
    // and a dithered rim, so the player is readable while the rest of the bridge stays visible.
    // 0 outside the tube, rising to 1 at its core.
    float nativeCutEdge(float3 world, constant float4* u) {
        float3 eye = u[0].xyz, chest = u[108].xyz;
        float3 axis = chest - eye;
        float span = length(axis);
        float t = dot(world - eye, axis) / max(span * span, 1e-4);
        float off = distance(world, eye + axis * saturate(t));
        float inner = mix(9.0, 23.0, u[109].w);
        float outer = mix(16.0, 36.0, u[109].w);
        // The hero (head, hat, held light) is a sphere about 14 units round the chest: never cut.
        if (t < 1.0 - 18.0 / max(span, 18.0) && off < outer && world.z > chest.z - 4.0 && distance(world, chest) > 14.0)
            return (1.0 - smoothstep(inner, outer, off)) * mix(0.75, 1.0, u[109].w);
        return 0.0;
    }
    float nativeCutHash(float2 position, texture2d<float> blueNoise) { return blueNoise.read(uint2(position) & 63u).r; }
    // Depth-only prepass while the cutaway is on: the only discarding shader, and a cheap one.
    fragment void nativeCutDepth(WorldOut in [[stage_in]], constant float4* u [[buffer(1)]],
                                 texture2d<float> blueNoise [[texture(7)]]) {
        if (nativeCutHash(in.position.xy, blueNoise) < u[108].w * nativeCutEdge(in.world, u)) discard_fragment();
    }
    // Camera cutaway, inline RT shadow, and water RT function constants are declared above nativeWorldShade.
    fragment WorldTargets nativeWorldFragment(WorldOut in [[stage_in]], constant float4* u [[buffer(1)]],
                                              depth2d<float> shadowMap [[texture(3)]],
                                              depth2d<float> pointMap [[texture(4)]],
                                              texture2d<float> puddleMap [[texture(5)]],
                                              texture2d<float> grade [[texture(6)]],
                                              texture2d<float> blueNoise [[texture(7)]],
                                              texture2d<float> giMap [[texture(8)]],
                                              depth2d<float> giDepth [[texture(9)]],
                                              texture2d<float> giRaw [[texture(10)]],
                                              texture2d<float> prevColor [[texture(12)]],
                                              texture2d<half> rtShadowMap [[texture(13)]] RT_BIND) {
        // Camera cutaway: see nativeCutEdge.
        float cutK = 0.0;
        if (nativeCutaway && u[108].w > 0.01) {
            float edge = nativeCutEdge(in.world, u);
            // The shadows view shows the cut in blue instead of removing it.
            if (int(u[79].x) == 10) cutK = u[108].w * edge;
            else if (nativeCutHash(in.position.xy, blueNoise) < u[108].w * edge) discard_fragment();
        }
        WorldTargets out;
        out.color = nativeWorldShade(in, u, shadowMap, pointMap, puddleMap, grade, blueNoise, giMap, giDepth, giRaw, prevColor, rtShadowMap RT_ARGS);
        if (cutK > 0.0) out.color.rgb = mix(out.color.rgb, half3(0.2, 0.45, 1.0), half(0.7 * cutK));
        // A point that was behind last frame's camera has no history.
        if (in.prev.z <= u[70].w || in.cur.z <= 0.0) { out.motion = half4(0.0); return out; }
        float2 offset = (in.prev.xy / in.prev.z - in.cur.xy / in.cur.z) * float2(0.5, -0.5);
        out.motion = half4(half2(offset), half(in.prev.z), 1.0);
        return out;
    }
    // A negative alpha marks a soft quad (ground-fog wisps): alpha fades from the centre to the rim.
    struct HUDOut { float4 position [[position]]; float4 color; float2 uv; float soft; };
    vertex HUDOut nativeHUDVertex(uint id [[vertex_id]], uint instance [[instance_id]],
                                  const device float4* rectangles [[buffer(0)]],
                                  constant float2& size [[buffer(1)]]) {
        constexpr float2 corners[6] = {float2(0,0), float2(1,0), float2(0,1),
                                        float2(1,0), float2(1,1), float2(0,1)};
        float4 rect = rectangles[instance * 2];
        float4 color = rectangles[instance * 2 + 1];
        float2 p = (rect.xy + rect.zw * corners[id]) / size;
        return {float4(p.x * 2.0 - 1.0, 1.0 - p.y * 2.0, 0.0, 1.0), float4(nativeLinear(color.rgb), abs(color.a)),
                corners[id] * 2.0 - 1.0, color.a < 0.0 ? 1.0 : 0.0};
    }
    fragment half4 nativeHUDFragment(HUDOut in [[stage_in]]) {
        float a = in.color.a;
        if (in.soft > 0.5) a *= max(0.0, 1.0 - length(in.uv));
        return half4(half3(in.color.rgb), half(a));
    }

    struct PresentOut { float4 position [[position]]; float2 uv; };
    vertex PresentOut nativeFullscreenVertex(uint id [[vertex_id]]) {
        float2 p = float2((id << 1) & 2, id & 2);
        return {float4(p.x * 2.0 - 1.0, 1.0 - p.y * 2.0, 0.0, 1.0), p};
    }
    fragment half4 nativeInset(PresentOut in [[stage_in]], texture2d<float> src [[texture(0)]],
                               constant float& mode [[buffer(0)]]) {
        constexpr sampler s(filter::linear, address::clamp_to_edge);
        float4 c = src.sample(s, in.uv);
        float3 rgb = mode > 1.5 ? float3(c.a) : mode > 0.5 ? c.rgb * 2.0 : c.rgb;
        // A thin frame so it reads as a picture, not part of the scene.
        float2 e = min(in.uv, 1.0 - in.uv) * float2(src.get_width(), src.get_height());
        if (min(e.x, e.y) < 1.5) rgb = float3(1.0, 0.95, 0.6);
        return half4(half3(saturate(rgb)), 1.0);
    }
    constant float skyBayer[16] = {-8, 0, -6, 2, 4, -4, 6, -2, -5, 3, -7, 1, 7, -1, 5, -3};
    struct SceneTargets { half4 color [[color(0)]]; half4 motion [[color(1)]]; };
    // u[75] = top + horizon row fraction, u[76] = horizon + dither, u[77].x = cloud cover, u[77].w = custom backdrop.
    fragment SceneTargets nativeSky(PresentOut in [[stage_in]], constant float4* u [[buffer(1)]],
                                    texture2d<float> grade [[texture(6)]],
                                    texture2d<float> backdrop [[texture(11)]]) {
        if (u[77].w > 0.5) {
            constexpr sampler nearest(filter::nearest, address::clamp_to_edge);
            float3 c = backdrop.sample(nearest, in.uv).rgb;
            float3 linear = nativeLinear(nativeGrade(c, c, 0.0, u, grade));
            SceneTargets out;
            out.color = half4(half3(linear), 1.0);
            out.motion = half4(0.0);
            return out;
        }
        float2 size = u[9].zw;
        float2 px = in.uv * size;
        float3 top = u[75].xyz, hor = u[76].xyz;
        float horY = max(1.0, round(size.y * u[75].w));
        float yTop = floor(px.y);
        float3 col = mix(top, hor, clamp(yTop / horY, 0.0, 1.0));
        if (u[76].w > 0.0 && yTop < horY) {
            int2 g = int2(floor(px));
            col += skyBayer[(g.y & 3) * 4 + (g.x & 3)] * u[76].w * 0.4;
        }
        float2 ndc = float2(in.uv.x * 2.0 - 1.0, 1.0 - in.uv.y * 2.0);
        float3 ray = normalize(u[3].xyz + u[1].xyz * (ndc.x / u[0].w) + u[2].xyz * (ndc.y / u[1].w));
        float focal = u[0].w * size.x * 0.5;
        float3 glow = 0.0;
        col = nativeSkyDetail(col, ray, 2.0 / focal, u, glow);
        float3 c = clamp(floor(col + 0.5), 0.0, 255.0) / 255.0;
        // WebGL's glow target feeds its bloom; here it is headroom the native bloom picks up.
        float3 linear = nativeLinear(nativeGrade(c, c, 0.0, u, grade)) + saturate(glow);
        SceneTargets out;
        out.color = half4(half3(linear), 1.0);
        out.motion = half4(0.0);
        return out;
    }

    // Camera-facing glow sprites as BILLBOARD_VS / BILLBOARD_FS (billboard.ts).
    // Per sprite: (x, y, z, rx), (ry, r, g, b), (a, glow, 0, 0); colour 0..255.
    struct BillboardOut { float4 position [[position]]; float2 uv; float4 color; float glow; };
    vertex BillboardOut nativeBillboardVertex(uint id [[vertex_id]], uint instance [[instance_id]],
                                              const device float4* items [[buffer(0)]],
                                              constant float4* u [[buffer(1)]]) {
        constexpr float2 corners[6] = {float2(-1,-1), float2(1,-1), float2(1,1),
                                        float2(-1,-1), float2(1,1), float2(-1,1)};
        float4 a = items[instance * 3], b = items[instance * 3 + 1], c = items[instance * 3 + 2];
        float2 k = corners[id];
        float3 p = a.xyz + u[1].xyz * (a.w * k.x) + u[2].xyz * (b.x * k.y);
        float3 d = p - u[0].xyz;
        float z = dot(d, u[3].xyz);
        float n = u[2].w, f = u[3].w;
        return {float4(dot(d, u[1].xyz) * u[0].w + u[67].x * z, dot(d, u[2].xyz) * u[1].w + u[67].y * z, f * (z - n) / (f - n), z),
                k, float4(nativeLinear(b.yzw / 255.0), c.x), c.y};
    }
    fragment SceneTargets nativeBillboardFragment(BillboardOut in [[stage_in]]) {
        float d2 = dot(in.uv, in.uv);
        if (d2 >= 1.0) discard_fragment();
        float fall = 1.0 - d2;
        float a = in.color.a * fall * fall;
        if (a < 0.01) discard_fragment();
        // WebGL writes rgb × min(glow × 1.5, 1.5) to its glow target; here it lifts the sprite above white.
        float lift = min(in.glow * 1.5, 1.5) * saturate(in.color.a * fall) / max(a, 0.01);
        SceneTargets out;
        out.color = half4(half3(in.color.rgb * (1.0 + 0.6 * lift)), half(a));
        // Only alpha is written (blend add): +2 marks the pixel reactive for TAA.
        out.motion = half4(0.0, 0.0, 0.0, 2.0);
        return out;
    }
    #if NATIVE_RT
    // "GI probes" debug view: every probe as a small sphere, each point of it lit by the probe's
    // ambient cube in that direction; a probe marked as in rock is dark red. Drawn into the scene.
    struct ProbeDotOut { float4 position [[position]]; float2 uv; uint probe [[flat]]; };
    vertex ProbeDotOut nativeProbeDebugVertex(uint id [[vertex_id]], uint instance [[instance_id]],
                                              constant float4* u [[buffer(1)]], constant float4* grid [[buffer(4)]]) {
        constexpr float2 corners[6] = {float2(-1,-1), float2(1,-1), float2(1,1),
                                        float2(-1,-1), float2(1,1), float2(-1,1)};
        int3 local = int3(int(instance) % PROBE_N, (int(instance) / PROBE_N) % PROBE_N, int(instance) / (PROBE_N * PROBE_N));
        float3 c = probeCellPos(int3(grid[0].xyz) + local, grid);
        float2 k = corners[id];
        float r = 1.1;
        float3 p = c + u[1].xyz * (r * k.x) + u[2].xyz * (r * k.y);
        float3 d = p - u[0].xyz;
        float z = dot(d, u[3].xyz);
        float n = u[2].w, f = u[3].w;
        return {float4(dot(d, u[1].xyz) * u[0].w + u[67].x * z, dot(d, u[2].xyz) * u[1].w + u[67].y * z, f * (z - n) / (f - n), z),
                k, instance};
    }
    fragment SceneTargets nativeProbeDebugFragment(ProbeDotOut in [[stage_in]], constant float4* u [[buffer(1)]],
                                                   constant float4* grid [[buffer(4)]], texture2d<float> probes [[texture(0)]]) {
        float d2 = dot(in.uv, in.uv);
        if (d2 >= 1.0) discard_fragment();
        int3 local = int3(int(in.probe) % PROBE_N, (int(in.probe) / PROBE_N) % PROBE_N, int(in.probe) / (PROBE_N * PROBE_N));
        int3 cell = int3(grid[0].xyz) + local;
        // The sphere's normal, from its facing disc: right, up, and back toward the camera.
        float3 nrm = normalize(u[1].xyz * in.uv.x + u[2].xyz * in.uv.y - u[3].xyz * sqrt(1.0 - d2));
        float3 rgb = probeLive(probes, cell) ? probeEval(probes, cell, nrm) : float3(0.35, 0.02, 0.02);
        SceneTargets out;
        out.color = half4(half3(rgb), 1.0h);
        out.motion = half4(0.0, 0.0, 0.0, 2.0);
        return out;
    }
    #endif
    float nativeViewDepth(float depth, constant float4* u) {
        float n = u[2].w, f = u[3].w;
        return n * f / (f - depth * (f - n));
    }
    float3 nativeViewRay(float2 uv, constant float4* u) {
        return float3((uv.x * 2.0 - 1.0) / u[0].w, (1.0 - uv.y * 2.0) / u[1].w, 1.0);
    }
    float3 nativeViewPosition(float2 uv, float depth, constant float4* u) {
        return nativeViewRay(uv, u) * nativeViewDepth(depth, u);
    }
    float fogSunVisibility(float3 p, constant float4* u, depth2d<float> shadow) {
        if (u[27].x < 0.5) return 1.0;
        float3 clip = nativeShadowPosition(p, u).xyz;
        float2 uv = clip.xy * float2(0.5, -0.5) + 0.5;
        if (any(uv < 0.01) || any(uv > 0.99) || clip.z <= 0.0 || clip.z >= 1.0) return 1.0;
        constexpr sampler compare(filter::nearest, address::clamp_to_edge, compare_func::less_equal);
        return shadow.sample_compare(compare, uv, clip.z - 0.004);
    }
    float fogPointVisibility(float3 delta, float distance, float range, depth2d<float> atlas) {
        if (distance < 14.5) return 1.0;
        uint face = nativePointFaceIndex(delta);
        float3 axis = nativePointFace(delta, face);
        float edge = 0.5 / float(atlas.get_height());
        float2 uv = clamp(axis.xy / axis.z * float2(0.5, -0.5) + 0.5, edge, 1.0 - edge);
        constexpr sampler compare(filter::nearest, address::clamp_to_edge, compare_func::less_equal);
        return atlas.sample_compare(compare, float2((float(face) + uv.x) / 6.0, uv.y), distance / range - 0.016);
    }
    float nativeFogNoise(float3 p, float time) {
        float3 q = p * float3(0.026, 0.026, 0.048) + time * float3(0.22, 0.09, 0.04);
        float n = sin(q.x + cos(q.y * 1.13 + q.z)) * cos(q.y - sin(q.x * 0.87 - q.z * 0.7));
        float3 fine = p * float3(0.062, 0.058, 0.085) - time * float3(0.30, -0.18, 0.06);
        return clamp(0.72 + 0.54 * n + 0.34 * sin(fine.x + fine.y * 0.7) * cos(fine.y - fine.x * 0.6 + fine.z), 0.12, 1.65);
    }
    float4 nativeMarchFog(float2 uv, float depthSample, depth2d<float> sun, depth2d<float> point, constant float4* u,
                          float stepJitter, bool fogRT RT_PARAMS) {
        float3 view = nativeViewRay(uv, u);
        float rayScale = length(view);
        float3 ray = (u[1].xyz * view.x + u[2].xyz * view.y + u[3].xyz) / rayScale;
        float3 eye = u[0].xyz;
        float start = max(14.0, u[2].w * rayScale);
        float end = depthSample >= 1.0 ? 420.0 : min(nativeViewDepth(depthSample, u) * rayScale, 460.0);
        float top = u[47].x;
        bool spot = u[88].w > 0.5;
        float ceiling = max(top + 46.0, spot ? u[88].z + 24.0 : -1e9);
        if (ray.z < -0.0001) start = max(start, (ceiling - eye.z) / ray.z);
        else if (ray.z > 0.0001) end = min(end, (ceiling - eye.z) / ray.z);
        else if (eye.z > ceiling) return float4(0.0);
        float span = end - start;
        if (span < 1.5) return float4(0.0);

        // Reject clearings outside this ray before the march (their swirl reaches 1.5 radii).
        float2 first = (eye + ray * start).xy;
        float2 along = ray.xy * span;
        float invLength = 1.0 / max(dot(along, along), 0.0001);
        ushort mask = 0;
        for (uint i = 0; i < uint(u[48].w); i++) {
            float4 wk = u[49 + i];
            float2 d = wk.xy - first;
            float2 gap = d - along * saturate(dot(d, along) * invLength);
            if (dot(gap, gap) < wk.z * wk.z * 2.25) mask |= ushort(1 << i);
        }
        // Likewise the lights: one whose reach misses the whole segment adds nothing at any step
        // (its burn sphere is a quarter of that reach), so the march skips it.
        float3 segA = eye + ray * start;
        uint lightMask = 0, burnMask = 0;
        for (int j = 0; j < min(4, int(u[10].w)); j++) {
            float4 pos = u[11 + j * 2];
            float t = clamp(dot(pos.xyz - segA, ray), 0.0, span);
            float3 gap = segA + ray * t - pos.xyz;
            float gap2 = dot(gap, gap);
            if (gap2 < pos.w * pos.w) {
                lightMask |= 1u << j;
                // Most rays reach the light but miss its much smaller clearing.
                // Pad the segment test for rounding at the smoothstep boundary.
                float clearR = clamp(pos.w * 0.25, 1.0, 50.0) + 0.01;
                if (gap2 < clearR * clearR) burnMask |= 1u << j;
            }
        }

        float thick = smoothstep(0.20, 0.52, u[46].w);
        float sigma = (0.00125 * u[47].w + 0.0092 * thick) * u[47].z;
        float3 ambient = mix(u[46].xyz, u[5].xyz * 0.55 + u[10].xyz * 0.45, 0.38);
        float sunPhase = 0.34 + 0.35 * pow(saturate(dot(ray, u[7].xyz)), 4.0);
        float3 directional = u[8].xyz * (sunPhase * (0.75 + 1.35 * thick) * u[48].x);
        float transmittance = 1.0;
        float3 scatter = float3(0);
        int steps = int(u[48].z);
        float dt = span / float(steps);
        // Traced visibility is kept for two steps: a step apart the answer rarely changes, the fog
        // blends most of last frame in anyway, and the rays were half the march's cost.
        float tracedSun = 1.0;
        float tracedPoint[4] = { 1.0, 1.0, 1.0, 1.0 };
        for (int i = 0; i < steps; i++) {
            bool trace = (i & 1) == 0;
            float3 p = eye + ray * (start + (float(i) + stepJitter) * dt);
            // A spot cone (Tideglass's lighthouse) lights the air above the mist layer too.
            if (spot) {
                float3 sv = p - u[88].xyz;
                float sd = length(sv);
                if (sd > 2.0 && sd < u[90].w) {
                    float align = dot(sv / sd, u[89].xyz);
                    if (align > u[89].w) {
                        float fall = 1.0 - sd / u[90].w;
                        float beam = smoothstep(u[89].w, min(0.999, u[89].w + 0.045), align) * fall * fall;
                        scatter += nativeLinear(u[90].xyz) * (transmittance * beam * 0.0085 * dt);
                    }
                }
            }
            float h = p.z - top;
            float height = exp(-max(0.0, h) / max(15.0, u[47].y * 1.75));
            height *= 0.42 + 1.05 * (1.0 - smoothstep(-3.0, 20.0, h));
            if (height < 0.015) continue;
            // Wakes hollow out the mist, pile it on their rim, and curl the noise around moving ones.
            float parting = 1.0, rim = 0.0;
            float2 swirl = 0.0;
            for (ushort remaining = mask; remaining != 0; remaining &= remaining - 1) {
                uint index = ctz(uint(remaining));
                float4 wk = u[49 + index];
                float2 off = p.xy - wk.xy;
                float dist = length(off);
                if (dist >= wk.z * 1.5) continue;
                float d = min(dist / max(wk.z, 1.0), 1.5);
                parting *= 1.0 - 0.88 * wk.w * (1.0 - smoothstep(0.12, 1.02, d));
                float2 vel = fogWakeVelocity(index, u);
                float speed = length(vel);
                float ring = exp(-(d - 0.94) * (d - 0.94) * 6.5) * wk.w;
                float2 perp = dist > 0.1 ? float2(-off.y, off.x) / dist : float2(0.0);
                if (speed > 0.05) {
                    swirl += (vel * 14.0 + perp * (speed * 12.0)) * ring;
                    rim += ring * min(0.85, speed * 0.5);
                } else {
                    swirl += perp * (ring * 6.5);
                }
            }
            // Flames burn the air around them clear: a sphere around each point light, a quarter of its
            // reach (at most 50 units), so the flame reads crisply and its glow stays a halo further out.
            float burn = 1.0;
            for (uint remaining = burnMask; remaining != 0; remaining &= remaining - 1) {
                uint j = ctz(remaining);
                float4 pos = u[11 + j * 2];
                float clearR = min(pos.w * 0.25, 50.0);
                burn *= smoothstep(0.35, 1.0, distance(p, pos.xyz) / max(clearR, 1.0));
            }
            float extinction = sigma * height * nativeFogNoise(p + float3(swirl, 0.0), u[5].w) * (parting + rim) * burn;
            float weight = min(transmittance - 0.38, transmittance * (1.0 - exp(-extinction * dt)));
            float3 light = ambient * (0.20 + 0.32 * thick);
            float sunVis = 1.0;
            #if NATIVE_RT
            if (u[79].w > 0.5) {
                if (trace) tracedSun = (u[27].x > 0.5 && rtOccluded(p, u[7].xyz, 300.0, rtScene)) ? 0.0 : 1.0;
                sunVis = tracedSun;
            } else
            #endif
            {
                sunVis = fogSunVisibility(p, u, sun);
            }
            light += directional * sunVis;
            for (int j = 0; j < min(4, int(u[10].w)); j++) {
                if (!(lightMask & (1u << j))) continue;
                float4 pos = u[11 + j * 2];
                float3 delta = p - pos.xyz;
                float d2 = dot(delta, delta);
                if (d2 >= pos.w * pos.w) continue;
                float d = sqrt(d2);
                float range = 1.0 - d / pos.w;
                float4 rgb = u[12 + j * 2];
                float energy = rgb.w * range * range;
                if (energy < 0.005) continue;
                float visibility = 1.0;
                #if NATIVE_RT
                // Traced shafts from the two brightest lights (the shadow-mapped one included); one
                // where the frame traces fewer than four (caves: u[79].w = 2).
                if (u[79].w > 0.5 && j < (u[79].w > 3.5 ? 2 : 1) && j + 1 != int(u[27].z)) {
                    if (trace) tracedPoint[j] = (d > 10.0 && rtOccluded(p, -delta / d, d - 10.0, rtScene)) ? 0.0 : 1.0;
                    visibility = tracedPoint[j];
                }
                #endif
                if (j + 1 == int(u[27].z)) {
                    #if NATIVE_RT
                    if (u[79].w > 0.5 || fogRT) {
                        float hole = max(2.0, u[8].w);
                        if (trace) tracedPoint[j] = (d > hole && rtOccluded(p, -delta / d, d - hole, rtScene)) ? 0.0 : 1.0;
                        visibility = tracedPoint[j];
                    } else
                    #endif
                    {
                        visibility = fogPointVisibility(delta, d, pos.w, point);
                    }
                }
                light += rgb.xyz * (energy * visibility * (0.45 + thick * 0.38) * u[48].y);
            }
            scatter += nativeLinear(light) * weight;
            transmittance -= weight;
            if (transmittance <= 0.381) break;
        }
        return float4(scatter, 1.0 - transmittance);
    }
    // Fused volumetric fog march + temporal reprojection: eliminates the intermediate fogVolume pass.
    fragment half4 nativeVolume(PresentOut in [[stage_in]], depth2d<float> depth [[texture(0)]],
                                texture2d<half> hist [[texture(2)]], depth2d<float> sun [[texture(3)]],
                                depth2d<float> point [[texture(4)]], texture2d<float> blueNoise [[texture(7)]],
                                constant float4* u [[buffer(1)]], constant float2& params [[buffer(0)]] RT_BIND) {
        constexpr sampler nearest(filter::nearest, address::clamp_to_edge);
        constexpr sampler linear(filter::linear, address::clamp_to_edge);
        float raw = depth.sample(nearest, in.uv);
        float jitter = u[79].z > 0.5
            ? fract(blueNoise.read(uint2(in.position.xy) & 63u).r + u[78].w * 0.6180340) : 0.5;
        float4 cur = nativeMarchFog(in.uv, raw, sun, point, u, jitter, params.y > 0.5 RT_ARGS);
        if (params.x < 0.5) return half4(cur);
        float z = raw >= 1.0 ? 360.0 : min(nativeViewDepth(raw, u), 360.0);
        float3 v = nativeViewRay(in.uv, u) * z;
        float3 d = u[0].xyz + u[1].xyz * v.x + u[2].xyz * v.y + u[3].xyz * v.z - u[68].xyz;
        float pz = dot(d, u[71].xyz);
        if (pz <= u[70].w) return half4(cur);
        float2 ndc = float2(dot(d, u[69].xyz) * u[68].w, dot(d, u[70].xyz) * u[69].w) / pz;
        float2 prev = float2(ndc.x * 0.5 + 0.5, 0.5 - ndc.y * 0.5);
        if (any(prev < 0.005) || any(prev > 0.995)) return half4(cur);
        float4 old = float4(hist.sample(linear, prev));
        return half4(mix(cur, old, 0.72));
    }

    half4 nativeFogSample(float2 uv, depth2d<float> depth, texture2d<half> volume,
                          depth2d<float> sun, depth2d<float> point, constant float4* u RT_PARAMS) {
        constexpr sampler nearest(filter::nearest, address::clamp_to_edge);
        float rawDepth = depth.sample(nearest, uv);
        float z = nativeViewDepth(rawDepth, u);
        float2 dims = float2(volume.get_width(), volume.get_height());
        float2 grid = uv * dims - 0.5;
        float2 base = floor(grid), frac = fract(grid);
        float4 sum = float4(0);
        float weights = 0.0;
        for (uint i = 0; i < 4; i++) {
            float2 offset = float2(i & 1, i >> 1);
            float2 p = (clamp(base + offset, float2(0), dims - 1.0) + 0.5) / dims;
            float sampleZ = nativeViewDepth(depth.sample(nearest, p), u);
            float2 bilinear = mix(1.0 - frac, frac, offset);
            float weight = bilinear.x * bilinear.y * exp(-abs(sampleZ - z) / max(2.0, z * 0.022));
            sum += float4(volume.sample(nearest, p)) * weight;
            weights += weight;
        }
        // Thin blades and silhouettes can miss all four half-resolution taps.
        // Integrate to the actual surface depth when the taps disagree.
        if (weights >= 0.12) return half4(sum / weights);
        float4 local = nativeMarchFog(uv, rawDepth, sun, point, u, 0.5, false RT_ARGS);
        float confidence = smoothstep(0.015, 0.12, weights);
        return half4(mix(local, sum / max(weights, 0.015), confidence));
    }
    fragment half4 nativeVolumeResolve(PresentOut in [[stage_in]], depth2d<float> depth [[texture(0)]],
                                       texture2d<half> volume [[texture(1)]], depth2d<float> sun [[texture(3)]],
                                       depth2d<float> point [[texture(4)]], constant float4* u [[buffer(1)]] RT_BIND) {
        return nativeFogSample(in.uv, depth, volume, sun, point, u RT_ARGS);
    }
    fragment half4 nativeVolumeDebug(PresentOut in [[stage_in]], depth2d<float> depth [[texture(0)]],
                                     texture2d<half> volume [[texture(1)]], depth2d<float> sun [[texture(3)]],
                                     depth2d<float> point [[texture(4)]], constant float4* u [[buffer(1)]] RT_BIND) {
        half4 fog = nativeFogSample(in.uv, depth, volume, sun, point, u RT_ARGS);
        return half4(half3(fog.a * half(0.65)) + fog.rgb * half(1.7), 1.0);
    }
    fragment half4 nativeAO(PresentOut in [[stage_in]], depth2d<float> depth [[texture(0)]],
                             constant float4* u [[buffer(1)]]) {
        constexpr sampler nearest(filter::nearest, address::clamp_to_edge);
        float raw = depth.sample(nearest, in.uv);
        float3 center = nativeViewPosition(in.uv, raw, u);
        float3 normal = normalize(cross(dfdx(center), dfdy(center)));
        if (raw >= 1.0) return half4(1.0);
        constexpr float radius = 11.0;
        float2 size = float2(depth.get_width(), depth.get_height());
        float pixels = clamp(radius * 0.5 * u[0].w * size.x / center.z, 1.5, 5.0);
        constexpr float2 taps[6] = {float2(1,0), float2(-1,0), float2(0,1), float2(0,-1),
                                     float2(0.5,0.5), float2(-0.5,-0.5)};
        float occ = 0.0;
        for (uint i = 0; i < 6; i++) {
            float2 uv = in.uv + round(taps[i] * pixels) / size;
            if (any(uv <= 0.0) || any(uv >= 1.0)) continue;
            float3 delta = nativeViewPosition(uv, depth.sample(nearest, uv), u) - center;
            float d = max(length(delta), 0.001);
            occ += max(dot(normal, delta / d) - 0.12, 0.0) * (1.0 - smoothstep(1.5, radius, d));
        }
        return half4(half3(1.0 - occ * 0.08), 1.0);
    }
    fragment half4 nativeBloomExtract(PresentOut in [[stage_in]], texture2d<half> scene [[texture(0)]]) {
        constexpr sampler linearSample(filter::linear, address::clamp_to_edge);
        half3 rgb = scene.sample(linearSample, in.uv).rgb;
        half peak = max(rgb.r, max(rgb.g, rgb.b));
        half shoulder = clamp(peak - half(0.48), half(0), half(0.28));
        half energy = max(peak - half(0.76), half(0)) + shoulder * shoulder / half(0.56);
        return half4(rgb * (energy / max(peak, half(0.001))), 1);
    }
    fragment half4 nativeBloomBlur(PresentOut in [[stage_in]], texture2d<half> source [[texture(0)]],
                                   constant float2& step [[buffer(0)]]) {
        constexpr sampler linearSample(filter::linear, address::clamp_to_edge);
        half3 c = source.sample(linearSample, in.uv).rgb * half(0.227027);
        c += (source.sample(linearSample, in.uv + step * 1.384615).rgb
            + source.sample(linearSample, in.uv - step * 1.384615).rgb) * half(0.316216);
        c += (source.sample(linearSample, in.uv + step * 3.230769).rgb
            + source.sample(linearSample, in.uv - step * 3.230769).rgb) * half(0.070270);
        return half4(c, 1);
    }
    fragment half4 nativeBloomAdd(PresentOut in [[stage_in]], texture2d<half> source [[texture(0)]],
                                  texture2d<half> wide [[texture(1)]], constant float2& gains [[buffer(2)]]) {
        constexpr sampler linearSample(filter::linear, address::clamp_to_edge);
        half3 rgb = source.sample(linearSample, in.uv).rgb * half(gains.x);
        if (gains.y > 0.0) rgb += wide.sample(linearSample, in.uv).rgb * half(gains.y);
        return half4(rgb, 1);
    }
    fragment half4 nativePresentFragment(PresentOut in [[stage_in]], texture2d<half> scene [[texture(0)]],
                                          constant float& limit [[buffer(0)]]) {
        constexpr sampler pixelSampler(filter::nearest, address::clamp_to_edge);
        return half4(min(scene.sample(pixelSampler, in.uv).rgb, half3(limit)), 1.0);
    }

    // Temporal AA, ported from shared/arcade/gpu/shaders/taa.ts. Motion comes from the
    // scene's motion target: last frame's camera (u[68...71]) plus each mover's own
    // motion from the shared framebuffer. The sky, which writes none, is rebuilt
    // from depth and projected with last frame's camera.
    half3 taaYCoCg(half3 c) {
        return half3(dot(c, half3(0.25h, 0.5h, 0.25h)), dot(c, half3(0.5h, 0.0h, -0.5h)), dot(c, half3(-0.25h, 0.5h, -0.25h)));
    }
    half3 taaRGB(half3 c) { return half3(c.x + c.y - c.z, c.x + c.z, c.x - c.y - c.z); }
    // 5-tap Catmull-Rom (the corner taps dropped): a sharp history read.
    half3 taaHistory(texture2d<half> hist, float2 uv) {
        constexpr sampler s(filter::linear, address::clamp_to_edge);
        float2 sz = float2(hist.get_width(), hist.get_height());
        float2 p = uv * sz;
        float2 t1 = floor(p - 0.5) + 0.5;
        float2 f = p - t1;
        float2 w0 = f * (-0.5 + f * (1.0 - 0.5 * f));
        float2 w1 = 1.0 + f * f * (-2.5 + 1.5 * f);
        float2 w2 = f * (0.5 + f * (2.0 - 1.5 * f));
        float2 w3 = f * f * (-0.5 + 0.5 * f);
        float2 w12 = w1 + w2;
        float2 tc0 = (t1 - 1.0) / sz, tc3 = (t1 + 2.0) / sz, tc12 = (t1 + w2 / w12) / sz;
        half3 r = hist.sample(s, float2(tc12.x, tc0.y)).rgb * half(w12.x * w0.y)
                + hist.sample(s, float2(tc0.x, tc12.y)).rgb * half(w0.x * w12.y)
                + hist.sample(s, tc12).rgb * half(w12.x * w12.y)
                + hist.sample(s, float2(tc3.x, tc12.y)).rgb * half(w3.x * w12.y)
                + hist.sample(s, float2(tc12.x, tc3.y)).rgb * half(w12.x * w3.y);
        half w = half(w12.x * w0.y + w0.x * w12.y + w12.x * w12.y + w3.x * w12.y + w12.x * w3.y);
        return max(r / w, half3(0.0h));
    }
    // Where an unjittered screen position was last frame; z = last frame's view depth.
    float3 taaReproject(float2 uv, float rawDepth, constant float4* u) {
        float3 v = nativeViewPosition(uv, rawDepth, u);
        float3 p = u[0].xyz + u[1].xyz * v.x + u[2].xyz * v.y + u[3].xyz * v.z;
        float3 d = p - u[68].xyz;
        float z = dot(d, u[71].xyz);
        if (z <= u[70].w) return float3(-1.0, -1.0, z);
        float2 ndc = float2(dot(d, u[69].xyz) * u[68].w, dot(d, u[70].xyz) * u[69].w) / z;
        return float3(ndc.x * 0.5 + 0.5, 0.5 - ndc.y * 0.5, z);
    }
    // p: x = history valid, y = sample falloff (upscaling), z = output peak, w = upscaling.
    fragment half4 nativeTAA(PresentOut in [[stage_in]], texture2d<half> cur [[texture(0)]],
                             depth2d<float> depth [[texture(1)]], depth2d<float> prevDepth [[texture(2)]],
                             texture2d<half> hist [[texture(3)]], texture2d<float> motion [[texture(4)]],
                             constant float4* u [[buffer(1)]],
                             constant float4& p [[buffer(0)]]) {
        float2 outSz = float2(hist.get_width(), hist.get_height());
        float2 rSz = float2(cur.get_width(), cur.get_height());
        int2 rMax = int2(rSz) - 1;
        float2 uv = in.position.xy / outSz;
        // Jitter in texture space (NDC y points up): this frame's, and last frame's.
        float2 jitUv = float2(u[67].x, -u[67].y) * 0.5;
        float2 prevJitUv = float2(u[67].z, -u[67].w) * 0.5;
        bool upscale = p.w > 0.5;
        float2 pj = uv * rSz + jitUv * rSz;
        int2 c0 = upscale ? int2(floor(pj)) : int2(in.position.xy);
        float2 outPerR = outSz / rSz;

        half3 m1 = half3(0.0h), m2 = half3(0.0h);
        half4 acc = half4(0.0h);
        half wSum = 0.0h, wMax = 0.0h;
        float nearD = 2.0;
        int2 nearPx = clamp(c0, int2(0), rMax);
        for (int y = -1; y <= 1; y++) {
            for (int x = -1; x <= 1; x++) {
                int2 q = clamp(c0 + int2(x, y), int2(0), rMax);
                half4 c = cur.read(uint2(q));
                if (upscale) {
                    // Distance in output pixels: rational approximation of exp(-p.y * d^2).
                    float2 d = (float2(c0 + int2(x, y)) + 0.5 - pj) * outPerR;
                    float t = p.y * dot(d, d);
                    half w = half(1.0 / (1.0 + t + 0.5 * t * t));
                    acc += c * w;
                    wSum += w;
                    wMax = max(wMax, w);
                }
                half3 yc = taaYCoCg(c.rgb);
                m1 += yc;
                m2 += yc * yc;
                float dz = depth.read(uint2(q));
                if (dz < nearD) { nearD = dz; nearPx = q; }
            }
        }
        half4 now = upscale ? acc / max(wSum, 1e-4h) : cur.read(uint2(clamp(c0, int2(0), rMax)));
        if (!upscale) wMax = 1.0h;
        if (p.x < 0.5) return now;
        half3 mean = m1 * (1.0h / 9.0h);
        half3 sigma = sqrt(max(m2 * (1.0h / 9.0h) - mean * mean, half3(0.0h)));

        // The nearest surface's motion, so a moving edge carries its own history.
        // back: xy = uv offset to last frame, z = last frame's view depth.
        // Alpha: 1 = surface motion, 0 = none (sky), plus 2 per glow sprite on top (reactive).
        float4 mv = motion.read(uint2(nearPx));
        bool reactive = motion.read(uint2(clamp(c0, int2(0), rMax))).a > 1.5;
        float3 back;
        if (fmod(mv.a, 2.0) > 0.5) {
            back = mv.xyz;
        } else {
            // Surfaces always write motion; none means it was behind last frame's camera.
            if (nearD < 1.0) return now;
            float2 nearUv = (float2(nearPx) + 0.5) / rSz - jitUv;
            float3 sky = taaReproject(nearUv, nearD, u);
            if (sky.x < 0.0) return now;
            back = float3(sky.xy - nearUv, sky.z);
        }
        float2 prevUv = uv + back.xy;
        if (any(prevUv < 0.0) || any(prevUv > 1.0)) return now;

        // Disocclusion: 5-tap cross around where this was last frame.
        float2 prevDepthUv = prevUv + prevJitUv;
        int2 prevPx = int2(clamp(prevDepthUv, 0.0, 0.9999) * rSz);
        float oldDepth = prevDepth.read(uint2(prevPx));
        oldDepth = min(oldDepth, prevDepth.read(uint2(clamp(prevPx + int2(-1, 0), int2(0), rMax))));
        oldDepth = min(oldDepth, prevDepth.read(uint2(clamp(prevPx + int2( 1, 0), int2(0), rMax))));
        oldDepth = min(oldDepth, prevDepth.read(uint2(clamp(prevPx + int2( 0,-1), int2(0), rMax))));
        oldDepth = min(oldDepth, prevDepth.read(uint2(clamp(prevPx + int2( 0, 1), int2(0), rMax))));
        float n = u[70].w, f = u[71].w;
        float oldZ = n * f / (f - oldDepth * (f - n));
        bool moved = (nearD >= 1.0) != (oldDepth >= 1.0) ||
            (nearD < 1.0 && abs(back.z - oldZ) > max(1.0, back.z * 0.03));

        // Clip the history toward the neighbourhood's colour box.
        half3 h = taaYCoCg(taaHistory(hist, prevUv));
        half boxK = moved ? 0.6h : 1.25h;
        half3 lo = mean - sigma * boxK, hi = mean + sigma * boxK;
        half3 ctr = 0.5h * (lo + hi), ext = max(0.5h * (hi - lo), half3(1e-4h));
        half3 rel = (h - ctr) / ext;
        half m = max(abs(rel.x), max(abs(rel.y), abs(rel.z)));
        if (m > 1.0h) h = ctr + (h - ctr) / m;

        // Faster pixels lean on this frame.
        half speedPx = half(length((prevUv - uv) * rSz));
        half a = upscale ? max(mix(0.12h, 0.4h, saturate(speedPx * 0.125h)), moved ? 0.3h : 0.0h) * wMax
                         : max(mix(0.1h, 0.35h, saturate(speedPx * 0.125h)), moved ? 0.3h : 0.0h);
        // Sprites carry no motion of their own: lean on this frame so they do not smear.
        if (reactive) a = max(a, 0.55h * (upscale ? wMax : 1.0h));
        half3 col = mix(taaRGB(h), now.rgb, a);
        return half4(clamp(col, half3(0.0h), half3(half(p.z))), 1.0h);
    }
    // To the drawable. After temporal upscaling it sharpens (contrast-adaptive, as AMD's CAS).
    float3 nativeEncode(float3 x) {
        x = max(x, 0.0);
        return select(x * 12.92, 1.055 * pow(x, float3(1.0 / 2.4)) - 0.055, x > 0.0031308);
    }
    // Depth of field (dof.ts): blur amount at view depth z for focus f = (distance, amount),
    // tilt-shift shaped: a band round the subject stays sharp, nearer ground and the far world soften.
    float dofNear(float z, float2 f) { return (1.0 - smoothstep(f.x * 0.3, f.x * 0.72, z)) * 0.7 * f.y; }
    float dofCoc(float z, float2 f) { return max(smoothstep(f.x * 1.2, f.x * 2.8, z) * f.y, dofNear(z, f)); }
    // Blur amount at half res, raised by the near-field spill: a blurred object right in front of
    // the camera spreads over what lies behind it, as a lens does (two rings of nearer neighbours).
    fragment half4 nativeDOFCoc(PresentOut in [[stage_in]], depth2d<float> depth [[texture(1)]],
                                constant float4* u [[buffer(1)]], constant float2& f [[buffer(2)]]) {
        constexpr sampler nearest(filter::nearest, address::clamp_to_edge);
        float z = nativeViewDepth(depth.sample(nearest, in.uv), u);
        float2 radius = 5.0 / 320.0 * float2(float(depth.get_height()) / float(depth.get_width()), 1.0);
        float spill = 0.0;
        for (int i = 0; i < 8; i++) {
            float a = float(i) * 0.785398 + 0.39;
            float2 o = float2(cos(a), sin(a)) * radius;
            float z1 = nativeViewDepth(depth.sample(nearest, in.uv + o), u);
            float z2 = nativeViewDepth(depth.sample(nearest, in.uv + o * 2.0), u);
            if (z1 < z) spill = max(spill, dofNear(z1, f));
            if (z2 < z) spill = max(spill, dofNear(z2, f) * 0.5);
        }
        return half4(half(saturate(max(dofCoc(z, f), spill))), 0.0, 0.0, 1.0);
    }
    // p: xy = tap step (uv), z = first pass (blur amount from depth; later, from alpha).
    fragment half4 nativeDOF(PresentOut in [[stage_in]], texture2d<float> src [[texture(0)]],
                             depth2d<float> depth [[texture(1)]], constant float4* u [[buffer(1)]],
                             constant float4& p [[buffer(0)]], constant float2& focus [[buffer(2)]]) {
        constexpr sampler linear(filter::linear, address::clamp_to_edge);
        constexpr sampler nearest(filter::nearest, address::clamp_to_edge);
        constexpr float wts[5] = {0.227027, 0.1945946, 0.1216216, 0.054054, 0.016216};
        float2 d = p.xy;
        float3 acc = 0.0;
        float wAcc = 0.0;
        for (int i = -4; i <= 4; i++) {
            float2 q = saturate(in.uv + d * float(i));
            float4 s = src.sample(linear, q);
            float c = p.z > 0.5 ? dofCoc(nativeViewDepth(depth.sample(nearest, q), u), focus) : s.a;
            float w = wts[abs(i)] * c;
            acc += s.rgb * w;
            wAcc += w;
        }
        float3 rgb = wAcc > 1e-4 ? acc / wAcc : src.sample(linear, in.uv).rgb;
        return half4(half3(rgb), half(saturate(wAcc)));
    }
    // p: x = output peak, y = sharpen (0 = off), z = vignette, w = grain.
    // q: x = grain seed, y = history pixels per game pixel (the grain holds one value per game pixel),
    //    zw = depth-of-field focus (distance, amount; 0 = off).
    fragment half4 nativeFinish(PresentOut in [[stage_in]], texture2d<half> scene [[texture(0)]],
                                texture2d<half> soft [[texture(1)]], texture2d<half> coc [[texture(2)]],
                                constant float4& p [[buffer(0)]], constant float4& q [[buffer(1)]],
                                constant float4* u [[buffer(2)]]) {
        int2 mx = int2(scene.get_width(), scene.get_height()) - 1;
        int2 px = clamp(int2(in.uv * float2(mx + 1)), int2(0), mx);
        // Heat shimmer (u[110...113], as comp.ts): rows above a fire swim sideways a pixel or two.
        if (u[110].w > 0.0 || u[111].w > 0.0 || u[112].w > 0.0 || u[113].w > 0.0) {
            float shimmer = 0.0;
            for (int i = 0; i < 4; i++) {
                float4 h = u[110 + i];
                if (h.w <= 0.0) continue;
                float up = (h.y - in.uv.y) / h.z;
                float side = abs(in.uv.x - h.x) / max(h.z * 0.32 * float(mx.y + 1) / float(mx.x + 1), 1e-4);
                shimmer += h.w * smoothstep(-0.05, 0.2, up) * (1.0 - smoothstep(0.6, 1.25, up)) * (1.0 - smoothstep(0.45, 1.0, side));
            }
            if (shimmer > 0.0) {
                // In game rows (about 320 high), scaled to this target's supersampling.
                float scale = float(mx.y + 1) / 320.0;
                float wave = sin(in.uv.y * 320.0 * 0.55 - u[4].w * 9.0) * 1.6 * min(shimmer, 1.0) * scale;
                px.x = clamp(px.x + int(floor(wave + 0.5)), 0, mx.x);
            }
        }
        half3 rgb = scene.read(uint2(px)).rgb;
        if (p.y > 0.0) {
            half3 nn = scene.read(uint2(clamp(px + int2(0, 1), int2(0), mx))).rgb;
            half3 ss = scene.read(uint2(clamp(px - int2(0, 1), int2(0), mx))).rgb;
            half3 ee = scene.read(uint2(clamp(px + int2(1, 0), int2(0), mx))).rgb;
            half3 ww = scene.read(uint2(clamp(px - int2(1, 0), int2(0), mx))).rgb;
            half3 lo = min(rgb, min(min(nn, ss), min(ee, ww)));
            half3 hi = max(rgb, max(max(nn, ss), max(ee, ww)));
            half3 amp = sqrt(saturate(min(lo, 1.0h - hi) / max(hi, half3(1e-4h))));
            half3 k = amp * half(-1.0 / mix(8.0, 5.0, p.y));
            rgb = (rgb + (nn + ss + ee + ww) * k) / (1.0h + 4.0h * k);
        }
        if (q.w > 0.01) {
            constexpr sampler linear(filter::linear, address::clamp_to_edge);
            half fy = half(q.w);
            half4 blurred = soft.sample(linear, in.uv);
            // Stay sharp where few soft texels were gathered; at most two thirds soft.
            half k = coc.sample(linear, in.uv).r * 0.68h * smoothstep(0.05h, 0.35h, blurred.a);
            half3 e = mix(sqrt(max(rgb, half3(0.0h))), sqrt(max(blurred.rgb, half3(0.0h))), k);
            // A miniature's colour: a touch more saturation and contrast.
            half l = dot(e, half3(0.299h, 0.587h, 0.114h));
            e = mix(half3(l), e, 1.0h + 0.08h * fy);
            half3 dr = saturate(e);
            e += (dr * dr * (3.0h - 2.0h * dr) - dr) * (0.08h * fy);
            e = max(e, half3(0.0h));
            rgb = e * e;
        }
        // Vignette and grain as POST_FINISH_GLSL (comp.ts), in perceptual (gamma-2) space.
        if (p.z > 0.0 || p.w > 0.0) {
            half3 e = sqrt(max(rgb, half3(0.0h)));
            if (p.z > 0.0) {
                float2 v = in.uv * 2.0 - 1.0;
                e *= half(clamp(1.0 - smoothstep(0.32, 1.65, dot(v, v)) * min(0.65, p.z * 0.38), 0.25, 1.0));
            }
            if (p.w > 0.0) {
                float2 cell = q.y < 0.0 ? floor(in.position.xy / -q.y) : floor(float2(px) / max(q.y, 1.0));
                half n = half(nativeHash12(cell + float2(q.x * 17.3, q.x * 31.7)) - 0.5);
                e += n * half(0.045 * clamp(p.w / 180.0, 0.3, 1.0));
            }
            e = max(e, half3(0.0h));
            rgb = e * e;
        }
        return half4(clamp(rgb, half3(0.0h), half3(half(p.x))), 1.0h);
    }

    // Denoised traced GI (WebGL's GI-lit mode, traced): trace from the depth buffer, accumulate
    // over frames along the motion vectors, then an edge-aware à-trous blur. Next frame's world
    // shader reads the result where each surface was. rgb = indirect light to add (bounce and
    // half the sky light), a = ambient visibility.
    // `sz` is the GI grid (half the render size by default); depth is read at the matching texel.
    float giDepthAt(int2 px, float2 sz, depth2d<float> depth) {
        float2 dsz = float2(depth.get_width(), depth.get_height());
        int2 q = clamp(px, int2(0), int2(sz) - 1);
        return depth.read(uint2((float2(q) + 0.5) * dsz / sz));
    }
    float3 giWorld(int2 px, float2 sz, depth2d<float> depth, constant float4* u, thread float& raw) {
        raw = giDepthAt(px, sz, depth);
        float2 uv = (float2(clamp(px, int2(0), int2(sz) - 1)) + 0.5) / sz - float2(u[67].x, -u[67].y) * 0.5;
        float3 v = nativeViewPosition(uv, raw, u);
        return u[0].xyz + u[1].xyz * v.x + u[2].xyz * v.y + u[3].xyz * v.z;
    }
    // Face normal from depth: the flatter of the two neighbours on each axis (no smearing over edges).
    float3 giNormal(int2 px, float2 sz, depth2d<float> depth, constant float4* u, float3 p) {
        float r;
        float3 l = giWorld(px - int2(1, 0), sz, depth, u, r), rt = giWorld(px + int2(1, 0), sz, depth, u, r);
        float3 dn = giWorld(px + int2(0, 1), sz, depth, u, r), up = giWorld(px - int2(0, 1), sz, depth, u, r);
        float3 dx = length(rt - p) < length(p - l) ? rt - p : p - l;
        float3 dy = length(dn - p) < length(p - up) ? dn - p : p - up;
        float3 n = cross(dx, dy);
        n *= rsqrt(max(dot(n, n), 1e-12));
        return dot(n, u[0].xyz - p) < 0.0 ? -n : n;
    }
    struct GIHistory { half4 value [[color(0)]]; half4 count [[color(1)]]; };

    // Screen-space GI for devices without ray tracing (Apple TV A12/A15), after WebGL's AOGI_FS:
    // two slices round the surface normal, and on each side a horizon march over four distance
    // bands. A tap that rises above the horizon so far occludes (AO, near bands) and passes on
    // the light this frame's scene left there (bounce, all bands). Same output as the traced GI,
    // read by next frame's world shader: rgb = indirect light (plus half the sky light when there
    // is a sky, as the traced GI), a = ambient visibility.
    // params: xy = GI grid size, z = bounce gain, w = frame (blue-noise rotation).
    // Emitter glow gain. Bloom feeds GI, GI lights the scene, the scene feeds bloom: the loop has to
    // lose energy, so the glow is clamped and kept weak.
    #define SSGI_GLOW 0.8
    fragment half4 nativeSSGI(PresentOut in [[stage_in]], depth2d<float> depth [[texture(0)]],
                              texture2d<float> scene [[texture(1)]], texture2d<float> hist [[texture(2)]],
                              depth2d<float> prevDepth [[texture(3)]], texture2d<float> bloom [[texture(4)]],
                              texture2d<float> blueNoise [[texture(7)]],
                              constant float4* u [[buffer(1)]], constant float4& params [[buffer(0)]],
                              constant float& histValid [[buffer(2)]]) {
        // A port of WebGL's AOGI_FS (aogi.ts) in its GI-lit mode: GTAO visibility and bent normal,
        // horizon-visibility bounce over five distance bands per side, three slices a frame.
        // The scene it reads is already lit by last frame's GI, so light keeps bouncing.
        constexpr sampler linear(filter::linear, mip_filter::linear, address::clamp_to_edge);
        constexpr sampler nearest(filter::nearest, address::clamp_to_edge);
        float2 sz = params.xy;
        int2 px = int2(in.position.xy);
        float raw;
        float3 P = giWorld(px, sz, depth, u, raw);
        if (raw >= 1.0) {
            // Sky: the average ambient, so a surface moving into this pixel next frame isn't black.
            float3 avgAmb = u[77].z > 0.5 ? 0.25 * (u[5].xyz + u[6].xyz) : 0.0;
            return half4(half3(avgAmb), 1.0);
        }
        float3 eye = u[0].xyz;
        float3 V = normalize(eye - P);
        float3 N = giNormal(px, sz, depth, u, P);
        if (dot(N, V) < 0.0) N = -N;
        float2 jitter = float2(u[67].x, -u[67].y) * 0.5;
        float2 fullSz = float2(depth.get_width(), depth.get_height());
        // Base-resolution pixels (640 wide) per depth texel, so the bands keep their reach with Crisp.
        float detail = fullSz.x / 640.0;
        float z0 = dot(P - eye, u[3].xyz);
        // Projection to depth texels: uv = (x / z * u[0].w + 1) / 2, so pixels per unit at depth z.
        float focalPx = u[0].w * 0.5 * fullSz.x;
        float2 uv0 = (float2(px) + 0.5) / sz;
        float2 bn = blueNoise.read(uint2(px) & 63u).rg;
        float ang0 = fract(bn.x + params.w * 0.6180340) * M_PI_F;
        float jr = fract(bn.y + params.w * 0.6180340 * 1.6180339);
        constexpr float bands[6] = {0.5, 4.0, 8.0, 14.0, 34.0, 72.0};
        const float R_ao = 16.0, R_gi = 72.0;
        float visSum = 0.0, wSum = 0.0;
        float3 giAcc = 0.0, bentAcc = 0.0, glowAcc = 0.0;
        float glowW = 0.0;
        int slices = clamp(int(u[114].z), 1, 3);
        for (int k = 0; k < slices; k++) {
            float ang = ang0 + float(k) * (M_PI_F / float(slices));
            float2 d2 = float2(cos(ang), sin(ang));
            float3 dirW = u[1].xyz * d2.x + u[2].xyz * d2.y;
            float3 orthoDir = dirW - V * dot(dirW, V);
            float ol = length(orthoDir);
            if (ol < 1e-5) continue;
            orthoDir /= ol;
            float3 sliceN = cross(V, orthoDir);
            float3 projN = N - sliceN * dot(N, sliceN);
            float projNLen = length(projN);
            if (projNLen < 1e-5) continue;
            float3 nSlice = projN / projNLen;
            float cosN = saturate(dot(nSlice, V));
            float sinN = clamp(dot(nSlice, orthoDir), -1.0, 1.0);
            float nAng = atan2(sinN, cosN);
            float cBase[2] = {-sinN, sinN};
            float cMaxAo[2] = {-sinN, sinN};
            float cMaxGi[2] = {-sinN, sinN};
            float3 giSlice = 0.0;
            // Screen step: uv y runs down while the up vector runs up.
            float2 uvDir = float2(d2.x, -d2.y) / fullSz;
            for (int i = 0; i < 5; i++) {
                float ws = mix(bands[i], bands[i + 1], fract(jr + float(i) * 0.61803399));
                float stepPx = clamp(ws * focalPx / max(z0, 1.0), (float(i) + 1.0) * detail, 96.0 * detail);
                float tapLod = clamp(log2(stepPx) - 1.0, 0.75, 5.0);
                for (int side = 0; side < 2; side++) {
                    float2 suv = uv0 + uvDir * (side == 0 ? stepPx : -stepPx);
                    if (any(suv <= 0.0) || any(suv >= 1.0)) continue;
                    // Glow of emitters drawn without depth (flames, glowing pickups are billboards the
                    // horizon march can't see): their bloom around the point spills onto it.
                    float ug0 = ws / R_gi, fall0 = (1.0 - ug0 * ug0) * (1.0 - ug0 * ug0);
                    float3 glow = min(bloom.sample(linear, suv).rgb, 1.5);
                    if (all(isfinite(glow))) glowAcc += glow * fall0;
                    glowW += 1.0;
                    float sRaw = depth.sample(nearest, suv);
                    if (sRaw >= 1.0) continue;
                    float3 sv = nativeViewPosition(suv - jitter, sRaw, u);
                    float3 W = eye + u[1].xyz * sv.x + u[2].xyz * sv.y + u[3].xyz * sv.z - P;
                    float dist = length(W);
                    if (dist <= 0.25 || dist >= R_gi) continue;
                    float3 L = W / dist;
                    float rawCos = dot(L, V) - 0.035;
                    if (dist < R_ao) {
                        float ua = dist / R_ao;
                        cMaxAo[side] = max(cMaxAo[side], mix(cBase[side], rawCos, saturate(1.0 - ua * ua)));
                    }
                    if (rawCos > cMaxGi[side]) {
                        float nDotL = max(dot(N, L), 0.0);
                        if (nDotL > 0.02) {
                            float ug = dist / R_gi;
                            float fallGi = (1.0 - ug * ug) * (1.0 - ug * ug);
                            float dVis = saturate(rawCos - cMaxGi[side]);
                            float3 rad = min(scene.sample(linear, suv, level(tapLod)).rgb, 8.0);
                            if (all(isfinite(rad))) giSlice += rad * (nDotL * fallGi * dVis);
                        }
                        cMaxGi[side] = rawCos;
                    }
                }
            }
            float h1 = acos(clamp(cMaxAo[0], -1.0, 1.0));
            float h2 = acos(clamp(cMaxAo[1], -1.0, 1.0));
            float arc1 = 0.25 * (-cos(2.0 * h1 - nAng) + cosN + 2.0 * h1 * sinN);
            float arc2 = 0.25 * (-cos(2.0 * h2 + nAng) + cosN - 2.0 * h2 * sinN);
            float maxArc = max(cosN + nAng * sinN, 1e-4);
            visSum += projNLen * saturate((arc1 + arc2) / maxArc);
            // Bent normal: the cosine-weighted mean open direction of the slice (Jimenez 2016).
            float b0 = -acos(clamp(cMaxGi[1], -1.0, 1.0));
            float b1 = acos(clamp(cMaxGi[0], -1.0, 1.0));
            float t0 = (6.0 * sin(b0 - nAng) - sin(3.0 * b0 - nAng) + 6.0 * sin(b1 - nAng) - sin(3.0 * b1 - nAng)
                + 16.0 * sin(nAng) - 3.0 * (sin(b0 + nAng) + sin(b1 + nAng))) / 12.0;
            float t1 = (-cos(3.0 * b0 - nAng) - cos(3.0 * b1 - nAng) + 8.0 * cos(nAng)
                - 3.0 * (cos(b0 + nAng) + cos(b1 + nAng))) / 12.0;
            bentAcc += (orthoDir * t0 + V * t1) * projNLen;
            wSum += projNLen;
            giAcc += giSlice * projNLen;
        }
        float rawAo = saturate(visSum / max(wSum, 1e-4));
        float aoF = mix(1.0, pow(rawAo, 1.35), 0.78);
        float3 bounce = giAcc * (1.6 / max(wSum, 1e-4)) + glowAcc * (SSGI_GLOW / max(glowW, 1.0));
        float bl = length(bentAcc);
        float3 bent = bl > 1e-4 ? bentAcc / bl : N;
        if (dot(bent, N) < 0.05) bent = normalize(bent + N * (0.05 - dot(bent, N)));
        // Same output as the traced GI: rgb = bounce plus half the sky light (the world shader
        // keeps the other half of its ambient, times a), a = ambient visibility.
        float3 rgb = bounce * (0.34 * params.z);
        if (u[77].z > 0.5) {
            // The ground-to-sky ambient along the bent normal, tinted by the sky dome there relative
            // to its average (warm toward a sunset, cool toward the moon, neutral on average).
            float3 sky = mix(u[6].xyz, u[5].xyz, bent.z * 0.5 + 0.5);
            float3 dome = mix(u[76].xyz, u[75].xyz, smoothstep(0.0, 0.6, bent.z)) + skyScatter(bent, u[7].xyz, u[8].xyz);
            float3 avg = (u[75].xyz + u[76].xyz) * 0.5 + 1.0;
            sky *= clamp((dome + 1.0) / avg, float3(0.6), float3(1.8));
            rgb += 0.5 * sky * aoF;
        }
        float4 now = float4(rgb, aoF);
        // One NaN would spread through the filter, the history and the lit scene it reads back.
        if (!all(isfinite(now))) now = float4(0.0, 0.0, 0.0, 1.0);
        now.rgb = min(now.rgb, 3.0);
        // Temporal accumulation, as WebGL's resolve: about 16 frames on a still surface, 4 moving.
        if (histValid > 0.5) {
            float2 uvNow = uv0 - jitter;
            float3 back = taaReproject(uvNow, raw, u);
            if (all(back.xy > 0.0) && all(back.xy < 1.0)) {
                float od = prevDepth.sample(nearest, back.xy + float2(u[67].z, -u[67].w) * 0.5);
                float nz = u[70].w, fz = u[71].w;
                float oldZ = nz * fz / (fz - od * (fz - nz));
                if (od < 1.0 && abs(oldZ - back.z) < max(0.8, back.z * 0.04)) {
                    float movePx = length((back.xy - uvNow) * sz);
                    float4 old = hist.sample(nearest, back.xy);
                    if (all(isfinite(old))) now = mix(now, old, mix(0.94, 0.75, saturate(movePx / 4.0)));
                }
            }
        }
        return half4(now);
    }
    #if NATIVE_RT
    // Fused GI+AO ray trace + temporal accumulation: avoids intermediate giRaw write/read.
    fragment GIHistory nativeGITrace(PresentOut in [[stage_in]], depth2d<float> depth [[texture(0)]],
                                     depth2d<float> prevDepth [[texture(1)]], texture2d<float> hist [[texture(2)]],
                                     texture2d<float> count [[texture(3)]], texture2d<float> motion [[texture(4)]],
                                     texture2d<float> blueNoise [[texture(7)]], constant float4* u [[buffer(1)]],
                                     constant float4& params [[buffer(0)]], texture2d<float> probes [[texture(5)]],
                                     constant float4* grid [[buffer(4)]] RT_BIND) {
        constexpr sampler s(filter::linear, address::clamp_to_edge);
        float2 sz = params.xy;
        float valid = params.z;
        int2 px = int2(in.position.xy);
        float raw;
        float3 p = giWorld(px, sz, depth, u, raw);
        GIHistory out;
        if (raw >= 1.0) {
            out.value = half4(0.0, 0.0, 0.0, 1.0);
            out.count = half4(1.0);
            return out;
        }
        float3 n = giNormal(px, sz, depth, u, p);
        float z = dot(p - u[0].xyz, u[3].xyz);
        float3 t1 = normalize(cross(n, abs(n.z) < 0.9 ? float3(0.0, 0.0, 1.0) : float3(1.0, 0.0, 0.0)));
        float3 t2 = cross(n, t1);
        // Spatiotemporal blue noise: one slice per frame, shifted along R2 each time the slices wrap.
        uint frameN = uint(u[78].w);
        uint slices = max(1u, blueNoise.get_height() / 64u);
        float2 base2 = fract(blueNoise.read((uint2(px) & 63u) + uint2(0u, (frameN % slices) * 64u)).rg
                             + float(frameN / slices) * float2(0.7548777, 0.5698403));
        float open = 0.0;
        float3 bounce = 0.0, sky = 0.0;
        // How dark the scene's ambient is (night, caves): 0 in daylight, 1 in the dark.
        float dark = 1.0 - saturate(dot(u[5].xyz, float3(0.299, 0.587, 0.114)) * 4.0);
        // Rays per pixel from last frame: 2× base where enclosed (AO < 0.5) or history is new, else base.
        float2 here = (float2(px) + 0.5) / sz;
        int baseRays = max(1, int(params.w + 0.5));
        int rays = (valid > 0.5 && hist.sample(s, here).a >= 0.5 && count.sample(s, here).r >= 4.0) ? baseRays : baseRays * 2;
        for (int k = 0; k < rays; k++) {
            float2 xi = fract(base2 + float(k) * float2(0.7548777, 0.5698403));
            float r = sqrt(xi.x), phi = 6.2831853 * xi.y;
            float3 d = t1 * (r * cos(phi)) + t2 * (r * sin(phi)) + n * sqrt(max(0.0, 1.0 - xi.x));
            // In the dark (night, caves) rays reach further and far walls keep more of their bounce.
            RTHit h = rtCast(p + n * (0.08 + z * 0.002), d, mix(64.0, 96.0, dark), rtScene, rtMaterials);
            if (!h.hit || (h.sway && h.t < 3.0)) { open += 1.0; sky += rtSky(d, u); continue; }
            float aoNear = 1.0 - smoothstep(3.0, 14.0, h.t);
            float bounceW = 1.0 - smoothstep(mix(10.0, 24.0, dark), mix(56.0, 90.0, dark), h.t);
            open += 1.0 - aoNear;
            // Glow within a flame's reach of a light is the light-aimed ray's job (below), not this one's.
            float3 hitLight = rtBounce(h, u, 1.0 + 1.5 * dark, rtNearLight(h.p, u));
            // Second bounce, nearly free: last frame's GI where the ray landed, when that spot was on
            // screen and not hidden then. Light builds up over frames and reaches round corners.
            bool onScreen = false;
            float3 hc = nativePrevClip(h.p, u);
            float2 huv = hc.xy / max(hc.z, 1e-4) * float2(0.5, -0.5) + 0.5;
            if (valid > 0.5 && hc.z > u[70].w && all(huv > 0.0) && all(huv < 1.0)) {
                float hd = prevDepth.sample(s, huv);
                float nz = u[70].w, fz = u[71].w;
                float hz = nz * fz / (fz - hd * (fz - nz));
                if (hd < 1.0 && abs(hz - hc.z) < max(0.8, hc.z * 0.04)) {
                    float l = dot(h.color, float3(0.299, 0.587, 0.114));
                    hitLight += max(l + (h.color - l) * 1.6, 0.0) * hist.sample(s, huv).rgb;
                    onScreen = true;
                }
            }
            // Off screen (or hidden last frame): the probe grid's light there instead.
            if (!onScreen) {
                float l = dot(h.color, float3(0.299, 0.587, 0.114));
                hitLight += max(l + (h.color - l) * 1.6, 0.0) * probeIrradiance(probes, grid, h.p, h.n);
            }
            bounce += hitLight * bounceW;
        }
        // Back to the two-ray scale the gains were tuned on.
        float perRay = 2.0 / float(rays);
        bounce *= perRay; sky *= perRay; open *= perRay;
        // Light-aimed ray (next-event estimation): pick one light by brightness over distance², aim
        // into a cone round its flame, and count the glow it hits, weighted by the cone and the pick.
        // Hemisphere rays rarely find a flame a few units across; this finds it every frame.
        {
            int nl = int(u[10].w);
            float wsum = 0.0;
            for (int i = 0; i < nl; i++) wsum += rtLightWeight(i, p, u);
            if (wsum > 0.0) {
                float2 xl = fract(base2 + float2(0.3819660, 0.7548777));
                float pick = xl.x * wsum, pdf = 0.0;
                int li = 0;
                for (int i = 0; i < nl; i++) {
                    float w = rtLightWeight(i, p, u);
                    li = i; pdf = w / wsum;
                    if (pick < w) break;
                    pick -= w;
                }
                float3 to = nativeLightPos(li, u).xyz - p;
                float dist = length(to);
                if (dist > RT_FLAME_R + 0.5 && pdf > 0.0) {
                    float3 w0 = to / dist;
                    float cosMax = sqrt(max(0.0, 1.0 - (RT_FLAME_R / dist) * (RT_FLAME_R / dist)));
                    float cosT = mix(1.0, cosMax, xl.y);
                    float sinT = sqrt(max(0.0, 1.0 - cosT * cosT));
                    float ph = 6.2831853 * nativeHash12(float2(px) + float(frameN) * 7.13);
                    float3 a1 = normalize(cross(w0, abs(w0.z) < 0.9 ? float3(0.0, 0.0, 1.0) : float3(1.0, 0.0, 0.0)));
                    float3 a2 = cross(w0, a1);
                    float3 d = a1 * (sinT * cos(ph)) + a2 * (sinT * sin(ph)) + w0 * cosT;
                    float cosN = dot(d, n);
                    if (cosN > 0.0) {
                        RTHit h = rtCast(p + n * (0.08 + z * 0.002), d, dist + RT_FLAME_R, rtScene, rtMaterials);
                        if (h.hit && h.emission > 0.0) {
                            // Two-ray scale: an average of L over cosine-weighted rays is E/π; the cone
                            // estimate of the same is L cosθ / (π pdf) = L cosθ · 2(1 − cosMax).
                            float3 le = rtBounce(h, u, 1.0 + 1.5 * dark, false);
                            bounce += le * (cosN * 2.0 * (1.0 - cosMax) / pdf) * 2.0;
                        }
                    }
                }
            }
        }
        float3 add = bounce * (0.5 * 0.42 * u[78].z);
        if (u[77].z > 0.5) {
            // Sky through the open rays, at the game's ambient level (the zenith matches it): half the ambient.
            float3 lumW = float3(0.299, 0.587, 0.114);
            float scale = dot(u[5].xyz, lumW) / max(dot(rtSky(float3(0.0, 0.0, 1.0), u), lumW), 0.02);
            add += sky * 0.25 * scale;
        }
        // Occlusion eases off in the dark, where it would take away most of the little ambient left.
        float4 now = float4(add, mix(1.0, open * 0.5, mix(0.85, 0.55, dark)));
        out.value = half4(now);
        out.count = half4(1.0);
        if (valid < 0.5) return out;
        float2 uv = (float2(px) + 0.5) / sz;
        float2 jitUv = float2(u[67].x, -u[67].y) * 0.5, prevJitUv = float2(u[67].z, -u[67].w) * 0.5;
        float2 msz = float2(motion.get_width(), motion.get_height());
        float4 mv = motion.read(uint2(clamp((float2(px) + 0.5) * msz / sz, float2(0.0), msz - 1.0)));
        float3 back;
        if (fmod(mv.a, 2.0) > 0.5) back = mv.xyz;
        else {
            float3 c = taaReproject(uv - jitUv, raw, u);
            if (c.x < 0.0) return out;
            back = float3(c.xy - (uv - jitUv), c.z);
        }
        float2 prevUv = uv + back.xy;
        if (any(prevUv < 0.0) || any(prevUv > 1.0)) return out;
        float od = prevDepth.sample(s, prevUv + prevJitUv);
        float nearZ = u[70].w, farZ = u[71].w;
        float oldZ = nearZ * farZ / (farZ - od * (farZ - nearZ));
        if (od >= 1.0 || abs(oldZ - back.z) > max(0.6, back.z * 0.025)) return out;
        float frames = min(count.sample(s, prevUv).r + 1.0, 32.0);
        out.value = half4(mix(hist.sample(s, prevUv), now, 1.0 / frames));
        out.count = half4(frames);
        return out;
    }
    #endif
    // One à-trous step (3×3 taps `step` apart, 9 taps vs 25 — 64% less ALU & bandwidth).
    fragment half4 nativeGIFilter(PresentOut in [[stage_in]], texture2d<float> src [[texture(0)]],
                                  depth2d<float> depth [[texture(1)]], texture2d<float> count [[texture(2)]],
                                  constant float4* u [[buffer(1)]], constant float& step [[buffer(0)]]) {
        float2 sz = float2(src.get_width(), src.get_height());
        int2 px = int2(in.position.xy);
        float raw;
        float3 p = giWorld(px, sz, depth, u, raw);
        float4 center = src.read(uint2(px));
        if (raw >= 1.0) return half4(center);
        float3 nrm = giNormal(px, sz, depth, u, p);
        float z = dot(p - u[0].xyz, u[3].xyz);
        float frames = count.read(uint2(px)).r;
        float reach = step * (frames < 4.0 ? 2.0 : 1.0);
        constexpr float kw[2] = {0.5, 0.25};
        float4 sum = 0.0;
        float wSum = 0.0;
        for (int y = -1; y <= 1; y++) {
            for (int x = -1; x <= 1; x++) {
                int2 q = clamp(px + int2(x, y) * int(reach), int2(0), int2(sz) - 1);
                float qRaw;
                float3 qp = giWorld(q, sz, depth, u, qRaw);
                if (qRaw >= 1.0) continue;
                float plane = abs(dot(qp - p, nrm)) + 0.25 * max(0.0, length(qp - p) - reach * z * 0.01);
                float w = kw[abs(x)] * kw[abs(y)] * exp(-plane / (0.12 + z * 0.004));
                sum += src.read(uint2(q)) * w;
                wSum += w;
            }
        }
        return half4(wSum > 1e-5 ? sum / wSum : center);
    }
    #if NATIVE_RT
    // Half-res same-frame depth-buffer RT shadow trace: 1 sun ray + 1..2 point-light rays with zero
    // overdraw, temporally accumulated (up to 8 frames) into rgba8Unorm (r=sun, g=light0, b=light1, a=count/8).
    fragment half4 nativeRTShadowTrace(PresentOut in [[stage_in]], depth2d<float> depth [[texture(0)]],
                                       depth2d<float> prevDepth [[texture(1)]], texture2d<half> hist [[texture(2)]],
                                       texture2d<float> blueNoise [[texture(7)]], constant float4* u [[buffer(1)]],
                                       constant float4& params [[buffer(0)]] RT_BIND) {
        constexpr sampler s(filter::linear, address::clamp_to_edge);
        float2 sz = params.xy;
        int2 px = int2(in.position.xy);
        float raw;
        float3 p = giWorld(px, sz, depth, u, raw);
        if (raw >= 1.0) return half4(1.0h, 1.0h, 1.0h, 0.125h);
        float3 n = giNormal(px, sz, depth, u, p);
        float z = dot(p - u[0].xyz, u[3].xyz);
        float3 origin = p + n * (0.12 + z * 0.002);
        uint frameN = uint(u[78].w);
        float2 xi = fract(blueNoise.read(uint2(px) & 63u).gr + float(frameN) * float2(0.7548777, 0.5698403));

        float sunVis = 1.0;
        if (u[27].x > 0.5 && dot(n, u[7].xyz) > 0.0) {
            float3 sd = u[7].xyz;
            float3 t1 = normalize(cross(sd, abs(sd.z) < 0.9 ? float3(0.0, 0.0, 1.0) : float3(1.0, 0.0, 0.0)));
            float3 t2 = cross(sd, t1);
            float r = 0.012 * sqrt(xi.x), phi = 6.2831853 * xi.y;
            float3 dir = normalize(sd + t1 * (r * cos(phi)) + t2 * (r * sin(phi)));
            sunVis = rtOccluded(origin, dir, 400.0, rtScene) ? 0.0 : 1.0;
        }

        int maxLights = min(int(params.w + 0.5), int(u[10].w));
        float pVis0 = 1.0, pVis1 = 1.0;
        for (int i = 0; i < maxLights; i++) {
            float4 lp = nativeLightPos(i, u);
            float3 delta = lp.xyz - p;
            float d = length(delta);
            float reach = saturate(1.0 - d / max(lp.w, 0.01));
            float hole = (i + 1 == int(u[27].z)) ? max(2.0, u[8].w) : 10.0;
            if (reach <= 0.0 || d <= hole + 2.0) continue;
            float2 lxi = fract(xi + float(i + 1) * float2(0.3819660, 0.7548777));
            float jz = lxi.x * 2.0 - 1.0, jphi = 6.2831853 * lxi.y;
            float jr = sqrt(max(0.0, 1.0 - jz * jz));
            float spread = (i + 1 == int(u[27].z)) ? 3.5 : 2.5;
            float3 target = lp.xyz + float3(jr * cos(jphi), jr * sin(jphi), jz) * spread;
            float3 to = target - origin;
            float td = length(to);
            float vis = (td > hole + 1.0 && rtOccluded(origin, to / td, td - hole, rtScene)) ? 0.0 : 1.0;
            if (i == 0) pVis0 = vis;
            else pVis1 = vis;
        }

        half3 now = half3(half(sunVis), half(pVis0), half(pVis1));
        if (params.z < 0.5) return half4(now, 0.125h);
        float2 uv = (float2(px) + 0.5) / sz;
        float2 jitUv = float2(u[67].x, -u[67].y) * 0.5, prevJitUv = float2(u[67].z, -u[67].w) * 0.5;
        float3 back = taaReproject(uv - jitUv, raw, u);
        if (back.x <= 0.0 || back.x >= 1.0 || back.y <= 0.0 || back.y >= 1.0) return half4(now, 0.125h);
        float od = prevDepth.sample(s, back.xy + prevJitUv);
        float nearZ = u[70].w, farZ = u[71].w;
        float oldZ = nearZ * farZ / (farZ - od * (farZ - nearZ));
        if (od >= 1.0 || abs(oldZ - back.z) > max(0.6, back.z * 0.025)) return half4(now, 0.125h);
        half4 prev = hist.sample(s, back.xy);
        float frames = min(float(prev.a) * 8.0 + 1.0, 8.0);
        return half4(mix(prev.rgb, now, half(1.0 / frames)), half(frames * 0.125));
    }
    // Single 3×3 depth+normal edge-aware bilateral pass for half-res RT shadows.
    fragment half4 nativeRTShadowFilter(PresentOut in [[stage_in]], texture2d<half> src [[texture(0)]],
                                        depth2d<float> depth [[texture(1)]], constant float4* u [[buffer(1)]]) {
        float2 sz = float2(src.get_width(), src.get_height());
        int2 px = int2(in.position.xy);
        float raw;
        float3 p = giWorld(px, sz, depth, u, raw);
        half4 center = src.read(uint2(px));
        if (raw >= 1.0) return center;
        float3 nrm = giNormal(px, sz, depth, u, p);
        float z = dot(p - u[0].xyz, u[3].xyz);
        constexpr half kw[2] = {0.5h, 0.25h};
        half3 sum = half3(0.0h);
        half wSum = 0.0h;
        float invDenom = 1.0 / (0.12 + z * 0.004);
        for (int y = -1; y <= 1; y++) {
            for (int x = -1; x <= 1; x++) {
                int2 q = clamp(px + int2(x, y), int2(0), int2(sz) - 1);
                float qRaw;
                float3 qp = giWorld(q, sz, depth, u, qRaw);
                if (qRaw >= 1.0) continue;
                float plane = abs(dot(qp - p, nrm)) + 0.25 * max(0.0, length(qp - p) - z * 0.01);
                half w = kw[abs(x)] * kw[abs(y)] * half(exp(-plane * invDenom));
                sum += src.read(uint2(q)).rgb * w;
                wSum += w;
            }
        }
        return half4(wSum > 1e-4h ? sum / wSum : center.rgb, center.a);
    }
    #endif
    """
}
