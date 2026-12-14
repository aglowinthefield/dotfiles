# Run with no mode switch to check for updates and report disk space.
# -UpdateOnly upgrades packages. -CleanOnly prunes old files. -Quiet omits colour.

[CmdletBinding()]
param(
    [switch]$UpdateOnly,
    [switch]$CleanOnly,
    [switch]$Quiet
)

if ($UpdateOnly -and $CleanOnly) {
    [Console]::Error.WriteLine('Choose either -UpdateOnly or -CleanOnly.')
    exit 2
}

$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $false
$failures = [System.Collections.Generic.List[string]]::new()
$notices = [System.Collections.Generic.List[string]]::new()

function Write-Log($message, $colour = 'Gray') {
    $message | Out-File -LiteralPath $logFile -Append -Encoding utf8
    if ($Quiet) { Write-Host $message } else { Write-Host $message -ForegroundColor $colour }
}

function Section($name) { Write-Log "`n==> $name" 'Green' }
function Info($message) { Write-Log "    $message" }
function Notice($message) { $notices.Add($message); Write-Log "    ! $message" 'Yellow' }
function Fail($message) { $failures.Add($message); Write-Log "    ! $message" 'Red' }

function Invoke-NativeStep($name, $command, [string[]]$arguments, [switch]$Optional, [string]$Result) {
    Section $name
    if (-not (Get-Command $command -ErrorAction SilentlyContinue)) {
        if ($Optional) { Info "$command not found; skipped" } else { Fail "$name could not run: $command not found" }
        return
    }

    try {
        # Scoop and some other tools have PowerShell shims. Check both status
        # signals and reset the native code so a shim cannot inherit a failure.
        $global:LASTEXITCODE = 0
        $output = & $command @arguments 2>$null 3>$null 4>$null 5>$null 6>$null
        $ok = $?
        $code = $LASTEXITCODE
    } catch {
        Fail "$name could not complete"
        return
    }

    # WinGet uses this HRESULT when no upgrade is applicable.
    if ($Result -in 'WinGetCheck', 'WinGetUpgrade' -and $code -eq [int]0x8A15002B) {
        Info 'no applicable upgrades'
    } elseif ($code -ne 0) {
        Fail "$name failed (exit $code)"
    } elseif (-not $ok) {
        Fail "$name could not complete"
    } elseif ($Result -eq 'Chezmoi' -and $output) {
        Notice 'dotfiles have undeployed changes; review with chezmoi diff before applying'
    } elseif ($Result -eq 'ScoopStatus') {
        $count = @($output | Where-Object { $_.PSObject.TypeNames -contains 'ScoopStatus' }).Count
        Info "$count app(s) need attention in local Scoop manifests; see scoop status --local for details"
    } elseif ($Result -eq 'WinGetCheck') {
        Info 'listing completed; run winget upgrade (without --all) to see available upgrades'
    } else {
        Info 'completed'
    }
}

function Invoke-UpdateChecks {
    Invoke-NativeStep 'Scoop status (local manifests)' 'scoop' @('status', '--local') -Result ScoopStatus
    Invoke-NativeStep 'WinGet upgrade listing' 'winget' @('upgrade', '--disable-interactivity') -Result WinGetCheck
    Invoke-NativeStep 'Chezmoi diff (local checkout)' 'chezmoi' @('--no-tty', '--no-pager', '--refresh-externals=never', '--skip-secrets', 'diff') -Result Chezmoi

    Section 'Windows Update (check only)'
    try {
        $searcher = (New-Object -ComObject Microsoft.Update.Session).CreateUpdateSearcher()
        $result = $searcher.Search('IsInstalled=0 and IsHidden=0')
        if ($result.ResultCode -ne 2) {
            Fail "Windows Update search did not succeed (result $($result.ResultCode))"
        } elseif ($result.Updates.Count -eq 0) {
            Info 'no pending Windows updates'
        } else {
            Notice "$($result.Updates.Count) pending Windows update(s); review and install via Settings"
        }
    } catch {
        Fail 'Windows Update search failed'
    }
}

function Invoke-PackageUpgrades {
    Invoke-NativeStep 'Scoop manifest refresh' 'scoop' @('update')
    Invoke-NativeStep 'Scoop apps' 'scoop' @('update', '--all')
    Invoke-NativeStep 'WinGet apps' 'winget' @('upgrade', '--all', '--include-unknown', '--silent',
        '--accept-source-agreements', '--accept-package-agreements', '--disable-interactivity') -Result WinGetUpgrade
    Invoke-NativeStep 'Rust toolchains' 'rustup' @('update') -Optional
    Invoke-NativeStep 'uv itself' 'uv' @('self', 'update') -Optional
    Invoke-NativeStep 'uv tools' 'uv' @('tool', 'upgrade', '--all') -Optional
    Invoke-NativeStep 'npm global packages' 'npm' @('update', '-g') -Optional
    Invoke-NativeStep 'GitHub CLI extensions' 'gh' @('extension', 'upgrade', '--all') -Optional
}

function Invoke-FilePrune($name, $path, $filter, $before, $keep = 0) {
    Section $name
    try {
        if (-not (Test-Path -LiteralPath $path -PathType Container)) {
            Info 'folder not present'
            return
        }
        # A redirected folder can point outside user-owned cleanup roots.
        for ($dir = Get-Item -LiteralPath $path -Force; $dir; $dir = $dir.Parent) {
            if ($dir.Attributes -band [IO.FileAttributes]::ReparsePoint) {
                Info 'linked folder; skipped'
                return
            }
        }
        $files = Get-ChildItem -LiteralPath $path -File -Force -Filter $filter |
            Where-Object { -not ($_.Attributes -band [IO.FileAttributes]::ReparsePoint) } |
            Sort-Object LastWriteTimeUtc -Descending | Select-Object -Skip $keep
        $removed = 0
        $failed = 0
        foreach ($file in $files) {
            try {
                $file.Refresh()
                if ($file.Exists -and $file.FullName -ne $logFile -and $file.LastWriteTimeUtc -lt $before -and
                    -not ($file.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
                    # File.Delete cannot delete a directory, even if it replaced a listed file.
                    [IO.File]::Delete($file.FullName)
                    $removed++
                }
            } catch { $failed++ }
        }
        Info "removed $removed file(s)"
        if ($failed) { Fail "$name could not remove $failed file(s)" }
    } catch { Fail "$name could not be scanned" }
}

function Write-DiskReport {
    Section 'Disk'
    try {
        $disks = Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=3'
        foreach ($disk in $disks) {
            $pct = 100 * $disk.FreeSpace / $disk.Size
            Info ('{0} {1:N1} GB free of {2:N1} GB ({3:N1}%)' -f $disk.DeviceID, ($disk.FreeSpace / 1GB), ($disk.Size / 1GB), $pct)
            if ($pct -lt 10) { Notice "$($disk.DeviceID) is under 10% free" }
        }
    } catch { Fail 'disk space query failed' }
}

try {
    $logDir = Join-Path $env:LOCALAPPDATA 'sysupdate\logs'
    $null = New-Item -ItemType Directory -Path $logDir -Force
    $logFile = Join-Path $logDir ('sysupdate-{0}-{1}.log' -f (Get-Date -Format 'yyyy-MM-dd_HHmmss_fffffff'), $PID)
    $mode = if ($UpdateOnly) { 'package upgrades' } elseif ($CleanOnly) { 'cleanup' } else { 'checks only' }
    Write-Log "sysupdate: $mode" 'Cyan'

    if ($UpdateOnly) {
        Invoke-PackageUpgrades
    } elseif ($CleanOnly) {
        $now = [DateTime]::UtcNow
        Invoke-FilePrune 'Scoop cache (>30 days)' (Join-Path $env:USERPROFILE 'scoop\cache') '*' $now.AddDays(-30)
        Invoke-FilePrune 'User temp (>7 days)' (Join-Path $env:LOCALAPPDATA 'Temp') '*' $now.AddDays(-7)
        Invoke-FilePrune 'Log retention (>30 days, keep 12)' $logDir 'sysupdate-*.log' $now.AddDays(-30) 12
    } else {
        Invoke-UpdateChecks
    }
    Write-DiskReport

    $colour = if ($failures.Count) { 'Red' } elseif ($notices.Count) { 'Yellow' } else { 'Green' }
    Write-Log "`nSummary: $($failures.Count) failure(s), $($notices.Count) notice(s)." $colour
    foreach ($failure in $failures) { Write-Log "  - $failure" 'Red' }
    Write-Log "log: $logFile" 'DarkGray'
} catch {
    [Console]::Error.WriteLine('sysupdate could not finish; check the log directory and permissions.')
    exit 1
}
if ($failures.Count) { exit 1 }
exit 0
