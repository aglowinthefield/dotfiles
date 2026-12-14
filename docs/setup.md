# Workstation setup and maintenance

Chezmoi provisions packages and Fish on macOS and Arch without changing the login
shell. For Windows, see [Windows setup](windows.md).

1. Check platform prerequisites: Homebrew and Xcode Command Line Tools on macOS,
   or `pacman` and `sudo` on Arch.
2. Review `chezmoi diff` and `chezmoi apply --dry-run --verbose` before applying.
3. For config only, use `chezmoi apply --exclude scripts` after reviewing the diff.

Use an interactive session for elevation or credential prompts.

macOS provisions Geist Mono for Kitty. Install other fonts separately; existing
fonts stay installed. Setup leaves Spotlight indexing and Developer Tools
permissions unchanged.

To make Fish the login shell, check `command -v fish` against `/etc/shells`.
Approve changes to that list separately, then use the OS's `chsh`.

## Project Node

From the repo root, run `fnm install` if the version in `.nvmrc` or `.node-version`
is missing. Check the version before running project commands.

On macOS and Linux, put `~/.local/share/node-shims` first on the agent's `PATH`.
The shims honor the nearest numeric pin, fail if that version is missing, and
use the next executable on `PATH` if there's no pin. To check without shell startup:

```sh
env PATH="$HOME/.local/share/node-shims:$PATH" node --version
env PATH="$HOME/.local/share/node-shims:$PATH" npm --version
```

On Windows, run these from the repo root in the same PowerShell process as
the project commands (a `-NoProfile` process is enough):

```powershell
$fnmEnvironment = fnm env --shell powershell
if ($LASTEXITCODE -ne 0) { throw 'Could not initialize fnm' }
$fnmEnvironment | Out-String | Invoke-Expression
fnm use
if ($LASTEXITCODE -ne 0) { throw 'Run fnm install for this repo first' }
node --version
npm.cmd --version
```

## Upgrades and cleanup

Use `brew upgrade` on macOS or `yay -Syu` on Arch after reviewing the upgrades.
Brew Bundle installs missing packages without requesting routine upgrades.

Use `docker rm -v` to remove stopped disposable containers with their anonymous
volumes. The macOS daily job catches unused anonymous volumes on the default
local Colima profile only, and skips Docker API versions older than 1.42.
See `~/Library/Logs/docker-volume-prune.log`.
