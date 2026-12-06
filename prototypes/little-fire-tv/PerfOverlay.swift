import QuartzCore
#if os(macOS)
import AppKit
typealias PerfOverlayBase = NSView
#else
import UIKit
typealias PerfOverlayBase = UIView
#endif

/// Native stand-in for the React Native perf overlay on the standalone hosts (tvOS, macOS).
/// Fed by `NativeGameView.perf`, which only fires once a second while the game's
/// PERF HUD toggle is on; the overlay hides itself when the reports stop.
final class PerfOverlay: PerfOverlayBase {
    private let text = CATextLayer()
    private var lastUpdate: CFTimeInterval = 0
    private var hideTimer: Timer?

    override init(frame: CGRect) {
        super.init(frame: frame)
        #if os(macOS)
        wantsLayer = true
        #else
        isUserInteractionEnabled = false
        #endif
        #if os(macOS)
        let layer = self.layer!
        #else
        let layer = self.layer
        #endif
        layer.backgroundColor = CGColor(gray: 0, alpha: 0.6)
        layer.cornerRadius = 8
        text.font = CTFontCreateWithName("Menlo" as CFString, 14, nil)
        text.fontSize = 14
        text.foregroundColor = CGColor(gray: 1, alpha: 1)
        text.alignmentMode = .left
        #if os(macOS)
        text.contentsScale = NSScreen.main?.backingScaleFactor ?? 2
        #else
        text.contentsScale = 2
        #endif
        layer.addSublayer(text)
        isHidden = true
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

    #if os(macOS)
    override var isFlipped: Bool { true }
    #endif

    /// Lay out in the top-right of `container`, below the system safe area.
    func attach(to container: PerfOverlayBase) {
        container.addSubview(self)
        #if os(macOS)
        autoresizingMask = [.minXMargin, .minYMargin]
        #else
        autoresizingMask = [.flexibleLeftMargin, .flexibleBottomMargin]
        #endif
    }

    func update(_ stats: [String: Any]) {
        func num(_ key: String) -> Double { (stats[key] as? NSNumber)?.doubleValue ?? 0 }
        var lines = [
            String(format: "FPS   %5.1f", num("fps")),
            String(format: "GPU   %5.2f ms", num("gpuMs")),
            String(format: "JS    %5.2f ms", num("jsMs")),
            String(format: "UPLD  %5.2f ms", num("uploadMs")),
        ]
        if num("genFps") > 0 {
            lines.append(String(format: "REAL  %5.1f  GEN %5.1f", num("realFps"), num("genFps")))
        }
        lines.append("Q     \(stats["quality"] as? String ?? "?")  RT \((stats["rt"] as? Bool) == true ? "on" : "off")")
        lines.append("RES   \(Int(num("width")))×\(Int(num("height")))")
        lines.append("INST  \(Int(num("instances")))  THERM \(Int(num("thermal")))")
        let string = lines.joined(separator: "\n")

        let lineHeight: CGFloat = 18
        let size = CGSize(width: 240, height: CGFloat(lines.count) * lineHeight + 16)
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        text.string = string
        text.frame = CGRect(x: 10, y: 8, width: size.width - 20, height: size.height - 16)
        if let parent = superview {
            frame = CGRect(x: parent.bounds.width - size.width - 40, y: 40, width: size.width, height: size.height)
            #if os(macOS)
            if !parent.isFlipped { frame.origin.y = parent.bounds.height - size.height - 40 }
            #endif
        }
        CATransaction.commit()
        isHidden = false
        lastUpdate = CACurrentMediaTime()
        if hideTimer == nil {
            hideTimer = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] timer in
                guard let self else { timer.invalidate(); return }
                if CACurrentMediaTime() - self.lastUpdate > 2.5 {
                    self.isHidden = true
                    timer.invalidate()
                    self.hideTimer = nil
                }
            }
        }
    }
}
