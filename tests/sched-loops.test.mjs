import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const sched = fileURLToPath(new URL("../dot_local/bin/executable_sched", import.meta.url));

/** A home with fake gates, ledgers and a fake systemctl. Unlisted units are loaded, enabled and idle. */
function run(t, { units = {}, ledgers = {}, files = {}, intake = "exit 0", audit = "exit 0", retro = "echo '1 runs finished, the last on 2026-12-01. On.'", systemctl } = {}) {
  const home = mkdtempSync(join(tmpdir(), "sched-loops-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const put = (path, text) => { mkdirSync(dirname(join(home, path)), { recursive: true }); writeFileSync(join(home, path), text); chmodSync(join(home, path), 0o755); };
  put(".agents/skills/silk-remix-intake-local/scripts/intake.mjs", `#!/bin/bash\n${intake}\n`);
  put(".agents/skills/silk-remix-audit-local/scripts/audit.mjs", `#!/bin/bash\n${audit}\n`);
  put(".agents/skills/session-retro/scripts/retro-loop", `#!/bin/bash\n${retro}\n`);
  for (const [name, lines] of Object.entries(ledgers)) put(`.local/state/${name}/ledger.jsonl`, lines.map((l) => (typeof l === "string" ? l : JSON.stringify(l)) + "\n").join(""));
  for (const [path, text] of Object.entries(files)) put(path, text);
  const shown = (unit) => Object.entries({
    LoadState: "loaded", ActiveState: unit.endsWith(".timer") ? "active" : "inactive", UnitFileState: "static", Result: "success", Job: "", ...units[unit],
  }).map(([k, v]) => `${k}=${v}`).join("\n");
  for (const unit of ["silk-intake.timer", "silk-intake.service", "silk-intake-sentry.service", "retro-loop.timer", "retro-loop.service", "silk-audit.timer", "silk-audit.service"]) put(`units/${unit}`, shown(unit));
  put("bin/systemctl", `#!/bin/bash\n${systemctl ?? `cat "${home}/units/\${@: -1}"`}\n`);
  const r = spawnSync("bash", [sched, "--loops"], { env: { ...process.env, HOME: home, PATH: `${home}/bin:${process.env.PATH}` }, encoding: "utf8" });
  return { ...r, loops: r.status === 0 ? Object.fromEntries(JSON.parse(r.stdout).loops.map((l) => [l.name + (l.half && `/${l.half}`), l])) : null };
}

test("each loop reports its timer, its own last finished run and its open answers", (t) => {
  const { loops } = run(t, {
    units: { "silk-intake.timer": { LastTriggerUSec: "@1796180400", NextElapseUSecRealtime: "@1796266800" }, "retro-loop.timer": { LastTriggerUSec: "" } },
    ledgers: {
      "silk-intake": [{ at: "2026-12-01T03:10:00.5Z", event: "finished" }, { at: "2026-12-02T03:10:00Z", event: "finished" }, { at: "2026-12-02T03:30:00Z", event: "sentry-finished" }, { at: "2026-12-02T04:00:00Z", issue: 1 }],
      "retro-loop": [{ at: "2026-12-01T05:00:00.123456+00:00", event: "finished" }],
    },
    retro: "printf '1 runs finished, the last on 2026-12-01. On.\\na-fix  open  A title\\n    Seen in 3\\nb-fix  landed  Says  open  too\\n'",
  });
  assert.deepEqual(Object.keys(loops), ["silk-intake/GitHub", "silk-intake/Sentry", "retro-loop", "silk-audit"]);
  assert.equal(loops["silk-intake/GitHub"].finished, "2026-12-02T03:10:00Z");
  assert.equal(loops["silk-intake/GitHub"].last, "2026-12-02T03:00:00Z");
  assert.equal(loops["silk-intake/Sentry"].finished, "2026-12-02T03:30:00Z");
  assert.equal(loops["retro-loop"].finished, "2026-12-01T05:00:00Z");
  assert.equal(loops["retro-loop"].last, null);
  assert.equal(loops["retro-loop"].open, 1);
  assert.ok(Object.values(loops).every((l) => l.enabled && !l.off && l.running === null && !l.queued && l.failed === null && l.error === null));
});

test("a loop with no ledger has not finished, and that is no error", (t) => {
  const { loops } = run(t);
  assert.equal(loops["retro-loop"].finished, null);
  assert.equal(loops["retro-loop"].error, null);
});

test("failed, queued and switched-off units are told apart", (t) => {
  const { loops } = run(t, { units: {
    "silk-intake.service": { ActiveState: "failed", Result: "exit-code", InactiveEnterTimestamp: "@1796180400" },
    "silk-intake-sentry.service": { UnitFileState: "disabled", Job: "812" },
    "retro-loop.timer": { ActiveState: "inactive" },
  } });
  assert.equal(loops["silk-intake/GitHub"].failed, "2026-12-02T03:00:00Z");
  assert.equal(loops["silk-intake/GitHub"].enabled, true);
  assert.deepEqual([loops["silk-intake/Sentry"].enabled, loops["silk-intake/Sentry"].queued], [false, true]);
  assert.equal(loops["retro-loop"].enabled, false);
});

test("a run in progress has its start, and the half behind it is queued until it starts", (t) => {
  const start = { ActiveState: "activating", InactiveExitTimestamp: "@1796180400", Job: "811" };
  const halves = (units) => { const { loops } = run(t, { units }); return ["GitHub", "Sentry"].map((h) => [loops[`silk-intake/${h}`].running, loops[`silk-intake/${h}`].queued]); };
  assert.deepEqual(halves({ "silk-intake.service": start, "silk-intake-sentry.service": { Job: "812" } }), [["2026-12-02T03:00:00Z", false], [null, true]]);
  assert.deepEqual(halves({ "silk-intake-sentry.service": start }), [[null, false], ["2026-12-02T03:00:00Z", false]]);
});

test("a gate's off rule reads as off, and a broken gate, ledger or unit as an error", (t) => {
  const off = run(t, { intake: `[ "$2" != --sentry ]`, retro: "printf '4 runs finished. OFF: nothing was accepted\\na  open  A\\n'" }).loops;
  assert.deepEqual([off["silk-intake/GitHub"].off, off["silk-intake/Sentry"].off, off["retro-loop"].off, off["retro-loop"].open], [false, true, true, 1]);
  assert.equal(run(t, { audit: "exit 1" }).loops["silk-audit"].off, true);
  const broken = run(t, {
    intake: "echo 'SyntaxError: bad' >&2; exit 1", ledgers: { "retro-loop": ["{torn"] }, units: { "silk-intake-sentry.service": { LoadState: "not-found" } },
  }).loops;
  assert.equal(broken["silk-intake/GitHub"].off, false);
  assert.equal(broken["silk-intake/GitHub"].error, "gate: SyntaxError: bad");
  assert.match(broken["retro-loop"].error, /^ledger: /);
  assert.equal(run(t, { units: { "retro-loop.timer": { ActiveState: "failed" } } }).loops["retro-loop"].error, "its timer failed");
  assert.equal(run(t, { units: { "retro-loop.service": { LoadState: "not-found" } } }).loops["retro-loop"].error, "its units are not installed");
});

test("a loop owes runs from when its timer was enabled or its half resumed, and an outage has its own time", (t) => {
  const { loops } = run(t, {
    ledgers: { "silk-intake": [{ at: "2036-12-05T09:00:00Z", event: "sentry-resumed" }] },
    files: { ".config/systemd/user/timers.target.wants/silk-intake.timer": "", ".local/state/silk-intake/sentry-down": "" },
  });
  const recent = (at) => Math.abs(Date.parse(at) - Date.now()) < 60_000;
  assert.ok(recent(loops["silk-intake/GitHub"].started));
  assert.equal(loops["silk-intake/Sentry"].started, "2036-12-05T09:00:00Z");
  assert.equal(loops["retro-loop"].started, null);
  assert.equal(loops["silk-intake/GitHub"].down, null);
  assert.ok(recent(loops["silk-intake/Sentry"].down));
});

test("without systemd it fails instead of listing nothing", (t) => {
  const r = run(t, { systemctl: "exit 1" });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /can't read this machine's timers/);
});
