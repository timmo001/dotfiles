o.exec_on_start("solaar --window=hide")

-- Mark the landscape monitor as the X primary, so Wine games don't size their
-- fullscreen window for the portrait DP-1, which Xwayland lists first
o.exec_on_start("xrandr --output HDMI-A-2 --primary")

-- Workspace layouts
o.exec_on_start("workspace-setup --sleep=5")
