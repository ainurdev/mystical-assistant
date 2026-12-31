using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using Mystical.Core;

namespace Mystical;

/// The design browser's native mode on Windows (docs/superpowers/specs/design-browser.md,
/// "Page <-> shell"): a second WebView2 laid over the dashboard's design pane, so the
/// page under design runs on its real origin with storage that persists, and the
/// bridge drives the same browser the user is looking at.
///
/// Why a WebView2 control over the page rather than anything inside it: an iframe
/// is what the proxy already does and what this replaces (wrong origin, CORS,
/// sign-ins that leave the frame). A sibling control above the dashboard's is the
/// one way to show a real top-level browser in the same window.
///
/// One view per chat (`view` is the chat's session id); one WebView2 profile per
/// project (`profile`), on the dashboard's own environment — same browser process
/// and user data folder, so no second Chromium starts, while cookies and storage
/// stay apart per profile (ViewProtocol.Profile names it). The page sends orders
/// through shim.js's `mysticalView` handler; each is answered with `{id, result}`
/// or `{id, error}`, and state/frame events go up unasked, all through
/// `window.__mysticalView`. Agents get trusted input through `cdp`
/// (Input.dispatchMouseEvent / KeyEvent), which the Mac and Linux shells lack.
///
/// shortcut: the view sits above the dashboard (an HWND can't be under a web
/// page's DOM), so nothing the dashboard draws can overlap it; the page docks such
/// things beside the view instead. Ceiling: a popover across the stage is hidden.
/// shortcut: popups (window.open, target=_blank) load in the same view, so an OAuth
/// flow that needs window.opener breaks here; streamed mode keeps real popups.
/// shortcut: `eval` hands back what ExecuteScriptAsync gives — a Promise reads as
/// {}; the page's helper returns strings synchronously, so nothing awaits one yet.
/// shortcut: any page in a view can call chrome.webview.postMessage and forge a
/// `__mysticalFrame` message to the design tools; they treat frame messages as
/// page data, never as orders. Ceiling: a hostile page can spam the design tools.
/// shortcut: a crashed view process is logged and reported as not loading; the
/// page re-attaches on its next order (nothing restarts it here).
public sealed class BrowserViews
{
    readonly DashboardForm form;
    readonly string version;
    readonly Dictionary<string, View> views = new();

    sealed class View
    {
        public required string Id;
        public required string Profile;
        public required WebView2 Web;
        public Task Ready = Task.CompletedTask;
        public ViewProtocol.Rect? Rect;
        public bool On = true;
        public bool Loading;
        public string? ScriptId;
        public bool Gone;
        public CoreWebView2 Core => Web.CoreWebView2;
    }

    public BrowserViews(DashboardForm form, string version)
    {
        this.form = form;
        this.version = version;
        form.PageLeaving += DetachAll;
        form.PageScaleChanged += () => { foreach (var v in views.Values) Place(v); };
    }

    /// Hooked on the dashboard's core next to Notifier: only `{mysticalView: ...}`
    /// messages are ours.
    public void Attach(CoreWebView2 core)
    {
        core.WebMessageReceived += async (_, e) =>
        {
            if (ViewProtocol.Parse(e.WebMessageAsJson) is not { } order) return;
            JsonObject reply;
            try
            {
                reply = ViewProtocol.Reply(order.IdJson, await Handle(order), null);
            }
            catch (Exception ex)
            {
                reply = ViewProtocol.Reply(order.IdJson, null, ex.Message);
            }
            await Send(reply);
        };
    }

    Task Send(JsonNode payload) => form.Eval(ViewProtocol.Deliver(payload));

    async Task<JsonNode?> Handle(ViewProtocol.Order o)
    {
        var b = o.Body;
        switch (o.Op)
        {
            case "hello":
                return new JsonObject
                {
                    ["engine"] = "webview2",
                    ["ops"] = new JsonArray(ViewProtocol.Ops.Select(x => (JsonNode?)JsonValue.Create(x)).ToArray()),
                    ["version"] = version,
                };
            case "attach":
                return await AttachView(o.View, Json.Str(b, "profile"), Json.Str(b, "url"), ViewProtocol.Rect.Parse(b), Json.Str(b, "script"));
            case "clear":
                await Clear(Json.Str(b, "profile") ?? (views.TryGetValue(o.View, out var cv) ? cv.Profile : null));
                return null;
            case "detach":
                if (views.Remove(o.View, out var dv)) Destroy(dv);
                return null;
        }
        if (!views.TryGetValue(o.View, out var v)) throw new InvalidOperationException("no view " + o.View + ": attach first");
        await v.Ready;
        var core = v.Core;
        switch (o.Op)
        {
            case "rect":
                v.Rect = ViewProtocol.Rect.Parse(b) ?? throw new ArgumentException("rect needs {x,y,w,h}");
                Place(v);
                return null;
            case "visible":
                v.On = Json.Bool(b, "on");
                Place(v);
                return null;
            case "navigate":
                core.Navigate(Json.Str(b, "url") ?? throw new ArgumentException("navigate needs a url"));
                return null;
            case "back": if (core.CanGoBack) core.GoBack(); return null;
            case "forward": if (core.CanGoForward) core.GoForward(); return null;
            case "reload": core.Reload(); return null;
            case "stop": core.Stop(); return null;
            case "eval":
                return ViewProtocol.EvalResult(await core.ExecuteScriptAsync(Json.Str(b, "js") ?? throw new ArgumentException("eval needs js")));
            case "snapshot":
            {
                using var ms = new MemoryStream();
                await core.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png, ms);
                return "data:image/png;base64," + Convert.ToBase64String(ms.ToArray());
            }
            case "cdp":
            {
                var method = Json.Str(b, "method") ?? throw new ArgumentException("cdp needs a method");
                var args = b.TryGetProperty("params", out var p) && p.ValueKind == JsonValueKind.Object ? p.GetRawText() : "{}";
                return JsonNode.Parse(await core.CallDevToolsProtocolMethodAsync(method, args));
            }
            default:
                throw new InvalidOperationException("unknown op " + o.Op);
        }
    }

    async Task<JsonNode?> AttachView(string id, string? profile, string? url, ViewProtocol.Rect? rect, string? script)
    {
        if (id.Length == 0) throw new ArgumentException("attach needs a view");
        var name = ViewProtocol.Profile(profile);
        if (views.TryGetValue(id, out var v) && v.Profile != name)
        {
            views.Remove(id);
            Destroy(v);
            v = null;
        }
        if (v is null)
        {
            v = Create(id, name);
            views[id] = v;
        }
        await v.Ready;
        if (v.Gone) throw new InvalidOperationException("detached while attaching");
        // Reused view: the newest script replaces the old one for later loads.
        if (v.ScriptId is { } old) v.Core.RemoveScriptToExecuteOnDocumentCreated(old);
        v.ScriptId = await v.Core.AddScriptToExecuteOnDocumentCreatedAsync(ViewProtocol.Prelude(script));
        if (rect is not null) v.Rect = rect;
        v.On = true;
        Place(v);
        if (!string.IsNullOrEmpty(url)) v.Core.Navigate(url);
        return StateOf(v);
    }

    View Create(string id, string profile)
    {
        var env = form.Core?.Environment ?? throw new InvalidOperationException("the dashboard's WebView2 isn't up");
        var web = new WebView2 { Visible = false, DefaultBackgroundColor = Color.White };
        form.Controls.Add(web);
        web.BringToFront();
        var made = new View { Id = id, Profile = profile, Web = web };
        made.Ready = Init();
        return made;

        async Task Init()
        {
            var options = env.CreateCoreWebView2ControllerOptions();
            options.ProfileName = profile;
            // A hidden control has no window yet, and WebView2 needs one to host in.
            _ = web.Handle;
            await web.EnsureCoreWebView2Async(env, options);
            var core = web.CoreWebView2;
            core.Settings.AreDevToolsEnabled = true;
            core.Settings.IsStatusBarEnabled = false;
            core.NewWindowRequested += (_, e) => { e.Handled = true; core.Navigate(e.Uri); };
            // Mystical's microphone is for the dashboard, not for the pages it shows.
            core.PermissionRequested += (_, e) =>
            {
                if (e.PermissionKind is CoreWebView2PermissionKind.Microphone or CoreWebView2PermissionKind.Camera)
                    e.State = CoreWebView2PermissionState.Deny;
            };
            core.NavigationStarting += (_, _) => { made.Loading = true; State(made); };
            core.NavigationCompleted += (_, _) => { made.Loading = false; State(made); };
            core.SourceChanged += (_, _) => State(made);
            core.DocumentTitleChanged += (_, _) => State(made);
            core.HistoryChanged += (_, _) => State(made);
            core.WebMessageReceived += (_, e) =>
            {
                var m = ViewProtocol.Frame(e.WebMessageAsJson, out var ok);
                if (ok && !made.Gone) _ = Send(new JsonObject { ["view"] = made.Id, ["ev"] = "frame", ["m"] = m });
            };
            core.ProcessFailed += (_, e) =>
            {
                App.Log($"browser view {made.Id} process failed: {e.ProcessFailedKind} ({e.Reason})");
                made.Loading = false;
                State(made);
            };
        }
    }

    JsonObject StateOf(View v)
    {
        var c = v.Core;
        return new JsonObject
        {
            ["view"] = v.Id, ["ev"] = "state", ["url"] = c.Source, ["title"] = c.DocumentTitle,
            ["canBack"] = c.CanGoBack, ["canForward"] = c.CanGoForward, ["loading"] = v.Loading,
        };
    }

    void State(View v)
    {
        if (v.Gone) return;
        try { _ = Send(StateOf(v)); }
        catch (Exception) { }   // the core went away mid-event
    }

    /// CSS rect -> device px over the dashboard control (which fills the form).
    void Place(View v)
    {
        if (v.Gone) return;
        if (v.Rect is not { } r) { v.Web.Visible = false; return; }
        var (x, y, w, h) = r.Scale(form.CssScale);
        v.Web.Bounds = new Rectangle(x, y, w, h);
        v.Web.Visible = v.On && w > 0 && h > 0;
        if (v.Web.Visible) v.Web.BringToFront();
    }

    /// All website data for a profile: through a live view on it, or a hidden
    /// one made just for this.
    async Task Clear(string? profile)
    {
        var name = ViewProtocol.Profile(profile);
        var live = views.Values.FirstOrDefault(x => x.Profile == name && !x.Gone);
        if (live is not null)
        {
            await live.Ready;
            await live.Core.Profile.ClearBrowsingDataAsync();
            return;
        }
        var temp = Create("", name);
        try
        {
            await temp.Ready;
            await temp.Core.Profile.ClearBrowsingDataAsync();
        }
        finally { Destroy(temp); }
    }

    void Destroy(View v)
    {
        v.Gone = true;
        form.Controls.Remove(v.Web);
        try { v.Web.Dispose(); } catch (Exception) { }
    }

    void DetachAll()
    {
        foreach (var v in views.Values) Destroy(v);
        views.Clear();
    }
}
