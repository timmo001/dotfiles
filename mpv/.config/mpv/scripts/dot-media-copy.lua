-- Gives each mpv a socket of its own, so `dot overlay copy` can ask it what it's
-- playing and from where. A socket you or a launcher already asked for is left
-- alone.
local utils = require("mp.utils")
local runtime = os.getenv("XDG_RUNTIME_DIR")

if not runtime then return end

local directory = runtime .. "/dot-mpv"

mp.command_native({
  name = "subprocess",
  playback_only = false,
  args = { "mkdir", "-p", "-m", "700", directory },
})

-- A killed mpv leaves its socket behind
for _, name in ipairs(utils.readdir(directory, "all") or {}) do
  local pid = name:match("^(%d+)%.sock$")

  if pid and not utils.file_info("/proc/" .. pid) then
    os.remove(directory .. "/" .. name)
  end
end

if mp.get_property("input-ipc-server", "") == "" then
  local path = directory .. "/" .. mp.get_property("pid") .. ".sock"

  mp.set_property("input-ipc-server", path)
  mp.register_event("shutdown", function() os.remove(path) end)
end
