import QtQuick
import QtQuick.Controls
import qs.Commons
import qs.Commons as Commons

// Read-only monospace output, such as a log or command result, that scrolls
// on its own once it passes `maxHeight` and keeps its text selectable.
Rectangle {
  id: root

  property string text: ""
  property real maxHeight: Style.space(240)
  property color foreground: Commons.Color.foreground
  property string fontFamily: "monospace"
  // Keeps the newest output in view as text arrives, such as while following a running command.
  property bool followTail: false
  // The fill and border's opacity over `foreground`.
  property real fillAlpha: 0.05
  property real borderAlpha: 0.12
  property PanelLook look: PanelLook { foreground: root.foreground }

  width: parent ? parent.width : implicitWidth
  implicitHeight: Math.min(maxHeight, output.implicitHeight + Style.space(12))
  radius: look.rowRadius
  color: Qt.rgba(foreground.r, foreground.g, foreground.b, fillAlpha)
  border.width: 1
  border.color: Qt.rgba(foreground.r, foreground.g, foreground.b, borderAlpha)
  clip: true

  Flickable {
    id: flick
    anchors.fill: parent
    anchors.margins: Style.space(6)
    contentWidth: width
    contentHeight: output.implicitHeight
    boundsBehavior: Flickable.StopAtBounds
    interactive: contentHeight > height
    ScrollBar.vertical: ScrollBar { policy: ScrollBar.AsNeeded }
    onContentHeightChanged: if (root.followTail) contentY = Math.max(0, contentHeight - height)

    TextEdit {
      id: output
      width: flick.width
      text: root.text
      textFormat: TextEdit.PlainText
      readOnly: true
      selectByMouse: true
      wrapMode: TextEdit.WrapAtWordBoundaryOrAnywhere
      color: root.foreground
      selectionColor: Qt.rgba(root.foreground.r, root.foreground.g, root.foreground.b, 0.3)
      selectedTextColor: root.foreground
      font.family: root.fontFamily
      font.pixelSize: Style.font.caption
    }
  }
}
