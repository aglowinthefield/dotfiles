#!/bin/sh
# Current weather from Open-Meteo (no key, no account). Replaces the wttr.in package,
# which times out for hours at a time. Needs LAT, LON, PLACE and UNITS (metric|imperial).
set -e

url="https://api.open-meteo.com/v1/forecast?latitude=$LAT&longitude=$LON&timezone=auto&forecast_days=1"
url="$url&current=temperature_2m,apparent_temperature,relative_humidity_2m,wind_speed_10m,wind_direction_10m,weather_code,is_day"
url="$url&daily=temperature_2m_max,temperature_2m_min"

if [ "$UNITS" = imperial ]; then
  url="$url&temperature_unit=fahrenheit&wind_speed_unit=mph"
  degrees=F speed_unit=mph
else
  degrees=C speed_unit=km/h
fi

weather=$(curl -fsS --max-time 10 "$url")

read_json() {
  printf '%s' "$weather" | plutil -extract "$1" raw -o - -
}

round() { printf '%.0f' "$1"; }

temperature=$(round "$(read_json current.temperature_2m)")
feels_like=$(round "$(read_json current.apparent_temperature)")
humidity=$(read_json current.relative_humidity_2m)
wind=$(round "$(read_json current.wind_speed_10m)")
wind_degrees=$(read_json current.wind_direction_10m)
code=$(read_json current.weather_code)
is_day=$(read_json current.is_day)
high=$(round "$(read_json daily.temperature_2m_max.0)")
low=$(round "$(read_json daily.temperature_2m_min.0)")

# 16-point compass, from degrees.
points="N NNE NE ENE E ESE SE SSE S SSW SW WSW W WNW NW NNW"
set -- $points
shift $(( (wind_degrees * 2 + 22) / 45 % 16 ))
wind_direction=$1

# WMO weather code -> label and SF Symbol.
case "$code" in
  0)           condition="Clear";            icon=$([ "$is_day" = 1 ] && echo sun.max || echo moon.stars) ;;
  1)           condition="Mostly clear";     icon=$([ "$is_day" = 1 ] && echo cloud.sun || echo cloud.moon) ;;
  2)           condition="Partly cloudy";    icon=$([ "$is_day" = 1 ] && echo cloud.sun || echo cloud.moon) ;;
  3)           condition="Overcast";         icon=cloud ;;
  45|48)       condition="Fog";              icon=cloud.fog ;;
  51|53|55)    condition="Drizzle";          icon=cloud.drizzle ;;
  56|57)       condition="Freezing drizzle"; icon=cloud.sleet ;;
  61|63)       condition="Rain";             icon=cloud.rain ;;
  65)          condition="Heavy rain";       icon=cloud.heavyrain ;;
  66|67)       condition="Freezing rain";    icon=cloud.sleet ;;
  71|73|77)    condition="Snow";             icon=cloud.snow ;;
  75)          condition="Heavy snow";       icon=cloud.snow ;;
  80|81)       condition="Showers";          icon=cloud.rain ;;
  82)          condition="Heavy showers";    icon=cloud.heavyrain ;;
  85|86)       condition="Snow showers";     icon=cloud.snow ;;
  95)          condition="Thunderstorm";     icon=cloud.bolt.rain ;;
  96|99)       condition="Thunderstorm, hail"; icon=cloud.bolt.rain ;;
  *)           condition="Unknown";          icon=cloud ;;
esac

printf '{"text":"%s°%s","icon":"%s","tooltip":"%s","fields":{"place":"%s","condition":"%s"},"lists":{"details":[' "$temperature" "$degrees" "$icon" "$condition" "$PLACE" "$condition"
printf '{"label":"Feels like","value":"%s°%s"},' "$feels_like" "$degrees"
printf '{"label":"Humidity","value":"%s%%"},' "$humidity"
printf '{"label":"Wind","value":"%s %s %s"},' "$wind" "$speed_unit" "$wind_direction"
printf '{"label":"High","value":"%s°%s"},' "$high" "$degrees"
printf '{"label":"Low","value":"%s°%s"}' "$low" "$degrees"
printf ']}}\n'
