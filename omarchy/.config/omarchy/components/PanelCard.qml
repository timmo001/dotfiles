import QtQuick
import qs.Commons
import qs.Commons as Commons

// A group of a panel's content on a raised, rounded surface: a SectionHeading
// first, then its rows, settings or anything else, stacked close, as the rows
// draw their own dividers. Docs: /desktop/panels#panelcard
Rectangle {
  id: root

  property color foreground: Commons.Color.foreground
  property PanelLook look: PanelLook { foreground: root.foreground }
  property real horizontalPadding: Style.space(12)
  property real verticalPadding: Style.space(6)
  property alias spacing: column.spacing
  default property alias content: column.data

  width: parent ? parent.width : implicitWidth
  implicitHeight: column.implicitHeight + verticalPadding * 2
  radius: look.cardRadius
  color: look.raised
  border.width: 1
  border.color: look.line

  Column {
    id: column
    x: root.horizontalPadding
    y: root.verticalPadding
    width: root.width - root.horizontalPadding * 2
    // Just enough that an outlined heading and a row under the cursor don't touch
    spacing: Style.space(3)
  }
}
