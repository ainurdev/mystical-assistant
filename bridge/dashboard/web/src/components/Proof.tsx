import { useState } from "react";
import { api } from "../api";
import { ImageLightbox, MediaThumb, ZoomButton, type Shown } from "./ImageLightbox";
import type { ProofItem } from "../lib/pictures";
import { useChatImages } from "../lib/chatimages";
import { usePic } from "../lib/nav";
import { knownImage } from "../lib/imageprobe";
import { fitBox } from "../lib/embeds";

/** .ma-proof-img's max-height (multi.css). */
const CAP = 440;

/** The box a picture takes before it has loaded, or null when nothing knows its size. */
function sized(src: string, dims?: [number, number] | null) {
  const k = knownImage(src);
  const [w, h] = dims ?? (k?.state === "ok" ? [k.width, k.height] : [0, 0]);
  return fitBox(w, h, CAP);
}

/* What the agent is showing you (lib/pictures): drawn large with the answer, outside
   the WORK zone, each with its caption. A running turn draws one in place as it lands;
   a finished turn draws them above its answer, or where the answer names them
   ([[view:v1]], components/DataView AnswerParts). With SYSTEM ▸ Pictures it shows you:
   Gallery only, the pictures sit in the WORK zone's strip (RunStream) and this is one
   line that opens them. */

/** One picture, or the quiet note a pruned upload leaves. */
function Picture({ path, alt, onOpen, onGone, gone, dims, side }: {
  path: string; alt: string; onOpen: (src: string) => void; onGone: (p: string) => void; gone: boolean;
  dims?: [number, number] | null;
  /** One side of a compare, which fills its column (multi.css): only the shape is held. */
  side?: boolean;
}) {
  if (gone) return <div className="ma-gone">picture gone</div>;
  const src = api.attachmentUrl(path);
  // Its box before it loads: the size the server read off the file (events carry it as
  // `sizes`), else one this window already saw. Without one a picture is 0px tall until
  // it decodes, then hundreds, which shoved the chat by that much as you scrolled onto it.
  const size = sized(src, dims);
  return (
    <ZoomButton onOpen={() => onOpen(src)}>
      <MediaThumb src={src} alt={alt} className="ma-proof-img" onError={() => onGone(path)} eager
        style={size ? { aspectRatio: `${size.width} / ${size.height}`, width: side ? undefined : size.width } : undefined} />
    </ZoomButton>
  );
}

/** `turn` is said in the lightbox, with the caption and the tool it came from. */
export function ProofBlock({ items, all, turn }: {
  /** Drawn here. */
  items: ProofItem[];
  /** What the lightbox pages through: the turn's. Defaults to `items`. */
  all?: ProofItem[];
  turn?: string;
}) {
  const [gone, setGone] = useState<Set<string>>(new Set());
  const galleryOnly = useChatImages().shown === "gallery";
  const markGone = (p: string) => setGone((g) => new Set(g).add(p));
  const gallery: Shown[] = (all ?? items).flatMap((it) => it.images.filter((p) => !gone.has(p)).map((p, k) => ({
    src: api.attachmentUrl(p),
    name: it.kind === "compare" ? (k === 0 ? "Before" : "After") : undefined,
    clip: it.clip,
    caption: it.caption,
    tool: it.tool,
    turn,
  })));
  const [zoom, setZoom] = usePic(gallery.map((s) => s.src));
  if (!items.length) return null;
  if (galleryOnly) {
    const first = items.flatMap((it) => it.images).find((p) => !gone.has(p));
    if (!first) return null;
    const n = items.reduce((t, it) => t + it.images.length, 0);
    const caption = items.map((it) => it.caption).find(Boolean);
    const src = api.attachmentUrl(first);
    return (
      <>
        {zoom && <ImageLightbox src={zoom} all={gallery} onClose={() => setZoom(null)} />}
        <button type="button" className="ma-proof-line" onClick={() => setZoom(src)}
          aria-label={`Open ${n} picture${n === 1 ? "" : "s"} shown${caption ? `: ${caption}` : ""}`}>
          <MediaThumb src={src} alt="" className="ma-proof-mini" onError={() => markGone(first)} />
          <span className="ma-proof-says">{n} picture{n === 1 ? "" : "s"} shown{caption ? ` · ${caption}` : ""}</span>
          <span className="ma-proof-go">open ›</span>
        </button>
      </>
    );
  }
  return (
    <section className="ma-proof" aria-label="Proof">
      <div className="ma-proof-lab">PROOF</div>
      {zoom && <ImageLightbox src={zoom} all={gallery} onClose={() => setZoom(null)} />}
      {items.map((it) => (
        <figure key={it.key} className="ma-fig" data-kind={it.kind}>
          {it.kind === "compare" ? (
            <div className="ma-compare">
              {it.images.map((p, k) => (
                <div key={p} className="ma-compare-side">
                  <div className="ma-compare-lab">{k === 0 ? "BEFORE" : "AFTER"}</div>
                  <Picture path={p} alt={`${k === 0 ? "Before" : "After"}: ${it.caption}`} onOpen={setZoom} onGone={markGone} gone={gone.has(p)} dims={it.sizes?.[k]} side />
                </div>
              ))}
            </div>
          ) : (
            <div className="ma-fig-set">
              {it.images.map((p, k) => <Picture key={p} path={p} alt={it.caption || it.tool} onOpen={setZoom} onGone={markGone} gone={gone.has(p)} dims={it.sizes?.[k]} />)}
            </div>
          )}
          {it.caption && <figcaption>{it.caption}</figcaption>}
        </figure>
      ))}
    </section>
  );
}
