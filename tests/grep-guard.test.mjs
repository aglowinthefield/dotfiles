import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after } from "node:test";
import { reason, rewrite } from "../dot_local/bin/executable_grep-guard.mjs";

const dir = mkdtempSync(join(tmpdir(), "grep-guard-"));
after(() => rmSync(dir, { recursive: true }));
for (const d of ["src", "node_modules/dep", ".worktrees/a"]) {
  mkdirSync(join(dir, d), { recursive: true });
  writeFileSync(join(dir, d, "f.txt"), "needle|x\n");
}
const run = (command) => spawnSync("bash", ["-c", rewrite(command)], { cwd: dir, encoding: "utf8" });

test("a recursive grep skips copied trees and says so", () => {
  const r = run("grep -rl needle .");
  assert.equal(r.stdout, "./src/f.txt\n");
  assert.match(r.stderr, /skips node_modules/);
});

test("a grep that names a skipped folder stays blocked, so no result goes missing", () => {
  for (const c of [
    "grep -rl needle node_modules", "grep -rl -- -x node_modules/dep", "grep -r needle .worktrees/",
    "cd .worktrees && grep -r needle .", "D=.git; grep -r needle $D", "grep -r -e node_modules .",
    "grep -rl -e needle -e --exclude-dir node_modules", 'grep -rl needle node"_modules"', "grep -r needle node\\_modules",
  ]) assert.equal(rewrite(c), null, c);
});

test("a folder inside a worktree is searched, and the caller's own exclusions still work", () => {
  assert.equal(run("grep -rl needle .worktrees/a").stdout, ".worktrees/a/f.txt\n");
  assert.equal(run(`grep -rl needle ${dir}/.worktrees/a`).stdout, `${dir}/.worktrees/a/f.txt\n`);
  assert.equal(run("grep -rl --exclude-dir=.git needle .").stdout, "./src/f.txt\n");
});

test("strict shell settings don't break it", () => {
  assert.equal(run("set -eu; IFS=-; readonly pattern=needle; egrep -rl $pattern src").stdout, "src/f.txt\n");
});

test("egrep and fgrep keep their pattern type, and no match still exits 1", () => {
  assert.equal(run("egrep -rl 'zzz|needle' src").stdout, "src/f.txt\n");
  assert.equal(run("fgrep -rl 'needle|x' src").stdout, "src/f.txt\n");
  assert.equal(run("grep -r absent .").status, 1);
});

test("text that only mentions grep -r is unchanged", () => {
  assert.equal(run("cat <<'X'\ngrep -r foo .\nX").stdout, "grep -r foo .\n");
});

test("forms a shell function can't reach stay blocked", () => {
  for (const c of ["ls | xargs grep -r x", "sudo grep -r x .", "command grep -r x .", "bash -c 'cd .; grep -r x .'", "bash <<'X'\ngrep -r x .\nX", "bash<<'X'\ngrep -r x .\nX", `"bash" -c 'cd .; grep -r x .'`, 'grep -rq x . && test -x "$(command -v grep)"', "bash /dev/stdin <<'X'\ngrep -r x .\nX", "cat <<'X' | sh\ngrep -r x .\nX", "ssh host <<'X'\ngrep -r x .\nX"]) {
    assert.ok(reason(c), c);
    assert.equal(rewrite(c), null, c);
  }
});

test("plain grep and # grep-ok are left alone", () => {
  for (const c of ["ps | grep node", "grep x file", "grep -r x . # grep-ok"]) assert.equal(reason(c), null, c);
});
