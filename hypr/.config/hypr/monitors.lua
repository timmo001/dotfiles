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
-- monitor. dot overlay reshapes it and keeps the mode it gave it here, so a
-- reload doesn't resize it under the shell's capture, which kills Quickshell.
local function overlay_mode()
  local runtime = os.getenv("XDG_RUNTIME_DIR")
  local file = runtime and io.open(runtime .. "/dot-overlay-mode")
  local mode = file and file:read("a")
  if file then
    file:close()
  end
  local width, height = (mode or ""):match("^(%d%d%d%d?)x(%d%d%d%d?)@60$")
  return width and tonumber(width) >= 240 and tonumber(height) >= 240 and mode or "2560x1440@60"
end

hl.monitor({ output = "OVERLAY", mode = overlay_mode(), position = "-10000x-13000", scale = 1.6 })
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

-- A popup opened at an address of its own misses that rule. This one holds it,
-- and is only on for the moment such a window opens.
local agent_popups = hl.window_rule({
  name = "agent-browser-popups",
  match = { class = "^(chromium)$" },
  workspace = "name:agent silent",
  no_initial_focus = true,
})
agent_popups:set_enabled(false)

local function is_agent_workspace(workspace)
  return workspace ~= nil and (workspace.name == "agent" or workspace.name:match("^agent%-%d+$") ~= nil)
end

local function is_hidden_workspace(workspace)
  return is_agent_workspace(workspace)
    or (workspace ~= nil and (workspace.name == "overlay" or workspace.name == "overlay-ws"))
end

local function is_hidden_monitor(monitor)
  return monitor ~= nil
    and (
      monitor.name:match("^AGENT") ~= nil
      or monitor.name == "OVERLAY"
      or monitor.name == "OVERLAY-WS"
      or monitor.name == "STATION"
    )
end

local function is_browser(window)
  return window ~= nil
    and (
      window.class == "chromium"
      or window.class == "work-browser"
      or window.class:match("^chrome%-") ~= nil
      or window.class:match("^google%-chrome") ~= nil
    )
end

local function is_new_tab(title)
  return title == "New Tab - Chromium" or title == "New Incognito Tab - Chromium"
end

local function takeover_desk()
  local runtime = os.getenv("XDG_RUNTIME_DIR")
  local file = runtime and io.open(runtime .. "/dot-agent-takeover.json")
  if not file then
    return nil
  end
  local content = file:read("a")
  file:close()
  return content and content:match('"desk"%s*:%s*"([^"]+)"')
end

-- An agent's window over the user's screen can't be undone, while a popup held
-- on AGENT can be taken over with Super + Ctrl + S, so while agents have windows
-- a popup is only the user's when what they just did says so. Browser popups ask
-- to be activated as they open and browse's windows don't. A page an agent
-- drives opens popups too, so these marks tell the two apart, each lasting a
-- moment.
local function moment(ms)
  local current
  return {
    set = function(value)
      local mine = { value }
      current = mine
      hl.timer(function()
        if current == mine then
          current = nil
        end
      end, { timeout = ms, type = "oneshot" })
    end,
    get = function()
      return current and current[1]
    end,
    clear = function()
      current = nil
    end,
  }
end

-- The Chromium window on one of their own workspaces that the user clicked in
local user_clicked = moment(1500)
-- A key or click of theirs that could have opened a window. Agents drive pages
-- without either
local user_input = moment(1500)
-- An agent's window asking to be activated, as each browse click makes it
local agent_activated = moment(500)
local activated = {}
local popups = {}

-- The popups the rule is on for, until each opens, goes away or runs out of time
local awaited = {}

local function stop_awaiting(address)
  awaited[address] = nil
  agent_popups:set_enabled(next(awaited) ~= nil)
end

local function await(address)
  local mine = {}
  awaited[address] = mine
  agent_popups:set_enabled(true)
  hl.timer(function()
    if awaited[address] == mine then
      stop_awaiting(address)
    end
  end, { timeout = 1000, type = "oneshot" })
end

-- A browse page can load before its window opens, so it opens under the page's
-- title and the first rule misses it. It's still about:blank until then
hl.on("window.title", function(window)
  if not window.mapped and window.class == "chromium" and window.title == "about:blank - Chromium" then
    await(window.address)
  end
end)

-- Enter, keypad Enter and both Super keys, by XKB keycode: what launches a
-- browser from elsewhere. Other typing only counts inside their own Chromium
local launch_keys = { [36] = true, [104] = true, [133] = true, [134] = true }

local function is_user_chromium(window)
  return window ~= nil and window.class == "chromium" and not is_agent_workspace(window.workspace)
end

hl.on("input.keyboard.key", function(keycode)
  if launch_keys[keycode] or is_user_chromium(hl.get_active_window()) then
    user_input.set(true)
  end
end)

hl.bind("mouse:272", function()
  -- Super + click moves a window and never reaches the page
  if hl.is_key_down("Super_L") or hl.is_key_down("Super_R") then
    return
  end

  user_input.set(true)
  user_clicked.clear()

  local window, cursor = hl.get_active_window(), hl.get_cursor_pos()
  if
    cursor
    and is_user_chromium(window)
    and cursor.x >= window.at.x
    and cursor.y >= window.at.y
    and cursor.x < window.at.x + window.size.x
    and cursor.y < window.at.y + window.size.y
  then
    user_clicked.set(window.address)
  end
end, { non_consuming = true, ignore_mods = true })

local function clicked_window()
  local focused = hl.get_active_window()
  if is_user_chromium(focused) and focused.address == user_clicked.get() then
    return focused
  end
end

local function has_agent_window(except)
  for _, window in ipairs(hl.get_windows()) do
    if window.class == "chromium" and window.address ~= except and is_agent_workspace(window.workspace) then
      return true
    end
  end
  return false
end

hl.on("window.urgent", function(window)
  if not is_browser(window) then
    return
  end

  if window.mapped then
    if window.class == "chromium" and is_agent_workspace(window.workspace) then
      agent_activated.set(true)
      user_clicked.clear()
    end
    return
  end

  activated[window.address] = true

  if window.class ~= "chromium" then
    return
  end

  -- Only the user opens a New Tab or Incognito window of its own (Super + B):
  -- no page can, so it's never held
  if is_new_tab(window.title) then
    return
  end

  popups[window.address] = true

  -- With no agent windows there's no agent page to have opened it. Any other
  -- popup is let go again, as a blank one was about:blank above
  if has_agent_window() and not clicked_window() and (agent_activated.get() or not user_input.get()) then
    await(window.address)
  else
    stop_awaiting(window.address)
  end
end)

-- A window can go away before it opens
hl.on("window.destroy", function(window)
  activated[window.address] = nil
  popups[window.address] = nil
  stop_awaiting(window.address)
end)

local function send_to(window, workspace)
  local target = workspace.id and tostring(workspace.id)
    or (workspace.name:match("^special:") and workspace.name or ("name:" .. workspace.name))
  hl.dispatch(hl.dsp.window.move({
    workspace = target,
    follow = true,
    window = "address:" .. window.address,
  }))
end

-- The workspace showing on the monitor of the window the user had focused last,
-- or else on their first monitor
local function user_workspace()
  local last
  for _, window in ipairs(hl.get_windows()) do
    local workspace = window.workspace
    if
      workspace
      and window.monitor
      and not is_hidden_monitor(window.monitor)
      and not is_hidden_workspace(workspace)
      and (not last or window.focus_history_id < last.focus_history_id)
    then
      last = window
    end
  end

  if last then
    return last.monitor.active_workspace
  end

  for _, monitor in ipairs(hl.get_monitors()) do
    if not is_hidden_monitor(monitor) then
      return monitor.active_workspace
    end
  end
end

-- The user's own new browser window, opened on an agent's or media screen
-- because focus was left there, where they can't see it. A popup held there,
-- an active takeover, about:blank (how browse's windows start) and background
-- windows that neither asked for focus nor followed user input are left alone.
local function is_stranded(window, was_activated)
  local focused = hl.get_active_monitor()
  return is_hidden_workspace(window.workspace)
    and is_browser(window)
    and not window.initial_title:match("^about:blank %- ")
    and focused ~= nil
    and window.monitor ~= nil
    and focused.name == window.monitor.name
    -- With OVERLAY off, its window stays put for the hook below to turn it on
    and (window.workspace.name ~= "overlay" or window.monitor.name == "OVERLAY")
    and takeover_desk() ~= window.monitor.name
    and (was_activated or user_input.get() ~= nil)
end

hl.on("window.open", function(window)
  local held = awaited[window.address] ~= nil
  stop_awaiting(window.address)
  local was_activated = activated[window.address] ~= nil
  activated[window.address] = nil
  local popup = popups[window.address]
  popups[window.address] = nil

  if not held and is_stranded(window, was_activated) then
    local workspace = user_workspace()
    if workspace then
      send_to(window, workspace)
      return
    end
  end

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
  -- too, and the rule above would hide them on AGENT. With no other window on
  -- an agent workspace there's no agent page to have opened one, so it goes
  -- back to the Chromium window that has focus. With one, only when the user has
  -- just clicked there.
  local opener
  if popup then
    local focused = hl.get_active_window()
    if not has_agent_window(window.address) and is_user_chromium(focused) then
      opener = focused
    else
      opener = clicked_window()
    end
  end
  if opener and opener.address ~= window.address then
    send_to(window, opener.workspace)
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
