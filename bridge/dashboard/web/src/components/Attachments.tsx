import { Fragment, useState } from "react";
import { api } from "../api";
import { pageable } from "../lib/draftpics";
import { usePic } from "../lib/nav";
import { ImageLightbox, MediaThumb, ZoomButton, isFileUrl } from "./ImageLightbox";

export function Attachments({ items }: { items: string[] }) {
  const [gone, setGone] = useState<Set<string>>(new Set());
  // A just-sent turn carries data: URLs; a rehydrated one carries server paths the
  // dashboard serves back from the upload dir. Those files are cleaned up when the
  // run ends, so an image that 404s collapses into the chip it used to be.
  const srcs = items.map((a) =>
    a.startsWith("data:") || a.startsWith("http") ? a : api.attachmentUrl(a));
  const [zoom, setZoom] = usePic(srcs);
  // Which one, by place: the same picture can be attached twice. Undefined when the URL reopened it.
  const [at, setAt] = useState<number>();
  const pics = srcs.map((src) => (gone.has(src) || isFileUrl(src) ? null : { src }));
  const thumb = (src: string) => (
    <MediaThumb
      src={src}
      alt="attachment"
      onError={() => setGone((g) => new Set(g).add(src))}
      className="h-16 w-16 border border-border object-cover"
    />
  );
  const missing = srcs.filter((s) => gone.has(s)).length;
  return (
    // Yours, so they hang off the right edge under your bubble.
    <div className="flex justify-end">
      {zoom && <ImageLightbox src={zoom} all={pics.flatMap((p) => p ?? [])} at={at} onClose={() => { setZoom(null); setAt(undefined); }} />}
      <div className="flex max-w-[78%] flex-wrap items-center justify-end gap-2">
        {srcs.map((src, i) =>
          gone.has(src) ? null : isFileUrl(src) ? <Fragment key={i}>{thumb(src)}</Fragment> : (
            <ZoomButton key={i} onOpen={() => { setAt(pageable(pics, i)?.at); setZoom(src); }}>{thumb(src)}</ZoomButton>
          ),
        )}
        {missing > 0 && (
          <span className="text-[length:var(--t11)] tracking-[0.5px] text-muted-2">
            📎 {missing} image{missing > 1 ? "s" : ""}
          </span>
        )}
      </div>
    </div>
  );
}
