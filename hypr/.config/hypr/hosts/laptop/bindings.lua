-- Bluetooth
o.bind("SUPER + CTRL + SHIFT + B", "Bluetooth", [[DEVICE="$(bluetoothctl devices | grep -i 'MOMENTUM 4' | awk '{print $2}')" && bluetoothctl disconnect "$DEVICE" && sleep 1 && bluetoothctl connect "$DEVICE"]])

-- Local automations
o.bind("SUPER + ALT + C", "Doorbell camera", [[mkdir -p "${XDG_STATE_HOME:-$HOME/.local/state}"; nohup setsid ~/.config/dotfiles/scripts/.local/bin/doorbell-popup --open-only --no-auto-close >"${XDG_STATE_HOME:-$HOME/.local/state}/doorbell-camera-popup.log" 2>&1 < /dev/null &]])

-- Station's TV as an extra screen, streamed over Moonlight
hl.unbind("SUPER + ALT + S")
o.bind("SUPER + ALT + S", "Toggle Station desktop", "dot station desktop toggle")
