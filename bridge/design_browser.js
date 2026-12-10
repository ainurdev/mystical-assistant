// The design browser's helper in the page (bridge/design_browser.py), the same in both engines.
// It reads the page for an agent as text with refs ([e12]), finds what an agent points at, and,
// where the engine can't send real input (native WebKit views), clicks and types with script
// events. It keeps console errors and failed requests for the native engines, which have no
// DevTools to ask. Every function answers a JSON string, so each engine's eval returns one shape.
(function () {
  if (window.__mv) return;
  var refs = new Map(), byEl = new WeakMap(), next = 0, logs = [];
  var keep = function (kind, text) { logs.push({ kind: kind, text: String(text).slice(0, 500), at: Date.now() }); if (logs.length > 200) logs.shift(); };
  ["error", "warn"].forEach(function (k) {
    var orig = console[k];
    console[k] = function () { try { keep(k === "warn" ? "warning" : "error", Array.prototype.map.call(arguments, function (a) { return a && a.stack ? a.stack : typeof a === "object" ? JSON.stringify(a) : String(a); }).join(" ")); } catch (e) { /* unreadable */ } return orig.apply(this, arguments); };
  });
  addEventListener("error", function (e) { keep("exception", (e.error && e.error.stack) || e.message); });
  addEventListener("unhandledrejection", function (e) { keep("exception", "Unhandled rejection: " + ((e.reason && e.reason.stack) || e.reason)); });
  if (window.fetch) {
    var f = window.fetch;
    window.fetch = function (input, init) {
      var url = typeof input === "string" ? input : (input && input.url) || "";
      return f.apply(this, arguments).then(function (r) { if (r.status >= 400) keep("network", r.status + " " + (init && init.method || "GET") + " " + url); return r; },
        function (err) { keep("network", "failed " + url + ": " + err); throw err; });
    };
  }
  var X = XMLHttpRequest.prototype, open = X.open, send = X.send;
  X.open = function (m, u) { this.__mv = (m || "GET") + " " + u; return open.apply(this, arguments); };
  X.send = function () {
    var x = this;
    x.addEventListener("loadend", function () { if (x.status >= 400 || x.status === 0) keep("network", (x.status || "failed") + " " + x.__mv); });
    return send.apply(this, arguments);
  };

  var visible = function (el) {
    if (!el || !el.getBoundingClientRect) return false;
    var r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return false;
    var s = getComputedStyle(el);
    return s.visibility !== "hidden" && s.display !== "none" && +s.opacity !== 0;
  };
  var ROLES = { A: "link", BUTTON: "button", SELECT: "combobox", TEXTAREA: "textbox", SUMMARY: "button", OPTION: "option", IMG: "image" };
  var role = function (el) {
    var r = el.getAttribute && el.getAttribute("role");
    if (r) return r;
    if (el.tagName === "INPUT") {
      var t = (el.type || "text").toLowerCase();
      return t === "checkbox" ? "checkbox" : t === "radio" ? "radio" : t === "submit" || t === "button" || t === "reset" ? "button" : t === "hidden" ? "" : "textbox";
    }
    if (/^H[1-6]$/.test(el.tagName)) return "heading";
    if (el.tagName === "A" && !el.hasAttribute("href")) return "";
    return ROLES[el.tagName] || (el.isContentEditable && el === el.closest("[contenteditable]") ? "textbox" : "");
  };
  var interactive = function (el) {
    var r = role(el);
    return r && r !== "heading" && r !== "image" || el.onclick != null || (el.hasAttribute && el.hasAttribute("tabindex") && el.tabIndex >= 0);
  };
  var clean = function (s, n) { return String(s || "").replace(/\s+/g, " ").trim().slice(0, n || 120); };
  var name = function (el) {
    var label = el.getAttribute("aria-label") || el.getAttribute("title") || el.getAttribute("alt") || el.getAttribute("placeholder");
    if (!label && el.labels && el.labels[0]) label = el.labels[0].innerText;
    if (!label && el.getAttribute("aria-labelledby")) { var l = document.getElementById(el.getAttribute("aria-labelledby")); if (l) label = l.innerText; }
    if (!label && el.tagName !== "INPUT" && el.tagName !== "SELECT" && el.tagName !== "TEXTAREA") label = el.innerText;
    if (!label && el.type === "submit") label = el.value || "Submit";
    return clean(label);
  };
  var ref = function (el) {
    var r = byEl.get(el);
    if (!r) { r = "e" + (++next); byEl.set(el, r); refs.set(r, el); }
    return r;
  };

  var outline = function (max) {
    max = max || 12000;
    var out = [], size = 0, seenText = new Set();
    var add = function (line) { if (size > max) return; out.push(line); size += line.length + 1; };
    var walk = function (node, depth) {
      if (size > max) return;
      for (var c = node.firstChild; c; c = c.nextSibling) {
        if (c.nodeType === 3) {
          var t = clean(c.textContent, 200);
          var p = c.parentElement;
          if (t.length > 1 && p && !interactive(p) && !p.closest("a,button,[role=button],label") && visible(p) && !seenText.has(t)) { seenText.add(t); add("  ".repeat(depth) + "text: " + t); }
          continue;
        }
        if (c.nodeType !== 1 || /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|svg)$/i.test(c.tagName) || c.hasAttribute("data-mystical")) continue;
        if (!visible(c) && c.tagName !== "OPTION") { if (c.shadowRoot) walk(c.shadowRoot, depth); else if (getComputedStyle(c).display === "contents") walk(c, depth); continue; }
        var r = role(c);
        if (r === "heading") { add("  ".repeat(depth) + "heading " + JSON.stringify(clean(c.innerText))); continue; }
        if (interactive(c)) {
          var bits = ["[" + ref(c) + "]", r || c.tagName.toLowerCase(), JSON.stringify(name(c))];
          if ("value" in c && c.tagName !== "BUTTON" && r !== "button" && c.type !== "checkbox" && c.type !== "radio") bits.push("value=" + JSON.stringify(c.type === "password" ? (c.value ? "••••" : "") : clean(c.value, 80)));
          if (c.checked) bits.push("checked");
          if (c.disabled) bits.push("disabled");
          if (c.tagName === "A" && c.getAttribute("href")) bits.push("-> " + clean(c.getAttribute("href"), 80));
          add("  ".repeat(depth) + bits.join(" "));
          if (r === "combobox" || c.tagName === "SELECT") continue;
          if (r === "button" || r === "link") continue;
        }
        if (c.shadowRoot) walk(c.shadowRoot, depth + 1);
        if (c.tagName === "IFRAME") { add("  ".repeat(depth) + "[frame " + clean(c.src, 80) + "]"); continue; }
        walk(c, interactive(c) ? depth + 1 : depth);
      }
    };
    if (document.body) walk(document.body, 0);
    var head = "Title: " + document.title + "\nURL: " + location.href + "\n";
    return head + out.join("\n") + (size > max ? "\n… (cut: scroll or use eval for the rest)" : "");
  };

  var textMatch = function (test) {
    var best = null, bestScore = 1e9;
    var all = document.querySelectorAll("a,button,input,select,textarea,label,summary,[role],[onclick],[tabindex],h1,h2,h3,h4,h5,h6,p,span,div,li,td,th");
    for (var i = 0; i < all.length; i++) {
      var el = all[i];
      if (!visible(el)) continue;
      var t = name(el) || clean(el.innerText);
      if (!t || !test(t)) continue;
      var score = (interactive(el) ? 0 : 1000) + t.length;
      if (score < bestScore) { best = el; bestScore = score; }
    }
    return best;
  };
  var find = function (target) {
    var t = String(target || "").trim();
    if (/^e\d+$/.test(t)) { var el = refs.get(t); if (el && el.isConnected) return el; throw new Error("No element " + t + " on the page now: read it again."); }
    if (t.indexOf("text=") === 0) { var want = t.slice(5).toLowerCase(); var hit = textMatch(function (s) { return s.toLowerCase() === want; }) || textMatch(function (s) { return s.toLowerCase().indexOf(want) >= 0; }); if (hit) return hit; throw new Error("Nothing visible says " + JSON.stringify(t.slice(5)) + "."); }
    var m = t.match(/^\/(.+)\/([a-z]*)$/);
    if (m) { var re = new RegExp(m[1], m[2]); var h = textMatch(function (s) { return re.test(s); }); if (h) return h; throw new Error("Nothing visible matches " + t + "."); }
    try { var q = document.querySelector(t); if (q) return q; } catch (e) { /* not a selector: try it as text */ }
    var lo = t.toLowerCase(), byText = textMatch(function (s) { return s.toLowerCase() === lo; }) || textMatch(function (s) { return s.toLowerCase().indexOf(lo) >= 0; });
    if (byText) return byText;
    throw new Error("Found nothing for " + JSON.stringify(t) + ". Use a ref from read, text=…, /regex/ or a CSS selector.");
  };
  var about = function (el) { return (role(el) || el.tagName.toLowerCase()) + " " + JSON.stringify(name(el) || clean(el.innerText, 60)); };
  var rect = function (el) {
    el.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
    var r = el.getBoundingClientRect();
    var x = r.left + r.width / 2, y = r.top + r.height / 2;
    var top = document.elementFromPoint(x, y);
    return { x: x, y: y, w: r.width, h: r.height, about: about(el), covered: !!(top && top !== el && !el.contains(top) && !top.contains(el)) ? about(top) : "" };
  };
  var mouse = function (el, type, x, y) {
    var o = { bubbles: true, cancelable: true, composed: true, view: window, clientX: x, clientY: y, button: 0, buttons: type.indexOf("down") >= 0 ? 1 : 0 };
    el.dispatchEvent(type.indexOf("pointer") === 0 ? new PointerEvent(type, Object.assign({ pointerId: 1, pointerType: "mouse", isPrimary: true }, o)) : new MouseEvent(type, o));
  };
  var setValue = function (el, v) {
    var proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : el.tagName === "SELECT" ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    var d = Object.getOwnPropertyDescriptor(proto, "value");
    if (d && d.set) d.set.call(el, v); else el.value = v;
    el.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  };
  var KEYS = { Enter: 13, Tab: 9, Escape: 27, Backspace: 8, Delete: 46, ArrowUp: 38, ArrowDown: 40, ArrowLeft: 37, ArrowRight: 39, Space: 32, " ": 32, Home: 36, End: 35, PageUp: 33, PageDown: 34 };

  var api = {
    outline: function (max) { return outline(max); },
    rect: function (target) { return rect(find(target)); },
    focus: function (target) { var el = find(target); el.focus(); return { about: about(el) }; },
    // Script events: for engines without real input. Pages that check isTrusted won't take them.
    click: function (target) {
      var el = find(target), r = rect(el), at = document.elementFromPoint(r.x, r.y) || el;
      if (!el.contains(at)) at = el;
      ["pointerdown", "mousedown"].forEach(function (t) { mouse(at, t, r.x, r.y); });
      if (el.focus) el.focus();
      ["pointerup", "mouseup", "click"].forEach(function (t) { mouse(at, t, r.x, r.y); });
      return { about: r.about };
    },
    select: function (target, value) {
      var el = find(target);
      if (el.tagName !== "SELECT") throw new Error(about(el) + " isn't a select.");
      var opt = Array.prototype.find.call(el.options, function (o) { return o.value === value || clean(o.text).toLowerCase() === String(value).toLowerCase(); });
      if (!opt) throw new Error("No option " + JSON.stringify(value) + " in " + about(el) + ".");
      setValue(el, opt.value);
      return { about: about(el), value: opt.value };
    },
    type: function (target, text, clear) {
      var el = target ? find(target) : document.activeElement;
      if (!el || el === document.body) throw new Error("Nothing has focus to type into: give a target.");
      el.focus();
      if (el.isContentEditable) {
        if (clear) document.execCommand("selectAll", false);
        document.execCommand("insertText", false, text);
      } else if ("value" in el) {
        setValue(el, (clear ? "" : el.value) + text);
      } else throw new Error(about(el) + " doesn't take text.");
      return { about: about(el) };
    },
    clearField: function (target) { var el = find(target); el.focus(); if ("value" in el) setValue(el, ""); return { about: about(el) }; },
    key: function (key) {
      var el = document.activeElement || document.body, code = KEYS[key] || (key.length === 1 ? key.toUpperCase().charCodeAt(0) : 0);
      var o = { key: key === "Space" ? " " : key, code: key.length === 1 ? "Key" + key.toUpperCase() : key, keyCode: code, which: code, bubbles: true, cancelable: true, composed: true };
      var go = el.dispatchEvent(new KeyboardEvent("keydown", o));
      if (go && key === "Enter" && el.form && el.tagName === "INPUT") { if (el.form.requestSubmit) el.form.requestSubmit(); else el.form.submit(); }
      el.dispatchEvent(new KeyboardEvent("keyup", o));
      return { about: about(el) };
    },
    scroll: function (dy, target) {
      if (target) { rect(find(target)); return { y: scrollY }; }
      scrollBy(0, dy); return { y: scrollY, height: document.documentElement.scrollHeight, view: innerHeight };
    },
    logs: function (clear) { var l = logs.slice(); if (clear) logs.length = 0; return l; },
    state: function () { return { url: location.href, title: document.title, ready: document.readyState }; },
  };
  window.__mv = function (fn) {
    try { return JSON.stringify({ ok: api[fn].apply(null, Array.prototype.slice.call(arguments, 1)) }); }
    catch (e) { return JSON.stringify({ error: String(e && e.message || e) }); }
  };
})();
