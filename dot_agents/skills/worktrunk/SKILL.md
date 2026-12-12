---
name: worktrunk
description: Set up and remove git worktrees with worktrunk (`wt`) and the worktree-sweep backstop. Use when creating or removing a worktree on a machine that has `wt` installed, or in a repo with a `.config/wt.toml`.
---

# Worktrees with worktrunk

The global worktree rule puts each branch in `.worktrees/<branch>`. That matches worktrunk's layout (`~/.config/worktrunk/config.toml`), so `wt` can manage a worktree an agent created with plain git.

## Set up

After `git worktree add .worktrees/<branch> -b <branch> <base>`, run:

```sh
wt -C .worktrees/<branch> hook pre-start --foreground --yes
```

In a repo with a `.config/wt.toml`, the hook reflinks main's dependencies and build caches instead of running a full install. Elsewhere it does nothing.

## Remove

From the repo root, run `wt remove --yes <branch>`. `--yes` answers the hook-approval prompt, which an agent shell can't. A squash-merged branch still looks unmerged to git, so `wt` keeps it: after a squash merge, add `-D` to delete it too.

On Windows, `wt` is Windows Terminal and opens a window instead. Use `git worktree remove .worktrees/<branch>` and `git branch -d <branch>` there.

## Backstop

`~/.local/bin/worktree-sweep` runs every 2 hours (a systemd timer on Linux, the `worktree-sweep` launchd job on macOS; source in `~/code/worktree-sweep`). It skips any worktree a process still sits in, so stop the dev servers, watchers and `caffeinate` jobs you started there before you finish.
