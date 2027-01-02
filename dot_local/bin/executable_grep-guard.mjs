#!/usr/bin/env node
// grep-guard: keep recursive grep in agent commands out of node_modules and other copied trees.
//
// The pi extension imports rewrite(), reason() and record() directly. It runs the command with a
// grep that skips those folders, and blocks only what rewrite() can't fix. Claude Code runs this
// file as a PreToolUse hook on Bash, which blocks every match.
//
// Usage:
//   grep-guard.mjs check COMMAND   exit 2 with the reason on stderr if COMMAND is blocked
//   grep-guard.mjs                 read a Claude Code PreToolUse event on stdin
//   grep-guard.mjs stats           blocks per session, to see whether agents learn the rule
//
// Only recursive grep is matched: grep, egrep, fgrep or zgrep run as a command (at the start of a
// line, after | ; & ( or a backtick, or after xargs) with -r, -R or --recursive. That is where rg
// wins: it skips .gitignored trees like node_modules and .worktrees, so a repo-wide search takes
// milliseconds instead of minutes and returns source hits instead of vendored ones. Grep on stdin or
// named files runs the same either way, so it passes. A command that really needs POSIX grep (a
// remote host without rg, a portable script) passes when it contains the comment `# grep-ok`.
//
// Every block or rewrite appends one line to $XDG_STATE_HOME/grep-guard.log (~/.local/state when unset):
// time, harness, session, cwd, command.
import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const GREP = /(?:^|[\n|;&(`]|\bxargs(?:\s+-\S+)*)\s*(?:sudo\s+|env\s+|command\s+)?[efz]?grep\s[^\n|;&]*?(?<=\s)(?:-[a-zA-Z]*[rR][a-zA-Z]*|--recursive|--dereference-recursive)(?=\s|$)/;
const LOG = join(process.env.XDG_STATE_HOME || join(homedir(), ".local", "state"), "grep-guard.log");

/** Return why `command` is blocked, or null if it may run. */
export function reason(command) {
  if (typeof command !== "string" || command.includes("# grep-ok") || !GREP.test(command)) return null;
  return [
    "Recursive grep is blocked: search files with ripgrep instead.",
    "- Searching files: use the Grep tool, or `rg PATTERN [PATH]` (recursive, respects .gitignore).",
    "- rg recurses and skips .gitignored files by default, so drop -r and any --exclude-dir. To search ignored and hidden files too, add -uu.",
    "Add `# grep-ok` to the command only when POSIX grep is truly required (remote host without rg, portable script).",
  ].join("\n");
}

// What the functions below can't fix: grep started by another program, shell or host, and a command
// that names a skipped folder, since --exclude-dir would drop that folder without a word.
const UNREACHED = /\b(?:xargs|sudo|env|command|type|which|hash|declare|unset)\s[^\n|;&]*grep\b|\bzgrep\s|(?<![\w.-])(?:(?:ba|da|fi|k|z)?sh|ssh|eval)(?![\w.-])/;
const NAMED = /node_modules|\.(?:git|worktrees)(?![\w.-]|\/[\w.-])/;
const FLAGS = "--exclude-dir=node_modules --exclude-dir=.git --exclude-dir=.worktrees";
const FUNCTIONS = `grep() { command grep ${FLAGS} "$@"; }
egrep() { command grep -E ${FLAGS} "$@"; }
fgrep() { command grep -F ${FLAGS} "$@"; }
echo 'grep-guard: grep -r skips node_modules, .git and .worktrees here; rg is faster. Add "# grep-ok" to search them.' >&2`;

/**
 * Return `command` with a grep that skips copied trees defined in front of it, or null if that can't
 * fix it or might hide a result. The command's own text never changes, so quotes and heredocs stay
 * intact.
 */
export function rewrite(command) {
  if (!reason(command) || UNREACHED.test(command)) return null;
  if (NAMED.test(command.replace(/--exclude-dir=[\w.*-]+/g, "").replace(/["'\\]/g, ""))) return null;
  return `${FUNCTIONS}\n${command}`;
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
