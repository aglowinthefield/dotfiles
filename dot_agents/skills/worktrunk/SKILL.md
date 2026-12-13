---
name: worktrunk
description: Create and remove git worktrees with worktrunk (`wt`). Use whenever you create or remove a worktree, including for a subagent's lane.
---

# Worktrees with worktrunk

Use `wt` for every worktree you create or remove. It puts each branch in `.worktrees/<branch>` (`~/.config/worktrunk/config.toml`), the layout the global AGENTS.md expects, and runs the repo's `.config/wt.toml` hooks, which set up dependencies on create and stop local services on remove.

## Create

From the repo root:

```sh
wt switch --create <branch> --base <base> --no-cd --yes
```

`--no-cd` keeps your shell where it is. Use the worktree path `wt` prints, since it sanitizes the branch name (`feat/x` lands in `.worktrees/feat-x`). `--yes` answers the hook-approval prompt, which an agent shell can't. Pre-start hooks block until they finish, so the worktree is ready when the command returns.

## Remove

From the repo root, run `wt remove --yes --foreground <branch>`. `--foreground` waits for the removal and its hooks, so a failure shows up before you report done. `wt` deletes the branch when it adds nothing to the default branch, which covers squash and rebase merges. If it reports the branch retained as unmerged, keep it unless you've confirmed its work landed or I said to discard it; only then add `-D`.

## Without wt

On Windows, `wt` is Windows Terminal and opens a window. On a machine without worktrunk (`command -v wt` finds nothing), fall back to git:

```sh
git worktree add .worktrees/<branch> -b <branch> <base>
git worktree remove .worktrees/<branch> && git branch -d <branch>
```

Git can't see squash merges, so `git branch -d` refuses a squash-merged branch. Use `-D` only once you've confirmed its change request merged.

Worktrunk is in the Arch `pacman` list in the dotfiles (`.chezmoidata/packages.yaml`); a missing `wt` on Arch means the package step hasn't run.
