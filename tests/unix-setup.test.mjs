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

test("macOS package bootstrap requests installs without upgrades or the extra font collection", { skip: process.platform === "win32" }, (t) => {
  const { home, bin, env } = fixture(t);
  script(join(bin, "brew"), `printf '%s\\n' "$*"; cat`);
  const input = renderMac(home, "run_onchange_before_20-install-packages.sh.tmpl");
  const out = execFileSync("/bin/bash", [], { env, input, encoding: "utf8" });
  assert.match(out, /^bundle install --no-upgrade /);
  assert.deepEqual(out.match(/^cask "font-.*"$/gm), ['cask "font-geist-mono-nerd-font"']);
});
