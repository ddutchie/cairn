import ExpoModulesCore
import UIKit
import WebKit

/// WebKit holds page animation frames (requestAnimationFrame) near 60 fps on
/// iPhone, even on a ProMotion screen, through its "Prefer Page Rendering
/// Updates near 60fps" preference. Native views get 120 Hz from
/// `CADisableMinimumFrameDurationOnPhone`; web content does not.
///
/// The preference has no public API, so this reaches it through WebKit's
/// feature list (`+[WKPreferences _features]` and
/// `-[WKPreferences _setEnabled:forFeature:]`). Every step checks the
/// selector first; when WebKit renames anything this reports why and leaves
/// the page at 60 fps.
public class WebViewFrameRateModule: Module {
  private static let flagKey = "PreferPageRenderingUpdatesNear60FPSEnabled"

  public func definition() -> ModuleDefinition {
    Name("WebViewFrameRate")

    /// Turn the near-60 fps preference off for every web view on screen.
    /// Resolves `{ ok, webViews, reason? }`.
    AsyncFunction("unlock") { (promise: Promise) in
      DispatchQueue.main.async {
        var result = Self.unlockAll()
        if result["ok"] as? Bool == true { result["panelHz"] = Self.holdPanel() }
        promise.resolve(result)
      }
    }

    /// Stop holding the panel at its top rate (the game closed).
    AsyncFunction("release") { (promise: Promise) in
      DispatchQueue.main.async {
        Self.pin?.invalidate()
        Self.pin = nil
        promise.resolve(nil)
      }
    }
  }

  /// With the 60 fps preference off, WebKit draws a page once per refresh of the
  /// screen's top rate (120 Hz). ProMotion drops the panel to 60 Hz when nothing
  /// native asks for more, and WebKit then draws on every other refresh: 30 fps.
  /// A display link asking for the top rate keeps the panel there while the game
  /// is open.
  private static var pin: CADisplayLink?
  private static let ticker = Ticker()

  private final class Ticker: NSObject {
    @objc func tick(_ link: CADisplayLink) {}
  }

  private static func holdPanel() -> Int {
    let top = UIScreen.main.maximumFramesPerSecond
    if pin == nil {
      let link = CADisplayLink(target: ticker, selector: #selector(Ticker.tick(_:)))
      let fps = Float(top)
      link.preferredFrameRateRange = CAFrameRateRange(minimum: fps, maximum: fps, preferred: fps)
      link.add(to: .main, forMode: .common)
      pin = link
    }
    return top
  }

  private static func unlockAll() -> [String: Any] {
    let featuresSel = NSSelectorFromString("_features")
    let cls: AnyObject = WKPreferences.self
    guard cls.responds(to: featuresSel),
          let list = cls.perform(featuresSel)?.takeUnretainedValue() as? [NSObject]
    else { return ["ok": false, "webViews": 0, "reason": "no feature list"] }
    guard let feature = list.first(where: { ($0.value(forKey: "key") as? String) == flagKey })
    else { return ["ok": false, "webViews": 0, "reason": "no \(flagKey)"] }

    let setSel = NSSelectorFromString("_setEnabled:forFeature:")
    typealias SetFn = @convention(c) (AnyObject, Selector, Bool, AnyObject) -> Void
    var count = 0
    for webView in webViews() {
      let prefs = webView.configuration.preferences
      guard prefs.responds(to: setSel) else { continue }
      unsafeBitCast(prefs.method(for: setSel), to: SetFn.self)(prefs, setSel, false, feature)
      count += 1
    }
    return count > 0 ? ["ok": true, "webViews": count] : ["ok": false, "webViews": 0, "reason": "no web view"]
  }

  private static func webViews() -> [WKWebView] {
    var found: [WKWebView] = []
    func walk(_ view: UIView) {
      if let web = view as? WKWebView { found.append(web); return }
      view.subviews.forEach(walk)
    }
    for scene in UIApplication.shared.connectedScenes {
      (scene as? UIWindowScene)?.windows.forEach(walk)
    }
    return found
  }
}
