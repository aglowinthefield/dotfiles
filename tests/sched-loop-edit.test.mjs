import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const sched = fileURLToPath(new URL("../dot_local/bin/executable_sched", import.meta.url));
const hash = (text) => createHash("sha256").update(text).digest("hex");
const intakeSkill = "---\nname: intake\ndescription: Files cards\n---\nFile up to 8.\n", weekly = "# Weekly\nPropose 3.\n";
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
  // The timer's state is a file, so a test can see what an action left behind.
  put("active", "active\n");
  put("bin/systemctl", `#!/bin/bash
echo "$*" >>"$HOME/calls"
case "$*" in
  *cat*) printf '[Timer]\\nOnCalendar=daily\\nOnCalendar=\\nOnCalendar=*-*-* 03:30:00\\n' ;;
  *Description*) echo 'Files cards' ;;
  *ActiveState*) cat "$HOME/active" ;;
  *disable*) echo inactive >"$HOME/active" ;;
  *enable*) echo active >"$HOME/active" ;;
  *restart*) echo active >"$HOME/active"; [ ! -e "$HOME/refuse" ] || { echo failed >"$HOME/active"; rm "$HOME/refuse"; [ ! -e "$HOME/refuse-more" ] || mv "$HOME/refuse-more" "$HOME/refuse"; exit 1; } ;;
esac
`);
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
    show: (name) => JSON.parse(spawnSync("bash", [sched, "--loops", name], { env, encoding: "utf8" }).stdout),
    start: (args, input) => new Promise((done) => { const child = spawn("bash", [sched, "--loops", ...args], { env }); child.on("close", done); child.stdin.end(input); }),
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
  for (const [text, was, why] of [[next, "old", /changed since/], [" \n", hash(intakeSkill), /can't be empty/], ["File 5.\n", hash(intakeSkill), /---/], ["---\nname: intake\nFile 5.\n", hash(intakeSkill), /---/], ["---\nname: intake\nname: other\n---\nFile 5.\n", hash(intakeSkill), /---/], ["---\nname:\ndescription:\n---\nFile 5.\n", hash(intakeSkill), /---/]]) {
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
  // Work in progress in the checkout is neither published nor changed.
  h.put("garden/skills/draft", "x"); h.git("garden/skills", "add", "."); h.git("garden/skills", "commit", "-qm", "private");
  h.put(source, "half an edit");
  const mine = h.git("garden/skills", "rev-parse", "HEAD");
  assert.equal(h.run(["retro-loop", "save", hash(weekly)], next).status, 0);
  assert.equal(h.read(file), next);
  assert.equal(h.git("origin.git", "show", "main:skills/session-retro/references/weekly.md"), next.trim());
  assert.equal(h.git("origin.git", "diff", "--name-only", "main~1", "main"), "skills/session-retro/references/weekly.md");
  assert.deepEqual([h.git("garden/skills", "rev-parse", "HEAD"), h.read(source)], [mine, "half an edit"]);
  // As after a save that was cut off before the install.
  h.put(file, weekly);
  assert.match(h.run(["retro-loop", "save", hash(weekly)], "# Weekly\n").stderr, /on GitHub are different/);
});

test("commits that reach GitHub while a save is made are not undone by it", (t) => {
  const h = home(t), next = "# Weekly\nPropose 2.\n";
  // Someone pushes, and this repo fetches it, just before the save's commit is made.
  h.put("bin/git", `#!/bin/bash
PATH=\${PATH#*:}
if [[ " $* " == *" commit-tree "* && ! -e "$HOME/other" ]]; then
  git clone -q "$HOME/origin.git" "$HOME/other"; echo theirs >"$HOME/other/theirs"
  git -C "$HOME/other" add . && git -C "$HOME/other" commit -qm theirs && git -C "$HOME/other" push -q origin main
  git -C "$HOME/garden/skills" fetch -q origin main
fi
git "$@"
`);
  assert.match(h.run(["retro-loop", "save", hash(weekly)], next).stderr, /nothing was saved/);
  assert.equal(h.read(`${retro}/references/weekly.md`), weekly);
  assert.equal(h.run(["retro-loop", "save", hash(weekly)], next).status, 0);
  assert.equal(h.git("origin.git", "show", "main:theirs"), "theirs");
});

test("a push that lands and loses its answer still counts", (t) => {
  const h = home(t), next = "# Weekly\nPropose 2.\n";
  h.put("bin/git", `#!/bin/bash\nPATH=\${PATH#*:}\ngit "$@" || exit\n[[ " $* " != *" push "* ]]\n`);
  assert.equal(h.run(["retro-loop", "save", hash(weekly)], next).status, 0);
  assert.equal(h.read(`${retro}/references/weekly.md`), next);
});

test("of two saves of the same text at once, one is refused", async (t) => {
  const h = home(t), texts = ["5", "6"].map((n) => intakeSkill.replace("8", n));
  const codes = await Promise.all(texts.map((text) => h.start(["silk-intake", "save", hash(intakeSkill)], text)));
  assert.deepEqual([...codes].sort(), [0, 1]);
  assert.equal(h.read(`${silk}/SKILL.md`), texts[codes.indexOf(0)]);
});

test("a schedule is an override that goes away again, and a bad one changes nothing", (t) => {
  const h = home(t), file = ".config/systemd/user/retro-loop.timer.d/schedule.conf";
  for (const bad of ["nonsense", "daily\nOnBootSec=1"]) assert.equal(h.run(["retro-loop", "schedule", bad]).status, 1);
  assert.ok(!existsSync(h.at(file)));
  assert.equal(h.run(["retro-loop", "schedule", "Mon *-*-* 06:00:00"]).status, 0);
  assert.match(h.read(file), /\[Timer\]\nOnCalendar=\nOnCalendar=Mon \*-\*-\* 06:00:00\n$/);
  assert.deepEqual(h.calls().slice(-2), ["--user daemon-reload", "--user restart retro-loop.timer"]);
  const before = h.read(file);
  h.put(file, before + "RandomizedDelaySec=60\n");
  h.put("refuse", "");
  assert.match(h.run(["retro-loop", "schedule", "daily"]).stderr, /the old one is back/);
  assert.equal(h.read(file), before + "RandomizedDelaySec=60\n");
  assert.equal(h.read("active"), "active\n", "the timer runs again");
  h.put("refuse", ""); h.put("refuse-more", "");
  assert.match(h.run(["retro-loop", "schedule", "daily"]).stderr, /putting the old one back failed too/);
  assert.deepEqual(readdirSync(dirname(h.at(file))), ["schedule.conf"], "no temporary file is left");
  h.put("active", "inactive\n");
  assert.equal(h.run(["retro-loop", "schedule", ""]).status, 0);
  assert.equal(h.read("active"), "inactive\n", "a paused timer stays paused");
  assert.ok(!existsSync(h.at(file)));
});

test("pause and resume leave an off rule alone, and restart clears it", (t) => {
  const h = home(t, { intake: `[ "$1" != resume ] || touch "$HOME/on"\n[ "$2" != --sentry ] || [ -e "$HOME/on" ]` });
  assert.deepEqual([h.show("silk-intake").paused, h.show("silk-intake").stopped], [false, ["Sentry"]]);
  assert.equal(h.run(["silk-intake", "pause"]).status, 0);
  assert.equal(h.show("silk-intake").paused, true);
  assert.equal(h.run(["silk-intake", "resume"]).status, 0);
  assert.deepEqual([h.show("silk-intake").paused, h.show("silk-intake").stopped], [false, ["Sentry"]]);
  assert.equal(h.run(["silk-intake", "restart"]).status, 0);
  assert.deepEqual(h.show("silk-intake").stopped, []);
  assert.deepEqual(h.calls().filter((call) => call.includes("resume")), ["intake resume --sentry"]);
  assert.equal(h.run(["silk-intake", "run"]).status, 0);
  assert.equal(h.calls().at(-1), "--user start --no-block silk-intake.service");
  assert.equal(h.run(["silk-intake", "delete"]).status, 1);
});

test("a loop that ended, or whose gate is broken, can't be resumed or run", (t) => {
  for (const [status, why, stopped] of [["echo 'OFF: nothing accepted'", /off rule/, ["retro-loop"]], ["echo broken >&2; exit 1", /can't check its off rule/, []]]) {
    const h = home(t, { status });
    h.put("active", "inactive\n");
    assert.deepEqual(h.show("retro-loop").stopped, stopped);
    for (const action of ["resume", "run", "restart"]) {
      const r = h.run(["retro-loop", action]);
      assert.equal(r.status, 1);
      assert.match(r.stderr, action === "restart" ? /for good/ : why);
    }
    assert.ok(!h.calls().some((call) => /enable|start/.test(call)));
  }
});
