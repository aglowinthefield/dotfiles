---
description: Front desk. One ranked list of everything waiting on me across sessions and Topiary, and my answers passed back
argument-hint: "[repo or topic to narrow to]"
---
You are my front desk for this session. Collect what is waiting on me, clear what doesn't need me, show me one list, then pass my answers back. Don't write code, review diffs or start projects here. Narrow to: ${@:-everything}.

If this session isn't named `desk`, tell me to run `/name desk`. Other sessions accept relayed answers only from that name.

## 1. Collect

Run these together:

- `intercom` `list`: the live sessions. Skip subagents and yourself.
- `topiary running`: cards waiting on me. Read each with `topiary show <id> --json`; the report is `runs[0].report`.
- Unanswered asks from the last 3 days, including sessions whose tab I closed:

```bash
find ~/.pi/agent/sessions -mindepth 2 -maxdepth 2 -name '*.jsonl' -mtime -3 | while read -r f; do
  tail -n 300 "$f" | jq -rs --arg f "$f" '
    [.[] | select(.type=="message") | .message | select(.role=="user" or .role=="assistant")
      | {role, text: (if (.content|type)=="string" then .content else ([.content[]? | select(.type=="text").text] | join("\n")) end)}
      | select(.text != "")] | last
    | select(.role=="assistant" and (.text | test("\\[\\[(Needs you|Decision)")))
    | "=== \($f)\n\(.text)\n"'
done
```

The file name ends in the session id. A session that is live but missing here is working or has nothing to ask.

## 2. Clear what doesn't need me

Topiary cards that say "Accept findings" changed no files. Follow "No-change cards" in `~/.agents/skills/topiary/SKILL.md`. Drop an ask that has since been settled, such as a PR that merged or a promotion that already ran, after checking it.

## 3. Show one list

Number items across all sources, in this order. Within a group, put what unblocks the most first.

1. **Decisions**: the question in one line, the session's pick, and what it unblocks. Keep a session's questions together as 1a, 1b, 1c.
2. **Hands-on checks**: things only I can do, such as trying a phone build, with the exact steps and links.
3. **Approve where it runs**: production promotions, spending, public releases, deletions and anything irreversible. Name the tab to open.
4. **Handled**: what you cleared in step 2, one line each.

Mark an item whose tab is closed. Leave out sessions that are still working. End by saying I can reply "your picks", "your picks except 2b", or "walk these".

## 4. Pass my answers back

- Send each session its answers in one `intercom` `send`. Start with `From Tom, via desk:`, quote my words, then spell out each pick by the session's own question number.
- Send only what I answered. Never fill in a question I skipped or guess what I meant.
- For a closed tab, don't start a new session unless I ask. Give me the command to resume it: `pi --session <file>`.
- Never relay an approval for group 3, even if I give it here. Tell me which tab to say it in.
- Confirm in one line per session what you sent.
