import QtQuick
import Quickshell
import Quickshell.Io
import qs.Commons
import qs.Ui
import "../../components"

BarWidget {
  id: root
  moduleName: "timmo.git"

  readonly property bool primaryOnly: setting("primaryOnly", false)
  readonly property string preferredOutput: setting("primaryOutput", "")
  readonly property string currentOutput: {
    var window = root.QsWindow ? root.QsWindow.window : null
    return window && window.screen ? String(window.screen.name || "") : ""
  }
  readonly property string activeOutput: {
    var screens = Quickshell.screens
    for (var i = 0; i < screens.length; i++)
      if (root.preferredOutput !== "" && screens[i].name === root.preferredOutput)
        return root.preferredOutput
    return screens.length > 0 ? String(screens[0].name || "") : ""
  }
  readonly property bool activeInstance: !primaryOnly
    || (currentOutput !== "" && currentOutput === activeOutput)
  readonly property var git: bar?.shell?.serviceFor("timmo.git")
  readonly property bool opened: panelLoader.item ? panelLoader.item.opened === true : false
  readonly property bool popoutSwitchClosing: panelLoader.item ? panelLoader.item.popoutSwitchClosing === true : false
  readonly property real openPanelIndicatorWidth: content.implicitWidth
  // Counts cover only the attached Herdr workspace's repository; other repositories
  // surface when they have local changes or need a pull.
  readonly property string activePath: git && git.herdrContext && git.herdrContext.repository
    ? git.herdrContext.repository.path : ""
  // The theme's colors for each count: changes and branch movement as running,
  // the idle icon as muted
  readonly property StatusColors status: StatusColors {}
  readonly property var displaySegments: {
    var idle = [{ text: "\uF418", color: status.muted }]
    if (!git) return idle
    var segments = []
    function add(text, count, color) { if (count > 0) segments.push({ text: text + count, color: color }) }
    var changedElsewhere = git.repos.filter(function(repo) { return repo.path !== root.activePath && repo.modified > 0 }).length
    var elsewhereText = changedElsewhere > 0 ? " +" + changedElsewhere : ""
    // Changes use the panel's modified count icon in place of the branch icon.
    var changedIcon = "\uF440"

    if (activePath === "")
      return changedElsewhere > 0 ? [{ text: changedIcon + elsewhereText, color: status.running }] : idle

    var active = git.activeStatus && git.activeStatus.path === root.activePath ? git.activeStatus
      : git.repos.find(function(repo) { return repo.path === root.activePath })
    var modified = active ? active.modified : 0
    var changed = modified > 0 || changedElsewhere > 0
    segments.push({ text: (changed ? changedIcon : "\uF418") + " " + modified + elsewhereText, color: changed ? status.running : idle[0].color })
    if (active) {
      add("\u2191", active.ahead, status.running)
      add("\u2193", active.behind, status.running)
    }
    add("\u2193 ", git.repos.filter(function(repo) { return repo.path !== root.activePath && repo.behind > 0 }).length, status.running)
    return segments
  }
  readonly property string tooltipText: git ? (git.diffTooltip || git.diffError) : "Git status unavailable"

  function activeWidget() {
    if (root.activeInstance) return root
    var items = root.bar && typeof root.bar.moduleWidgets === "function"
      ? root.bar.moduleWidgets(root.moduleName) : []
    for (var i = 0; i < items.length; i++)
      if (items[i] && items[i].activeInstance === true) return items[i]
    return null
  }

  function open(payloadJson) {
    var widget = activeWidget()
    if (widget && widget !== root) { widget.open(payloadJson); return }
    if (panelLoader.item) panelLoader.item.open(payloadJson)
  }

  function openOther() {
    var widget = activeWidget()
    if (widget && widget !== root) { widget.openOther(); return }
    if (panelLoader.item) panelLoader.item.open("other")
  }

  function close() {
    var widget = activeWidget()
    if (widget && widget !== root) { widget.close(); return }
    if (panelLoader.item) panelLoader.item.close()
  }

  function togglePanel() {
    var widget = activeWidget()
    if (widget && widget !== root) { widget.togglePanel(); return }
    if (panelLoader.item) panelLoader.item.toggle()
  }

  function closeForPopoutSwitch() {
    var widget = activeWidget()
    if (widget && widget !== root) { widget.closeForPopoutSwitch(); return }
    if (panelLoader.item) panelLoader.item.closeForPopoutSwitch()
  }

  function injectPanel() {
    var panel = panelLoader.item
    if (!panel) return
    panel.bar = root.bar
    panel.settings = root.settings
    panel.anchorItem = button
    panel.hostWidget = root
    panel.service = root.git
  }

  // Reopens the panel on a pull it was showing when a shell reload closed it, once the panel has its service.
  readonly property bool pullReopenReady: activeInstance && !!git && git.pullReopenPending === true
    && !!panelLoader.item && !!panelLoader.item.service

  // The bar rebuilds its widgets while the shell starts, so this waits for the instance to settle;
  // a replaced instance takes its timer with it and the surviving one reopens the panel.
  Timer {
    interval: 1500
    running: root.pullReopenReady
    onTriggered: {
      if (!root.pullReopenReady) return
      root.git.pullReopenPending = false
      var repos = root.git.pullRun ? root.git.pullRun.repos : []
      root.open(JSON.stringify(repos.length === 1 ? { view: "repo", path: repos[0].path, resume: true } : {}))
    }
  }

  readonly property bool hideWhenQuiet: setting("hideWhenQuiet", false)
  readonly property bool shown: !(hideWhenQuiet && git && git.quiet && !opened)

  visible: activeInstance && shown
  implicitWidth: activeInstance && shown ? button.implicitWidth : 0
  implicitHeight: button.implicitHeight

  onBarChanged: injectPanel()
  onSettingsChanged: injectPanel()
  onGitChanged: injectPanel()

  Loader {
    id: panelLoader
    active: root.activeInstance
    source: Qt.resolvedUrl("Panel.qml")
    visible: false
    onLoaded: { root.injectPanel(); Qt.callLater(root.injectPanel) }
  }

  Loader {
    active: root.activeInstance && root.currentOutput !== "" && root.currentOutput === root.activeOutput
    sourceComponent: Component {
      IpcHandler {
        target: "timmo.git"
        function refresh(): void { if (root.git) root.git.refresh() }
        function open(): void { root.open() }
        function repo(path: string): void { root.open(JSON.stringify({ view: "repo", path: path })) }
        // Opens the repository and pulls it, showing dot update's progress and result in the panel.
        function pull(path: string): void { root.open(JSON.stringify({ view: "repo", path: path, pull: true })) }
        function commit(path: string, sha: string, subject: string, author: string, date: string): void {
          root.open(JSON.stringify({ view: "commit", path: path, sha: sha, subject: subject, author: author, date: date }))
        }
        function other(): void { root.openOther() }
        function close(): void { root.close() }
        function show(): void { root.open() }
        function hide(): void { root.close() }
        function toggle(): void { root.togglePanel() }
      }
    }
  }

  WidgetButton {
    id: button
    anchors.fill: parent
    bar: root.bar
    fontSize: 10
    labelVisible: false
    hasVisualContent: true
    fixedWidth: vertical ? -1 : Math.max(12, content.implicitWidth + scaledHorizontalMargin * 2)
    tooltipText: root.tooltipText
    horizontalMargin: 6
    onPressed: function(buttonCode) {
      if (buttonCode === Qt.RightButton) { if (root.git) root.git.refresh() }
      else root.togglePanel()
    }

    Row {
      id: content
      anchors.centerIn: parent
      Repeater {
        model: root.displaySegments
        Text {
          required property var modelData
          required property int index
          text: (index > 0 ? " " : "") + modelData.text
          color: modelData.color
          font.family: button.fontFamily
          font.pixelSize: button.fontSize
          renderType: Text.NativeRendering
        }
      }
    }
  }
}
