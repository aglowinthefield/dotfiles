---
name: topiary
description: Standing approvals for Topiary, my agent task board. Use when opening, starting or running a Topiary card, when started inside a Topiary card run, when filing findings as cards, or when landing work in the Topiary repo.
---

# Topiary

- **Cards:** when you open a card, start it (or leave its board's pickup on) without asking.
- **Findings:** a card outside Ready is awaiting approval. Moving it to Ready is the approval.
- **Card runs:** a card run starts you in a linked worktree. Stay there.
- **Approvals:** pressing Approve merges into local `main` and refuses when `main` is dirty. Never leave edits in the main checkout.
- **Releases:** no one else uses Topiary, so after you land anything in its repo, cut a release without asking. Run `npm run release -- <next patch>` on current `main`, as its CONTRIBUTING.md describes, then push `main` and the tag.
