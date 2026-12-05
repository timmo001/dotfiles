import QtQuick
import QtQuick.Controls
import Quickshell
import Quickshell.Wayland
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "../../components" as PanelComponents

// Games from the Steam, Heroic and Lutris shortcuts, each launched through
// `dot game launch` so it runs in gaming mode, then apps marked for the panel
// (X-Dot-Game-App), such as Moonlight, which launch as they are. Type to filter.
Item {
  id: root

  property var shell: null
  property var service: null
  property bool opened: false
  readonly property color foreground: Commons.Color.foreground
  readonly property string fontFamily: Style.font.family
  readonly property PanelComponents.PanelLook look: PanelComponents.PanelLook { foreground: root.foreground }
  readonly property color mutedColor: look.muted
  readonly property PanelComponents.StatusColors status: PanelComponents.StatusColors {}
  readonly property var storeOrder: ["steam", "heroic", "lutris", "app"]
  readonly property var rows: buildRows()
  readonly property var stores: storeOrder.filter(function(store) {
    return filterController.filteredModel.some(function(row) { return row.kind === "game" && row.section === store })
  })
  readonly property var actionRows: filterController.filteredModel.filter(function(row) { return row.kind === "action" })
  // Stores the user collapsed, kept while the shell runs. Filtering opens every store.
  property var collapsedSections: ({})
  readonly property bool sectionsCollapsible: !filterController.filterText
  // Games in collapsed stores leave keyboard navigation.
  readonly property var navigationRows: filterController.filteredModel.filter(function(row) {
    return row.kind !== "game" || sectionExpanded(row.section)
  })

  function buildRows() {
    if (!service) return []
    var rows = []
    for (var s = 0; s < storeOrder.length; s++) {
      var games = service.games.filter(function(game) { return game.store === storeOrder[s] })
      games.sort(function(a, b) { return String(a.name).localeCompare(String(b.name)) })
      if (games.length > 0) rows.push({ key: "toggle:" + storeOrder[s], kind: "toggle", section: storeOrder[s] })
      for (var i = 0; i < games.length; i++)
        rows.push({
          key: "game:" + games[i].desktopFile,
          kind: "game",
          section: games[i].store,
          primaryText: String(games[i].name || ""),
          secondaryText: storeTitle(games[i].store),
          value: games[i]
        })
    }
    // Last, so the cursor starts on the first game.
    if (service.active)
      rows.push({ key: "action:off", kind: "action", action: "off", primaryText: "Turn off gaming mode", secondaryText: "Restart paused services and turn HDR back off", icon: "󰏤" })
    return rows
  }

  function sectionExpanded(id) {
    return !!filterController.filterText || collapsedSections[id] !== true
  }

  function toggleSection(id) {
    var next = Object.assign({}, collapsedSections)
    next[id] = sectionExpanded(id)
    collapsedSections = next
  }

  // reset() lands on the first heading, so move on to the first game.
  function selectFirstGame() {
    var index = filterController.navigationEntries.findIndex(function(entry) { return entry.kind === "game" })
    if (index >= 0) filterController.selectIndex(index)
  }

  function storeTitle(store) {
    return store === "steam" ? "Steam" : store === "heroic" ? "Heroic" : store === "app" ? "Apps" : "Lutris"
  }

  function storeIcon(store) {
    return store === "steam" ? "󰓓" : store === "heroic" ? "󰊴" : store === "app" ? "󰀻" : "󰮂"
  }

  function iconSource(icon) {
    var name = String(icon || "")
    if (name === "") return ""
    if (name.charAt(0) === "/") return "file://" + name
    return Quickshell.iconPath(name, true)
  }

  function heroMeta() {
    if (!service || !service.loaded) return "Loading games"
    if (service.errorText !== "") return service.errorText
    if (service.active) return "Gaming mode is on"
    return service.games.length + " game" + (service.games.length === 1 ? "" : "s")
  }

  function activateEntry(entry) {
    if (!entry || !service) return
    if (entry.kind === "toggle") { toggleSection(entry.section); return }
    if (entry.kind === "action" && entry.action === "off") service.turnOff()
    else if (entry.kind === "game") service.launch(entry.value.url)
    requestClose()
  }

  function rowItem(key) {
    for (var i = 0; i < storeRepeater.count; i++) {
      var section = storeRepeater.itemAt(i)
      var item = section ? section.itemForKey(key) : null
      if (item) return item
    }
    for (var j = 0; j < actionRepeater.count; j++)
      if (actionRepeater.itemAt(j) && actionRepeater.itemAt(j).rowKey === key) return actionRepeater.itemAt(j)
    return null
  }

  function scrollCursorIntoView() {
    var entry = filterController.selectedEntry()
    var item = entry ? rowItem(entry.key) : null
    if (!item) return
    var point = item.mapToItem(contentColumn, 0, 0)
    if (point.y < scrollArea.contentY) scrollArea.contentY = point.y
    else if (point.y + item.height > scrollArea.contentY + scrollArea.height)
      scrollArea.contentY = point.y + item.height - scrollArea.height
  }

  function open(payloadJson) {
    opened = true
    filterController.reset()
    if (service) service.refresh()
    Qt.callLater(function() {
      selectFirstGame()
      scrollArea.contentY = 0
      filterController.forceActiveFocus()
    })
  }
  function close() {
    opened = false
  }
  function requestClose() {
    if (shell && typeof shell.hide === "function") shell.hide("timmo.games")
    else close()
  }

  PanelWindow {
    visible: root.opened
    anchors { top: true; bottom: true; left: true; right: true }
    color: "transparent"
    exclusionMode: ExclusionMode.Ignore
    WlrLayershell.namespace: "timmo-games"
    WlrLayershell.layer: WlrLayer.Overlay
    WlrLayershell.keyboardFocus: WlrKeyboardFocus.Exclusive

    Rectangle {
      anchors.fill: parent
      color: Commons.Color.menu.scrim
      MouseArea {
        anchors.fill: parent
        onClicked: root.requestClose()
      }
    }

    Rectangle {
      anchors.centerIn: parent
      width: Math.min(Style.space(460), parent.width - Style.space(32))
      height: Math.min(contentColumn.implicitHeight + Style.space(32), Style.space(670), parent.height - Style.space(32))
      color: Commons.Color.background
      radius: Style.space(8)

      MouseArea { anchors.fill: parent; onClicked: {} }

      PanelComponents.FilterablePanel {
        id: filterController
        anchors.fill: parent
        model: root.rows
        navigationModel: root.navigationRows
        onActivateRequested: function(entry) { root.activateEntry(entry) }
        onCloseRequested: root.requestClose()
        onRefreshRequested: if (root.service) root.service.refresh()
        onRevealRequested: Qt.callLater(root.scrollCursorIntoView)

        PanelComponents.PanelFlickable {
          id: scrollArea
          anchors.fill: parent
          anchors.margins: Style.space(16)
          contentWidth: width
          contentHeight: contentColumn.implicitHeight
          clip: true
          boundsBehavior: Flickable.StopAtBounds
          flickableDirection: Flickable.VerticalFlick
          interactive: contentHeight > height
          ScrollBar.vertical: ScrollBar { policy: ScrollBar.AsNeeded }

          Column {
            id: contentColumn
            width: scrollArea.width
            spacing: Style.space(12)

            PanelComponents.PanelHeader {
              title: filterController.filterText || "Games"
              meta: root.heroMeta()
              detail: root.service && root.service.active ? "Gaming mode" : ""
              detailTone: root.status.ok
              detailTinted: true
              foreground: root.foreground
              fontFamily: root.fontFamily
              look: root.look
              iconComponent: Component {
                Text {
                  text: "󰊴"
                  color: root.foreground
                  font.family: root.fontFamily
                  font.pixelSize: Style.font.title
                }
              }
            }

            // Each store on a card of its own, its games under its heading
            Repeater {
              id: storeRepeater
              model: root.stores

              PanelComponents.PanelCard {
                id: storeSection
                required property string modelData
                required property int index
                readonly property var entries: filterController.filteredModel.filter(function(row) {
                  return row.kind === "game" && row.section === storeSection.modelData
                })
                readonly property bool bodyShown: root.sectionExpanded(modelData)
                look: root.look

                function itemForKey(key) {
                  if (key === "toggle:" + modelData) return storeHeading
                  for (var i = 0; i < entries.length; i++)
                    if (entries[i].key === key) return gameRepeater.itemAt(i)
                  return null
                }

                PanelComponents.SectionHeading {
                  id: storeHeading
                  title: root.storeTitle(storeSection.modelData)
                  detail: String(storeSection.entries.length)
                  icon: root.storeIcon(storeSection.modelData)
                  foreground: root.foreground
                  fontFamily: root.fontFamily
                  look: root.look
                  refreshable: storeSection.index === 0
                  refreshing: root.service ? root.service.refreshing : false
                  collapsible: root.sectionsCollapsible
                  expanded: storeSection.bodyShown
                  toggleHasCursor: filterController.cursorIndex === filterController.indexForKey("toggle:" + storeSection.modelData)
                  onToggleHovered: function(globalPoint) { filterController.hoverKey("toggle:" + storeSection.modelData, globalPoint) }
                  onToggleRequested: root.toggleSection(storeSection.modelData)
                  onRefreshRequested: if (root.service) root.service.refresh()
                }

                Repeater {
                  id: gameRepeater
                  model: storeSection.bodyShown ? storeSection.entries : []

                  PanelComponents.PanelRow {
                    required property var modelData
                    required property int index
                    controller: filterController
                    entryKey: modelData.key
                    showDivider: index > 0
                    iconSource: modelData.value ? root.iconSource(modelData.value.icon) : ""
                    icon: root.storeIcon(modelData.section)
                    iconColor: root.mutedColor
                    iconSize: Style.font.icon
                    iconWidth: Style.space(24)
                    primaryText: modelData.primaryText
                    foreground: root.foreground
                    fontFamily: root.fontFamily
                    look: root.look
                    onActivated: root.activateEntry(modelData)
                  }
                }
              }
            }

            PanelComponents.EmptyState {
              visible: root.service !== null && root.service.loaded && root.stores.length === 0
              text: filterController.filterText ? "No games match" : "No game shortcuts found"
              horizontalAlignment: Text.AlignHCenter
              fontFamily: root.fontFamily
              look: root.look
            }

            PanelComponents.PanelCard {
              visible: root.actionRows.length > 0
              look: root.look

              Repeater {
                id: actionRepeater
                model: root.actionRows

                PanelComponents.PanelRow {
                  required property var modelData
                  required property int index
                  readonly property string rowKey: modelData.key
                  controller: filterController
                  entryKey: modelData.key
                  showDivider: index > 0
                  icon: modelData.icon
                  iconColor: root.status.warning
                  primaryText: modelData.primaryText
                  secondaryText: modelData.secondaryText
                  foreground: root.foreground
                  fontFamily: root.fontFamily
                  look: root.look
                  onActivated: root.activateEntry(modelData)
                }
              }
            }
          }
        }
      }
    }
  }
}
