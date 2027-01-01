// timmo.agent-screen overlay: draws what Service.qml says shows where. Each
// of the eight places gets a window while views sit there, holding the media
// view nearest the edge and the agent views stacked beside it; the full
// screen and takeover views each get their own, as does the media screen's
// tile.
import QtQuick
import QtQuick.Controls
import Quickshell
import Quickshell.Wayland
import qs.Commons
import qs.Commons as Commons

Item {
  id: root

  property var shell: null
  property var manifest: null

  // The shell hands over this plugin's Service.qml once it loads this
  property var service: null

  // Each kind's width, padding and, in its corner view, opacity come from
  // Service.qml; this padding is only for before it loads
  readonly property int margin: Style.space(24)
  readonly property int gap: Style.space(12)
  // Height over width of each kind's screens, for the views to match
  readonly property real aspect: service ? service.defaultAspect : 9 / 16
  readonly property real agentAspect: service ? service.agentAspect : root.aspect
  readonly property real mediaAspect: service ? service.mediaAspect : root.aspect

  // One view of a hidden screen, with its label along the bottom and its
  // border when its kind shows them
  component ScreenView: Item {
    id: view

    required property var screen
    required property bool shown
    property bool paintCursor: false
    readonly property string screenName: String(view.screen ? view.screen.name : "")
    readonly property string kind: root.service && view.screenName === root.service.mediaName ? "media" : "agent"
    readonly property bool flagged: root.service ? root.service.isFlagged(view.screenName) : false
    readonly property bool labelled: root.service ? root.service.labelShown(view.kind) : true
    readonly property int borderWidth: root.service ? root.service.borderOf(view.kind) : Style.normalBorderWidth

    ScreencopyView {
      id: capture
      readonly property bool wanted: view.shown && !(root.service && root.service.released[view.screenName])
      property bool retaking: false

      anchors.fill: parent
      // Not while dot reshapes the screen: see Service.qml's released
      captureSource: capture.wanted && !capture.retaking ? view.screen : null
      live: true
      paintCursor: view.paintCursor

      // A capture can end up with no picture for good, such as one open in the
      // tile as a copied workspace is put back, so it's taken again
      Timer {
        interval: capture.retaking ? 50 : 1000
        running: capture.wanted && (capture.retaking || !capture.hasContent)
        repeat: true
        onTriggered: capture.retaking = !capture.retaking
      }
    }

    Rectangle {
      visible: view.labelled
      anchors { left: parent.left; right: parent.right; bottom: parent.bottom }
      height: viewLabel.implicitHeight + Style.space(8)
      color: Commons.Color.popups.background
      opacity: 0.85
    }

    Text {
      id: viewLabel
      visible: view.labelled
      anchors { left: parent.left; bottom: parent.bottom; margins: Style.space(4) }
      text: root.service ? root.service.label(view.screenName) : ""
      color: Commons.Color.popups.text
      font.pixelSize: Style.font.body
      elide: Text.ElideRight
      width: parent.width - Style.space(8)
    }

    // A flagged view keeps its accent border with borders off, to be seen
    Rectangle {
      readonly property int thickness: view.flagged ? Math.max(2, view.borderWidth * 2) : view.borderWidth

      visible: thickness > 0
      anchors.fill: parent
      color: "transparent"
      border.width: thickness
      border.color: view.flagged ? Commons.Color.accent : Commons.Color.popups.border
      radius: Style.cornerRadius
    }
  }

  // A round button on the media view's controls; each runs a dot command
  // and says what it does in a tooltip, in the theme's tooltip colours
  component ControlButton: Rectangle {
    id: button

    required property string icon
    required property string tooltip
    property bool shown: true
    property bool active: false
    property real size: Style.space(28)
    signal clicked()

    ToolTip {
      visible: buttonArea.containsMouse
      text: button.tooltip
      delay: 400
      padding: 0
      background: Rectangle {
        color: Commons.Color.tooltip.background
        border.width: Math.max(1, Style.normalBorderWidth)
        border.color: Commons.Color.tooltip.border
      }
      contentItem: Text {
        textFormat: Text.PlainText
        text: button.tooltip
        color: Commons.Color.tooltip.text
        font.family: Style.font.family
        font.pixelSize: Style.font.bodySmall
        leftPadding: Style.spacing.controlPaddingX
        rightPadding: Style.spacing.controlPaddingX
        topPadding: Style.spacing.controlPaddingY
        bottomPadding: Style.spacing.controlPaddingY
      }
    }

    visible: shown
    // Dimmed and still while there's nothing to do, such as no next track
    opacity: enabled ? 1 : 0.35
    width: size
    height: size
    radius: size / 2
    color: button.active || buttonArea.containsMouse ? Commons.Color.menu.selectedBackground : "transparent"

    Text {
      anchors.centerIn: parent
      text: button.icon
      color: button.active || buttonArea.containsMouse ? Commons.Color.menu.selectedText : Commons.Color.popups.text
      font.family: Style.font.family
      font.pixelSize: Math.round(button.size * 0.5)
    }

    MouseArea {
      id: buttonArea
      anchors.fill: parent
      hoverEnabled: true
      cursorShape: Qt.PointingHandCursor
      onClicked: button.clicked()
    }
  }

  // The backing of a group of controls: a pill, or a disc when it's square.
  // Borderless and see-through, as Groundwork's controls over a picture are
  component ControlBacking: Rectangle {
    anchors.fill: parent
    radius: Math.min(width, height) / 2
    color: Qt.alpha(Commons.Color.popups.background, 0.6)
  }

  // The joystick: a ring of eight arrows, one for each place, with the one
  // it's at lit, and step aside in the middle
  component PlacePad: Item {
    id: pad

    property real button: Style.space(26)
    readonly property real ring: pad.button * 1.25
    readonly property string current: root.service ? String(root.service.places.media || "") : ""
    readonly property var arrows: [
      { place: "right", glyph: "→" }, { place: "bottom-right", glyph: "↘" },
      { place: "bottom", glyph: "↓" }, { place: "bottom-left", glyph: "↙" },
      { place: "left", glyph: "←" }, { place: "top-left", glyph: "↖" },
      { place: "top", glyph: "↑" }, { place: "top-right", glyph: "↗" }
    ]

    signal stepAsideRequested()

    width: pad.ring * 2 + pad.button + Style.space(8)
    height: width

    ControlBacking {}

    Repeater {
      model: pad.arrows

      ControlButton {
        required property var modelData
        required property int index
        size: pad.button
        x: pad.width / 2 + pad.ring * Math.cos(index * Math.PI / 4) - size / 2
        y: pad.height / 2 + pad.ring * Math.sin(index * Math.PI / 4) - size / 2
        icon: modelData.glyph
        tooltip: "Move to the " + modelData.place.replace("-", " ")
        active: pad.current === modelData.place
        onClicked: root.service.run(["overlay", "place", modelData.place])
      }
    }

    // Out of the way until the pointer leaves the area it covered
    ControlButton {
      anchors.centerIn: parent
      size: pad.button
      icon: "󰓡"
      tooltip: "Step aside until the pointer leaves"
      onClicked: pad.stepAsideRequested()
    }
  }

  // Two steps, one over the other: bigger and smaller, or more and less solid
  component StepPill: Item {
    id: steps

    property real button: Style.space(26)
    required property string upIcon
    required property string downIcon
    required property string upTooltip
    required property string downTooltip
    signal up()
    signal down()

    width: steps.button + Style.space(8)
    height: stepColumn.implicitHeight + Style.space(8)

    ControlBacking {}

    Column {
      id: stepColumn
      anchors.centerIn: parent
      spacing: Style.space(2)

      ControlButton {
        size: steps.button
        icon: steps.upIcon
        tooltip: steps.upTooltip
        onClicked: steps.up()
      }
      ControlButton {
        size: steps.button
        icon: steps.downIcon
        tooltip: steps.downTooltip
        onClicked: steps.down()
      }
    }
  }

  // How it shows, take over, hide and close, in a row
  component ActionPill: Item {
    id: actions

    // The view it's on: corner, tile or fullscreen, and doesn't offer
    property string view: "corner"
    readonly property bool corner: actions.view === "corner"
    property real button: Style.space(26)
    readonly property int count: 4 + (root.service && root.service.mediaBusy ? 1 : 0) + (root.service && root.service.panelHost !== null ? 1 : 0)

    width: actionRow.implicitWidth + Style.space(8)
    height: actions.button + Style.space(8)

    ControlBacking {}

    Row {
      id: actionRow
      anchors.centerIn: parent
      spacing: Style.space(2)

      // Corner, tile or full screen
      ControlButton {
        size: actions.button
        icon: "󰊔"
        tooltip: "Back to the corner"
        shown: !actions.corner
        onClicked: root.service.run(["overlay", "view", "corner"])
      }
      ControlButton {
        size: actions.button
        icon: "󰕰"
        tooltip: "Tile it as a window"
        shown: actions.view !== "tile"
        onClicked: root.service.run(["overlay", "view", "tile"])
      }
      ControlButton {
        size: actions.button
        icon: "󰊓"
        tooltip: "Full screen"
        shown: actions.view !== "fullscreen"
        onClicked: root.service.run(["overlay", "view", "fullscreen"])
      }
      ControlButton {
        size: actions.button
        icon: "󰍽"
        tooltip: "Take over with your pointer and keyboard"
        shown: root.service ? root.service.mediaBusy : false
        onClicked: root.service.run(["agent", "screen", "take", root.service.mediaName])
      }
      ControlButton {
        size: actions.button
        icon: "󰈉"
        tooltip: "Hide"
        onClicked: root.service.run(["overlay", "view", "hidden"])
      }
      // Padding, border, label and the other shapes live in the panel
      ControlButton {
        size: actions.button
        icon: "󰒓"
        tooltip: "Settings"
        shown: root.service ? root.service.panelHost !== null : false
        onClicked: root.service.panelHost.open()
      }
      ControlButton {
        size: actions.button
        icon: "󰅖"
        tooltip: "Close everything and turn the media screen off"
        onClicked: root.service.run(["overlay", "close"])
      }
    }
  }

  // Mute and volume, with the previous and next track either side of play
  // or pause while the player has a playlist, dimmed when there's none that
  // way. The player playing the window in front shows whether it's playing
  // or muted and is controlled directly; without one, the dot commands send
  // a web page its own keys.
  component PlayerPill: Item {
    id: player

    property real button: Style.space(26)
    property bool shown: true
    readonly property bool busy: root.service ? root.service.mediaBusy : false
    readonly property bool volumes: root.service ? root.service.mediaPlayer : false
    readonly property var mpris: root.service ? root.service.frontPlayer : null
    readonly property bool playlist: player.mpris !== null && (player.mpris.canGoNext || player.mpris.canGoPrevious)
    readonly property bool isPlaying: player.mpris !== null && player.mpris.isPlaying
    // Muting a player sets its volume to 0; a web page's mute can't be seen,
    // apart from a copied page's
    readonly property var front: root.service ? root.service.frontWindow : null
    readonly property bool muted: player.front !== null && player.front.muted !== undefined ? player.front.muted : player.mpris !== null && player.mpris.volumeSupported && player.mpris.volume === 0
    readonly property int count: 2 + (player.volumes ? 2 : 0) + (player.playlist ? 2 : 0)

    visible: player.shown && player.busy && !(root.service && root.service.copyFront)
    width: playerRow.implicitWidth + Style.space(8)
    height: player.button + Style.space(8)

    ControlBacking {}

    Row {
      id: playerRow
      anchors.centerIn: parent
      spacing: Style.space(2)

      ControlButton {
        size: player.button
        icon: String.fromCodePoint(player.muted ? 0xf075f : 0xf057e)
        tooltip: player.muted ? "Unmute" : "Mute"
        active: player.muted
        onClicked: root.service.run(["overlay", "mute"])
      }
      ControlButton {
        size: player.button
        icon: String.fromCodePoint(0xf075e)
        tooltip: "Quieter"
        shown: player.volumes
        onClicked: root.service.run(["overlay", "volume", "down"])
      }
      ControlButton {
        size: player.button
        icon: String.fromCodePoint(0xf04ae)
        tooltip: "Previous track"
        shown: player.playlist
        enabled: player.mpris !== null && player.mpris.canGoPrevious
        onClicked: player.mpris.previous()
      }
      ControlButton {
        size: player.button
        icon: String.fromCodePoint(player.mpris === null ? 0xf040e : player.isPlaying ? 0xf03e4 : 0xf040a)
        tooltip: player.mpris === null ? "Play or pause" : player.isPlaying ? "Pause" : "Play"
        onClicked: {
          if (player.mpris !== null && player.mpris.canTogglePlaying) player.mpris.togglePlaying()
          else root.service.run(["overlay", "play-pause"])
        }
      }
      ControlButton {
        size: player.button
        icon: String.fromCodePoint(0xf04ad)
        tooltip: "Next track"
        shown: player.playlist
        enabled: player.mpris !== null && player.mpris.canGoNext
        onClicked: player.mpris.next()
      }
      ControlButton {
        size: player.button
        icon: String.fromCodePoint(0xf075d)
        tooltip: "Louder"
        shown: player.volumes
        onClicked: root.service.run(["overlay", "volume", "up"])
      }
    }
  }

  // The windows on it, in a column: close the one in front, the previous
  // and next one when there's more than one, then fit the screen to the one
  // in front, reload it or send it to your desktop
  component WindowPill: Item {
    id: windowActions

    property real button: Style.space(26)
    readonly property bool workspace: root.service ? root.service.copyFront : false
    readonly property bool several: root.service ? root.service.mediaWindows.length + (root.service.copyAway ? 1 : 0) > 1 : false
    // A copied workspace has nothing to fit, reload or send
    readonly property int count: (windowActions.workspace ? 1 : 4) + (windowActions.several ? 2 : 0)

    width: windowActions.button + Style.space(8)
    height: windowColumn.implicitHeight + Style.space(8)

    ControlBacking {}

    Column {
      id: windowColumn
      anchors.centerIn: parent
      spacing: Style.space(2)

      ControlButton {
        size: windowActions.button
        icon: "󰅙"
        tooltip: windowActions.workspace ? "Put the workspace back" : "Close this window"
        onClicked: root.service.run(["overlay", "close", "front"])
      }

      ControlButton {
        size: windowActions.button
        icon: String.fromCodePoint(0xf005d)
        tooltip: "Previous"
        shown: windowActions.several
        onClicked: root.service.run(["overlay", "previous"])
      }
      ControlButton {
        size: windowActions.button
        icon: String.fromCodePoint(0xf0045)
        tooltip: "Next"
        shown: windowActions.several
        onClicked: root.service.run(["overlay", "next"])
      }

      ControlButton {
        size: windowActions.button
        icon: "󰩨"
        visible: !windowActions.workspace
        tooltip: "Fit the screen to the picture"
        onClicked: root.service.run(["overlay", "aspect", "fit"])
      }
      ControlButton {
        size: windowActions.button
        icon: "󰑐"
        visible: !windowActions.workspace
        tooltip: "Reload"
        onClicked: root.service.run(["overlay", "reload"])
      }
      ControlButton {
        size: windowActions.button
        icon: "󰍹"
        visible: !windowActions.workspace
        tooltip: "Send to your desktop"
        onClicked: root.service.run(["overlay", "send"])
      }
    }
  }

  // The media screen: live, or a card saying how to put something on it
  component MediaView: Item {
    id: media

    required property bool shown
    // corner, tile or fullscreen
    property string view: "corner"
    readonly property bool corner: media.view === "corner"
    property bool showControls: hover.hovered
    // Only the corner view lets what's behind show through, and never its
    // controls
    readonly property real pictureOpacity: media.corner && root.service ? root.service.opacityOf("media") : 1

    // All of the screen, or only a copied window's part of it, all of it
    // showing whatever shape the view is
    Item {
      id: picture
      anchors.centerIn: parent
      width: Math.min(media.width, media.height / root.mediaAspect)
      height: Math.min(media.height, media.width * root.mediaAspect)
      clip: true
      visible: root.service ? root.service.mediaBusy : false
      readonly property var part: root.service && root.service.copyRect ? root.service.copyRect : [0, 0, 1, 1]

      ScreenView {
        x: -picture.part[0] * width
        y: -picture.part[1] * height
        width: picture.width / picture.part[2]
        height: picture.height / picture.part[3]
        screen: root.service ? root.service.mediaScreen : null
        shown: media.shown && picture.visible
        opacity: media.pictureOpacity
      }
    }

    Rectangle {
      anchors.fill: parent
      visible: root.service ? !root.service.mediaBusy : false
      opacity: media.pictureOpacity
      color: Commons.Color.popups.background
      border.width: root.service ? root.service.borderOf("media") : Style.normalBorderWidth
      border.color: Commons.Color.popups.border
      radius: Style.cornerRadius

      Text {
        anchors.centerIn: parent
        width: parent.width - Style.space(24)
        horizontalAlignment: Text.AlignHCenter
        wrapMode: Text.WordWrap
        // A tile stays while a copied workspace is back on your monitors, and
        // says so rather than showing a black or frozen picture
        readonly property var copy: root.service ? root.service.copied : null
        text: !copy ? "Nothing here yet. Super + O moves a window here."
          : copy.window ? "The copied window is on workspace " + copy.name + "."
          : "Workspace " + copy.name + " is on your screen."
        color: Commons.Color.popups.text
        font.pixelSize: Style.font.body
        visible: !media.showControls
      }
    }

    HoverHandler { id: hover }

    // The ring of arrows toward the middle of the monitor, away from its
    // edge, and the rest on the other side; full screen has no ring, so
    // the rest sit on the right
    readonly property string place: root.service ? root.service.placeOf("media") : ""
    readonly property bool controlsLeft: !media.corner || media.place.indexOf("right") !== -1
    // The controls grow and shrink with the view, within reach either way,
    // but never so big that one group covers another
    readonly property real button: Math.max(1, Math.min(Style.space(28), Math.max(Style.space(16), media.height / 7.5), media.fittingButton))
    readonly property real inset: Style.space(6)
    // Clear of the label along the bottom, when it shows
    readonly property real labelRoom: root.service && root.service.labelShown("media") ? Style.font.body + Style.space(14) : media.inset
    readonly property real fittingButton: {
      var space = Style.space(2)
      var pad = Style.space(8)
      var tall = media.height - media.inset - media.labelRoom - space
      // A pill's length beyond its buttons
      function extra(count) { return (count - 1) * space + pad }
      var limits = media.corner ? [
        // The ring of arrows (3.5 buttons) and size steps, beside how it shows
        (media.width - 3 * media.inset - space - 2 * pad - extra(actionPill.count)) / (4.5 + actionPill.count),
        // The opacity steps, above the ring of arrows
        (tall - extra(2) - pad) / 5.5
      ] : [(media.width - 2 * media.inset - extra(actionPill.count)) / actionPill.count]
      if (root.service && root.service.mediaBusy) limits.push(
        // The windows, above how it shows
        (tall - extra(windowPill.count) - pad) / (windowPill.count + 1),
        // What's playing, between the two top corners
        (media.width - 2 * (media.inset + space + pad) - extra(playerPill.count)) / (playerPill.count + 2))
      return Math.floor(Math.min.apply(null, limits))
    }

    // How it shows, along the bottom, across from the ring of arrows
    ActionPill {
      id: actionPill
      anchors {
        bottom: parent.bottom
        left: media.controlsLeft ? undefined : parent.left
        right: media.controlsLeft ? parent.right : undefined
        margins: media.inset
        bottomMargin: media.labelRoom
      }
      view: media.view
      button: media.button
      visible: media.showControls
    }

    // What's playing, in the middle of the top
    PlayerPill {
      id: playerPill
      anchors {
        top: parent.top
        horizontalCenter: parent.horizontalCenter
        margins: media.inset
      }
      button: media.button
      shown: media.showControls
    }

    // From the top corner on the outer side, clear of the controls along
    // the bottom
    WindowPill {
      id: windowPill
      anchors {
        top: parent.top
        left: media.controlsLeft ? undefined : parent.left
        right: media.controlsLeft ? parent.right : undefined
        margins: media.inset
      }
      button: media.button
      visible: media.showControls && (root.service ? root.service.mediaBusy : false)
    }

    Row {
      anchors {
        bottom: parent.bottom
        right: media.controlsLeft ? undefined : parent.right
        left: media.controlsLeft ? parent.left : undefined
        margins: media.inset
        bottomMargin: media.labelRoom
      }
      layoutDirection: media.controlsLeft ? Qt.LeftToRight : Qt.RightToLeft
      spacing: Style.space(6)
      visible: media.showControls && media.corner

      PlacePad {
        button: media.button
        onStepAsideRequested: root.service.stepAside(hover.point.position.x, hover.point.position.y, media.width, media.height)
      }

      StepPill {
        anchors.bottom: parent.bottom
        button: media.button
        upIcon: "+"
        downIcon: "−"
        upTooltip: "Bigger"
        downTooltip: "Smaller"
        onUp: root.service.run(["overlay", "size", "larger"])
        onDown: root.service.run(["overlay", "size", "smaller"])
      }
    }

    // How see-through the corner view is, in the top corner on the ring's
    // side: solid circle for more solid, hollow for more see-through
    StepPill {
      anchors {
        top: parent.top
        left: media.controlsLeft ? parent.left : undefined
        right: media.controlsLeft ? undefined : parent.right
        margins: media.inset
      }
      visible: media.showControls && media.corner
      button: media.button
      upIcon: "●"
      downIcon: "○"
      upTooltip: "More solid"
      downTooltip: "More see-through"
      onUp: root.service.run(["overlay", "opacity", "more"])
      onDown: root.service.run(["overlay", "opacity", "less"])
    }
  }

  // The views at one place: a column in a corner or on the left or right
  // edge, a row on the top or bottom edge
  Variants {
    model: ["top-left", "top", "top-right", "left", "right", "bottom-left", "bottom", "bottom-right"]

    PanelWindow {
      id: spot

      required property string modelData
      readonly property var items: root.service ? root.service.itemsAt(modelData) : []
      readonly property int count: items.length
      readonly property bool across: modelData === "top" || modelData === "bottom"
      readonly property var monitor: root.service ? root.service.targetScreen : null
      readonly property real monitorWidth: monitor ? monitor.width : 1280
      readonly property real monitorHeight: monitor ? monitor.height : 720
      // Each view as big as its kind's size, in its kind's shape, all
      // shrunk alike when the stack would run off the monitor
      readonly property var naturalWidths: items.map(function(item) {
        if (!root.service) return spot.monitorWidth * 0.25
        var flagged = item.kind === "agent" && root.service.isFlagged(item.screen ? item.screen.name : "")
        return spot.monitorWidth * root.service.sizeOf(item.kind) * root.service.widthFactor(item.kind) * (flagged ? 2 : 1)
      })
      readonly property var naturalHeights: items.map(function(item, index) {
        return (spot.naturalWidths[index] || 0) * (root.service ? root.service.aspectOf(item.kind) : root.aspect)
      })
      readonly property real naturalWidest: naturalWidths.reduce(function(widest, width) { return Math.max(widest, width) }, 0)
      readonly property real naturalTallest: naturalHeights.reduce(function(tallest, height) { return Math.max(tallest, height) }, 0)
      readonly property real naturalLength: (spot.across ? naturalWidths : naturalHeights).reduce(function(total, length) {
        return total + length
      }, 0)
      // Each kind's padding from the edges; views sharing a place take the
      // larger
      readonly property int padding: items.reduce(function(widest, item) {
        return Math.max(widest, root.service ? Style.space(root.service.paddingOf(item.kind)) : root.margin)
      }, 0)
      readonly property real room: (across ? monitorWidth : monitorHeight) - spot.padding * 2 - root.gap * Math.max(0, count - 1)
      readonly property real fit: naturalLength > 0 ? Math.min(1, room / naturalLength) : 1

      visible: count > 0 && monitor !== null
      screen: monitor
      anchors {
        top: modelData.indexOf("top") === 0
        bottom: modelData.indexOf("bottom") === 0
        left: modelData.indexOf("left") !== -1
        right: modelData.indexOf("right") !== -1
      }
      margins { top: spot.padding; bottom: spot.padding; left: spot.padding; right: spot.padding }
      implicitWidth: Math.max(1, Math.round(across
        ? naturalLength * fit + root.gap * Math.max(0, count - 1)
        : naturalWidest * fit))
      implicitHeight: Math.max(1, Math.round(across
        ? naturalTallest * fit
        : naturalLength * fit + root.gap * Math.max(0, count - 1)))
      color: "transparent"
      WlrLayershell.namespace: "timmo-agent-screen"
      WlrLayershell.layer: WlrLayer.Overlay
      WlrLayershell.keyboardFocus: WlrKeyboardFocus.None
      // Kept clear of the bar and anything else that reserves an edge, but
      // reserves nothing itself
      exclusionMode: ExclusionMode.Normal
      exclusiveZone: 0

      Grid {
        anchors.fill: parent
        columns: spot.across ? Math.max(1, spot.count) : 1
        spacing: root.gap
        // Views of different sizes line up along the monitor's edge
        horizontalItemAlignment: spot.modelData.indexOf("right") !== -1 ? Grid.AlignRight
          : spot.modelData.indexOf("left") !== -1 ? Grid.AlignLeft : Grid.AlignHCenter
        verticalItemAlignment: spot.modelData.indexOf("bottom") === 0 ? Grid.AlignBottom
          : spot.modelData.indexOf("top") === 0 ? Grid.AlignTop : Grid.AlignVCenter

        Repeater {
          model: spot.items

          Loader {
            id: slot
            required property var modelData
            required property int index
            width: (spot.naturalWidths[index] || 0) * spot.fit
            height: (spot.naturalHeights[index] || 0) * spot.fit
            sourceComponent: modelData.kind === "media" ? mediaItem : agentItem

            Component {
              id: mediaItem
              MediaView { shown: spot.visible }
            }

            Component {
              id: agentItem
              ScreenView {
                id: agentView

                screen: slot.modelData.screen
                shown: spot.visible
                opacity: agentView.flagged || !root.service ? 1 : root.service.opacityOf("agent")

                // Wayland only reports the pointer to a surface that takes
                // input, so it keeps its input region and gets out of the
                // way as soon as the pointer arrives, before there's
                // anything to click. A flagged one stays put to be seen.
                HoverHandler {
                  onHoveredChanged: if (hovered && !root.service.anyFlagged) root.service.agentDodged = !root.service.agentDodged
                }
              }
            }
          }
        }
      }
    }
  }

  // The agent screens side by side, filling the focused monitor
  PanelWindow {
    id: full

    readonly property int count: root.service ? root.service.busyScreens.length : 0
    // Side by side in as many columns as keeps each view largest
    readonly property int columns: Math.max(1, Math.ceil(Math.sqrt(count)))
    readonly property int rows: Math.max(1, Math.ceil(count / columns))
    readonly property real viewWidth: Math.min(
      (width - root.gap * (columns + 1)) / columns,
      (height - root.gap * (rows + 1)) / rows / root.agentAspect
    )

    visible: count > 0 && root.service.targetScreen !== null && root.service.mode === "fullscreen"
    screen: root.service ? root.service.targetScreen : null
    anchors { top: true; bottom: true; left: true; right: true }
    color: "black"
    WlrLayershell.namespace: "timmo-agent-screen-full"
    WlrLayershell.layer: WlrLayer.Overlay
    WlrLayershell.keyboardFocus: WlrKeyboardFocus.Exclusive
    exclusionMode: ExclusionMode.Ignore

    Item {
      anchors.fill: parent
      focus: true
      Keys.onEscapePressed: root.service.mode = "overlay"

      Grid {
        anchors.centerIn: parent
        columns: full.columns
        spacing: root.gap

        Repeater {
          model: root.service ? root.service.busyScreens : []

          ScreenView {
            required property var modelData
            screen: modelData
            shown: full.visible
            width: full.viewWidth
            height: full.viewWidth * root.agentAspect
          }
        }
      }

      MouseArea {
        anchors.fill: parent
        onClicked: root.service.mode = "overlay"
      }
    }
  }

  // The media screen filling the focused monitor, with its controls
  PanelWindow {
    id: mediaFull

    readonly property real viewWidth: Math.min(width - root.gap * 2, (height - root.gap * 2) / root.mediaAspect)

    visible: root.service ? root.service.mediaFull && root.service.targetScreen !== null : false
    screen: root.service ? root.service.targetScreen : null
    anchors { top: true; bottom: true; left: true; right: true }
    color: "black"
    WlrLayershell.namespace: "timmo-agent-screen-media"
    WlrLayershell.layer: WlrLayer.Overlay
    WlrLayershell.keyboardFocus: WlrKeyboardFocus.Exclusive
    exclusionMode: ExclusionMode.Ignore

    Item {
      anchors.fill: parent
      focus: true
      Keys.onEscapePressed: root.service.mediaView = "corner"

      MediaView {
        anchors.centerIn: parent
        width: mediaFull.viewWidth
        height: mediaFull.viewWidth * root.mediaAspect
        shown: mediaFull.visible
        view: "fullscreen"
        showControls: true
      }
    }
  }

  // The media screen's tile, a window Hyprland tiles like any other. It stays
  // open, and so where you put it, whatever it shows, until the view changes
  LazyLoader {
    active: root.service ? root.service.mediaView === "tile" : false

    FloatingWindow {
      // hypr/hosts/desktop/monitors.lua matches it by this
      title: "Media screen"
      color: "black"
      implicitWidth: 640
      implicitHeight: 360
      // Closing it by hand hides the media screen. On any other change of view
      // it's already on the new one here
      onClosed: if (root.service && root.service.mediaView === "tile") root.service.mediaView = "hidden"

      MediaView {
        anchors.fill: parent
        shown: true
        view: "tile"
      }
    }
  }

  // A hidden screen taken over, full screen on the monitor the user was on
  PanelWindow {
    id: taken

    readonly property bool media: root.service ? root.service.takenName === root.service.overlayName || root.service.takenName === root.service.copyName : false
    readonly property real takenAspect: taken.media ? root.mediaAspect : root.agentAspect
    readonly property real hintHeight: hint.implicitHeight + root.gap * 2
    readonly property real viewWidth: Math.min(
      width - root.gap * 2,
      (height - taken.hintHeight - root.gap) / taken.takenAspect
    )

    visible: root.service ? root.service.mode === "takeover" && root.service.takenScreen !== null && root.service.hostScreen !== null : false
    screen: root.service ? root.service.hostScreen : null
    anchors { top: true; bottom: true; left: true; right: true }
    color: "black"
    WlrLayershell.namespace: "timmo-agent-screen-takeover"
    WlrLayershell.layer: WlrLayer.Overlay
    // The keyboard and pointer belong to the hidden screen while it's taken
    WlrLayershell.keyboardFocus: WlrKeyboardFocus.None
    exclusionMode: ExclusionMode.Ignore
    mask: Region {}

    Text {
      id: hint
      anchors { top: parent.top; horizontalCenter: parent.horizontalCenter; topMargin: root.gap }
      text: root.service && root.service.copied && root.service.takenName === root.service.copyName
        ? "Your pointer and keyboard are on workspace " + root.service.copied.name + ". Super + Ctrl + S gives it back."
        : taken.media
        ? "Your pointer and keyboard are on the media screen. Super + O moves the focused window back, and Super + Ctrl + S gives it back."
        : "Your pointer and keyboard are on " + (root.service ? root.service.takenName : "") + ". Super + Ctrl + S gives it back."
      color: Commons.Color.popups.text
      font.pixelSize: Style.font.body
    }

    ScreenView {
      anchors { top: hint.bottom; horizontalCenter: parent.horizontalCenter; topMargin: root.gap }
      screen: root.service ? root.service.takenScreen : null
      shown: taken.visible
      paintCursor: true
      width: taken.viewWidth
      height: taken.viewWidth * taken.takenAspect
    }
  }
}
