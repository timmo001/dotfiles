// timmo.agent-screen service: what the agent screens (dot agent screen) and
// the media screen (dot overlay) show, and where. Overlay.qml draws it.
//
// Agent views, set through `show` (dot agent screen view, Super + Shift + S):
//   overlay     translucent views stacked at the agent place on the focused
//               monitor. When the pointer reaches them they jump to the
//               opposite place, out of its way.
//   fullscreen  the same views side by side, filling the focused monitor.
//               Escape or a click goes back to the overlay.
//   tile        nothing here: dot runs a tiled wl-mirror window per screen.
//   takeover    one screen full screen, pointer included, on the monitor
//               the user was on, while dot agent screen take has their
//               pointer and keyboard on it (Super + Ctrl + S). The media
//               screen can be taken over the same way.
//   hidden      nothing.
// A screen's mirror window closes once the screen empties, and tile and
// fullscreen go back to overlay once every screen has, so neither outlives
// the browser windows. A taken over screen that empties is given back. The
// mode also goes back to overlay whenever the agent screens all go away, so
// the next session shows again.
//
// Media views, set through `media` (dot overlay view, Super + Alt + V):
//   corner      a translucent view at the media place, which stays put and
//               shows its controls when the pointer reaches it. Its step
//               aside button sends it to the opposite place until the
//               pointer leaves the area it covered.
//   tile        a window of this plugin's, which Hyprland tiles and which
//               stays where you put it, with the corner's controls but those
//               that only place the corner view.
//   fullscreen  it fills the focused monitor, with its controls, until
//               Escape.
//   hidden      nothing, until Super + Alt + O.
// The media screen turns off (dot overlay close) once its last window goes.
//
// Both kinds sit at one of eight places (`place`, dot overlay place and dot
// agent screen place), at a size of their own (`size`, dot overlay size and
// dot agent screen size) and, in their corner views, at an opacity of their
// own (`opacity`, dot overlay opacity and dot agent screen opacity), and a
// padding from the monitor's edges of their own (`padding`, dot overlay
// padding and dot agent screen padding), kept across restarts, as is each
// kind's border width, none included (`border`, dot overlay border and dot
// agent screen border), and whether its views show their label (`label`,
// dot overlay label and dot agent screen label; the media screen's is off
// at first). Tile and full screen are always solid. When they
// share a place, they stack, at the larger of their paddings.
//
// A workspace copied to the media screen (dot overlay copy workspace, or a
// copied window that can't be opened again) sits on the hidden output named
// copyName while you're elsewhere, and the media screen shows that.
//
// BarWidget.qml shows an icon while any of them is on, and its Panel.qml
// does what the keys do. The panel goes through `toggle` here, since this
// service owns the IPC target (Ctrl + Alt + O).
import QtQuick
import Quickshell
import Quickshell.Hyprland
import Quickshell.Io
import Quickshell.Services.Mpris
import Quickshell.Wayland
import qs.Commons

Item {
  id: root

  property var shell: null
  property var manifest: null

  // The media screen's output, and the one a copied workspace sits on while
  // it's off your monitors (dot overlay copy workspace). mediaName is whichever
  // the media screen's view shows.
  readonly property string overlayName: "OVERLAY"
  readonly property string copyName: "OVERLAY-WS"
  readonly property string mediaName: root.copyFront ? root.copyName : root.overlayName

  // The four corners and the middle of each edge, on a 3x3 grid
  readonly property var placeCells: ({
    "top-left": [0, 0], "top": [1, 0], "top-right": [2, 0],
    "left": [0, 1], "right": [2, 1],
    "bottom-left": [0, 2], "bottom": [1, 2], "bottom-right": [2, 2]
  })
  readonly property var defaultPlaces: ({ agent: "bottom-right", media: "bottom-left" })

  property string mode: "overlay"
  property string mediaView: "corner"
  // Whether the agent views have moved to the opposite place, out of the
  // pointer's way
  property bool agentDodged: false
  property var places: root.defaultPlaces

  function isAgentName(name) {
    return name === "AGENT" || /^AGENT-\d+$/.test(name)
  }

  function isHiddenName(name) {
    return root.isAgentName(name) || name === root.overlayName || name === root.copyName
  }

  function screenNamed(name) {
    var screens = Quickshell.screens
    for (var i = 0; i < screens.length; i++) {
      if (String(screens[i].name || "") === name) return screens[i]
    }
    return null
  }

  readonly property var agentScreens: {
    var screens = Quickshell.screens
    var found = []
    for (var i = 0; i < screens.length; i++) {
      if (root.isAgentName(String(screens[i].name || ""))) found.push(screens[i])
    }
    return found
  }

  // Nothing to show while you're on a copied workspace with the screen empty
  readonly property var mediaScreen: root.copied && !root.copyFront && !root.windowCounts[root.overlayName]
    ? null : root.screenNamed(root.mediaName)

  function countWindows(counted) {
    var counts = {}
    var toplevels = Hyprland.toplevels ? Hyprland.toplevels.values : []
    for (var i = 0; i < toplevels.length; i++) {
      var workspace = toplevels[i].workspace
      var monitor = workspace ? workspace.monitor : null
      if (!monitor || !counted(toplevels[i])) continue
      var name = String(monitor.name || "")
      counts[name] = (counts[name] || 0) + 1
    }
    return counts
  }

  // browse leaves Chromium's New Tab page behind so Chromium doesn't quit
  function isNewTab(toplevel) {
    return !!toplevel.wayland && String(toplevel.wayland.appId) === "chromium"
      && String(toplevel.title).toLowerCase() === "new tab - chromium"
  }

  // How many windows each output has, by name
  readonly property var windowCounts: root.countWindows(function() { return true })
  readonly property var newTabCounts: root.countWindows(root.isNewTab)

  // The agent screens with something to show, the holding screen first
  readonly property var busyScreens: root.agentScreens
    .filter(function(screen) {
      var name = String(screen.name || "")
      return (root.windowCounts[name] || 0) > (root.newTabCounts[name] || 0)
    })
    .sort(function(a, b) {
      return String(a.name).localeCompare(String(b.name), "en", { numeric: true })
    })

  readonly property bool mediaBusy: root.mediaScreen !== null && (root.windowCounts[root.mediaName] || 0) > 0

  // Who opened each window on the media screen, as dot overlay records it
  FileView {
    id: openedFile
    path: Quickshell.env("XDG_RUNTIME_DIR") + "/dot-overlay.json"
    watchChanges: true
    printErrors: false
    onFileChanged: reload()
  }

  readonly property var opened: {
    try { return JSON.parse(openedFile.text() || "{}") } catch (e) { return {} }
  }

  // The windows on the media screen, with who opened each
  readonly property var mediaWindows: {
    var found = []
    var toplevels = Hyprland.toplevels ? Hyprland.toplevels.values : []
    for (var i = 0; i < toplevels.length; i++) {
      var workspace = toplevels[i].workspace
      var monitor = workspace ? workspace.monitor : null
      if (!monitor || String(monitor.name || "") !== root.overlayName) continue
      var address = "0x" + String(toplevels[i].address || "")
      var record = root.opened[address]
      found.push({
        address: address,
        // Twitch's player calls every channel "Twitch", so dot records its name
        title: (record && record.name) || String(toplevels[i].title || "") || (record ? record.title : address),
        by: record ? record.by : "you",
        player: record ? record.player === true : false,
        kestrel: record ? record.kestrel === true : false,
        // Set by dot overlay copy: its own player, or "" for a copied page,
        // and whether that page's tab is muted
        mpris: record ? record.mpris : undefined,
        muted: record ? record.muted : undefined,
        // Twitch's player, by its window class
        twitch: !!toplevels[i].wayland && String(toplevels[i].wayland.appId).indexOf("chrome-player.twitch.tv__") === 0
      })
    }
    return found
  }

  // Whether the volume buttons have something to control: the window in front
  // is a player, or a Kestrel page, which has volume keys
  readonly property bool mediaPlayer: root.frontWindow !== null && (root.frontWindow.player || root.frontWindow.kestrel)

  // The window filling the media screen, as dot overlay records it, else
  // the newest
  FileView {
    id: frontFile
    path: Quickshell.env("XDG_RUNTIME_DIR") + "/dot-overlay-front"
    watchChanges: true
    printErrors: false
    onFileChanged: reload()
  }

  readonly property var frontWindow: {
    if (root.copyFront) return null
    var address = String(frontFile.text() || "").trim()
    var windows = root.mediaWindows
    for (var i = 0; i < windows.length; i++) if (windows[i].address === address) return windows[i]
    return windows.length > 0 ? windows[windows.length - 1] : null
  }

  // The MPRIS player playing the window in front: one whose track title or
  // artist is in the window's title, as mpv's and a Twitch or YouTube page's
  // are. A browser has one player for all its tabs, following whichever
  // played last, so this is null while it's playing another tab. It's always
  // null for a Kestrel page or Twitch's player, so their buttons go to the
  // window through dot.
  readonly property var frontPlayer: {
    var window = root.frontWindow
    if (!window || window.kestrel || window.twitch) return null
    var title = String(window.title || "").toLowerCase()
    var players = Mpris.players ? Mpris.players.values : []
    // A copy has the original's title, so it names its own player
    if (window.mpris !== undefined) {
      for (var j = 0; j < players.length; j++) if (window.mpris !== "" && players[j].dbusName === "org.mpris.MediaPlayer2." + window.mpris) return players[j]
      return null
    }
    for (var i = 0; i < players.length; i++) {
      var track = String(players[i].trackTitle || "").toLowerCase()
      var artist = String(players[i].trackArtist || "").toLowerCase()
      if ((track.length > 1 && title.indexOf(track) !== -1) || (artist.length > 1 && title.indexOf(artist) !== -1)) return players[i]
    }
    return null
  }

  // The copied workspace, from the file Hyprland keeps while there is one
  FileView {
    id: copiedFile
    path: Quickshell.env("XDG_RUNTIME_DIR") + "/dot-overlay-workspace.json"
    watchChanges: true
    printErrors: false
    onFileChanged: reload()
  }

  readonly property var copied: {
    try {
      var state = JSON.parse(copiedFile.text() || "null")
      return state && state.session === Quickshell.env("HYPRLAND_INSTANCE_SIGNATURE") ? state : null
    } catch (e) { return null }
  }

  // Off your monitors, on the hidden screen
  readonly property bool copyAway: {
    if (!root.copied || !root.screenNamed(root.copyName)) return false
    var workspaces = Hyprland.workspaces ? Hyprland.workspaces.values : []
    return workspaces.some(function(workspace) {
      return workspace.id === root.copied.id && workspace.monitor !== null && workspace.monitor.name === root.copyName
    })
  }

  readonly property bool copyFront: root.copyAway
    && (String(frontFile.text() || "").trim() === "workspace" || !root.windowCounts[root.overlayName])

  // Where the copied window sits on the hidden screen, or null for all of it
  readonly property var copyRect: root.copyFront && root.copied.rect ? root.copied.rect : null

  // What the panel and bar say about the copy, or null with none
  readonly property var copy: !root.copied ? null : {
    workspace: !root.copied.window,
    name: (root.copied.window ? "A window on workspace " : "Workspace ") + root.copied.name,
    shown: root.copyAway && root.mediaView !== "hidden",
    hidden: root.mediaView === "hidden"
  }

  // While this is up Hyprland may move the workspace off your monitors, and it
  // brings it back if this goes
  LazyLoader {
    active: root.copied !== null

    PanelWindow {
      anchors { top: true; left: true }
      implicitWidth: 1
      implicitHeight: 1
      color: "transparent"
      mask: Region {}
      exclusionMode: ExclusionMode.Ignore
      WlrLayershell.layer: WlrLayer.Background
      WlrLayershell.namespace: "timmo-media-workspace"
    }
  }

  property var panelHost: null

  // Optional output name from the bar entry's overlayOutput setting, pinning
  // the agent and media views to one monitor instead of following focus
  readonly property string pinnedOutput: {
    const layout = root.shell && root.shell.barConfig ? root.shell.barConfig.layout : null
    if (!layout) return ""
    for (const section in layout) {
      const entries = layout[section]
      if (!Array.isArray(entries)) continue
      for (let i = 0; i < entries.length; i++) {
        const entry = entries[i]
        if (entry && String(entry.id || "") === "timmo.agent-screen") {
          return String(entry.overlayOutput || "").trim()
        }
      }
    }
    return ""
  }

  readonly property var pinnedScreen: root.pinnedOutput && !root.isHiddenName(root.pinnedOutput)
    ? root.screenNamed(root.pinnedOutput)
    : null

  // The monitor the views show on: the pinned output when it's connected,
  // else the monitor the user is on, never a hidden screen
  readonly property var targetScreen: {
    if (root.pinnedScreen) return root.pinnedScreen
    var screens = Quickshell.screens
    var monitor = Hyprland.focusedMonitor
    var name = monitor ? String(monitor.name || "") : ""
    var fallback = null
    for (var i = 0; i < screens.length; i++) {
      var screenName = String(screens[i].name || "")
      if (root.isHiddenName(screenName)) continue
      if (screenName === name) return screens[i]
      if (!fallback) fallback = screens[i]
    }
    return fallback
  }

  // The screen taken over, and the monitor it shows on, from dot agent
  // screen take
  property string takenName: ""
  property string takenHost: ""

  readonly property var takenScreen: root.takenName ? root.screenNamed(root.takenName) : null
  // The pointer is on the hidden screen now, so the focused monitor can't
  // say where to show it; a pinned output still wins when connected
  readonly property var hostScreen: root.pinnedScreen || root.screenNamed(root.takenHost) || root.targetScreen
  // Height over width of each kind's screens. The agent screens share one
  // mode in hypr/monitors.lua; dot overlay aspect reshapes the media screen.
  readonly property real defaultAspect: 9 / 16
  readonly property real mediaAspect: root.copyRect && root.mediaScreen
    ? root.mediaScreen.height * root.copyRect[3] / (root.mediaScreen.width * root.copyRect[2])
    : root.mediaScreen && root.mediaScreen.width > 0
    ? root.mediaScreen.height / root.mediaScreen.width
    : root.defaultAspect
  readonly property real agentAspect: root.agentScreens.length > 0 && root.agentScreens[0].width > 0
    ? root.agentScreens[0].height / root.agentScreens[0].width
    : root.defaultAspect

  function aspectOf(kind) {
    return kind === "media" ? root.mediaAspect : root.agentAspect
  }

  // A view's width, as a share of what a 16:9 one at the same size has, so
  // a reshaped screen keeps about the same area rather than the same width
  function widthFactor(kind) {
    return Math.sqrt(root.defaultAspect / root.aspectOf(kind))
  }

  // What shows where: the media view in its corner view, and the agent
  // views in theirs
  readonly property bool mediaInCorner: root.mediaScreen !== null
    && root.mediaView === "corner"
    && root.mode !== "takeover" && root.mode !== "fullscreen"
  readonly property bool mediaFull: root.mediaScreen !== null
    && root.mediaView === "fullscreen"
    && root.mode !== "takeover" && root.mode !== "fullscreen"
  readonly property bool agentsInCorner: root.mode === "overlay"
    && root.busyScreens.length > 0
    && root.mediaView !== "fullscreen"

  // The place across the screen: left and right swap, or else top and bottom
  function opposite(place) {
    if (place.indexOf("left") !== -1) return place.replace("left", "right")
    if (place.indexOf("right") !== -1) return place.replace("right", "left")
    return place === "top" ? "bottom" : "top"
  }

  function placeOf(kind) {
    var place = root.places[kind] || root.defaultPlaces[kind]
    if (kind === "media") return root.mediaAside ? root.opposite(place) : place
    return root.agentDodged && !root.anyFlagged ? root.opposite(place) : place
  }

  // Agent screens whose agent needs you: their view grows, takes an accent
  // border and stops dodging the pointer until it's taken over or unflagged
  property var flagged: []
  readonly property bool anyFlagged: root.flagged.length > 0

  function isFlagged(name) {
    return root.flagged.indexOf(String(name || "")) !== -1
  }

  function setFlag(screen, on) {
    var name = String(screen || "")
    if (on && (!root.isAgentName(name) || !root.screenNamed(name))) return "unknown agent screen: " + name
    var next = root.flagged.filter(function(other) { return other !== name })
    if (on) {
      next.push(name)
      root.agentDodged = false
      // A flag has to be seen, so a hidden view comes back to the corner
      if (root.mode === "hidden") root.mode = "overlay"
    }
    root.flagged = next
    return "ok"
  }

  // Step aside: the media view goes to the opposite place, so whatever it
  // covered can be reached, and comes back once the pointer leaves the area
  // it covered. That area has no surface left to report the pointer, so
  // Hyprland's cursor position is polled until then.
  property bool mediaAside: false
  // The area the media view covered, in Hyprland's global coordinates
  property var asideArea: null
  property var pendingAside: null

  // The pointer is on the view as its step aside button is clicked, so
  // where Hyprland has it, less where the view has it, is the view's corner
  function stepAside(localX, localY, width, height) {
    root.pendingAside = { x: localX, y: localY, width: width, height: height }
    root.asideArea = null
    root.mediaAside = true
    asideStart.running = true
  }

  function endAside() {
    root.mediaAside = false
    root.asideArea = null
    root.pendingAside = null
  }

  function cursorAt(text) {
    try {
      var position = JSON.parse(text)
      return typeof position.x === "number" && typeof position.y === "number" ? position : null
    } catch (e) {
      return null
    }
  }

  Process {
    id: asideStart
    command: ["hyprctl", "cursorpos", "-j"]
    stdout: StdioCollector { id: asideStartOutput; waitForEnd: true }
    onExited: function(exitCode) {
      var cursor = exitCode === 0 ? root.cursorAt(asideStartOutput.text) : null
      var clicked = root.pendingAside
      // Without the area there's no telling when to come back, so don't go
      if (!cursor || !clicked) {
        root.endAside()
        return
      }
      root.asideArea = {
        x: cursor.x - clicked.x,
        y: cursor.y - clicked.y,
        width: clicked.width,
        height: clicked.height
      }
    }
  }

  Process {
    id: asideCheck
    command: ["hyprctl", "cursorpos", "-j"]
    stdout: StdioCollector { id: asideCheckOutput; waitForEnd: true }
    onExited: function(exitCode) {
      var cursor = exitCode === 0 ? root.cursorAt(asideCheckOutput.text) : null
      var area = root.asideArea
      if (!cursor || !area || !root.mediaAside) return
      var inside = cursor.x >= area.x && cursor.x < area.x + area.width
        && cursor.y >= area.y && cursor.y < area.y + area.height
      if (!inside) root.endAside()
    }
  }

  Timer {
    interval: 250
    repeat: true
    running: root.mediaAside && root.asideArea !== null
    onTriggered: if (!asideCheck.running) asideCheck.running = true
  }

  onMediaViewChanged: root.endAside()


  // The views at one place, the media view nearest the edge
  function itemsAt(place) {
    var items = []
    if (root.mediaInCorner && root.placeOf("media") === place) items.push({ kind: "media", screen: root.mediaScreen })
    if (root.agentsInCorner && root.placeOf("agent") === place) {
      for (var i = 0; i < root.busyScreens.length; i++) items.push({ kind: "agent", screen: root.busyScreens[i] })
    }
    return place.indexOf("bottom-") === 0 ? items.reverse() : items
  }

  // Who holds each desk, as dot agent screen claim records it
  FileView {
    id: desksFile
    path: Quickshell.env("XDG_RUNTIME_DIR") + "/dot-agent-desks.json"
    watchChanges: true
    printErrors: false
    onFileChanged: reload()
  }

  readonly property var desks: {
    try { return JSON.parse(desksFile.text() || "{}") } catch (e) { return {} }
  }

  function label(name) {
    if (name === root.overlayName || name === root.copyName) return "Media screen"
    if (name === "AGENT") return "New windows"
    var desk = root.desks[name]
    return desk && desk.session ? name + " · " + desk.session : name
  }

  // The stop after a value, up or down, in a list sorted low to high. A
  // value between stops goes to the nearest one that way, so an old value
  // lands back on the list.
  function nextStop(stops, current, up) {
    if (up) {
      for (var i = 0; i < stops.length; i++) if (stops[i] > current) return stops[i]
      return stops[stops.length - 1]
    }
    for (var j = stops.length - 1; j >= 0; j--) if (stops[j] < current) return stops[j]
    return stops[0]
  }

  // How wide each kind's corner view is, in percent of the monitor's width,
  // stepping through round sizes: finest where corner views usually sit,
  // every 2 from 10 to 30, then every 5 to 60 and every 10 to 100
  readonly property var defaultSizes: ({ agent: 30, media: 24 })
  readonly property var sizeStops: {
    var stops = []
    for (var small = 10; small <= 30; small += 2) stops.push(small)
    for (var middle = 35; middle <= 60; middle += 5) stops.push(middle)
    for (var large = 70; large <= 100; large += 10) stops.push(large)
    return stops
  }
  readonly property int minSize: root.sizeStops[0]
  readonly property int maxSize: root.sizeStops[root.sizeStops.length - 1]
  property var sizes: root.defaultSizes

  function sizeOf(kind) {
    return (root.sizes[kind] || root.defaultSizes[kind]) / 100
  }

  function storedSize(value, kind) {
    return typeof value === "number" && value >= root.minSize && value <= root.maxSize
      ? Math.round(value)
      : root.defaultSizes[kind]
  }

  // How solid each kind's corner view is, in percent: tile and full screen
  // are always solid, and so is a flagged agent view
  readonly property var defaultOpacities: ({ agent: 70, media: 80 })
  readonly property int minOpacity: 20
  readonly property int maxOpacity: 100
  readonly property int opacityStep: 10
  property var opacities: root.defaultOpacities

  function opacityOf(kind) {
    return (root.opacities[kind] || root.defaultOpacities[kind]) / 100
  }

  function storedOpacity(value, kind) {
    return typeof value === "number" && value >= root.minOpacity && value <= root.maxOpacity
      ? Math.round(value)
      : root.defaultOpacities[kind]
  }

  // How far each kind's corner view sits from the monitor's edges, in
  // pixels before the shell's spacing scale. Views sharing a place take
  // the larger of their kinds' padding.
  readonly property var defaultPaddings: ({ agent: 24, media: 24 })
  readonly property int minPadding: 0
  readonly property int maxPadding: 200
  // Less and more step through 0, 4 and 6 for a view that sits nearly
  // flush, then every 8 up to the most
  readonly property var paddingStops: {
    var stops = [0, 4, 6]
    for (var value = 8; value <= root.maxPadding; value += 8) stops.push(value)
    return stops
  }
  property var paddings: root.defaultPaddings

  function paddingOf(kind) {
    var value = root.paddings[kind]
    return typeof value === "number" ? value : root.defaultPaddings[kind]
  }

  function storedPadding(value, kind) {
    return typeof value === "number" && value >= root.minPadding && value <= root.maxPadding
      ? Math.round(value)
      : root.defaultPaddings[kind]
  }

  // How thick each kind's border is, in pixels, 0 for none. Unset follows
  // the theme's border width. A flagged agent view always shows its accent
  // border, so it can be seen.
  readonly property int minBorder: 0
  readonly property int maxBorder: 12
  property var borders: ({ agent: null, media: null })

  function borderOf(kind) {
    var value = root.borders[kind]
    return typeof value === "number" ? value : Style.normalBorderWidth
  }

  // Whether each kind's views show their label along the bottom: the media
  // screen's only says what it is, so it's off at first
  readonly property var defaultLabels: ({ agent: true, media: false })
  property var labels: root.defaultLabels

  function labelShown(kind) {
    var value = root.labels[kind]
    return typeof value === "boolean" ? value : root.defaultLabels[kind]
  }

  function storedLabel(value, kind) {
    return typeof value === "boolean" ? value : root.defaultLabels[kind]
  }

  // on, off or toggle; returns on or off
  function setLabel(kind, value) {
    if (kind !== "agent" && kind !== "media") return "unknown kind: " + kind
    var text = String(value || "")
    var next
    if (text === "on") next = true
    else if (text === "off") next = false
    else if (text === "toggle") next = !root.labelShown(kind)
    else return "unknown label: " + value
    var labels = { agent: root.labelShown("agent"), media: root.labelShown("media") }
    labels[kind] = next
    root.labels = labels
    root.saveLayout()
    return next ? "on" : "off"
  }

  function storedBorder(value) {
    return typeof value === "number" && value >= root.minBorder && value <= root.maxBorder
      ? Math.round(value)
      : null
  }

  // Where each kind sits and how big, kept across restarts
  FileView {
    id: placesFile
    path: (Quickshell.env("XDG_STATE_HOME") || (Quickshell.env("HOME") + "/.local/state")) + "/dot/overlays.json"
    printErrors: false
    onLoaded: {
      try {
        var stored = JSON.parse(placesFile.text() || "{}")
        var sizes = stored.sizes || {}
        root.places = {
          agent: root.placeCells[stored.agent] ? stored.agent : root.defaultPlaces.agent,
          media: root.placeCells[stored.media] ? stored.media : root.defaultPlaces.media
        }
        root.sizes = {
          agent: root.storedSize(sizes.agent, "agent"),
          media: root.storedSize(sizes.media, "media")
        }
        var opacities = stored.opacities || {}
        root.opacities = {
          agent: root.storedOpacity(opacities.agent, "agent"),
          media: root.storedOpacity(opacities.media, "media")
        }
        var paddings = stored.paddings || {}
        root.paddings = {
          agent: root.storedPadding(paddings.agent, "agent"),
          media: root.storedPadding(paddings.media, "media")
        }
        var borders = stored.borders || {}
        root.borders = {
          agent: root.storedBorder(borders.agent),
          media: root.storedBorder(borders.media)
        }
        var labels = stored.labels || {}
        root.labels = {
          agent: root.storedLabel(labels.agent, "agent"),
          media: root.storedLabel(labels.media, "media")
        }
      } catch (e) {}
    }
  }

  function saveLayout() {
    placesFile.setText(JSON.stringify({
      agent: root.places.agent,
      media: root.places.media,
      sizes: root.sizes,
      opacities: root.opacities,
      paddings: root.paddings,
      // The theme's width stays unset, so it follows a theme change
      borders: root.borders,
      labels: root.labels
    }, null, 2) + "\n")
  }

  function setPlace(kind, place) {
    if (kind !== "agent" && kind !== "media") return "unknown kind: " + kind
    if (!root.placeCells[place]) return "unknown place: " + place
    var next = { agent: root.places.agent, media: root.places.media }
    next[kind] = place
    root.places = next
    if (kind === "agent") root.agentDodged = false
    else root.endAside()
    root.saveLayout()
    return "ok"
  }

  // smaller, larger or a percentage; returns the size it settled on
  function setSize(kind, value) {
    if (kind !== "agent" && kind !== "media") return "unknown kind: " + kind
    var text = String(value || "").replace(/%$/, "")
    var current = root.sizes[kind] || root.defaultSizes[kind]
    var next
    if (text === "smaller") next = root.nextStop(root.sizeStops, current, false)
    else if (text === "larger") next = root.nextStop(root.sizeStops, current, true)
    else if (/^\d+$/.test(text)) next = parseInt(text, 10)
    else return "unknown size: " + value
    next = Math.max(root.minSize, Math.min(root.maxSize, next))
    var sizes = { agent: root.sizes.agent, media: root.sizes.media }
    sizes[kind] = next
    root.sizes = sizes
    // The view moved under the pointer, so the area it stepped aside from
    // no longer says when to come back
    if (kind === "media") root.endAside()
    root.saveLayout()
    return String(next)
  }

  // less, more or a percentage; returns the opacity it settled on
  function setOpacity(kind, value) {
    if (kind !== "agent" && kind !== "media") return "unknown kind: " + kind
    var text = String(value || "").replace(/%$/, "")
    var current = root.opacities[kind] || root.defaultOpacities[kind]
    var next
    if (text === "less") next = current - root.opacityStep
    else if (text === "more") next = current + root.opacityStep
    else if (/^\d+$/.test(text)) next = parseInt(text, 10)
    else return "unknown opacity: " + value
    next = Math.max(root.minOpacity, Math.min(root.maxOpacity, next))
    var opacities = { agent: root.opacities.agent, media: root.opacities.media }
    opacities[kind] = next
    root.opacities = opacities
    root.saveLayout()
    return String(next)
  }

  // less, more or a number of pixels; returns the padding it settled on
  function setPadding(kind, value) {
    if (kind !== "agent" && kind !== "media") return "unknown kind: " + kind
    var text = String(value || "").replace(/px$/, "")
    var current = root.paddingOf(kind)
    var next
    if (text === "less") next = root.nextStop(root.paddingStops, current, false)
    else if (text === "more") next = root.nextStop(root.paddingStops, current, true)
    else if (/^\d+$/.test(text)) next = parseInt(text, 10)
    else return "unknown padding: " + value
    next = Math.max(root.minPadding, Math.min(root.maxPadding, next))
    var paddings = { agent: root.paddingOf("agent"), media: root.paddingOf("media") }
    paddings[kind] = next
    root.paddings = paddings
    // The view moved under the pointer, as a size change moves it
    if (kind === "media") root.endAside()
    root.saveLayout()
    return String(next)
  }

  // none, default (the theme's), less, more or a number of pixels; returns
  // the width it settled on
  function setBorder(kind, value) {
    if (kind !== "agent" && kind !== "media") return "unknown kind: " + kind
    var text = String(value || "").replace(/px$/, "")
    var current = root.borderOf(kind)
    var next
    if (text === "default") next = null
    else if (text === "none") next = 0
    else if (text === "less") next = current - 1
    else if (text === "more") next = current + 1
    else if (/^\d+$/.test(text)) next = parseInt(text, 10)
    else return "unknown border: " + value
    if (next !== null) next = Math.max(root.minBorder, Math.min(root.maxBorder, next))
    var borders = { agent: root.borders.agent, media: root.borders.media }
    borders[kind] = next
    root.borders = borders
    root.saveLayout()
    return String(root.borderOf(kind))
  }

  onAgentScreensChanged: {
    if (root.agentScreens.length === 0) {
      root.mode = "overlay"
      root.agentDodged = false
      root.flagged = []
    }
  }

  onMediaScreenChanged: Qt.callLater(root.settleMedia)

  // The media screen's tile is a window of this plugin's. It stays open, and
  // so where you put it, whatever it shows, until the view changes, you close
  // it, or nothing is left for it
  property bool tileClosed: false
  readonly property bool mediaTiled: root.mediaView === "tile" && !root.tileClosed

  // Back to the corner once there's nothing to show. A copied workspace keeps
  // the tile, which says where it is while you have it. Called later, so a
  // copy ending and the screen changing are seen as one change
  function settleMedia() {
    if (root.mediaScreen !== null || (root.mediaView === "tile" && root.copied !== null)) return
    root.mediaView = "corner"
    root.endAside()
  }

  // The hidden screens that had something to show when last settled
  property var settledBusy: []

  readonly property var busyNames: {
    var names = root.busyScreens.map(function(screen) { return String(screen.name || "") })
    if (root.windowCounts[root.overlayName]) names.push(root.overlayName)
    return names
  }

  // A string, so a page changing its title doesn't keep restarting the timer.
  // The taken over screen counts until its last window goes, New Tab or not
  readonly property string settleKey: root.busyNames.join()
    + (root.windowCounts[root.takenName] ? " held" : "")

  onSettleKeyChanged: settleTimer.restart()

  // A claim moves a window from AGENT to a new desk, which can leave nothing
  // busy for a moment, so only act once the screens have settled
  Timer {
    id: settleTimer
    interval: 1000
    onTriggered: {
      var busy = root.busyNames
      for (var i = 0; i < root.settledBusy.length; i++) {
        var name = root.settledBusy[i]
        if (busy.indexOf(name) !== -1) continue
        // Nothing left to show: turn it off, which gives it back first when
        // it's taken over
        // Closing everything would end a copied workspace too
        if (name === root.overlayName) {
          if (root.copied) root.emptiedUnderCopy = true
          else Quickshell.execDetached(["dot", "overlay", "close"])
        }
        // dot agent screen view tile names each mirror unit this way
        else Quickshell.execDetached(["systemctl", "--user", "stop", "agent-screen-mirror-" + name.toLowerCase() + ".service"])
      }
      root.settledBusy = busy
      // Nothing left on a flagged desk, so nothing waits there any more
      root.flagged = root.flagged.filter(function(name) { return busy.indexOf(name) !== -1 })
      if (root.busyScreens.length === 0 && (root.mode === "tile" || root.mode === "fullscreen")) root.mode = "overlay"
      // Nothing left to do on a taken over desk, so give the pointer back. A
      // New Tab page keeps it, as you may have just opened one there
      if (root.mode === "takeover" && root.takenName !== root.overlayName && root.takenName !== root.copyName && !root.windowCounts[root.takenName])
        Quickshell.execDetached(["dot", "agent", "screen", "give"])
    }
  }

  // The media screen emptied while a copy kept it from being turned off
  property bool emptiedUnderCopy: false
  onCopiedChanged: {
    Qt.callLater(root.settleMedia)
    if (root.copied || !root.emptiedUnderCopy) return
    root.emptiedUnderCopy = false
    if (!root.windowCounts[root.overlayName]) Quickshell.execDetached(["dot", "overlay", "close"])
  }

  // The workspace went back to you while you had it taken over
  onCopyAwayChanged: if (!root.copyAway && root.mode === "takeover" && root.takenName === root.copyName) root.mode = "overlay"

  function setMode(next) {
    var value = String(next || "")
    if (value !== "overlay" && value !== "fullscreen" && value !== "tile" && value !== "hidden") return "unknown mode: " + value
    root.mode = value
    return "ok"
  }

  function setMediaView(next) {
    var value = String(next || "")
    if (value !== "corner" && value !== "fullscreen" && value !== "tile" && value !== "hidden") return "unknown view: " + value
    root.tileClosed = false
    root.mediaView = value
    return "ok"
  }

  // Screens dot is reshaping. Quickshell dies when a screen it's capturing
  // changes size, so nothing captures one from letGo until takeBack, or until
  // the timer should dot never ask.
  property var released: ({})

  function letGo(name) {
    var next = Object.assign({}, root.released)
    next[name] = (next[name] || 0) + 1
    root.released = next
    releaseTimer.restart()
    return "ok"
  }

  function takeBack(name) {
    var next = Object.assign({}, root.released)
    if (next[name] > 1) next[name] -= 1
    else delete next[name]
    root.released = next
    return "ok"
  }

  Timer {
    id: releaseTimer
    interval: 3000
    onTriggered: root.released = ({})
  }

  // Run a dot command, as the buttons do, so they act as the keys and CLI do
  function run(args) {
    Quickshell.execDetached(["dot"].concat(args))
  }

  IpcHandler {
    target: "timmo.agent-screen"
    function letGo(screen: string): string { return root.letGo(screen) }
    function takeBack(screen: string): string { return root.takeBack(screen) }
    function show(mode: string): string { return root.setMode(mode) }
    function media(view: string): string { return root.setMediaView(view) }
    function place(kind: string, position: string): string { return root.setPlace(kind, position) }
    function size(kind: string, value: string): string { return root.setSize(kind, value) }
    function opacity(kind: string, value: string): string { return root.setOpacity(kind, value) }
    function padding(kind: string, value: string): string { return root.setPadding(kind, value) }
    function border(kind: string, value: string): string { return root.setBorder(kind, value) }
    function label(kind: string, value: string): string { return root.setLabel(kind, value) }
    // The panel, which the bar widget owns
    function toggle(): string {
      if (!root.panelHost) return "the Overlays bar widget isn't on the bar"
      root.panelHost.togglePanel()
      return "ok"
    }
    function open(): string {
      if (!root.panelHost) return "the Overlays bar widget isn't on the bar"
      root.panelHost.open()
      return "ok"
    }
    function close(): string {
      if (root.panelHost) root.panelHost.close()
      return "ok"
    }
    function takeover(screen: string, host: string): string {
      if (!root.isHiddenName(screen) || !root.screenNamed(screen)) return "unknown hidden screen: " + screen
      root.takenName = screen
      root.takenHost = host
      root.mode = "takeover"
      root.setFlag(screen, false)
      return "ok"
    }
    function flag(screen: string): string { return root.setFlag(screen, true) }
    function unflag(screen: string): string { return root.setFlag(screen, false) }
    function state(): string {
      return JSON.stringify({
        on: root.agentScreens.length > 0,
        mode: root.mode,
        taken: root.mode === "takeover" ? root.takenName : "",
        flagged: root.flagged,
        output: root.pinnedOutput,
        media: { on: root.mediaScreen !== null, view: root.mediaView, busy: root.mediaBusy },
        places: root.places,
        sizes: root.sizes,
        opacities: root.opacities,
        paddings: root.paddings,
        borders: { agent: root.borderOf("agent"), media: root.borderOf("media") },
        labels: root.labels
      })
    }
  }
}
