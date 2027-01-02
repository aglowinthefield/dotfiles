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
// Desk: every tab adds its asks, and whatever you type in it, to one table in ~/.local/state/desk/desk.db
// (Node's own SQLite, readable only by you). Before each run of the session named "desk" (the /desk
// prompt), and after each of its turns, it is given the rows it hasn't had, so it knows what is asked and
// what you answered even if a message to it was lost or it started later.
// - Rows are only ever added: `ask` when a run ends with one, `typed` for your words, `resumed` when a
//   session with an open ask runs again. An ask is open while no later `ask` or `resumed` row follows it.
//   A new Desk gets the open asks of the last 3 days. Desk decides which question your words settle.
// - A row is never an approval. Deploys and spending are checked against the session files.
// - Not recorded: slash commands, text `hc send` types (it starts with an <hc> tag), subagents, Desk
//   itself, and the prompt pi was started with. Pi reports that prompt as typed, but in a tab Desk opened
//   it is Desk's brief, not your words.
// - If a row can't be written, the tab says so, and an ask stays in the tab.
// - An ask also wakes Desk with a short message when exactly one is live on this machine, and the tab
//   reads done ("Asked at Desk"). With no Desk, several, a failed send or no answer in 5 seconds, the tab
//   reads blocked as above. It reads working during the send, because pi waits for this handler before it
//   settles. A tab Desk opened with PI_ASK_HERE=1 (see /desk) wakes Desk too but always reads blocked,
//   because its question stays there.
// - Each message wakes Desk for a paid turn, so the system prompt tells a session whose asks go to Desk
//   not to send the same ask first.
// - The /desk startup scan still finds asks from tabs that run older code and from other machines. It
//   looks for a pill in a session's last message, so the reply on screen keeps its pill, and a line above
//   the editor says Desk has the question until the next run starts.
// - This depends on pi-intercom's outbox and extension registry (README, "Extension outbox"), its
//   default `confirmSend` and `inboundTrigger` settings.
//
// /newdesk starts a fresh Desk in this tab: /new, the name Desk and the /desk prompt in one command.
//
// Background subagents: while an async pi-subagents run is going and pi itself is idle, pi is
// reported as working ("2 subagents running") instead of done, so the tab doesn't look finished.
// An open ask still wins. When the last run ends with no ask open, pi goes back to done. This
// depends on pi-subagents' `subagent:async-started` / `subagent:async-complete` /
// `subagent:process-terminal` events and on TUI.terminal.setProgramStatus in pi-tui. A run started
// before a reload is not counted.
import { randomUUID } from "node:crypto";
import { closeSync, mkdirSync, openSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

const STARTED = "subagent:async-started";
const ENDED = ["subagent:async-complete", "subagent:process-terminal"];

const ASK = /\[\[(?:Needs you|Decision)\b[^\]]*\]\]/;

const DESK = "desk";
const DESK_TIMEOUT_MS = 5000;
const DESK_LINE = "Desk has this question. Answer it there.";
const DESK_ROWS = "desk-rows";
const MAX_TYPED = 2000;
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

type Row = { id: number; at: string; session: string; name: string; kind: "ask" | "typed" | "resumed"; text: string };

/** Runs one statement on Desk's table and returns its rows. */
function deskTable(sql: string, ...values: (string | number)[]): Row[] {
  const file = join(homedir(), ".local/state/desk/desk.db");
  mkdirSync(dirname(file), { recursive: true });
  closeSync(openSync(file, "a", 0o600)); // SQLite would create it readable by everyone.
  // Not imported: on a Node without it, asks must still read as blocked.
  const { DatabaseSync } = process.getBuiltinModule("node:sqlite");
  const db = new DatabaseSync(file, { timeout: 1000 });
  try {
    db.exec(`CREATE TABLE IF NOT EXISTS rows (id INTEGER PRIMARY KEY, at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ')),
      session TEXT NOT NULL, name TEXT NOT NULL, kind TEXT NOT NULL, text TEXT NOT NULL) STRICT`);
    return db.prepare(sql).all(...values) as Row[];
  } finally {
    db.close();
  }
}

const OPEN = `kind = 'ask' AND NOT EXISTS (SELECT 1 FROM rows later
  WHERE later.session = rows.session AND later.id > rows.id AND later.kind <> 'typed')`;

const forDesk = ({ at, session, name, kind, text }: Row) => {
  if (kind === "resumed") return `[${at}] "${name}" (${session}) went back to work, so its last ask is answered or out of date.`;
  if (kind === "ask") return `[${at}] "${name}" (${session}) asks Tom:\n${text}`;
  const cut = text.length > MAX_TYPED ? "\n[cut: read the rest in the session's file]" : "";
  return `[${at}] Tom typed in "${name}" (${session}):\n${text.slice(0, MAX_TYPED)}${cut}`;
};

export default function (pi: ExtensionAPI) {
  let reply = "";
  let atDesk: string | undefined; // the id of the Desk that holds this session's ask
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

  /** Adds a row to Desk's table. False if it couldn't, which the tab then shows. */
  const record = (ctx: ExtensionContext, kind: Row["kind"], text: string): boolean => {
    // A run with no ask before it has nothing to settle.
    const when = kind === "resumed" ? `WHERE EXISTS (SELECT 1 FROM rows WHERE session = ?1 AND ${OPEN})` : "";
    try {
      deskTable(
        `INSERT INTO rows (session, name, kind, text) SELECT ?1, ?2, ?3, ?4 ${when}`,
        ctx.sessionManager.getSessionId(), pi.getSessionName() ?? "unnamed", kind, text,
      );
    } catch (error: any) {
      ctx.ui.notify(`Desk's table couldn't be written, so Desk doesn't know about this: ${error?.message ?? error}`, "error");
      return false;
    }
    return true;
  };

  /** The rows this Desk hasn't had, as a hidden message for it. */
  const news = (ctx: ExtensionContext) => {
    if (ctx.mode !== "tui" || !isDesk(pi.getSessionName())) return undefined;
    const message = (content: string, seen?: number) => ({ customType: DESK_ROWS, content, display: false, details: { seen } });
    const had = ctx.sessionManager.getEntries().findLast((e: any) => e.type === "custom_message" && e.customType === DESK_ROWS) as any;
    const seen: number | undefined = had?.details.seen;
    try {
      const [{ id: newest }] = deskTable("SELECT coalesce(max(id), 0) AS id FROM rows");
      if (seen === newest) return undefined;
      const rows =
        seen === undefined
          ? deskTable(`SELECT * FROM rows WHERE ${OPEN} AND id <= ? AND at > strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-3 days') ORDER BY id`, newest)
          : deskTable("SELECT * FROM rows WHERE id > ? AND id <= ? ORDER BY id", seen, newest);
      // A new Desk with nothing open still gets a message, because that is where its place is kept.
      return message(`From the other tabs, recorded automatically:\n\n${rows.map(forDesk).join("\n\n") || "No open asks."}`, newest);
    } catch (error: any) {
      const problem = `Desk's table couldn't be read: ${error?.message ?? error}`;
      ctx.ui.notify(problem, "error");
      return message(`${problem}. Read the other sessions' files before you say what is waiting or answered.`, seen);
    }
  };

  /** Wakes the one live Desk, which then gets the ask from its table. Returns its id. */
  const wakeDesk = async (ask: string, ctx: ExtensionContext): Promise<string | undefined> => {
    const desks = (await intercom!.listSessions()).filter((s) => isDesk(s.name));
    if (desks.length !== 1) return undefined;
    const sent = await new Promise<boolean>((resolve) => {
      waiting = { requestId: randomUUID(), resolve };
      pi.events.emit("intercom:outbox-request", {
        version: 1,
        requestId: waiting.requestId,
        extensionId: "ask-status",
        extensionName: "Ask status",
        // By id, because the outbox would also match "desk" against the ids of other sessions.
        to: desks[0].id,
        message: `Ask for Tom from session "${pi.getSessionName() ?? "unnamed"}" (${ctx.sessionManager.getSessionId()}), sent automatically when its run ended. The full reply is in your automatic update.\n\n${ask}`,
      });
    });
    return sent ? desks[0].id : undefined;
  };

  const reportsToDesk = (ctx: ExtensionContext) =>
    ctx.mode === "tui" &&
    intercom !== undefined &&
    !isDesk(pi.getSessionName()) &&
    // Hidden subagents set the first, visible ones in a Herdr tab the second.
    process.env.PI_SUBAGENT_CHILD !== "1" &&
    process.env.PI_SUBAGENTS_HERDR_BRIDGE !== "1" &&
    // The next Desk couldn't find the ask without a session file.
    Boolean(ctx.sessionManager.getSessionFile());

  // Doesn't look for a live Desk: a prompt that changed as Desk came and went would re-bill the cache.
  pi.on("before_agent_start", (event, ctx) => {
    const sections = (event.systemPromptOptions.sections ??= {});
    if (reportsToDesk(ctx)) sections.asks_to_desk = ONE_MESSAGE;
    else delete sections.asks_to_desk;
    const message = news(ctx);
    return message && { message };
  });

  // Without `continue`: if Desk is done, the rows wait in its session for the next run.
  pi.on("turn_end", (event, ctx) => {
    const message = event.outcome === "completed" ? news(ctx) : undefined;
    return message && { entries: [...event.entries, { type: "custom_message", ...message }] };
  });

  pi.registerCommand("newdesk", {
    description: "Start a fresh Desk in this tab. The current session stays resumable",
    handler: async (args, ctx) => {
      // If the new session is cancelled, neither callback runs.
      await ctx.newSession({
        // Named before session_start, so pi-intercom never lists it under another name.
        setup: async (session) => {
          session.appendSessionInfo("Desk");
        },
        // `ui` is taken now because `ctx.ui` throws once this session is replaced too. An error that
        // leaves this callback makes pi exit.
        withSession: async ({ ui, sendUserMessage }) => {
          try {
            await sendUserMessage(`/desk ${args}`.trim(), { expandPromptTemplates: true });
          } catch (error: any) {
            ui.notify(`/desk didn't start: ${error?.message ?? error}`, "error");
          }
        },
      });
    },
  });

  const handToDesk = async (ask: string, ctx: ExtensionContext): Promise<string | undefined> => {
    if (!reportsToDesk(ctx)) return undefined;
    const here = process.env.PI_ASK_HERE === "1";
    if (!record(ctx, "ask", here ? `(Asked in its own tab, where the question stays open.)\n${reply}` : reply)) return undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<undefined>((resolve) => {
      timer = setTimeout(() => resolve(undefined), DESK_TIMEOUT_MS);
    });
    try {
      const desk = await Promise.race([wakeDesk(ask, ctx), timeout]);
      return here ? undefined : desk;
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
    if (event.source !== "interactive" || NOT_A_REPLY.test(event.text) || !reportsToDesk(ctx)) return;
    if (process.argv.includes(event.text)) return; // The prompt pi was started with.
    record(ctx, "typed", event.text);
  });

  pi.on("agent_start", (_event, ctx) => {
    if (!running && reportsToDesk(ctx)) record(ctx, "resumed", "");
    reply = "";
    release(ctx);
    clear();
    running = true;
    overridden = false;
  });

  pi.on("agent_end", (event) => {
    reply = replyText(event.messages);
  });

  pi.on("agent_settled", async (event, ctx) => {
    // Subagents and print/RPC runs have no terminal to report to.
    const ask = event.aborted || ctx.mode !== "tui" || !ctx.hasUI ? undefined : askIn(reply);
    if (ask) {
      const desk = await handToDesk(ask, ctx);
      if (ended) return; // A line or blocked overlay opened now would outlive this extension.
      atDesk = desk;
      if (atDesk) ctx.ui.setWidget("ask-at-desk", [ctx.ui.theme.fg("warning", DESK_LINE)]);
      else block(ctx, ask);
    }
    running = false;
    report();
  });
}
