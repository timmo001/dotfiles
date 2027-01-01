-- May want to use 1.666667 (both)
local machine = require("hypr.lib.machine")

local is_virtual_machine = machine.is_virtual_machine()
local omarchy_gdk_scale = is_virtual_machine and 1 or 1.6
local omarchy_monitor_scale = is_virtual_machine and 1.0 or 1.6

hl.env("GDK_SCALE", tostring(omarchy_gdk_scale))
hl.env("QT_SCALE_FACTOR", tostring(omarchy_gdk_scale))

hl.monitor({ output = "DP-1", mode = "3840x2160@143.86Hz", position = "-1350x0", scale = omarchy_monitor_scale, transform = 1 })
hl.monitor({ output = "HDMI-A-2", mode = "3840x2160@240.00Hz", position = "0x504", scale = omarchy_monitor_scale })
hl.monitor({ output = "", mode = "preferred", position = "auto", scale = omarchy_monitor_scale })

-- Workspace setup renames 1 and 3 during work time and restores these afterwards
hl.workspace_rule({ workspace = "1", default_name = "Main", monitor = "DP-1", default = true })
hl.workspace_rule({ workspace = "2", default_name = "Terminal", monitor = "HDMI-A-2", default = true })
hl.workspace_rule({ workspace = "3", default_name = "Browser", monitor = "HDMI-A-2" })
hl.workspace_rule({ workspace = "4", default_name = "Apps", monitor = "HDMI-A-2" })
hl.workspace_rule({ workspace = "5", monitor = "HDMI-A-2" })
hl.workspace_rule({ workspace = "6", monitor = "HDMI-A-2" })

-- Open new browser and web app windows, and tiled overlay views, on whichever
-- workspace the right monitor shows, so they don't squeeze workspace 1's tiles
-- on the portrait one. Workspace rules in looknfeel.lua (Slack, Discord, the
-- work browser) still win, and workspace setup moves its own windows to
-- workspace 1.
o.window("(chromium|google-chrome|chrome-.+|at\\.yrlf\\.wl_mirror)", { monitor = "HDMI-A-2" })
-- The media screen's tile, a window of the Omarchy shell's
o.window({ class = "^org\\.quickshell$", title = "^Media screen$" }, { monitor = "HDMI-A-2" })
