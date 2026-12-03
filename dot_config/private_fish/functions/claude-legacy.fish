# Claude Code on the legacy account (tom.auty@gmail.com). Its sign-in lives in
# ~/.claude-legacy, which shares settings, skills, agents, hooks and plugins
# with ~/.claude through symlinks. Plain `claude` stays on tom@somewhere.garden.
function claude-legacy --wraps claude --description 'Claude Code on the legacy account'
    CLAUDE_CONFIG_DIR=$HOME/.claude-legacy command claude $argv
end
