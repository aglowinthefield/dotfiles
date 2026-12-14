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

test("the macOS launch job prunes only the default local Colima engine and reports a skip", { skip: process.platform !== "darwin" }, (t) => {
  const { home, bin, env } = fixture(t);
  const rendered = renderMac(home, "run_onchange_62_docker-volume-prune.sh.tmpl");
  script(join(bin, "launchctl"), "exit 0");
  execFileSync("/bin/bash", [], { env, input: rendered });
  const plist = join(home, "Library/LaunchAgents/com.tauty.docker-volume-prune.plist");
  const [command, ...args] = JSON.parse(execFileSync("plutil", ["-extract", "ProgramArguments", "json", "-o", "-", plist]));

  const calls = join(home, "docker-calls");
  script(join(bin, "docker"), `
    [ -z "\${DOCKER_HOST:-}\${DOCKER_CONTEXT:-}" ] || exit 2
    printf '%s\\n' "$*" >> "$HOME/docker-calls"
    if [ "$3" = version ]; then
      [ -z "\${DOCKER_API_VERSION:-}" ] || exit 2
      [ -n "$API" ] || exit 1
      printf '%s\\n' "$API"
      exit 0
    fi
    [ "$DOCKER_API_VERSION" = "$API" ] || exit 2
    exit "$PRUNE_STATUS"
  `);
  const run = (api, pruneStatus = "0") => {
    writeFileSync(calls, "");
    return spawnSync(command, args, {
      env: { ...env, DOCKER_HOST: "ssh://example.invalid", DOCKER_CONTEXT: "other", DOCKER_API_VERSION: "1.40", API: api, PRUNE_STATUS: pruneStatus },
      encoding: "utf8",
    });
  };
  const host = `--host unix://${home}/.colima/default/docker.sock`;
  const version = `${host} version --format {{.Client.APIVersion}}\n`;
  for (const [api, message] of [["", /engine is unavailable/], ["1.41", /anonymous-only pruning requires Docker API 1.42/]]) {
    const skipped = run(api);
    assert.equal(skipped.status, 0);
    assert.match(skipped.stdout, message);
    assert.equal(readFileSync(calls, "utf8"), version);
  }

  const failed = run("1.42", "9");
  assert.equal(failed.status, 9, failed.stderr);
  assert.equal(readFileSync(calls, "utf8"), `${version}${host} volume prune -f\n`);
});
