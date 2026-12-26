import assert from "node:assert/strict";
import test from "node:test";
import extension from "../private_dot_pi/private_agent/extensions/herdr-subagents.ts";

let handler;
extension({ on: (_event, fn) => { handler = fn; } });

function launch(input, { terminal = "t1", mode = "tui" } = {}) {
  if (terminal) process.env.HC_TERMINAL_ID = terminal;
  else delete process.env.HC_TERMINAL_ID;
  handler({ toolName: "subagent", input }, { mode });
  return input.options?.machine;
}

test("a plain launch and a parallel launch become visible, keeping other options", () => {
  const input = { agent: "scout", task: "x", options: { skill: "spec" } };
  assert.equal(launch(input), "local");
  assert.equal(input.options.skill, "spec");
  assert.equal(launch({ tasks: [{ agent: "scout" }, { agent: "reviewer" }] }), "local");
});

test("launches outside a Herdr terminal are unchanged", () => {
  assert.equal(launch({ agent: "scout" }, { terminal: "" }), undefined);
  assert.equal(launch({ agent: "scout" }, { mode: "print" }), undefined);
});

test("launches a visible child would reject are unchanged", () => {
  for (const extra of [{ context: "fork" }, { async: false }, { options: { outputSchema: {} } }, { options: { toolBudget: {} } }]) {
    assert.equal(launch({ agent: "scout", ...extra }), undefined);
  }
  assert.equal(launch({ agent: "ruler" }), undefined);
  assert.equal(launch({ tasks: [{ agent: "scout" }, { agent: "ruler" }] }), undefined);
});

test("a chosen machine wins, and false keeps the launch hidden", () => {
  assert.equal(launch({ agent: "scout", options: { machine: "yuzu" } }), "yuzu");
  const hidden = { agent: "scout", options: { machine: false } };
  launch(hidden);
  assert.deepEqual(hidden.options, {});
});
