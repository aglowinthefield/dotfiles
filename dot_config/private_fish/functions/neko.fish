function neko --description 'Watch Neko Capital balances and trading results'
    # watch is not a terminal, so force the CLI's colours and aligned columns; --color renders them.
    watch --color -d -n 15 'cd "$HOME/garden/neko-capital" || exit 1
        export FORCE_COLOR=1
        node neko.mjs status
        echo
        node neko.mjs score'
end
