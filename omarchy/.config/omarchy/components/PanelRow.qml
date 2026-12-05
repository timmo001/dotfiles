import QtQuick
import qs.Commons
import qs.Commons as Commons

// A row in a panel's list: an icon, a title and a muted line under it, with
// an optional control at the end, such as a PanelButton or PanelChip. Given a
// FilterablePanel and its key, it follows the panel's keyboard cursor, takes
// the cursor when the pointer moves over it and reports a click as
// `activated`. Rows in a PanelCard draw the line between them and sit in by
// its `rowIndent`. Docs: /desktop/panels#panelrow
Item {
  id: root

  // The FilterablePanel whose cursor the row follows, and the row's key in it.
  property Item controller: null
  property string entryKey: ""
  // Set by the panel when it has no controller.
  property bool hasCursor: controller !== null && entryIndex >= 0 && controller.cursorActive && controller.cursorIndex === entryIndex

  property string primaryText: ""
  property string secondaryText: ""
  // A glyph, or an image that shows in its place once it loads.
  property string icon: ""
  property url iconSource: ""
  property color iconColor: foreground
  property real iconSize: Style.font.icon
  property real iconWidth: Style.space(22)
  property color foreground: Commons.Color.foreground
  property string fontFamily: Style.font.family
  property PanelLook look: PanelLook { foreground: root.foreground }
  property color primaryColor: foreground
  property color secondaryColor: look.muted
  property real primarySize: Style.font.body
  property real secondarySize: Style.font.caption
  // A control of the panel's own at the end.
  property Component trailingControl: null
  // The line above the row, off for the first row in a card.
  property bool showDivider: true
  // The action the row started is waiting on a device or a command: it pulses
  // until cleared, or dims under reduced motion.
  property bool pending: false
  property bool interactive: true
  property real horizontalPadding: Style.space(8)
  property real verticalPadding: Style.space(8)

  signal activated()
  // The pointer moved over the row, for a panel without a controller.
  signal pointerMoved()

  readonly property int entryIndex: controller && entryKey !== "" ? controller.indexForKey(entryKey) : -1

  // How far the row sits in from each side, under a heading in a PanelCard.
  property real indent: 0

  width: parent ? parent.width : implicitWidth
  implicitHeight: Math.max(look.controlHeight + Style.space(8),
    Math.max(textColumn.implicitHeight, iconItem.implicitHeight, trailingLoader.implicitHeight) + verticalPadding * 2)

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

  // Below the trailing control, so a click on that does only its own thing.
  // The cursor follows the pointer only when it really moves, not when the
  // row slides under a still one.
  MouseArea {
    id: area
    anchors.fill: surface
    enabled: root.interactive
    hoverEnabled: true
    cursorShape: Qt.PointingHandCursor
    onPositionChanged: function(mouse) {
      var globalPoint = area.mapToGlobal(mouse.x, mouse.y)
      if (root.controller) {
        if (!root.controller.pointerMovedTo(globalPoint)) return
        if (root.entryIndex >= 0 && !root.hasCursor) root.controller.selectIndex(root.entryIndex)
      }
      root.pointerMoved()
    }
    onClicked: root.activated()
  }

  Item {
    id: content
    anchors.fill: surface
    anchors.leftMargin: root.horizontalPadding
    anchors.rightMargin: root.horizontalPadding
    opacity: !root.pending ? 1 : (Style.reduceMotion ? 0.6 : pulse.value)

    QtObject {
      id: pulse
      property real value: 1
    }

    SequentialAnimation {
      running: root.pending && !Style.reduceMotion
      loops: Animation.Infinite
      onRunningChanged: if (!running) pulse.value = 1
      NumberAnimation { target: pulse; property: "value"; to: 0.55; duration: Style.duration(600); easing.type: Easing.InOutSine }
      NumberAnimation { target: pulse; property: "value"; to: 1; duration: Style.duration(600); easing.type: Easing.InOutSine }
    }

    Item {
      id: iconItem
      anchors.left: parent.left
      anchors.verticalCenter: parent.verticalCenter
      visible: root.icon !== "" || root.iconSource.toString() !== ""
      width: visible ? root.iconWidth : 0
      implicitHeight: visible ? Math.max(glyph.implicitHeight, image.visible ? image.height : 0) : 0
      height: implicitHeight

      Image {
        id: image
        anchors.centerIn: parent
        width: root.iconWidth
        height: root.iconWidth
        sourceSize.width: width
        sourceSize.height: height
        fillMode: Image.PreserveAspectFit
        source: root.iconSource
        visible: status === Image.Ready
      }

      Text {
        id: glyph
        anchors.centerIn: parent
        visible: !image.visible && root.icon !== ""
        text: root.icon
        textFormat: Text.PlainText
        color: root.iconColor
        font.family: root.fontFamily
        font.pixelSize: root.iconSize
      }
    }

    Column {
      id: textColumn
      anchors.left: iconItem.visible ? iconItem.right : parent.left
      anchors.leftMargin: iconItem.visible ? Style.space(10) : 0
      anchors.right: trailingLoader.item ? trailingLoader.left : parent.right
      anchors.rightMargin: trailingLoader.item ? Style.space(10) : 0
      anchors.verticalCenter: parent.verticalCenter
      spacing: Style.space(2)

      Text {
        width: parent.width
        text: root.primaryText
        textFormat: Text.PlainText
        color: root.primaryColor
        font.family: root.fontFamily
        font.pixelSize: root.primarySize
        elide: Text.ElideRight
      }

      Text {
        width: parent.width
        visible: root.secondaryText !== ""
        text: root.secondaryText
        textFormat: Text.PlainText
        color: root.secondaryColor
        font.family: root.fontFamily
        font.pixelSize: root.secondarySize
        elide: Text.ElideRight
      }
    }

    Loader {
      id: trailingLoader
      anchors.right: parent.right
      anchors.verticalCenter: parent.verticalCenter
      sourceComponent: root.trailingControl
    }
  }
}
