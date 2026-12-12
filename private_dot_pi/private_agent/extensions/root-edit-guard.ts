// Blocks write and edit calls in a git repo's main checkout, so agents edit tracked files in a
// linked worktree as the global AGENTS.md asks. The rules live in ~/.local/bin/root-edit-guard.mjs,
// which this imports in-process and Claude Code runs as a PreToolUse hook. If that file is
// missing, edits go through.
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const GUARD = join(homedir(), ".local", "bin", "root-edit-guard.mjs");

export default async function (pi: ExtensionAPI) {
  if (!existsSync(GUARD)) return;
  const { reason } = (await import(pathToFileURL(GUARD).href)) as { reason: (path: string) => string | null };
  pi.on("tool_call", (event, ctx) => {
    if (event.toolName !== "write" && event.toolName !== "edit") return undefined;
    const path = (event.input as { path?: unknown }).path;
    if (typeof path !== "string") return undefined;
    const why = reason(resolve(ctx.cwd, path));
    return why ? { block: true, reason: why } : undefined;
  });
}
