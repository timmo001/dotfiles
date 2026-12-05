-- Scale, resolution and arrangement are set from the monitor panel in the top
-- bar, as are refresh rate and rotation, and saved for each monitor in
-- ~/.local/state/omarchy/monitors/settings. This file is for what the panel
-- doesn't cover, and it loads after Omarchy's defaults. A choice made in the
-- panel still wins for that monitor, unless the panel's choices are switched
-- off below.
--
-- See https://wiki.hypr.land/Configuring/Basics/Monitors/
-- List current monitors and supported resolutions with: hyprctl monitors all

-- Ignore the monitor panel's saved choices, so this file alone sets every
-- monitor, such as to keep the same setup in your dotfiles across machines.
-- The panel's changes then last only until Hyprland reloads. With the panel
-- off, match a monitor by its description rather than the port it's in:
-- hl.monitor({ output = "desc:Dell Inc. DELL U2723QE", mode = "preferred", position = "auto", scale = 1.5 })
-- omarchy_monitor_panel_settings = false

-- Scale every monitor without a choice of its own (Omarchy picks "auto").
-- hl.monitor({ output = "", mode = "preferred", position = "auto", scale = 1.6 })

-- GTK and XWayland scale, a whole number (Omarchy sets 2 until a scale is
-- chosen in the panel, then follows the lowest monitor scale).
-- hl.env("GDK_SCALE", "1")

-- Keep a monitor off, such as the phantom output an Apple 6K XDR can show.
-- hl.monitor({ output = "DP-3", disabled = true })

-- Run a mode the panel doesn't offer: a resolution below 1080p or of another
-- shape, a fast rate at a resolution other than the current one, or a scale
-- outside its presets.
-- hl.monitor({ output = "DP-2", mode = "2560x1440@144", position = "auto", scale = 1.5 })

-- 10-bit color.
-- hl.monitor({ output = "DP-2", mode = "preferred", position = "auto", scale = 1, bitdepth = 10 })

-- Variable refresh rate (0 = off, 1 = always, 2 = fullscreen only, 3 = fullscreen games/video).
-- hl.config({ misc = { vrr = 2 } })

-- Kept from your earlier monitors.lua, which is saved as monitors.lua.bak.1796432886.
require("hypr.host.monitors")

-- The extra desktop dot station desktop adds, streamed to Station's TV. It
-- always opens on workspace 9.
hl.monitor({ output = "STATION", mode = "2560x1440@60", position = "auto-left", scale = 4 / 3 })
hl.workspace_rule({ workspace = "9", monitor = "STATION", default = true })

-- The off-screen desktops dot agent screen adds, where agents run browser
-- windows without them showing on a real monitor. AGENT holds new agent
-- windows; dot agent screen claim moves each session's window to a desk of its
-- own (AGENT-1 and up). Each shows one workspace, since a headless output only
-- draws its active one. They sit far from the real monitors, so the cursor
-- can't wander onto them.
local agent_desks = 6
for desk = 0, agent_desks do
  local output = desk == 0 and "AGENT" or ("AGENT-" .. desk)
  local workspace = desk == 0 and "agent" or ("agent-" .. desk)
  hl.monitor({ output = output, mode = "2560x1440@60", position = (-10000 - desk * 3000) .. "x-10000", scale = 1.6 })
  hl.workspace_rule({ workspace = "name:" .. workspace, monitor = output, default = true })
end

-- The media screen dot overlay adds: another off-screen desktop, the same
-- size, for what the user or an agent puts on it (videos, cameras, files,
-- apps). The Omarchy shell's timmo.agent-screen plugin shows it on the real
-- monitor.
hl.monitor({ output = "OVERLAY", mode = "2560x1440@60", position = "-10000x-13000", scale = 1.6 })
hl.workspace_rule({ workspace = "name:overlay", monitor = "OVERLAY", default = true })

-- browse opens every agent window as about:blank, and Hyprland would focus it
-- on the user's workspace. Hold it on AGENT instead, without focus. Popups
-- that start blank go there too; the window.open hook below sends the user's
-- own back.
hl.window_rule({
  name = "agent-browser-windows",
  match = { class = "^(chromium)$", initial_title = "^about:blank - Chromium$" },
  workspace = "name:agent silent",
  no_initial_focus = true,
})

local function is_agent_workspace(workspace)
  return workspace ~= nil and (workspace.name == "agent" or workspace.name:match("^agent%-%d+$") ~= nil)
end

hl.on("window.open", function(window)
  -- With OVERLAY off, a window sent to its workspace would open on a real
  -- monitor; turn it on, which brings the workspace onto it
  if window.workspace and window.workspace.name == "overlay" then
    if not hl.get_monitor("OVERLAY") then
      hl.exec_cmd("dot overlay on")
    end
    return
  end

  if not (window.workspace and window.workspace.name == "agent") then
    return
  end

  -- A page the user is on opens its popups (such as a PayPal checkout) blank
  -- too, and the rule above would hide them on AGENT. The rule keeps focus
  -- where it was, so when that's a Chromium window on one of the user's own
  -- workspaces, the user opened it: send it back there and focus it.
  local opener = hl.get_active_window()
  if
    opener
    and opener.address ~= window.address
    and opener.class == "chromium"
    and opener.workspace
    and not is_agent_workspace(opener.workspace)
  then
    local name = opener.workspace.name
    local numbered = name == tostring(opener.workspace.id) or name:match("^special:")
    hl.dispatch(hl.dsp.window.move({
      workspace = numbered and name or ("name:" .. name),
      follow = true,
      window = "address:" .. window.address,
    }))
    return
  end

  -- With AGENT off, the agent workspace sits unseen on a real monitor, so a
  -- browse window held there would be lost. Turn AGENT on, which brings the
  -- workspace and the window onto it, where the corner view shows them.
  if not hl.get_monitor("AGENT") then
    hl.exec_cmd("dot agent screen on")
  end
end)

-- Reapply HDR set by dot hdr on, so a reload doesn't drop it.
local runtime_dir = os.getenv("XDG_RUNTIME_DIR")
local hdr_monitor = runtime_dir and loadfile(runtime_dir .. "/hypr-hdr-monitor.lua")
if hdr_monitor then
  hdr_monitor()
end
