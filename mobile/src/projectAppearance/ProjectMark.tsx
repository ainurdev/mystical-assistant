/* A project's tile as its desktop shows it: a logo, an icon, or its letters, in its own colour.

   Drop-in for the sidebar's ProjectTile, which is what stands here without a book. The tile never
   says what it is to a screen reader: the name is always beside it. Letters stand in whenever a
   picture can't be shown, so a tile is never empty and never moves its row. */
import { createContext, useContext, useEffect, useState, useSyncExternalStore } from "react";
import { Image, View } from "react-native";
import Svg, { Circle, Ellipse, Line, Path, Polygon, Polyline, Rect } from "react-native-svg";
import { letters, type AppearanceBook, type Mark, type Picture } from "../../../shared/projectAppearance/index.ts";
import { mix, type Paint } from "../../../shared/themes";
import { Txt, useLook, type Project } from "../sidebar";
import { tintOf } from "../sidebar/parts";
import { PROJECT_ICONS } from "./icons";

const Book = createContext<AppearanceBook | null>(null);
/** Round the whole app, with the one book. */
export const AppearanceProvider = Book.Provider;
export const useBook = (): AppearanceBook | null => useContext(Book);

const never = () => () => {};
/** `read`'s answer has to be the same object until something changed. */
export function useOf<T>(book: AppearanceBook | null, read: (b: AppearanceBook) => T): T | null {
  return useSyncExternalStore(book?.subscribe ?? never, () => (book ? read(book) : null));
}

/** Asks for the picture while something shows it. */
export function usePicture(book: AppearanceBook | null, machine: string, logo: string | undefined): Picture | null {
  const pic = useOf(book, (b) => (logo ? b.picture(machine, logo) : null)), level = useOf(book, (b) => b.level(machine)), state = pic?.state;
  useEffect(() => (book && logo && state === "waiting" ? book.want(machine, logo) : undefined), [book, machine, logo, state, level]);
  return pic;
}

/** The desktop stores a hex, or the name of one of the theme's inks. Null: neither, so the project's usual one. */
export function inkOf(color: string | undefined, c: Paint): string | null {
  if (!color) return null;
  if (/^#[0-9a-f]{6}$/i.test(color)) return color;
  const ink = /^var\(--([a-z0-9-]+)\)$/.exec(color)?.[1];
  const v = ink && Object.hasOwn(c, ink) ? c[ink as keyof Paint] : undefined;
  return v && /^#[0-9a-f]{6}$/i.test(v) ? v : null;
}

const TAGS = { path: Path, rect: Rect, circle: Circle, line: Line, ellipse: Ellipse, polyline: Polyline, polygon: Polygon };
export function Glyph({ name, size, color }: { name: string; size: number; color: string }) {
  const shapes = Object.hasOwn(PROJECT_ICONS, name) ? PROJECT_ICONS[name]! : [];
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round"
      accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {shapes.map(([tag, at], i) => { const Tag = TAGS[tag]; return <Tag key={i} {...(at as object)} />; })}
    </Svg>
  );
}

/** Any mark of a project, also one that is only being tried on. */
export function MarkTile({ machine, project, mark, size = 18 }: { machine: string; project: Pick<Project, "id" | "name" | "color">; mark: Mark | null; size?: number }) {
  const { c, theme } = useLook(), book = useBook(), [broken, setBroken] = useState("");
  const pic = usePicture(book, machine, mark?.kind === "logo" ? mark.logo : undefined);
  const tint = inkOf(mark?.color, c) ?? tintOf({ ...project, color: mark ? undefined : project.color, machine, workspace: "" }, c);
  const corner = theme.radius.m ? Math.round(size * 0.25) : 0;
  if (pic?.state === "ready" && pic.uri !== broken) {
    const plate = mark?.plate === "light" ? "#ffffff" : mark?.plate === "dark" ? "#101418" : undefined, pad = plate ? Math.round(size * 0.1) : 0;
    return (
      <View style={{ width: size, height: size, borderRadius: corner, overflow: "hidden", padding: pad, backgroundColor: plate }}>
        <Image source={{ uri: pic.uri }} onError={() => setBroken(pic.uri)} accessible={false} resizeMode="contain" style={{ width: size - pad * 2, height: size - pad * 2 }} />
      </View>
    );
  }
  const ink = mix(tint, 0.55, c.txb), icon = mark?.kind === "icon" && mark.icon && Object.hasOwn(PROJECT_ICONS, mark.icon) ? mark.icon : null;
  return (
    <View style={{ width: size, height: size, borderRadius: corner, overflow: "hidden", alignItems: "center", justifyContent: "center", backgroundColor: mix(tint, 0.26, c.canvas), borderWidth: 1, borderColor: mix(tint, 0.4, c.canvas) }}>
      {icon ? <Glyph name={icon} size={Math.round(size * 0.62)} color={ink} />
        : <Txt size={Math.round(size * (size > 28 ? 0.36 : 0.46))} w="700" lead={1.15} color={ink} lines={1} allowFontScaling={false}>{letters(project.name)}</Txt>}
    </View>
  );
}

/** A project in a list. What it looks like comes from its own desktop and its own key, whatever it is called. */
export function ProjectMark({ project, size }: { project: Project; size?: number }) {
  const mark = useOf(useBook(), (b) => b.mark(project.machine, project.id));
  return <MarkTile machine={project.machine} project={project} mark={mark} size={size} />;
}
