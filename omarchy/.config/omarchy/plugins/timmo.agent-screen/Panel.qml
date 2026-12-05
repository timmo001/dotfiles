import QtQuick
import QtQuick.Controls
import Quickshell
import Quickshell.Io
import qs.Commons
import qs.Commons as Commons
import qs.Ui

// The Overlays panel: what's on the media screen and the agent screens, and
// how they show. Every button runs the dot command its key or agent tool
// runs, so all of them do the same things.
Panel {
  id: root
  moduleName: "timmo.agent-screen"

  property var anchorItem: null
  property var hostWidget: null
  property var service: null
  readonly property var barIdentity: hostWidget || root
  readonly property color contentForeground: bar ? bar.foreground : Commons.Color.foreground
  readonly property string contentFontFamily: bar ? bar.fontFamily : Style.font.family
  readonly property color mutedColor: Qt.darker(contentForeground, 1.4)

  readonly property bool mediaOn: !!service && service.mediaScreen !== null
  readonly property string mediaView: service ? service.mediaView : "hidden"
  readonly property var mediaWindows: service ? service.mediaWindows : []
  readonly property bool mediaPlayer: !!service && service.mediaPlayer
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
    { value: "fullscreen", label: "Full screen" },
    { value: "hidden", label: "Hidden" }
  ]

  function run(args) {
    Quickshell.execDetached(["dot"].concat(args))
  }

  // Taking over grabs the pointer, so get the panel out of the way first
  function take(screen) {
    close()
    run(["agent", "screen", "take", screen])
  }

  function viewLabel(views, value) {
    for (var i = 0; i < views.length; i++)
      if (views[i].value === value) return views[i].label.toLowerCase()
    return value
  }

  function placeOf(kind) {
    return service && service.places ? String(service.places[kind] || "") : ""
  }

  function sizeOf(kind) {
    return service ? Math.round(service.sizeOf(kind) * 100) : 0
  }

  function opacityOf(kind) {
    return service ? Math.round(service.opacityOf(kind) * 100) : 0
  }

  function paddingOf(kind) {
    return service ? service.paddingOf(kind) : 0
  }

  function borderOf(kind) {
    return service ? service.borderOf(kind) : 0
  }

  function labelShown(kind) {
    return !!service && service.labelShown(kind)
  }

  // The overlay keys, read from Hyprland's binds by their descriptions, so
  // each host's own keys and the macro pad's show. Each is [description,
  // what the panel calls it]
  readonly property var keyGroups: [
    { title: "Media screen", binds: [
      ["Media screen: show or hide", "Show or hide"],
      ["Media screen: corner, tile or full screen", "Next view"],
      ["Media screen: move window on or off", "Move window on or off"]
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

  function keyName(modmask, key) {
    var parts = []
    if (modmask & 64) parts.push("Super")
    if (modmask & 4) parts.push("Ctrl")
    if (modmask & 8) parts.push("Alt")
    if (modmask & 1) parts.push("Shift")
    parts.push(key)
    return parts.join(" + ")
  }

  function readKeys(text) {
    var binds
    try { binds = JSON.parse(text) } catch (e) { return [] }
    var found = {}
    for (var i = 0; i < binds.length; i++) {
      var description = String(binds[i].description || "").replace(/^Pad: /, "")
      if (!found[description]) found[description] = []
      found[description].push(root.keyName(binds[i].modmask, binds[i].key))
    }
    return root.keyGroups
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

  Process {
    id: keysReader
    command: ["hyprctl", "binds", "-j"]
    stdout: StdioCollector { id: keysOutput; waitForEnd: true }
    onExited: function(exitCode) {
      if (exitCode === 0) root.keys = root.readKeys(keysOutput.text)
    }
  }

  onOpenedChanged: if (opened) keysReader.running = true

  function heroMeta() {
    var parts = []
    parts.push(mediaOn ? "Media screen " + (mediaView === "hidden" ? "hidden" : viewLabel(mediaViews, mediaView)) : "Media screen off")
    parts.push(agentsOn ? busyScreens.length + " agent " + (busyScreens.length === 1 ? "screen" : "screens") + " in use" : "No agent screens")
    return parts.join(" · ")
  }

  function open() {
    controller.show()
    Qt.callLater(function() { keyCatcher.forceActiveFocus() })
  }
  function close() { controller.hide() }
  function toggle() { if (opened) close(); else open() }
  function switchPanel(direction) {
    if (bar && typeof bar.switchPanelFrom === "function")
      return bar.switchPanelFrom(barIdentity, direction)
    return false
  }

  KeyboardPanel {
    id: panel
    anchorItem: root.anchorItem
    owner: root.barIdentity
    bar: root.bar
    open: root.opened
    focusTarget: keyCatcher
    contentWidth: panel.fittedContentWidth(Style.space(440))
    contentHeight: panel.fittedContentHeight(contentColumn.implicitHeight, panel.screenH * 0.8)

    PanelKeyCatcher {
      id: keyCatcher
      anchors.fill: parent
      onCloseRequested: root.close()
      onTabRequested: function(direction) { root.switchPanel(direction) }

      Flickable {
        id: panelFlick
        anchors.fill: parent
        contentWidth: width
        contentHeight: contentColumn.implicitHeight
        clip: true
        boundsBehavior: Flickable.StopAtBounds
        interactive: contentHeight > height
        ScrollBar.vertical: ScrollBar { policy: ScrollBar.AsNeeded }

        Column {
          id: contentColumn
          width: panelFlick.width
          spacing: Style.space(12)

          Item {
            width: parent.width
            implicitHeight: Math.max(heroIcon.implicitHeight, heroLabels.implicitHeight)

            Text {
              id: heroIcon
              anchors.left: parent.left
              anchors.verticalCenter: parent.verticalCenter
              text: root.hostWidget ? root.hostWidget.icon : ""
              color: root.contentForeground
              font.family: root.contentFontFamily
              font.pixelSize: Style.font.display
            }

            Column {
              id: heroLabels
              anchors.left: heroIcon.right
              anchors.leftMargin: Style.space(14)
              anchors.right: parent.right
              anchors.verticalCenter: parent.verticalCenter
              spacing: Style.space(2)

              Text {
                width: parent.width
                text: "Overlays"
                textFormat: Text.PlainText
                color: root.contentForeground
                font.family: root.contentFontFamily
                font.pixelSize: Style.font.title
                font.bold: true
              }

              Text {
                width: parent.width
                text: root.heroMeta().toUpperCase()
                textFormat: Text.PlainText
                color: root.mutedColor
                font.family: root.contentFontFamily
                font.pixelSize: Style.font.caption
                font.bold: true
                font.letterSpacing: 1.2
                elide: Text.ElideRight
              }
            }
          }

          // ---------- Media screen ----------
          PanelSeparator { foreground: root.contentForeground }

          SectionTitle {
            title: "Media screen"
            detail: root.mediaOn
              ? (root.mediaView === "hidden" ? "hidden" : root.viewLabel(root.mediaViews, root.mediaView)) + " · " + root.placeOf("media")
              : "off"
          }

          Text {
            visible: !root.mediaOn
            width: parent.width
            text: "Off. Super + Alt + O turns it on, and Super + O moves the focused window onto it."
            textFormat: Text.PlainText
            color: root.mutedColor
            font.family: root.contentFontFamily
            font.pixelSize: Style.font.caption
            wrapMode: Text.WordWrap
          }

          Text {
            visible: root.mediaOn && root.mediaWindows.length === 0
            width: parent.width
            text: "Nothing on it yet. Super + O moves the focused window onto it."
            textFormat: Text.PlainText
            color: root.mutedColor
            font.family: root.contentFontFamily
            font.pixelSize: Style.font.caption
            wrapMode: Text.WordWrap
          }

          Column {
            visible: root.mediaOn && root.mediaWindows.length > 0
            width: parent.width
            spacing: Style.space(2)

            Repeater {
              model: root.mediaWindows

              ItemRow {
                required property var modelData
                title: modelData.title
                detail: modelData.by === "you" ? "" : "Opened by " + modelData.by
                actionText: "Close"
                onActionClicked: root.run(["overlay", "close", modelData.address])
              }
            }
          }

          Flow {
            visible: root.mediaOn && (root.mediaPlayer || root.mediaWindows.length > 1)
            width: parent.width
            spacing: Style.spacing.xs

            PanelButton {
              visible: root.mediaPlayer
              text: "Play/pause"
              onClicked: root.run(["overlay", "play-pause"])
            }

            PanelButton {
              visible: root.mediaPlayer
              text: "Quieter"
              onClicked: root.run(["overlay", "volume", "down"])
            }

            PanelButton {
              visible: root.mediaPlayer
              text: "Louder"
              onClicked: root.run(["overlay", "volume", "up"])
            }

            PanelButton {
              visible: root.mediaWindows.length > 1
              text: "Next window"
              onClicked: root.run(["overlay", "next"])
            }
          }

          Flow {
            visible: root.mediaOn
            width: parent.width
            spacing: Style.spacing.xs

            Repeater {
              model: root.mediaViews

              PanelButton {
                required property var modelData
                text: modelData.label
                active: root.mediaView === modelData.value
                onClicked: root.run(["overlay", "view", modelData.value])
              }
            }

            PanelButton {
              text: root.mediaView === "hidden" ? "Show" : "Hide"
              onClicked: root.run(["overlay", "view", root.mediaView === "hidden" ? "corner" : "hidden"])
            }

            PanelButton {
              text: "Take over"
              onClicked: root.take("OVERLAY")
            }

            PanelButton {
              text: "Close"
              onClicked: root.run(["overlay", "close"])
            }
          }

          PanelButton {
            visible: !root.mediaOn
            text: "Turn on"
            onClicked: root.run(["overlay", "on"])
          }

          PlacePicker {
            visible: root.mediaOn
            current: root.placeOf("media")
            onPicked: function(place) { root.run(["overlay", "place", place]) }
          }

          StepRow {
            visible: root.mediaOn
            percent: root.sizeOf("media")
            minimum: root.service ? root.service.minSize : 0
            maximum: root.service ? root.service.maxSize : 100
            onStep: function(direction) { root.run(["overlay", "size", direction]) }
          }

          StepRow {
            visible: root.mediaOn
            label: "Opacity"
            percent: root.opacityOf("media")
            minimum: root.service ? root.service.minOpacity : 0
            maximum: root.service ? root.service.maxOpacity : 100
            lowerWord: "less"
            higherWord: "more"
            onStep: function(direction) { root.run(["overlay", "opacity", direction]) }
          }

          StepRow {
            visible: root.mediaOn
            label: "Padding"
            percent: root.paddingOf("media")
            minimum: root.service ? root.service.minPadding : 0
            maximum: root.service ? root.service.maxPadding : 200
            lowerWord: "less"
            higherWord: "more"
            unit: "px"
            onStep: function(direction) { root.run(["overlay", "padding", direction]) }
          }

          StepRow {
            visible: root.mediaOn
            label: "Border"
            percent: root.borderOf("media")
            minimum: root.service ? root.service.minBorder : 0
            maximum: root.service ? root.service.maxBorder : 12
            lowerWord: "less"
            higherWord: "more"
            unit: "px"
            zeroText: "None"
            onStep: function(direction) { root.run(["overlay", "border", direction]) }
          }

          // The shape while what's in front shows; it keeps it for next time
          Row {
            visible: root.mediaOn && root.mediaWindows.length > 0
            spacing: Style.space(10)

            PanelSectionHeader {
              anchors.verticalCenter: parent.verticalCenter
              width: Style.space(64)
              text: "Aspect"
              foreground: root.contentForeground
              fontFamily: root.contentFontFamily
            }

            Flow {
              anchors.verticalCenter: parent.verticalCenter
              width: contentColumn.width - Style.space(74)
              spacing: Style.spacing.xs

              PanelButton {
                text: "Fit"
                tooltipText: "Fit the picture in front"
                onClicked: root.run(["overlay", "aspect", "fit"])
              }

              Repeater {
                model: [[16, 9], [4, 3], [1, 1], [9, 16]]

                PanelButton {
                  required property var modelData
                  text: modelData[0] + ":" + modelData[1]
                  active: !!root.service && Math.abs(root.service.mediaAspect - modelData[1] / modelData[0]) < 0.01
                  onClicked: root.run(["overlay", "aspect", modelData[0] + ":" + modelData[1]])
                }
              }
            }
          }

          ToggleRow {
            visible: root.mediaOn
            label: "Label"
            shown: root.labelShown("media")
            onPicked: function(value) { root.run(["overlay", "label", value]) }
          }

          // ---------- Agent screens ----------
          PanelSeparator { foreground: root.contentForeground }

          SectionTitle {
            title: "Agent screens"
            detail: root.agentsOn
              ? root.viewLabel(root.agentViews, root.agentMode) + " · " + root.placeOf("agent")
              : "off"
          }

          Text {
            visible: root.busyScreens.length === 0
            width: parent.width
            text: root.agentsOn ? "Nothing on them right now." : "They turn on when an agent opens a browser window."
            textFormat: Text.PlainText
            color: root.mutedColor
            font.family: root.contentFontFamily
            font.pixelSize: Style.font.caption
            wrapMode: Text.WordWrap
          }

          Column {
            visible: root.busyScreens.length > 0
            width: parent.width
            spacing: Style.space(2)

            Repeater {
              model: root.busyScreens

              ItemRow {
                required property var modelData
                readonly property string screenName: String(modelData.name || "")
                title: root.service ? root.service.label(screenName) : screenName
                detail: {
                  var count = root.service ? (root.service.windowCounts[screenName] || 0) : 0
                  var flagged = root.service && root.service.isFlagged(screenName) ? "Needs you · " : ""
                  return flagged + count + (count === 1 ? " window" : " windows")
                }
                actionText: "Take over"
                onActionClicked: root.take(screenName)
              }
            }
          }

          Flow {
            visible: root.agentsOn
            width: parent.width
            spacing: Style.spacing.xs

            Repeater {
              model: root.agentViews

              PanelButton {
                required property var modelData
                text: modelData.label
                active: root.agentMode === modelData.value
                onClicked: root.run(["agent", "screen", "view", modelData.value])
              }
            }
          }

          PlacePicker {
            current: root.placeOf("agent")
            onPicked: function(place) { root.run(["agent", "screen", "place", place]) }
          }

          StepRow {
            percent: root.sizeOf("agent")
            minimum: root.service ? root.service.minSize : 0
            maximum: root.service ? root.service.maxSize : 100
            onStep: function(direction) { root.run(["agent", "screen", "size", direction]) }
          }

          StepRow {
            label: "Opacity"
            percent: root.opacityOf("agent")
            minimum: root.service ? root.service.minOpacity : 0
            maximum: root.service ? root.service.maxOpacity : 100
            lowerWord: "less"
            higherWord: "more"
            onStep: function(direction) { root.run(["agent", "screen", "opacity", direction]) }
          }

          StepRow {
            label: "Padding"
            percent: root.paddingOf("agent")
            minimum: root.service ? root.service.minPadding : 0
            maximum: root.service ? root.service.maxPadding : 200
            lowerWord: "less"
            higherWord: "more"
            unit: "px"
            onStep: function(direction) { root.run(["agent", "screen", "padding", direction]) }
          }

          StepRow {
            label: "Border"
            percent: root.borderOf("agent")
            minimum: root.service ? root.service.minBorder : 0
            maximum: root.service ? root.service.maxBorder : 12
            lowerWord: "less"
            higherWord: "more"
            unit: "px"
            zeroText: "None"
            onStep: function(direction) { root.run(["agent", "screen", "border", direction]) }
          }

          ToggleRow {
            label: "Label"
            shown: root.labelShown("agent")
            onPicked: function(value) { root.run(["agent", "screen", "label", value]) }
          }

          // ---------- Keys ----------
          PanelSeparator {
            visible: root.keys.length > 0
            foreground: root.contentForeground
          }

          SectionTitle {
            visible: root.keys.length > 0
            title: "Keys"
          }

          Column {
            visible: root.keys.length > 0
            width: parent.width
            spacing: Style.space(12)

            Repeater {
              model: root.keys

              Column {
                id: keyGroup
                required property var modelData
                width: parent.width
                spacing: Style.space(6)

                Text {
                  leftPadding: Style.space(6)
                  text: keyGroup.modelData.title
                  textFormat: Text.PlainText
                  color: root.mutedColor
                  font.family: root.contentFontFamily
                  font.pixelSize: Style.font.caption
                  font.bold: true
                }

                Repeater {
                  model: keyGroup.modelData.rows

                  KeyRow {
                    required property var modelData
                    label: modelData.label
                    keys: modelData.keys
                  }
                }
              }
            }
          }

          Item {
            width: parent.width
            height: Style.space(4)
          }
        }
      }
    }
  }

  // One key binding: what it does, and its keys
  component KeyRow: Item {
    id: keyRow
    property string label: ""
    property string keys: ""

    width: contentColumn.width
    implicitHeight: Math.max(keyLabel.implicitHeight, keyKeys.implicitHeight)

    Text {
      id: keyLabel
      anchors.left: parent.left
      anchors.leftMargin: Style.space(6)
      anchors.right: keyKeys.left
      anchors.rightMargin: Style.space(10)
      anchors.verticalCenter: parent.verticalCenter
      text: keyRow.label
      textFormat: Text.PlainText
      color: root.contentForeground
      font.family: root.contentFontFamily
      font.pixelSize: Style.font.caption
      elide: Text.ElideRight
    }

    Text {
      id: keyKeys
      anchors.right: parent.right
      anchors.rightMargin: Style.space(6)
      anchors.verticalCenter: parent.verticalCenter
      text: keyRow.keys
      textFormat: Text.PlainText
      color: root.mutedColor
      font.family: root.contentFontFamily
      font.pixelSize: Style.font.caption
      font.bold: true
    }
  }

  component PanelButton: Button {
    fontSize: Style.font.caption
    foreground: root.contentForeground
    fontFamily: root.contentFontFamily
    horizontalPadding: Style.spacing.sm
    verticalPadding: Style.spacing.controlPaddingY
    bordered: true
  }

  component SectionTitle: Item {
    id: sectionTitle
    property string title: ""
    property string detail: ""

    width: contentColumn.width
    implicitHeight: Math.max(sectionHeader.implicitHeight, sectionDetail.implicitHeight)

    PanelSectionHeader {
      id: sectionHeader
      anchors.left: parent.left
      anchors.verticalCenter: parent.verticalCenter
      text: sectionTitle.title
      foreground: root.contentForeground
      fontFamily: root.contentFontFamily
    }

    Text {
      id: sectionDetail
      anchors.right: parent.right
      anchors.rightMargin: Style.space(6)
      anchors.verticalCenter: parent.verticalCenter
      text: sectionTitle.detail
      textFormat: Text.PlainText
      color: root.mutedColor
      font.family: root.contentFontFamily
      font.pixelSize: Style.font.caption
      font.bold: true
    }
  }

  // One window or screen, with a button that acts on it
  component ItemRow: Item {
    id: itemRow
    property string title: ""
    property string detail: ""
    property string actionText: ""

    signal actionClicked()

    width: contentColumn.width
    implicitHeight: Math.max(rowText.implicitHeight, rowAction.implicitHeight) + Style.space(8)

    Column {
      id: rowText
      anchors.left: parent.left
      anchors.leftMargin: Style.space(6)
      anchors.right: rowAction.left
      anchors.rightMargin: Style.space(10)
      anchors.verticalCenter: parent.verticalCenter
      spacing: Style.space(2)

      Text {
        width: parent.width
        text: itemRow.title
        textFormat: Text.PlainText
        color: root.contentForeground
        font.family: root.contentFontFamily
        font.pixelSize: Style.font.body
        elide: Text.ElideRight
      }

      Text {
        width: parent.width
        visible: text !== ""
        text: itemRow.detail
        textFormat: Text.PlainText
        color: root.mutedColor
        font.family: root.contentFontFamily
        font.pixelSize: Style.font.caption
        elide: Text.ElideRight
      }
    }

    PanelButton {
      id: rowAction
      anchors.right: parent.right
      anchors.verticalCenter: parent.verticalCenter
      text: itemRow.actionText
      onClicked: itemRow.actionClicked()
    }
  }

  // A setting a step lower or higher at a time, such as size, opacity or
  // padding
  component StepRow: Row {
    id: stepRow
    property string label: "Size"
    property int percent: 0
    property int minimum: 0
    property int maximum: 100
    property string lowerWord: "smaller"
    property string higherWord: "larger"
    property string unit: "%"
    // Shown instead of 0 and the unit, such as None for no border
    property string zeroText: ""

    signal step(string direction)

    spacing: Style.space(10)

    PanelSectionHeader {
      anchors.verticalCenter: parent.verticalCenter
      width: Style.space(64)
      text: stepRow.label
      foreground: root.contentForeground
      fontFamily: root.contentFontFamily
    }

    PanelButton {
      anchors.verticalCenter: parent.verticalCenter
      text: "−"
      tooltipText: stepRow.label + ": " + stepRow.lowerWord
      enabled: stepRow.percent > stepRow.minimum
      onClicked: stepRow.step(stepRow.lowerWord)
    }

    Text {
      anchors.verticalCenter: parent.verticalCenter
      width: Style.space(44)
      horizontalAlignment: Text.AlignHCenter
      text: stepRow.percent === 0 && stepRow.zeroText ? stepRow.zeroText : stepRow.percent + stepRow.unit
      textFormat: Text.PlainText
      color: root.contentForeground
      font.family: root.contentFontFamily
      font.pixelSize: Style.font.body
    }

    PanelButton {
      anchors.verticalCenter: parent.verticalCenter
      text: "+"
      tooltipText: stepRow.label + ": " + stepRow.higherWord
      enabled: stepRow.percent < stepRow.maximum
      onClicked: stepRow.step(stepRow.higherWord)
    }
  }

  // A setting that's on or off, such as the views' labels
  component ToggleRow: Row {
    id: toggleRow
    property string label: ""
    property bool shown: false

    signal picked(string value)

    spacing: Style.space(10)

    PanelSectionHeader {
      anchors.verticalCenter: parent.verticalCenter
      width: Style.space(64)
      text: toggleRow.label
      foreground: root.contentForeground
      fontFamily: root.contentFontFamily
    }

    PanelButton {
      anchors.verticalCenter: parent.verticalCenter
      text: "On"
      active: toggleRow.shown
      onClicked: toggleRow.picked("on")
    }

    PanelButton {
      anchors.verticalCenter: parent.verticalCenter
      text: "Off"
      active: !toggleRow.shown
      onClicked: toggleRow.picked("off")
    }
  }

  // The eight places on a 3x3 grid, the middle left empty
  component PlacePicker: Row {
    id: picker
    property string current: ""

    signal picked(string place)

    spacing: Style.space(10)

    readonly property var cells: [
      { place: "top-left", glyph: "↖" }, { place: "top", glyph: "↑" }, { place: "top-right", glyph: "↗" },
      { place: "left", glyph: "←" }, { place: "", glyph: "" }, { place: "right", glyph: "→" },
      { place: "bottom-left", glyph: "↙" }, { place: "bottom", glyph: "↓" }, { place: "bottom-right", glyph: "↘" }
    ]

    PanelSectionHeader {
      anchors.verticalCenter: parent.verticalCenter
      text: "Place"
      foreground: root.contentForeground
      fontFamily: root.contentFontFamily
    }

    Grid {
      id: placeGrid
      columns: 3
      spacing: Style.space(2)

      readonly property real cell: Style.space(26)

      Repeater {
        model: picker.cells

        Item {
          id: placeCell
          required property var modelData
          width: placeGrid.cell
          height: placeGrid.cell

          PanelButton {
            anchors.fill: parent
            visible: placeCell.modelData.place !== ""
            horizontalPadding: 0
            text: placeCell.modelData.glyph
            active: picker.current === placeCell.modelData.place
            tooltipText: placeCell.modelData.place
            onClicked: picker.picked(placeCell.modelData.place)
          }
        }
      }
    }
  }
}
