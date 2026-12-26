---
name: herdr
description: Start agents as Herdr helpers with their own tabs, and how tabs get their names. Use when running inside Herdr and starting another agent or long job in a terminal, when the user asks for work in a new tab, or when asked to name or rename a tab.
---

# Herdr

## Helpers

Start another agent as a **helper**: a child terminal, listed under yours in the sidebar, with its own tab. Herdr messages you when it finishes or gets stuck. Quitting Pi sends no message, since the shell keeps running.

Pi's `subagent` tool already shows its children as rows in the sidebar (`herdr-subagents.ts`). Use the command below when the user should be able to talk to the agent in a tab of its own.

```sh
space=$(hc get "$HC_TERMINAL_ID" | jq -r '.labels["herdr.space"]')
hc run --bg --name <name> --cwd <worktree> \
  --label herdr.space="$space" --label herdr.tab="tb$(openssl rand -hex 16)" \
  --json -- fish -lic 'command $argv; exec fish -li' pi --name "<tab title>" "<brief>"
```

- `fish` around `pi` leaves a shell in the tab when the user quits Pi. Started bare, the tab closes, and its space with it.
- The two `herdr.*` labels make the tab. Herdr doesn't document them; without them the helper shows only as a sidebar row. `hc label <name> herdr.space=… herdr.tab=…` gives a running helper a tab.
- A helper stops when the terminal that started it exits. Tell the user to keep your tab open. `--no-parent` starts one that outlives you, without the sidebar row or the messages.
- For a wait such as CI, leave off the labels: a row is enough.
- "Blocked (question)" can be a finished agent whose last reply asks for something. Read its screen with `hc read <name>`. If the prompt is empty, `hc send --force <name> "<message>"` is safe.

## Tab names

The `tab-names` mod (source `~/code/herdr.garden`, a 0 px block in the `mine` layout) names each tab from what runs in it: pi's session name or Claude Code's task, a program's title, or a shell's folder.

Don't name tabs with `tab.rename`. The mod treats a renamed tab as named by hand and stops updating it. To change a pi tab's name, change the session name with `/name`.
