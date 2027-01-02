import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import test, { afterEach, beforeEach } from "node:test";
import askStatus, { askIn } from "../private_dot_pi/private_agent/extensions/ask-status.ts";

// A tab Desk opened has the first set and a subagent's tab the second. Running the tests there must not change them.
delete process.env.PI_ASK_HERE;
delete process.env.PI_SUBAGENTS_HERDR_BRIDGE;

// Desk's table is under the home folder, so each test gets its own.
const home = process.env.HOME;
beforeEach(() => { process.env.HOME = mkdtempSync(join(tmpdir(), "ask-status-")); });
afterEach(() => {
  rmSync(process.env.HOME, { recursive: true });
  process.env.HOME = home;
});

// `desk` stands in for pi-intercom: the live sessions it lists and how it answers a send. Without it,
// pi-intercom isn't installed.
function harness(mode = "tui", { desk, name = "my session", file = "/s.jsonl", id = "id-1" } = {}) {
  const handlers = new Map();
  const shown = [];
  const listeners = new Map();
  const statuses = [];
  const entries = [];
  const sends = [];
  const notices = [];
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
    registerCommand: (command, { handler }) => handlers.set(`/${command}`, handler),
  };
  askStatus(pi);
  const ctx = {
    mode,
    hasUI: true,
    sessionManager: { getEntries: () => entries, getSessionId: () => id, getSessionFile: () => file },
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
      notify: (message) => notices.push(message),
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
  const end = (text, extra = {}) =>
    handlers.get("agent_end")({ messages: [{ role: "user", content: [] }, { role: "assistant", stopReason: "stop", content: [{ type: "text", text }], ...extra }] }, ctx);
  const settle = (aborted = false) => handlers.get("agent_settled")({ aborted }, ctx);
  const start = () => handlers.get("agent_start")({}, ctx);
  handlers.get("session_start")({}, ctx);
  const fire = (event, data = {}, context = ctx) => handlers.get(event)(data, context);
  const type = (text, source = "interactive") => fire("input", { text, source });
  // What this session is given before a run and after a turn, kept in its entries as pi does.
  const keep = (message) => {
    if (message) entries.push({ type: "custom_message", ...message });
    return message?.content;
  };
  const beforeRun = () => keep(fire("before_agent_start", { systemPromptOptions: {} })?.message);
  const afterTurn = () => keep(fire("turn_end", { outcome: "completed", entries: [] })?.entries.at(-1));
  return { notices, beforeRun, afterTurn, type, line: () => line, shown, end, settle, start, emit, statuses, sends, terminal, fire, reset: () => widget.dispose() };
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
  assert.ok(h.sends[0].message.endsWith("\n\nDecision: keep both columns? I'd keep them."));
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

const desk = () => harness("tui", { name: "Desk", id: "desk-id" });
const tab = (options) => harness("tui", { desk: { result: SENT }, ...options });
const ask = async (h, text = ASK) => {
  h.start();
  h.end(text);
  await h.settle();
};

test("Desk is given each ask and what Tom types, once, before a run and after a turn", async () => {
  const d = desk();
  const h = tab();
  assert.match(d.beforeRun(), /No open asks/);
  assert.equal(d.beforeRun(), undefined);
  await ask(h);
  assert.ok(d.beforeRun().includes(`"my session" (id-1) asks Tom:\n${ASK}`));
  assert.equal(h.type("keep both"), undefined, "neither handled nor changed");
  h.start();
  const update = d.afterTurn();
  assert.match(update, /Tom typed in "my session" \(id-1\):\nkeep both/);
  assert.match(update, /went back to work/);
  assert.ok(!update.includes(ASK));
  assert.equal(d.afterTurn(), undefined);
});

test("Desk is told what Tom types in a tab with no open ask", () => {
  const d = desk();
  const h = tab();
  d.beforeRun();
  h.type("stop the migration");
  h.start();
  const update = d.beforeRun();
  assert.match(update, /Tom typed in "my session" \(id-1\):\nstop the migration/);
  assert.doesNotMatch(update, /went back to work/, "there was no ask to settle");
});

test("a tab Desk opened keeps its question and reads blocked, and Desk still gets everything", async (t) => {
  process.env.PI_ASK_HERE = "1";
  t.after(() => delete process.env.PI_ASK_HERE);
  const d = desk();
  const h = tab();
  d.beforeRun();
  await ask(h);
  assert.equal(h.shown.length, 1);
  assert.equal(h.line(), undefined);
  assert.equal(h.sends.length, 1, "it wakes Desk");
  h.type("yes and yes");
  const update = d.beforeRun();
  assert.match(update, /Asked in its own tab/);
  assert.match(update, /Tom typed in "my session" \(id-1\):\nyes and yes/);
});

test("a Desk started after the ask gets the asks that are still open", async () => {
  const [open, answered] = [tab({ id: "open" }), tab({ id: "answered" })];
  await ask(open);
  open.type("/model");
  await ask(answered, "Ship it? [[Decision]]");
  answered.type("yes");
  answered.start();
  const update = desk().beforeRun();
  assert.match(update, /\(open\) asks Tom/);
  assert.doesNotMatch(update, /answered/);
});

test("a lost message to Desk loses nothing", async () => {
  const d = desk();
  d.beforeRun();
  const h = tab({ desk: { result: { status: "failed", code: "delivery_failed" } } });
  await ask(h);
  assert.equal(h.shown.length, 1);
  assert.ok(d.beforeRun().includes(ASK));
});

test("text Tom didn't type is not recorded as his", async (t) => {
  const d = desk();
  const h = tab();
  d.beforeRun();
  const argv = process.argv;
  t.after(() => { process.argv = argv; });
  process.argv = [...argv, "Desk's brief"];
  h.type("Desk's brief");
  h.type("from another session", "extension");
  h.type("from a script", "rpc");
  h.type("/skill:walk these");
  h.type('<hc from="t1 other">carry on</hc>');
  d.type("typed in Desk itself");
  assert.equal(d.beforeRun(), undefined);
  h.type("/home/me/shot.png shows it");
  assert.match(d.beforeRun(), /shot\.png shows it/);
});

test("a failed write shows in the tab and keeps the ask there, and a failed read reaches Desk", async () => {
  mkdirSync(join(process.env.HOME, ".local/state/desk"), { recursive: true });
  writeFileSync(join(process.env.HOME, ".local/state/desk/desk.db"), "not a database, and long enough to be read as one".repeat(20));
  const h = tab();
  h.end(ASK);
  await h.settle();
  assert.equal(h.shown.length, 1, "blocked");
  assert.equal(h.sends.length, 0);
  assert.match(h.notices[0], /couldn't be written/);
  h.type("yes");
  assert.equal(h.notices.length, 2);
  assert.match(desk().beforeRun(), /couldn't be read.*Read the other sessions' files/);
});

test("only Tom can read the table, and tabs writing at once lose nothing", async () => {
  const d = desk();
  d.beforeRun();
  assert.equal(statSync(join(process.env.HOME, ".local/state/desk/desk.db")).mode & 0o777, 0o600);
  const script = `
    const { default: askStatus } = await import(${JSON.stringify(new URL("../private_dot_pi/private_agent/extensions/ask-status.ts", import.meta.url))});
    const on = {};
    askStatus({ on: (e, f) => { on[e] = f; }, registerCommand() {}, getSessionName: () => "busy", events: { on() {}, emit: (e, d) => e === "intercom:extension-register" && d.onReady({}) } });
    const ctx = { mode: "tui", ui: { notify: (m) => { throw new Error(m); } }, sessionManager: { getSessionId: () => process.env.ID, getSessionFile: () => "/s" } };
    for (let i = 0; i < 40; i++) on.input({ source: "interactive", text: process.env.ID + " line " + i + "." }, ctx);`;
  await Promise.all(["a", "b", "c"].map((ID) => promisify(execFile)(process.execPath, ["--input-type=module", "-e", script], { env: { ...process.env, ID } })));
  const update = d.beforeRun();
  for (const id of ["a", "b", "c"]) for (let i = 0; i < 40; i++) assert.ok(update.includes(`${id} line ${i}.`), `${id} ${i}`);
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

test("Desk's own asks and a subagent's report blocked and are never sent or recorded", async (t) => {
  const own = harness("tui", { desk: { result: SENT }, name: "Desk" });
  own.end(ASK);
  await own.settle();
  assert.equal(own.shown.length, 1);
  assert.equal(own.sends.length, 0);

  for (const marker of ["PI_SUBAGENT_CHILD", "PI_SUBAGENTS_HERDR_BRIDGE"]) {
    process.env[marker] = "1";
    t.after(() => delete process.env[marker]);
    const child = harness("tui", { desk: { result: SENT } });
    child.end(ASK);
    await child.settle();
    child.type("yes");
    delete process.env[marker];
    assert.equal(child.shown.length, 1, marker);
    assert.equal(child.sends.length, 0, marker);
  }
  assert.match(desk().beforeRun(), /No open asks/);
});

test("only a session whose asks reach Desk is told not to message Desk first", (t) => {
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
  for (const [marker, expected] of [["PI_SUBAGENT_CHILD", false], ["PI_SUBAGENTS_HERDR_BRIDGE", false], ["PI_ASK_HERE", true]]) {
    process.env[marker] = "1";
    t.after(() => delete process.env[marker]);
    assert.equal(told("tui", { desk }), expected, marker);
    delete process.env[marker];
  }
});

test("pill detail and a bare pill line still read as an ask", () => {
  assert.equal(askIn("Scoreboard [[Done 6]] [[Needs you 1]]"), "Scoreboard");
  assert.equal(askIn("[[Decision]]"), "Waiting for you");
});

// Runs /newdesk against a stand-in for pi's session switch and returns what happened, in order.
async function newDesk(args, { cancelled = false, fails = false } = {}) {
  const steps = [];
  const ctx = {
    async newSession({ setup, withSession }) {
      if (cancelled) return { cancelled };
      await setup({ appendSessionInfo: (name) => steps.push(`name ${name}`) });
      await withSession({
        ui: { notify: (message, type) => steps.push(`${type}: ${message}`) },
        async sendUserMessage(text, options) {
          steps.push(`send ${text}`);
          assert.deepEqual(options, { expandPromptTemplates: true }, "pi expands the /desk prompt");
          if (fails) throw new Error("no model");
        },
      });
      return { cancelled };
    },
  };
  await harness().fire("/newdesk", args, ctx);
  return steps;
}

test("/newdesk names the new session before it sends /desk once", async () => {
  assert.deepEqual(await newDesk(""), ["name Desk", "send /desk"]);
  assert.deepEqual(await newDesk("silk-remix"), ["name Desk", "send /desk silk-remix"]);
});

test("a cancelled /newdesk names and sends nothing", async () => {
  assert.deepEqual(await newDesk("", { cancelled: true }), []);
});

test("/newdesk reports a /desk that can't start, because a thrown error makes pi exit", async () => {
  assert.deepEqual(await newDesk("", { fails: true }), ["name Desk", "send /desk", "error: /desk didn't start: no model"]);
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
