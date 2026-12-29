// What a Butler did to an agent, in words (bridge/butler_activity.py records it, BotNote draws it).
// Each says only what is known: words that wait are never "sent". Same file in both apps.

export type BotAct = {
  type: "butler_activity"; id: string; action: string; n: number; title: string;
  session?: string | null; project?: string | null;
  /** The brief or message as sent, without what the bridge adds around it. */
  said?: string;
  /** An answered card: each question and what went back. */
  qa?: { q: string; a: string }[];
  after?: number; retry?: boolean; was?: string; by?: string; what?: string; error?: string;
};

export type BotWords = {
  verb: string;
  /** The rest of it: why it waits, what the agent was doing. */
  why: string;
  tone: "start" | "wake" | "say" | "answer" | "wait" | "bad";
  /** What the words are, for the button that opens them. */
  label: "brief" | "message" | "answer";
};

const WAS: Record<string, string> = { done: "It had finished", failed: "It had failed", stopped: "It had stopped" };

export function botWords(e: Pick<BotAct, "action" | "after" | "retry" | "was" | "by" | "what">): BotWords {
  switch (e.action) {
    case "started":
      return { verb: e.retry ? "Started again" : "Started", why: e.after ? `#${e.after} is done` : "New session", tone: "start", label: "brief" };
    case "queued":
      return { verb: "Queued", why: e.after ? `Waits for #${e.after}` : "Waits for a free place", tone: "wait", label: "brief" };
    case "added":
      return { verb: "Added to brief", why: "It hasn't started", tone: "wait", label: "message" };
    case "sent":
      return { verb: "Messaged", why: "While it was working", tone: "say", label: "message" };
    case "resumed":
      return { verb: "Resumed", why: WAS[e.was ?? ""] ?? "Its turn was over", tone: "wake", label: "message" };
    case "held":
      return { verb: "Message queued", why: "Waits for its turn to end", tone: "wait", label: "message" };
    case "delivered":
      return { verb: "Message delivered", why: "As its next turn", tone: "say", label: "message" };
    case "answered":
      return { verb: "Answered", why: e.by === "you" ? "With your answer" : "Its question", tone: "answer", label: "answer" };
    case "reopened":
      return { verb: "Reopened", why: "On the board again, nothing sent", tone: "wake", label: "message" };
    case "unsure":
      return { verb: "May not have arrived", why: "Its machine didn't answer", tone: "bad", label: "message" };
    case "failed":
      return e.what === "start" ? { verb: "Couldn't start", why: "", tone: "bad", label: "brief" }
        : e.what === "reach" ? { verb: "Didn't arrive", why: "Its machine never took it", tone: "bad", label: "message" }
        : { verb: "Not delivered", why: "", tone: "bad", label: "message" };
    default:   // a newer bridge on another machine
      return { verb: "Updated", why: "", tone: "say", label: "message" };
  }
}

/** The one line a shut note shows: the first that says something, or the first answer. */
export function botLine(e: Pick<BotAct, "said" | "qa">): string {
  const text = e.said?.trim() || e.qa?.[0]?.a || "";
  return text.split("\n").find((l) => l.trim())?.trim() ?? "";
}

/** Whether there's more than that line, whatever its width. */
export function botMore(e: Pick<BotAct, "said" | "qa">): boolean {
  return !!e.qa?.length || !!e.said?.trim().includes("\n");
}
