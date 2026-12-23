---
name: topiary
description: Standing approvals for Topiary, my agent task board. Use when opening, starting or running a Topiary card, when started inside a Topiary card run, when filing cards from issues or findings, or when landing work in the Topiary repo.
---

# Topiary

- **Cards:** when you open a card, start it (or leave its board's pickup on) without asking.
- **Findings:** a card outside Ready is awaiting approval. Moving it to Ready is the approval.
- **Sibling cards:** when you file several cards for one repo, check which files each will touch. Chain the ones that share files with `--after <previous card id>`, in the order they should land. Each one then starts on `main` after the one before it merges, not in parallel into conflicts. Cards that share no files stay independent.
- **Operator clicks:** when all that's left on a card is a step Tom would only click, take it and name it in your report. That covers pressing Approve once he has ticked every check, ticking a check you verified yourself (CI green, a queue run passed), and queueing a PR whose required reviews are in when the repo's rules allow an agent to. A check that needs his eyes or judgement stays his.
- **No-change cards:** a card waiting on "Accept findings" changed no files, so settle it without Tom. Do this outside the card's own run:
  1. Confirm `changedFiles` is 0 in `topiary show <id> --json`, then check the report's main claim yourself: the fix it names is merged, or its evidence file shows what it says.
  2. Finish its leftovers. If the issue is resolved, comment with the cause and evidence and close it, where the repo's rules allow. File each remaining gap as a Triage card (`--triage`) that links the source issue.
  3. Run `topiary close <id> --reason not-needed --note "<result, issue closed, follow-ups filed>"`.

  Leave it for Tom if the evidence doesn't hold up, the report asks for a product call, or the issue isn't resolved.
- **Taking over a card's work:** never edit a card's worktree (`~/.local/share/topiary/worktrees/<card>`) from outside its run; Topiary reviews and pushes from it, and an outside edit hands the card to Tom. To split, rescope or finish a card's work outside Topiary, close the card (`topiary close <id> --reason superseded --note "<where the work went>"`) and file new cards or PRs for the parts. Never link a hand-made PR to the card: Topiary can't prove a merge it didn't push, so the card stays parked for good.
- **Card runs:** a card run starts you in a linked worktree. Stay there.
- **Approvals:** pressing Approve merges into local `main` and refuses when `main` is dirty. Never leave edits in the main checkout.
- **Releases:** no one else uses Topiary, so after you land anything in its repo, cut a release without asking. Run `npm run release -- <next patch>` on current `main`, as its CONTRIBUTING.md describes, then push `main` and the tag.
