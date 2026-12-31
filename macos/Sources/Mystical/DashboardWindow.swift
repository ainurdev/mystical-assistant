import AppKit
import MysticalCore
import WebKit

/// The one window: the dashboard in a WKWebView, plus the host duties a bare web
/// view silently drops — file pickers, confirm()/prompt(), downloads, links
/// that belong in a browser. Closing it only hides it, so the page (and with it
/// the notification rules) keeps running.
@MainActor
final class DashboardWindow: NSWindowController, NSWindowDelegate, WKNavigationDelegate,
                             WKUIDelegate, WKDownloadDelegate {
    let webView: WKWebView
    private let placeholder = Placeholder()
    private let bridge: Bridge
    private let notifier: Notifier
    /// The design view's native browser views, laid over this one (BrowserViews).
    let views: BrowserViews
    /// The dashboard URL last loaded, and whether that load is showing.
    private var loaded: URL?
    private var showingPage = false
    private var titleObs: NSKeyValueObservation?
    var onVisibilityChange: ((Bool) -> Void)?
    var onStart: (() -> Void)?

    init(bridge: Bridge, notifier: Notifier) {
        self.bridge = bridge
        self.notifier = notifier
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()           // settings, drafts, sounds persist
        config.preferences.inactiveSchedulingPolicy = .none   // keep polling while hidden
        config.mediaTypesRequiringUserActionForPlayback = []  // chimes need no click
        let version = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "1"
        config.applicationNameForUserAgent = "MysticalMac/\(version)"
        views = BrowserViews(version: version)
        let ucc = config.userContentController
        ucc.addScriptMessageHandler(notifier, contentWorld: .page, name: NotificationShim.handlerName)
        ucc.add(views, contentWorld: .page, name: BrowserView.handlerName)
        ucc.addUserScript(WKUserScript(source: NotificationShim.source(permission: notifier.permission),
                                       injectionTime: .atDocumentStart, forMainFrameOnly: true))
        webView = WKWebView(frame: .zero, configuration: config)
        webView.isInspectable = true
        webView.allowsBackForwardNavigationGestures = false
        views.host = webView
        let zoom = UserDefaults.standard.double(forKey: "pageZoom")
        webView.pageZoom = zoom > 0 ? zoom : 1

        let window = PageWindow(contentRect: NSRect(x: 0, y: 0, width: 1440, height: 900),
                                styleMask: [.titled, .closable, .miniaturizable, .resizable],
                                backing: .buffered, defer: false)
        window.title = "mystical//assistant"
        window.minSize = NSSize(width: 720, height: 480)
        window.backgroundColor = Placeholder.ground
        window.isReleasedWhenClosed = false
        window.center()
        window.setFrameAutosaveName("Dashboard")
        // The HUD's top row is the title bar: transparent, no drawn title (the
        // window's title still names Mission Control and the Window menu), and
        // no AppKit traffic lights — the page draws its own in the Brand cap and
        // asks for close/minimize/zoom (Notifier "window") and for a drag
        // (Notifier "drag") from the row's bare surface, since a web view never
        // moves the window. --mac-titlebar (injected below) is the bar's height.
        window.titlebarAppearsTransparent = true
        window.titleVisibility = .hidden
        window.styleMask.insert(.fullSizeContentView)
        super.init(window: window)
        window.delegate = self
        hideTrafficLights()
        let bar = window.frame.height - window.contentLayoutRect.height
        webView.configuration.userContentController.addUserScript(WKUserScript(
            source: "document.documentElement.style.setProperty('--mac-titlebar','\(Int(bar > 0 ? bar : 28))px')",
            injectionTime: .atDocumentStart, forMainFrameOnly: true))
        // The page's title is the window's — the open session, once the page
        // names it (lib/mac.ts). An older dist's static title loses its suffix.
        titleObs = webView.observe(\.title, options: [.new]) { [weak self] _, _ in
            MainActor.assumeIsolated {
                guard let self else { return }
                let t = (self.webView.title ?? "").replacingOccurrences(of: " — dashboard", with: "")
                self.window?.title = t.isEmpty ? "mystical//assistant" : t
            }
        }

        let root = NSView()
        for v in [webView, placeholder] as [NSView] {
            v.translatesAutoresizingMaskIntoConstraints = false
            root.addSubview(v)
            NSLayoutConstraint.activate([
                v.leadingAnchor.constraint(equalTo: root.leadingAnchor),
                v.trailingAnchor.constraint(equalTo: root.trailingAnchor),
                v.topAnchor.constraint(equalTo: root.topAnchor),
                v.bottomAnchor.constraint(equalTo: root.bottomAnchor),
            ])
        }
        window.contentView = root
        webView.navigationDelegate = self
        webView.uiDelegate = self
        placeholder.button.target = self
        placeholder.button.action = #selector(startPressed)
        placeholder.show(.waiting)
    }

    required init?(coder: NSCoder) { fatalError() }

    /// AppKit's traffic lights stay hidden; the page draws its own (Notifier "window").
    private func hideTrafficLights() {
        for b in [NSWindow.ButtonType.closeButton, .miniaturizeButton, .zoomButton] {
            window?.standardWindowButton(b)?.isHidden = true
        }
    }

    // MARK: state

    /// Called on every bridge change: load the dashboard when it answers, cover
    /// it with the native placeholder when it doesn't.
    func sync() {
        if bridge.repoMissing {
            return cover(.missing(bridge.repo))
        }
        if bridge.up, let url = bridge.status?.dashboardURL {
            // Same dashboard still showing: leave it alone — it reconnects itself.
            if showingPage, URLPolicy.sameDashboard(loaded, url) { return }
            load(url)
            return
        }
        // A missed poll or two is a restart's first seconds, or a busy machine.
        guard bridge.misses >= Bridge.downAfter || !(bridge.status?.answering ?? false) else { return }
        cover(bridge.status?.running == true ? .waiting : .stopped)
    }

    private func load(_ url: URL) {
        loaded = url
        showingPage = true
        placeholder.isHidden = true
        webView.load(URLRequest(url: url))
    }

    private func cover(_ state: Placeholder.State) {
        showingPage = false
        placeholder.show(state)
        placeholder.isHidden = false
    }

    /// Open one session: the page showing switches to it in place (App.tsx
    /// `__mysticalOpenSession`); without one, a full load of `?s=<id>` — the
    /// dashboard's own deep link. An empty id (a Rivendell offer has no session)
    /// just brings the window forward.
    func open(session id: String) {
        show()
        guard !id.isEmpty, let base = bridge.status?.dashboardURL else { return }
        Task {
            if showingPage, (try? await webView.callAsyncJavaScript(
                "return window.__mysticalOpenSession?.(id) === true",
                arguments: ["id": id], contentWorld: .page)) as? Bool == true { return }
            load(URLPolicy.session(base, id))
        }
    }

    /// A banner was clicked: let the page that made it handle it (it already
    /// knows how to open that session); if that page is gone, deep-link.
    func notificationClicked(_ id: String) {
        show()
        let arg = String(data: try! JSONSerialization.data(withJSONObject: [id]), encoding: .utf8)!
        webView.evaluateJavaScript("window.__mysticalNotificationClick?.(...\(arg)) === true") {
            [weak self] result, _ in
            guard (result as? Bool) != true else { return }
            // Not a session's banner (a Rivendell offer, a PR): the window is enough.
            Task { @MainActor in self?.open(session: NotificationShim.session(fromIdentifier: id) ?? "") }
        }
    }

    /// A banner button was tapped: run the page's handler where it is — the
    /// window stays wherever it was. If that page is gone, open the session.
    func notificationAction(_ id: String, _ action: String) {
        let arg = String(data: try! JSONSerialization.data(withJSONObject: [id, action]), encoding: .utf8)!
        webView.evaluateJavaScript("window.__mysticalNotificationAction?.(...\(arg)) === true") {
            [weak self] result, _ in
            guard (result as? Bool) != true else { return }
            Task { @MainActor in self?.open(session: NotificationShim.session(fromIdentifier: id) ?? "") }
        }
    }

    func show() {
        onVisibilityChange?(true)
        showWindow(nil)
        window?.makeKeyAndOrderFront(nil)
        NSApp.activate()
    }

    func reload() {
        if showingPage { webView.reload() } else { sync() }
    }

    func zoom(_ factor: Double?) {
        webView.pageZoom = factor.map { min(3, max(0.5, webView.pageZoom * $0)) } ?? 1
        UserDefaults.standard.set(webView.pageZoom, forKey: "pageZoom")
    }

    @objc private func startPressed() { onStart?() }

    /// What the placeholder says, or nil when the dashboard is showing (Probe).
    var placeholderText: String? { placeholder.isHidden ? nil : placeholder.title.stringValue }

    // MARK: NSWindowDelegate

    /// Full screen is AppKit's own, on a Space of its own: the menu bar auto-hides
    /// and comes back at the top edge, the Dock stays away (auto-hidden, it
    /// lingers under the cursor after a click on the Dock icon). The menu bar's
    /// reveal also slides the window's title strip down with it — empty here, no
    /// title or traffic lights — from a detached window AppKit builds for full
    /// screen; that window's content is hidden, so the menu bar comes down alone.
    func window(_ window: NSWindow, willUseFullScreenPresentationOptions
                proposed: NSApplication.PresentationOptions) -> NSApplication.PresentationOptions {
        proposed.subtracting(.autoHideDock).union(.hideDock)
    }

    func windowDidEnterFullScreen(_ notification: Notification) {
        // shortcut: matched by AppKit's private class name; if a macOS release
        // renames it, the empty strip comes back (nothing else breaks).
        NSApp.windows.first { $0.className == "NSToolbarFullScreenWindow" }?.contentView?.isHidden = true
    }

    /// Closing only hides the window — out of full screen first, since a window
    /// ordered out there leaves its Space behind, empty.
    private var hideAfterFullScreen = false
    func windowShouldClose(_ sender: NSWindow) -> Bool {
        if sender.styleMask.contains(.fullScreen) {
            hideAfterFullScreen = true
            sender.toggleFullScreen(nil)
            return false
        }
        sender.orderOut(nil)
        onVisibilityChange?(false)
        return false
    }

    func windowDidExitFullScreen(_ notification: Notification) {
        guard hideAfterFullScreen, let window else { return }
        hideAfterFullScreen = false
        _ = windowShouldClose(window)
    }

    // MARK: WKNavigationDelegate

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 preferences: WKWebpagePreferences)
        async -> (WKNavigationActionPolicy, WKWebpagePreferences) {
        if action.shouldPerformDownload { return (.download, preferences) }
        switch URLPolicy.decide(action.request.url, origin: bridge.status?.origin,
                                mainFrame: action.targetFrame?.isMainFrame ?? true,
                                newWindow: action.targetFrame == nil) {
        case .inView: return (.allow, preferences)
        case .browser:
            if let url = action.request.url { NSWorkspace.shared.open(url) }
            return (.cancel, preferences)
        case .ignore: return (.cancel, preferences)
        }
    }

    func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse)
        async -> WKNavigationResponsePolicy {
        response.canShowMIMEType ? .allow : .download
    }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction,
                 didBecome download: WKDownload) { download.delegate = self }

    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse,
                 didBecome download: WKDownload) { download.delegate = self }

    /// A new page (a reload, the bridge back): the one that placed the native
    /// views is gone, so they go too. Hash routes are same-document and don't land here.
    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        views.detachAll()
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        // The script was seeded at creation; the answer may have changed since.
        Task {
            let p = await notifier.refreshPermission()
            _ = try? await webView.evaluateJavaScript("window.__mysticalSetPermission?.('\(p)')")
        }
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!,
                 withError error: Error) {
        // Not WebKit's error page: ours, and the poll brings the page back.
        cover(bridge.status?.running == true ? .waiting : .stopped)
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        webView.reload()
    }

    // MARK: WKUIDelegate

    /// The microphone for the dashboard (URLPolicy.mayHear), nothing else. macOS
    /// asks for the app itself once, with build.sh's NSMicrophoneUsageDescription.
    func webView(_ webView: WKWebView, decideMediaCapturePermissionsFor origin: WKSecurityOrigin,
                 initiatedBy frame: WKFrameInfo, type: WKMediaCaptureType) async -> WKPermissionDecision {
        var asked = URLComponents()
        asked.scheme = origin.`protocol`
        asked.host = origin.host
        asked.port = origin.port
        return URLPolicy.mayHear(asked.url, origin: bridge.status?.origin, mainFrame: frame.isMainFrame,
                                 soundOnly: type == .microphone) ? .grant : .deny
    }

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if URLPolicy.decide(action.request.url, origin: bridge.status?.origin,
                            mainFrame: true, newWindow: true) == .browser,
           let url = action.request.url {
            NSWorkspace.shared.open(url)
        }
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

    // MARK: WKDownloadDelegate

    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse,
                  suggestedFilename: String) async -> URL? {
        let dir = FileManager.default.urls(for: .downloadsDirectory, in: .userDomainMask)[0]
        let base = (suggestedFilename as NSString).deletingPathExtension
        let ext = (suggestedFilename as NSString).pathExtension
        var url = dir.appendingPathComponent(suggestedFilename)
        var n = 1
        while FileManager.default.fileExists(atPath: url.path) {
            n += 1
            url = dir.appendingPathComponent(ext.isEmpty ? "\(base) \(n)" : "\(base) \(n).\(ext)")
        }
        return url
    }

    func downloadDidFinish(_ download: WKDownload) {
        if let url = download.progress.fileURL { NSWorkspace.shared.activateFileViewerSelecting([url]) }
    }
}

/// alert()/confirm()/prompt() and file pickers, which a bare web view drops:
/// the dashboard's and the design browser's views (BrowserViews) both ask here.
@MainActor
enum PagePanels {
    static func alert(_ text: String) {
        _ = panel(text, buttons: ["OK"]).runModal()
    }

    static func confirm(_ text: String) -> Bool {
        panel(text, buttons: ["OK", "Cancel"]).runModal() == .alertFirstButtonReturn
    }

    static func prompt(_ text: String, defaultText: String?) -> String? {
        let a = panel(text, buttons: ["OK", "Cancel"])
        let field = NSTextField(string: defaultText ?? "")
        field.frame = NSRect(x: 0, y: 0, width: 300, height: 24)
        a.accessoryView = field
        a.window.initialFirstResponder = field
        return a.runModal() == .alertFirstButtonReturn ? field.stringValue : nil
    }

    static func open(_ parameters: WKOpenPanelParameters) -> [URL]? {
        let picker = NSOpenPanel()
        picker.allowsMultipleSelection = parameters.allowsMultipleSelection
        picker.canChooseDirectories = parameters.allowsDirectories
        picker.canChooseFiles = true
        return picker.runModal() == .OK ? picker.urls : nil
    }

    private static func panel(_ text: String, buttons: [String]) -> NSAlert {
        let a = NSAlert()
        a.messageText = text
        buttons.forEach { a.addButton(withTitle: $0) }
        return a
    }
}

/// Esc belongs to the page. One the page doesn't preventDefault (most of its
/// close-on-Esc handlers) comes back from WebKit as cancelOperation:, which
/// NSWindow answers by leaving full screen. ⌃⌘F and the page's green light still do.
private final class PageWindow: NSWindow {
    override func cancelOperation(_ sender: Any?) {}
}

/// What the window shows instead of WebKit's error page: the brand's ground and
/// phosphor teal, one line of state, and the one action that helps.
@MainActor
final class Placeholder: NSView {
    enum State: Equatable { case waiting, stopped, missing(String) }

    static let ground = NSColor(red: 0x06 / 255, green: 0x0a / 255, blue: 0x0a / 255, alpha: 1)
    static let teal = NSColor(red: 0x7f / 255, green: 0xe9 / 255, blue: 0xd8 / 255, alpha: 1)

    let title = NSTextField(labelWithString: "")
    let detail = NSTextField(wrappingLabelWithString: "")
    let button = NSButton(title: "Start the bridge", target: nil, action: nil)
    private let spinner = NSProgressIndicator()

    init() {
        super.init(frame: .zero)
        wantsLayer = true
        layer?.backgroundColor = Self.ground.cgColor
        let mono = { (size: CGFloat, w: NSFont.Weight) in NSFont.monospacedSystemFont(ofSize: size, weight: w) }
        title.font = mono(15, .semibold)
        title.textColor = Self.teal
        detail.font = mono(12, .regular)
        detail.textColor = Self.teal.withAlphaComponent(0.6)
        detail.alignment = .center
        detail.preferredMaxLayoutWidth = 460
        spinner.style = .spinning
        spinner.controlSize = .small
        let stack = NSStackView(views: [spinner, title, detail, button])
        stack.orientation = .vertical
        stack.spacing = 12
        stack.translatesAutoresizingMaskIntoConstraints = false
        addSubview(stack)
        NSLayoutConstraint.activate([
            stack.centerXAnchor.constraint(equalTo: centerXAnchor),
            stack.centerYAnchor.constraint(equalTo: centerYAnchor),
        ])
    }

    required init?(coder: NSCoder) { fatalError() }

    func show(_ state: State) {
        switch state {
        case .waiting:
            title.stringValue = "✦ waiting for the bridge…"
            detail.stringValue = "The dashboard loads the moment it answers."
            button.isHidden = true
            spinner.isHidden = false
            spinner.startAnimation(nil)
        case .stopped:
            title.stringValue = "✦ the bridge is stopped"
            detail.stringValue = "Sessions keep their history; nothing runs until it's back."
            button.isHidden = false
            spinner.isHidden = true
            spinner.stopAnimation(nil)
        case .missing(let repo):
            title.stringValue = "✦ can't find the checkout"
            detail.stringValue = "This app was built from \(repo.isEmpty ? "an unknown path" : repo), "
                + "which has no bin/mystical now. Rebuild it from your checkout: mystical app"
            button.isHidden = true
            spinner.isHidden = true
            spinner.stopAnimation(nil)
        }
    }
}
