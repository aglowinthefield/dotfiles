function neko --description 'Watch Neko Capital balances and trading results'
    watch -d -n 15 'cd "$HOME/garden/neko-capital" || exit 1
        node neko.mjs status | grep -E "^(Guardian|Worker|Safe|Treasury|Stop)"
        echo
        node neko.mjs score'
end
