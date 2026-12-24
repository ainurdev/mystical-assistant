import { useState } from "react";
import "./pairdevice.css";

/** A device's Cloudflare address, which the bridge says once and then keeps only a hash of:
 *  all of it on screen, selectable, with its own copy button. */
export function CopyOnce({ text, label }: { text: string; label: string }) {
  const [said, setSaid] = useState("");
  async function copy() {
    try { await navigator.clipboard.writeText(text); setSaid("Copied."); } catch { setSaid("Couldn't copy: select it and copy it by hand."); }
  }
  return (
    <div className="copyonce">
      <code>{text}</code>
      <div>
        <button type="button" className="act-alt neutral caps" onClick={() => void copy()}>{label}</button>
        <span role="status">{said || "Shown this once. It is for that device only."}</span>
      </div>
    </div>
  );
}
