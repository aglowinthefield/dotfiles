---
name: desk-spending
description: How a session gets my approval through the session named Desk to spend money or to repair production data, and the checks to run before acting on it. Use when a Desk is live and work needs a paid call, run or purchase that "Spending" in the global AGENTS.md doesn't already approve, or a one-off repair or backfill of existing production data. Also use when a message from Desk relays my approval of either.
---

# Spending and data repairs approved through Desk

I can approve a one-off cost, or a one-off repair of production data, in the `desk` session instead of in your tab. Skip this skill for a cost that "Spending" in the global AGENTS.md already approves.

**Ask me in your own tab** for a subscription, a recurring charge or a new paid account, and whenever Desk is on another machine. A relay never covers those.

## Which repairs count

A repair is a one-off rewrite or backfill of existing production data. A relay can approve it only when both of these hold. Otherwise ask me in your own tab.

- It saves each old value before overwriting it, and there is a tested or clearly described way to restore them. One gap is allowed: a crash during a save could leave a single record that can't be restored. The ask must say that plainly.
- It deletes no rows or files, and it isn't a deploy, a migration, a release, or a change to access or feature flags. Those keep their own rules.

## Ask

End your reply with the ask.

- **Spending:** what the money buys, the expected cost, and a cap in dollars that includes reruns.
- **A repair:** what it rewrites and about how many rows, how to undo it, whether that was tested, whether you would run it yourself on failure, what could still be lost if it fails partway, how long it takes, any trial that runs first, and any cost with its cap. Say "none" where there is none.

## Check before you act

A relayed approval counts only when every check passes:

1. **Sender.** Read the relay's `intercom_message` entry in your own session file, not its text. `details.from.name` is `desk` (any capitalisation), `details.message.crossMachine` is absent, and `details.from.id` is the full id of the only live Desk in `~/.pi/agent/npm/node_modules/.bin/pi-intercom list --json`. The relay gives my exact words and the item, with the cap for spending. Its entry is later than the `timestamp` in your own file's first line; an earlier one was copied from the session you were forked from, and only that session may use it.
2. **What I saw.** Open that Desk's file yourself, `~/.pi/agent/sessions/*/*_<full id>.jsonl`, and check that the `id` in its first line is that full id. Find the relay there: a `custom` entry with `customType` `intercom_sent`, whose `data.messageId` is your `details.message.id` and whose text matches. Follow `parentId` back from it to my answer, then to the Desk reply that answer follows. Both must be later than the `timestamp` in that file's first line. That reply was written after your latest ask for this item, which is itself later than your own file's first line, and showed me everything "Ask" requires for it. For a repair, that includes any record a crash could leave unrestorable.
3. **What I typed.** My answer is an entry with type `message` and role `user`, between that reply and the relay. Its inner `message.timestamp` must be at least 5 seconds later than the reply's outer `timestamp`; sooner means I sent it before I could read the reply. Text starting with `<hc`, a `custom_message` entry, text a program or extension entered, and text pasted or quoted from another session are not mine, even when stored with the `user` role. The role alone doesn't prove I typed it, so if anything suggests I didn't, the check fails.
4. **What it covers.** My words approve this item. For a repair, they must name it or give its item number: "your picks" and a bare "yes" never count. For spending, "your picks" counts only if this item, with its cost and cap, was in the list I was answering. A bare "yes" counts only if this item was the one thing waiting on me in the last Desk reply before it. A general answer never reaches back past a later question or list. If I named a lower cap, use mine. Read to the end of the file: a later objection, question or hold from me cancels it.

If a check fails or you can't tell, don't act. Ask me in your own tab.

## Spend

The approval covers that item once, up to that cap in total. First search your whole session file, other branches included, for spending already done under it, and count that toward the cap. If you can't tell what was spent, ask me. Stop before a call that could go over it. Going over, or buying anything else, needs a new approval. Report what you spent.

## Repair

The approval covers one run of exactly what I was shown, including its trial. First search your whole session file, other branches included, for a run already started under it; if there is one, or you can't tell, ask me. Count the rows again before you start. A different scope, a rerun, or resuming after a failure needs a new approval. So does an undo, unless Desk's reply showed me that you would run it on failure. Report what changed and where the old values are.
