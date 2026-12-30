// The media screen copy (dot overlay copy): a Quickshell of its own, outside
// the Omarchy shell, drawing what dot-overlay-copy says in its view file.
import QtQuick
import Quickshell
import Quickshell.Io
import Quickshell.Wayland
import Quickshell.Hyprland

ShellRoot {
  id: root

  property var view: ({})
  readonly property bool shown: root.view.shown === true
  // Addresses alone, so a window that only moves keeps its capture
  property var addresses: []

  function pieceOf(address) {
    return (root.view.windows || []).find(piece => piece.address === address)
  }

  function screenNamed(name) {
    return Quickshell.screens.find(screen => screen.name === name) ?? null
  }

  FileView {
    id: file
    path: Quickshell.env("XDG_RUNTIME_DIR") + "/dot-overlay-copy-view.json"
    watchChanges: true
    printErrors: false
    onFileChanged: file.reload()
    onLoaded: {
      let view = {}
      try {
        view = JSON.parse(file.text())
      } catch (e) {}
      // Easing across screens can start off the new one, where nothing draws it
      // so the ease never ends: jump there instead
      const screen = root.screenNamed(view.screen)
      const drawnOn = screen ? `${screen.name} ${screen.width}x${screen.height}` : ""
      const moved = drawnOn !== panel.drawnOn
      if (moved) {
        panel.settled = false
        panel.drawnOn = drawnOn
      }
      root.view = view
      if (moved) Qt.callLater(() => panel.settled = panel.visible)
      // Captured only while it shows
      const next = root.shown ? root.view.windows.map(piece => piece.address) : []
      if (next.join() !== root.addresses.join()) {
        Hyprland.refreshToplevels()
        root.addresses = next
      }
    }
    onLoadFailed: {
      root.view = ({})
      root.addresses = []
    }
  }

  // A capture only finishes when the window's own monitor redraws, and a
  // hidden window never makes it, so change one near-black pixel there
  signal beat()

  PanelWindow {
    visible: root.shown && root.screenNamed(root.view.source) !== null
    screen: root.screenNamed(root.view.source)
    WlrLayershell.layer: WlrLayer.Overlay
    WlrLayershell.namespace: "timmo-media-copy-heartbeat"
    exclusionMode: ExclusionMode.Ignore
    anchors { bottom: true; left: true }
    implicitWidth: 1
    implicitHeight: 1
    mask: Region {}
    color: "transparent"

    Rectangle {
      id: pixel
      property bool odd: false
      anchors.fill: parent
      color: pixel.odd ? "#000000" : "#010101"
    }

    Timer {
      interval: 33
      running: root.shown
      repeat: true
      onTriggered: {
        root.beat()
        pixel.odd = !pixel.odd
      }
    }
  }

  // Changes ease, so a chat opening or a video ending doesn't jump
  component Ease: NumberAnimation {
    duration: 220
    easing.type: Easing.InOutQuad
  }

  PanelWindow {
    id: panel
    readonly property var box: root.view.box || { x: 0, y: 0, w: 1, h: 1 }
    readonly property var target: root.screenNamed(root.view.screen)
    // It appears in place, and eases only once it's there
    property bool settled: false
    property string drawnOn: ""
    property real boxX: panel.box.x
    property real boxY: panel.box.y
    property real boxW: panel.box.w
    property real boxH: panel.box.h

    Behavior on boxX { enabled: panel.settled; Ease {} }
    Behavior on boxY { enabled: panel.settled; Ease {} }
    Behavior on boxW { enabled: panel.settled; Ease {} }
    Behavior on boxH { enabled: panel.settled; Ease {} }

    onVisibleChanged: {
      panel.settled = false
      if (panel.visible) Qt.callLater(() => panel.settled = true)
    }

    visible: root.shown && panel.target !== null
    screen: panel.target
    WlrLayershell.layer: WlrLayer.Overlay
    WlrLayershell.namespace: "timmo-media-copy"
    exclusionMode: ExclusionMode.Ignore
    anchors { top: true; left: true }
    margins { left: Math.round(panel.boxX); top: Math.round(panel.boxY) }
    implicitWidth: Math.round(panel.boxW)
    implicitHeight: Math.round(panel.boxH)
    // Clicks go to what's under it
    mask: Region {}
    color: "transparent"

    Item {
      anchors.fill: parent
      opacity: root.view.opacity ?? 0.8
      clip: true

      Rectangle {
        anchors.fill: parent
        color: "#101010"
      }

      Repeater {
        model: root.addresses

        Item {
          id: piece
          required property string modelData
          readonly property var spec: root.pieceOf(piece.modelData)
            || { rect: { x: 0, y: 0, w: 0, h: 0 }, crop: { x: 0, y: 0, w: 1, h: 1 } }
          readonly property var toplevel: Hyprland.toplevels.values.find(
            t => "0x" + t.address === piece.modelData) ?? null
          property real atX: piece.spec.rect.x
          property real atY: piece.spec.rect.y
          property real atW: piece.spec.rect.w
          property real atH: piece.spec.rect.h
          property real cropX: piece.spec.crop.x
          property real cropY: piece.spec.crop.y
          property real cropW: piece.spec.crop.w
          property real cropH: piece.spec.crop.h

          Behavior on atX { enabled: panel.settled; Ease {} }
          Behavior on atY { enabled: panel.settled; Ease {} }
          Behavior on atW { enabled: panel.settled; Ease {} }
          Behavior on atH { enabled: panel.settled; Ease {} }
          Behavior on cropX { enabled: panel.settled; Ease {} }
          Behavior on cropY { enabled: panel.settled; Ease {} }
          Behavior on cropW { enabled: panel.settled; Ease {} }
          Behavior on cropH { enabled: panel.settled; Ease {} }

          x: piece.atX * panel.width
          y: piece.atY * panel.height
          width: piece.atW * panel.width
          height: piece.atH * panel.height
          // Drawn in the order given, lowest first
          z: (root.view.windows || []).findIndex(other => other.address === piece.modelData)
          clip: true

          ScreencopyView {
            id: copy
            // Quickshell drops the capture for good when one frame fails, as it
            // does when the window changes size while it's being captured, so
            // let go of the window and take it again until there's a picture
            property bool lost: false
            // Beats without a picture
            property int blank: 0

            onHasContentChanged: {
              copy.blank = 0
              if (!copy.hasContent) copy.lost = true
            }

            captureSource: piece.toplevel && !copy.lost ? piece.toplevel.wayland : null
            live: false
            width: piece.width / piece.cropW
            height: piece.height / piece.cropH
            x: -piece.cropX * copy.width
            y: -piece.cropY * copy.height

            Connections {
              target: root
              function onBeat() {
                if (copy.hasContent) return copy.captureFrame()

                copy.blank++

                if (copy.lost) {
                  copy.lost = false
                } else if (copy.blank % (copy.blank < 30 ? 4 : 30) === 0) {
                  // Often at first, then slowly enough for a slow window
                  if (!piece.toplevel) Hyprland.refreshToplevels()
                  copy.lost = true
                }
              }
            }
          }

          Text {
            anchors.fill: parent
            anchors.margins: 8
            visible: copy.blank > 30
            text: "Can't show this window, still trying"
            color: "#ffffff"
            font.pixelSize: 13
            horizontalAlignment: Text.AlignHCenter
            verticalAlignment: Text.AlignVCenter
            wrapMode: Text.Wrap
            elide: Text.ElideRight
          }
        }
      }
    }

    Rectangle {
      anchors.fill: parent
      color: "transparent"
      border.width: root.view.border ?? 0
      border.color: root.view.colour ?? "#ffffff"
    }
  }
}
