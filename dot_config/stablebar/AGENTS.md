# StableBar configuration

## Ownership and preservation
- This directory is chezmoi source; the target is `~/.config/stablebar` on macOS only.
- Edit this source in a dotfiles worktree, then inspect a targeted chezmoi diff before applying.
- Never use `chezmoi re-add` or overwrite source from a later live copy.
- Back up the live directory outside the source tree before changing it.
- Preserve appearance and behavior unless requested: `slim` theme, bar settings, layouts, widget order, package versions, and overrides.
- StableBar Settings writes the live file; reconcile intentional edits manually into source before applying.
- Ask before installing any dependency or changing package versions.

## Schema and composition
- `config.json` pins `$schema` to StableBar v0.20.0; the installed baseline is 0.20.0.
- [Pinned schema](https://raw.githubusercontent.com/stablebox/StableBar/v0.20.0/stablebar.schema.json) is the configuration contract; do not substitute the latest schema silently.
- [Configuration reference](https://github.com/stablebox/StableBar/blob/v0.20.0/docs/configuration.md) documents includes, templates, tokens, profiles, and overrides.
- Widgets have unique `id`, `type`, and `position`; positions are `left`, `notchLeft`, `center`, `notchRight`, or `right`.
- `widgets` defines local widgets; `packages` selects installed package IDs, versions, enabled flags, and settings.
- `widgetOrder` orders effective widget IDs; `widgetOverrides` customizes package widgets by ID without editing their files.
- Includes resolve relative to their containing file and apply in order before that file.
- Objects merge recursively; arrays replace except widgets concatenate, packages merge by ID, and profiles merge by name.
- `templates` shares widget properties; widget values override templates, and `widgetOverrides` applies last.
- `layout` and `popup.layout` compose fields and containers; colors use hex with alpha last, measurements use points, and icons use SF Symbols.

## Widget architecture
- Eight local built-ins cover coding agents (Pi reports through `~/.pi/agent/extensions/stablebar-agents.ts`), audio, menu-bar items, quick toggles, battery, clock, system stats, and workspaces (from Spaces).
- `weather` is a local widget, not a package: `widgets/weather.json` plus `widgets/weather.sh` read Open-Meteo for New Paltz (imperial, right side on built-in/monitor/vertical displays). The Store package used wttr.in, which times out for hours. Change place or units in the `environment` block of `weather.json`.
- `pomodoro` is a local widget on the left: `widgets/pomodoro.json` plus `widgets/pomodoro.sh`. Click starts or pauses, right-click opens its popup. Lengths in minutes are in its `environment` block; its state is in `~/.local/state/stablebar/pomodoro`.
- `headscale` is a local widget on the left: `widgets/headscale.json` plus `widgets/headscale.sh`. It shows only a shield while this Mac is connected and using an online exit node, and names the problem otherwise. The Store `tailscale` package does not show the exit node on the bar.
- Store packages are upstream code, so this source keeps none of their files: `config.json` pins each package's ID, version and settings, and StableBar installs the files into `packages/`. On a new machine, run `StableBar --install-package <id>` for each entry in `packages`.
- Installed: `now-playing` (Compact template, left override), `ai-usage` (Claude week only, plus the `~/.claude-legacy` account, and Codex).
- `ai-usage` caches responses in `ai-usage-*.json` beside `config.json`; those hold account IDs and email, so they stay out of this public source.
- `packages/compline/1.0.1` is the one package this source keeps: a hand-written theme (Compline by night, Lauds by day, palette from joshuablais/compline) with no Store origin. Installed versions are immutable, so change a color by adding the next version and pointing `theme.version` at it.
- Never edit installed package files; put local customization in root settings or overrides.
- For new custom widgets, keep one small JSON module and executable script per concern under `widgets/`; register JSON modules through `includes`.
- In chezmoi source, executable scripts use the `executable_` filename prefix, which is removed in the target.
- Prefer native providers and built-in tools; share templates only when properties actually repeat.

## Script safety and cost
- [Widget contract](https://github.com/stablebox/StableBar/blob/v0.20.0/docs/create-a-widget.md): commands run through `/bin/zsh -c`; script shebangs select their interpreter.
- Scripts return plain text or one JSON object with required `text`; optional `fields` and `lists` feed layouts and popups.
- Keep diagnostics on stderr and output small; JSON-escape every external value with a suitable serializer.
- Quote paths and variables; never evaluate event payloads, settings, or network data as shell code.
- Keep secrets out of Git, commands, output, and logs; pass settings through environment values rather than interpolated shell commands.
- Use explicit positive `timeout` and conservative `interval` seconds; `interval: null` means startup plus events/actions.
- Commands must terminate; do not spawn daemons, tight loops, or background children.
- Bound network time below the widget timeout and use HTTPS to fixed, reviewed hosts; validate and encode user-supplied URL components.
- A failed command preserves previous output with a warning; check failure behavior before adding a script.

## Validation and application
1. Validate the source `config.json` against the installed packages: copy it into a `mktemp -d` directory beside a `packages` symlink to `~/.config/stablebar/packages`, then run `/Applications/StableBar.app/Contents/MacOS/StableBar --validate` on the copy. It composes packages and includes without running scripts.
2. Syntax-check any new script under `widgets/` with its declared interpreter.
3. From the worktree root, run `chezmoi --source . status ~/.config/stablebar` and `chezmoi --source . diff --recursive ~/.config/stablebar`; inspect every removal.
4. Apply only this target with `chezmoi --source . apply ~/.config/stablebar`, then validate `~/.config/stablebar/config.json` with the same binary.
5. Compare the bar, widget positions, display filters, clock, menus, media controls, and weather popup before accepting a behavior change.
6. Commit the source changes; do not commit backup archives, credentials, caches, logs, or generated output.
- [CLI reference](https://github.com/stablebox/StableBar/blob/v0.20.0/docs/command-line.md) defines validation and live inspection commands.
