# Run with pwsh -NoProfile -File tests/sysupdate.test.ps1. Requires chezmoi on PATH.
$ErrorActionPreference = 'Stop'
$root = Join-Path $PSScriptRoot '..'
$sysupdate = Join-Path $root 'dot_local/bin/sysupdate.ps1'
$registration = Join-Path $root '.chezmoiscripts/run_onchange_after_60_register-sysupdate-task.ps1.tmpl'
$realChezmoi = (Get-Command chezmoi -CommandType Application).Source
$engine = (Get-Process -Id $PID).Path
$fixture = Join-Path ([IO.Path]::GetTempPath()) "test sysupdate $([guid]::NewGuid())"
$null = New-Item -ItemType Directory -Path $fixture
# /var can be a symlink on macOS. Keep fixture roots on the physical path.
if ($IsMacOS) {
    Push-Location -LiteralPath $fixture
    try { $fixture = & /bin/pwd -P } finally { Pop-Location }
}

function Assert($condition, $message) {
    if (-not $condition) { throw $message }
}

function scoop {
    $calls.Add("scoop $args")
    if ($args[0] -eq 'status') {
        [pscustomobject]@{ PSTypeName = 'ScoopStatus'; Name = 'dummy' }
    } elseif ($scoopFails -and $args.Count -eq 1 -and $args[0] -eq 'update') {
        & $engine -NoProfile -Command '[Console]::Out.WriteLine("SECRET_MARKER"); [Console]::Error.WriteLine("SECRET_MARKER"); exit 17'
    }
}
function winget {
    $calls.Add("winget $args")
    if ($wingetNoUpgrade) { $global:LASTEXITCODE = [int]0x8A15002B }
}
function chezmoi {
    $calls.Add("chezmoi $args")
    if ($chezmoiFails) { throw 'SECRET_MARKER' }
    '+ SECRET_MARKER'
}
function rustup { $calls.Add("rustup $args") }
function uv { $calls.Add("uv $args") }
function npm { $calls.Add("npm $args") }
function gh { $calls.Add("gh $args") }
function Get-CimInstance { [pscustomobject]@{ DeviceID = 'C:'; Size = 10GB; FreeSpace = 2GB } }
function Clear-RecycleBin { $calls.Add('recycle bin') }
function New-Object {
    param($ComObject)
    Assert ($ComObject -eq 'Microsoft.Update.Session') 'Unexpected COM session'
    $calls.Add('Windows Update search')
    $session = [pscustomobject]@{}
    $session | Add-Member ScriptMethod CreateUpdateSearcher { $this }
    $session | Add-Member ScriptMethod Search {
        [pscustomobject]@{ ResultCode = $searchCode; Updates = @('SECRET_MARKER') }
    }
    return $session
}

function Run-Sysupdate([hashtable]$flags, [int]$expectedCode) {
    $calls.Clear()
    $console = (& $sysupdate -Quiet @flags *>&1 | Out-String)
    $code = $LASTEXITCODE
    Assert ($code -eq $expectedCode) "Expected exit $expectedCode, got $code. Output: $console"
    Assert ($console -notmatch 'SECRET_MARKER') 'Raw command output reached the console'
    foreach ($log in (Get-ChildItem -LiteralPath $logDir -Filter 'sysupdate-*.log' -ErrorAction SilentlyContinue)) {
        Assert ((Get-Content -LiteralPath $log.FullName -Raw) -notmatch 'SECRET_MARKER') 'Raw command output reached the log'
    }
    return $console
}

function New-OldFile($path) {
    Set-Content -LiteralPath $path -Value 'fixture'
    [IO.File]::SetLastWriteTimeUtc($path, [DateTime]::UtcNow.AddDays(-40))
}

$previousProfile = $env:USERPROFILE
$previousLocalAppData = $env:LOCALAPPDATA
try {
    $env:USERPROFILE = Join-Path $fixture 'user profile'
    $env:LOCALAPPDATA = Join-Path $fixture 'local data'
    $logDir = Join-Path $env:LOCALAPPDATA 'sysupdate/logs'
    $cache = Join-Path $env:USERPROFILE 'scoop/cache'
    $temp = Join-Path $env:LOCALAPPDATA 'Temp'
    $oldDir = Join-Path $temp 'old directory'
    $null = New-Item -ItemType Directory -Path $logDir, $cache, $oldDir -Force
    $oldCache = Join-Path $cache '[old cache]'
    $oldTemp = Join-Path $temp 'old file'
    $newTemp = Join-Path $temp 'new file'
    $newChild = Join-Path $oldDir 'new child'
    New-OldFile $oldCache
    New-OldFile $oldTemp
    Set-Content -LiteralPath $newTemp, $newChild -Value 'fixture'
    [IO.Directory]::SetLastWriteTimeUtc($oldDir, [DateTime]::UtcNow.AddDays(-40))
    1..13 | ForEach-Object { New-OldFile (Join-Path $logDir "sysupdate-fixture-$_.log") }
    if (-not $IsWindows) {
        $outside = Join-Path $fixture 'outside temp'
        New-OldFile $outside
        $linkedFile = Join-Path $temp 'linked file'
        $null = New-Item -ItemType SymbolicLink -Path $linkedFile -Target $outside
    }

    $calls = [System.Collections.Generic.List[string]]::new()
    $scoopFails = $false
    $chezmoiFails = $false
    $wingetNoUpgrade = $false
    $searchCode = 2

    $output = Run-Sysupdate @{} 0
    $expectedChecks = 'scoop status --local', 'winget upgrade --disable-interactivity',
        'chezmoi --no-tty --no-pager --refresh-externals=never --skip-secrets diff', 'Windows Update search'
    Assert (($calls -join ';') -eq ($expectedChecks -join ';')) "Unintended scheduled action: $calls"
    Assert ($output -match '1 app\(s\)' -and $output -match 'undeployed changes' -and
        $output -match '1 pending Windows update' -and $output -match 'C:.*GB free' -and $output -match '0 failure\(s\), 2 notice') 'Missing report details'
    Assert ((Test-Path -LiteralPath $oldCache) -and (Test-Path -LiteralPath $oldTemp)) 'Report deleted a file'
    Assert (@(Get-ChildItem -LiteralPath $logDir -Filter 'sysupdate-fixture-*.log').Count -eq 13) 'Report pruned logs'

    $wingetNoUpgrade = $true
    $output = Run-Sysupdate @{} 0
    Assert ($output -match 'no applicable upgrades') 'WinGet can report no upgrades with a nonzero code'

    $chezmoiFails = $true
    $searchCode = 3
    $output = Run-Sysupdate @{} 1
    Assert ($output -match 'Chezmoi diff .* could not complete' -and $output -match 'Windows Update .*result 3' -and
        $output -match '2 failure\(s\), 0 notice') 'Check failures did not reach the summary'

    $scoopFails = $true
    $wingetNoUpgrade = $true
    $output = Run-Sysupdate @{ UpdateOnly = $true } 1
    Assert ($calls.Count -eq 8 -and $calls[0] -eq 'scoop update' -and $calls[1] -eq 'scoop update --all' -and
        $calls[2] -like 'winget upgrade --all *' -and $calls[-1] -eq 'gh extension upgrade --all') "Unexpected upgrade actions: $calls"
    Assert ($output -match 'Scoop manifest refresh failed \(exit 17\)' -and $output -match 'no applicable upgrades' -and
        $output -match '1 failure\(s\), 0 notice') 'Native failure was lost or affected later steps'
    Assert ((Test-Path -LiteralPath $oldCache) -and (Test-Path -LiteralPath $oldTemp)) 'Upgrade pruned files'

    $output = Run-Sysupdate @{ CleanOnly = $true } 0
    Assert ($calls.Count -eq 0) "Cleanup invoked an update or recycle bin command: $calls"
    Assert (-not (Test-Path -LiteralPath $oldCache) -and -not (Test-Path -LiteralPath $oldTemp)) 'Cleanup did not remove aged files'
    Assert ((Test-Path -LiteralPath $newTemp) -and (Test-Path -LiteralPath $newChild)) 'Cleanup removed a new or nested file'
    Assert (@(Get-ChildItem -LiteralPath $logDir -Filter 'sysupdate-*.log').Count -eq 12) 'Explicit cleanup did not retain 12 logs'
    1..13 | ForEach-Object { Set-Content -LiteralPath (Join-Path $logDir "sysupdate-recent-$_.log") -Value 'fixture' }
    $null = Run-Sysupdate @{ CleanOnly = $true } 0
    Assert (@(Get-ChildItem -LiteralPath $logDir -Filter 'sysupdate-recent-*.log').Count -eq 13) 'Cleanup removed a recent log'
    if (-not $IsWindows) {
        Assert ((Test-Path -LiteralPath $linkedFile) -and (Test-Path -LiteralPath $outside)) 'Cleanup followed or removed a link'
    }

    $null = Run-Sysupdate @{ UpdateOnly = $true; CleanOnly = $true } 2
    Assert ($calls.Count -eq 0) 'Conflicting modes ran maintenance'

    $config = Join-Path $fixture 'chezmoi.toml'
    Set-Content -LiteralPath $config -Value ''
    $windowsScript = Join-Path $fixture 'registration.ps1'
    Get-Content -LiteralPath $registration -Raw |
        & $realChezmoi --config $config --source $root --destination $fixture execute-template --override-data '{"chezmoi":{"os":"windows"}}' |
        Set-Content -LiteralPath $windowsScript
    Assert ($LASTEXITCODE -eq 0) 'Windows template did not render'
    $other = Get-Content -LiteralPath $registration -Raw |
        & $realChezmoi --config $config --source $root --destination $fixture execute-template --override-data '{"chezmoi":{"os":"linux"}}'
    Assert ($LASTEXITCODE -eq 0 -and -not $other) 'Registration rendered outside Windows'

    function New-ScheduledTaskAction($Execute, $Argument) { @{ Execute = $Execute; Argument = $Argument } }
    function New-ScheduledTaskTrigger { param([switch]$Weekly, $DaysOfWeek, $At) @{ Weekly = $Weekly; Day = $DaysOfWeek; At = $At } }
    function New-ScheduledTaskSettingsSet {
        param([switch]$StartWhenAvailable, [switch]$DontStopIfGoingOnBatteries, [switch]$AllowStartIfOnBatteries,
            $ExecutionTimeLimit, $MultipleInstances)
        @{ MultipleInstances = $MultipleInstances }
    }
    function Register-ScheduledTask {
        param($TaskName, $Action, $Trigger, $Settings, $Description, [switch]$Force)
        $calls.Add($TaskName)
        Assert ($Force -and $Trigger.Weekly -and $Trigger.Day -eq 'Sunday' -and $Trigger.At -eq '11:00am') 'Existing weekly task was not replaced'
        Assert ($Action.Execute -eq (Join-Path $PSHOME 'pwsh.exe') -and [IO.Path]::IsPathFullyQualified($Action.Execute)) 'Task depends on PATH'
        $expectedArgs = "-NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -File `"$installedScript`" -Quiet"
        Assert ($Action.Argument -eq $expectedArgs) 'Task is not configured for checks only with a quoted script path'
    }

    $installedScript = Join-Path $env:USERPROFILE '.local/bin/sysupdate.ps1'
    try {
        & $windowsScript
        throw 'Missing deployed script unexpectedly registered the task'
    } catch {
        Assert ($_.Exception.Message -match 'sysupdate.ps1 is missing') 'A missing deployed script must fail registration'
    }
    Assert ($calls.Count -eq 0) 'Registered a task for a missing script'
    $null = New-Item -ItemType Directory -Path (Split-Path $installedScript) -Force
    Copy-Item -LiteralPath $sysupdate -Destination $installedScript
    & $windowsScript
    Assert ($calls.Count -eq 1 -and $calls[0] -eq 'sysupdate') 'Existing task name was not reused'
    Write-Host 'sysupdate checks, upgrades, cleanup, and task registration passed with stubs.'
} finally {
    $env:USERPROFILE = $previousProfile
    $env:LOCALAPPDATA = $previousLocalAppData
    Remove-Item -LiteralPath $fixture -Recurse -Force
}
