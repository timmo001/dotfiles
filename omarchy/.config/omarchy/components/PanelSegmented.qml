import QtQuick
import qs.Commons
import qs.Commons as Commons
import qs.Ui

// One of a few options, side by side in a pill, with the chosen one filled.
// `options` is a list of strings, or of { value, label, tooltip }. The panel
// owns the value: it answers `picked`, and its Left and Right can step it with
// `next(direction)`. A panel can instead step a cursor through the options
// and pick with Enter, through `cursorValue`. Docs: /desktop/panels#panelsegmented
Rectangle {
  id: root

  property var options: []
  property string value: ""
  // The panel's keyboard cursor is on it: the arrows change it.
  property bool hasCursor: false
  // The option the panel's cursor is on, for options that each run something
  // (blind positions, presets), so stepping over them doesn't run them all.
  property string cursorValue: ""
  // The options share the whole width evenly, rather than each taking its
  // label's width, so a long set fits a row.
  property bool fillWidth: false
  property color foreground: Commons.Color.foreground
  property string fontFamily: Style.font.family
  property real fontSize: Style.font.caption
  property PanelLook look: PanelLook { foreground: root.foreground }

  signal picked(string value)
  signal hovered(bool isHovered)
  // The pointer moved onto an option, for a panel that moves `cursorValue`.
  signal optionHovered(string value)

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
        readonly property bool cursorOn: root.cursorValue !== "" && root.optionValue(modelData) === root.cursorValue
        height: root.height - Style.space(4)
        width: root.fillWidth && root.options.length > 0
          ? (root.width - Style.space(4) - row.spacing * (root.options.length - 1)) / root.options.length
          : Math.max(height, optionLabel.implicitWidth + Style.space(20))
        radius: root.look.controlRadiusFor(height)
        color: chosen ? root.look.selectedFill : (optionArea.containsMouse || cursorOn ? root.look.hover : "transparent")
        border.width: cursorOn ? 1 : 0
        border.color: root.look.cursorBorder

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
          onEntered: root.optionHovered(root.optionValue(option.modelData))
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
