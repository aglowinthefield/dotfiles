import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import cacheWarmingLog, { flushed, logPath } from "../private_dot_pi/private_agent/extensions/cache-warming-log.ts";

const dir = mkdtempSync(join(tmpdir(), "pi-cache-warming-log-"));
test.after(() => rmSync(dir, { recursive: true, force: true }));

function harness(ctxOverrides = {}) {
  const handlers = new Map();
  cacheWarmingLog({ on: (event, handler) => handlers.set(event, handler) });
  const ctx = {
    sessionManager: { getSessionId: () => "s1" },
    model: { provider: "anthropic", id: "claude-opus-4-5" },
    isIdle: () => true,
    ...ctxOverrides,
  };
  const decide = (event) => handlers.get("cache_warming_decision")({ type: "cache_warming_decision", ...event }, ctx);
  const settle = (aborted = false) => handlers.get("agent_settled")({ type: "agent_settled", aborted }, ctx);
  const shutdown = (reason = "quit") => handlers.get("session_shutdown")({ type: "session_shutdown", reason }, ctx);
  return { decide, settle, shutdown };
}

const lines = () => readFileSync(logPath(), "utf8").trim().split("\n").map((l) => JSON.parse(l));

test("each settle, decision and shutdown appends one line, in order, under XDG_STATE_HOME", async () => {
  process.env.XDG_STATE_HOME = join(dir, "state");
  const h = harness();
  h.settle();
  const result = h.decide({ action: "stop", continuationProbability: 0.12, warmCost: 0.03, missCost: 0.4 });
  await h.shutdown("quit");

  assert.deepEqual(result, { action: "stop" });
  assert.equal(logPath(), join(dir, "state", "pi", "cache-warming.jsonl"));
  const [settled, decision, shutdown] = lines();
  assert.equal(shutdown.event, "shutdown");
  assert.equal(shutdown.reason, "quit");
  assert.deepEqual({ ...settled, time: undefined }, { time: undefined, session: "s1", model: "anthropic/claude-opus-4-5", event: "settled", aborted: false });
  assert.deepEqual({ ...decision, time: undefined }, {
    time: undefined,
    session: "s1",
    model: "anthropic/claude-opus-4-5",
    event: "decision",
    action: "stop",
    continuationProbability: 0.12,
    warmCost: 0.03,
    missCost: 0.4,
    idle: true,
  });
  assert.ok(!Number.isNaN(Date.parse(decision.time)));
});

test("the event's action comes back unchanged", () => {
  process.env.XDG_STATE_HOME = join(dir, "state");
  const h = harness();
  for (const action of ["warm", "stop"]) {
    assert.deepEqual(h.decide({ action, continuationProbability: 0.9, warmCost: 0.01, missCost: 1 }), { action });
  }
});

test("a failed write or a broken context never throws", async () => {
  const blocker = join(dir, "not-a-dir");
  writeFileSync(blocker, "");
  process.env.XDG_STATE_HOME = blocker;
  const event = { action: "warm", continuationProbability: 0.5, warmCost: 0.01, missCost: 1 };

  assert.deepEqual(harness().decide(event), { action: "warm" });
  const broken = harness({ sessionManager: { getSessionId: () => { throw new Error("gone"); } }, model: undefined });
  assert.deepEqual(broken.decide(event), { action: "warm" });
  assert.doesNotThrow(() => broken.settle());
  await broken.shutdown();
  assert.equal(existsSync(logPath()), false);
});
