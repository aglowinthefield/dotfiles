local root = vim.fn.getcwd() .. "/dot_config/nvim"
local sandbox = vim.fn.tempname()
vim.fn.mkdir(sandbox .. "/data/lazy/lazy.nvim", "p")

local ok, err = xpcall(function()
  vim.opt.rtp:prepend(root)
  local stdpath = vim.fn.stdpath
  vim.fn.stdpath = function(kind)
    if kind == "data" or kind == "state" then
      return sandbox .. "/" .. kind
    end
    return stdpath(kind)
  end
  vim.fn.system = function()
    error("unexpected external command during startup")
  end
  vim.api.nvim_list_uis = function()
    return { {} }
  end

  local operations = {}
  local setup_opts
  package.loaded.lazy = {
    setup = function(opts)
      setup_opts = opts
    end,
    update = function()
      operations[#operations + 1] = "update"
    end,
    check = function()
      operations[#operations + 1] = "check"
    end,
  }

  dofile(root .. "/init.lua")
  assert(setup_opts, "startup did not set up lazy.nvim")
  vim.api.nvim_exec_autocmds("UIEnter", { modeline = false })
  vim.api.nvim_exec_autocmds("User", { pattern = "VeryLazy", modeline = false })

  -- Drain work scheduled by startup callbacks without sleeping for a fixed duration.
  local drained = false
  vim.schedule(function()
    drained = true
  end)
  assert(vim.wait(1000, function()
    return drained
  end), "startup callbacks did not drain")
  assert(#operations == 0, "UI startup requested plugin maintenance: " .. table.concat(operations, ", "))
  assert(not (setup_opts.checker or {}).enabled, "UI startup enabled lazy.nvim's periodic update checker")
  assert(not vim.uv.fs_stat(sandbox .. "/state/lazy-auto-update"), "UI startup wrote an update stamp")
end, debug.traceback)

vim.fn.delete(sandbox, "rf")
assert(ok, err)
print("PASS: UI startup does not request plugin maintenance or write an update stamp")
