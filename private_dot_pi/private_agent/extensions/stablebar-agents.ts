// Reports Pi sessions to StableBar's Agents widget on macOS, which has no Pi hook of its own.
// Needs an "agents" widget in ~/.config/stablebar/config.json; without one, or without a running
// bar, the reports do nothing. StableBar drops a session when its Pi process exits.
// "Needs you" detection is shared with ask-status.ts.
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { askIn } from "./ask-status.ts";

const STABLEBAR = "/Applications/StableBar.app/Contents/MacOS/StableBar";

type Send = (args: string[], cwd: string) => Promise<void>;

const runStableBar: Send = (args, cwd) =>
  new Promise((resolve) => {
    execFile(STABLEBAR, args, { cwd, timeout: 3000 }, () => resolve());
  });

/** The first line with text, short enough for the popup and never read as an option. */
function firstLine(text: string): string {
  const line = text.split("\n").find((l) => l.trim()) ?? "";
  return line.trim().replace(/^[-\s]+/, "").slice(0, 160);
}

export default function (pi: ExtensionAPI, send: Send | undefined = undefined) {
  if (typeof send !== "function") {
    if (process.platform !== "darwin" || !existsSync(STABLEBAR)) return;
    send = runStableBar;
  }
  const deliver = send;

  let name: string | undefined; // Set only in the TUI, so subagents and print runs stay off the bar.
  let cwd = "";
  let task = "";
  let running = false;
  let started = false;
  let result: string[] = ["done"];
  let queue = Promise.resolve();
  const subagents = new Set<string>();

  // One at a time, so a slow "working" can't land after "done".
  const report = (status: string, text = "") => {
    if (!name) return queue;
    const args = ["agent", name, status, ...(text ? [text] : [])];
    const folder = cwd;
    queue = queue.then(() => deliver(args, folder));
    return queue;
  };

  pi.on("session_start", (_event, ctx: ExtensionContext) => {
    if (ctx.mode !== "tui") return;
    // StableBar tells sessions apart by name and folder, and one folder can hold several.
    name = `Pi ${ctx.sessionManager.getSessionId().slice(-4)}`;
    cwd = ctx.cwd;
  });

  pi.on("before_agent_start", (event) => {
    // A run started by a message, such as a subagent's result, keeps your last prompt as its task.
    if (event.messageType === "user") task = firstLine(event.prompt) || task;
  });

  pi.on("agent_start", () => {
    running = started = true;
    result = ["done"];
    report("working", task);
  });

  pi.on("ui_prompt_start", () => {
    if (running) report("waiting");
  });
  pi.on("ui_prompt_end", () => {
    if (running) report("working", task);
  });

  pi.on("agent_end", (event) => {
    const reply: any = [...event.messages].reverse().find((m) => m.role === "assistant");
    if (reply?.stopReason === "error") {
      result = ["failed", firstLine(reply.errorMessage ?? "")];
      return;
    }
    const text = (reply?.content ?? []).filter((c: any) => c.type === "text").map((c: any) => c.text).join("\n");
    result = askIn(text) ? ["waiting"] : ["done", firstLine(text.replace(/\[\[[^\]]*\]\]|[*_`#]/g, ""))];
  });

  const settle = () => {
    // Background subagents wake Pi when they finish, so it isn't done yet.
    if (result[0] === "done" && subagents.size) return;
    report(result[0], result[1]);
  };

  pi.on("agent_settled", (event) => {
    running = false;
    if (event.aborted) result = ["done"];
    settle();
  });

  const runId = (data: any) => data?.runId ?? data?.id;
  pi.events.on("subagent:async-started", (data) => {
    subagents.add(runId(data));
  });
  for (const event of ["subagent:async-complete", "subagent:process-terminal"]) {
    pi.events.on(event, (data) => {
      if (subagents.delete(runId(data)) && !subagents.size && !running && started) settle();
    });
  }

  pi.on("session_shutdown", async () => {
    if (started) await report("ended");
  });
}
