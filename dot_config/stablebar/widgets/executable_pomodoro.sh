#!/bin/sh
# Pomodoro timer. Without an argument, prints the widget's JSON and moves to the next
# phase when time is up; toggle, skip and reset are the click actions.
# Needs FOCUS, BREAK and LONG_BREAK in minutes. Every fourth break is a long one.
set -eu

dir="${XDG_STATE_HOME:-$HOME/.local/state}/stablebar"
file="$dir/pomodoro"
now=$(date +%s)
today=$(date +%F)

# end is the finish time while running; left is the seconds remaining while paused.
phase=idle end=0 left=0 count=0 day=$today
if [ -r "$file" ]; then read -r phase end left count day <"$file"; fi
if [ "$day" != "$today" ]; then count=0 day=$today; fi

save() {
  mkdir -p "$dir"
  echo "$phase $end $left $count $day" >"$file.$$"
  mv "$file.$$" "$file"
}

length() {
  case "$1" in
    focus) echo $((FOCUS * 60)) ;;
    break) echo $((BREAK * 60)) ;;
    long) echo $((LONG_BREAK * 60)) ;;
  esac
}

start() { phase=$1 end=$((now + $(length "$1"))) left=0; }
stop() { phase=idle end=0 left=0; }
rest() { if [ "$count" -gt 0 ] && [ $((count % 4)) = 0 ]; then start long; else start break; fi; }

case "${1:-}" in
  toggle)
    if [ "$phase" = idle ]; then start focus
    elif [ "$end" -gt 0 ]; then
      left=$((end - now)) end=0
      if [ "$left" -lt 1 ]; then left=1; fi
    else end=$((now + left)) left=0
    fi
    save; exit ;;
  skip)
    case "$phase" in focus) start break ;; break|long) start focus ;; esac
    save; exit ;;
  reset) stop; save; exit ;;
esac

if [ "$end" -gt 0 ] && [ "$now" -ge "$end" ]; then
  if [ $((now - end)) -gt 300 ]; then
    stop # The Mac slept through the end, so don't count it or ring late.
    save
  else
    if [ "$phase" = focus ]; then count=$((count + 1)); rest; else stop; fi
    save
    afplay /System/Library/Sounds/Glass.aiff || true
    "$STABLEBAR" --popup "$NAME" --open --duration 10 >/dev/null || true
  fi
fi

done_in_set=$((count % 4))
if [ "$phase" = long ]; then done_in_set=4; fi
case $done_in_set in 0) dots="○○○○" ;; 1) dots="●○○○" ;; 2) dots="●●○○" ;; 3) dots="●●●○" ;; 4) dots="●●●●" ;; esac

if [ "$phase" = idle ]; then
  printf '{"text":"","icon":"timer","fields":{"title":"Ready to focus","detail":"%s minutes","action":"Start","dots":"%s","today":"%s today"}}\n' \
    "$FOCUS" "$dots" "$count"
  exit
fi

case "$phase" in
  focus) title=Focus icon=timer state= ;;
  break) title=Break icon=cup.and.saucer state=active ;;
  long) title="Long break" icon=cup.and.saucer state=active ;;
esac
if [ "$end" -gt 0 ]; then
  left=$((end - now)) action=Pause detail="Until $(date -r "$end" '+%-I:%M %p')"
  interval=$((left % 60)) # Wake when the minute shown changes.
  if [ "$interval" = 0 ]; then interval=60; fi
else
  action=Resume detail=Paused icon=pause.fill state=muted interval=3600
fi
progress=$(echo "$left $(length "$phase")" | awk '{ printf "%.3f", 1 - $1 / $2 }')

minutes=$(((left + 59) / 60))
printf '{"text":"%sm","icon":"%s","state":"%s","interval":%s,"values":{"progress":%s},"fields":{"title":"%s","detail":"%s","action":"%s","active":"1","remaining":"%sm","dots":"%s","today":"%s today"}}\n' \
  "$minutes" "$icon" "$state" "$interval" "$progress" "$title" "$detail" "$action" "$minutes" "$dots" "$count"
