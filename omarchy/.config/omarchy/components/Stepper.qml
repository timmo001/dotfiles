import QtQuick
import qs.Commons
import qs.Commons as Commons

// A value a step lower or higher at a time, as `−  30%  +`. The panel owns the
// value and its steps, which needn't be even: it shows `valueText` and answers
// `decreaseRequested` and `increaseRequested`. In a SettingRow, the panel's
// Left and Right press them too. Docs: /desktop/panels#stepper
Row {
  id: root

  property string valueText: ""
  property bool canDecrease: true
  property bool canIncrease: true
  // The buttons' names, shown as their tooltips, for a panel in another language.
  property string decreaseLabel: "Less"
  property string increaseLabel: "More"
  property string decreaseIcon: "−"
  property string increaseIcon: "+"
  // Waiting for the last step to land: the value dims until it does.
  property bool pending: false
  property color foreground: Commons.Color.foreground
  property string fontFamily: Style.font.family
  property real fontSize: Style.font.body
  property PanelLook look: PanelLook { foreground: root.foreground }
  // Wide enough for the longest value, so the buttons don't move as it changes.
  property real valueWidth: Style.space(56)

  signal decreaseRequested()
  signal increaseRequested()

  spacing: Style.space(6)

  PanelButton {
    anchors.verticalCenter: parent.verticalCenter
    icon: root.decreaseIcon
    tooltipText: root.decreaseLabel
    enabled: root.canDecrease
    foreground: root.foreground
    fontFamily: root.fontFamily
    iconSize: root.fontSize
    look: root.look
    onClicked: root.decreaseRequested()
  }

  Text {
    anchors.verticalCenter: parent.verticalCenter
    width: root.valueWidth
    horizontalAlignment: Text.AlignHCenter
    text: root.valueText
    textFormat: Text.PlainText
    color: root.foreground
    opacity: root.pending ? 0.55 : 1
    font.family: root.fontFamily
    font.pixelSize: root.fontSize
    elide: Text.ElideRight

    Behavior on opacity { NumberAnimation { duration: Style.duration(120) } }
  }

  PanelButton {
    anchors.verticalCenter: parent.verticalCenter
    icon: root.increaseIcon
    tooltipText: root.increaseLabel
    enabled: root.canIncrease
    foreground: root.foreground
    fontFamily: root.fontFamily
    iconSize: root.fontSize
    look: root.look
    onClicked: root.increaseRequested()
  }
}
