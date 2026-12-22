#!/bin/sh
# Whether this Mac is on the Headscale network and sending traffic through an exit node.
# Shows only an icon while both hold, and names the problem when one doesn't.
set -eu

# status fails when Tailscale isn't running; an empty object then reads as "Off".
status=$(tailscale status --json 2>/dev/null) || status='{}'

printf '%s' "$status" | /usr/bin/jq -c '
  ([.Peer[]? | select(.ExitNode) | .DNSName | split(".")[0]] | first // "") as $exit
  | (if .BackendState == null then
      {text: "Off", state: "critical", status: "Tailscale is not running", action: "Open Tailscale", run: "open -a Tailscale"}
    elif .BackendState == "NeedsLogin" or .BackendState == "NeedsMachineAuth" then
      {text: "Log in", state: "critical", status: "Login needed", action: "Open Tailscale", run: "open -a Tailscale"}
    elif .BackendState == "Starting" then
      {text: "…", state: "warning", status: "Connecting"}
    elif .BackendState != "Running" then
      {text: "Off", state: "critical", status: "Disconnected", action: "Connect", run: "tailscale up"}
    elif .ExitNodeStatus == null then
      {text: "No exit", state: "warning", status: "Connected, no exit node", action: "Use exit node", run: "tailscale set --exit-node=auto:any"}
    elif .ExitNodeStatus.Online != true then
      {text: "Exit down", state: "critical", status: "Exit node is offline", action: "Stop using exit node", run: "tailscale set --exit-node="}
    elif .Self.Online != true then
      {text: "No server", state: "warning", status: "Headscale is unreachable"}
    else
      {text: "", state: "", status: "Connected"}
    end) as $s
  | {
      text: $s.text,
      icon: (if $s.state == "" then "lock.shield" else "exclamationmark.shield" end),
      state: $s.state,
      fields: {
        status: $s.status,
        exit: $exit,
        ip: (.Self.TailscaleIPs[0]? // ""),
        action: ($s.action // ""),
        run: ($s.run // "")
      }
    }'
