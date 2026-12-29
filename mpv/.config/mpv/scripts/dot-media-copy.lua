-- Gives each mpv a socket of its own, so `dot overlay copy` can keep it drawing
-- while its workspace is hidden: with Vulkan, mpv otherwise stops in about half
-- of all leavings and the copy shows a still picture. Nothing else uses it, and
-- a socket you or a launcher already asked for is left alone.
local runtime = os.getenv("XDG_RUNTIME_DIR")

if runtime and mp.get_property("input-ipc-server", "") == "" then
  mp.set_property("input-ipc-server", runtime .. "/dot-mpv-" .. mp.get_property("pid") .. ".sock")
end
