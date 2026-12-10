using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace Mystical.Core;

/// The pure half of BrowserViews: the design browser's page <-> shell protocol
/// (docs/superpowers/specs/design-browser.md, "Page <-> shell (native mode)").
/// The page calls `window.webkit.messageHandlers.mysticalView.postMessage(msg)`;
/// shim.js wraps each one as `{mysticalView: msg}` over chrome.webview — no root
/// `id`, so Notifier passes it by, and no root `op`, so the F11 hook does too.
/// Answers and events go back as a call to `window.__mysticalView(json)`.
public static class ViewProtocol
{
    /// The key shim.js wraps a view message in.
    public const string Tag = "mysticalView";

    public static readonly string[] Ops =
    {
        "hello", "attach", "rect", "visible", "navigate", "back", "forward", "reload",
        "stop", "eval", "snapshot", "clear", "detach", "cdp",
    };

    /// One order from the page. `IdJson` is the id's raw JSON (number or string),
    /// echoed back as it came; `Body` is the whole message for the op's fields.
    public sealed record Order(string Op, string? IdJson, string View, JsonElement Body);

    /// A dashboard web message, or null when it isn't a view order.
    public static Order? Parse(string webMessageAsJson)
    {
        try
        {
            using var doc = JsonDocument.Parse(webMessageAsJson);
            if (doc.RootElement.ValueKind != JsonValueKind.Object
                || !doc.RootElement.TryGetProperty(Tag, out var m) || m.ValueKind != JsonValueKind.Object) return null;
            var op = Json.Str(m, "op");
            if (string.IsNullOrEmpty(op)) return null;
            string? id = m.TryGetProperty("id", out var idEl) && idEl.ValueKind is JsonValueKind.Number or JsonValueKind.String
                ? idEl.GetRawText() : null;
            return new Order(op, id, Json.Str(m, "view") ?? "", m.Clone());
        }
        catch (JsonException) { return null; }
    }

    /// The script that hands `payload` to the page.
    public static string Deliver(JsonNode payload) =>
        "window.__mysticalView && window.__mysticalView(" + payload.ToJsonString() + ")";

    public static JsonObject Reply(string? idJson, JsonNode? result, string? error)
    {
        var o = new JsonObject { ["id"] = idJson is null ? null : JsonNode.Parse(idJson) };
        if (error is null) o["result"] = result;
        else o["error"] = error;
        return o;
    }

    /// A WebView2 profile name for a project's profile id. WebView2 allows
    /// letters, digits and `#@$()+-_~. `, at most 64, case-insensitive, never
    /// ending in `.` or space. An id that is already lowercase `[a-z0-9_-]` and
    /// short keeps its name (readable on disk); anything else is clipped and
    /// suffixed with a hash of the original, so two ids never share a profile.
    /// The `v-` prefix keeps clear of the dashboard's own "Default" profile.
    public static string Profile(string? id)
    {
        if (string.IsNullOrEmpty(id)) return "v-default";
        var lossless = id.Length <= 60 && id.All(c => c is (>= 'a' and <= 'z') or (>= '0' and <= '9') or '-' or '_');
        if (lossless) return "v-" + id;
        var safe = new string(id.ToLowerInvariant().Select(c => c is (>= 'a' and <= 'z') or (>= '0' and <= '9') or '-' or '_' ? c : '_').ToArray());
        if (safe.Length > 40) safe = safe[..40];
        var hash = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(id)))[..12].ToLowerInvariant();
        return "v-" + safe + "-" + hash;
    }

    /// `{x,y,w,h}` in the dashboard's CSS px; null when any is missing.
    public sealed record Rect(double X, double Y, double W, double H)
    {
        public static Rect? Parse(JsonElement body)
        {
            if (body.ValueKind != JsonValueKind.Object || !body.TryGetProperty("rect", out var r)
                || r.ValueKind != JsonValueKind.Object) return null;
            double? N(string k) => r.TryGetProperty(k, out var v) && v.ValueKind == JsonValueKind.Number ? v.GetDouble() : null;
            if (N("x") is not { } x || N("y") is not { } y || N("w") is not { } w || N("h") is not { } h) return null;
            return new Rect(x, y, w, h);
        }

        /// Device px for a control at the dashboard's origin: CSS px times the
        /// page's device pixel ratio (monitor DPI / 96 times the zoom). Edges
        /// are rounded, not the size, so neighbouring rects never gap or overlap.
        public (int X, int Y, int W, int H) Scale(double scale)
        {
            if (!(scale > 0)) scale = 1;
            static int R(double v) => (int)Math.Round(v, MidpointRounding.AwayFromZero);
            int left = R(X * scale), top = R(Y * scale);
            int right = R((X + Math.Max(0, W)) * scale), bottom = R((Y + Math.Max(0, H)) * scale);
            return (left, top, Math.Max(0, right - left), Math.Max(0, bottom - top));
        }
    }

    /// What the view's page sees at document start: `__mysticalPost` (tagged so a
    /// page's own chrome.webview posts aren't taken for the design tools'), then
    /// the given script, top frame only — WebView2 runs injected scripts in
    /// every frame. Newlines around it so a trailing line comment can't eat the `}`.
    public static string Prelude(string? script) =>
        "window.__mysticalPost = (m) => window.chrome.webview.postMessage(JSON.stringify({__mysticalFrame:1, m}));\n"
        + "if (window.top === window) {\n" + (script ?? "") + "\n}\n";

    /// A message from the view's page (its WebMessageAsJson): the `m` that
    /// `__mysticalPost` sent, or null for anything else.
    public static JsonNode? Frame(string webMessageAsJson, out bool ok)
    {
        ok = false;
        try
        {
            var outer = JsonNode.Parse(webMessageAsJson);
            // __mysticalPost sends a string; take an object too.
            if (outer is JsonValue v && v.TryGetValue<string>(out var s)) outer = JsonNode.Parse(s);
            if (outer is not JsonObject o || !o.TryGetPropertyValue("__mysticalFrame", out var tag) || tag is null) return null;
            ok = true;
            var m = o["m"];
            o.Remove("m");      // detach it from its parent so it can be re-parented
            return m;
        }
        catch (JsonException) { return null; }
    }

    /// ExecuteScriptAsync's JSON text as a result: a string comes back as the
    /// plain string (the page's helper always returns one), anything else as
    /// its parsed JSON; undefined arrives as "null".
    public static JsonNode? EvalResult(string executeScriptJson)
    {
        try { return JsonNode.Parse(executeScriptJson); }
        catch (JsonException) { return JsonValue.Create(executeScriptJson); }
    }
}
