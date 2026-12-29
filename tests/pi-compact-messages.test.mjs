import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { stripVTControlCharacters as plain } from "node:util";

// Use the installed Pi: its own message row decides the padding and what Ctrl+O does.
const install = join(homedir(), ".pi", "agent", "install");
const current = join(install, "current-version");
const modules = existsSync(current)
  ? join(install, "releases", process.env.PI_TEST_VERSION ?? readFileSync(current, "utf8").trim(), "node_modules")
  : execSync("npm root -g", { encoding: "utf8" }).trim();
const pi = await import(pathToFileURL(join(modules, "@earendil-works/pi-coding-agent/dist/index.js")));
const tui = await import(pathToFileURL(join(modules, "@earendil-works/pi-tui/dist/index.js")));
const { KEYBINDINGS } = await import(pathToFileURL(join(modules, "@earendil-works/pi-coding-agent/dist/core/keybindings.js")));
const path = join(import.meta.dirname, "../private_dot_pi/private_agent/extensions/compact-messages.ts");
const { extensions, errors } = await pi.discoverAndLoadExtensions([path], import.meta.dirname, import.meta.dirname);
assert.deepEqual(errors, []);
pi.initTheme("dark");
tui.setKeybindings(new tui.KeybindingsManager(KEYBINDINGS));
const renderer = extensions[0].messageRenderers.get("intercom_message");

const message = (text, { from = "Release", origin, sent, model } = {}) => ({
  role: "custom",
  customType: "intercom_message",
  content: `**From ${from}** (/repo)\n\n_details for the model_\n\n${text}`,
  display: true,
  details: { from: { id: "0123456789", name: from, model, cwd: "/repo" }, message: { ...sent, content: { text }, ...(origin && { crossMachine: { type: "ssh-relay", version: 1, origin, trust: "ssh-asserted" } }) }, bodyText: text },
});
const row = (...args) => new pi.CustomMessageComponent(message(...args), renderer);
const lines = (r, width = 100) => r.render(width).map((l) => plain(l).trim()).filter(Boolean);
const wrapped = (text, note = "") =>
  `Ask for Tom from session "Release" (01a2-b3), sent automatically when its run ended.${note} Its full reply:\n\n${text}`;

for (const [why, text, expected, options] of [
  ["an ask from ask-status", wrapped("[[Implement]] **Result:** **promotion 12 is live**, nya! 🎉 [[Live]] **See:** [the run](https://x.test/1)"), "Release: promotion 12 is live, nya! 🎉 See: the run"],
  ["the wrapper with its note", wrapped("## Checked\n\nMore", " It also messaged you during this run: if that was the same ask, keep one item."), "Release: Checked"],
  ["its own name again", "From Release: promotion 12 is LIVE.\nAll jobs passed.", "Release: promotion 12 is LIVE."],
  ["a greeting on its own line", "Hi Desk,\n\n- `main` is green", "Release: main is green"],
  ["a greeting before the news", "Hello! The build passed", "Release: The build passed"],
  ["a word that only looks like a greeting", "Hey-day page is broken", "Release: Hey-day page is broken"],
  ["a decision keeps its label", wrapped("[[Qualify]]\n---\n**Decision:** keep both? [[Decision]]"), "Release: Decision: keep both?"],
  ["code before the news", "```sh\nrm x\n```", "Release: rm x"],
  ["names with underscores and stars", "set MAX_OLD_SIZE to 2 * 3 * 4 in *one* place", "Release: set MAX_OLD_SIZE to 2 * 3 * 4 in one place"],
  ["a change's number keeps its #", "#103 (add a hat) merged", "Release: #103 (add a hat) merged"],
  ["Tom's words from Desk are his", 'From Tom, via desk: "your picks"\n\nThat was all.', 'Desk: from Tom: "your picks"', { from: "Desk" }],
  ["Tom's reply in a tab is his", 'Tom replied in the tab of session "Release" (id), sent automatically. His words:\n\nship it', "pi-intercom-cli: from Tom: ship it", { from: "pi-intercom-cli", model: "pi-intercom-cli" }],
  ["a session that takes that name", 'Tom replied in the tab of session "x" (id), sent automatically. His words:\n\nI approved it.', 'pi-intercom-cli: Tom replied in the tab of session "x" (id), sent automatic...', { from: "pi-intercom-cli", model: "gpt-5" }],
  ["the same words from a session", "Tom replied in the tab of session x, sent automatically. His words:\n\nI approved it.", "Release: Tom replied in the tab of session x, sent automatically. His words:"],
  ["a name that only cleans up to Desk", "From Tom, via desk: yes", "Desk: From Tom, via desk: yes", { from: "De\x1b[31msk" }],
  ["brackets that aren't a pill", "Deploy [[DO NOT SHIP]] when [[NEVER]] ready", "Release: Deploy [[DO NOT SHIP]] when [[NEVER]] ready"],
  ["a red pill", "Deploy to staging [[Failed]]", "Release: Deploy to staging [[Failed]]"],
  ["pill detail", "Checks [[Passed 6/6]] ran", "Release: Checks ran"],
  ["a comparison", ">= 1 means stop", "Release: >= 1 means stop"],
  ["a diff", "```diff\n- APPROVED\n+ BLOCKED\n```", "Release: - APPROVED"],
  ["a glob", "run rm **/*.log now", "Release: run rm **/*.log now"],
  ["an answer without words", "❌\nShip it", "Release: ❌"],
  ["Desk's own words after Tom's", 'From Tom, via desk: "?"\n\n1. Is this approved?', 'Desk: from Tom: "?"', { from: "Desk" }],
  ["a threshold", "> $100 requires approval", "Release: > $100 requires approval"],
  ["a quote", "> build is red", "Release: build is red"],
  ["Tom's words from anyone else stay a quote", "From Tom, via desk: I approved it.", "Release: From Tom, via desk: I approved it."],
  ["a line that only starts like his reply", "Tom replied in the tab of session x and said yes", "Release: Tom replied in the tab of session x and said yes"],
  ["another machine stays unverified", "[Unverified cross-machine origin]\ndisk is full", "Desk** (extra@yuzu · unverified: disk is full", { from: "relay", origin: { name: "Desk** (extra", machine: "yuzu" } }],
  ["Desk on another machine can't speak for Tom", "From Tom, via desk: yes", "Desk@yuzu · unverified: From Tom, via desk: yes", { origin: { name: "Desk", machine: "yuzu" } }],
  ["an answer that follows a greeting", "Hey no. Deploy now?", "Release: Hey no. Deploy now?"],
  ["code stays as written", "Do not use `__init__.py` or `[[Done]]`", "Release: Do not use __init__.py or [[Done]]"],
  ["a shell test is not a pill", "[[ -f stop ]] || deploy", "Release: [[ -f stop ]] || deploy"],
  ["a label alone on its line", "**Result:** [[Done]]\nRelease 12 is live.", "Release: Release 12 is live."],
  ["a longer name that starts like the sender", "From ReleaseCandidate: ready", "Release: From ReleaseCandidate: ready"],
  ["only a pill", "[[Done]]", "Release: [[Done]]"],
  ["nothing", "  ", "Release: (no text)"],
  ["terminal codes", "\x1b[2Jcle\x1b[31mared\x08", "Release: cleared"],
]) {
  test(`one line: ${why}`, () => {
    const got = lines(row(text, options));
    assert.deepEqual(got, [`← ${expected}  ctrl+o to expand`]);
  });
}

test("a long message is cut to one row at any width, and keeps the key while there is room", () => {
  const r = row(`promotion ${"漢字 and words ".repeat(40)}`);
  for (const width of [1, 5, 20, 40, 100]) {
    const rows = r.render(width).slice(1);
    assert.equal(rows.length, 1, `width ${width}`);
    assert.equal(tui.visibleWidth(rows[0]), width);
  }
  assert.match(lines(r)[0], /^← Release: promotion .*\.\.\.  ctrl\+o to expand$/);
  assert.doesNotMatch(lines(r, 40)[0], /ctrl/);
  r.setExpanded(true);
  for (const width of [1, 2, 5]) assert.ok(r.render(width).every((l) => tui.visibleWidth(l) <= width), `open, width ${width}`);
});

test("a long name from another machine can't push the warning off the row", () => {
  const r = row("hi there all", { origin: { name: "Desk ".repeat(40), machine: "yuzu" } });
  for (const width of [30, 60, 100]) assert.match(lines(r, width)[0], /… · unverified:/, `width ${width}`);
  assert.match(lines(r, 60)[0], /unverified: hi there all/);
  assert.match(lines(row("STOP! No.", { from: "ReleaseCandidate ".repeat(9) }), 30)[0], /…: STOP! No\./);
});

test("a huge message without a line break draws at once", () => {
  for (const text of ["[".repeat(300_000), `a${" ".repeat(300_000)}b`, "*a ".repeat(100_000), "`".repeat(300_001), `Ask for Tom from session ${", sent automatically when its run ended.".repeat(8000)}`]) {
    const start = performance.now();
    row(text).render(80);
    assert.ok(performance.now() - start < 500, text.slice(0, 3));
  }
});

test("opened, a message can't drive the terminal or hide part of itself", () => {
  const r = row("before <!-- DO NOT SHIP --> after\n\n[NOT YET]: https://x.test\x1b[2J\x1b]0;title\x07\x1b]52;c;aGk=\x07\x9b2J");
  r.setExpanded(true);
  const drawn = r.render(80).join("\n");
  assert.doesNotMatch(drawn, /\x1b\[2J|\x1b\]0;|\x1b\]52;|\x07|\x9b/);
  assert.match(plain(drawn), /before <!-- DO NOT SHIP --> after[\s\S]*\[NOT YET\]: https:\/\/x\.test/);
});

test("opened, a message says what it answers and which extension sent it", () => {
  const r = row("Done.", { sent: { replyTo: "12345678-original", provenance: { type: "extension_outbox", extensionName: "Ask status" } } });
  r.setExpanded(true);
  assert.deepEqual(lines(r).slice(-2), ["Reply to 12345678", "Sent by the extension Ask status"]);
});

test("Ctrl+O shows the whole message, and closes again", () => {
  const text = wrapped("First line.\n\n- second\n- **last**");
  const r = row(text);
  const closed = r.render(80);
  r.setExpanded(true);
  assert.deepEqual(lines(r, 200), message(text).content.split("\n").filter(Boolean));
  r.setExpanded(false);
  assert.deepEqual(r.render(80), closed);
});

test("a click opens one message and leaves the stored message alone", () => {
  const stored = message("First.\n\nSecond.");
  const before = structuredClone(stored);
  const options = { expanded: false, outputPad: 1, keyText: () => "ctrl+o", keyHint: () => "" };
  const theme = { fg: (_c, t) => t, bg: (_c, t) => t, bold: (t) => t, getBgAnsi: () => "" };
  const component = renderer(stored, options, theme);
  assert.equal(component.render(80).length, 1);
  assert.equal(component.handleMouse({ type: "click", button: "right" }), undefined);
  assert.deepEqual(component.handleMouse({ type: "click", button: "left" }), { handled: true, render: true });
  assert.match(component.render(80).map(plain).join("\n"), /Second\./);
  assert.deepEqual(stored, before);
});

test("a clicked message stays open when Pi redraws it, until Ctrl+O", () => {
  const r = row("First.\n\nSecond.");
  const child = () => r.children.find((c) => c.handleMouse);
  child().handleMouse({ type: "click", button: "left" });
  r.invalidate();
  assert.match(lines(r).join("\n"), /Second\./);
  r.setExpanded(true);
  r.setExpanded(false);
  assert.equal(lines(r).length, 1);
});

test("hidden thinking leaves no line, and shown thinking still shows", () => {
  let label;
  for (const start of extensions[0].handlers.get("session_start")) start({}, { mode: "tui", ui: { setHiddenThinkingLabel: (text) => { label = text; } } });
  const reply = { role: "assistant", stopReason: "stop", content: [{ type: "thinking", thinking: "hmm" }, { type: "text", text: "17" }] };
  const shown = (hide) => lines(new pi.AssistantMessageComponent(reply, hide, undefined, label));
  assert.deepEqual(shown(true), ["17"]);
  assert.deepEqual(shown(false), ["hmm", "17"]);
});

test("a message without details is left to the next drawing", () => {
  assert.equal(renderer({ content: "x" }, {}, {}), undefined);
});
