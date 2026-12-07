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
//
// Background subagents: while an async pi-subagents run is going and pi itself is idle, pi is
// reported as working ("2 subagents running") instead of done, so the tab doesn't look finished.
// An open ask still wins. When the last run ends with no ask open, pi goes back to done. This
// depends on pi-subagents' `subagent:async-started` / `subagent:async-complete` /
// `subagent:process-terminal` events and on TUI.terminal.setProgramStatus in pi-tui. A run started
// before a reload is not counted.
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

const STARTED = "subagent:async-started";
const ENDED = ["subagent:async-complete", "subagent:process-terminal"];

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

function runId(data: any): string | undefined {
  const id = data?.runId ?? data?.id;
  return typeof id === "string" && id ? id : undefined;
}

export default function (pi: ExtensionAPI) {
  let ask: string | undefined;
  let close: (() => void) | undefined;
  let terminal: { setProgramStatus(status: any): void } | undefined;
  let running = false;
  let overridden = false;
  const runs = new Set<string>();

  const clear = () => {
    close?.();
    close = undefined;
  };

  // Pi reports its own state while it runs or an ask is open; only an idle, ask-free pi is ours.
  const report = () => {
    if (!terminal || running || close) return;
    if (runs.size) {
      overridden = true;
      const message = `${runs.size} subagent${runs.size === 1 ? "" : "s"} running`;
      terminal.setProgramStatus({ state: "working", app: "pi", message });
    } else if (overridden) {
      overridden = false;
      terminal.setProgramStatus({ state: "done", app: "pi", message: pi.getSessionName() });
    }
  };

  pi.events.on(STARTED, (data) => {
    const id = runId(data);
    if (!id) return;
    runs.add(id);
    report();
  });
  for (const event of ENDED) {
    pi.events.on(event, (data) => {
      const id = runId(data);
      if (id && runs.delete(id)) report();
    });
  }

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

  pi.on("session_start", (_event, ctx) => {
    ask = undefined;
    clear();
    if (ctx.mode !== "tui" || !ctx.hasUI) return;
    // An empty widget below the editor takes no rows; it is only a way to reach the terminal.
    ctx.ui.setWidget(
      "subagent-status",
      (tui) => {
        terminal = tui.terminal;
        return { render: () => [], invalidate() {} };
      },
      { placement: "belowEditor" },
    );
  });

  pi.on("agent_start", () => {
    ask = undefined;
    clear();
    running = true;
    overridden = false;
  });

  pi.on("agent_end", (event) => {
    ask = askIn(replyText(event.messages));
  });

  pi.on("agent_settled", (event, ctx) => {
    running = false;
    // Subagents and print/RPC runs have no terminal to report to.
    if (ctx.mode !== "tui" || !ctx.hasUI) return;
    if (!event.aborted && ask) block(ctx, ask);
    ask = undefined;
    report();
  });
}
