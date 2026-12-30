import QtQuick
import QtQuick.Controls
import Quickshell
import Quickshell.Io
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "../../components"

// What the Overlays panel shows: the copy, the media screen and the agent
// screens, how they show and where they sit, and the keys that work them. Every control
// runs the dot command its key or agent tool runs, so all of them do the same
// things. Kept apart from Panel.qml's popup so it can be drawn offscreen.
Item {
  id: root

  property var service: null
  property string icon: ""
  property color foreground: Commons.Color.foreground
  property string fontFamily: Style.font.family
  // The "Keys" fold, open until folded away
  property bool keysOpen: true
  // The control whose command is still on its way, until the service shows
  // the change or a few seconds pass
  property string pendingKey: ""

  readonly property alias filterController: filterController

  signal closeRequested()
  signal tabRequested(int direction)
  signal takeRequested(string screen)

  readonly property PanelLook look: PanelLook { foreground: root.foreground }
  readonly property StatusColors status: StatusColors {}

  readonly property bool mediaOn: !!service && service.mediaScreen !== null
  readonly property string mediaView: service ? service.mediaView : "hidden"
  readonly property var mediaWindows: service ? service.mediaWindows : []
  readonly property bool mediaPlayer: !!service && service.mediaPlayer
  readonly property var copy: service ? service.copy : null
  // The window behind a copy in front has no shape to change
  readonly property bool canShape: mediaOn && mediaWindows.length > 0 && !service.copyFront
  // Show covers the media screen and a copy on it: on while either shows
  readonly property bool mediaShowing: (mediaOn && mediaView !== "hidden")
    || (copy !== null && !copy.hidden)
  // A copy alone leaves the media screen on, or waiting until you leave it
  readonly property string mediaState: mediaOn
    ? (mediaView === "hidden" ? "hidden" : viewLabel(mediaViews, mediaView))
    : (!copy ? "off" : (copy.hidden ? "hidden" : (copy.shown ? "on" : "waiting")))
  readonly property bool agentsOn: !!service && service.agentScreens.length > 0
  readonly property string agentMode: service ? service.mode : "overlay"
  readonly property var busyScreens: service ? service.busyScreens : []

  readonly property var mediaViews: [
    { value: "corner", label: "Corner" },
    { value: "tile", label: "Tile" },
    { value: "fullscreen", label: "Full screen" }
  ]
  readonly property var agentViews: [
    { value: "overlay", label: "Corner" },
    { value: "tile", label: "Tile" },
    { value: "fullscreen", label: "Full" },
    { value: "hidden", label: "Hidden" }
  ]
  readonly property var aspects: [
    { value: "16:9", label: "16:9" },
    { value: "4:3", label: "4:3" },
    { value: "1:1", label: "1:1" },
    { value: "9:16", label: "9:16" }
  ]

  // The overlay keys, read from Hyprland's binds by their descriptions, so
  // each host's own keys and the macro pad's show. Each is [description,
  // what the panel calls it]
  readonly property var keyGroups: [
    { title: "Media screen", binds: [
      ["Media screen: show or hide", "Show or hide"],
      ["Media screen: corner, tile or full screen", "Next view"],
      ["Media screen: move window on or off", "Move window on or off"],
      ["Media screen: copy window", "Copy window or end its copy"],
      ["Media screen: copy workspace", "Copy workspace or put it back"]
    ] },
    { title: "Agent screens", binds: [
      ["Agent screen view", "Next view"],
      ["Agent screen take over", "Take over or give back"]
    ] },
    { title: "Cameras", binds: [
      ["Doorbell camera", "Doorbell"],
      ["Printer camera", "Printer"]
    ] },
    { title: "Panel", binds: [
      ["Overlays panel", "Open or close"]
    ] }
  ]
  property var keys: []
  readonly property int keyCount: keys.reduce(function(count, group) { return count + group.rows.length }, 0)

  // Changes whenever the service shows a new state, which clears a pending press
  readonly property string stateStamp: service ? JSON.stringify([
    service.mediaView, service.mode, service.places, service.sizes, service.opacities, service.paddings,
    service.borders, service.labels, service.mediaAspect, mediaWindows.length, busyScreens.length,
    mediaOn, agentsOn, copy
  ]) : ""
  onStateStampChanged: pendingKey = ""

  Timer {
    id: pendingTimeout
    interval: 3000
    onTriggered: root.pendingKey = ""
  }

  function run(key, args) {
    pendingKey = key
    pendingTimeout.restart()
    Quickshell.execDetached(["dot"].concat(args))
  }

  function reset() {
    filterController.reset()
    keysReader.running = true
  }

  function viewLabel(views, value) {
    for (var i = 0; i < views.length; i++)
      if (views[i].value === value) return views[i].label.toLowerCase()
    return value
  }

  function placeOf(kind) {
    return service && service.places ? String(service.places[kind] || "") : ""
  }

  function placeLabel(kind) {
    return placeOf(kind).replace("-", " ")
  }

  function sizeOf(kind) { return service ? Math.round(service.sizeOf(kind) * 100) : 0 }
  function opacityOf(kind) { return service ? Math.round(service.opacityOf(kind) * 100) : 0 }
  function paddingOf(kind) { return service ? service.paddingOf(kind) : 0 }
  function borderOf(kind) { return service ? service.borderOf(kind) : 0 }
  function labelShown(kind) { return !!service && service.labelShown(kind) }

  function aspectValue() {
    if (!service) return ""
    for (var i = 0; i < aspects.length; i++) {
      var parts = aspects[i].value.split(":")
      if (Math.abs(service.mediaAspect - Number(parts[1]) / Number(parts[0])) < 0.01) return aspects[i].value
    }
    return ""
  }

  // The command words for a kind of screen: the media screen is `overlay`,
  // the agent screens `agent screen`
  function command(kind) {
    return kind === "media" ? ["overlay"] : ["agent", "screen"]
  }

  function heroMeta() {
    var parts = []
    parts.push("Media screen " + mediaState)
    parts.push(agentsOn ? busyScreens.length + " agent " + (busyScreens.length === 1 ? "screen" : "screens") + " in use" : "No agent screens")
    return parts.join(" · ")
  }

  function readKeys(text) {
    var binds
    try { binds = JSON.parse(text) } catch (e) { return [] }
    var found = {}
    for (var i = 0; i < binds.length; i++) {
      var description = String(binds[i].description || "").replace(/^Pad: /, "")
      if (!found[description]) found[description] = []
      found[description].push(keyName(binds[i].modmask, binds[i].key))
    }
    return keyGroups
      .map(function(group) {
        return {
          title: group.title,
          rows: group.binds
            .filter(function(bind) { return !!found[bind[0]] })
            .map(function(bind) { return { label: bind[1], keys: found[bind[0]].join(" · ") } })
        }
      })
      .filter(function(group) { return group.rows.length > 0 })
  }

  function keyName(modmask, key) {
    var parts = []
    if (modmask & 64) parts.push("Super")
    if (modmask & 4) parts.push("Ctrl")
    if (modmask & 8) parts.push("Alt")
    if (modmask & 1) parts.push("Shift")
    parts.push(key)
    return parts.join(" + ")
  }

  Process {
    id: keysReader
    command: ["hyprctl", "binds", "-j"]
    stdout: StdioCollector { id: keysOutput; waitForEnd: true }
    onExited: function(exitCode) {
      if (exitCode === 0) root.keys = root.readKeys(keysOutput.text)
    }
  }

  // The cursor's path, top to bottom, one entry for each row the keys reach
  readonly property var rows: {
    var result = []
    function add(key, extra) { result.push(Object.assign({ key: key }, extra || {})) }

    if (copy) add("copy:end")
    if (!mediaOn && !copy) add("media:on")
    for (var i = 0; i < mediaWindows.length; i++) add("media:window:" + mediaWindows[i].address, { address: mediaWindows[i].address })
    if (mediaOn && mediaPlayer) add("media:playback", { adjustable: true })
    if (mediaWindows.length + (copy ? 1 : 0) > 1) add("media:next")
    if (mediaOn) add("media:view", { adjustable: true })
    // A copy is on the media screen, so these are its settings too
    if (mediaOn || copy) {
      add("media:show", { adjustable: true })
      add("media:place", { adjustable: true })
      add("media:size", { adjustable: true })
      add("media:opacity", { adjustable: true })
      add("media:padding", { adjustable: true })
      add("media:border", { adjustable: true })
    }
    if (mediaOn) {
      if (canShape) add("media:aspect", { adjustable: true })
      add("media:label", { adjustable: true })
      add("media:take")
      add("media:off")
    }

    for (var j = 0; j < busyScreens.length; j++) add("agent:screen:" + String(busyScreens[j].name || ""), { screen: String(busyScreens[j].name || "") })
    if (agentsOn) add("agent:view", { adjustable: true })
    add("agent:place", { adjustable: true })
    add("agent:size", { adjustable: true })
    add("agent:opacity", { adjustable: true })
    add("agent:padding", { adjustable: true })
    add("agent:border", { adjustable: true })
    add("agent:label", { adjustable: true })

    if (keys.length > 0) add("keys")
    return result
  }

  function step(kind, setting, direction) {
    var words = setting === "size" ? ["smaller", "larger"] : ["less", "more"]
    run(kind + ":" + setting, command(kind).concat([setting, words[direction < 0 ? 0 : 1]]))
  }

  function activateEntry(entry) {
    var key = entry.key
    if (key === "copy:end") run(key, ["overlay", "close", "workspace"])
    else if (key === "media:on") run(key, ["overlay", "on"])
    else if (key.indexOf("media:window:") === 0) run(key, ["overlay", "close", entry.address])
    else if (key === "media:playback") run(key, ["overlay", "play-pause"])
    else if (key === "media:next") run(key, ["overlay", "next"])
    else if (key === "media:show") run(key, ["overlay", "view", mediaShowing ? "hidden" : "corner"])
    else if (key === "media:label") run(key, ["overlay", "label", labelShown("media") ? "off" : "on"])
    else if (key === "media:take") root.takeRequested(service.mediaName)
    else if (key === "media:off") run(key, ["overlay", "close"])
    else if (key.indexOf("agent:screen:") === 0) root.takeRequested(entry.screen)
    else if (key === "agent:label") run(key, ["agent", "screen", "label", labelShown("agent") ? "off" : "on"])
    else if (key === "keys") keysOpen = !keysOpen
  }

  function adjustEntry(entry, direction) {
    var key = entry.key
    var kind = key.split(":")[0]
    var setting = key.split(":")[1]
    if (key === "media:playback") run(key, ["overlay", "volume", direction < 0 ? "down" : "up"])
    else if (key === "media:view") run(key, ["overlay", "view", mediaViewPicker.next(direction)])
    else if (key === "media:show") run(key, ["overlay", "view", direction < 0 ? "hidden" : (mediaOn && mediaView !== "hidden" ? mediaView : "corner")])
    else if (key === "agent:view") run(key, ["agent", "screen", "view", agentViewPicker.next(direction)])
    else if (setting === "place") run(key, command(kind).concat(["place", (kind === "media" ? mediaPlace : agentPlace).next(direction)]))
    else if (["size", "opacity", "padding", "border"].indexOf(setting) >= 0) step(kind, setting, direction)
    else if (key === "media:aspect") run(key, ["overlay", "aspect", aspectPicker.next(direction)])
    else if (setting === "label") run(key, command(kind).concat(["label", direction > 0 ? "on" : "off"]))
  }

  function hasCursor(key) {
    return filterController.cursorActive && filterController.cursorKey === key
  }

  implicitHeight: contentColumn.implicitHeight

  FilterablePanel {
    id: filterController
    anchors.fill: parent
    model: root.rows
    filterEnabled: false
    onActivateRequested: function(entry, modifiers) { root.activateEntry(entry) }
    onAdjustRequested: function(entry, direction) { root.adjustEntry(entry, direction) }
    onCloseRequested: root.closeRequested()
    onTabRequested: function(direction) { root.tabRequested(direction) }

    PanelFlickable {
      id: panelFlick
      anchors.fill: parent
      contentWidth: width
      contentHeight: contentColumn.implicitHeight
      clip: true
      boundsBehavior: Flickable.StopAtBounds
      flickableDirection: Flickable.VerticalFlick
      interactive: contentHeight > height
      ScrollBar.vertical: ScrollBar { policy: ScrollBar.AsNeeded }

      Column {
        id: contentColumn
        width: panelFlick.width
        spacing: Style.space(14)

        PanelHeader {
          title: "Overlays"
          meta: root.heroMeta()
          detail: root.service && root.service.anyFlagged ? "Needs you" : ""
          detailTone: root.status.warning
          detailTinted: true
          foreground: root.foreground
          fontFamily: root.fontFamily
          look: root.look
          iconComponent: Component {
            Text {
              text: root.icon
              color: root.foreground
              font.family: root.fontFamily
              font.pixelSize: Style.font.title
            }
          }
        }

        // ---------- Media screen ----------
        PanelCard {
          look: root.look

          SectionHeading {
            title: "Media screen"
            detail: root.mediaState === "off" ? "off" : root.mediaState + " · " + root.placeLabel("media")
            foreground: root.foreground
            fontFamily: root.fontFamily
            look: root.look
          }

          PanelRow {
            visible: root.copy !== null
            controller: filterController
            entryKey: "copy:end"
            showDivider: false
            icon: root.copy && root.copy.workspace ? "󰕰" : "󰖯"
            primaryText: root.copy ? root.copy.name : ""
            secondaryText: !root.copy ? ""
              : (root.copy.hidden ? "Hidden. Show brings it back"
              : (root.copy.shown ? "Showing until you go back to it"
              : "Shows when you leave it"))
            pending: root.pendingKey === entryKey
            foreground: root.foreground
            fontFamily: root.fontFamily
            look: root.look
            onActivated: root.activateEntry({ key: entryKey })
            trailingControl: Component {
              PanelButton {
                text: "Put back"
                foreground: root.foreground
                fontFamily: root.fontFamily
                look: root.look
                onClicked: root.activateEntry({ key: "copy:end" })
              }
            }
          }

          PanelRow {
            visible: !root.mediaOn && root.copy === null
            controller: filterController
            entryKey: "media:on"
            showDivider: false
            icon: "󰐥"
            primaryText: "Turn on"
            secondaryText: "Super + O then moves the focused window onto it"
            pending: root.pendingKey === entryKey
            foreground: root.foreground
            fontFamily: root.fontFamily
            look: root.look
            onActivated: root.activateEntry({ key: entryKey })
          }

          EmptyState {
            visible: root.mediaOn && root.mediaWindows.length === 0 && root.copy === null
            text: "Nothing on it yet. Super + O moves the focused window onto it."
            fontFamily: root.fontFamily
            look: root.look
          }

          Repeater {
            model: root.mediaWindows

            PanelRow {
              id: windowRow
              required property var modelData
              required property int index
              controller: filterController
              entryKey: "media:window:" + modelData.address
              showDivider: index > 0
              icon: modelData.player ? "󰐌" : "󰖯"
              primaryText: modelData.title
              secondaryText: modelData.by === "you" ? "Opened by you" : "Opened by " + modelData.by
              pending: root.pendingKey === entryKey
              foreground: root.foreground
              fontFamily: root.fontFamily
              look: root.look
              onActivated: root.activateEntry({ key: entryKey, address: modelData.address })
              trailingControl: Component {
                PanelButton {
                  text: "Close"
                  foreground: root.foreground
                  fontFamily: root.fontFamily
                  look: root.look
                  onClicked: root.activateEntry({ key: windowRow.entryKey, address: windowRow.modelData.address })
                }
              }
            }
          }

          SettingRow {
            visible: root.mediaOn && root.mediaPlayer
            controller: filterController
            entryKey: "media:playback"
            label: "Playback"
            description: "Left and Right change the volume"
            foreground: root.foreground
            fontFamily: root.fontFamily
            look: root.look

            Row {
              spacing: Style.space(6)

              PanelButton {
                icon: "󰐎"
                tooltipText: "Play or pause"
                pending: root.pendingKey === "media:playback"
                foreground: root.foreground
                fontFamily: root.fontFamily
                look: root.look
                onClicked: root.run("media:playback", ["overlay", "play-pause"])
              }
              PanelButton {
                icon: "󰝞"
                tooltipText: "Quieter"
                foreground: root.foreground
                fontFamily: root.fontFamily
                look: root.look
                onClicked: root.run("media:playback", ["overlay", "volume", "down"])
              }
              PanelButton {
                icon: "󰝝"
                tooltipText: "Louder"
                foreground: root.foreground
                fontFamily: root.fontFamily
                look: root.look
                onClicked: root.run("media:playback", ["overlay", "volume", "up"])
              }
            }
          }

          PanelRow {
            visible: root.mediaWindows.length + (root.copy ? 1 : 0) > 1
            controller: filterController
            entryKey: "media:next"
            icon: "󰒭"
            primaryText: "Next window"
            secondaryText: "Bring the next one to the front"
            pending: root.pendingKey === entryKey
            foreground: root.foreground
            fontFamily: root.fontFamily
            look: root.look
            onActivated: root.activateEntry({ key: entryKey })
          }

          SettingRow {
            visible: root.mediaOn
            controller: filterController
            entryKey: "media:view"
            label: "View"
            foreground: root.foreground
            fontFamily: root.fontFamily
            look: root.look

            PanelSegmented {
              id: mediaViewPicker
              options: root.mediaViews
              value: root.mediaView
              hasCursor: root.hasCursor("media:view")
              foreground: root.foreground
              fontFamily: root.fontFamily
              look: root.look
              onPicked: function(value) { root.run("media:view", ["overlay", "view", value]) }
            }
          }

          SettingRow {
            visible: root.mediaOn || root.copy !== null
            controller: filterController
            entryKey: "media:show"
            label: "Show"
            description: "Hidden keeps it playing out of sight"
            foreground: root.foreground
            fontFamily: root.fontFamily
            look: root.look

            ToggleSwitch {
              checked: root.mediaShowing
              busy: root.pendingKey === "media:show"
              rounded: true
              foreground: root.foreground
              onToggled: root.activateEntry({ key: "media:show" })
            }
          }

          SettingRow {
            visible: root.mediaOn || root.copy !== null
            controller: filterController
            entryKey: "media:place"
            label: "Place"
            foreground: root.foreground
            fontFamily: root.fontFamily
            look: root.look

            PlacePicker {
              id: mediaPlace
              current: root.placeOf("media")
              hasCursor: root.hasCursor("media:place")
              foreground: root.foreground
              fontFamily: root.fontFamily
              look: root.look
              onPicked: function(place) { root.run("media:place", ["overlay", "place", place]) }
            }
          }

          SettingRow {
            visible: root.mediaOn || root.copy !== null
            controller: filterController
            entryKey: "media:size"
            label: "Size"
            foreground: root.foreground
            fontFamily: root.fontFamily
            look: root.look

            Stepper {
              valueText: root.sizeOf("media") + "%"
              canDecrease: !!root.service && root.sizeOf("media") > root.service.minSize
              canIncrease: !!root.service && root.sizeOf("media") < root.service.maxSize
              decreaseLabel: "Smaller"
              increaseLabel: "Larger"
              pending: root.pendingKey === "media:size"
              foreground: root.foreground
              fontFamily: root.fontFamily
              look: root.look
              onDecreaseRequested: root.step("media", "size", -1)
              onIncreaseRequested: root.step("media", "size", 1)
            }
          }

          ScreenLook {
            visible: root.mediaOn || root.copy !== null
            kind: "media"
          }

          SettingRow {
            visible: root.canShape
            controller: filterController
            entryKey: "media:aspect"
            label: "Aspect"
            description: "The shape while what's in front shows"
            foreground: root.foreground
            fontFamily: root.fontFamily
            look: root.look

            Row {
              spacing: Style.space(6)

              PanelButton {
                text: "Fit"
                tooltipText: "Fit the picture in front"
                foreground: root.foreground
                fontFamily: root.fontFamily
                look: root.look
                onClicked: root.run("media:aspect", ["overlay", "aspect", "fit"])
              }

              PanelSegmented {
                id: aspectPicker
                options: root.aspects
                value: root.aspectValue()
                hasCursor: root.hasCursor("media:aspect")
                foreground: root.foreground
                fontFamily: root.fontFamily
                look: root.look
                onPicked: function(value) { root.run("media:aspect", ["overlay", "aspect", value]) }
              }
            }
          }

          LabelRow {
            visible: root.mediaOn
            kind: "media"
          }

          PanelRow {
            visible: root.mediaOn
            controller: filterController
            entryKey: "media:take"
            icon: "󰍽"
            primaryText: "Take over"
            secondaryText: "Use it with your mouse and keys"
            foreground: root.foreground
            fontFamily: root.fontFamily
            look: root.look
            onActivated: root.activateEntry({ key: entryKey })
          }

          PanelRow {
            visible: root.mediaOn
            controller: filterController
            entryKey: "media:off"
            icon: "󰅖"
            iconColor: root.status.failed
            primaryText: "Turn off"
            secondaryText: "Closes the media screen and what's on it"
            pending: root.pendingKey === entryKey
            foreground: root.foreground
            fontFamily: root.fontFamily
            look: root.look
            onActivated: root.activateEntry({ key: entryKey })
          }
        }

        // ---------- Agent screens ----------
        PanelCard {
          look: root.look

          SectionHeading {
            title: "Agent screens"
            detail: root.agentsOn
              ? root.viewLabel(root.agentViews, root.agentMode) + " · " + root.placeLabel("agent")
              : "off"
            foreground: root.foreground
            fontFamily: root.fontFamily
            look: root.look
          }

          EmptyState {
            visible: root.busyScreens.length === 0
            text: root.agentsOn ? "Nothing on them right now." : "They turn on when an agent opens a browser window."
            fontFamily: root.fontFamily
            look: root.look
          }

          Repeater {
            model: root.busyScreens

            PanelRow {
              id: screenRow
              required property var modelData
              required property int index
              readonly property string screenName: String(modelData.name || "")
              readonly property bool flagged: !!root.service && root.service.isFlagged(screenName)
              controller: filterController
              entryKey: "agent:screen:" + screenName
              showDivider: index > 0
              icon: "󰖟"
              iconColor: flagged ? root.status.warning : root.foreground
              primaryText: root.service ? root.service.label(screenName) : screenName
              secondaryText: {
                var count = root.service ? (root.service.windowCounts[screenName] || 0) : 0
                return count + (count === 1 ? " window" : " windows")
              }
              foreground: root.foreground
              fontFamily: root.fontFamily
              look: root.look
              onActivated: root.takeRequested(screenName)
              trailingControl: Component {
                Row {
                  spacing: Style.space(6)

                  PanelChip {
                    anchors.verticalCenter: parent.verticalCenter
                    visible: screenRow.flagged
                    text: "Needs you"
                    tone: root.status.warning
                    tinted: true
                    foreground: root.foreground
                    fontFamily: root.fontFamily
                    look: root.look
                  }

                  PanelButton {
                    text: "Take over"
                    foreground: root.foreground
                    fontFamily: root.fontFamily
                    look: root.look
                    onClicked: root.takeRequested(screenRow.screenName)
                  }
                }
              }
            }
          }

          SettingRow {
            visible: root.agentsOn
            controller: filterController
            entryKey: "agent:view"
            label: "View"
            foreground: root.foreground
            fontFamily: root.fontFamily
            look: root.look

            PanelSegmented {
              id: agentViewPicker
              options: root.agentViews
              value: root.agentMode
              hasCursor: root.hasCursor("agent:view")
              foreground: root.foreground
              fontFamily: root.fontFamily
              look: root.look
              onPicked: function(value) { root.run("agent:view", ["agent", "screen", "view", value]) }
            }
          }

          SettingRow {
            controller: filterController
            entryKey: "agent:place"
            label: "Place"
            foreground: root.foreground
            fontFamily: root.fontFamily
            look: root.look

            PlacePicker {
              id: agentPlace
              current: root.placeOf("agent")
              hasCursor: root.hasCursor("agent:place")
              foreground: root.foreground
              fontFamily: root.fontFamily
              look: root.look
              onPicked: function(place) { root.run("agent:place", ["agent", "screen", "place", place]) }
            }
          }

          SettingRow {
            controller: filterController
            entryKey: "agent:size"
            label: "Size"
            foreground: root.foreground
            fontFamily: root.fontFamily
            look: root.look

            Stepper {
              valueText: root.sizeOf("agent") + "%"
              canDecrease: !!root.service && root.sizeOf("agent") > root.service.minSize
              canIncrease: !!root.service && root.sizeOf("agent") < root.service.maxSize
              decreaseLabel: "Smaller"
              increaseLabel: "Larger"
              pending: root.pendingKey === "agent:size"
              foreground: root.foreground
              fontFamily: root.fontFamily
              look: root.look
              onDecreaseRequested: root.step("agent", "size", -1)
              onIncreaseRequested: root.step("agent", "size", 1)
            }
          }

          ScreenLook {
            kind: "agent"
          }

          LabelRow {
            kind: "agent"
          }
        }

        // ---------- Keys ----------
        PanelCard {
          visible: root.keys.length > 0
          look: root.look

          SectionHeading {
            title: "Keys"
            detail: String(root.keyCount)
            collapsible: true
            expanded: root.keysOpen
            toggleHasCursor: root.hasCursor("keys")
            foreground: root.foreground
            fontFamily: root.fontFamily
            look: root.look
            onToggleHovered: function(globalPoint) { filterController.hoverKey("keys", globalPoint) }
            onToggleRequested: root.keysOpen = !root.keysOpen
          }

          KeyList {
            visible: root.keysOpen
            topPadding: Style.space(4)
            bottomPadding: Style.space(8)
            groups: root.keys
            foreground: root.foreground
            fontFamily: root.fontFamily
            look: root.look
          }
        }
      }
    }
  }

  // Opacity, padding and border for a kind of screen, a step at a time
  component ScreenLook: Column {
    id: screenLook
    property string kind: ""
    // Set by the PanelCard and handed to the rows, so they line up with the card's own
    property real indent: 0
    width: parent ? parent.width : 0
    spacing: Style.space(3)

    Repeater {
      model: [
        { setting: "opacity", label: "Opacity", unit: "%", min: root.service ? root.service.minOpacity : 0, max: root.service ? root.service.maxOpacity : 100 },
        { setting: "padding", label: "Padding", unit: "px", min: root.service ? root.service.minPadding : 0, max: root.service ? root.service.maxPadding : 200 },
        { setting: "border", label: "Border", unit: "px", min: root.service ? root.service.minBorder : 0, max: root.service ? root.service.maxBorder : 12 }
      ]

      SettingRow {
        id: lookRow
        required property var modelData
        readonly property int value: modelData.setting === "opacity" ? root.opacityOf(screenLook.kind)
          : (modelData.setting === "padding" ? root.paddingOf(screenLook.kind) : root.borderOf(screenLook.kind))
        controller: filterController
        entryKey: screenLook.kind + ":" + modelData.setting
        indent: screenLook.indent
        label: modelData.label
        foreground: root.foreground
        fontFamily: root.fontFamily
        look: root.look

        Stepper {
          valueText: lookRow.modelData.setting === "border" && lookRow.value === 0 ? "None" : lookRow.value + lookRow.modelData.unit
          canDecrease: lookRow.value > lookRow.modelData.min
          canIncrease: lookRow.value < lookRow.modelData.max
          decreaseLabel: lookRow.modelData.label + ": less"
          increaseLabel: lookRow.modelData.label + ": more"
          pending: root.pendingKey === lookRow.entryKey
          foreground: root.foreground
          fontFamily: root.fontFamily
          look: root.look
          onDecreaseRequested: root.step(screenLook.kind, lookRow.modelData.setting, -1)
          onIncreaseRequested: root.step(screenLook.kind, lookRow.modelData.setting, 1)
        }
      }
    }
  }

  // Whether a kind of screen shows its label
  component LabelRow: SettingRow {
    id: labelRow
    property string kind: ""
    controller: filterController
    entryKey: kind + ":label"
    label: "Label"
    description: kind === "media" ? "The window's name along the top" : "The screen's name along the top"
    foreground: root.foreground
    fontFamily: root.fontFamily
    look: root.look

    ToggleSwitch {
      checked: root.labelShown(labelRow.kind)
      busy: root.pendingKey === labelRow.entryKey
      rounded: true
      foreground: root.foreground
      onToggled: root.activateEntry({ key: labelRow.entryKey })
    }
  }
}
