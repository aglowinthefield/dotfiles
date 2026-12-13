#!/usr/bin/env node
// root-edit-guard: block agent edits in a git repo's main checkout.
//
// Agents edit tracked files in a linked worktree, never the main checkout, because other
// sessions, automated merges and the operator share it. The pi extension imports reason()
// directly. Claude Code runs this file as a PreToolUse hook.
//
// Usage:
//   root-edit-guard.mjs check PATH   exit 2 with the reason on stderr if PATH is blocked
//   root-edit-guard.mjs              read a Claude Code PreToolUse event on stdin
//
// An edit is allowed when the path:
//   - is outside any git repo, or inside a linked worktree (its .git is a file);
//   - is inside .git, or ignored by git;
//   - is under $DEV_VAULT (the notes directory, ~/Documents/somewhere.garden when unset);
//   - is under the temp directory, where scratch clones live;
//   - is in a repo with no commits yet, since a worktree needs one;
//   - is in a repo whose root holds a committed .agent-edit-in-place file, for repos that are
//     meant to be edited in place;
//   - is in a repo whose .git holds an .agent-edit-in-place file, a local marker for one
//     in-place task or a stretch of in-place work, never committed.
//
// Allowed paths cost a few stat calls. Only a path about to be blocked runs git, once.
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, readFileSync, realpathSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const MARKER = ".agent-edit-in-place";

function real(p) {
  // Resolve symlinks in the longest existing prefix, so a new file in a new folder still compares.
  let head = p;
  const tail = [];
  while (!existsSync(head)) {
    tail.unshift(head.slice(dirname(head).length + 1));
    const up = dirname(head);
    if (up === head) return p;
    head = up;
  }
  return join(realpathSync(head), ...tail);
}

function within(p, root) {
  return p === root || p.startsWith(root.endsWith(sep) ? root : root + sep);
}

function hasCommits(top) {
  // HEAD names a branch; the branch exists once it has a commit, as a loose ref or a packed one.
  try {
    const head = readFileSync(join(top, ".git", "HEAD"), "utf8").trim();
    if (!head.startsWith("ref: ")) return true; // detached HEAD points at a commit
    const ref = head.slice(5);
    if (existsSync(join(top, ".git", ref))) return true;
    const packed = readFileSync(join(top, ".git", "packed-refs"), "utf8");
    return packed.split("\n").some((line) => line.endsWith(" " + ref));
  } catch {
    return false;
  }
}

/** Return why `path` is blocked, or null if the edit is allowed. */
export function reason(path, env = process.env) {
  const p = real(resolve(path.replace(/^~(?=$|[\\/])/, homedir())));
  const vault = env.DEV_VAULT || join(homedir(), "Documents", "somewhere.garden");
  if (within(p, real(resolve(vault))) || within(p, real(tmpdir()))) return null;

  let top = null;
  for (let d = p; ; d = dirname(d)) {
    let st = null;
    try { st = lstatSync(join(d, ".git")); } catch {}
    if (st?.isFile()) return null; // linked worktree or submodule
    if (st?.isDirectory()) { top = d; break; }
    if (dirname(d) === d) return null; // not in a repo
  }

  if (within(p, join(top, ".git")) || existsSync(join(top, MARKER)) || existsSync(join(top, ".git", MARKER))) return null;
  if (!hasCommits(top)) return null;
  if (spawnSync("git", ["-C", top, "check-ignore", "-q", p]).status === 0) return null;

  const rel = relative(top, p);
  return [
    `${p} is in the main checkout of ${top}. Edit tracked files in a worktree at`,
    `${join(top, ".worktrees", "<branch>")}, created with the worktree skill (plain git worktree add only where none applies),`,
    `then edit ${join(top, ".worktrees", "<branch>", rel)}.`,
    `For an in-place edit the global AGENTS.md allows, create ${join(top, ".git", MARKER)} first`,
    `and delete it when done. A repo always edited in place commits an empty ${MARKER} at its root.`,
  ].join("\n");
}

function cli(argv) {
  if (argv.length === 2 && argv[0] === "check") {
    const why = reason(argv[1]);
    if (why) { process.stderr.write(why + "\n"); return 2; }
    return 0;
  }
  if (argv.length !== 0) {
    process.stderr.write("usage: root-edit-guard.mjs [check PATH]\n");
    return 64;
  }
  let event;
  try { event = JSON.parse(readFileSync(0, "utf8")); } catch { return 0; }
  const input = event?.tool_input ?? {};
  const path = input.file_path ?? input.notebook_path;
  if (typeof path !== "string" || !path) return 0;
  const why = reason(resolve(event.cwd ?? process.cwd(), path));
  if (why) { process.stderr.write(why + "\n"); return 2; }
  return 0;
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = cli(process.argv.slice(2));
}
