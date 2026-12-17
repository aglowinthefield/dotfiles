// Blocks shell grep in bash calls so agents search with the Grep tool or rg, as the global
// AGENTS.md asks. The rules live in ~/.local/bin/grep-guard.mjs, which this imports in-process
// and Claude Code runs as a PreToolUse hook. If that file is missing, commands go through.
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const GUARD = join(homedir(), ".local", "bin", "grep-guard.mjs");

type Guard = {
  reason: (command: string) => string | null;
  record: (harness: string, session: string, cwd: string, command: string) => void;
};

export default async function (pi: ExtensionAPI) {
  if (!existsSync(GUARD)) return;
  const { reason, record } = (await import(pathToFileURL(GUARD).href)) as Guard;
  pi.on("tool_call", (event, ctx) => {
    if (event.toolName !== "bash") return undefined;
    const command = (event.input as { command?: unknown }).command;
    if (typeof command !== "string") return undefined;
    const why = reason(command);
    if (!why) return undefined;
    record("pi", ctx.sessionManager.getSessionId(), ctx.cwd, command);
    return { block: true, reason: why };
  });
}
