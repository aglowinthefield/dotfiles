import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const sched = fileURLToPath(new URL("../dot_local/bin/executable_sched", import.meta.url));
const hash = (text) => createHash("sha256").update(text).digest("hex");
const intakeSkill = "---\nname: intake\n---\nFile up to 8.\n", weekly = "# Weekly\nPropose 3.\n";
const silk = ".agents/skills/silk-remix-intake-local", retro = ".agents/skills/session-retro", source = "garden/skills/skills/session-retro/references/weekly.md";

/** A home with both loops, a skills repo with its own origin, and a systemctl that logs its calls. */
function home(t, { intake = "exit 0", status = "echo 'On.'" } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "sched-edit-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const at = (path) => join(dir, path);
  const put = (path, text) => { mkdirSync(dirname(at(path)), { recursive: true }); writeFileSync(at(path), text); chmodSync(at(path), 0o755); };
  put(`${silk}/SKILL.md`, intakeSkill);
  put(`${silk}/scripts/intake.mjs`, `#!/bin/bash\necho "intake $*" >>"$HOME/calls"\n${intake}\n`);
  put(`${retro}/references/weekly.md`, weekly);
  put(`${retro}/scripts/retro-loop`, `#!/bin/bash\n${status}\n`);
  put(".agents/skills/loops/SKILL.md", "| Loop | Runs | Gate | I answer in | Off rule |\n| `silk-intake`, with its half | nightly | g | Triage | every 30 nights |\n");
  put("bin/systemctl", `#!/bin/bash\necho "$*" >>"$HOME/calls"\ncase "$*" in *cat*) printf '[Timer]\\nOnCalendar=daily\\nOnCalendar=\\nOnCalendar=*-*-* 03:30:00\\n' ;; *Description*) echo 'Files cards' ;; *ActiveState*) echo active ;; esac\n`);
  put("bin/systemd-analyze", `#!/bin/bash\n[[ $* != *nonsense* ]]\n`);
  const env = { ...process.env, HOME: dir, PATH: `${dir}/bin:${process.env.PATH}`, GIT_CONFIG_GLOBAL: at("gitconfig") };
  put("gitconfig", "[user]\nname = T\nemail = t@example.com\n[init]\ndefaultBranch = main\n");
  const git = (cwd, ...args) => execFileSync("git", ["-C", at(cwd), ...args], { env, encoding: "utf8" }).trim();
  put(source, weekly);
  mkdirSync(at("origin.git")); git("origin.git", "init", "-q", "--bare");
  git("garden/skills", "init", "-q"); git("garden/skills", "add", "."); git("garden/skills", "commit", "-qm", "one");
  git("garden/skills", "remote", "add", "origin", at("origin.git")); git("garden/skills", "push", "-q", "-u", "origin", "main");
  return {
    at, put, git, read: (path) => readFileSync(at(path), "utf8"),
    calls: () => (existsSync(at("calls")) ? readFileSync(at("calls"), "utf8").trim().split("\n") : []),
    run: (args, input = "") => spawnSync("bash", [sched, "--loops", ...args], { env, input, encoding: "utf8" }),
  };
}

test("one loop shows its effective schedule, its files, where it is answered and its newest runs first", (t) => {
  const h = home(t);
  h.put(".local/state/silk-intake/ledger.jsonl", ['{"at":"1","event":"finished","summary":"a"}', '{"at":"2","issue":4}', '{"at":"3","event":"sentry-finished"}'].join("\n"));
  const loop = JSON.parse(h.run(["silk-intake"]).stdout);
  assert.deepEqual([loop.about, loop.schedule, loop.paused, loop.answers, loop.ends], ["Files cards", "*-*-* 03:30:00", false, "Triage", "every 30 nights"]);
  assert.deepEqual([loop.instructions.text, loop.instructions.hash, loop.instructions.published], [intakeSkill, hash(intakeSkill), ""]);
  assert.deepEqual(loop.runs, [{ at: "3", half: "sentry", summary: "" }, { at: "1", half: "", summary: "a" }]);
  assert.deepEqual(JSON.parse(h.run(["retro-loop"]).stdout).runs, []);
  const other = h.run(["topiary"]);
  assert.equal(other.status, 1);
  assert.match(other.stderr, /no loop named topiary/);
});

test("saving keeps the old text, and refuses stale, empty or headless instructions", (t) => {
  const h = home(t), file = `${silk}/SKILL.md`, next = intakeSkill.replace("8", "5");
  for (const [text, was, why] of [[next, "old", /changed since/], [" \n", hash(intakeSkill), /can't be empty/], ["File 5.\n", hash(intakeSkill), /---/]]) {
    const r = h.run(["silk-intake", "save", was], text);
    assert.equal(r.status, 1);
    assert.match(r.stderr, why);
    assert.equal(h.read(file), intakeSkill);
  }
  assert.equal(h.run(["silk-intake", "save", hash(intakeSkill)], next).status, 0);
  assert.equal(h.read(file), next);
  const kept = readdirSync(h.at(".local/state/silk-intake/instructions"));
  assert.equal(h.read(`.local/state/silk-intake/instructions/${kept[0]}`), intakeSkill);
  assert.deepEqual(readdirSync(h.at(silk)).sort(), ["SKILL.md", "scripts"], "no temporary file is left");
});

test("instructions from the skills repo are pushed there, or nothing is saved", (t) => {
  const h = home(t), file = `${retro}/references/weekly.md`, next = "# Weekly\nPropose 2.\n";
  h.put("origin.git/hooks/pre-receive", "#!/bin/bash\nexit 1\n");
  assert.match(h.run(["retro-loop", "save", hash(weekly)], next).stderr, /nothing was saved/);
  assert.deepEqual([h.read(file), h.read(source), h.git("garden/skills", "status", "-sb")], [weekly, weekly, "## main...origin/main"]);
  rmSync(h.at("origin.git/hooks/pre-receive"));
  h.put("garden/skills/draft", "x");
  assert.match(h.run(["retro-loop", "save", hash(weekly)], next).stderr, /unfinished work/);
  rmSync(h.at("garden/skills/draft"));
  assert.equal(h.run(["retro-loop", "save", hash(weekly)], next).status, 0);
  assert.equal(h.read(file), next);
  assert.equal(h.git("origin.git", "show", "main:skills/session-retro/references/weekly.md"), next.trim());
});

test("a schedule is an override that goes away again, and a bad one changes nothing", (t) => {
  const h = home(t), file = ".config/systemd/user/retro-loop.timer.d/schedule.conf";
  for (const bad of ["nonsense", "daily\nOnBootSec=1"]) assert.equal(h.run(["retro-loop", "schedule", bad]).status, 1);
  assert.ok(!existsSync(h.at(file)));
  assert.equal(h.run(["retro-loop", "schedule", "Mon *-*-* 06:00:00"]).status, 0);
  assert.match(h.read(file), /\[Timer\]\nOnCalendar=\nOnCalendar=Mon \*-\*-\* 06:00:00\n$/);
  assert.deepEqual(h.calls(), ["--user daemon-reload", "--user try-restart retro-loop.timer"]);
  assert.equal(h.run(["retro-loop", "schedule", ""]).status, 0);
  assert.ok(!existsSync(h.at(file)));
});

test("pause, run and resume reach only the loop's own units, and resume clears an off rule that can be cleared", (t) => {
  const h = home(t, { intake: `[ "$1" = resume ] || [ "$2" != --sentry ]`, status: "echo 'OFF: nothing accepted'" });
  for (const action of ["pause", "run", "resume"]) assert.equal(h.run(["silk-intake", action]).status, 0);
  assert.deepEqual(h.calls(), [
    "--user disable --now silk-intake.timer", "--user start --no-block silk-intake.service",
    "intake on", "intake on --sentry", "intake resume --sentry", "--user enable --now silk-intake.timer",
  ]);
  const ended = h.run(["retro-loop", "resume"]);
  assert.equal(ended.status, 1);
  assert.match(ended.stderr, /off rule ended it/);
  assert.equal(h.run(["silk-intake", "delete"]).status, 1);
});
