import QtQuick
import qs.Commons
import qs.Commons as Commons

// A setting's name, and an optional muted line under it, beside its control at
// the end: a Stepper, a PanelSegmented, a ToggleSwitch or the panel's own.
// Given a FilterablePanel and its key, it follows the panel's keyboard cursor
// and takes it when the pointer moves over it. Flag its entry `adjustable` so
// Left and Right change the control. In a PanelCard it sits in by its
// `rowIndent`. Docs: /desktop/panels#settingrow
Item {
  id: root

  // The FilterablePanel whose cursor the row follows, and the row's key in it.
  property Item controller: null
  property string entryKey: ""
  // Set by the panel when it has no controller.
  property bool hasCursor: controller !== null && entryIndex >= 0 && controller.cursorActive && controller.cursorIndex === entryIndex

  property string label: ""
  property string description: ""
  property color foreground: Commons.Color.foreground
  property string fontFamily: Style.font.family
  property PanelLook look: PanelLook { foreground: root.foreground }
  property color labelColor: foreground
  property color descriptionColor: look.muted
  property real labelSize: Style.font.body
  // The line above the row, off for the first row in a card.
  property bool showDivider: true
  property real horizontalPadding: Style.space(8)
  property real verticalPadding: Style.space(6)
  // The control, at the end of the row.
  default property alias control: controlSlot.data

  // The pointer moved over the row, for a panel without a controller.
  signal pointerMoved()

  readonly property int entryIndex: controller && entryKey !== "" ? controller.indexForKey(entryKey) : -1

  // How far the row sits in from each side, under a heading in a PanelCard.
  property real indent: 0

  width: parent ? parent.width : implicitWidth
  implicitHeight: Math.max(look.controlHeight + Style.space(8),
    Math.max(labels.implicitHeight, controlSlot.childrenRect.height) + verticalPadding * 2)

  // The row's highlight and line, inset by `indent`
  Rectangle {
    id: surface
    x: root.indent
    width: root.width - root.indent * 2
    height: root.height
    radius: root.look.rowRadius
    color: root.hasCursor ? root.look.hover : "transparent"
    border.width: root.hasCursor ? 1 : 0
    border.color: root.look.cursorBorder

    Behavior on color { ColorAnimation { duration: Style.duration(60) } }
  }

  Rectangle {
    visible: root.showDivider && !root.hasCursor
    anchors.top: surface.top
    anchors.left: surface.left
    anchors.right: surface.right
    height: 1
    color: root.look.line
  }

  // A handler rather than a MouseArea, so it sees the pointer over the control
  // too. The cursor follows only real movement, not the row sliding under a
  // still pointer.
  HoverHandler {
    onPointChanged: {
      if (!hovered) return
      var globalPoint = root.mapToGlobal(point.position.x, point.position.y)
      if (root.controller) {
        if (!root.controller.pointerMovedTo(globalPoint)) return
        if (root.entryIndex >= 0 && !root.hasCursor) root.controller.selectIndex(root.entryIndex)
      }
      root.pointerMoved()
    }
  }

  Column {
    id: labels
    anchors.left: surface.left
    anchors.leftMargin: root.horizontalPadding
    anchors.right: controlSlot.left
    anchors.rightMargin: Style.space(12)
    anchors.verticalCenter: parent.verticalCenter
    spacing: Style.space(2)

    Text {
      width: parent.width
      text: root.label
      textFormat: Text.PlainText
      color: root.labelColor
      font.family: root.fontFamily
      font.pixelSize: root.labelSize
      elide: Text.ElideRight
    }

    Text {
      width: parent.width
      visible: root.description !== ""
      text: root.description
      textFormat: Text.PlainText
      color: root.descriptionColor
      font.family: root.fontFamily
      font.pixelSize: Style.font.caption
      wrapMode: Text.WordWrap
    }
  }

  Item {
    id: controlSlot
    anchors.right: surface.right
    anchors.rightMargin: root.horizontalPadding
    anchors.verticalCenter: parent.verticalCenter
    width: childrenRect.width
    height: childrenRect.height
  }
}
