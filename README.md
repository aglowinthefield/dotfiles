# Dotfiles

Personal [chezmoi](https://www.chezmoi.io/) configuration for macOS, Arch Linux,
and Windows. It manages shells, terminals, Neovim, and coding agent tools.

## Setup

[Install chezmoi](https://www.chezmoi.io/install/) and read the guide for your
platform. Initialize the source and preview changes before applying:

```sh
chezmoi init aglowinthefield/dotfiles
chezmoi status
chezmoi diff
chezmoi apply --dry-run --verbose
```

Review any removals and setup scripts before running `chezmoi apply`. To deploy
configuration without running scripts, use `chezmoi apply --exclude scripts`
after reviewing the diff.

## Guides

- [macOS and Arch setup and maintenance](docs/setup.md), including project Node setup.
- [Windows setup and scheduled maintenance](docs/windows.md).
- [Neovim setup, verification, and plugin updates](docs/neovim.md).

## Source tree

- [Package lists](.chezmoidata/packages.yaml) define what bootstrap installs.
- [Setup scripts](.chezmoiscripts/) handle package installation and scheduled jobs.
- [Repository guidance](AGENTS.md) covers edits and validation.

Edit the source templates rather than overwriting generated files. Keep secrets
and machine-local SSH settings out of the repository.
