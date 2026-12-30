import QtQuick
import Quickshell
import qs.Ui

// Shows while the media screen, an agent screen or a copy is on. Left click opens
// the Overlays panel, middle click shows or hides the media screen.
BarWidget {
  id: root
  moduleName: "timmo.agent-screen"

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
  readonly property var service: bar?.shell?.serviceFor("timmo.agent-screen")
  property bool openWhenPanelLoads: false
  readonly property bool opened: panelLoader.item ? panelLoader.item.opened === true : false
  readonly property bool popoutSwitchClosing: panelLoader.item
    ? panelLoader.item.popoutSwitchClosing === true : false
  readonly property real openPanelIndicatorWidth: button.labelWidth
  // Material Design's picture in picture
  readonly property string icon: String.fromCodePoint(0xf0e57)
  readonly property bool mediaOn: !!service && service.mediaScreen !== null
  readonly property bool agentsOn: !!service && service.agentScreens.length > 0
  readonly property bool copyOn: !!service && service.copy !== null
  readonly property bool shown: mediaOn || agentsOn || copyOn || opened
  readonly property string tooltipText: {
    if (!service) return "Overlays"
    var lines = []
    if (mediaOn) lines.push("Media screen: " + service.mediaWindows.length + " open")
    if (copyOn) lines.push("Media screen: a copy of " + service.copy.name
      + (service.copy.hidden ? ", hidden" : (service.copy.shown ? "" : ", waiting until you leave it")))
    if (agentsOn) lines.push("Agent screens: " + service.busyScreens.length + " in use")
    if (service.anyFlagged) lines.push("Needs you: " + service.flagged.join(", "))
    return lines.length > 0 ? lines.join("\n") : "Overlays"
  }

  function activeWidget() {
    if (root.activeInstance) return root
    var items = root.bar && typeof root.bar.moduleWidgets === "function"
      ? root.bar.moduleWidgets(root.moduleName) : []
    for (var i = 0; i < items.length; i++)
      if (items[i] && items[i].activeInstance === true) return items[i]
    return null
  }

  function open() {
    var widget = activeWidget()
    if (widget && widget !== root) { widget.open(); return }
    if (panelLoader.item) {
      openWhenPanelLoads = false
      panelLoader.item.open()
      return
    }
    openWhenPanelLoads = true
    panelLoader.active = true
  }
  function close() {
    var widget = activeWidget()
    if (widget && widget !== root) { widget.close(); return }
    openWhenPanelLoads = false
    if (panelLoader.item) panelLoader.item.close()
  }
  function togglePanel() {
    var widget = activeWidget()
    if (widget && widget !== root) { widget.togglePanel(); return }
    if (panelLoader.item && panelLoader.item.opened) panelLoader.item.close()
    else open()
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
    panel.service = root.service
  }
  // The service owns the IPC target, so it reaches the panel through here. As
  // a screen goes, its bar's widget can look active just before it's
  // destroyed, so it never takes over from one that is. Once that one lets go,
  // every other widget tries again.
  property bool leaving: false

  function register() {
    if (root.leaving || !root.service || !root.activeInstance) return
    if (root.service.panelHost && root.service.panelHost.activeInstance) return
    root.service.panelHost = root
  }

  Connections {
    target: root.service ?? null
    function onPanelHostChanged() { if (!root.service.panelHost) root.register() }
  }

  visible: activeInstance && shown
  implicitWidth: activeInstance && shown ? button.implicitWidth : 0
  implicitHeight: button.implicitHeight

  onBarChanged: injectPanel()
  onSettingsChanged: injectPanel()
  onServiceChanged: { injectPanel(); register() }
  onActiveInstanceChanged: register()
  Component.onCompleted: register()
  Component.onDestruction: {
    root.leaving = true
    if (root.service && root.service.panelHost === root) root.service.panelHost = null
  }

  Loader {
    id: panelLoader
    active: false
    source: Qt.resolvedUrl("Panel.qml")
    visible: false
    onLoaded: {
      root.injectPanel()
      Qt.callLater(root.injectPanel)
      if (root.openWhenPanelLoads) {
        root.openWhenPanelLoads = false
        item.open()
      }
    }
  }

  WidgetButton {
    id: button
    anchors.fill: parent
    bar: root.bar
    text: root.icon
    tooltipText: root.tooltipText
    // An agent waiting on you tints the icon, as the bar marks anything urgent
    active: !!root.service && root.service.anyFlagged
    onPressed: function(buttonCode) {
      if (buttonCode === Qt.MiddleButton) Quickshell.execDetached(["dot", "overlay", "toggle"])
      else root.togglePanel()
    }
  }
}
