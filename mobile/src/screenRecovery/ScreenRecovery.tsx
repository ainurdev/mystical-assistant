/* The boundary round one screen. When drawing it fails, that screen alone is replaced by a way on,
   and everything beside it stays as it is.

   It draws and undraws, no more. Drafts, picked files, sends in doubt, cards and what is stored
   live outside React (shared/sessions, controls/tray, controls/phone) and it can't reach them, so
   a retry can't send, answer or erase. Nor does it retry by itself: see shared/screenRecovery/fault.

   It sees what React sees: a render, an effect, a ref. Not a press, a promise or native code. */
import { Component, type ReactNode } from "react";
import { again, follow, fresh, placeKey, say, ScreenFault, type Fault, type Kind, type Place } from "../../../shared/screenRecovery/index.ts";
import { Fallback, type Shape, type Way } from "./Fallback";
import { PLAIN, type RecoveryLook } from "./look";

export interface ScreenRecoveryProps {
  kind: Kind;
  /** Which screen this is, desktop first. Another place draws anew; the same one, also in a new array, never does. */
  at: Place;
  /** Draws it. A function, so what goes wrong in making the element is caught here too. */
  draw: () => ReactNode;
  /** `lookOf(useLook())` where the theme is at hand. */
  look?: RecoveryLook;
  shape?: Shape;
  /** Its desktop's name, for the words. */
  desktop?: string;
  /** The way out, which leaves the failed screen: Back, Close. */
  back?: Way;
  /** More ways on that don't need this screen. */
  ways?: Way[];
  /** False once it is closed: a failed one then shows nothing, and is drawn anew when it opens. */
  open?: boolean;
  /** Something covers it. */
  hidden?: boolean;
  /** Failed, or no longer. For what may only stand beside a screen that is there, such as a Start button. */
  onDown?: (down: boolean) => void;
}

/** Meets what was thrown and throws a clean one in its place: see shared/screenRecovery/hush. */
class Sieve extends Component<{ children: ReactNode }, object> {
  override state = {};
  static getDerivedStateFromError(): never { throw new ScreenFault(); }
  override render(): ReactNode { return this.props.children; }
}
/** Takes the failed screen away and tells. A cleanup that fails in turn comes here past the sieve,
 *  which is gone by then, so it is handed on clean as well. */
class Catch extends Component<{ at: string; onFault: () => void; children: ReactNode }, { at: string; down: boolean }> {
  override state = { at: this.props.at, down: false };
  /** Another place may come in the same go as the fault: that one is drawn. */
  static getDerivedStateFromProps(p: { at: string }, s: { at: string }): { at: string; down: boolean } | null { return p.at === s.at ? null : { at: p.at, down: false }; }
  static getDerivedStateFromError(thrown: unknown): { down: boolean } { if (thrown instanceof ScreenFault) return { down: true }; throw new ScreenFault(); }
  override componentDidMount(): void { if (this.state.down) this.props.onFault(); }
  override componentDidUpdate(): void { if (this.state.down) this.props.onFault(); }
  override render(): ReactNode { return this.state.down ? null : <Sieve>{this.props.children}</Sieve>; }
}
function Drawn({ by }: { by: () => ReactNode }) { return by(); }

export class ScreenRecovery extends Component<ScreenRecoveryProps, Fault> {
  override state = fresh(placeKey(this.props.at), this.props.open);
  private told = false;

  static getDerivedStateFromProps(p: ScreenRecoveryProps, s: Fault): Fault { return follow(s, placeKey(p.at), p.open); }
  /** Only what Catch hands on: by then the screen is gone, and nothing is left under it to fail. */
  static getDerivedStateFromError(): Partial<Fault> { return { down: true }; }
  /** Told by Catch, before this has drawn its fallback: until then it isn't fine again. */
  private failing: string | null = null;
  private readonly fail = (): void => { this.failing = this.state.key; this.setState((s) => (s.down ? null : { down: true })); };

  override componentDidMount(): void { this.drawn(); }
  override componentDidUpdate(): void { this.drawn(); }
  override componentWillUnmount(): void { this.tell(false); }
  private drawn(): void {
    const { down, key } = this.state;
    if (down || this.failing !== key) this.failing = null;
    this.tell(down || this.failing !== null);
  }
  private tell(down: boolean): void { if (down !== this.told) { this.told = down; this.props.onDown?.(down); } }

  private readonly retry = (): void => { this.setState(again); };
  private way(w: Way): Way { return w.retry ? { ...w, onPress: () => { w.onPress(); this.retry(); } } : w; }

  override render(): ReactNode {
    const { kind, draw, look = PLAIN, desktop, back, ways = [], open = true, hidden, shape } = this.props, { key, down, tries } = this.state;
    if (!down) return <Catch at={key} onFault={this.fail}><Drawn by={draw} /></Catch>;
    if (!open) return null;
    const first: Way = { label: "Try again", onPress: this.retry }, out = back && this.way(back), rest = ways.map((w) => this.way(w));
    const small = kind === "row" || kind === "card" || kind === "start";
    // Once a retry has failed too, the way out comes first.
    return <Fallback said={say(kind, tries, desktop)} ways={out ? (tries ? [out, first, ...rest] : [first, out, ...rest]) : [first, ...rest]}
      look={look} shape={shape ?? (small ? "inline" : "fill")} hidden={hidden} onBack={out?.onPress} />;
  }
}
