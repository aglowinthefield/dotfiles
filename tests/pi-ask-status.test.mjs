import assert from "node:assert/strict";
import test from "node:test";
import askStatus, { askIn } from "../private_dot_pi/private_agent/extensions/ask-status.ts";

// A tab Desk opened has the first set and a subagent's tab the second. Running the tests there must not change them.
delete process.env.PI_ASK_HERE;
delete process.env.PI_SUBAGENTS_HERDR_BRIDGE;

// `desk` stands in for pi-intercom: the live sessions it lists and how it answers a send. Without it,
// pi-intercom isn't installed.
function harness(mode = "tui", { desk, name = "my session", file = "/s.jsonl" } = {}) {
  const handlers = new Map();
  const shown = [];
  const listeners = new Map();
  const statuses = [];
  const entries = [];
  const sends = [];
  const execs = [];
  let widget;
  let line;
  class Terminal {
    setProgramStatus(status) { statuses.push(status); }
  }
  const terminal = new Terminal();
  const bus = {
    on(event, handler) {
      const all = listeners.get(event) ?? new Set();
      listeners.set(event, all.add(handler));
      return () => all.delete(handler);
    },
    emit(event, data) {
      if (desk && event === "intercom:extension-register") data.onReady({ listSessions: async () => desk.sessions ?? [DESK] });
      if (desk && event === "intercom:outbox-request") {
        sends.push(data);
        if (desk.result) queueMicrotask(() => bus.emit("intercom:outbox-result", { requestId: data.requestId, ...desk.result }));
      }
      for (const handler of listeners.get(event) ?? []) handler(data);
    },
  };
  const pi = {
    on: (event, handler) => handlers.set(event, handler),
    events: bus,
    getSessionName: () => name,
    exec: async (command, args) => {
      execs.push([command, ...args]);
      throw new Error("a failed notice must not surface");
    },
  };
  askStatus(pi);
  const ctx = {
    mode,
    hasUI: true,
    sessionManager: { getEntries: () => entries, getSessionId: () => "id-1", getSessionFile: () => file },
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
      theme: { fg: (_color, text) => text },
      setWidget(key, factory, options) {
        if (key === "ask-at-desk") {
          assert.equal(options?.placement ?? "aboveEditor", "aboveEditor");
          line = factory?.join("\n");
          return;
        }
        widget = factory({ terminal }, {});
        assert.deepEqual(widget.render(80), []);
      },
    },
  };
  const emit = bus.emit;
  const messageDesk = (text, timestamp = Date.now()) =>
    entries.push({ type: "custom", customType: "intercom_sent", data: { to: "Desk", message: { text }, timestamp } });
  const end = (text, extra = {}) =>
    handlers.get("agent_end")({ messages: [{ role: "user", content: [] }, { role: "assistant", stopReason: "stop", content: [{ type: "text", text }], ...extra }] }, ctx);
  const settle = (aborted = false) => handlers.get("agent_settled")({ aborted }, ctx);
  const start = () => handlers.get("agent_start")({}, ctx);
  handlers.get("session_start")({}, ctx);
  const fire = (event, data = {}) => handlers.get(event)(data, ctx);
  const type = (text, source = "interactive") => fire("input", { text, source });
  return { execs, type, line: () => line, shown, end, settle, start, emit, statuses, sends, terminal, messageDesk, fire, reset: () => widget.dispose() };
}

const DESK = { id: "desk-id", name: "Desk", startedAt: 0 };
const SENT = { status: "sent" };
const ASK = "Built it.\n\n**Decision:** keep both columns? [[Decision]] I'd keep them.\n\nDetails below.";

test("a reply that asks reports blocked with the asking line", async () => {
  const h = harness();
  h.end("Done the work.\n\n**Decision:** keep both columns? [[Decision]] I'd keep them. **Next:** a dry run.");
  await h.settle();
  assert.equal(h.shown.length, 1);
  const { options, hidden, lines } = h.shown[0];
  assert.deepEqual(options.blocked, { kind: "question", message: "Decision: keep both columns? I'd keep them. Next: a dry run." });
  assert.equal(options.overlay, true);
  assert.equal(options.overlayOptions.nonCapturing, true);
  assert.equal(hidden, true);
  assert.deepEqual(lines, []);
});

test("the next run clears the ask", async () => {
  const h = harness();
  h.end("├── **Sign in:** [[Needs you]] **Do:** open the dashboard.");
  await h.settle();
  h.start();
  assert.equal(h.shown[0].closed, true);
});

test("replies without an ask, aborted runs and errors stay done", async () => {
  for (const [text, aborted, extra] of [
    ["All landed. [[Done]] **See:** main.", false, {}],
    ["Use `[[Needs you]]` for asks.\n```\n[[Decision]]\n```", false, {}],
    ["**Decision:** which? [[Decision]]", true, {}],
    ["**Decision:** which? [[Decision]]", false, { stopReason: "error" }],
  ]) {
    const h = harness("tui", { desk: { result: SENT } });
    h.end(text, extra);
    await h.settle(aborted);
    assert.equal(h.shown.length, 0, text);
    assert.equal(h.sends.length, 0, text);
  }
});

test("headless sessions never report", async () => {
  const h = harness("rpc", { desk: { result: SENT } });
  h.end("[[Needs you]] **Do:** sign in.");
  await h.settle();
  assert.equal(h.shown.length, 0);
  assert.equal(h.sends.length, 0);
});

test("a live Desk gets the whole reply and the tab reads done until the next run", async () => {
  const h = harness("tui", { desk: { result: SENT } });
  h.start();
  h.end(ASK);
  await h.settle();
  assert.equal(h.shown.length, 0);
  assert.equal(h.sends.length, 1);
  assert.equal(h.sends[0].to, "desk-id");
  assert.match(h.sends[0].message, /"my session" \(id-1\)/);
  assert.ok(h.sends[0].message.endsWith(ASK));
  // Pi's own reports after the handler returns, then on a rename, then in the next run.
  h.terminal.setProgramStatus({ state: "done", app: "pi", message: "my session" });
  h.terminal.setProgramStatus({ state: "done", app: "pi", message: "renamed" });
  h.start();
  h.terminal.setProgramStatus({ state: "working", app: "pi", message: "renamed" });
  h.terminal.setProgramStatus({ state: "done", app: "pi", message: "renamed" });
  assert.deepEqual(h.statuses.map((s) => `${s.state}: ${s.message}`), [
    "done: Asked at Desk", "done: Asked at Desk", "working: renamed", "done: renamed",
  ]);
});

test("no Desk, two Desks, a failed send or no session file report blocked", async () => {
  for (const [why, sends, options] of [
    ["no Desk, only a session whose id looks like one", 0, { desk: { result: SENT, sessions: [{ id: "desk", name: "build" }] } }],
    ["two Desks", 0, { desk: { result: SENT, sessions: [DESK, { id: "b", name: "desk", startedAt: 0 }] } }],
    ["failed send", 1, { desk: { result: { status: "failed", code: "delivery_failed" } } }],
    ["no session file for the next Desk to find", 0, { desk: { result: SENT }, file: null }],
  ]) {
    const h = harness("tui", options);
    h.end(ASK);
    await h.settle();
    assert.equal(h.sends.length, sends, why);
    assert.equal(h.shown.length, 1, why);
    assert.equal(h.line(), undefined, why);
    h.type("yes");
    assert.deepEqual(h.execs, [], why);
    assert.equal(h.shown[0].options.blocked.message, "Decision: keep both columns? I'd keep them.");
  }
});

test("a line above the editor says Desk has the question until the next run or session", async () => {
  for (const next of ["agent_start", "session_start"]) {
    const h = harness("tui", { desk: { result: SENT } });
    h.start();
    h.end(ASK);
    const settled = h.settle();
    assert.equal(h.line(), undefined, "not before the send succeeded");
    await settled;
    assert.equal(h.line(), "Desk has this question. Answer it there.");
    h.fire(next);
    assert.equal(h.line(), undefined, next);
  }
});

test("a /reload during a successful send leaves no line behind", async () => {
  const h = harness("tui", { desk: { result: SENT } });
  h.end(ASK);
  const settled = h.settle();
  h.reset();
  await settled;
  assert.equal(h.line(), undefined);
});

test("a reply typed while Desk holds the ask goes through and is passed to that Desk without waking it", async () => {
  const h = harness("tui", { desk: { result: SENT } });
  h.type("before the ask");
  h.end(ASK);
  await h.settle();
  h.type("from another session", "extension");
  h.type("from a script", "rpc");
  h.type("/skill:walk these");
  h.type("/model");
  h.type('<hc from="t1 other">carry on</hc>');
  assert.deepEqual(h.execs, []);
  assert.equal(h.type("keep both"), undefined, "neither handled nor changed");
  h.type("/home/me/shot.png shows it");
  h.type(`${"long ".repeat(500)}but not the last one`);
  h.start();
  h.type("after the run started");
  assert.equal(h.execs.length, 3);
  assert.match(h.execs[2].at(-1), /\[cut: read the rest in the session's file\]$/);
  const [[node, cli, ...args], path] = h.execs;
  assert.equal(node, process.execPath);
  assert.match(cli, /pi-intercom\/cli\.mjs$/);
  assert.deepEqual(args, [
    "send", "--to", "desk-id", "--no-wake", "--text",
    'Tom replied in the tab of session "my session" (id-1), sent automatically. His words:\n\nkeep both',
  ]);
  assert.match(path.at(-1), /shot\.png shows it$/);
});

test("a /reload during the send leaves no blocked overlay behind", async () => {
  const h = harness("tui", { desk: { result: { status: "failed", code: "session_ended" } } });
  h.end(ASK);
  const settled = h.settle(); // still looking up the sessions
  h.reset();
  await settled;
  assert.equal(h.shown.length, 0);
  assert.equal(Object.hasOwn(h.terminal, "setProgramStatus"), false);
});

test("a send with no answer reports blocked after the timeout", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const h = harness("tui", { desk: {} });
  h.end(ASK);
  const settled = h.settle();
  await new Promise(setImmediate);
  assert.equal(h.sends.length, 1);
  t.mock.timers.tick(4999);
  await new Promise(setImmediate);
  assert.equal(h.shown.length, 0);
  t.mock.timers.tick(1);
  await settled;
  assert.equal(h.shown.length, 1);
  h.emit("intercom:outbox-result", { requestId: h.sends[0].requestId, ...SENT });
  assert.equal(h.shown[0].closed, false, "a late answer changes nothing");
});

test("Desk's own asks, a subagent's and a handed-off tab's report blocked and are never sent", async (t) => {
  const own = harness("tui", { desk: { result: SENT }, name: "Desk" });
  own.end(ASK);
  await own.settle();
  assert.equal(own.shown.length, 1);
  assert.equal(own.sends.length, 0);

  for (const marker of ["PI_SUBAGENT_CHILD", "PI_SUBAGENTS_HERDR_BRIDGE", "PI_ASK_HERE"]) {
    process.env[marker] = "1";
    t.after(() => delete process.env[marker]);
    const child = harness("tui", { desk: { result: SENT } });
    child.end(ASK);
    await child.settle();
    delete process.env[marker];
    assert.equal(child.shown.length, 1, marker);
    assert.equal(child.sends.length, 0, marker);
  }
});

test("a reply already sent to this Desk in the same run is not sent again", async () => {
  const settle = async (text, { desk = DESK, timestamp, noWake, reply = ASK } = {}) => {
    const h = harness("tui", { desk: { result: SENT, sessions: [desk] } });
    h.start();
    h.fire("tool_call", { toolName: "intercom", input: { action: "send", noWake } });
    h.messageDesk(text, timestamp);
    h.end(reply);
    await h.settle();
    assert.equal(h.shown.length, 0);
    return h.sends.map((s) => /also messaged you/.test(s.message));
  };
  const same = `${ASK}\n`;
  assert.deepEqual(await settle(same), [], "same reply, same Desk");
  assert.deepEqual(await settle("Migration finished."), [true], "a status message, so the ask is sent with a note");
  assert.deepEqual(await settle("Deploy `staging`?", { reply: "Deploy `production`? [[Decision]]" }), [true], "differs only in code");
  assert.deepEqual(await settle("Deploy `foo_bar`? [[Decision]]", { reply: "Deploy `foobar`? [[Decision]]" }), [true], "differs only in markup");
  assert.deepEqual(await settle("Migration finished.", { reply: "[[Needs you: sign in]]" }), [true], "nothing but a pill");
  assert.deepEqual(await settle(`This is resolved, drop it: ${ASK}`), [true], "only quoted before");
  assert.deepEqual(await settle(same, { noWake: true }), [true], "sent without waking Desk");
  assert.deepEqual(await settle(same, { desk: { ...DESK, startedAt: Date.now() + 60_000 } }), [true], "Desk was restarted since");
  assert.deepEqual(await settle(same, { timestamp: Date.now() - 60_000 }), [false], "sent in an earlier run");
});

test("a second message that holds something new always reaches Desk whole", async () => {
  const h = harness("tui", { desk: { result: SENT } });
  const news = "Release 12 is live. WAITING ON TOM: text the bot twice.";
  const reply = "Release 12 is live. [[Live]]\n\n**Check:** open Following.\n\n[[Needs you]] text the bot twice.";
  h.start();
  h.messageDesk(news);
  h.end(reply);
  await h.settle();
  assert.equal(h.sends.length, 1);
  assert.ok(h.sends[0].message.endsWith(reply));
});

test("only a session whose asks go to Desk is told not to message Desk first", (t) => {
  const told = (mode, options) => {
    const event = { systemPromptOptions: { sections: { asks_to_desk: "from an earlier run" } } };
    harness(mode, options).fire("before_agent_start", event);
    const { sections } = event.systemPromptOptions;
    if ("asks_to_desk" in sections) assert.match(sections.asks_to_desk, /don't message the session named Desk/);
    return "asks_to_desk" in sections;
  };
  const desk = { result: SENT };
  assert.equal(told("tui", { desk }), true);
  assert.equal(told("tui", { desk: { ...desk, sessions: [] } }), true, "the prompt stays the same while Desk is away");
  assert.equal(told("tui", { desk, name: "Desk" }), false);
  assert.equal(told("tui", { desk, file: null }), false);
  assert.equal(told("tui"), false, "no pi-intercom");
  assert.equal(told("rpc", { desk }), false);
  assert.equal(told("print", { desk }), false);
  for (const marker of ["PI_SUBAGENT_CHILD", "PI_SUBAGENTS_HERDR_BRIDGE", "PI_ASK_HERE"]) {
    process.env[marker] = "1";
    t.after(() => delete process.env[marker]);
    assert.equal(told("tui", { desk }), false, marker);
    delete process.env[marker];
  }
});

test("pill detail and a bare pill line still read as an ask", () => {
  assert.equal(askIn("Scoreboard [[Done 6]] [[Needs you 1]]"), "Scoreboard");
  assert.equal(askIn("[[Decision]]"), "Waiting for you");
});

test("background subagents keep an idle pi reported as working, an ask wins", async () => {
  const h = harness();
  h.start();
  h.emit("subagent:async-started", { id: "a" });
  assert.deepEqual(h.statuses, [], "pi reports its own run");
  h.end("Started the build.");
  await h.settle();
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
  await asking.settle();
  asking.emit("subagent:async-complete", { id: "a" });
  assert.equal(asking.shown.length, 1);
  assert.deepEqual(asking.statuses.map((s) => s.state), ["working"], "only before the ask opened");
});
