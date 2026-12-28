import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { stripVTControlCharacters as plain } from "node:util";

// Use the installed Pi. Only the real tool row exercises padding and component reuse on Ctrl+O.
const install = join(homedir(), ".pi", "agent", "install");
const current = join(install, "current-version");
const modules = existsSync(current)
  ? join(install, "releases", readFileSync(current, "utf8").trim(), "node_modules")
  : execSync("npm root -g", { encoding: "utf8" }).trim();
const pi = await import(pathToFileURL(join(modules, "@earendil-works/pi-coding-agent/dist/index.js")));
const path = join(import.meta.dirname, "../private_dot_pi/private_agent/extensions/compact-codemode.ts");
const { extensions, errors } = await pi.discoverAndLoadExtensions([path], import.meta.dirname, import.meta.dirname);
assert.deepEqual(errors, []);
const [resolve] = extensions[0].toolRenderers;
let original;
pi.createCodemodeExtension()({ on() {}, registerTool(tool) { original = tool; } });
pi.initTheme("dark");

function row(tool = resolve("codemode", () => original)) {
  return new pi.ToolExecutionComponent("codemode", "id", { code: "return 42" }, {}, tool, { requestRender() {} }, import.meta.dirname);
}

const read = { name: "read", args: '{"path":"notes.md"}', status: "ok" };
const result = { content: [{ type: "text", text: "output\n".repeat(100) }], details: { calls: [read, read] }, durationMs: 350 };
const lines = r => r.render(80).map(line => plain(line).trim()).filter(Boolean);

test("codemode folds a live run and keeps Pi's full view after repeated toggles", () => {
  const r = row();
  r.markExecutionStarted();
  assert.deepEqual(lines(r), ["… codemode"]);
  r.updateResult({ content: [], details: { calls: [{ ...read, status: "running" }] } }, true);
  assert.match(lines(r).join("\n"), /… codemode.*read/);
  r.setExpanded(true);
  r.setExpanded(false);
  r.updateResult(result);
  const compact = lines(r);
  assert.equal(r.render(24).length, 2, "one spacer and one row, even in a narrow pane");
  assert.equal(compact.length, 1);
  assert.match(compact[0], /read ×2/);
  assert.doesNotMatch(compact[0], /return 42|notes.md|output/);
  r.setExpanded(true);
  assert.match(lines(r).join("\n"), /return 42.*notes.md.*output/s);
  r.setExpanded(false);
  assert.deepEqual(lines(r), compact);
  assert.equal(resolve("bash", () => original), original);
});

test("compact and expanded rows use Pi's pending, success and error backgrounds", () => {
  const r = row();
  const stock = row(original);
  for (const [message, partial] of [[{ content: [] }, true], [result, false], [{ ...result, isError: true }, false]]) {
    stock.updateResult(message, partial);
    r.updateResult(message, partial);
    const title = stock.render(80).find(line => line.includes("codemode"));
    const [background] = title.match(/^\x1b\[48;[\d;]+m/);
    for (const expanded of [false, true]) {
      r.setExpanded(expanded);
      const body = r.render(80).slice(1);
      assert.ok(body.length && body.every(line => line.startsWith(background)));
      if (!expanded) {
        const [prefix] = r.render(18)[1].split("...");
        assert.ok(prefix.lastIndexOf(background) > prefix.lastIndexOf("\x1b[0m"), "the ellipsis keeps its background");
      }
    }
  }
});

test("replayed runs show script errors and failed or cancelled nested calls", () => {
  const r = row();
  r.updateResult({ isError: true, content: [{ type: "text", text: "early output\nScript error:\nBad input\nstack" }] });
  assert.match(lines(r).join("\n"), /^✗ codemode.*Bad input$/);
  for (const status of ["error", "cancelled"]) {
    r.updateResult({ ...result, details: { calls: [{ ...read, status, error: "Access denied" }, read] } });
    assert.match(lines(r).join("\n"), /^[✗⊘] codemode.*read: Access denied/);
  }
});
