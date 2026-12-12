---
name: herdr
description: How tabs get their names in the Herdr desktop app. Use when running inside Herdr and asked to name or rename a tab, or before calling `tab.rename`.
---

# Herdr tab names

The `tab-names` mod (source `~/code/herdr.garden`, a 0 px block in the `mine` layout) names each tab from what runs in it: pi's session name or Claude Code's task, a program's title, or a shell's folder.

Don't name tabs with `tab.rename`. The mod treats a renamed tab as named by hand and stops updating it. To change a pi tab's name, change the session name with `/name`.
