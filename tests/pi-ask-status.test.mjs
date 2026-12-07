import assert from "node:assert/strict";
import test from "node:test";
import askStatus, { askIn } from "../private_dot_pi/private_agent/extensions/ask-status.ts";

function harness(mode = "tui") {
  const handlers = new Map();
  const shown = [];
  const listeners = new Map();
  const statuses = [];
  const pi = {
    on: (event, handler) => handlers.set(event, handler),
    events: { on: (event, handler) => listeners.set(event, handler) },
    getSessionName: () => "my session",
  };
  askStatus(pi);
  const ctx = {
    mode,
    hasUI: true,
    ui: {
      custom(factory, options) {
        const entry = { options, closed: false };
        let hidden = false;
        options.onHandle({ setHidden: (h) => { hidden = h; } });
        const component = factory({}, {}, {}, () => { entry.closed = true; });
        entry.hidden = hidden;
        entry.lines = component.render(80);
        shown.push(entry);
        return new Promise(() => {});
      },
      setWidget(_key, factory) {
        assert.deepEqual(factory({ terminal: { setProgramStatus: (s) => statuses.push(s) } }, {}).render(80), []);
      },
    },
  };
  const emit = (event, data) => listeners.get(event)(data);
  const end = (text, extra = {}) =>
    handlers.get("agent_end")({ messages: [{ role: "user", content: [] }, { role: "assistant", stopReason: "stop", content: [{ type: "text", text }], ...extra }] }, ctx);
  const settle = (aborted = false) => handlers.get("agent_settled")({ aborted }, ctx);
  const start = () => handlers.get("agent_start")({}, ctx);
  handlers.get("session_start")({}, ctx);
  return { shown, end, settle, start, emit, statuses };
}

test("a reply that asks reports blocked with the asking line", () => {
  const h = harness();
  h.end("Done the work.\n\n**Decision:** keep both columns? [[Decision]] I'd keep them. **Next:** a dry run.");
  h.settle();
  assert.equal(h.shown.length, 1);
  const { options, hidden, lines } = h.shown[0];
  assert.deepEqual(options.blocked, { kind: "question", message: "Decision: keep both columns? I'd keep them. Next: a dry run." });
  assert.equal(options.overlay, true);
  assert.equal(options.overlayOptions.nonCapturing, true);
  assert.equal(hidden, true);
  assert.deepEqual(lines, []);
});

test("the next run clears the ask", () => {
  const h = harness();
  h.end("├── **Sign in:** [[Needs you]] **Do:** open the dashboard.");
  h.settle();
  h.start();
  assert.equal(h.shown[0].closed, true);
});

test("replies without an ask, aborted runs and errors stay done", () => {
  for (const [text, aborted, extra] of [
    ["All landed. [[Done]] **See:** main.", false, {}],
    ["Use `[[Needs you]]` for asks.\n```\n[[Decision]]\n```", false, {}],
    ["**Decision:** which? [[Decision]]", true, {}],
    ["**Decision:** which? [[Decision]]", false, { stopReason: "error" }],
  ]) {
    const h = harness();
    h.end(text, extra);
    h.settle(aborted);
    assert.equal(h.shown.length, 0, text);
  }
});

test("headless sessions never report", () => {
  const h = harness("rpc");
  h.end("[[Needs you]] **Do:** sign in.");
  h.settle();
  assert.equal(h.shown.length, 0);
});

test("pill detail and a bare pill line still read as an ask", () => {
  assert.equal(askIn("Scoreboard [[Done 6]] [[Needs you 1]]"), "Scoreboard");
  assert.equal(askIn("[[Decision]]"), "Waiting for you");
});

test("background subagents keep an idle pi reported as working, an ask wins", () => {
  const h = harness();
  h.start();
  h.emit("subagent:async-started", { id: "a" });
  assert.deepEqual(h.statuses, [], "pi reports its own run");
  h.end("Started the build.");
  h.settle();
  h.emit("subagent:async-started", { id: "b" });
  h.emit("subagent:async-complete", { runId: "a" });
  h.emit("subagent:process-terminal", { runId: "b" });
  assert.deepEqual(h.statuses.map((s) => `${s.state}: ${s.message}`), [
    "working: 1 subagent running",
    "working: 2 subagents running",
    "working: 1 subagent running",
    "done: my session",
  ]);

  const asking = harness();
  asking.emit("subagent:async-started", { id: "a" });
  asking.end("Ship it? [[Decision]] yes. **Next:** push.");
  asking.settle();
  asking.emit("subagent:async-complete", { id: "a" });
  assert.equal(asking.shown.length, 1);
  assert.deepEqual(asking.statuses.map((s) => s.state), ["working"], "only before the ask opened");
});
