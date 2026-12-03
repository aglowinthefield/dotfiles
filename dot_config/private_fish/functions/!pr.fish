function !pr --description 'Open a pull request in the browser: !pr <number>'
    gh pr view $argv --web
end
