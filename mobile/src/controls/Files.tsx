/* Files: picking them, the chips of what is staged, and showing one that was sent. */
import { useEffect, useRef, useState } from "react";
import { Image, ScrollView, View } from "react-native";
import { canReadBack, FILE_MAX_BYTES, FILE_MAX_COUNT, type ControlProblem, type SessionControls } from "../../../shared/node/index.ts";
import { Button, Group, Icon, Tap, Txt, useLook } from "../sidebar";
import type { FilePicker, PickedFile, Tray, Trays } from "./tray.ts";
import { Glyph, LinkRow, Note, Sheet, TAP } from "./parts";
import { baseName, plural, sayControl, sizeOf } from "./words.ts";

interface At { trays: Trays; nodeId: string; chatId: string }

/** What is staged, one chip each. A chip's press takes the file away. */
export function StagedFiles({ tray, trays, nodeId, chatId, desktop, draft, card }: At & {
  tray: Tray; desktop: string; draft: string;
  /** The card that waits on screen: its answer can take the files instead of a message. */
  card: { id: string; question: boolean } | null;
}) {
  const { c, theme } = useLook();
  if (!tray.files.length && !tray.note) return null;
  // With the message's own words still in the composer, its note covers them too.
  const doubt = tray.doubt !== null, ask = doubt && (tray.doubt === "" || tray.doubt !== draft.trim());
  const withCard = !!card && tray.answer === card.id;
  return (
    <View testID="staged" style={{ gap: 6, paddingTop: 4 }}>
      {!!tray.note && <Txt size={13} lead={1.35} color={c.warn} accessibilityLiveRegion="polite" style={{ paddingHorizontal: 8 }}>{tray.note}</Txt>}
      {tray.files.length > 0 && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 6, paddingHorizontal: 4 }}>
          {tray.files.map((f) => (
            <Tap key={f.id} label={`Remove ${f.name}, ${sizeOf(f.bytes)}`} disabled={!!tray.busy} onPress={() => trays.remove(nodeId, chatId, f.id)}
              style={{ flexDirection: "row", alignItems: "center", gap: 8, minHeight: TAP, maxWidth: 230, paddingLeft: 8, paddingRight: 10, borderWidth: 1, borderStyle: doubt ? "dashed" : "solid", borderColor: doubt ? c.warn : c.line2, borderRadius: theme.radius.m, backgroundColor: c.panel2 }}>
              {f.thumb ? <Image source={{ uri: f.thumb }} accessible={false} style={{ width: 32, height: 32, borderRadius: Math.min(6, theme.radius.s) }} /> : <Glyph name={f.mime.startsWith("image/") ? "image" : "file"} size={18} color={c.txm} />}
              <View style={{ flexShrink: 1 }}>
                <Txt size={13.5} color={c.txh} lines={1} ellipsizeMode="middle">{f.name}</Txt>
                <Txt size={12} color={c.txd}>{sizeOf(f.bytes)}</Txt>
              </View>
              {!tray.busy && <Icon name="x" size={16} color={c.txd} />}
            </Tap>
          ))}
        </ScrollView>
      )}
      {!!card && !doubt && !tray.busy && tray.files.length > 0 && (
        <View style={{ gap: 6, paddingHorizontal: 8 }}>
          <Txt size={13} lead={1.4} color={c.txm} accessibilityLiveRegion="polite">{!withCard ? "With your next message." : card.question ? "With your answer to the question above." : "Only if you deny what is asked above. With an allow they stay here."}</Txt>
          <View style={{ flexDirection: "row" }}>
            <Button label={withCard ? "Send with a message instead" : card.question ? "Send with my answer" : "Send if I deny"} onPress={() => trays.answerWith(nodeId, chatId, withCard ? null : card.id)} />
          </View>
        </View>
      )}
      {ask && (
        <View style={{ gap: 6, paddingHorizontal: 8 }}>
          <Txt size={13} lead={1.4} color={c.warn} accessibilityLiveRegion="polite">{`${tray.files.length === 1 ? "This file" : "These files"} may have reached ${desktop} with your last ${tray.doubt === "" ? "answer" : "message"}. Look in the chat first.`}</Txt>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            <Button label="Remove" onPress={() => trays.clear(nodeId, chatId)} />
            <Button label="Attach to the next message" onPress={() => trays.keep(nodeId, chatId)} />
          </View>
        </View>
      )}
    </View>
  );
}

/** Where to take a file from. What the app has no picker for isn't offered. */
export function AttachSheet({ picker, tray, trays, nodeId, chatId, desktop, open, onClose }: At & { picker: FilePicker; tray: Tray; desktop: string; open: boolean; onClose: () => void }) {
  const { c } = useLook();
  const [busy, setBusy] = useState(false);
  const most = FILE_MAX_COUNT - tray.files.length, full = most <= 0;
  const take = async (pick: (o: { most: number }) => Promise<PickedFile[] | null>) => {
    setBusy(true);
    try {
      const got = await pick({ most });
      onClose();
      if (got?.length) await trays.add(nodeId, chatId, got);
    } catch { // the system's own words can hold a path
      trays.say(nodeId, chatId, "This phone couldn't open its picker. Check the app's permissions.");
      onClose();
    } finally {
      setBusy(false);
    }
  };
  const { photos, files } = picker;
  return (
    <Sheet open={open} title="Attach" onClose={onClose}>
      <Group>
        {photos && <LinkRow first lead={<Glyph name="image" color={c.txm} />} value="A photo from this phone" disabled={busy || full} onPress={() => void take(photos)} />}
        {files && <LinkRow first={!photos} lead={<Glyph name="file" color={c.txm} />} value="A file from this phone" disabled={busy || full} onPress={() => void take(files)} />}
      </Group>
      <Txt size={13} lead={1.45} color={c.txd} style={{ paddingTop: 10, paddingHorizontal: 2 }}>
        {full ? `At most ${FILE_MAX_COUNT} files go with one message.` : `They go to ${desktop} with your next message, up to ${FILE_MAX_COUNT} files of ${FILE_MAX_BYTES / 1024 / 1024} MB. Until then they are only on this phone, and closing the app drops them.`}
      </Txt>
    </Sheet>
  );
}

const VIDEO = /\.(webm|mp4|mov)$/i;
function sayFile(p: ControlProblem, desktop: string): string {
  if (p.kind === "unavailable" && p.why === "app") return "This version of the app can't fetch pictures yet.";
  if (p.kind === "not_found") return `${desktop} no longer gives this file, or this phone may not see it. Sent files are kept about a week.`;
  // 413, and what native stopped reading.
  if (p.kind === "invalid") return "This picture is too large to show on the phone.";
  if (p.kind === "desktop") return `${desktop} sent something this app can't show.`;
  return sayControl(p, desktop);
}

/** Files that went with a message: `Turn.attachments`, or an event's `images`. A path is only
 *  ever handed back to the desktop it came from; the screen shows the name at its end. */
export function SentFiles({ paths, controls, desktop }: { paths: readonly string[]; controls: Pick<SessionControls, "file">; desktop: string }) {
  const { c, theme, height } = useLook();
  const [open, setOpen] = useState<string | null>(null), [got, setGot] = useState<{ uri: string } | { why: string } | null>(null);
  const turn = useRef(0);
  useEffect(() => () => { turn.current++; }, []);
  if (!paths.length) return null;
  const show = async (path: string) => {
    const mine = ++turn.current;
    setOpen(path);
    setGot(null);
    const file = await controls.file(path);
    if (mine !== turn.current) return; // closed, or another one asked for
    setGot(!file.ok ? { why: sayFile(file.problem, desktop) } : file.value.mime.startsWith("image/") ? { uri: `data:${file.value.mime};base64,${file.value.base64}` } : { why: `${desktop} sent something this app can't show.` });
  };
  const close = () => { turn.current++; setOpen(null); };
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
      {paths.map((path, i) => {
        const name = baseName(path), can = canReadBack(path) && !VIDEO.test(path);
        const box = { flexDirection: "row", alignItems: "center", gap: 8, minHeight: can ? TAP : 34, maxWidth: "100%", paddingHorizontal: 10, borderWidth: 1, borderColor: c.line2, borderRadius: theme.radius.m, backgroundColor: c.panel2 } as const;
        const inner = <><Glyph name={can ? "image" : "file"} size={17} color={c.txm} /><Txt size={13.5} color={can ? c.txh : c.txm} lines={1} ellipsizeMode="middle" style={{ flexShrink: 1 }}>{name}</Txt></>;
        return can ? <Tap key={`${i}${path}`} label={`Show ${name}`} onPress={() => void show(path)} style={box}>{inner}</Tap>
          : <View key={`${i}${path}`} accessible accessibilityLabel={`${name}. This phone can't show it; it is on ${desktop}`} style={box}>{inner}</View>;
      })}
      <Sheet open={open !== null} title={open ? baseName(open) : "Picture"} tall onClose={close}>
        {!got ? <Txt color={c.txd} accessibilityLiveRegion="polite" style={{ paddingVertical: 16 }}>{`Fetching it from ${desktop}. A large picture can take a while.`}</Txt>
          : "why" in got ? <Note tone="warn">{got.why}</Note>
            : <Image source={{ uri: got.uri }} accessibilityLabel={open ? baseName(open) : "Picture"} resizeMode="contain" onError={() => setGot({ why: "This picture is damaged, or of a kind this phone can't show." })} style={{ width: "100%", height: height * 0.6 }} />}
      </Sheet>
    </View>
  );
}

export const filesLabel = (n: number): string => (n ? `Attach, ${plural(n, "file")} attached` : "Attach");
