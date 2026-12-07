#Requires AutoHotkey v2.0
#SingleInstance Force

; Tapping the Windows key alone toggles Raycast by sending its hotkey, Alt+Space.
; Win+<key> shortcuts still work. The first hotkey sends a dummy key so Windows
; does not open Start on release.
~LWin:: Send "{Blind}{vkE8}"
~LWin Up:: {
    if (A_PriorKey = "LWin")
        Send "!{Space}"
}
