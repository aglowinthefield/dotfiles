import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { stripVTControlCharacters as plain } from "node:util";

// Use the installed Pi. Only the real tool row exercises padding and component reuse on Ctrl+O.
// PI_TEST_VERSION picks another installed release.
const install = join(homedir(), ".pi", "agent", "install");
const current = join(install, "current-version");
const modules = existsSync(current)
  ? join(install, "releases", process.env.PI_TEST_VERSION ?? readFileSync(current, "utf8").trim(), "node_modules")
  : execSync("npm root -g", { encoding: "utf8" }).trim();
const pi = await import(pathToFileURL(join(modules, "@earendil-works/pi-coding-agent/dist/index.js")));
const tui = await import(pathToFileURL(join(modules, "@earendil-works/pi-tui/dist/index.js")));
const { withBuiltInRenderers } = await import(pathToFileURL(join(modules, "@earendil-works/pi-coding-agent/dist/core/tools/renderers/index.js")));
const { createMcpToolRenderers } = await import(pathToFileURL(join(modules, "@earendil-works/pi-coding-agent/dist/extensions/mcp/tools.js")));
const path = join(import.meta.dirname, "../private_dot_pi/private_agent/extensions/compact-tool-rows.ts");
const { extensions, errors } = await pi.discoverAndLoadExtensions([path], import.meta.dirname, import.meta.dirname);
assert.deepEqual(errors, []);
const [resolve] = extensions[0].toolRenderers;
let codemode;
pi.createCodemodeExtension()({ on() {}, registerTool(tool) { codemode = tool; } });
pi.initTheme("dark");
const { KEYBINDINGS } = await import(pathToFileURL(join(modules, "@earendil-works/pi-coding-agent/dist/core/keybindings.js")));
tui.setKeybindings(new tui.KeybindingsManager(KEYBINDINGS));

const cwd = import.meta.dirname;
const stockTool = name => name === "codemode" ? codemode
  : name.startsWith("mcp__") ? createMcpToolRenderers("notes/search")
  : withBuiltInRenderers(name, undefined);
const make = (name, args, tool) => new pi.ToolExecutionComponent(name, "id", args, {}, tool, { requestRender() {} }, cwd);
const row = (name, args) => make(name, args, resolve(name, () => stockTool(name)));
const stock = (name, args) => make(name, args, stockTool(name));
const text = (value, more) => ({ content: [{ type: "text", text: value }], durationMs: 350, ...more });
const lines = (r, width = 100) => r.render(width).map(line => plain(line).trim()).filter(Boolean);
const output = "output\n".repeat(100);
const read = { name: "read", args: '{"path":"notes.md"}', status: "ok" };
const nested = calls => text(output, { details: { calls } });

const cases = [
  ["bash", { command: "\nnpm test\necho second" }, text(output), /^✓ bash  npm test  350ms  ctrl\+o to expand$/],
  ["read", { path: join(cwd, "notes.md"), offset: 5, limit: 10 }, text(output), /^✓ read  notes\.md:5-14  350ms/],
  ["edit", { path: "a.ts", edits: [{ oldText: "x", newText: "y" }] }, text("ok", { details: { diff: " 1 a\n-2 x\n+2 y\n+3 z" } }), /^✓ edit  a\.ts  \+2 -1  350ms/],
  ["write", { path: "a.ts", content: "one\ntwo\n" }, text("ok"), /^✓ write  a\.ts  2 lines  350ms/],
  ["grep", { pattern: "needle", path: "src" }, text(output), /^✓ grep  needle in src  350ms/],
  ["find", { pattern: "*.ts" }, text(output), /^✓ find  \*\.ts  350ms/],
  ["mcp__notes__search", { query: "cats", limit: 3 }, text(output), /^✓ notes\/search  query=cats limit=3  350ms/],
  ["codemode", { code: "return 42" }, nested([read, read]), /^✓ codemode  read ×2  350ms/],
  ["not_installed_any_more", { a: 1 }, text(output), /^✓ not_installed_any_more  a=1  350ms/],
];

for (const [name, args, result, expected] of cases) {
  test(`${name} is one line, and expands to exactly Pi's own row`, () => {
    const r = row(name, args);
    const own = stock(name, args);
    r.updateResult(result);
    own.updateResult(result);
    own.setExpanded(true);
    const [compact, ...more] = lines(r);
    assert.match(compact, expected);
    assert.deepEqual(more, []);
    for (let i = 0; i < 2; i++) {
      r.setExpanded(true);
      assert.deepEqual(r.render(80), own.render(80));
      r.setExpanded(false);
      assert.deepEqual(lines(r), [compact]);
    }
  });
}

test("a long call fits any pane and keeps its time, key and file name", () => {
  const bash = row("bash", { command: `echo ${"猫 long ".repeat(50)}` });
  const file = row("read", { path: `/srv/${"deep/".repeat(40)}notes.md` });
  for (const r of [bash, file]) {
    r.updateResult(text(output));
    for (const width of [1, 5, 18, 24, 40, 80, 200]) {
      const rendered = r.render(width);
      assert.equal(rendered.length, 2, "one spacer and one row");
      assert.equal(tui.visibleWidth(rendered[1]), width);
    }
    assert.match(lines(r, 60)[0], /350ms  ctrl\+o to expand$/);
    assert.match(lines(r, 34)[0], /350ms$/, "a narrow pane drops the key first");
  }
  assert.match(lines(file, 60)[0], /\.\.\.\S*notes\.md  350ms/);
});

test("a running call shows its elapsed time, stops ticking when done, and expands mid-run", t => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout", "setInterval"] });
  const r = row("bash", { command: "sleep 9" });
  assert.match(lines(r)[0], /^… bash  sleep 9/);
  r.setArgsComplete();
  r.markExecutionStarted();
  r.updateResult({ content: [{ type: "text", text: "so far" }] }, true);
  lines(r);
  for (let i = 0; i < 3; i++) { t.mock.timers.tick(1000); lines(r); }
  assert.match(lines(r)[0], /^… bash  sleep 9  3\.0s/);
  r.setExpanded(true);
  assert.match(lines(r).join("\n"), /so far.*Elapsed 3\.0s/s);
  r.setExpanded(false);
  r.updateResult(text("done", { durationMs: 65_000 }));
  const [line] = lines(r);
  assert.match(line, /^✓ bash  sleep 9  1m 5s/);
  let updates = 0;
  const { updateDisplay } = r;
  r.updateDisplay = () => { updates++; updateDisplay.call(r); };
  t.mock.timers.tick(5000);
  assert.ok(updates <= 1, "only a timer that was already set may still fire");
  t.mock.timers.tick(5000);
  assert.ok(updates <= 1);
});

test("a failed call is one line with the useful part of the error", () => {
  for (const [name, args, message, expected] of [
    ["bash", { command: "npm test" }, "> app@1.0.0 test\n\nError: boom\n  at x\n\nCommand exited with code 1", /^✗ bash  npm test  Error: boom  350ms/],
    ["bash", { command: "false" }, "(no output)\n\nCommand exited with code 1", /^✗ bash  false  Command exited with code 1/],
    ["read", { path: "gone.md" }, "ENOENT: no such file", /^✗ read  gone\.md  ENOENT: no such file/],
    ["codemode", { code: "" }, "early output\nScript error:\nBad input\nstack", /^✗ codemode  Bad input/],
  ]) {
    const r = row(name, args);
    r.updateResult(text(message, { isError: true }));
    assert.equal(lines(r).length, 1);
    assert.match(lines(r)[0], expected);
  }
  for (const status of ["error", "cancelled"]) {
    const r = row("codemode", { code: "" });
    r.updateResult(nested([{ ...read, status, error: "Access denied" }, read]));
    assert.match(lines(r)[0], /^[✗⊘] codemode  read: Access denied/);
  }
  const r = row("intercom", { action: "send" });
  r.updateResult(text("Not delivered", { details: { delivered: false } }));
  assert.match(lines(r)[0], /^✗ intercom .*Not delivered/);
});

test("rows use Pi's pending, success and error backgrounds, also around an ellipsis", () => {
  const args = { command: "echo ".repeat(40) };
  const r = row("bash", args);
  const own = stock("bash", args);
  for (const [result, partial] of [[text("x"), true], [text("x"), false], [text("x", { isError: true }), false]]) {
    r.updateResult(result, partial);
    own.updateResult(result, partial);
    const [background] = own.render(80)[1].match(/^\x1b\[48;[\d;]+m/);
    const line = r.render(60)[1];
    assert.ok(line.startsWith(background));
    for (const [reset] of line.matchAll(/\x1b\[0m(?:\x1b\[48;[\d;]+m)?/g)) assert.equal(reset, "\x1b[0m" + background);
  }
});

test("an image from read still shows, once, collapsed and expanded", t => {
  tui.setCapabilities({ ...tui.getCapabilities(), images: "kitty" });
  t.after(() => tui.resetCapabilitiesCache());
  const data = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
  const r = row("read", { path: "cat.png" });
  r.updateResult({ content: [{ type: "text", text: "Read image file" }, { type: "image", data, mimeType: "image/png" }], durationMs: 5 });
  for (const expanded of [false, true]) {
    r.setExpanded(expanded);
    assert.equal(r.render(80).join("\n").split("\x1b_G").length - 1, 1);
  }
});

test("progress rows and HTML export keep Pi's own view", async () => {
  for (const name of ["subagent", "subagent_wait", "job_progress"]) assert.equal(resolve(name, () => codemode), codemode);
  const { createToolHtmlRenderer } = await import(pathToFileURL(join(modules, "@earendil-works/pi-coding-agent/dist/core/export-html/tool-renderer.js")));
  const [ours, own] = [name => resolve(name, () => stockTool(name)), stockTool].map(getToolRenderers => {
    const html = createToolHtmlRenderer({ getToolRenderers, theme: globalThis[Symbol.for("@earendil-works/pi-coding-agent:theme")], cwd });
    return [html.renderCall("id", "grep", { pattern: "needle" }), html.renderResult("id", "grep", [{ type: "text", text: output }], undefined, false)];
  });
  assert.ok(own[1].expanded.includes("output"));
  assert.deepEqual(ours, own);
});
