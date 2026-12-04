import Metal
import QuartzCore
import simd
import UIKit

/// Sky lab (`--sky-lab`): A Little Fire's sky over an endless mirror of water, through one day.
/// It compiles the native renderer's own shader source and draws with its sky and water
/// functions (`nativeSkyDetail`, `rtSky`, `nativeWaterSlope`), so what shows here is what the
/// game draws. The day (daylight, sun or moon, clearing sky) comes from the game code through
/// SkyTable.json. Drag to look around.
final class SkyLabController: UIViewController {
    private let display = DisplayView()
    private let device = MTLCreateSystemDefaultDevice()!
    private lazy var queue = device.makeCommandQueue()!
    private var pipeline: MTLRenderPipelineState?
    private var grade: MTLTexture?
    private var link: CADisplayLink?
    private var table: [[Float]] = []
    private var uniforms = [SIMD4<Float>](repeating: .zero, count: 128)
    private let start = CACurrentMediaTime()
    private var lastStep = CACurrentMediaTime()

    private var cycle: Float = 0.5
    private var playing = true
    private var yaw: Float = -.pi / 2
    private var pitch: Float = -0.12
    private var cover: Float = 0.3
    /// Faces the sun (or moon) until the first drag.
    private var followSun = true
    private var wind: Float = 1.7

    private let label = UILabel()
    private let slider = UISlider()
    private let playButton = UIButton(type: .system)
    private let coverPicker = UISegmentedControl(items: ["No clouds", "Clear", "Mist", "Storm"])
    private let windPicker = UISegmentedControl(items: ["Calm", "Breeze", "Storm"])
    private let auroraPicker = UISegmentedControl(items: ["No aurora", "Aurora"])
    private var aurora: Float = 0
    private static let covers: [Float] = [0, 0.3, 0.62, 1]
    private static let winds: [Float] = [0, 4.8, 10]

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .black
        display.metalLayer.device = device
        display.metalLayer.pixelFormat = .rgba16Float
        display.metalLayer.colorspace = CGColorSpace(name: CGColorSpace.extendedLinearSRGB)
        display.metalLayer.wantsExtendedDynamicRangeContent = true
        display.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(display)

        if let url = Bundle.main.url(forResource: "SkyTable", withExtension: "json"),
           let data = try? Data(contentsOf: url),
           let rows = try? JSONDecoder().decode([[Float]].self, from: data) {
            table = rows
        }
        build()

        label.textColor = .white
        label.font = .monospacedDigitSystemFont(ofSize: 13, weight: .medium)
        slider.minimumValue = 0
        slider.maximumValue = 1
        slider.value = cycle
        slider.addAction(UIAction { [unowned self] _ in cycle = slider.value; setPlaying(false) }, for: .valueChanged)
        playButton.addAction(UIAction { [unowned self] _ in setPlaying(!playing) }, for: .primaryActionTriggered)
        coverPicker.selectedSegmentIndex = 1
        coverPicker.addAction(UIAction { [unowned self] _ in cover = Self.covers[coverPicker.selectedSegmentIndex] }, for: .valueChanged)
        windPicker.selectedSegmentIndex = 0
        windPicker.addAction(UIAction { [unowned self] _ in wind = Self.winds[windPicker.selectedSegmentIndex] }, for: .valueChanged)
        wind = Self.winds[0]
        auroraPicker.selectedSegmentIndex = 0
        auroraPicker.addAction(UIAction { [unowned self] _ in aurora = Float(auroraPicker.selectedSegmentIndex) }, for: .valueChanged)
        setPlaying(true)

        let row = UIStackView(arrangedSubviews: [playButton, slider])
        row.spacing = 12
        let panel = UIStackView(arrangedSubviews: [label, row, coverPicker, windPicker, auroraPicker])
        panel.axis = .vertical
        panel.spacing = 8
        panel.translatesAutoresizingMaskIntoConstraints = false
        panel.backgroundColor = UIColor.black.withAlphaComponent(0.45)
        panel.isLayoutMarginsRelativeArrangement = true
        panel.layoutMargins = UIEdgeInsets(top: 10, left: 12, bottom: 10, right: 12)
        panel.layer.cornerRadius = 12
        view.addSubview(panel)
        NSLayoutConstraint.activate([
            display.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            display.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            display.topAnchor.constraint(equalTo: view.topAnchor),
            display.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            panel.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor, constant: 16),
            panel.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor, constant: -16),
            panel.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor, constant: -12),
        ])
        display.addGestureRecognizer(UIPanGestureRecognizer(target: self, action: #selector(look(_:))))

        link = CADisplayLink(target: self, selector: #selector(frame))
        link?.add(to: .main, forMode: .common)
    }

    private func setPlaying(_ on: Bool) {
        playing = on
        lastStep = CACurrentMediaTime()
        playButton.setTitle(on ? "Pause" : "Play", for: .normal)
    }

    @objc private func look(_ pan: UIPanGestureRecognizer) {
        followSun = false
        let d = pan.translation(in: display)
        pan.setTranslation(.zero, in: display)
        yaw -= Float(d.x) * 0.005
        pitch = min(0.9, max(-0.9, pitch + Float(d.y) * 0.004))
    }

    private func build() {
        let source = "#define NATIVE_RT 0\n" + NativeGameView.shaders + Self.labShader
        do {
            let lib = try device.makeLibrary(source: source, options: nil)
            let d = MTLRenderPipelineDescriptor()
            d.vertexFunction = lib.makeFunction(name: "nativeFullscreenVertex")
            d.fragmentFunction = lib.makeFunction(name: "skyLabFragment")
            d.colorAttachments[0].pixelFormat = .rgba16Float
            pipeline = try device.makeRenderPipelineState(descriptor: d)
        } catch {
            NSLog("SKY LAB shader: \(error)")
        }
        let t = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: .rgba8Unorm, width: 256, height: 1, mipmapped: false)
        grade = device.makeTexture(descriptor: t)
    }

    /// The table row at `f`, blended with the next.
    private func sample(_ f: Float) -> [Float] {
        guard !table.isEmpty else { return [Float](repeating: 0.5, count: 14) }
        let x = f * Float(table.count)
        let i = Int(x) % table.count, j = (i + 1) % table.count
        let k = x - floor(x)
        return zip(table[i], table[j]).map { $0 + ($1 - $0) * k }
    }

    @objc private func frame() {
        guard let pipeline, let drawable = display.metalLayer.nextDrawable() else { return }
        let now = CACurrentMediaTime()
        // A full day in 60 seconds.
        if playing { cycle = (cycle + Float(now - lastStep) / 60).truncatingRemainder(dividingBy: 1); slider.value = cycle }
        lastStep = now
        let row = sample(cycle)
        let day = row[1]
        let phase = cycle < 0.56 ? "day" : cycle < 0.66 ? "dusk" : cycle > 0.94 ? "dawn" : "night"
        label.text = String(format: "%@  cycle %.3f  daylight %.2f  sun z %.2f", phase, cycle, day, row[4])

        if followSun { yaw = atan2(row[3], row[2]) }
        let w = Float(drawable.texture.width), h = Float(drawable.texture.height)
        let fwd = SIMD3<Float>(cos(pitch) * cos(yaw), cos(pitch) * sin(yaw), sin(pitch))
        let right = simd_normalize(simd_cross(fwd, SIMD3<Float>(0, 0, 1)))
        let up = simd_cross(right, fwd)
        let cotY: Float = 1 / tan(0.5 * 1.0)
        let cotX = cotY * h / w
        uniforms[0] = SIMD4(0, 0, 30, cotX)
        uniforms[1] = SIMD4(right, cotY)
        uniforms[2] = SIMD4(up, 0)
        uniforms[3] = SIMD4(fwd, 0)
        uniforms[4] = SIMD4(row[11] / 255, row[12] / 255, row[13] / 255, 0)
        uniforms[5] = SIMD4(day, day, day, Float(now - start))
        uniforms[7] = SIMD4(row[2], row[3], row[4], 0)
        uniforms[8] = SIMD4(row[5], row[6], row[7], 0)
        uniforms[9] = SIMD4(0, 0, w, h)
        uniforms[32] = SIMD4(0, 0, 0, wind)
        uniforms[73] = SIMD4(0, 1, 255, 0)
        uniforms[75] = SIMD4(row[8], row[9], row[10], 0.35)
        uniforms[76] = SIMD4(row[11], row[12], row[13], 0)
        uniforms[77] = SIMD4(cover, 0, 1, 0)
        uniforms[109] = SIMD4(0, 0, aurora, 0)

        let pass = MTLRenderPassDescriptor()
        pass.colorAttachments[0].texture = drawable.texture
        pass.colorAttachments[0].loadAction = .dontCare
        pass.colorAttachments[0].storeAction = .store
        guard let command = queue.makeCommandBuffer(), let encoder = command.makeRenderCommandEncoder(descriptor: pass) else { return }
        encoder.setRenderPipelineState(pipeline)
        uniforms.withUnsafeBytes { encoder.setFragmentBytes($0.baseAddress!, length: $0.count, index: 1) }
        encoder.setFragmentTexture(grade, index: 6)
        encoder.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: 3)
        encoder.endEncoding()
        command.present(drawable)
        command.commit()
    }

    /// Sky above the horizon, a mirror of rippled water below it, fading into the horizon haze.
    private static let labShader = """
    fragment float4 skyLabFragment(PresentOut in [[stage_in]], constant float4* u [[buffer(1)]]) {
        float2 ndc = float2(in.uv.x * 2.0 - 1.0, 1.0 - in.uv.y * 2.0);
        float3 ray = normalize(u[3].xyz + u[1].xyz * (ndc.x / u[0].w) + u[2].xyz * (ndc.y / u[1].w));
        float3 glow = 0.0;
        float3 rgb;
        if (ray.z < -0.001) {
            float t = -u[0].z / ray.z;
            float3 p = u[0].xyz + ray * t;
            float time = u[5].w;
            float3 n = normalize(float3(nativeWaterSlope(p.xy, time, u), 1.0));
            float3 r = reflect(ray, n);
            r.z = abs(r.z);
            float3 skyGlow = 0.0;
            float3 reflection = rtSky(r, u, skyGlow);
            float fresnel = 1.0 - saturate(dot(n, -ray));
            float k = (0.5 + 0.5 * pow(fresnel, 4.0)) * 0.78;
            float3 water = float3(0.10, 0.20, 0.24) * (0.25 + 0.75 * u[5].x);
            rgb = mix(water, reflection, k);
            glow = skyGlow * k;
            float haze = smoothstep(120.0, 2400.0, t);
            rgb = mix(rgb, u[76].xyz / 255.0, haze);
            glow *= 1.0 - haze;
        } else {
            float3 col = mix(u[76].xyz, u[75].xyz, smoothstep(0.0, 0.6, ray.z));
            col = nativeSkyDetail(col, ray, 2.0 / (u[0].w * u[9].z * 0.5), u, glow);
            rgb = saturate(col / 255.0);
        }
        return float4(nativeLinear(rgb) + saturate(glow), 1.0);
    }
    """
}
