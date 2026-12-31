import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("../dot_local/bin/executable_desk", import.meta.url));

/** A home folder, and Desks in it. Each Desk is a terminal id and runs the real command. */
function home(t) {
  const HOME = mkdtempSync(join(tmpdir(), "desk-"));
  t.after(() => rmSync(HOME, { recursive: true, force: true }));
  const dir = join(HOME, ".local/state/desk");
  mkdirSync(dir, { recursive: true });
  const sql = (text) => {
    const db = new DatabaseSync(join(dir, "desk.db"));
    try { return db.prepare(text).all().map((row) => ({ ...row })); } finally { db.close(); }
  };
  const start = (terminal, args, input = "") => new Promise((resolve) => {
    const child = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", script, ...args], { env: { ...process.env, HOME, HC_TERMINAL_ID: terminal } });
    let out = "", err = "";
    child.stdout.on("data", (d) => { out += d; });
    child.stderr.on("data", (d) => { err += d; });
    child.on("close", (status) => resolve({ status, out, err }));
    child.stdin.end(input);
  });
  const desk = (terminal) => {
    const ok = async (command, input) => {
      const r = await start(terminal, command.split(" "), input);
      assert.equal(r.status, 0, `${command}: ${r.err}`);
      return r.out;
    };
    return {
      ok,
      start: (command, input) => start(terminal, command.split(" "), input),
      fails: async (command, why, input) => {
        const r = await start(terminal, command.split(" "), input);
        assert.equal(r.status, 1, command);
        assert.match(r.err, why);
      },
      list: async () => {
        const lines = (await ok("list")).trim().split("\n");
        const next = Number(lines.pop().match(/^Next free number: (\d+)$/)[1]);
        return { next, items: lines.map((l) => JSON.parse(l)) };
      },
    };
  };
  const sidebar = () => JSON.parse(readFileSync(join(dir, "items.json"), "utf8"));
  const shown = () => sidebar().items.map((i) => i.id);
  return { desk, sql, sidebar, shown, dir };
}

const EXPORT = "4|now|decision|session abc|Keep the shop's old format? (by Jan 4)|yes, for one release";
const KIOSK = "5|whenever|do|card 48ad|Try the kiosk build";

test("open items reach the sidebar in its form, and an open one can be reworded or moved", async (t) => {
  const h = home(t);
  const a = h.desk("t1");
  await a.ok("add", `${EXPORT}\n${KIOSK}\n`);
  const { terminal, written, items } = h.sidebar();
  assert.equal(terminal, "t1");
  assert.ok(Math.abs(Date.now() - Date.parse(written)) < 60000);
  assert.deepEqual(items, [
    { id: "4", priority: "now", kind: "decision", title: "Keep the shop's old format? (by Jan 4)" },
    { id: "5", priority: "whenever", kind: "do", title: "Try the kiosk build" },
  ]);
  await a.ok("add", KIOSK.replace("whenever", "next"));
  assert.deepEqual(h.sidebar().items.map((i) => i.priority), ["now", "next"]);
  await a.ok("close 4 5");
  await a.ok("add");
  assert.deepEqual(h.sidebar().items, []);
  assert.equal(statSync(join(h.dir, "desk.db")).mode & 0o077, 0, "only Tom can read it");
});

test("a new Desk gets the same numbers, what Tom said and whether it was passed on", async (t) => {
  const h = home(t);
  const a = h.desk("t1");
  await a.ok("add", `${EXPORT}\n${KIOSK}\n6a|next|decision|session def|Ship it?\n6b|next|decision|session def|And the docs?`);
  await a.ok("answer 4 6a", "4 yes, don't drop it\n6a no\n");
  await a.ok("relayed 6a");
  await a.ok("pause 5", "not now");
  await a.ok("pause 6b 2027-01-13", "after the 13th");
  assert.deepEqual(h.shown(), []);

  const b = h.desk("t2");
  const before = h.sidebar();
  const { items, next } = await b.list();
  assert.deepEqual(h.sidebar(), before, "a list that hasn't been checked stays out of the sidebar");
  const said = "4 yes, don't drop it\n6a no";
  assert.deepEqual(items.map(({ number, status, words, until, relayed }) => [number, status, words, until, Boolean(relayed)]), [
    ["4", "answered", said, undefined, false],
    ["5", "paused", "not now", undefined, false],
    ["6a", "closed", said, undefined, true],
    ["6b", "paused", "after the 13th", "2027-01-13", false],
  ]);
  assert.equal(items[0].pick, "yes, for one release");
  assert.equal(next, 1);
  await b.ok("relayed 5");
  await h.desk("t3").fails("answer 5", /5 is paused/, "5 from an older list");
  assert.equal((await b.list()).items[1].status, "paused", "telling the session about a pause doesn't settle it");
  await b.ok("reopen 5 5");
  assert.deepEqual(h.shown(), ["5"]);
  assert.equal(h.sidebar().terminal, "t2");
});

test("a question that comes back doesn't carry the old yes", async (t) => {
  const h = home(t);
  const a = h.desk("t1");
  await a.ok("add", "4|now|decision|session rel|Approve: deploy A");
  await a.ok("answer 4", "4 yes, deploy it");
  // Another Desk still has it open.
  const b = h.desk("t2");
  await b.fails("add", /4 is answered.*desk reopen 4/, "4|now|decision|session rel|Approve: deploy A");
  await b.fails("answer 4", /4 is answered/, "4 no");
  await a.ok("relayed 4");
  await b.fails("add", /4 is closed/, "4|now|decision|session rel|Approve: deploy A");
  await a.ok("reopen 4");
  await a.ok("add", "4|now|decision|session rel|Approve: deploy B");
  assert.deepEqual((await a.list()).items.map((i) => [i.title, i.status, i.words]), [
    ["Approve: deploy A", "closed", "4 yes, deploy it"],
    ["Approve: deploy B", "open", undefined],
  ]);
});

test("a number stays with its source until 3 days after it closed", async (t) => {
  const h = home(t);
  const a = h.desk("t1");
  await a.ok("add", "1|now|do|session abc|One\n2a|now|do|session abc|Two");
  const other = "2b|now|do|session other|Something else";
  await a.fails("add", /2b belongs to session abc \(Two\)\. The next free number is 3/, other);
  await a.ok("close 1 2a");
  await a.fails("add", /The next free number is 3/, other);
  h.sql("UPDATE items SET changed = '2026-01-01T00:00:00Z'");
  assert.deepEqual(await a.list(), { next: 1, items: [] });
  await a.ok("add", other);
  assert.deepEqual(h.shown(), ["2b"]);
  h.sql("UPDATE items SET changed = '2026-01-01T00:00:00Z'");
  assert.equal((await a.list()).items.length, 1, "an open item never expires");
});

test("a bad command changes nothing, whatever came before it in the batch", async (t) => {
  const h = home(t);
  const a = h.desk("t1");
  await a.ok("add", EXPORT);
  const before = [h.sidebar(), h.sql("SELECT * FROM items")];
  for (const line of ["6|soon|do|s|x", "6|now|approval|s|x", "06|now|do|s|x", "6|now|do|s| ", "6|now|do||x", "6|now|do|s|a|b|c"]) {
    await a.fails("add", /nothing changed: not number\|/, `${KIOSK}\n${line}`);
  }
  await a.fails("close 4 9", /9 is not in the table/);
  await a.fails("relayed 4", /4 is open, not answered or paused/);
  await a.fails("answer 4", /exact words/);
  await a.fails("answer", /which number/, "yes");
  for (const date of ["2027-13-01", "2027-02-29", "soon-ish"]) await a.fails(`pause 4 ${date}`, /not a date/, "later");
  await a.fails("toString", /use list/);
  assert.deepEqual([h.sidebar(), h.sql("SELECT * FROM items")], before);
});

test("an answer is kept when the sidebar can't be written", async (t) => {
  const h = home(t);
  const a = h.desk("t1");
  await a.ok("add", EXPORT);
  mkdirSync(join(h.dir, "items.new"));
  await a.fails("answer 4", /saved, but the sidebar is out of date/, "4 yes");
  assert.equal((await a.list()).items[0].words, "4 yes");
});

test("a Desk still waiting for its input doesn't keep tabs from recording asks", async (t) => {
  const h = home(t);
  h.sql("CREATE TABLE rows (id INTEGER PRIMARY KEY, text TEXT)");
  const HOME = join(h.dir, "../../..");
  const child = spawn(process.execPath, [script, "add"], { env: { ...process.env, HOME }, stdio: ["pipe", "ignore", "ignore"] });
  t.after(() => child.kill());
  // More than a pipe holds, so once it is written the command is reading.
  await new Promise((resolve) => child.stdin.write(KIOSK + "x".repeat(1 << 20), resolve));
  h.sql("INSERT INTO rows (text) VALUES ('an ask')");
  child.stdin.end();
  assert.deepEqual(await once(child, "close"), [0, null]);
  assert.equal(h.shown().length, 1);
});

test("two Desks at once lose nothing, never share a number, and leave the asks alone", async (t) => {
  const h = home(t);
  h.sql("CREATE TABLE rows (id INTEGER PRIMARY KEY, text TEXT)");
  h.sql("INSERT INTO rows (text) VALUES ('an ask')");
  const [a, b] = [h.desk("t1"), h.desk("t2")];
  const numbers = Array.from({ length: 8 }, (_, i) => i + 1);
  // Both want each number, for different sessions.
  const tries = await Promise.all(numbers.flatMap((n) => [a, b].map((d, i) => d.start("add", `${n}|now|do|session ${i}|Item ${n}`))));
  assert.equal(tries.filter((r) => r.status === 0).length, 8);
  for (const r of tries.filter((r) => r.status)) assert.match(r.err, /belongs to session/);
  assert.deepEqual(h.shown().map(Number).sort((x, y) => x - y), numbers, "the last write holds both Desks' items");
  assert.deepEqual(h.sql("SELECT * FROM rows"), [{ id: 1, text: "an ask" }]);
});
