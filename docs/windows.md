# Windows setup

Machine choices live in `~/.config/chezmoi/chezmoi.toml`, under `[data]`:

```toml
[data]
windowsDesktop = false
windowsExtraApps = false
windowsExtraFonts = false
```

Keep the generated interpreter sections: the first bootstrap runs with built-in
Windows PowerShell through cmd, then setup scripts run with PowerShell 7's
absolute install path and `-NoLogo -NoProfile -File`.

The default includes the existing Windows-compatible configs for PowerShell,
Windows Terminal, Git, SSH, Neovim, herdr configs, and agent tools. Package
installation includes terminal/editor development dependencies, 1Password for
Git signing and SSH, and JetBrains Mono and Recursive fonts used by the terminal
configs. Starship and fzf are included for the PowerShell profile.
Windows does not install psmux/tmuxpanel or manage tmux configs. After package
installation, setup installs missing PSFzf, CompletionPredictor, and PSReadLine
modules for the current user, then installs herdr using its official stable
installer if it is absent. Existing herdr installations are preserved.
The Linux tmux configuration is preserved.
Alacritty is no longer installed or configured on any platform.

Optional bundles:

- `windowsDesktop`: komorebi, whkd, and yasb (WinGet packages and configs),
  the Raycast launcher (Microsoft Store), komorebi long-path setup, sign-in autostart
  for all of them, and the WHKD_CONFIG_HOME environment variable. See [Tiling desktop](#tiling-desktop).
- `windowsExtraApps`: the remaining Scoop and winget apps, including Blender,
  Adobe Creative Cloud, Docker, Steam, VirtualBox, and Visual Studio.
- `windowsExtraFonts`: the existing full Nerd Font collection.

Disabling a bundle stops managing/installing it; it does not uninstall apps,
delete previously applied configs, or undo previously enabled autostart.
Other existing setup scripts, including registry tweaks and the sysupdate
scheduled task, remain enabled. Review the dry run before the first application.
Each full apply first uses WinGet to install or upgrade the latest stable
PowerShell 7 using its MSI installer. WinGet/App Installer must be available;
installation can require Windows elevation. Failed installation stops the apply.
PowerShell does not need to be installed or on PATH beforehand. Windows Terminal's
default profile launches `%ProgramFiles%\PowerShell\7\pwsh.exe` explicitly, so it
uses the upgraded stable version rather than Windows PowerShell 5.1 or a preview.
Updates occur when applying, not each time a terminal tab opens. Open a new tab
after updating; an already-running shell keeps its existing version.

Windows excludes Fish, Unix Node shims, shell hook wrappers,
and the currently Unix-only reviewr plugin configuration/keybinding. Agent
hooks invoke Python directly with a machine-specific absolute script path.
Claude and Codex hook settings are seeded only when absent (`create_` files),
so existing local hook settings are preserved and need updating separately.
Use the [project Node setup](setup.md#project-node) when a repo pins Node;
Scoop's unpinned Node is the default for other commands.

## Weekly maintenance

The `sysupdate` task runs on Sundays at 11:00. After reviewing the chezmoi
preview, apply it to replace any existing task with the check-only definition.
Task Scheduler records a nonzero result when a check fails. The log in
`%LOCALAPPDATA%\sysupdate\logs` names the failed step without recording raw
command output.

Run the same checks or opt in to one maintenance action:

```powershell
& ~/.local/bin/sysupdate.ps1             # Check package status, dotfiles, Windows Update, and disk space
& ~/.local/bin/sysupdate.ps1 -UpdateOnly # Upgrade installed packages and tools, including ones outside the manifest
& ~/.local/bin/sysupdate.ps1 -CleanOnly  # Prune files without upgrading packages
```

The default checks use local Scoop manifests and the local chezmoi checkout.
Run `winget upgrade` without `--all` to see available upgrades and review any
source agreements if the scheduled WinGet check fails. Chezmoi checks skip
secret templates; use the full diff and dry run below before applying. Review
and install Windows updates in Settings.

Cleanup removes only top-level files older than 30 days in `~/scoop/cache` and
older than 7 days in `%LOCALAPPDATA%\Temp`. It prunes logs older than 30 days and
keeps at least 12. It leaves subdirectories, links, system temp, and the recycle bin alone.

## Tiling desktop

komorebi tiles windows, whkd sends it shortcuts, and YASB shows the workspaces
in a bar at the top. Explorer and the Windows taskbar stay in place.

| Shortcut | Action |
| --- | --- |
| Alt+H/J/K/L | Focus left/down/up/right |
| Alt+Shift+H/J/K/L | Move the focused tile |
| Ctrl+Alt+H/J/K/L | Grow the focused tile toward that side |
| Ctrl+Alt+Shift+H/J/K/L | Shrink the focused tile from the opposite side |
| Alt+1/2/3 | Switch to Work/Read/Chat |
| Alt+Shift+1/2/3 | Send a window to Work/Read/Chat |
| Alt+F | Toggle floating |
| Alt+M | Toggle monocle |
| Alt+R | Retile |
| Alt+E | Open rustyfiles |
| Alt+Shift+P | Pause or resume shortcuts |

- `~/.config/komorebi/komorebi.json` holds layouts, gaps, borders, animation
  and app rules. Apply an edit to the running komorebi with
  `komorebic replace-configuration <path>`. It keeps the running value of any
  key the file leaves out, so write reverted values out instead of deleting them.
- `~/.config/whkd/whkdrc` holds the shortcuts. Restart whkd to apply them.
  Keep the table above in step with it.
- `~/.config/yasb/` holds the bar. YASB reloads its YAML and CSS on its own.
  It copies the Mac's StableBar, so change both together. `widgets.mjs` prints
  the Claude, Codex and Tailscale text and needs Node.
- `applications.json` is a pinned copy of the community
  [application-specific configuration](https://github.com/LGUG2Z/komorebi-application-specific-configuration).
  Refresh it with `komorebic fetch-asc`, copy the fetched file over it, and
  review the diff. Put this machine's rules in `komorebi.json`: match an exact
  process with `Exe` + `Equals`, and a game library with `Path` + `StartsWith`
  ending in a backslash.
- Raycast is the launcher, on Alt+Space.
- The bar uses the Compline palette in dark mode and Lauds in light mode
  ([jblais493/compline](https://github.com/jblais493/compline)).
  `~/.config/compline/set-theme.ps1 [light|dark]` writes the YASB colors to
  `~/.config/yasb/compline_colors.css`. The Auto Dark Mode setup script
  registers it, so it runs on every switch. Run it with no argument to follow
  Windows' current theme.
- After an upgrade, run `komorebic check --komorebi-config ~/.config/komorebi/komorebi.json`.
  To stop everything, run `yasbc stop` and `komorebic stop --whkd`.

## Review and apply

Clone/init without applying, edit the local choices, and preview:

```powershell
chezmoi init aglowinthefield/dotfiles
chezmoi diff
chezmoi apply --dry-run --verbose
# When the config and preview are ready:
chezmoi apply
```

Git config enables 1Password SSH signing and rewrites GitHub HTTPS URLs to SSH.
Set up the 1Password SSH agent, the matching GitHub key, and op-ssh-sign before
using that config to commit or push. Confirm with `ssh -T git@github.com`.

## Pull and push

Pull separately from application so there is time to inspect updates:

```powershell
chezmoi git -- pull --rebase --autostash
chezmoi diff
chezmoi apply --dry-run --verbose
chezmoi apply
```

Edit managed source files with `chezmoi edit <target-path>`. If you edited a live
config, transfer the intended edits into its source file while preserving any
template conditionals. Do not re-add managed files or add secrets.

```powershell
chezmoi git -- diff
chezmoi diff
chezmoi git -- add <source-paths>
chezmoi git -- commit -m "Update Windows config"
chezmoi git -- push
```

The local `[data]` choices are machine-specific and are not pushed. The config
template preserves them when running `chezmoi init` again.
