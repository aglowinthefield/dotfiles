# macOS specific aliases. Ignored on every other OS via .chezmoiignore,
# since Homebrew is only installed on the laptops.
alias bup "brew update; brew upgrade"

# The auto-update footer tells you how to silence it on every run.
set -gx HOMEBREW_NO_ENV_HINTS 1
