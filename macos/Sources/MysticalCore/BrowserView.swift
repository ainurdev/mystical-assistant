import CoreGraphics
import CryptoKit
import Foundation

/// The pure half of the native design browser (docs/superpowers/specs/design-browser.md,
/// "Page ↔ shell (native mode)"): reading the page's orders, placing a view, naming
/// a profile's data store, and the script text both sides see. The AppKit half —
/// the web views themselves — is Mystical/BrowserViews.swift.
public enum BrowserView {
    /// The dashboard posts orders here: `window.webkit.messageHandlers.mysticalView`.
    public static let handlerName = "mysticalView"
    /// A child view's page posts here, through `window.__mysticalPost`.
    public static let pageHandlerName = "mysticalViewPage"
    /// What `hello` says the Mac can do; `cdp` is Windows-only (WebView2).
    public static let ops = ["hello", "attach", "rect", "visible", "navigate", "back", "forward",
                             "reload", "stop", "eval", "snapshot", "clear", "detach"]

    /// A profile's data store id. WKWebsiteDataStore(forIdentifier:) keys a store by
    /// UUID, and the bridge names a profile by a string, so the UUID is the first 16
    /// bytes of SHA-256 over the string (salted, so no other use of the same hash
    /// lands on this store), stamped as an RFC 9562 version 8 UUID. A pure function:
    /// the same project gets the same cookies after a relaunch.
    public static func storeID(profile: String) -> UUID {
        var b = Array(SHA256.hash(data: Data(("mystical.view:" + profile).utf8))).prefix(16).map { $0 }
        b[6] = (b[6] & 0x0f) | 0x80   // version 8
        b[8] = (b[8] & 0x3f) | 0x80   // variant 10
        return UUID(uuid: (b[0], b[1], b[2], b[3], b[4], b[5], b[6], b[7],
                           b[8], b[9], b[10], b[11], b[12], b[13], b[14], b[15]))
    }

    /// Where the view sits, in CSS px of the dashboard's viewport (top-left origin).
    public struct Rect: Equatable {
        public var x, y, w, h: Double
        public init(x: Double, y: Double, w: Double, h: Double) {
            (self.x, self.y, self.w, self.h) = (x, y, w, h)
        }

        /// From the page's `{x, y, w, h}`; nil unless all four are finite numbers.
        public init?(_ raw: Any?) {
            guard let d = raw as? [String: Any] else { return nil }
            let n = ["x", "y", "w", "h"].map { (d[$0] as? NSNumber)?.doubleValue ?? .nan }
            guard n.allSatisfy({ $0.isFinite }) else { return nil }
            self.init(x: n[0], y: n[1], w: max(0, n[2]), h: max(0, n[3]))
        }
    }

    /// The view's frame in the container (the dashboard web view's superview).
    /// - Parameters:
    ///   - host: the dashboard web view's frame in that container.
    ///   - zoom: the dashboard's pageZoom — one CSS px is `zoom` points.
    ///   - flipped: the container's isFlipped. AppKit's default is not flipped
    ///     (origin bottom-left), so y counts up from the host's bottom edge.
    public static func frame(_ r: Rect, host: CGRect, zoom: Double, flipped: Bool) -> CGRect {
        let z = zoom > 0 ? zoom : 1
        let w = r.w * z, h = r.h * z
        let y = flipped ? host.minY + r.y * z : host.maxY - r.y * z - h
        return CGRect(x: host.minX + r.x * z, y: y, width: w, height: h)
    }

    /// One order from the dashboard: `{op, id, view, ...}`. `id` is echoed back as
    /// sent (a number or a string); the rest stays in `body` for the op to read.
    public struct Order {
        public let op: String
        public let id: Any
        public let view: String
        public let body: [String: Any]

        /// The page posts an object; a JSON string is taken too (the Windows shim
        /// and a hand-typed console test both find that easier).
        public static func parse(_ raw: Any) -> Order? {
            var obj = raw
            if let s = raw as? String {
                guard let d = s.data(using: .utf8),
                      let o = try? JSONSerialization.jsonObject(with: d) else { return nil }
                obj = o
            }
            guard let body = obj as? [String: Any], let op = body["op"] as? String, !op.isEmpty
            else { return nil }
            let view = body["view"] as? String ?? (body["view"] as? NSNumber)?.stringValue ?? ""
            return Order(op: op, id: body["id"] ?? NSNull(), view: view, body: body)
        }

        public func string(_ key: String) -> String? { body[key] as? String }
        public func bool(_ key: String) -> Bool? { (body[key] as? NSNumber)?.boolValue }
        public var rect: Rect? { Rect(body["rect"]) }
    }

    /// The JS that hands `payload` to the dashboard page. JSON is a JS expression
    /// (ES2019 allows U+2028/9 in strings), so it goes in as a literal; a page that
    /// hasn't defined the receiver (an older dist) ignores it.
    public static func deliver(_ payload: [String: Any]) -> String? {
        guard JSONSerialization.isValidJSONObject(payload),
              let d = try? JSONSerialization.data(withJSONObject: payload),
              let json = String(data: d, encoding: .utf8) else { return nil }
        return "window.__mysticalView && window.__mysticalView(\(json))"
    }

    public static func reply(_ id: Any, result: Any?) -> [String: Any] {
        ["id": id, "result": result ?? NSNull()]
    }

    public static func reply(_ id: Any, error: String) -> [String: Any] {
        ["id": id, "error": error]
    }

    /// What a child view runs at document start in its top frame: `__mysticalPost`
    /// first (a JSON string crosses the bridge, so whatever the page posts arrives
    /// as the page built it), then the dashboard's design tools script.
    public static func pageScript(_ script: String) -> String {
        "window.__mysticalPost = (m) => window.webkit.messageHandlers.\(pageHandlerName)"
            + ".postMessage(JSON.stringify(m));\n" + script
    }

    /// A `__mysticalPost` body, parsed; anything unparseable comes through as the
    /// raw string rather than being dropped.
    public static func frameMessage(_ body: Any) -> Any {
        guard let s = body as? String else { return body }
        guard let d = s.data(using: .utf8),
              let o = try? JSONSerialization.jsonObject(with: d, options: [.fragmentsAllowed])
        else { return s }
        return o
    }
}
