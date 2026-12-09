import assert from "node:assert/strict";
import test from "node:test";
import { BUDGET_INSTRUCTIONS, createCompactionGuard } from "../private_dot_pi/private_agent/extensions/compaction-guard.ts";

const preparation = { firstKeptEntryId: "e9", tokensBefore: 230000 };
const result = { summary: "short", firstKeptEntryId: "e9", tokensBefore: 230000 };

function harness({ outcomes, thinking = "max" }) {
  const calls = [];
  const notes = [];
  const compact = async (...args) => {
    calls.push(args);
    const next = outcomes.shift();
    if (next instanceof Error) throw next;
    return next;
  };
  let handler;
  createCompactionGuard(compact)({
    on: (event, h) => event === "session_before_compact" && (handler = h),
    getThinkingLevel: () => thinking,
  });
  const ctx = {
    model: { provider: "anthropic", id: "claude-fable-5-2" },
    modelRegistry: { streamSimple: () => "stream" },
    ui: { notify: (text, level) => notes.push({ text, level }) },
  };
  const compactNow = (reason = "threshold", extra = {}) =>
    handler({ preparation, reason, signal: new AbortController().signal, ...extra }, ctx);
  return { calls, notes, compactNow };
}

test("runs pi's compact with the length budget and thinking capped at medium", async () => {
  const h = harness({ outcomes: [result] });
  assert.deepEqual(await h.compactNow(), { compaction: result });
  const [prep, model, , , instructions, , thinking, stream] = h.calls[0];
  assert.equal(prep, preparation);
  assert.equal(model.id, "claude-fable-5-2");
  assert.equal(instructions, BUDGET_INSTRUCTIONS);
  assert.equal(thinking, "medium");
  assert.equal(stream(), "stream");
});

test("keeps a lower thinking level and the user's /compact instructions", async () => {
  const h = harness({ outcomes: [result], thinking: "low" });
  await h.compactNow("manual", { customInstructions: "Focus on the CI work." });
  const [, , , , instructions, , thinking] = h.calls[0];
  assert.equal(instructions, `Focus on the CI work.\n\n${BUDGET_INSTRUCTIONS}`);
  assert.equal(thinking, "low");
});

test("after two failures in a row, threshold compaction is skipped without a model call", async () => {
  const capped = new Error("Summarization failed: generation hit the token cap and the summary is incomplete");
  const h = harness({ outcomes: [capped, capped] });
  assert.deepEqual(await h.compactNow(), { cancel: true });
  assert.deepEqual(await h.compactNow(), { cancel: true });
  assert.deepEqual(await h.compactNow(), { cancel: true });
  assert.deepEqual(await h.compactNow(), { cancel: true });
  assert.equal(h.calls.length, 2);
  assert.match(h.notes[1].text, /failed \(2 in a row\): Summarization failed: generation hit the token cap/);
  assert.match(h.notes[2].text, /skipped: it failed 2 times in a row/);
});

test("overflow and /compact still run after the failures, and a success re-arms threshold compaction", async () => {
  const h = harness({ outcomes: [new Error("a"), new Error("b"), result, result] });
  await h.compactNow();
  await h.compactNow();
  assert.deepEqual(await h.compactNow("overflow"), { compaction: result });
  assert.deepEqual(await h.compactNow(), { compaction: result });
  assert.equal(h.calls.length, 4);
});

test("an aborted compaction cancels without counting as a failure", async () => {
  const controller = new AbortController();
  controller.abort();
  const h = harness({ outcomes: [new Error("aborted"), new Error("aborted"), result] });
  await h.compactNow("threshold", { signal: controller.signal });
  await h.compactNow("threshold", { signal: controller.signal });
  assert.deepEqual(await h.compactNow(), { compaction: result });
  assert.equal(h.notes.length, 0);
});
