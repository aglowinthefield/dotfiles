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
// Desk: when exactly one other live session on this machine is named "desk" (the /desk prompt), it
// gets the whole reply as a message that wakes it, and this tab reads done ("Asked at Desk"). With no
// Desk, several, a failed send or no answer in 5 seconds, the tab reads blocked as above. It reads
// working during the send, because pi waits for this handler before it settles. Desk's own asks, a
// subagent's, and those of a tab Desk opened with PI_ASK_HERE=1 (see /desk) always read blocked.
// - Each message wakes Desk for a paid turn, so the system prompt tells a session whose asks go to Desk
//   not to send the same ask first. A session that does it anyway costs a turn but loses nothing:
// - A reply this run already sent to the same Desk word for word isn't sent again. A reworded one is
//   sent with a note, because telling it from a status message by its text alone would lose asks.
// - If Desk closes while it holds an ask, the tab stays done. The next /desk finds the ask: its
//   startup scan lists sessions from the last 3 days whose last message still has a pill, and the
//   entries a send leaves in the session file are not messages. It reads only ~/.pi/agent/sessions,
//   so a --no-session run keeps its own ask. Keep that scan if you change either.
// - The reply on screen keeps its pill (the scan needs it), so a line above the editor says Desk has the
//   question until the next run starts. If you reply in the tab anyway, the reply goes through and the
//   same Desk gets your words, so it can drop the item. That goes through pi-intercom's command line,
//   because the outbox can't send without waking the receiver, and a Desk turn costs money. If it fails,
//   nothing says so: Desk also checks the session file before it asks you. Text that `hc send` types for
//   another session starts with an <hc> tag and isn't passed on.
// - This depends on pi-intercom's outbox and extension registry (README, "Extension outbox"), its
//   `intercom_sent` session entries, and its default `confirmSend` and `inboundTrigger` settings.
//
// Background subagents: while an async pi-subagents run is going and pi itself is idle, pi is
// reported as working ("2 subagents running") instead of done, so the tab doesn't look finished.
// An open ask still wins. When the last run ends with no ask open, pi goes back to done. This
// depends on pi-subagents' `subagent:async-started` / `subagent:async-complete` /
// `subagent:process-terminal` events and on TUI.terminal.setProgramStatus in pi-tui. A run started
// before a reload is not counted.
import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

const STARTED = "subagent:async-started";
const ENDED = ["subagent:async-complete", "subagent:process-terminal"];

const ASK = /\[\[(?:Needs you|Decision)\b[^\]]*\]\]/;

const DESK = "desk";
const DESK_TIMEOUT_MS = 5000;
const DESK_LINE = "Desk has this question. Answer it there.";
const INTERCOM_CLI = join(homedir(), ".pi/agent/npm/node_modules/pi-intercom/cli.mjs");
// `/skill:x` or `/model` (but not a reply that starts with a file path), and text typed by `hc`.
const NOT_A_REPLY = /^\s*(?:\/[^\s/]+(?:\s|$)|<hc[\s>])/;

const ONE_MESSAGE = `If your final reply will ask Tom something with a [[Needs you]] or [[Decision]] pill, don't message the session named Desk about the same news first. When the run ends, that whole reply goes to Desk automatically if exactly one Desk is live here. If it can't be delivered, this tab shows Tom that it is waiting for him. So put everything Desk needs in the reply. Message Desk yourself only when the reply will have no such pill, or when Desk must know something well before the run ends.`;

const plain = (text: string) =>
  text
    .replace(/\[\[[^\]]*\]\]/g, "")
    .replace(/[*_#>]/g, "")
    .replace(/^[\s\-├└│─]+/, "")
    .replace(/\s+/g, " ")
    .trim();

/** The first line of a reply that asks you something, as a short message; undefined if none. */
export function askIn(text: string): string | undefined {
  const prose = text.replace(/```[\s\S]*?```/g, "").replace(/`[^`\n]*`/g, "");
  const line = prose.split("\n").find((l) => ASK.test(l));
  return line === undefined ? undefined : plain(line).slice(0, 160) || "Waiting for you";
}

const isDesk = (name: unknown) => typeof name === "string" && name.trim().toLowerCase() === DESK;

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
  let reply = "";
  let runStart = 0;
  let atDesk: string | undefined; // the id of the Desk that holds this session's ask
  let silent = false;
  let ended = false;
  let waiting: { requestId: string; resolve(sent: boolean): void } | undefined;
  let intercom: { listSessions(): Promise<any[]> } | undefined;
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

  // Whichever of the two extensions loads second completes the registration.
  const register = () =>
    pi.events.emit("intercom:extension-register", {
      namespace: "ask-status",
      ownerEligible: false,
      onEvent() {},
      onReady: (channel: any) => {
        intercom = channel;
      },
    });
  pi.events.on("intercom:extension-registry-ready", register);
  register();

  pi.events.on("intercom:outbox-result", (result: any) => {
    if (!waiting || result?.requestId !== waiting.requestId) return;
    waiting.resolve(result.status === "sent");
  });

  const sender = (ctx: ExtensionContext) =>
    `"${pi.getSessionName() ?? "unnamed"}" (${ctx.sessionManager.getSessionId()})`;

  /** The id of the live Desk, once it has this ask. */
  const tellDesk = async (text: string, ctx: ExtensionContext): Promise<string | undefined> => {
    // By id, because the outbox would also match "desk" against the ids of other sessions.
    const desks = (await intercom!.listSessions()).filter((s) => isDesk(s.name));
    if (desks.length !== 1) return undefined;
    const told = ctx.sessionManager
      .getEntries()
      .filter((e: any) => e.type === "custom" && e.customType === "intercom_sent" && isDesk(e.data?.to))
      .map((e: any) => e.data)
      .filter((d: any) => d.timestamp >= runStart);
    // A Desk that started after that message never saw it.
    const has = (d: any) => d.timestamp >= desks[0].startedAt && d.message?.text?.trim() === text.trim();
    if (!silent && told.some(has)) return desks[0].id;
    const note = told.length ? " It also messaged you during this run: if that was the same ask, keep one item." : "";
    const sent = await new Promise<boolean>((resolve) => {
      waiting = { requestId: randomUUID(), resolve };
      pi.events.emit("intercom:outbox-request", {
        version: 1,
        requestId: waiting.requestId,
        extensionId: "ask-status",
        extensionName: "Ask status",
        to: desks[0].id,
        message: `Ask for Tom from session ${sender(ctx)}, sent automatically when its run ended.${note} Its full reply:\n\n${text}`,
      });
    });
    return sent ? desks[0].id : undefined;
  };

  const asksGoToDesk = (ctx: ExtensionContext) =>
    ctx.mode === "tui" &&
    intercom !== undefined &&
    !isDesk(pi.getSessionName()) &&
    process.env.PI_ASK_HERE !== "1" &&
    // Hidden subagents set the first, visible ones in a Herdr tab the second.
    process.env.PI_SUBAGENT_CHILD !== "1" &&
    process.env.PI_SUBAGENTS_HERDR_BRIDGE !== "1" &&
    // The next Desk couldn't find the ask without a session file.
    Boolean(ctx.sessionManager.getSessionFile());

  // Doesn't look for a live Desk: a prompt that changed as Desk came and went would re-bill the cache.
  pi.on("before_agent_start", (event, ctx) => {
    const sections = (event.systemPromptOptions.sections ??= {});
    if (asksGoToDesk(ctx)) sections.asks_to_desk = ONE_MESSAGE;
    else delete sections.asks_to_desk;
  });

  const handToDesk = async (text: string, ctx: ExtensionContext): Promise<string | undefined> => {
    if (!asksGoToDesk(ctx)) return undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<undefined>((resolve) => {
      timer = setTimeout(() => resolve(undefined), DESK_TIMEOUT_MS);
    });
    try {
      return await Promise.race([tellDesk(text, ctx), timeout]);
    } catch {
      return undefined;
    } finally {
      clearTimeout(timer);
      waiting = undefined;
    }
  };

  const release = (ctx: ExtensionContext) => {
    if (atDesk) ctx.ui.setWidget("ask-at-desk", undefined);
    atDesk = undefined;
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

  pi.on("session_start", (_event, ctx) => {
    reply = "";
    release(ctx);
    clear();
    if (ctx.mode !== "tui" || !ctx.hasUI) return;
    // An empty widget below the editor takes no rows; it is only a way to reach the terminal.
    ctx.ui.setWidget(
      "subagent-status",
      (tui) => {
        terminal = tui.terminal;
        ended = false;
        // Pi repeats its own done message when the run settles and on every rename.
        const write = Object.getPrototypeOf(terminal).setProgramStatus;
        terminal.setProgramStatus = function (status) {
          write.call(this, atDesk && status.state === "done" ? { ...status, message: "Asked at Desk" } : status);
        };
        // Pi disposes widgets when it resets the screen for a /reload or a session switch.
        const dispose = () => {
          ended = true;
          delete (tui.terminal as any).setProgramStatus;
        };
        return { render: () => [], invalidate() {}, dispose };
      },
      { placement: "belowEditor" },
    );
  });

  pi.on("input", (event, ctx) => {
    if (!atDesk || event.source !== "interactive" || NOT_A_REPLY.test(event.text)) return;
    const cut = event.text.length > 2000 ? "\n\n[cut: read the rest in the session's file]" : "";
    const text = `Tom replied in the tab of session ${sender(ctx)}, sent automatically. His words:\n\n${event.text.slice(0, 2000)}${cut}`;
    // Not awaited, so the reply isn't held up.
    void pi
      .exec(process.execPath, [INTERCOM_CLI, "send", "--to", atDesk, "--no-wake", "--text", text], { timeout: 10_000 })
      .catch(() => {});
  });

  pi.on("agent_start", (_event, ctx) => {
    if (!running) {
      runStart = Date.now();
      silent = false;
    }
    reply = "";
    release(ctx);
    clear();
    running = true;
    overridden = false;
  });

  pi.on("tool_call", (event) => {
    if (event.toolName === "intercom" && (event.input as any).noWake) silent = true;
  });

  pi.on("agent_end", (event) => {
    reply = replyText(event.messages);
  });

  pi.on("agent_settled", async (event, ctx) => {
    // Subagents and print/RPC runs have no terminal to report to.
    const ask = event.aborted || ctx.mode !== "tui" || !ctx.hasUI ? undefined : askIn(reply);
    if (ask) {
      const desk = await handToDesk(reply, ctx);
      if (ended) return; // A line or blocked overlay opened now would outlive this extension.
      atDesk = desk;
      if (atDesk) ctx.ui.setWidget("ask-at-desk", [ctx.ui.theme.fg("warning", DESK_LINE)]);
      else block(ctx, ask);
    }
    running = false;
    report();
  });
}
