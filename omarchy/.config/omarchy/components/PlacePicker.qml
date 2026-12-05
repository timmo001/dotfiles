import QtQuick
import qs.Commons
import qs.Commons as Commons
import qs.Ui

// Where on the screen something sits, picked from the eight places on a 3 by
// 3 grid with the middle left out, the chosen one filled. Each cell is at
// least a control's height across, so it's a fair target for a finger. In a
// SettingRow, the panel's Left and Right can step through `order()`.
// Docs: /desktop/panels#placepicker
Grid {
  id: root

  // The chosen place, one of the `place` values in `places`.
  property string current: ""
  // The panel's keyboard cursor is on it.
  property bool hasCursor: false
  // Each cell's value, arrow and name, in reading order; "" leaves a gap.
  // Change the names for a panel in another language.
  property var places: [
    { place: "top-left", glyph: "↖", label: "Top left" },
    { place: "top", glyph: "↑", label: "Top" },
    { place: "top-right", glyph: "↗", label: "Top right" },
    { place: "left", glyph: "←", label: "Left" },
    { place: "", glyph: "", label: "" },
    { place: "right", glyph: "→", label: "Right" },
    { place: "bottom-left", glyph: "↙", label: "Bottom left" },
    { place: "bottom", glyph: "↓", label: "Bottom" },
    { place: "bottom-right", glyph: "↘", label: "Bottom right" }
  ]
  property color foreground: Commons.Color.foreground
  property string fontFamily: Style.font.family
  property PanelLook look: PanelLook { foreground: root.foreground }
  property real cellSize: look.controlHeight

  signal picked(string place)

  // The places in the order the arrow keys step through them.
  function order() {
    return places.filter(function(cell) { return cell.place !== "" }).map(function(cell) { return cell.place })
  }

  // The place one step along from the chosen one, stopping at the ends.
  function next(direction) {
    var all = order()
    var index = all.indexOf(current)
    return all[Math.max(0, Math.min(all.length - 1, (index < 0 ? 0 : index + direction)))]
  }

  columns: 3
  spacing: Style.space(3)

  Repeater {
    model: root.places

    Rectangle {
      id: cell
      required property var modelData
      readonly property bool chosen: root.current === modelData.place
      width: root.cellSize
      height: root.cellSize
      // A Grid skips hidden items, so the gap stays in place but shows nothing
      opacity: modelData.place !== "" ? 1 : 0
      enabled: modelData.place !== ""
      radius: Math.max(0, root.look.rowRadius - Style.space(2))
      color: chosen ? root.look.selectedFill : (cellArea.containsMouse ? root.look.hover : "transparent")
      border.width: 1
      border.color: chosen && root.hasCursor ? root.look.cursorBorder
        : (chosen ? root.look.accent : root.look.quietBorder)

      Behavior on color { ColorAnimation { duration: Style.duration(60) } }

      Text {
        anchors.centerIn: parent
        text: cell.modelData.glyph
        textFormat: Text.PlainText
        color: root.foreground
        font.family: root.fontFamily
        font.pixelSize: Style.font.body
      }

      MouseArea {
        id: cellArea
        anchors.fill: parent
        hoverEnabled: true
        cursorShape: Qt.PointingHandCursor
        onClicked: root.picked(cell.modelData.place)
      }

      PanelToolTip {
        visible: cellArea.containsMouse
        text: cell.modelData.label
        fontFamily: root.fontFamily
      }
    }
  }
}
