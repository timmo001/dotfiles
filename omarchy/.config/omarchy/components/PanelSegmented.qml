import QtQuick
import qs.Commons
import qs.Commons as Commons
import qs.Ui

// One of a few options, side by side in a pill, with the chosen one filled.
// `options` is a list of strings, or of { value, label, tooltip }. The panel
// owns the value: it answers `picked`, and its Left and Right can step it with
// `next(direction)`. Docs: /desktop/panels#panelsegmented
Rectangle {
  id: root

  property var options: []
  property string value: ""
  // The panel's keyboard cursor is on it: the arrows change it.
  property bool hasCursor: false
  property color foreground: Commons.Color.foreground
  property string fontFamily: Style.font.family
  property real fontSize: Style.font.caption
  property PanelLook look: PanelLook { foreground: root.foreground }

  signal picked(string value)
  signal hovered(bool isHovered)

  function optionValue(option) { return typeof option === "object" ? String(option.value) : String(option) }
  function optionLabel(option) { return typeof option === "object" && option.label !== undefined ? String(option.label) : String(option) }
  function optionTooltip(option) { return typeof option === "object" && option.tooltip ? String(option.tooltip) : "" }

  // The value one option along from the chosen one, stopping at the ends.
  function next(direction) {
    let index = -1
    for (let i = 0; i < options.length; i++)
      if (optionValue(options[i]) === value) index = i
    const target = Math.max(0, Math.min(options.length - 1, (index < 0 ? 0 : index + direction)))
    return options.length > 0 ? optionValue(options[target]) : value
  }

  implicitHeight: look.controlHeight
  implicitWidth: row.implicitWidth + Style.space(4)
  radius: look.controlRadiusFor(height)
  color: hasCursor ? look.hover : "transparent"
  border.width: 1
  border.color: hasCursor ? look.cursorBorder : look.quietBorder

  HoverHandler {
    onHoveredChanged: root.hovered(hovered)
  }

  Row {
    id: row
    anchors.centerIn: parent
    spacing: Style.space(2)

    Repeater {
      model: root.options

      Rectangle {
        id: option
        required property var modelData
        readonly property bool chosen: root.optionValue(modelData) === root.value
        height: root.height - Style.space(4)
        width: Math.max(height, optionLabel.implicitWidth + Style.space(20))
        radius: root.look.controlRadiusFor(height)
        color: chosen ? root.look.selectedFill : (optionArea.containsMouse ? root.look.hover : "transparent")

        Behavior on color { ColorAnimation { duration: Style.duration(60) } }

        Text {
          id: optionLabel
          anchors.centerIn: parent
          text: root.optionLabel(option.modelData)
          textFormat: Text.PlainText
          color: root.foreground
          font.family: root.fontFamily
          font.pixelSize: root.fontSize
          font.bold: option.chosen
        }

        MouseArea {
          id: optionArea
          anchors.fill: parent
          hoverEnabled: true
          cursorShape: Qt.PointingHandCursor
          onClicked: root.picked(root.optionValue(option.modelData))
        }

        PanelToolTip {
          visible: root.optionTooltip(option.modelData) !== "" && optionArea.containsMouse
          text: root.optionTooltip(option.modelData)
          fontFamily: root.fontFamily
        }
      }
    }
  }
}
