-- A workspace copied to the media screen (dot overlay copy workspace). While no
-- monitor of yours shows it, it sits on the hidden OVERLAY-WS, shaped as the
-- monitor it came from so no window changes size, and the media screen shows
-- that screen. It's all here, in Hyprland, so the workspace comes back whatever
-- else goes.

local M = {}

local OUTPUT = "OVERLAY-WS"
-- What the hidden screen shows without the copy, so Hyprland never gives it a
-- numbered workspace
local SPARE = "name:overlay-ws"
-- The layer the Omarchy shell keeps open while it can show the copy
local SHELL_LAYER = "timmo-media-workspace"
local RUNTIME = os.getenv("XDG_RUNTIME_DIR") or "/tmp"
local FILE = RUNTIME .. "/dot-overlay-workspace.json"
local SESSION = os.getenv("HYPRLAND_INSTANCE_SIGNATURE") or ""

-- { id, name, origin, mode, scale, transform, window?, rect? }, or nil
local copy
local taken = false
local beat, clock

local function hidden(name)
  return name == OUTPUT or name == "OVERLAY" or name:match("^AGENT") ~= nil
end

local function later(run)
  hl.timer(run, { timeout = 1, type = "oneshot" })
end

local function workspace()
  for _, ws in ipairs(hl.get_workspaces()) do
    if copy and ws.id == copy.id then
      return ws
    end
  end
end

local function selector()
  return copy.id > 0 and tostring(copy.id) or "name:" .. copy.name
end

local function away()
  local ws = workspace()
  return ws ~= nil and ws.monitor ~= nil and ws.monitor.name == OUTPUT
end

-- Whether one of your monitors has it in front
local function seen()
  for _, monitor in ipairs(hl.get_monitors()) do
    local active = monitor.active_workspace
    if not hidden(monitor.name) and active and active.id == copy.id then
      return true
    end
  end
  return false
end

local function real_monitor(preferred)
  for _, name in ipairs({ copy.origin, preferred }) do
    local monitor = name and hl.get_monitor(name)
    if monitor and not hidden(monitor.name) then
      return monitor
    end
  end
  for _, monitor in ipairs(hl.get_monitors()) do
    if not hidden(monitor.name) then
      return monitor
    end
  end
end

local function quoted(value)
  return '"' .. tostring(value):gsub('[\\"]', "\\%0"):gsub("%c", " ") .. '"'
end

local function write()
  local text = "null"
  if copy then
    local fields = {
      '"session":' .. quoted(SESSION),
      '"id":' .. math.floor(copy.id),
      '"name":' .. quoted(copy.name),
      '"origin":' .. quoted(copy.origin),
      '"mode":' .. quoted(copy.mode),
      '"scale":' .. copy.scale,
      '"transform":' .. math.floor(copy.transform),
    }
    if copy.window then
      fields[#fields + 1] = '"window":' .. quoted(copy.window)
    end
    if copy.rect then
      fields[#fields + 1] = '"rect":[' .. table.concat(copy.rect, ",") .. "]"
    end
    text = "{" .. table.concat(fields, ",") .. "}"
  end
  -- Renamed over the old one, so the shell never reads it empty or half written
  local temp = FILE .. ".tmp"
  local file = io.open(temp, "w")
  if file then
    local written = file:write(text)
    local closed = file:close()
    if not (written and closed and os.rename(temp, FILE)) then
      os.remove(temp)
    end
  end
end

-- Whether the shell may be capturing the hidden screen: it has had a workspace
local shown = false

-- Quickshell dies when a screen it's capturing changes size, so a new size
-- waits for the shell to let go of the hidden screen, then asks for it back
local function shape(released)
  local output = hl.get_monitor(OUTPUT)
  local width, height = copy.mode:match("^(%d+)x(%d+)")
  if
    shown
    and not released
    and output
    and (output.width ~= tonumber(width) or output.height ~= tonumber(height) or output.transform ~= copy.transform)
  then
    local shell = "omarchy-shell timmo.agent-screen "
    hl.exec_cmd(
      shell .. "letGo " .. OUTPUT
        .. " && hyprctl eval 'media_workspace.shape()'; sleep 0.3; "
        .. shell .. "takeBack " .. OUTPUT
    )
    return
  end
  hl.monitor({
    output = OUTPUT,
    mode = copy.mode,
    position = "-10000x-16000",
    scale = copy.scale,
    transform = copy.transform,
  })
end

-- Shaped as the monitor the workspace is on, so no window changes size
local function fit(monitor)
  copy.origin = monitor.name
  local rate = math.max(1, math.min(monitor.refresh_rate, 60))
  copy.mode = string.format("%dx%d@%.2f", monitor.width, monitor.height, rate)
  copy.scale = monitor.scale
  copy.transform = monitor.transform
  shape()
end

-- For a single window: where it is on the hidden screen, as fractions of it
local function frame()
  if not (copy.window and away()) then
    return
  end
  local window = hl.get_window("address:" .. copy.window)
  local output = hl.get_monitor(OUTPUT)
  if not (window and output) then
    return
  end
  local width, height = output.width / output.scale, output.height / output.scale
  if output.transform % 2 == 1 then
    width, height = height, width
  end
  copy.rect = {
    (window.at.x - output.x) / width,
    (window.at.y - output.y) / height,
    window.size.x / width,
    window.size.y / height,
  }
end

-- How many moves are still holding each window's animations off
local held = {}

-- Moving between screens would otherwise fly the windows in from off screen
local function still(run)
  local windows = {}
  for _, window in ipairs(hl.get_workspace_windows(selector())) do
    windows[#windows + 1] = "address:" .. window.address
  end
  local function animate(window, value)
    hl.dispatch(hl.dsp.window.set_prop({ window = window, prop = "no_anim", value = value }))
  end
  for _, window in ipairs(windows) do
    held[window] = (held[window] or 0) + 1
    animate(window, "1")
  end
  run()
  hl.timer(function()
    for _, window in ipairs(windows) do
      held[window] = held[window] - 1
      if held[window] == 0 then
        held[window] = nil
        animate(window, "unset")
      end
    end
  end, { timeout = 200, type = "oneshot" })
end

-- Put it on the hidden screen and in front there, with nothing else moving
local function leave()
  local output = hl.get_monitor(OUTPUT)
  if not output or away() or seen() then
    return
  end
  -- Without the shell there's nothing to see it on
  if #hl.get_layers({ namespace = SHELL_LAYER }) == 0 then
    return
  end
  still(function()
    hl.dispatch(hl.dsp.workspace.move({ workspace = selector(), monitor = OUTPUT }))
    output:set_workspace(selector())
  end)
  shown = true
end

-- Back to one of your monitors, without showing or focusing it there
local function bring(preferred)
  if not away() then
    return
  end
  local monitor = real_monitor(preferred)
  if not monitor then
    return
  end
  still(function()
    local output = hl.get_monitor(OUTPUT)
    if output then
      output:set_workspace(SPARE)
    end
    -- An empty one is gone as soon as that screen lets go of it
    if workspace() then
      hl.dispatch(hl.dsp.workspace.move({ workspace = selector(), monitor = monitor.name }))
    end
  end)
  return monitor
end

-- Put it back and forget it. The shell or dot then takes the hidden screen away.
function M.stop()
  if not copy then
    return
  end
  bring()
  copy, taken = nil, false
  if beat then
    beat:set_enabled(false)
  end
  write()
end

local function end_it()
  M.stop()
  hl.exec_cmd("dot overlay close workspace")
end

-- Hyprland keeps a workspace with nothing on it while the hidden screen has it
local function emptied()
  return away() and #hl.get_workspace_windows(selector()) == 0
end

-- Whether the hidden screen is tiled in a wl-mirror window (dot overlay view)
local function mirrored()
  for _, window in ipairs(hl.get_windows()) do
    if window.class == "at.yrlf.wl_mirror" and window.title:find(OUTPUT, 1, true) then
      return true
    end
  end
  return false
end

local function settle()
  if not copy then
    return
  end
  if copy.window then
    local window = hl.get_window("address:" .. copy.window)
    if not window then
      return end_it()
    end
    local on = window.workspace
    if on and on.id ~= copy.id then
      if not (on.monitor and not hidden(on.monitor.name)) then
        return end_it()
      end
      bring()
      copy.id, copy.name = on.id, on.name
    end
  end
  local ws = workspace()
  if not ws then
    return end_it()
  end
  -- Moved to another of your monitors, by you
  local on = ws.monitor
  if on and not hidden(on.name) and on.name ~= copy.origin then
    fit(on)
  end
  leave()
  -- You're back on it, so its mirror would only show the spare screen
  if not away() and mirrored() then
    hl.exec_cmd("dot overlay view corner")
  end
  frame()
  write()
  if emptied() then
    -- A window on its way out and back leaves it empty for a moment
    hl.timer(function()
      if copy and emptied() then
        end_it()
      end
    end, { timeout = 500, type = "oneshot" })
  end
end

-- Focus reached the hidden screen some other way than the keys below: the bar,
-- scrolling, a window being focused. Bring the workspace to you.
local function arrive(from, cursor)
  -- You may have moved on again already
  local focused = hl.get_active_monitor()
  if not (copy and away()) or taken or not focused or focused.name ~= OUTPUT then
    return
  end
  local window = hl.get_active_window()
  local address = window and window.workspace and window.workspace.id == copy.id and window.address
  local monitor = bring(from)
  if not monitor then
    return
  end
  hl.dispatch(hl.dsp.focus({ workspace = selector() }))
  if address then
    hl.dispatch(hl.dsp.focus({ window = "address:" .. address }))
  end
  -- On the monitor you were already on, the pointer stays where it was
  if monitor.name == from then
    hl.dispatch(hl.dsp.cursor.move({ x = cursor.x, y = cursor.y }))
  end
  write()
end

-- Super + number: bring it home first, so focus never goes to the hidden screen
function M.go(target)
  if copy and (target == selector() or target == "name:" .. copy.name) then
    taken = false
    local active = hl.get_active_monitor()
    bring(active and active.name)
  end
  hl.dispatch(hl.dsp.focus({ workspace = target }))
end

-- dot agent screen take and give: while you have it, focus stays on the hidden screen
-- The second half of shape(), once the shell has let go
function M.shape()
  if copy then
    shape(true)
    later(settle)
  end
end

function M.take(on)
  taken = on
end

local function watch()
  clock = os.time()
  beat = beat
    or hl.timer(function()
      local now = os.time()
      -- Timers stop while suspended, so a jump means you've just woken it
      if now - clock > 5 then
        end_it()
      end
      clock = now
    end, { timeout = 1000, type = "repeat" })
  beat:set_enabled(true)
end

-- Copy the workspace on the focused monitor, or one window's, to the media
-- screen. dot adds the hidden screen first.
function M.start(window)
  M.stop()
  local ws, monitor
  if window then
    local found = hl.get_window("address:" .. window)
    ws = found and found.workspace
    monitor = ws and ws.monitor
  else
    monitor = hl.get_active_monitor()
    ws = monitor and monitor.active_workspace
  end
  if not (ws and monitor) or hidden(monitor.name) then
    return
  end
  copy = {
    id = ws.id,
    name = ws.name,
    window = window,
  }
  fit(monitor)
  watch()
  write()
  later(settle)
end

-- Whether Hyprland will take the shape in the state file
local function shapes(found)
  local width, height, rate = found.mode:match("^(%d+)x(%d+)@(%d+%.?%d*)$")
  return width ~= nil
    and tonumber(width) > 0
    and tonumber(height) > 0
    and tonumber(rate) > 0
    and found.scale >= 0.25
    and found.transform <= 7
end

local function load()
  local file = io.open(FILE, "r")
  if not file then
    return
  end
  local text = file:read("a")
  file:close()
  local function string_field(key)
    local value = text:match('"' .. key .. '":"(.-[^\\])"')
    return value and value:gsub("\\(.)", "%1")
  end
  local found = {
    id = tonumber(text:match('"id":(%-?%d+)')),
    name = string_field("name"),
    origin = string_field("origin"),
    mode = string_field("mode"),
    scale = tonumber(text:match('"scale":([%d.]+)')),
    transform = tonumber(text:match('"transform":(%d+)')),
    window = string_field("window"),
  }
  if
    string_field("session") ~= SESSION
    or not (found.id and found.name and found.origin and found.mode and found.scale and found.transform)
  then
    return
  end
  copy = found
  -- From before this Lua state, so the shell may be capturing it
  shown = true
  -- A reload forgets the screen's shape, which would resize every window. A
  -- value Hyprland won't take leaves its config error up, so ask your monitor.
  if shapes(copy) then
    shape()
  elseif real_monitor() then
    fit(real_monitor())
  end
  watch()
  later(settle)
end

hl.workspace_rule({ workspace = SPARE, monitor = OUTPUT, default = true })

hl.on("monitor.focused", function(monitor)
  if not copy then
    return
  end
  -- You left a takeover some other way than giving it back, so give it back
  if taken and not hidden(monitor.name) then
    taken = false
    hl.exec_cmd("dot agent screen give")
  end
  if monitor.name == OUTPUT then
    -- Still the monitor and pointer you're leaving
    local from = hl.get_active_monitor()
    local cursor = hl.get_cursor_pos()
    if from and from.name ~= OUTPUT and not taken then
      return later(function()
        arrive(from.name, cursor)
      end)
    end
  end
  later(settle)
end)

for _, event in ipairs({
  "workspace.active",
  "workspace.move_to_monitor",
  "window.open",
  "window.close",
  "window.move_to_workspace",
  "window.fullscreen",
  "layer.opened",
}) do
  hl.on(event, function()
    if copy then
      later(settle)
    end
  end)
end

-- The shell has gone, or is restarting
hl.on("layer.closed", function(layer)
  if copy and layer and layer.namespace == SHELL_LAYER then
    later(function()
      if #hl.get_layers({ namespace = SHELL_LAYER }) == 0 then
        end_it()
      end
    end)
  end
end)

-- The hidden screen or one of your monitors has gone
hl.on("monitor.removed", function(monitor)
  if monitor and monitor.name == OUTPUT then
    shown = false
  end
  if copy and monitor and (monitor.name == OUTPUT or not hidden(monitor.name)) then
    later(end_it)
  end
end)

load()

return M
