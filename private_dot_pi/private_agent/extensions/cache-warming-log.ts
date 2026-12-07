// Logs pi's cache-warming decisions to ~/.local/state/pi/cache-warming.jsonl, to find out why
// idle gaps still re-bill the prompt cache with cacheWarming set to "idle".
//
// One "decision" line per cache_warming_decision event (pi's refresh timer fired and asked), one
// "settled" line per agent_settled, which is when idle warming starts, and one "shutdown" line
// when the session's process quits or switches session, which ends warming too. The warmer also
// stops without ever asking: a request it can't replay (budget thinking on older Anthropic
// models), the 30-minute idle cap checked at settle, a missed refresh deadline, a changed context
// (model switch or a replaced message object) and a mode change. Those happen inside pi's bundled
// CacheWarmer, which extensions can't reach, so they aren't logged. A "settled" line followed by
// neither a "decision" nor a "shutdown" line for that session before its next real request is one
// of them.
//
// Pi awaits this handler before it re-checks the refresh deadline, so the write is not awaited and
// a failed write is dropped.
import { appendFile, mkdir } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

export function logPath(): string {
  const state = process.env.XDG_STATE_HOME || join(homedir(), ".local", "state");
  return join(state, "pi", "cache-warming.jsonl");
}

// Writes run one after another so lines land in event order.
let queue: Promise<void> = Promise.resolve();

/** Resolves once every line queued so far is written or dropped. */
export function flushed(): Promise<void> {
  return queue;
}

function append(ctx: ExtensionContext, line: Record<string, unknown>): void {
  const path = logPath();
  const record = {
    time: new Date().toISOString(),
    session: ctx.sessionManager.getSessionId(),
    model: ctx.model ? `${ctx.model.provider}/${ctx.model.id}` : undefined,
    ...line,
  };
  queue = queue
    .then(() => mkdir(join(path, ".."), { recursive: true }))
    .then(() => appendFile(path, `${JSON.stringify(record)}\n`))
    .catch(() => {});
}

export default function (pi: ExtensionAPI) {
  pi.on("cache_warming_decision", (event, ctx) => {
    try {
      append(ctx, {
        event: "decision",
        action: event.action,
        continuationProbability: event.continuationProbability,
        warmCost: event.warmCost,
        missCost: event.missCost,
        idle: ctx.isIdle(),
      });
    } catch {}
    return { action: event.action };
  });

  pi.on("agent_settled", (event, ctx) => {
    try {
      append(ctx, { event: "settled", aborted: event.aborted });
    } catch {}
  });

  // Waits for the queue so the process doesn't exit before the lines land.
  pi.on("session_shutdown", (event, ctx) => {
    try {
      append(ctx, { event: "shutdown", reason: event.reason });
    } catch {}
    return flushed();
  });
}
