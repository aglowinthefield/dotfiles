// A run that ends by asking you something (a [[Needs you]] or [[Decision]] pill from the reply
// style) reports pi as blocked instead of done. Terminals that read program status (OSC 7501),
// such as the Herdr app, then list the session as waiting on you rather than idle, count it on
// the blocked badge and play the blocked sound. The next run clears it. Pills in code don't count.
//
// Pi only reports blocked for open dialogs, so the ask is held as an empty, hidden overlay that
// takes no keys: pi reports an overlay's blocked status until it is closed.
//
// What this depends on. If any of these change, asks quietly go back to reading as idle:
// - pi-emphasis (git:github.com/johnlindquist/pi-emphasis in ~/.pi/agent/settings.json). Its
//   reply_style prompt section is what makes the model write the pills. It is added only in the
//   TUI with a theme loaded and PI_EMPHASIS_GUIDANCE unset or not 0. The pill words "Needs you" and
//   "Decision" are copied from its yellow list; if it renames them, update ASK below.
// - Pi's custom-overlay `blocked` option (docs/tui.md, "Custom components"): an overlay reports
//   blocked until done(), also while hidden.
// - A terminal that reads OSC 7501 program status, such as the Herdr app. Pi sends it only after
//   the terminal confirms support.
// Side effect: while an ask is open, `hc send` refuses to type into the session without --force.
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

const ASK = /\[\[(?:Needs you|Decision)\b[^\]]*\]\]/;

/** The first line of a reply that asks you something, as a short message; undefined if none. */
export function askIn(text: string): string | undefined {
  const prose = text.replace(/```[\s\S]*?```/g, "").replace(/`[^`\n]*`/g, "");
  const line = prose.split("\n").find((l) => ASK.test(l));
  if (line === undefined) return undefined;
  const message = line
    .replace(/\[\[[^\]]*\]\]/g, "")
    .replace(/[*_#>]/g, "")
    .replace(/^[\s\-├└│─]+/, "")
    .replace(/\s+/g, " ")
    .trim();
  return message.slice(0, 160) || "Waiting for you";
}

function replyText(messages: any[]): string {
  const reply = [...messages].reverse().find((m) => m?.role === "assistant");
  if (!reply || reply.stopReason === "error" || reply.stopReason === "aborted") return "";
  return (reply.content ?? []).filter((c: any) => c?.type === "text").map((c: any) => c.text).join("\n");
}

export default function (pi: ExtensionAPI) {
  let ask: string | undefined;
  let close: (() => void) | undefined;

  const clear = () => {
    close?.();
    close = undefined;
  };

  const block = (ctx: ExtensionContext, message: string) => {
    clear();
    void ctx.ui.custom<void>(
      (_tui, _theme, _keys, done) => {
        close = () => done();
        return { render: () => [], invalidate() {} };
      },
      {
        overlay: true,
        overlayOptions: { nonCapturing: true },
        onHandle: (handle) => handle.setHidden(true),
        blocked: { kind: "question", message },
      },
    );
  };

  pi.on("session_start", () => {
    ask = undefined;
    clear();
  });

  pi.on("agent_start", () => {
    ask = undefined;
    clear();
  });

  pi.on("agent_end", (event) => {
    ask = askIn(replyText(event.messages));
  });

  pi.on("agent_settled", (event, ctx) => {
    // Subagents and print/RPC runs have no terminal to report to.
    if (ctx.mode !== "tui" || !ctx.hasUI || event.aborted || !ask) return;
    block(ctx, ask);
    ask = undefined;
  });
}
