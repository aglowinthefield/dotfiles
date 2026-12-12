# agent-skills-sync.ps1 - Windows twin of ~/.local/bin/agent-skills-sync.
#
# Keeps an install clone of each repo in $Repos at %LOCALAPPDATA%\agent-skills\<repo>
# that nobody edits, fast-forwards it to origin/main, and links every
# skills\<skill>\ at ~/.agents/skills/<skill> and ~/.claude/skills/<skill>.
# Agents load only what has landed on main. ~/code/<repo> is the checkout for
# editing; this script clones it when it is missing and otherwise leaves it alone. Links are directory junctions, which need neither
# admin nor Developer Mode. A real folder already in the way is moved to
# %LOCALAPPDATA%\agent-skills-sync\replaced, never deleted.
#
# The "agent-skills-sync" scheduled task runs this hourly.

$ErrorActionPreference = 'Continue'

$Owner = 'aglowinthefield'
$Repos = @('skills')
# Repos whose skills this script used to install. Their links and install
# clones are removed; their editing checkouts in ~/code are left alone.
$Retired = @('clearstack')

$Code = Join-Path $HOME 'code'
$Install = Join-Path $env:LOCALAPPDATA 'agent-skills'
$Agents = Join-Path $HOME '.agents\skills'
$Claude = Join-Path $HOME '.claude\skills'
$State = Join-Path $env:LOCALAPPDATA 'agent-skills-sync'

function Log($msg) { Write-Output "agent-skills-sync: $msg" }

New-Item -ItemType Directory -Force -Path $State, $Agents | Out-Null

function Edit-Clone($name) {
    $dir = Join-Path $Code $name
    if (Test-Path (Join-Path $dir '.git')) { return }
    New-Item -ItemType Directory -Force -Path $Code | Out-Null
    git clone --quiet "git@github.com:$Owner/$name.git" $dir
    if ($LASTEXITCODE -ne 0) { Log "could not clone $name to $dir" } else { Log "cloned $name to $dir for editing" }
}

function Sync-Repo($name) {
    $dir = Join-Path $Install $name
    $https = "https://github.com/$Owner/$name.git"
    if (-not (Test-Path (Join-Path $dir '.git'))) {
        New-Item -ItemType Directory -Force -Path $Install | Out-Null
        git clone --quiet $https $dir
        if ($LASTEXITCODE -ne 0) { Log "could not clone $https"; return $false }
        Log "installed $name"
        return $true
    }
    git -C $dir fetch --quiet origin main
    if ($LASTEXITCODE -ne 0) { Log "${name}: fetch failed; skills stay at the last synced commit"; return $true }
    $dirty = git -C $dir status --porcelain
    if (-not $dirty) { git -C $dir merge --ff-only --quiet origin/main 2>$null }
    if ($dirty -or $LASTEXITCODE -ne 0) {
        Write-Warning "agent-skills-sync: the install clone at $dir has local edits or commits, so its skills are stale. Move the work to $(Join-Path $Code $name) and delete $dir."
    }
    return $true
}

function Set-Link($target, $path) {
    $item = Get-Item -LiteralPath $path -Force -EA SilentlyContinue
    if ($item) {
        if ($item.LinkType) {
            if ($item.Target -contains $target) { return }
            $item.Delete()
        } else {
            New-Item -ItemType Directory -Force -Path (Join-Path $State 'replaced') | Out-Null
            $moved = Join-Path $State ("replaced\{0}.{1}" -f $item.Name, (Get-Date -Format 'yyyyMMddHHmmss'))
            Move-Item -LiteralPath $path -Destination $moved
            Log "moved the old $path to $moved"
        }
    }
    New-Item -ItemType Junction -Path $path -Target $target | Out-Null
}

foreach ($repo in $Repos) {
    Edit-Clone $repo
    if (-not (Sync-Repo $repo)) { continue }
    Get-ChildItem -Directory (Join-Path $Install "$repo\skills") -EA SilentlyContinue |
        Where-Object { Test-Path (Join-Path $_.FullName 'SKILL.md') } |
        ForEach-Object {
            Set-Link $_.FullName (Join-Path $Agents $_.Name)
            if (Test-Path (Join-Path $HOME '.claude')) {
                New-Item -ItemType Directory -Force -Path $Claude | Out-Null
                Set-Link $_.FullName (Join-Path $Claude $_.Name)
            }
        }
}

# Drop links to skills a repo no longer has (removed or renamed upstream).
foreach ($dir in @($Agents, $Claude)) {
    Get-ChildItem -LiteralPath $dir -Force -EA SilentlyContinue | Where-Object { $_.LinkType } | ForEach-Object {
        $t = @($_.Target)[0]
        foreach ($repo in $Repos) {
            $ours = ($t -like (Join-Path $Install "$repo\skills\*")) -or ($t -like (Join-Path $Code "$repo\skills\*"))
            if ($ours -and -not (Test-Path -LiteralPath $t)) {
                $_.Delete()
                Log "removed $($_.FullName); $repo no longer has it"
            }
        }
    }
}

# Remove what this script installed for retired repos.
foreach ($repo in $Retired) {
    foreach ($dir in @($Agents, $Claude)) {
        Get-ChildItem -LiteralPath $dir -Force -EA SilentlyContinue | Where-Object { $_.LinkType } | ForEach-Object {
            $t = @($_.Target)[0]
            if (($t -like (Join-Path $Install "$repo\skills\*")) -or ($t -like (Join-Path $Code "$repo\skills\*"))) {
                $_.Delete()
                Log "removed $($_.FullName); $repo is retired"
            }
        }
    }
    $clone = Join-Path $Install $repo
    if (Test-Path $clone) {
        Remove-Item -Recurse -Force -LiteralPath $clone
        Log "removed the $repo install clone"
    }
}
