import QtQuick
import qs.Commons
import qs.Commons as Commons

// The keys a panel or what it controls answers to, in groups: what each does,
// and its keys at the end. `groups` is a list of { title, rows }, each row a
// { label, keys }. Docs: /desktop/panels#keylist
Column {
  id: root

  property var groups: []
  property color foreground: Commons.Color.foreground
  property PanelLook look: PanelLook { foreground: root.foreground }
  property color mutedColor: look.muted
  property string fontFamily: Style.font.family
  // How far it sits in from each side, under a heading in a PanelCard.
  property real indent: 0
  property real horizontalPadding: Style.space(6) + indent

  width: parent ? parent.width : implicitWidth
  spacing: Style.space(12)

  Repeater {
    model: root.groups

    Column {
      id: group
      required property var modelData
      width: root.width
      spacing: Style.space(6)

      Text {
        visible: text !== ""
        leftPadding: root.horizontalPadding
        text: group.modelData.title || ""
        textFormat: Text.PlainText
        color: root.mutedColor
        font.family: root.fontFamily
        font.pixelSize: Style.font.caption
        font.bold: true
      }

      Repeater {
        model: group.modelData.rows || []

        Item {
          id: keyRow
          required property var modelData
          width: root.width
          implicitHeight: Math.max(label.implicitHeight, keys.implicitHeight)

          Text {
            id: label
            anchors.left: parent.left
            anchors.leftMargin: root.horizontalPadding
            anchors.right: keys.left
            anchors.rightMargin: Style.space(10)
            anchors.verticalCenter: parent.verticalCenter
            text: keyRow.modelData.label
            textFormat: Text.PlainText
            color: root.foreground
            font.family: root.fontFamily
            font.pixelSize: Style.font.caption
            elide: Text.ElideRight
          }

          Text {
            id: keys
            anchors.right: parent.right
            anchors.rightMargin: root.horizontalPadding
            anchors.verticalCenter: parent.verticalCenter
            text: keyRow.modelData.keys
            textFormat: Text.PlainText
            color: root.mutedColor
            font.family: root.fontFamily
            font.pixelSize: Style.font.caption
            font.bold: true
          }
        }
      }
    }
  }
}
