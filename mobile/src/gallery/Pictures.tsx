/* The small pictures in a chat. A press opens the gallery at that one. */
import { useState } from "react";
import { Image, View } from "react-native";
import { labelOf, titleOf, type Picture, type Why } from "../../../shared/gallery/index.ts";
import { Tap, Txt, useLook } from "../sidebar";
import { useNew, usePicture, useRoom } from "./ChatGallery";
import { Glyph } from "./glyph";

/** More than this would fetch a contact sheet nobody asked for. The rest is a press away. */
const MOST = 6;
/** In a few words, on the tile itself; the gallery says the whole of it. */
const SHORT: Partial<Record<Why, string>> = { tap: "Open", ask: "Not fetched", clip: "Recording", offline: "Offline", gone: "Not kept", too_big: "Too large" };

export interface PictureButtonProps {
  /** What the gallery pages through. */
  all: readonly Picture[];
  picture: Picture;
  size?: number;
  /** A small copy on this phone (file:, content:, ph:, data:), for one that waits to be sent. Drawn only once the picture itself was found to be of a size this phone can unpack. */
  thumb?: string | null;
}

export function PictureButton({ all, picture: p, size = 88, thumb }: PictureButtonProps) {
  const { c, theme } = useLook(), { open } = useRoom();
  const i = Math.max(0, all.findIndex((x) => x.key === p.key)), { isNew } = useNew(all, i);
  const { got } = usePicture(p, "thumb");
  const [broken, setBroken] = useState<string | null>(null);
  const fits = got?.ok || (got && got.why === "tap");
  const own = fits && p.source.from === "phone" && thumb && /^(file|content|ph|data|blob):/i.test(thumb) ? thumb : null;
  const uri = own ?? (got?.ok ? got.uri : null), drawn = uri && uri !== broken ? uri : null;
  const why = drawn || !got ? null : got.ok ? "damaged" : got.why, small = size < 64;
  return (
    <Tap label={labelOf(p, { i, n: all.length, isNew })} hint="Opens it full screen" onPress={() => open(all, p.key)} down={{ opacity: 0.75 }}
      style={{ width: size, height: size, overflow: "hidden", alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: isNew ? c.acc : c.line2, borderRadius: small ? theme.radius.s : theme.radius.m, backgroundColor: c.panel3 }}>
      {drawn ? <Image source={{ uri: drawn }} accessible={false} resizeMode="cover" resizeMethod="resize" fadeDuration={0} onError={() => setBroken(drawn)} style={{ width: "100%", height: "100%" }} />
        : (
          <>
            <Glyph name={why === "clip" ? "play" : !why || why === "tap" || why === "ask" ? "image" : "image-off"} size={small ? 20 : 24} color={why === "tap" ? c.txm : c.txd} />
            {!small && !!why && <Txt size={12} color={c.txm} lines={2} style={{ paddingHorizontal: 4, paddingTop: 4, textAlign: "center" }}>{SHORT[why] ?? "Not shown"}</Txt>}
          </>
        )}
      {isNew && <View style={{ position: "absolute", top: 5, right: 5, width: 12, height: 12, borderRadius: 6, borderWidth: 2, borderColor: c.canvas, backgroundColor: c.acc }} />}
    </Tap>
  );
}

/** The pictures of one row or step. What the agent chose to show is larger, with its caption. */
export function PictureStrip({ pictures: here, all = here }: { pictures: readonly Picture[]; all?: readonly Picture[] }) {
  const { c, theme, scale, width } = useLook(), { open } = useRoom();
  if (!here.length) return null;
  const shown = here[0]!.kind === "shown", some = here.slice(0, here.length > MOST ? MOST - 1 : MOST), rest = here[some.length];
  // Two side by side where two were put side by side.
  const size = Math.round(shown ? Math.min(210, (width - 64) / 2) : Math.min(120, 88 * Math.max(1, scale)));
  const caption = shown ? here.find((p) => p.caption)?.caption : undefined, compare = shown && here.length === 2 && here[0]!.name === "Before";
  return (
    <View testID="pictures" style={{ gap: 7, marginTop: 10 }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        {some.map((p) => (
          <View key={p.key} style={{ gap: 4 }}>
            <PictureButton all={all} picture={p} size={size} />
            {compare && <Txt size={13} color={c.txd} accessible={false} importantForAccessibility="no">{titleOf(p)}</Txt>}
          </View>
        ))}
        {rest && (
          <Tap label={`${here.length - some.length} more pictures`} hint="Opens them full screen" onPress={() => open(all, rest.key)}
            style={{ width: size, height: size, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: c.line2, borderRadius: theme.radius.m, backgroundColor: c.panel2 }}>
            <Txt size={16} w="600" color={c.txh}>{`+${here.length - some.length}`}</Txt>
          </Tap>
        )}
      </View>
      {!!caption && <Txt size={13.5} lead={1.4} color={c.txm}>{caption}</Txt>}
    </View>
  );
}

/** What one row or step has, out of the chat's. Null when it has none. */
export function PicturesAt({ at, all }: { at: string; all: readonly Picture[] }) {
  const here = all.filter((p) => p.at === at);
  return here.length ? <PictureStrip pictures={here} all={all} /> : null;
}
