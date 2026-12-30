import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, sep } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";

// Use the installed Pi, which supplies the extension's imports.
const install = join(homedir(), ".pi", "agent", "install");
const current = join(install, "current-version");
const modules = existsSync(current)
  ? join(install, "releases", process.env.PI_TEST_VERSION ?? readFileSync(current, "utf8").trim(), "node_modules")
  : execSync("npm root -g", { encoding: "utf8" }).trim();

// A default model of our own, so the test doesn't depend on this machine's settings.
const root = mkdtempSync(join(tmpdir(), "pi-footer-"));
process.env.PI_CODING_AGENT_DIR = root;
writeFileSync(join(root, "settings.json"), JSON.stringify({ defaultModel: "opus" }));
test.after(() => rmSync(root, { recursive: true, force: true }));

const pi = await import(pathToFileURL(join(modules, "@earendil-works/pi-coding-agent/dist/index.js")));
const { visibleWidth } = await import(pathToFileURL(join(modules, "@earendil-works/pi-tui/dist/index.js")));
const path = join(import.meta.dirname, "../private_dot_pi/private_agent/extensions/footer.ts");
const { extensions, errors } = await pi.discoverAndLoadExtensions([path], root, root);
assert.deepEqual(errors, []);

const repo = join(root, "garden");
const worktree = join(repo, ".worktrees", "fix");
mkdirSync(join(repo, ".git"), { recursive: true });
mkdirSync(join(repo, "src"));
mkdirSync(worktree, { recursive: true });
writeFileSync(join(worktree, ".git"), `gitdir: ${repo}/.git/worktrees/fix\n`);

function footer({ cwd = repo, session = "Desk", branch = "main", model = "opus", percent = 9, statuses = [] } = {}) {
  const state = { leaf: "a", percent, reads: 0 };
  let factory;
  const ctx = {
    mode: "tui",
    cwd,
    model: { provider: "p", id: model },
    sessionManager: { getLeafId: () => state.leaf, getSessionName: () => session },
    getContextUsage: () => (state.reads++, { percent: state.percent }),
    ui: { setFooter: (f) => { factory = f; } },
  };
  for (const start of extensions[0].handlers.get("session_start")) start({}, ctx);
  const theme = { fg: (color, text) => { state.colors?.push([color, text]); return text; } };
  const data = { getGitBranch: () => branch, onBranchChange: () => () => {}, getExtensionStatuses: () => new Map(statuses.map((s, i) => [String(i), s])) };
  const component = factory({ requestRender() {} }, theme, data);
  return { state, render: (width = 80) => component.render(width) };
}
const words = (line) => line.trim().split(/\s{2,}/);

test("a normal session shows its name, repo and context", () => {
  const lines = footer().render();
  assert.equal(lines.length, 1);
  assert.equal(lines[0].length, 80);
  assert.deepEqual(words(lines[0]), ["Desk", "garden", "▁ 9%"]);
});

test("another branch, another model and a filling context are named", () => {
  const f = footer({ branch: "fix-login", model: "sol", percent: 74 });
  assert.deepEqual(words(f.render()[0]), ["Desk", "garden", "fix-login", "sol", "▆ 74% context"]);
  for (const [percent, color] of [[70, "dim"], [74, "warning"], [95, "error"]]) {
    const g = footer({ percent });
    g.state.colors = [];
    g.render();
    assert.ok(g.state.colors.some(([c, text]) => c === color && text.includes(`${percent}%`)), `${percent}% is ${color}`);
  }
});

test("a subfolder and a linked worktree show the repo's name", () => {
  for (const cwd of [join(repo, "src"), worktree]) assert.equal(words(footer({ cwd, session: "" }).render()[0])[0], "garden");
});

test("outside a repo the path is shown from home", () => {
  assert.equal(words(footer({ cwd: join(homedir(), "no-such-folder"), session: "" }).render()[0])[0], `~${sep}no-such-folder`);
});

test("no width overflows, and the percentage is the last thing to go", () => {
  const f = footer({ session: "A long session name 日本語", branch: "fix-login", model: "sol", percent: 100, statuses: ["cascade exhausted | no eligible target"] });
  for (let width = 1; width <= 120; width++) {
    const lines = f.render(width);
    for (const line of lines) assert.ok(visibleWidth(line) <= width, `${width}: ${line}`);
    if (width >= 8) assert.match(lines[0], /100%/);
  }
});

test("routine notices are hidden and account switches are shown", () => {
  const routine = ["Impression: 32 memories in this session", "chain:c | starts claude -> opus"];
  assert.equal(footer({ statuses: routine }).render().length, 1);
  assert.equal(footer({ statuses: [...routine, "chain:c#2 | active openai"] }).render()[1], "chain:c#2 | active openai");
});

test("context is read again only when the session changes, and unknown shows as ?", () => {
  const f = footer();
  f.render(); f.render();
  assert.equal(f.state.reads, 1);
  f.state.leaf = "b";
  f.state.percent = null;
  assert.match(f.render()[0], /\?$/);
});
