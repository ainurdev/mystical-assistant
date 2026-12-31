import AppKit
import MysticalCore
import WebKit

/// The design view's native browser on the Mac: a real WKWebView laid over the
/// dashboard's design pane, one per view id (a chat), that the page places and
/// the chat's agents drive. Spec: docs/superpowers/specs/design-browser.md,
/// "Page ↔ shell (native mode)".
///
/// Why a second web view and not an iframe: an iframe runs the page on the
/// proxy's origin, with the dashboard's storage, and loses its sign-ins on every
/// cross-site hop. A child WKWebView runs the page on its real origin, with a
/// data store of the project's own (WKWebsiteDataStore(forIdentifier:), keyed by
/// a UUID derived from the profile id — BrowserView.storeID) that lives until
/// someone presses Clear.
///
/// The page drives it through one `WKScriptMessageHandler` (`mysticalView`,
/// page world, top frame only — the preview pane's iframes run other people's
/// code). Orders are `{op, id, view, ...}`; answers and unasked events go back
/// through `window.__mysticalView(...)`, not a reply handler, because events
/// (state, frame) have no message to reply to and one channel is simpler than two.
///
/// Views are siblings of the dashboard web view, directly above it (and so below
/// the bridge-down placeholder, which covers both). They live as long as the page
/// that made them: a new main-frame load of the dashboard detaches them all
/// (DashboardWindow's didStartProvisionalNavigation), and a reloaded page
/// attaches again.
///
/// shortcut: the rect is CSS px × pageZoom; `magnification` (pinch) isn't
/// counted, and the dashboard doesn't allow it. A view tracks the page only as
/// fast as the page sends `rect` — a window resize moves it by its top-left
/// autoresizing mask until the next `rect` arrives.
/// shortcut: popups load in the same view (no window.opener), so an OAuth flow
/// that needs the opener breaks here; streamed mode keeps real popups.
/// shortcut: downloads and non-web schemes (mailto:, a file the page can't show)
/// just fail in the view; nothing saves or hands them off yet.
/// shortcut: any script on the viewed site can call `__mysticalPost` (it lives in
/// the page world, beside the design tools script), so `frame` events are the
/// site's word, not ours. The design tools treat them as such.
/// shortcut: WKWebView's default user agent (no Safari token); sites that refuse
/// embedded browsers (Google sign-in) refuse this one too.
@MainActor
final class BrowserViews: NSObject, WKScriptMessageHandler {
    /// The dashboard's web view: orders come from it, answers go back to it, and
    /// its superview holds the views.
    weak var host: WKWebView?
    private var views: [String: Child] = [:]
    private var stores: [String: WKWebsiteDataStore] = [:]
    private let version: String

    init(version: String) {
        self.version = version
        super.init()
    }

    // MARK: page -> app

    func userContentController(_ ucc: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame else { return }
        guard let o = BrowserView.Order.parse(message.body) else { return }
        handle(o)
    }

    private func handle(_ o: BrowserView.Order) {
        if o.op == "hello" {
            return answer(o, ["engine": "wkwebview", "ops": BrowserView.ops, "version": version] as [String: Any])
        }
        if o.op == "cdp" { return fail(o, "unsupported here") }
        if o.op == "clear" {
            guard let profile = o.string("profile"), !profile.isEmpty else { return fail(o, "no profile") }
            store(profile).removeData(ofTypes: WKWebsiteDataStore.allWebsiteDataTypes(),
                                      modifiedSince: .distantPast) { [weak self] in
                MainActor.assumeIsolated { self?.answer(o, nil) }
            }
            return
        }
        guard !o.view.isEmpty else { return fail(o, "no view") }
        if o.op == "attach" { return attach(o) }
        guard let child = views[o.view] else {
            // Detaching what's already gone is done, not an error.
            return o.op == "detach" ? answer(o, nil) : fail(o, "no such view")
        }
        let web = child.web
        switch o.op {
        case "rect":
            guard let r = o.rect else { return fail(o, "bad rect") }
            place(child, r)
        case "visible":
            web.isHidden = !(o.bool("on") ?? true)
        case "navigate":
            guard let s = o.string("url"), let url = URL(string: s) else { return fail(o, "bad url") }
            web.load(URLRequest(url: url))
        case "back": _ = web.goBack()
        case "forward": _ = web.goForward()
        case "reload": _ = web.reload()
        case "stop": web.stopLoading()
        case "eval":
            guard let js = o.string("js") else { return fail(o, "no js") }
            web.evaluateJavaScript(js) { [weak self] result, error in
                let text = result as? String
                let failure = error.flatMap(BrowserViews.evalError)
                MainActor.assumeIsolated {
                    if let failure { self?.fail(o, failure) } else { self?.answer(o, text) }
                }
            }
            return
        case "snapshot":
            web.takeSnapshot(with: nil) { [weak self] image, error in
                let url = image.flatMap(BrowserViews.pngDataURL)
                let failure = url == nil ? (error?.localizedDescription ?? "no image") : nil
                MainActor.assumeIsolated {
                    if let url { self?.answer(o, url) } else { self?.fail(o, failure ?? "no image") }
                }
            }
            return
        case "detach":
            detach(o.view)
        default:
            return fail(o, "unknown op")
        }
        answer(o, nil)
    }

    /// Create the view (or reuse it, when the profile is the same), give it the
    /// script, load the url, place it.
    private func attach(_ o: BrowserView.Order) {
        guard let host, let container = host.superview else { return fail(o, "no dashboard") }
        guard let profile = o.string("profile"), !profile.isEmpty else { return fail(o, "no profile") }
        guard let r = o.rect else { return fail(o, "bad rect") }
        var url: URL?
        if let s = o.string("url"), !s.isEmpty {
            guard let u = URL(string: s) else { return fail(o, "bad url") }
            url = u
        }
        if let old = views[o.view], old.profile != profile { detach(o.view) }
        let child: Child
        if let old = views[o.view] {
            child = old
        } else {
            child = Child(id: o.view, profile: profile, store: store(profile), owner: self)
            views[o.view] = child
            container.addSubview(child.web, positioned: .above, relativeTo: host)
        }
        child.inject(o.string("script") ?? "")
        child.web.isHidden = false
        place(child, r)
        if let url { child.web.load(URLRequest(url: url)) }
        answer(o, nil)
    }

    private func place(_ child: Child, _ r: BrowserView.Rect) {
        guard let host, let container = host.superview else { return }
        let flipped = container.isFlipped
        child.web.frame = BrowserView.frame(r, host: host.frame, zoom: host.pageZoom, flipped: flipped)
        // Between `rect`s (a live window resize) keep the top-left where it was.
        child.web.autoresizingMask = flipped ? [.maxXMargin, .maxYMargin] : [.maxXMargin, .minYMargin]
    }

    private func detach(_ id: String) {
        views.removeValue(forKey: id)?.close()
    }

    /// The dashboard is loading a new page: the one that placed these is gone.
    func detachAll() {
        for id in Array(views.keys) { detach(id) }
    }

    private func store(_ profile: String) -> WKWebsiteDataStore {
        if let s = stores[profile] { return s }
        let s = WKWebsiteDataStore(forIdentifier: BrowserView.storeID(profile: profile))
        stores[profile] = s
        return s
    }

    // MARK: app -> page

    func send(_ payload: [String: Any]) {
        guard let host, let js = BrowserView.deliver(payload) else { return }
        host.evaluateJavaScript(js, completionHandler: nil)
    }

    private func answer(_ o: BrowserView.Order, _ result: Any?) {
        send(BrowserView.reply(o.id, result: result))
    }

    private func fail(_ o: BrowserView.Order, _ error: String) {
        send(BrowserView.reply(o.id, error: error))
    }

    /// nil when the script ran but returned something that isn't a string
    /// (undefined, a node): that's a null result, not a failure.
    private nonisolated static func evalError(_ error: Error) -> String? {
        let e = error as NSError
        if e.domain == WKErrorDomain, e.code == WKError.Code.javaScriptResultTypeIsUnsupported.rawValue {
            return nil
        }
        return e.userInfo["WKJavaScriptExceptionMessage"] as? String ?? e.localizedDescription
    }

    private nonisolated static func pngDataURL(_ image: NSImage) -> String? {
        guard let tiff = image.tiffRepresentation, let rep = NSBitmapImageRep(data: tiff),
              let png = rep.representation(using: .png, properties: [:]) else { return nil }
        return "data:image/png;base64," + png.base64EncodedString()
    }
}

/// One view: its web view, the page's line back (`mysticalViewPage`), and the
/// state the page shows in its address bar.
@MainActor
private final class Child: NSObject, WKScriptMessageHandler, WKNavigationDelegate, WKUIDelegate {
    let id: String
    let profile: String
    let web: WKWebView
    private weak var owner: BrowserViews?
    private var observations: [NSKeyValueObservation] = []
    private var statePending = false

    init(id: String, profile: String, store: WKWebsiteDataStore, owner: BrowserViews) {
        self.id = id
        self.profile = profile
        self.owner = owner
        let config = WKWebViewConfiguration()
        config.websiteDataStore = store
        web = WKWebView(frame: .zero, configuration: config)
        super.init()
        web.isInspectable = true
        web.allowsBackForwardNavigationGestures = true
        web.navigationDelegate = self
        web.uiDelegate = self
        // The web view's own (copied) configuration holds the live controller.
        web.configuration.userContentController.add(self, contentWorld: .page,
                                                    name: BrowserView.pageHandlerName)
        observations = [watch(\.url), watch(\.title), watch(\.canGoBack), watch(\.canGoForward),
                        watch(\.isLoading)]
    }

    private func watch<V>(_ key: KeyPath<WKWebView, V>) -> NSKeyValueObservation {
        web.observe(key, options: []) { [weak self] _, _ in
            MainActor.assumeIsolated { self?.stateChanged() }
        }
    }

    /// The design tools script, after the prelude that defines `__mysticalPost`.
    /// Runs from the next load on; attach loads right after.
    func inject(_ script: String) {
        let ucc = web.configuration.userContentController
        ucc.removeAllUserScripts()
        ucc.addUserScript(WKUserScript(source: BrowserView.pageScript(script), injectionTime: .atDocumentStart,
                                       forMainFrameOnly: true, in: .page))
    }

    /// Break the cycles (the controller holds this handler, this holds the web
    /// view) and take the view off the window.
    func close() {
        observations.removeAll()
        web.stopLoading()
        web.configuration.userContentController.removeAllScriptMessageHandlers()
        web.configuration.userContentController.removeAllUserScripts()
        web.navigationDelegate = nil
        web.uiDelegate = nil
        web.removeFromSuperview()
    }

    /// KVO fires once per property; one state event per run-loop turn covers a burst.
    private func stateChanged() {
        guard !statePending else { return }
        statePending = true
        DispatchQueue.main.async { [weak self] in
            MainActor.assumeIsolated {
                guard let self else { return }
                self.statePending = false
                guard self.web.superview != nil else { return }   // detached meanwhile
                self.owner?.send(["view": self.id, "ev": "state",
                                  "url": self.web.url?.absoluteString ?? "",
                                  "title": self.web.title ?? "",
                                  "canBack": self.web.canGoBack, "canForward": self.web.canGoForward,
                                  "loading": self.web.isLoading])
            }
        }
    }

    // MARK: WKScriptMessageHandler — the page's __mysticalPost

    func userContentController(_ ucc: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame else { return }
        owner?.send(["view": id, "ev": "frame", "m": BrowserView.frameMessage(message.body)])
    }

    // MARK: WKNavigationDelegate

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        webView.reload()
    }

    // MARK: WKUIDelegate

    /// Mystical's microphone is for the dashboard, not for the pages it shows.
    func webView(_ webView: WKWebView, decideMediaCapturePermissionsFor origin: WKSecurityOrigin,
                 initiatedBy frame: WKFrameInfo, type: WKMediaCaptureType) async -> WKPermissionDecision {
        .deny
    }

    /// `window.open` and `target=_blank` load here: one view, one tab.
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        webView.load(action.request)
        return nil
    }

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo) async {
        PagePanels.alert(message)
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo) async -> Bool {
        PagePanels.confirm(message)
    }

    func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String,
                 defaultText: String?, initiatedByFrame frame: WKFrameInfo) async -> String? {
        PagePanels.prompt(prompt, defaultText: defaultText)
    }

    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
                 initiatedByFrame frame: WKFrameInfo) async -> [URL]? {
        PagePanels.open(parameters)
    }
}
