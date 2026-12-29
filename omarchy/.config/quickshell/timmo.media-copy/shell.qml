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
      try {
        root.view = JSON.parse(file.text())
      } catch (e) {
        root.view = ({})
      }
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

  PanelWindow {
    id: panel
    readonly property var box: root.view.box || { x: 0, y: 0, w: 1, h: 1 }
    readonly property var target: root.screenNamed(root.view.screen)

    visible: root.shown && panel.target !== null
    screen: panel.target
    WlrLayershell.layer: WlrLayer.Overlay
    WlrLayershell.namespace: "timmo-media-copy"
    exclusionMode: ExclusionMode.Ignore
    anchors { top: true; left: true }
    margins { left: panel.box.x; top: panel.box.y }
    implicitWidth: panel.box.w
    implicitHeight: panel.box.h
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

          x: piece.spec.rect.x * panel.box.w
          y: piece.spec.rect.y * panel.box.h
          width: piece.spec.rect.w * panel.box.w
          height: piece.spec.rect.h * panel.box.h
          // Drawn in the order given, lowest first
          z: (root.view.windows || []).findIndex(other => other.address === piece.modelData)
          clip: true

          ScreencopyView {
            id: copy
            captureSource: piece.toplevel ? piece.toplevel.wayland : null
            live: false
            width: piece.width / piece.spec.crop.w
            height: piece.height / piece.spec.crop.h
            x: -piece.spec.crop.x * copy.width
            y: -piece.spec.crop.y * copy.height

            Connections {
              target: root
              function onBeat() { copy.captureFrame() }
            }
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
