import QtQuick
import Quickshell
import qs.Commons
import qs.Commons as Commons
import qs.Ui

// The Overlays panel's popup, with PanelContent.qml in it: what's on the media
// screen and the agent screens, and how they show.
Panel {
  id: root
  moduleName: "timmo.agent-screen"

  property var anchorItem: null
  property var hostWidget: null
  property var service: null
  readonly property var barIdentity: hostWidget || root
  readonly property color contentForeground: bar ? bar.foreground : Commons.Color.foreground
  readonly property string contentFontFamily: bar ? bar.fontFamily : Style.font.family

  function open() {
    controller.show()
    content.reset()
    Qt.callLater(function() { content.filterController.forceActiveFocus() })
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
    focusTarget: content.filterController
    contentWidth: panel.fittedContentWidth(Style.space(460))
    contentHeight: panel.fittedContentHeight(content.implicitHeight, panel.screenH * 0.85)

    PanelContent {
      id: content
      anchors.fill: parent
      service: root.service
      icon: root.hostWidget ? root.hostWidget.icon : ""
      foreground: root.contentForeground
      fontFamily: root.contentFontFamily
      onCloseRequested: root.close()
      onTabRequested: function(direction) { root.switchPanel(direction) }
      // Taking over grabs the pointer, so get the panel out of the way first
      onTakeRequested: function(screen) {
        root.close()
        Quickshell.execDetached(["dot", "agent", "screen", "take", screen])
      }
    }
  }
}
