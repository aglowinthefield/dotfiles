import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const source = fileURLToPath(new URL("../", import.meta.url));

function fixture(t) {
  const home = mkdtempSync(join(tmpdir(), "unix-setup-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const bin = join(home, "bin");
  mkdirSync(bin);
  const env = { HOME: home, PATH: `${bin}:/usr/bin:/bin` };
  return { home, bin, env };
}

function script(path, body) {
  writeFileSync(path, `#!/bin/sh\n${body}\n`, { mode: 0o755 });
}

function renderMac(home, name) {
  const config = join(home, "chezmoi.toml");
  writeFileSync(config, "");
  return execFileSync("chezmoi", ["-S", source, "-c", config, "execute-template",
    "--override-data", JSON.stringify({ chezmoi: { os: "darwin", homeDir: home } }),
  ], { input: readFileSync(join(source, ".chezmoiscripts", name)) });
}

test("noninteractive Node shims select installed pins, fail on missing pins, and fall through without a pin", { skip: process.platform === "win32" }, (t) => {
  const { home, bin, env } = fixture(t);
  const shims = join(home, "node-shims");
  mkdirSync(shims);
  copyFileSync(join(source, "dot_local/share/node-shims/executable_node"), join(shims, "node"));
  chmodSync(join(shims, "node"), 0o755);
  for (const tool of ["npm", "npx"]) {
    const target = readFileSync(join(source, `dot_local/share/node-shims/symlink_${tool}`), "utf8").trim();
    symlinkSync(target, join(shims, tool));
  }
  const pinnedBin = join(home, ".local/share/fnm/node-versions/v24.0.1/installation/bin");
  mkdirSync(pinnedBin, { recursive: true });
  for (const tool of ["node", "npm", "npx"]) {
    script(join(pinnedBin, tool), `printf '%s\\n' 'pinned ${tool}'`);
    script(join(bin, tool), `printf '%s\\n' 'fallback ${tool}'`);
  }
  const repo = join(home, "repo");
  const child = join(repo, "nested");
  mkdirSync(child, { recursive: true });
  writeFileSync(join(repo, ".nvmrc"), "v24.0.1\n");
  const run = (tool, cwd) => spawnSync(tool, ["--version"], {
    cwd, env: { ...env, PATH: `${shims}:${env.PATH}` }, encoding: "utf8",
  });

  for (const tool of ["node", "npm", "npx"]) {
    const pinned = run(tool, child);
    assert.equal(pinned.status, 0, pinned.stderr);
    assert.equal(pinned.stdout.trim(), `pinned ${tool}`);
  }
  writeFileSync(join(child, ".node-version"), "25.0.1\n");
  const missing = run("node", child);
  assert.equal(missing.status, 1);
  assert.equal(missing.stdout, "");
  assert.match(missing.stderr, /fnm install 25\.0\.1/);
  const unpinned = run("node", home);
  assert.equal(unpinned.status, 0, unpinned.stderr);
  assert.equal(unpinned.stdout.trim(), "fallback node");
});

const hasUserSystemd = process.platform === "linux" && spawnSync("systemctl", ["--user", "show", "-p", "Version"]).status === 0;

test("a test run through the Node shim is stopped at the memory limit and says so", { skip: !hasUserSystemd }, (t) => {
  const { home, bin } = fixture(t);
  const shims = join(home, "node-shims");
  mkdirSync(shims);
  // A small limit, and a slice of its own: this suite may already be inside the real one.
  const shim = readFileSync(join(source, "dot_local/share/node-shims/executable_node"), "utf8")
    .replace(/^test_memory_max=.*$/m, "test_memory_max=400M").replaceAll("app-nodetests", "app-nodeshimtest");
  assert.match(shim, /=400M/);
  writeFileSync(join(shims, "node"), shim, { mode: 0o755 });
  symlinkSync(process.execPath, join(bin, "node"));
  const env = { ...process.env, PATH: `${shims}:${bin}:/usr/bin:/bin` };
  delete env.NODE_TEST_CONTEXT; // Or the inner node --test reports to this one.
  const file = (name, body) => writeFileSync(join(home, name), `const assert = require("node:assert/strict"), test = require("node:test");\n${body}`);
  const run = (...args) => spawnSync("node", args, { cwd: home, env, encoding: "utf8" });

  const cgroup = '"/sys/fs/cgroup" + require("node:fs").readFileSync("/proc/self/cgroup", "utf8").trim().slice(3)';

  file("diff.test.cjs", `const limit = require("node:fs").readFileSync(${cgroup} + "/memory.max", "utf8").trim();
if (limit !== String(400 * 2 ** 20)) throw new Error("not limited, so not running the diff: " + limit);
test("huge", () => assert.deepEqual("a\\n".repeat(20_000).split("\\n"), "b\\n".repeat(20_000).split("\\n")));`);
  file("small.test.cjs", 'test("small", () => assert.equal(1, 1));');
  const both = run("--test", "diff.test.cjs", "small.test.cjs");
  assert.equal(both.status, 1, both.stderr);
  assert.equal(both.stderr.match(/^✖ MEMORY LIMIT: this test run reached 400M/gm)?.length, 1, both.stderr);
  assert.match(both.stdout, /✖ diff\.test\.cjs/, "the runner lives to name the file");
  assert.match(both.stdout, /✔ small/);
  const alone = run("diff.test.cjs");
  assert.equal(alone.signal, "SIGKILL");
  assert.match(alone.stderr, /✖ MEMORY LIMIT/);

  // Same PID and arguments as without the shim, so signals and exit codes are too.
  file("args.test.cjs", `console.log(JSON.stringify([process.pid, ${cgroup}, ...process.argv.slice(2)])); process.exit(3);`);
  const limited = run("args.test.cjs", "$HOME", "a b", "");
  assert.equal(limited.status, 3, limited.stderr);
  assert.equal(limited.stderr, "");
  const [pid, group, ...args] = JSON.parse(limited.stdout);
  assert.equal(pid, limited.pid);
  assert.match(group, /app-nodeshimtest/);
  assert.deepEqual(args, ["$HOME", "a b", ""]);
});

test("the Node shim takes only test commands for test runs", { skip: process.platform === "win32" }, () => {
  const shim = readFileSync(join(source, "dot_local/share/node-shims/executable_node"), "utf8");
  const parsed = spawnSync("/bin/bash", ["-n"], { input: shim, encoding: "utf8" }); // macOS has Bash 3.2.
  assert.equal(parsed.status, 0, parsed.stderr);
  const isTestRun = shim.match(/^is_test_run\(\) \{$.*?^\}$/ms)[0];
  const verdict = (command) => {
    const [name, ...args] = command.split(" ");
    const result = spawnSync("/bin/bash", ["-c", `set -euo pipefail\n${isTestRun}\nname=$1; shift\nif is_test_run "$@"; then echo limited; else echo unlimited; fi`, "_", name, ...args], { encoding: "utf8" });
    return result.stdout.trim() + result.stderr;
  };
  for (const command of [
    "node --test a.ts", "node --import tsx --test a.ts", "node --test-name-pattern x --test a.ts",
    "node ../../scripts/run-node-tests.ts -- a.ts", "node --import tsx tests/a.unit.test.ts",
    "node --import tsx scripts/verify/cli.ts run", "node node_modules/.bin/tsx --test a.ts",
    "node /usr/bin/silk verify", "node packages/cli/bin.ts db test a.ts",
    "npm test", "npm t", "npm run -w @silk/web test", "npm --prefix app run test:ui",
    "npm run browser:e2e -w @silk/web -- a.ts", "npm run verify:pr -- --fast", "npm run ci:pr", "npm exec -- jest",
    "npx jest", "npx -p jest jest", "npx playwright test", "npx turbo run test",
  ]) assert.equal(verdict(command), "limited", command);
  for (const command of [
    "node", "node server.js --env-file=.env.test", "node fix-tests/server.js", "node -e test", "node -p test",
    "node /usr/bin/pi @tests/a.test.ts", "node /usr/bin/pi -p test", "node --import tsx packages/api/lab.ts",
    "node packages/cli/bin.ts db start", "npm ci", "npm install jest", "npm run dev -- --mode test", "npm run build",
    "npx playwright run-server",
  ]) assert.equal(verdict(command), "unlimited", command);
});

test("macOS package bootstrap requests installs without upgrades or the extra font collection", { skip: process.platform === "win32" }, (t) => {
  const { home, bin, env } = fixture(t);
  script(join(bin, "brew"), `printf '%s\\n' "$*"; cat`);
  const input = renderMac(home, "run_onchange_before_20-install-packages.sh.tmpl");
  const out = execFileSync("/bin/bash", [], { env, input, encoding: "utf8" });
  assert.match(out, /^bundle install --no-upgrade /);
  assert.deepEqual(out.match(/^cask "font-.*"$/gm), ['cask "font-geist-mono-nerd-font"']);
});
