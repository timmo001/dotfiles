import QtQuick
import QtQuick.Controls
import Quickshell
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

          Item {
            width: parent.width
            height: Style.space(4)
          }
        }
      }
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

  // A setting a step lower or higher at a time, such as size or opacity
  component StepRow: Row {
    id: stepRow
    property string label: "Size"
    property int percent: 0
    property int minimum: 0
    property int maximum: 100
    property string lowerWord: "smaller"
    property string higherWord: "larger"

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
      enabled: stepRow.percent > stepRow.minimum
      onClicked: stepRow.step(stepRow.lowerWord)
    }

    Text {
      anchors.verticalCenter: parent.verticalCenter
      width: Style.space(44)
      horizontalAlignment: Text.AlignHCenter
      text: stepRow.percent + "%"
      textFormat: Text.PlainText
      color: root.contentForeground
      font.family: root.contentFontFamily
      font.pixelSize: Style.font.body
    }

    PanelButton {
      anchors.verticalCenter: parent.verticalCenter
      text: "+"
      enabled: stepRow.percent < stepRow.maximum
      onClicked: stepRow.step(stepRow.higherWord)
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
