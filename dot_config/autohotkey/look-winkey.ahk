#Requires AutoHotkey v2.0
#SingleInstance Force

; Tapping the Windows key alone toggles Look. Win+<key> shortcuts still work.
; The first hotkey sends a dummy key so Windows does not open Start on release.
look := EnvGet("USERPROFILE") "\scoop\apps\look\current\lookapp.exe"

~LWin:: Send "{Blind}{vkE8}"
~LWin Up:: {
    if (A_PriorKey = "LWin")
        Run(look " --toggle")
}
