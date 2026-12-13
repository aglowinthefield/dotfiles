---
name: review-record
description: How an agent reviewer's findings are recorded so they outlive the session. Use after a fresh-context review of a change, before landing it, when posting review findings, answering them, or writing the review summary into a commit message.
---

# Recording a review

All agents post under Tom's account, so every agent comment opens with its role's icon: 🔍 any reviewer, 🃏 an adversarial tester, 🛠️ whichever session wrote the change. A comment with no icon is Tom's.

## With a change request

- Post one summary comment: how many review rounds ran, how many findings a later round confirmed fixed, how many are open.
- Post each finding as an inline comment on its line (on its file, naming the line, when the line isn't in the diff): `**<Severity> · <Category>: <title>**`, then why with the evidence, then `Fix: …`. Posting these on your own change request needs no extra approval.
- Answer each finding in its thread: 🛠️ `Fixed in <sha>: …`, or 🛠️ `Won't fix: …` with the evidence. A later review round replies 🔍 `Confirmed fixed` or says what is still wrong.
- Resolve the thread once it is fixed or rebutted, since some repos block merging on unresolved threads.
- Leave a thread open only for a call that needs Tom: say so in the thread and ask in the terminal.

## Without a change request

Put the summary and every open or won't-fix finding in the commit message body.
