import QtQuick
import qs.Commons
import qs.Ui
import "../../components"

Column {
  id: root

  required property var rows
  required property string view
  required property string cursorKey
  required property color foreground
  readonly property PanelLook look: PanelLook { foreground: root.foreground }
  required property string fontFamily
  property bool refreshing: false
  property bool checkingOut: false
  property string status: ""
  property bool sectionsCollapsible: false
  property var expanded: ({ pulls: true, "pulls-empty": true })
  signal hovered(string key)
  signal activated(var entry, int modifiers)
  signal refreshRequested()
  signal ignoreRequested(var entry)
  signal agentRequested(var entry)
  signal checkoutRequested(var entry)
  signal toggleRequested(string id)

  spacing: Style.space(8)

  function pullSummary(entries) {
    var pulls = entries.reduce(function(all, row) {
      return all.concat(row.kind === "pull" ? [row.value] : (row.kind === "pull-repo" ? row.value.pulls : []))
    }, [])
    var ready = pulls.filter(function(pr) { return !pr.draft && pr.checks === "pass" }).length
    var failing = pulls.filter(function(pr) { return !pr.draft && pr.checks === "fail" }).length
    var drafts = pulls.filter(function(pr) { return pr.draft }).length
    return [pulls.length + " open", ready ? ready + " ready" : "", failing ? failing + " failing" : "", drafts ? drafts + (drafts === 1 ? " draft" : " drafts") : ""]
      .filter(Boolean).join(" · ")
  }

  function itemForKey(key) {
    for (var i = 0; i < groups.count; i++) {
      var group = groups.itemAt(i)
      var item = group ? group.itemForKey(key) : null
      if (item) return item
    }
    return null
  }

  Repeater {
    id: groups
    model: ["pulls", "pulls-empty"]
    Column {
      id: group
      required property string modelData
      readonly property var entries: root.rows.filter(function(row) { return row.section === group.modelData && row.kind !== "header-action" })
      readonly property bool bodyShown: root.expanded[modelData] !== false
      visible: modelData === "pulls" || root.view === "pulls"
      width: root.width
      spacing: Style.space(8)

      function itemForKey(key) {
        if (key === "toggle:" + modelData) return heading
        if (key === "action:pulls-refresh" && modelData === "pulls") return heading
        for (var i = 0; i < entries.length; i++)
          if (entries[i].key === key) return items.itemAt(i)
        return null
      }

      SectionHeading {
        id: heading
        icon: ""
        title: group.modelData === "pulls-empty" ? "Without pull requests · " + group.entries.length
          : (root.view === "pulls" ? "With pull requests" : "Pull requests") + " · " + root.pullSummary(group.entries)
        foreground: root.foreground
        fontFamily: root.fontFamily
        refreshable: group.modelData === "pulls"
        refreshing: root.refreshing
        hasCursor: root.cursorKey === "action:pulls-refresh" && group.modelData === "pulls"
        collapsible: root.sectionsCollapsible
        expanded: group.bodyShown
        toggleHasCursor: root.cursorKey === "toggle:" + group.modelData
        onToggleHovered: root.hovered("toggle:" + group.modelData)
        onToggleRequested: root.toggleRequested(group.modelData)
        onRefreshHovered: root.hovered("action:pulls-refresh")
        onRefreshRequested: root.refreshRequested()
      }

      Text {
        visible: group.modelData === "pulls" && group.bodyShown && root.status !== ""
        width: parent.width
        text: root.status
        textFormat: Text.PlainText
        wrapMode: Text.WrapAnywhere
        color: Qt.darker(root.foreground, 1.4)
        font.family: root.fontFamily
        font.pixelSize: Style.font.caption
      }

      Column {
        visible: group.bodyShown
        width: parent.width
        spacing: Style.space(2)
        Repeater {
          id: items
          model: group.entries
          CursorSurface {
            radius: root.look.rowRadius
            required property var modelData
            x: Style.space(8)
            width: Math.max(0, group.width - Style.space(16))
            implicitHeight: row.implicitHeight + Style.space(12)
            hasCursor: root.cursorKey === modelData.key
            foreground: root.foreground
            accent: root.foreground
            Row {
              id: row
              anchors.left: parent.left
              anchors.right: buttons.visible ? buttons.left : parent.right
              anchors.verticalCenter: parent.verticalCenter
              anchors.margins: Style.space(8)
              spacing: Style.space(10)
              Text {
                width: Style.space(22)
                text: modelData.kind === "pull-action" ? "󰙅" : ""
                color: root.foreground
                font.family: root.fontFamily
                font.pixelSize: Style.font.icon
                horizontalAlignment: Text.AlignHCenter
              }
              Column {
                width: Math.max(0, row.width - Style.space(32))
                spacing: Style.space(2)
                Text { width: parent.width; text: modelData.primaryText; textFormat: Text.PlainText; color: root.foreground; font.family: root.fontFamily; font.pixelSize: Style.font.body; font.bold: modelData.ready === true; elide: Text.ElideRight }
                Text { visible: text !== ""; width: parent.width; text: modelData.secondaryText; textFormat: Text.PlainText; color: Qt.darker(root.foreground, 1.4); font.family: root.fontFamily; font.pixelSize: Style.font.caption; elide: Text.ElideRight }
              }
            }
            MouseArea {
              anchors.left: parent.left
              anchors.right: buttons.visible ? buttons.left : parent.right
              anchors.top: parent.top
              anchors.bottom: parent.bottom
              hoverEnabled: true
              cursorShape: Qt.PointingHandCursor
              onEntered: root.hovered(modelData.key)
              onClicked: function(mouse) { root.activated(modelData, mouse.modifiers) }
            }
            Row {
              id: buttons
              visible: modelData.kind === "pull"
              anchors.right: parent.right
              anchors.rightMargin: Style.space(8)
              anchors.verticalCenter: parent.verticalCenter
              spacing: Style.space(4)
              PanelActionButton {
                radius: height / 2
                iconText: "󱚣"
                tooltipText: "Open in agent"
                foreground: root.foreground
                fontFamily: root.fontFamily
                onHovered: function(hovered) { if (hovered) root.hovered(modelData.key) }
                onClicked: root.agentRequested(modelData)
              }
              PanelActionButton {
                radius: height / 2
                enabled: !root.checkingOut
                iconText: "󰘬"
                tooltipText: "Check out pull request"
                foreground: root.foreground
                fontFamily: root.fontFamily
                onHovered: function(hovered) { if (hovered) root.hovered(modelData.key) }
                onClicked: root.checkoutRequested(modelData)
              }
              PanelActionButton {
                radius: height / 2
                enabled: !root.refreshing
                iconText: "󰈉"
                tooltipText: "Ignore pull request"
                foreground: root.foreground
                fontFamily: root.fontFamily
                onHovered: function(hovered) { if (hovered) root.hovered(modelData.key) }
                onClicked: root.ignoreRequested(modelData)
              }
            }
          }
        }
      }
    }
  }
}
