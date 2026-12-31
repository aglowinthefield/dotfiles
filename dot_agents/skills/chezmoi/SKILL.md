---
name: chezmoi
description: How to work on this user's chezmoi-managed dotfiles — the source repo, template and hostname conventions, secret handling, and the failure modes that have bitten before. Use whenever the task touches dotfiles, ~/.local/share/chezmoi, a chezmoi command (status/diff/apply/re-add/add), or a config file that turns out to be chezmoi-managed.
---

# Working on the chezmoi dotfiles

Source: `~/.local/share/chezmoi`. Remote `aglowinthefield/dotfiles`, branch `main`.
**The repo is public.** Everything below about secrets follows from that.

Machines: an Arch home server, a headless server with no signing agent, macOS
laptops and Windows. The templates branch on `.chezmoi.hostname` where one machine
needs something the others don't. `.chezmoi.os` is `darwin` / `linux` / `windows`.

## The loop

1. **Pull first**, always: `chezmoi git pull -- --rebase`. Expect uncommitted source
   edits or unpushed commits on any given machine — rebase onto `origin/main` rather
   than merging, and surface conflicts rather than resolving them silently.
2. **Show `chezmoi status` and `chezmoi diff` and walk the user through it before
   applying anything.** `chezmoi apply` needs `--force` where the target changed since
   chezmoi last wrote it — that friction is deliberate. Treat every removal in the diff
   as possible data loss and ask.
3. **When the live file is better than the source, fix the source template** — add an
   OS or hostname conditional — then apply. Never apply over a good live config, and
   never resolve the difference by deleting the machine-specific behaviour. If a
   setting only makes sense on one machine, make it conditional.
4. **Commit and push only once it validates.** Commits are SSH-signed via 1Password;
   `git log --format='%G?'` should print `G`.

## Templates

Conditionals are the whole design; look at `empty_dot_gitconfig.tmpl` and
`dot_config/starship.toml.tmpl` for the house style — `{{- if eq .chezmoi.os "darwin" }}`
/ `{{- if eq .chezmoi.hostname "<host>" }}`, with a comment saying *why* the branch
exists, not what it does.

**Never run `chezmoi re-add`, or `chezmoi add` on a file chezmoi already manages.** A
live file that differs from the source is usually stale, and a blanket sync once undid
two weeks of commits. On a `.tmpl` file, `re-add` also flattens the conditionals and
drops every comment. Merge changes into the source by hand and show the user the result.

## Secrets

- Personal API keys live in Doppler: workplace somewhere.garden, project `sorcery`,
  config `sorcery`. Shells don't load them: a command that needs one gets it from
  `with-key NAME command`. A key that belongs to one service goes in that service's own
  Doppler project (`mochi`, `parcels`, `impression`).
- Doppler picks its login by folder. `~/.config/sorcery` has the personal login; `/` may
  be the work one, so pass `--scope ~/.config/sorcery` to every personal call.
- New machine: `mkdir -p ~/.config/sorcery`, then `doppler login --scope
  ~/.config/sorcery`. On macOS the login sits in the keychain, so it can't be read over SSH.
- Add or rotate a key once, from any machine, with the value on stdin:
  `doppler secrets set NAME --scope ~/.config/sorcery -p sorcery -c sorcery`.
- Never commit a secret.

## Claude Code config

`~/.claude/settings.json` is written by tooling at runtime — herdr installs its own
session hook — so it is managed as `create_private_settings.json`: chezmoi seeds a new
machine and then never touches it again. To change
the baseline, edit the source; the live file on an existing machine stays under the
tools' ownership.

The source deliberately omits two things. The `hooks` block hardcodes absolute fnm node
paths (one of them PID-scoped) that are valid on exactly one machine.
`autoMode.environment` names the Tailscale IP, the home server's login user and a list of
credential file paths — **the repo is public**. Let the tools regenerate both locally.

`~/.claude/settings.local.json` is machine-local by design and stays unmanaged.

## `.chezmoiignore`

Patterns match the **target path relative to `$HOME`**, not the source name and not a
basename. A bare `komorebi.json` only ever matched `~/komorebi.json` — which is why the
real `.config/komorebi/komorebi.json` kept applying to macOS for months. Always write
the full target path. Also: the file is itself a template, so scope Windows-only and
single-host entries inside `{{- if ... }}` blocks rather than ignoring globally.

## Failure modes seen before

- An **alacritty `import` path that doesn't exist fails silently** — you get alacritty's
  default `#1a1a1a` and no error. Verify the theme file actually exists at the
  templated path after any change to the checkout prefix.
- **A setting parked in the wrong OS block never applies and never complains.** Both
  an old API key loader and `ENABLE_LSP_TOOL` sat inside `linux` for a long time and so
  were dead on macOS. When something "should already work" but doesn't, check which
  conditional it's nested in before debugging the tool.
- `run_once_*` scripts only run once per machine, keyed on content — renaming or
  editing one re-runs it. `run_onchange_*` re-runs on content change. Check
  `.chezmoiscripts/` before adding provisioning logic elsewhere.
