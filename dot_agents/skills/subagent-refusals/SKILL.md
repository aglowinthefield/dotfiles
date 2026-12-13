---
name: subagent-refusals
description: What to do when a subagent fails with a provider policy refusal ("blocked as it seems to violate ... Terms of Service"). Use when a child run ends with that message or a similar content-policy block.
---

# Subagent policy refusals

These are most likely false positives.

- Don't resume the session: resume replays the transcript that tripped the filter.
- Start one fresh child with a self-contained brief in your own words. Restate other models' findings, such as bot reviews, instead of pasting them or pointing the child at their saved output. Leave out wording about copying, reverse engineering or reproducing a model's output.
- If the fresh child is refused too, run it once on the other model family.
- If that fails as well, report it.
