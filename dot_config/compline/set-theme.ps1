# Switch the YASB bar between Compline (dark) and Lauds (light), the two
# palettes from github.com/jblais493/compline.
# Auto Dark Mode runs this on every light/dark switch. With no argument it
# follows Windows' current app theme.
param([ValidateSet('auto', 'light', 'dark')][string]$Mode = 'auto')

if ($Mode -eq 'auto') {
    $key = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize'
    $Mode = if ((Get-ItemProperty $key).AppsUseLightTheme -eq 1) { 'light' } else { 'dark' }
}

$palette = @{
    dark = @{
        background = '#1a1d21'; background2 = '#282c34'; accent = '#b4bcc4'
        text = '#f0efeb'; accentText = '#1a1d21'; hover = '#282c34'
        mutedBG = '#22262b'; border = '#3d424a'; redFlash = '#cdacac'; subtext = '#8b919a'
        track = '#3d424a'; warning = '#d4ccb4'
    }
    light = @{
        background = '#f0efeb'; background2 = '#e0dcd4'; accent = '#5a6b7a'
        text = '#1a1d21'; accentText = '#f0efeb'; hover = '#e0dcd4'
        mutedBG = '#e5e3e0'; border = '#b8b5b0'; redFlash = '#8b6666'; subtext = '#5f5c58'
        track = '#d8d6d3'; warning = '#8b7e52'
    }
}[$Mode]

# YASB reloads on its own when an imported stylesheet changes.
$yasb = Join-Path $env:USERPROFILE '.config\yasb\compline_colors.css'
$css = ":root {`n" + (($palette.GetEnumerator() | Sort-Object Name | ForEach-Object { "    --$($_.Key): $($_.Value);" }) -join "`n") + "`n}`n"
# Windows PowerShell 5.1 adds a byte-order mark to UTF-8, so write the bytes directly.
$utf8 = New-Object System.Text.UTF8Encoding($false)
[IO.File]::WriteAllText($yasb, $css, $utf8)
