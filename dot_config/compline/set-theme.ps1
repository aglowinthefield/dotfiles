# Switch the Look launcher and the YASB bar between Compline (dark) and Lauds
# (light), the two palettes from github.com/jblais493/compline.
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
        text = '#e0dcd4'; accentText = '#1a1d21'; hover = '#3d424a'
        mutedBG = '#22262b'; border = '#3d424a'; redFlash = '#cdacac'; subtext = '#8b919a'
    }
    light = @{
        background = '#f0efeb'; background2 = '#e0dcd4'; accent = '#5a6b7a'
        text = '#1a1d21'; accentText = '#f0efeb'; hover = '#d8d6d3'
        mutedBG = '#e5e3e0'; border = '#d8d6d3'; redFlash = '#8b6666'; subtext = '#5f5c58'
    }
}[$Mode]

# YASB reloads on its own when an imported stylesheet changes.
$yasb = Join-Path $env:USERPROFILE '.config\yasb\compline_colors.css'
$css = ":root {`n" + (($palette.GetEnumerator() | Sort-Object Name | ForEach-Object { "    --$($_.Key): $($_.Value);" }) -join "`n") + "`n}`n"
# Windows PowerShell 5.1 adds a byte-order mark to UTF-8, so write the bytes directly.
$utf8 = New-Object System.Text.UTF8Encoding($false)
[IO.File]::WriteAllText($yasb, $css, $utf8)

# Look keeps colors as 0-1 floats in ~/.look/config. It draws the tint at about
# 76% brightness when ui_tint_opacity is 1, which is invisible on a dark fill but
# turns a light one grey. Values above 1 are accepted and brighten the fill, so
# light mode uses 50 to land within a few levels of Lauds' background.
function ToFloats([string]$hex) {
    $n = [Convert]::ToInt32($hex.TrimStart('#'), 16)
    @((($n -shr 16) -band 255), (($n -shr 8) -band 255), ($n -band 255)) | ForEach-Object { [math]::Round($_ / 255, 3) }
}
$bg = ToFloats $palette.background
$fg = ToFloats $palette.text
$bd = ToFloats $palette.border
$look = @{
    ui_theme = 'custom'
    ui_tint_opacity = if ($Mode -eq 'light') { 50 } else { 1.0 }
    ui_tint_red = $bg[0]; ui_tint_green = $bg[1]; ui_tint_blue = $bg[2]
    ui_font_red = $fg[0]; ui_font_green = $fg[1]; ui_font_blue = $fg[2]
    ui_border_red = $bd[0]; ui_border_green = $bd[1]; ui_border_blue = $bd[2]
}
$config = Join-Path $env:USERPROFILE '.look\config'
if (Test-Path $config) {
    $text = Get-Content $config -Raw
    foreach ($k in $look.Keys) {
        $text = $text -replace "(?m)^$k=.*", "$k=$($look[$k])"
    }
    [IO.File]::WriteAllText($config, $text, $utf8)
    $lookapp = Join-Path $env:USERPROFILE 'scoop\apps\look\current\lookapp.exe'
    if (Test-Path $lookapp) { & $lookapp reload-config *>&1 | Out-Null }
}
