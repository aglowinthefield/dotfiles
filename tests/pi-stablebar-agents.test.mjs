import assert from "node:assert/strict";
import test from "node:test";
import stablebarAgents from "../private_dot_pi/private_agent/extensions/stablebar-agents.ts";

function harness(mode = "tui") {
  const handlers = new Map();
  const listeners = new Map();
  const sent = [];
  stablebarAgents(
    { on: (e, h) => handlers.set(e, h), events: { on: (e, h) => listeners.set(e, h) } },
    async (args) => { sent.push(args.slice(1)); },
  );
  const on = (event, data = {}) => handlers.get(event)(data, { mode, cwd: "/repo", sessionManager: { getSessionId: () => "abc-1234" } });
  on("session_start");
  return {
    on,
    emit: (event, data) => listeners.get(event)(data),
    start(prompt) { on("before_agent_start", { messageType: "user", prompt }); on("agent_start"); },
    finish(text, extra = {}, aborted = false) {
      on("agent_end", { messages: [{ role: "assistant", stopReason: "stop", content: [{ type: "text", text }], ...extra }] });
      on("agent_settled", { aborted });
    },
    async sent() { await new Promise(setImmediate); return sent.splice(0); },
  };
}

test("a run reports its prompt, then its reply without markup", async () => {
  const h = harness();
  h.start("\n--fix the bar\nmore");
  h.finish("[[Implement]] **Result:** fixed.\n\nDetails");
  assert.deepEqual(await h.sent(), [["Pi 1234", "working", "fix the bar"], ["Pi 1234", "done", "Result: fixed."]]);
});

test("asks and dialogs report waiting, errors report failed", async () => {
  const h = harness();
  h.start("go");
  h.on("ui_prompt_start");
  h.on("ui_prompt_end");
  h.finish("Pick one. [[Decision]]");
  h.finish("", { stopReason: "error", errorMessage: "rate limit" });
  assert.deepEqual((await h.sent()).map((s) => s.slice(1)), [["working", "go"], ["waiting"], ["working", "go"], ["waiting"], ["failed", "rate limit"]]);
});

test("done waits for background subagents", async () => {
  const h = harness();
  h.start("go");
  h.emit("subagent:async-started", { runId: "a" });
  h.finish("Started a scout.");
  assert.deepEqual((await h.sent()).map((s) => s[1]), ["working"]);
  h.emit("subagent:async-complete", { runId: "a" });
  assert.deepEqual((await h.sent()).map((s) => s[1]), ["done"]);
  h.on("before_agent_start", { messageType: "custom", message: {} });
  h.on("agent_start");
  assert.deepEqual(await h.sent(), [["Pi 1234", "working", "go"]]);
});

test("shutdown removes a session that ran; subagents never report", async () => {
  const h = harness();
  await h.on("session_shutdown");
  assert.deepEqual(await h.sent(), []);
  h.start("go");
  await h.on("session_shutdown");
  assert.deepEqual((await h.sent()).at(-1), ["Pi 1234", "ended"]);
  const child = harness("print");
  child.start("go");
  child.finish("ok");
  assert.deepEqual(await child.sent(), []);
});
