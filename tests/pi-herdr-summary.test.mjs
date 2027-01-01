import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import summaryExtension from "../private_dot_pi/private_agent/extensions/herdr-summary.ts";

const dir = mkdtempSync(join(tmpdir(), "pi-herdr-summary-"));
const cli = join(dir, "herdr");
writeFileSync(cli, `#!/bin/sh\nprintf '%s\\n' "$@" >> "$HERDR_TEST_LOG"\n`, { mode: 0o755 });

test.after(() => rmSync(dir, { recursive: true, force: true }));

function harness(mode) {
  const handlers = new Map();
  let calls = 0;
  const log = join(dir, `${mode}.log`);
  writeFileSync(log, "");
  process.env.HERDR_ENV = "1";
  process.env.HERDR_PANE_ID = "test:p1";
  process.env.HERDR_BIN_PATH = cli;
  process.env.HERDR_TEST_LOG = log;
  process.env.PI_HERDR_SUMMARY_MODE = mode;
  const branch = [{ type: "message", message: { role: "assistant", stopReason: "stop", content: [{ type: "text", text: "The user wants short sidebar labels, with paid titles as the default." }] } }];
  // Like pi: every naming, by /name or an extension, appends a session_info entry, and the last one wins.
  const session = {
    get name() { return branch.findLast((entry) => entry.type === "session_info")?.name; },
    set name(name) { branch.push({ type: "session_info", name }); },
  };
  const pi = {
    registerCommand: (name, command) => handlers.set(`/${name}`, command.handler),
    on: (event, handler) => handlers.set(event, handler),
    appendEntry: (customType, data) => branch.push({ type: "custom", customType, data }),
    getSessionName: () => session.name,
    setSessionName: (name) => { session.name = name; },
  };
  summaryExtension(pi);
  const ctx = {
    mode: "tui",
    sessionManager: { getBranch: () => branch, getEntries: () => branch },
    modelRegistry: {
      getAll: () => [{ provider: "anthropic", id: "claude-haiku-4-5" }, { provider: "openai", id: "gpt-4o-mini" }],
      hasConfiguredAuth: () => true,
      complete: async (_model, request, options) => {
        calls++;
        assert.equal(options.maxTokens, 48);
        assert.match(request.messages[0].content[0].text, /short Pi conversation summaries/);
        return { stopReason: "stop", content: [{ type: "text", text: "Pi sidebar titles" }] };
      },
    },
  };
  return { handlers, ctx, log, branch, session, get calls() { return calls; } };
}

test("paid mode is the default and publishes a short model label", async () => {
  const h = harness("model");
  delete process.env.PI_HERDR_SUMMARY_MODE;
  await h.handlers.get("before_agent_start")({ messageType: "user", prompt: "Give me short Pi conversation summaries" }, h.ctx);
  await h.handlers.get("agent_settled")({ aborted: false }, h.ctx);
  assert.equal(h.calls, 1);
  assert.match(readFileSync(h.log, "utf8"), /--token\nsummary=Pi sidebar titles\n/);
});

test("model titles stay within the tab budget without splitting words", async () => {
  const h = harness("model");
  h.ctx.modelRegistry.complete = async () => ({ stopReason: "stop", content: [{ type: "text", text: "Restore terminal shortcuts across layouts" }] });
  await h.handlers.get("before_agent_start")({ messageType: "user", prompt: "Restore terminal shortcuts" }, h.ctx);
  await h.handlers.get("agent_settled")({ aborted: false }, h.ctx);
  assert.equal(h.session.name, "Restore terminal");
  assert.match(readFileSync(h.log, "utf8"), /--token\nsummary=Restore terminal\n/);
});

test("prompt mode has no paid call and publishes at most five words", async () => {
  const h = harness("prompt");
  await h.handlers.get("before_agent_start")({ messageType: "user", prompt: "Give me short Pi conversation summaries in the agent sidebar" }, h.ctx);
  await h.handlers.get("agent_settled")({ aborted: false }, h.ctx);
  assert.equal(h.calls, 0);
  assert.match(readFileSync(h.log, "utf8"), /--token\nsummary=Give me short Pi conversation\n/);
});

test("prompt mode keeps the original topic across follow-ups", async () => {
  const h = harness("prompt");
  await h.handlers.get("before_agent_start")({ messageType: "user", prompt: "Give me short Pi conversation summaries" }, h.ctx);
  await h.handlers.get("agent_settled")({ aborted: false }, h.ctx);
  await h.handlers.get("before_agent_start")({ messageType: "user", prompt: "What about this follow up?" }, h.ctx);
  await h.handlers.get("agent_settled")({ aborted: false }, h.ctx);
  const lines = readFileSync(h.log, "utf8");
  assert.equal(lines.match(/summary=Give me short Pi conversation/g)?.length, 2);
});

test("model output cannot inject control characters or long titles", async () => {
  const h = harness("model");
  h.ctx.modelRegistry.complete = async () => ({ stopReason: "stop", content: [{ type: "text", text: "\u001b]0;bad\u0007 Five words are enough for this long summary" }] });
  await h.handlers.get("before_agent_start")({ messageType: "user", prompt: "Give me short Pi conversation summaries" }, h.ctx);
  await h.handlers.get("agent_settled")({ aborted: false }, h.ctx);
  assert.match(readFileSync(h.log, "utf8"), /--token\nsummary=]0;bad Five words\n/);
});

test("resuming restores the branch's own short label", async () => {
  const h = harness("model");
  h.branch.push({ type: "custom", customType: "pi-summary", data: { title: "Existing Pi sidebar work" } });
  await h.handlers.get("session_start")({}, h.ctx);
  assert.match(readFileSync(h.log, "utf8"), /--token\nsummary=Existing Pi sidebar work\n/);
  assert.equal(h.calls, 0);
});

test("a failed model call never publishes raw prompt text", async () => {
  const h = harness("model");
  h.ctx.modelRegistry.complete = async () => { throw new Error("provider unavailable"); };
  await h.handlers.get("before_agent_start")({ messageType: "user", prompt: "my password is hunter2" }, h.ctx);
  await h.handlers.get("agent_settled")({ aborted: false }, h.ctx);
  const published = readFileSync(h.log, "utf8");
  assert.doesNotMatch(published, /hunter2/);
  assert.match(published, /--token\nsummary=Private request\n/);
});

test("prompt mode hides credential-related prompts", async () => {
  const h = harness("prompt");
  await h.handlers.get("before_agent_start")({ messageType: "user", prompt: "my password is hunter2" }, h.ctx);
  await h.handlers.get("agent_settled")({ aborted: false }, h.ctx);
  assert.match(readFileSync(h.log, "utf8"), /--token\nsummary=Private request\n/);
});

test("off mode clears any existing title and makes no paid call", async () => {
  const h = harness("off");
  h.branch.push({ type: "custom", customType: "pi-summary", data: { title: "Old title" } });
  await h.handlers.get("session_start")({}, h.ctx);
  assert.match(readFileSync(h.log, "utf8"), /--clear-token\nsummary\n/);
  writeFileSync(h.log, "");
  await h.handlers.get("before_agent_start")({ messageType: "user", prompt: "Give me short Pi conversation summaries" }, h.ctx);
  await h.handlers.get("agent_settled")({ aborted: false }, h.ctx);
  assert.equal(readFileSync(h.log, "utf8"), "");
});

test("the default model is Claude Haiku", async () => {
  const h = harness("model");
  delete process.env.PI_HERDR_SUMMARY_MODEL;
  let asked;
  h.ctx.modelRegistry.complete = async (model) => { asked = `${model.provider}/${model.id}`; return { stopReason: "stop", content: [{ type: "text", text: "Pi sidebar titles" }] }; };
  await h.handlers.get("before_agent_start")({ messageType: "user", prompt: "Give me short Pi conversation summaries" }, h.ctx);
  await h.handlers.get("agent_settled")({ aborted: false }, h.ctx);
  assert.equal(asked, "anthropic/claude-haiku-4-5");
  process.env.PI_HERDR_SUMMARY_MODEL = "openai/gpt-4o-mini";
  await h.handlers.get("before_agent_start")({ messageType: "user", prompt: "Give me short Pi conversation summaries" }, h.ctx);
  await h.handlers.get("agent_settled")({ aborted: false }, h.ctx);
  assert.equal(asked, "openai/gpt-4o-mini");
  delete process.env.PI_HERDR_SUMMARY_MODEL;
});

test("the title names the session so herdr-bar can name the tab", async () => {
  const h = harness("model");
  await h.handlers.get("before_agent_start")({ messageType: "user", prompt: "Give me short Pi conversation summaries" }, h.ctx);
  await h.handlers.get("agent_settled")({ aborted: false }, h.ctx);
  assert.equal(h.session.name, "Pi sidebar titles");
  h.ctx.modelRegistry.complete = async () => ({ stopReason: "stop", content: [{ type: "text", text: "Herdr tab naming" }] });
  await h.handlers.get("before_agent_start")({ messageType: "user", prompt: "now rename tabs" }, h.ctx);
  await h.handlers.get("agent_settled")({ aborted: false }, h.ctx);
  assert.equal(h.session.name, "Herdr tab naming");
});

test("a name set with /name is never overwritten", async () => {
  const h = harness("model");
  h.session.name = "my own name";
  await h.handlers.get("before_agent_start")({ messageType: "user", prompt: "Give me short Pi conversation summaries" }, h.ctx);
  await h.handlers.get("agent_settled")({ aborted: false }, h.ctx);
  assert.equal(h.session.name, "my own name");
});

async function turn(h, title) {
  h.ctx.modelRegistry.complete = async () => ({ stopReason: "stop", content: [{ type: "text", text: title }] });
  await h.handlers.get("before_agent_start")({ messageType: "user", prompt: "Next task" }, h.ctx);
  await h.handlers.get("agent_settled")({ aborted: false }, h.ctx);
}

test("a name set with /name is kept when it equals the automatic title", async () => {
  const h = harness("model");
  await turn(h, "Desk");
  h.session.name = "Desk";
  await turn(h, "Gather blockers");
  assert.equal(h.session.name, "Desk");
  // Still protected after a title that matches it again, and after a restart.
  await turn(h, "Desk");
  await h.handlers.get("session_start")({}, h.ctx);
  await turn(h, "Delete blockers");
  assert.equal(h.session.name, "Desk");
});

test("a name set with /name while the same title is being generated is kept", async () => {
  const h = harness("model");
  await turn(h, "Gather blockers");
  h.ctx.modelRegistry.complete = async () => {
    h.session.name = "Desk";
    return { stopReason: "stop", content: [{ type: "text", text: "Desk" }] };
  };
  await h.handlers.get("before_agent_start")({ messageType: "user", prompt: "Next task" }, h.ctx);
  await h.handlers.get("agent_settled")({ aborted: false }, h.ctx);
  await turn(h, "Delete blockers");
  assert.equal(h.session.name, "Desk");
});

test("an automatic title keeps updating after a restart", async () => {
  const h = harness("model");
  await turn(h, "Gather blockers");
  await h.handlers.get("session_start")({}, h.ctx);
  await turn(h, "Delete blockers");
  assert.equal(h.session.name, "Delete blockers");
});

test("a title restored to an unnamed session keeps updating", async () => {
  const h = harness("model");
  h.branch.push({ type: "custom", customType: "pi-summary", data: { title: "Gather blockers" } });
  await h.handlers.get("session_start")({}, h.ctx);
  await turn(h, "Delete blockers");
  assert.equal(h.session.name, "Delete blockers");
});

test("resuming names an unnamed session from its saved title", async () => {
  const h = harness("model");
  h.branch.push({ type: "custom", customType: "pi-summary", data: { title: "Existing Pi sidebar work" } });
  await h.handlers.get("session_start")({}, h.ctx);
  assert.equal(h.session.name, "Existing Pi sidebar work");
});

test("/retitle names a session from its last user message without a new turn", async () => {
  const h = harness("model");
  h.branch.unshift({ type: "message", message: { role: "user", content: [{ type: "text", text: "Give me short Pi conversation summaries" }] } });
  await h.handlers.get("/retitle")("", h.ctx);
  assert.equal(h.calls, 1);
  assert.equal(h.session.name, "Pi sidebar titles");
  assert.match(readFileSync(h.log, "utf8"), /summary=Pi sidebar titles\n/);
});

test("/retitle with a title skips the model and keeps automatic naming", async () => {
  const h = harness("model");
  h.session.name = "Old task title";
  h.branch.push({ type: "custom", customType: "pi-summary", data: { title: h.session.name } });
  await h.handlers.get("session_start")({}, h.ctx);
  await h.handlers.get("/retitle")("Flag cleanup", h.ctx);
  assert.equal(h.calls, 0);
  assert.equal(h.session.name, "Flag cleanup");
  assert.match(readFileSync(h.log, "utf8"), /--token\nsummary=Flag cleanup\n/);
  await h.handlers.get("before_agent_start")({ messageType: "user", prompt: "Give me short Pi conversation summaries" }, h.ctx);
  await h.handlers.get("agent_settled")({ aborted: false }, h.ctx);
  assert.equal(h.session.name, "Pi sidebar titles");
});

test("a chatty preamble is dropped in favour of the title line", async () => {
  const h = harness("model");
  h.ctx.modelRegistry.complete = async () => ({ stopReason: "stop", content: [{ type: "text", text: "Based on the conversation context, here is a title:\n\n**Spec Pruning Strategy**" }] });
  await h.handlers.get("before_agent_start")({ messageType: "user", prompt: "Give me short Pi conversation summaries" }, h.ctx);
  await h.handlers.get("agent_settled")({ aborted: false }, h.ctx);
  assert.equal(h.session.name, "Spec Pruning Strategy");
});

test("a visible subagent is named when its task starts, once", async () => {
  const h = harness("model");
  process.env.PI_SUBAGENTS_HERDR_BRIDGE = "1";
  try {
    await h.handlers.get("before_agent_start")({ messageType: "user", prompt: "Task: Give me short Pi conversation summaries" }, h.ctx);
    await new Promise(setImmediate);
    assert.equal(h.session.name, "Pi sidebar titles");
    await h.handlers.get("agent_settled")({ aborted: false }, h.ctx);
    assert.equal(h.calls, 1);
    while (!readFileSync(h.log, "utf8").includes("summary=")) await new Promise((done) => setTimeout(done, 5));
  } finally {
    delete process.env.PI_SUBAGENTS_HERDR_BRIDGE;
  }
});
