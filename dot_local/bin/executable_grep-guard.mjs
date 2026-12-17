#!/usr/bin/env node
// grep-guard: block shell grep in agent commands, so agents search with ripgrep.
//
// The pi extension imports reason() and record() directly. Claude Code runs this file as a
// PreToolUse hook on Bash.
//
// Usage:
//   grep-guard.mjs check COMMAND   exit 2 with the reason on stderr if COMMAND is blocked
//   grep-guard.mjs                 read a Claude Code PreToolUse event on stdin
//   grep-guard.mjs stats           blocks per session, to see whether agents learn the rule
//
// grep, egrep, fgrep and zgrep are blocked where they run as a command: at the start of a line,
// after | ; & ( or a backtick, or after xargs. git grep and pgrep pass. A command that really
// needs POSIX grep (a remote host without rg, a script that must stay portable) passes when it
// contains the comment `# grep-ok`.
//
// Every block appends one line to $XDG_STATE_HOME/grep-guard.log (~/.local/state when unset):
// time, harness, session, cwd, command.
import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const GREP = /(?:^|[\n|;&(`]|\bxargs(?:\s+-\S+)*)\s*(?:sudo\s+|env\s+|command\s+)?[efz]?grep(?=\s|$)/;
const LOG = join(process.env.XDG_STATE_HOME || join(homedir(), ".local", "state"), "grep-guard.log");

/** Return why `command` is blocked, or null if it may run. */
export function reason(command) {
  if (typeof command !== "string" || command.includes("# grep-ok") || !GREP.test(command)) return null;
  return [
    "Shell grep is blocked: search with ripgrep instead.",
    "- Searching files: use the Grep tool, or `rg PATTERN [PATH]` (recursive, respects .gitignore).",
    "- Filtering output: pipe to `rg PATTERN` (same as grep for -i, -v, -c, -n, -l, -o, -w, -E, -F, -A/-B/-C, -e).",
    "- rg recurses by default, so drop -r. To include ignored and hidden files, add -uu.",
    "Add `# grep-ok` to the command only when POSIX grep is truly required (remote host without rg, portable script).",
  ].join("\n");
}

/** Append one block to the log. Never throws. */
export function record(harness, session, cwd, command) {
  try {
    mkdirSync(join(LOG, ".."), { recursive: true });
    const cmd = command.replace(/\s+/g, " ").slice(0, 300);
    appendFileSync(LOG, [new Date().toISOString(), harness, session || "-", cwd || "-", cmd].join("\t") + "\n");
  } catch {}
}

function stats() {
  let lines = [];
  try { lines = readFileSync(LOG, "utf8").trim().split("\n").filter(Boolean); } catch {}
  const per = new Map();
  for (const l of lines) {
    const [, harness, session] = l.split("\t");
    const k = `${harness}\t${session}`;
    per.set(k, (per.get(k) ?? 0) + 1);
  }
  const counts = [...per.values()];
  const repeat = counts.filter((n) => n > 1).length;
  process.stdout.write(
    `${lines.length} blocks across ${per.size} sessions; ${repeat} sessions hit it more than once.\n` +
      `Last 5:\n${lines.slice(-5).map((l) => "  " + l).join("\n")}\nLog: ${LOG}\n`,
  );
  return 0;
}

function cli(argv) {
  if (argv.length === 1 && argv[0] === "stats") return stats();
  if (argv.length === 2 && argv[0] === "check") {
    const why = reason(argv[1]);
    if (why) { process.stderr.write(why + "\n"); return 2; }
    return 0;
  }
  if (argv.length !== 0) {
    process.stderr.write("usage: grep-guard.mjs [check COMMAND | stats]\n");
    return 64;
  }
  let event;
  try { event = JSON.parse(readFileSync(0, "utf8")); } catch { return 0; }
  const command = event?.tool_input?.command;
  const why = reason(command);
  if (!why) return 0;
  record("claude", event.session_id, event.cwd, command);
  process.stderr.write(why + "\n");
  return 2;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) process.exit(cli(process.argv.slice(2)));
