import QtQuick
import QtQuick.Controls
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "../../components"

Panel {
  id: root
  moduleName: "timmo.git"

  property var anchorItem: null
  property var hostWidget: null
  property var service: null
  readonly property var barIdentity: hostWidget || root
  readonly property color contentForeground: bar ? bar.foreground : Commons.Color.foreground
  readonly property string contentFontFamily: bar ? bar.fontFamily : Style.font.family
  // Added, changed, failed and hunk lines in the theme's status colors
  readonly property StatusColors status: StatusColors {}
  readonly property color successColor: status.ok
  readonly property color warningColor: status.warning
  readonly property color hunkColor: status.running
  readonly property color urgentColor: bar ? bar.urgent : Commons.Color.urgent
  readonly property PanelLook look: PanelLook { foreground: root.contentForeground }
  readonly property color dimColor: look.muted
  // Whether each section shows, read by its card and its heading alike. A
  // card can't read its heading's visible: a hidden card hides the heading too,
  // so it would never show again.
  readonly property bool contextShown: contextRows.length > 0 || filterController.indexForKey("action:context-refresh") >= 0
  readonly property bool actionsShown: view !== "overview" && filteredActions.length > 0
  readonly property bool repositoriesShown: ["overview", "changed", "other"].indexOf(view) >= 0 && (!filterController.filterText || filteredRepos.length > 0 || filterController.indexForKey("action:repositories-refresh") >= 0 || filterController.indexForKey("action:pull-changed") >= 0)
  readonly property bool logShown: ["overview", "repo", "commits"].indexOf(view) >= 0 && (!filterController.filterText || filteredLogRows.length > 0 || filterController.indexForKey("action:log-refresh") >= 0)
  property string view: "overview"
  property var selectedRepo: null
  property string selectedRepoView: "changed"
  property string selectedAgentView: "repo"
  readonly property string cursorKey: filterController.selectedEntry() ? filterController.selectedEntry().key : ""
  readonly property bool selectedRepoCanPull: service !== null && !!service.canPullRepo(selectedRepo)
  readonly property var pullRun: service ? service.pullRun : null
  // Repository lists show the running or last pull. A repository's page shows a running pull, so a pull requested
  // while another runs is not hidden, and a finished pull that included the repository.
  readonly property bool pullStatusShown: pullRun !== null && (["overview", "changed", "other"].indexOf(view) >= 0
    || (view === "repo" && (service.pulling
      || (!!selectedRepo && pullRun.repos.some(function(repo) { return repo.path === String(selectedRepo.path || "") })))))
  readonly property var pullStatusRows: filterRows("pull-status-action")
  property real pullNow: Date.now()
  readonly property int repoCount: service ? service.repos.length : 0
  readonly property int changedRepoCount: service ? service.changedRepos.length : 0
  readonly property int otherRepoCount: service ? service.otherRepos.length : 0
  readonly property var panelRows: withSectionToggles(buildPanelRows())
  // Rows in collapsed sections stay rendered for their counts but leave keyboard navigation.
  readonly property var navigationRows: filterController.filteredModel.filter(function(row) {
    var id = sectionId(row)
    return row.kind === "toggle" || !id || sectionExpanded(id)
  })
  readonly property var filteredActions: filterRows("action")
  readonly property var filteredRepos: filterRows("repo")
  readonly property var workspaceContext: service ? service.herdrContext : null
  // Upkeep's dashboard address, set by the timmo.upkeep bar widget from its url setting.
  readonly property string upkeepBase: {
    var upkeep = bar && bar.shell ? bar.shell.serviceFor("timmo.upkeep") : null
    return upkeep ? String(upkeep.baseUrl || "") : ""
  }
  readonly property var contextRows: filterRows("context-action")
  property string contextCursorKey: ""
  property var selectedCommit: null
  // Files changed and diff previews: the open commit, or a repository's uncommitted and unpushed changes.
  readonly property var changeSections: {
    if (!opened) return []
    if (view === "commit" && selectedCommit)
      return [{ path: String(selectedCommit.repo.path || ""), target: selectedCommit.commit.sha, title: "Files changed", diffTitle: "Diff preview" }]
    return view === "repo" ? localChangeSections(selectedRepo) : []
  }
  // The detected workspace repository's local changes, shown under its overview heading.
  readonly property var contextChangeSections: {
    if (!opened || view !== "overview" || !service || !workspaceContext || !workspaceContext.repository) return []
    var path = workspaceContext.repository.path
    return localChangeSections(service.changedRepos.concat(service.otherRepos).find(function(repo) { return repo.path === path }) || null)
  }
  // Local changes move, so reload them whenever the sections or repository state are recomputed.
  onChangeSectionsChanged: loadChangeSections(changeSections)
  onContextChangeSectionsChanged: loadChangeSections(contextChangeSections)

  function localChangeSections(repo) {
    if (!repo || repo.statusKnown === false) return []
    var sections = []
    if (Number(repo.modified || 0) > 0)
      sections.push({ path: String(repo.path || ""), target: "uncommitted", title: "Uncommitted changes", diffTitle: "Uncommitted diff" })
    if (Number(repo.ahead || 0) > 0)
      sections.push({ path: String(repo.path || ""), target: "unpushed", title: "Unpushed changes", diffTitle: "Unpushed diff" })
    if (Number(repo.behind || 0) > 0)
      sections.push({ path: String(repo.path || ""), target: "incoming", title: "Incoming changes", diffTitle: "Incoming diff" })
    return sections
  }

  function loadChangeSections(sections) {
    if (service) sections.forEach(function(section) { service.loadChanges(section.path, section.target, service.localChangeTargets.indexOf(section.target) >= 0, section.files) })
  }

  // Long file lists and diff previews collapse to these heights until expanded.
  readonly property real filesCollapsedHeight: Style.space(160)
  readonly property real diffCollapsedHeight: Style.space(240)

  // A diff preview that collapses to diffCollapsedHeight until expanded; the owner keeps the expanded state.
  component DiffBody: Column {
    id: diffBody
    property string text: ""
    property bool expanded: false
    readonly property bool overflowing: diffText.implicitHeight > root.diffCollapsedHeight
    signal toggleRequested()
    width: parent.width
    spacing: Style.space(8)
    Item {
      x: Style.space(16)
      width: parent.width - Style.space(32)
      height: diffBody.overflowing && !diffBody.expanded ? root.diffCollapsedHeight : diffText.implicitHeight
      clip: true
      Text {
        id: diffText
        width: parent.width
        text: diffBody.text
        textFormat: Text.RichText
        wrapMode: Text.WrapAnywhere
        color: root.contentForeground
        font.family: root.contentFontFamily
        font.pixelSize: Style.font.caption
      }
    }
    Text {
      visible: diffBody.overflowing
      x: Style.space(16)
      text: diffBody.expanded ? "Show less" : "Show more"
      color: root.dimColor
      font.family: root.contentFontFamily
      font.pixelSize: Style.font.caption
      font.underline: diffToggle.containsMouse
      MouseArea {
        id: diffToggle
        anchors.fill: parent
        hoverEnabled: true
        cursorShape: Qt.PointingHandCursor
        onClicked: diffBody.toggleRequested()
      }
    }
  }
  property var expandedSections: ({})

  function toggleExpanded(key) {
    var next = Object.assign({}, expandedSections)
    if (next[key]) delete next[key]
    else next[key] = true
    expandedSections = next
  }
  // Action groups start collapsed in every view.
  property var expandedGroups: ({})
  // Sections the user toggled, keyed by view and section.
  property var sectionOverrides: ({})
  readonly property bool sectionsCollapsible: !filterController.filterText

  // Filtering opens every section. The overview starts with only the workspace open, if there is one.
  function sectionExpanded(id) {
    if (filterController.filterText) return true
    var key = view + ":" + id
    if (key in sectionOverrides) return sectionOverrides[key]
    return !(view === "overview" && id !== "context" && id !== "pull-status")
  }

  function toggleSection(id) {
    var next = Object.assign({}, sectionOverrides)
    next[view + ":" + id] = !sectionExpanded(id)
    sectionOverrides = next
  }

  function sectionId(row) {
    if (row.kind === "toggle" || row.kind === "navigation") return ""
    if (row.kind === "action") return view === "overview" ? "repositories" : "actions"
    return ({ "pull-status": "pull-status", context: "context", repo: "repositories", log: "log" })[row.section] || ""
  }

  function toggleRow(id) {
    return { key: "toggle:" + id, kind: "toggle", sectionId: id }
  }

  // Adds a keyboard stop for each heading, placed where the heading sits in the panel.
  function withSectionToggles(rows) {
    var changes = view === "overview" ? [] : changeSections
    var files = changes.map(function(section) { return toggleRow("files:" + section.target) })
    var seen = {}
    var result = []
    rows.forEach(function(row) {
      var id = sectionId(row)
      if (id === "log" && files.length) { result = result.concat(files); files = [] }
      if (id && !seen[id]) { seen[id] = true; result.push(toggleRow(id)) }
      result.push(row)
    })
    return result.concat(files)
  }
  property string selectedCommitAgentTask: "guide"
  readonly property int overviewCommitLimit: 20
  readonly property int repoCommitLimit: 40
  readonly property int logWindowHours: 12
  property string logAllView: "overview"
  property string commitReturnView: "repo"
  readonly property bool logRepoMode: view === "repo" || (view === "commits" && logAllView === "repo")
  readonly property var selectedLogRepo: service && selectedRepo ? service.logRepository(String(selectedRepo.path || "")) : null
  readonly property var filteredLogRows: filterController.filteredModel.filter(function(row) { return row.section === "log" && row.kind !== "header-action" })

  function buildPanelRows() {
    var rows = []
    if (view === "commit") {
      rows.push(navigationRow("Back to " + (selectedRepo ? selectedRepo.name : "repository")))
      if (!selectedCommit) return rows
      var diff = actionRow("commit-diff", "Open in diff viewer", "")
      diff.secondaryText = "git show in a terminal"
      var direct = actionRow("commit-plannotator", "Review in Plannotator directly", "")
      direct.secondaryText = "Browser review of the commit patch, without an agent"
      var plannotator = actionRow("commit-review-patch", "Review in Plannotator…", "󰈈")
      plannotator.secondaryText = "Quick review of the commit patch, feedback goes to an agent"
      direct.icon = plannotator.icon
      var plannotatorFull = actionRow("commit-review-worktree", "Review in Plannotator with full context…", plannotator.icon)
      plannotatorFull.secondaryText = "Review a temporary checkout, feedback goes to an agent"
      var guide = actionRow("commit-guide", "Generate Plannotator guide…", "󱚣")
      guide.secondaryText = "Ask an agent to write a Guided Review of this commit"
      rows.push(actionRow("commit-web", "Open on GitHub", ""), diff, direct, plannotator, plannotatorFull, guide)
      return groupActions(rows, ["commit-open", "commit-review"])
    }
    if (view === "agent") {
      rows.push(navigationRow(selectedAgentView === "overview" ? "Back to Git overview" : (selectedAgentView === "commit" ? "Back to commit" : "Back to repository")))
      var agents = service ? service.installedAgents : []
      for (var i = 0; i < agents.length; i++) {
        var agent = agents[i]
        rows.push(actionRow("agent:" + agent.command, agent.label, "󱚣"))
      }
      return rows
    }
    if (view === "overview") {
      rows = rows.concat(pullRows())
      if (workspaceContext && workspaceContext.repository) {
        rows.push(headerActionRow("context-refresh", "Refresh workspace", "context"))
        var current = workspaceContext.repository
        var value = contextRepository()
        repoActions(value).forEach(function(row) {
          row.key = "context:" + workspaceContext.session.socketPath + ":" + (workspaceContext.pane ? workspaceContext.pane.id : "") + ":" + current.path + ":" + row.key
          row.kind = "context-action"
          row.section = "context"
          row.value = value
           if (!row.secondaryText) row.secondaryText = current.name + " " + current.path
          rows.push(row)
        })
      }
    } else if (view === "repo") {
      rows.push(navigationRow("Back to repositories"))
      rows = rows.concat(pullRows(), repoActions(selectedRepo))
      return rows.concat(logRows())
    } else if (view === "commits") {
      rows.push(navigationRow(logAllView === "repo" ? "Back to repository" : "Back to Git overview"))
      return rows.concat(logRows())
    } else {
      rows.push(navigationRow("Back to Git overview"))
      rows = rows.concat(pullRows())
    }
    var repos = []
    if (view === "overview" || view === "changed")
      rows.push(headerActionRow("pull-changed", "Pull incoming repository changes", "repo"))
    if (["overview", "changed", "other"].indexOf(view) >= 0)
      rows.push(headerActionRow("repositories-refresh", "Refresh repositories", "repo"))
    if (service) {
      if (view === "overview")
        repos = filterController.filterText ? service.changedRepos.concat(service.otherRepos) : service.changedRepos
      else if (view === "changed") repos = service.changedRepos
      else if (view === "other") repos = service.otherRepos
    }
    for (var j = 0; j < repos.length; j++) {
      var repo = repos[j]
      rows.push({
        key: "repo:" + String(repo.name || j),
        kind: "repo",
        section: "repo",
        value: repo,
        primaryText: repo.name,
        secondaryText: repoDetail(repo)
      })
    }
    if (view === "overview") {
      rows.push(actionRow("other", "Other tracked repositories", "󰙅"))
    }
    if (view === "overview") {
      rows = rows.concat(logRows())
    }
    return rows
  }

  function commitKey(repo, commit) {
    return "log:" + repo.path + ":" + commit.sha
  }

  function relativeTime(value) {
    var seconds = Math.max(0, Math.floor((Date.now() - Date.parse(value)) / 1000))
    if (!isFinite(seconds)) return "unknown"
    if (seconds < 60) return "just now"
    if (seconds < 3600) return Math.floor(seconds / 60) + "m ago"
    if (seconds < 86400) return Math.floor(seconds / 3600) + "h ago"
    return Math.floor(seconds / 86400) + "d ago"
  }

  function logEntries() {
    if (logRepoMode)
      return selectedLogRepo ? selectedLogRepo.commits.map(function(commit) { return { repo: selectedLogRepo, commit: commit } }) : []
    return service ? service.recentCommits : []
  }

  function logLimit() {
    if (view === "commits") return Infinity
    return logRepoMode ? repoCommitLimit : overviewCommitLimit
  }

  function logWindowEntries() {
    var since = Date.now() - logWindowHours * 3600000
    return logEntries().filter(function(entry) { return Date.parse(entry.commit.date) >= since })
  }

  function logHeadingCount() {
    var shown = filteredLogRows.filter(function(row) { return row.kind === "log" }).length
    var recent = logWindowEntries()
    var incoming = recent.filter(function(entry) { return entry.commit.incoming }).length
    return (shown === recent.length ? "" : shown + (recent.length > shown ? " of " : " · ")) + recent.length + " in the last " + logWindowHours + " hours"
      + (incoming ? " · " + incoming + " not pulled" : "")
  }

  function showAllCommits() {
    var next = logEntries()[logLimit()]
    logAllView = view
    showView("commits", next ? commitKey(next.repo, next.commit) : "")
  }

  function logRows() {
    var rows = [headerActionRow("log-refresh", "Refresh commit log", "log")]
    var recent = logWindowEntries()
    var entries = view === "commits" ? recent : logEntries()
    var limit = logLimit()
    entries.slice(0, limit).forEach(function(entry) {
      var commit = entry.commit
      rows.push({ key: commitKey(entry.repo, commit), kind: "log", section: "log", value: entry, icon: commit.incoming ? "󰇚" : "",
        primaryText: commit.subject,
        secondaryText: (logRepoMode ? "" : entry.repo.name + " · ") + commit.sha.slice(0, 7) + " · " + commit.author + " · " + relativeTime(commit.date) + (commit.incoming ? " · not pulled" : "") })
    })
    if (logRepoMode && selectedLogRepo) {
      var all = actionRow("log-web", "All commits on GitHub", "")
      all.kind = "log-action"
      all.section = "log"
      rows.push(all)
    }
    if (recent.length > limit) {
      var remaining = recent.length - limit
      var more = actionRow("log-more", "Show more", "󰇘")
      more.kind = "log-action"
      more.section = "log"
      more.secondaryText = remaining + " more " + (remaining === 1 ? "commit" : "commits")
      rows.push(more)
    }
    return rows
  }

  function logStatus() {
    if (!service || !service.logLoaded) return "Loading commits"
    if (service.logError) return service.logError
    if (!logRepoMode) return service.recentCommits.length ? "" : "No commits found"
    if (!selectedLogRepo) return "Repository is not in the commit log"
    if (selectedLogRepo.error) return "Stale: " + selectedLogRepo.error
    return selectedLogRepo.commits.length ? "" : "No commits found"
  }

  function activateLog(entry) {
    if (!logRepoMode) {
      var path = entry.repo.path
      selectedRepoView = view
      selectedRepo = service.changedRepos.concat(service.otherRepos).find(function(repo) { return String(repo.path || "") === path })
        || { name: entry.repo.name, path: path, statusKnown: false }
    }
    selectedCommit = entry
    commitReturnView = logRepoMode ? view : "repo"
    showView("commit")
  }

  function escapeHtml(text) {
    return String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
  }

  function colourSpan(colour, text) {
    return "<span style=\"color:" + String(colour) + "\">" + escapeHtml(text) + "</span>"
  }

  function preformatted(lines) {
    return "<div style=\"white-space:pre-wrap\">" + lines.join("<br>") + "</div>"
  }

  // Summary line for a Files changed list, mirroring dot update's summary. label prefixes it when the section has no heading.
  function changeFilesText(detail, error, label) {
    var prefix = label ? "<b>" + escapeHtml(label) + "</b> · " : ""
    if (!detail) return prefix + escapeHtml(error || "Loading changed files…")
    var files = detail.files
    if (!files.length) return prefix + escapeHtml("No file changes")
    var lines = [prefix + files.length + " file" + (files.length === 1 ? "" : "s") + " changed · " + colourSpan(successColor, "+" + detail.added) + " " + colourSpan(urgentColor, "-" + detail.deleted)]
    if (error) lines.push(colourSpan(urgentColor, error))
    return lines.join("<br>")
  }

  function fileStatusColour(file) {
    var status = String(file.status).charAt(0)
    return status === "A" || status === "?" ? successColor : (status === "D" ? urgentColor : (status === "M" ? warningColor : hunkColor))
  }

  function fileCountsText(file) {
    if (String(file.status).charAt(0) === "?") return colourSpan(dimColor, "untracked")
    if (file.added === null || file.deleted === null) return colourSpan(dimColor, "binary")
    return [file.added > 0 ? colourSpan(successColor, "+" + file.added) : "", file.deleted > 0 ? colourSpan(urgentColor, "-" + file.deleted) : ""].filter(Boolean).join(" ")
  }

  function changeDiffText(detail) {
    if (!detail || !detail.preview) return ""
    var lines = String(detail.preview).split("\n").map(function(line) {
      if (line.indexOf("diff --git ") === 0) return "<b>" + escapeHtml(line) + "</b>"
      if (/^(index |--- |\+\+\+ |new file|deleted file|old mode|new mode|similarity|rename |Binary files)/.test(line)) return colourSpan(dimColor, line)
      if (line.indexOf("@@") === 0) return colourSpan(hunkColor, line)
      if (line.charAt(0) === "+") return colourSpan(successColor, line)
      if (line.charAt(0) === "-") return colourSpan(urgentColor, line)
      return escapeHtml(line)
    })
    if (detail.truncated) lines.push(colourSpan(dimColor, "…preview truncated; open in diff viewer for the rest"))
    return preformatted(lines)
  }

  // reset() lands on the first row after Back, which is now a heading toggle.
  function selectFirstRow() {
    var index = filterController.navigationEntries.findIndex(function(entry) { return entry.navigation !== true && entry.kind !== "toggle" })
    if (index >= 0) filterController.selectIndex(index)
  }

  // Follow-ups once a pull ends. A failed pull can retry here, or in a terminal whose dot update offers recovery.
  function pullRows() {
    if (!pullStatusShown || service.pulling) return []
    var rows = []
    if (pullRun.ok === false) {
      rows.push(pullRow("pull-retry", "Retry pull", "󰑐", ""))
      rows.push(pullRow("pull-terminal", "Retry in terminal", "", "Offers git pull origin or an agent if it fails again"))
    }
    rows.push(pullRow("pull-dismiss", "Dismiss", "󰅖", ""))
    return rows
  }

  function pullRow(action, label, icon, detail) {
    var row = actionRow(action, label, icon)
    row.kind = "pull-status-action"
    row.section = "pull-status"
    row.secondaryText = detail
    return row
  }

  function pullStatusTitle() {
    if (!pullRun) return "Pull"
    var state = service.pulling ? "Pulling" : (pullRun.ok === true ? "Pulled" : (pullRun.ok === false ? "Pull failed" : "Pull finished"))
    var names = pullRun.repos.map(function(repo) { return repo.name })
    return [state, names.length > 2 ? names.length + " repositories" : names.join(", ")].filter(Boolean).join(" · ")
  }

  function pullStatusDetail() {
    if (!pullRun) return ""
    var seconds = Math.max(0, Math.round(((pullRun.finishedAt || pullNow) - pullRun.startedAt) / 1000))
    var lines = [(service.pulling ? "Running for " : "Took ") + seconds + "s"]
    if (service.pullError) lines.push(service.pullError)
    return lines.join("\n")
  }

  function repoActions(repo) {
    var rows = []
    if (service && !service.pulling && service.canPullRepo(repo)) rows.push(actionRow("pull", "Pull", "󰜷"))
    rows.push(
      actionRow("lazygit", "Open in lazygit", ""),
      actionRow("plannotator-review", "Review changes in Plannotator", "󰈈"),
      actionRow("plannotator-last", "Review the last commit in Plannotator", "󰈈"),
      actionRow("plannotator-annotate", "Annotate files in Plannotator", "󰏫"),
      actionRow("plannotator-tui", "Annotate Markdown in Plannotator TUI", "󰏫"),
      actionRow("editor", "Open in editor", ""),
      actionRow("agent", "Open in agent", "󱚣"),
      actionRow("terminal", "Open terminal", ""),
      actionRow("web", "Open on GitHub", ""),
      actionRow("actions", "Open GitHub Actions", "󰜎")
    )
    if (repoSlug(repo) !== "" && upkeepBase !== "") rows.push(
      actionRow("upkeep-chat", "Open the coordinator chat in Upkeep", "\uf086"),
      actionRow("upkeep-pulls", "Open pull requests in Upkeep", "\uf126"),
      actionRow("upkeep-commits", "Open commits in Upkeep", "\uf1da")
    )
    return groupActions(rows, ["open", "review", "upkeep"])
  }

  // The repository's GitHub owner/name, from the commit log; empty for repositories not on GitHub.
  function repoSlug(repo) {
    var entry = service && repo && repo.path ? service.logRepository(String(repo.path)) : null
    return entry && entry.repo ? String(entry.repo) : ""
  }

  function contextRepository() {
    if (!service || !workspaceContext || !workspaceContext.repository) return null
    var current = workspaceContext.repository
    return service.changedRepos.concat(service.otherRepos).find(function(repo) { return repo.path === current.path })
      || { name: current.name, path: current.path, statusKnown: false }
  }

  // Counts for the workspace heading: modified, ahead and behind.
  function contextSummary() {
    var repo = contextRepository()
    if (!repo) return ""
    return [
      ["", Number(repo.modified || 0)],
      ["", Number(repo.ahead || 0)],
      ["", Number(repo.behind || 0)]
    ].filter(function(count) { return count[1] > 0 }).map(function(count) { return count[0] + " " + count[1] }).join("  ")
  }

  // Each group lists its actions with the short name its quick button shows.
  readonly property var actionGroups: ({
    "commit-open": { label: "Open in…", icon: "\uf08e", actions: { "commit-web": "GitHub", "commit-diff": "Diff viewer" } },
    "commit-review": { label: "Review in Plannotator…", actions: { "commit-plannotator": "Directly", "commit-review-patch": "With an agent", "commit-review-worktree": "Full context", "commit-guide": "Guide" } },
    "open": { label: "Open in…", icon: "\uf08e", actions: { "lazygit": "Lazygit", "editor": "Editor", "agent": "Agent", "terminal": "Terminal", "web": "GitHub", "actions": "GitHub Actions" } },
    "review": { label: "Review in Plannotator…", actions: { "plannotator-review": "Changes", "plannotator-last": "Last commit", "plannotator-annotate": "Annotate files", "plannotator-tui": "Annotate Markdown (TUI)" } },
    "upkeep": { label: "Open in Upkeep…", icon: "\uf0ad", actions: { "upkeep-chat": "Coordinator chat", "upkeep-pulls": "Pull requests", "upkeep-commits": "Commits" } }
  })

  // Collapses related actions under a toggle row, placed where the first member was.
  // The toggle row carries a quick button for the group's last used action (or its first),
  // which takes the cursor before the toggle itself.
  // Groups open while filtering so their members stay searchable.
  function groupActions(rows, ids) {
    var groups = ids.map(function(id) { return { id: id, definition: actionGroups[id], members: null } })
    var result = []
    rows.forEach(function(row) {
      var group = groups.find(function(group) { return row.action in group.definition.actions })
      if (!group) result.push(row)
      else if (group.members) group.members.push(row)
      else { group.members = [row]; result.push(group) }
    })
    return result.reduce(function(all, item) {
      if (!item.members) return all.concat([item])
      var expanded = !!filterController.filterText || !!expandedGroups[item.id]
      var lastAction = service ? service.lastGroupActions[item.id] : ""
      var last = item.members.find(function(row) { return row.action === lastAction }) || item.members[0]
      var header = actionRow("group:" + item.id, item.definition.label + (expanded ? "  ▾" : "  ›"), item.definition.icon || item.members[0].icon)
      var quick = []
      if (!filterController.filterText) {
        quick.push(Object.assign({}, last, { key: "quick:" + item.id, hidden: true, chip: item.definition.actions[last.action] }))
        header.quick = quick[0]
        header.label = item.definition.label
        header.chevron = expanded ? "▾" : "›"
      }
      // Members show the short name under the group; the full label stays searchable.
      return all.concat(quick, [header], expanded ? item.members.map(function(row) {
        row.child = true
        row.tertiaryText = row.primaryText
        row.primaryText = item.definition.actions[row.action]
        return row
      }) : [])
    }, [])
  }

  function actionRow(action, label, icon) {
    return {
      key: "action:" + action,
      kind: "action",
      section: "action",
      action: action,
      primaryText: label,
      secondaryText: "",
      icon: icon
    }
  }

  function navigationRow(label) {
    return {
      key: "action:back",
      kind: "navigation",
      section: "navigation",
      navigation: true,
      action: "back",
      primaryText: label,
      secondaryText: ""
    }
  }

  function headerActionRow(action, label, section) {
    var row = actionRow(action, label, "󰑐")
    row.kind = "header-action"
    row.section = section
    return row
  }

  function filterRows(kind) {
    return filterController.filteredModel.filter(function(entry) { return entry.kind === kind })
  }

  function open(payloadJson) {
    var initialView = "overview"
    expandedGroups = ({})
    sectionOverrides = ({})
    var target = null
    try {
      var payload = JSON.parse(String(payloadJson || "{}"))
      if ((payload.view === "repo" || payload.view === "commit") && String(payload.path || "").charAt(0) === "/") target = payload
    } catch (error) {
    }
    view = initialView
    selectedRepo = null
    if (target && service) openTarget(target)
    // pull starts a pull; resume reopens on one a shell reload interrupted.
    var pulling = !!target && (target.pull === true || target.resume === true) && view === "repo"
    if (pulling && target.pull === true && service) service.pullRepositories([selectedRepo], true)
    if (service) service.refreshHerdrContext()
    if (service) service.refreshLog("read")
    filterController.reset()
    if (target && view === "repo" && !pulling) expandedGroups = { review: true }
    controller.show()
    Qt.callLater(function() {
      selectFirstRow()
      if (view === "overview") {
        var index = filterController.navigationEntries.findIndex(function(entry) { return entry.kind === "repo" || entry.kind === "context-action" })
        if (index < 0)
          index = filterController.indexForKey("action:repositories-refresh")
        filterController.selectIndex(index)
      }
      if (target && view === "repo" && !pulling) filterController.selectIndex(filterController.indexForKey("action:plannotator-review"))
      panelFlick.contentY = 0
      filterController.forceActiveFocus()
    })
  }

  function openTarget(target) {
    var path = String(target.path)
    selectedRepoView = "overview"
    selectedRepo = service.changedRepos.concat(service.otherRepos).find(function(repo) { return String(repo.path || "") === path })
      || { name: path.split("/").pop(), path: path, statusKnown: false }
    view = "repo"
    var sha = String(target.sha || "")
    if (target.view !== "commit" || !/^[0-9a-f]{7,64}$/.test(sha)) return
    var logRepo = service.logRepository(path)
    var commit = logRepo ? logRepo.commits.find(function(entry) { return entry.sha === sha }) : null
    selectedCommit = { repo: logRepo || selectedRepo, commit: commit || {
      sha: sha, subject: String(target.subject || ""), author: String(target.author || ""), date: String(target.date || ""), incoming: false } }
    commitReturnView = "repo"
    view = "commit"
  }

  function close() { controller.hide() }
  // A pull that did not fail is shown until the panel closes; a failure stays until it is retried or dismissed.
  onOpenedChanged: {
    if (!service) return
    service.setPullPanelOpen(opened)
    if (!opened && pullRun && pullRun.ok !== false && !service.pulling) service.clearPull()
  }
  function toggle() { if (opened) close(); else open() }

  function switchPanel(direction) {
    if (bar && typeof bar.switchPanelFrom === "function")
      return bar.switchPanelFrom(barIdentity, direction)
    return false
  }

  function cursorItem() {
    var entry = filterController.selectedEntry()
    if (!entry) return null
    if (entry.kind === "navigation") return panelHeader
    if (entry.kind === "toggle") return sectionHeading(entry.sectionId)
    if (entry.kind === "pull-status-action") return pullStatusRepeater.itemAt(pullStatusRows.indexOf(entry))
    if (entry.kind === "context-action") return contextRepeater.itemAt(contextRows.indexOf(entry) + (entry.hidden ? 1 : 0))
    if (entry.section === "log") return entry.kind === "header-action" ? logHeading : logRepeater.itemAt(filteredLogRows.indexOf(entry))
    if (entry.kind === "header-action") {
      if (entry.action === "context-refresh") return contextHeading
      if (entry.action === "pull-changed") return repositoriesHeading
      if (entry.action === "repositories-refresh") return repositoriesHeading
      return null
    }
    var rows = entry.kind === "action" ? filteredActions : filteredRepos
    var repeater = entry.kind === "action" ? (view === "overview" ? overviewActionRepeater : actionRepeater) : repoRepeater
    return repeater.itemAt(rows.indexOf(entry) + (entry.hidden ? 1 : 0))
  }

  function sectionHeading(id) {
    if (id.indexOf("files:") === 0) {
      var target = id.slice(6)
      for (var i = 0; i < filesRepeater.count; i++) {
        var item = filesRepeater.itemAt(i)
        if (item && item.modelData.target === target) return item.heading
      }
      return null
    }
    return ({ "pull-status": pullStatusHeading, context: contextHeading, actions: actionsHeading, repositories: repositoriesHeading,
      log: logHeading })[id] || null
  }

  function scrollCursorIntoView() {
    var item = cursorItem()
    if (!item) return
    var point = item.mapToItem(contentColumn, 0, 0)
    if (point.y < panelFlick.contentY) panelFlick.contentY = point.y
    else if (point.y + item.height > panelFlick.contentY + panelFlick.height)
      panelFlick.contentY = point.y + item.height - panelFlick.height
  }

  Timer {
    id: revealTimer
    property string requestedKey: ""
    interval: 0
    onTriggered: if (requestedKey === root.cursorKey) root.scrollCursorIntoView()
  }

  function showView(nextView, focusKey) {
    revealTimer.stop()
    expandedGroups = ({})
    view = nextView
    filterController.reset()
    panelFlick.contentY = 0
    Qt.callLater(function() {
      revealTimer.stop()
      filterController.reset()
      panelFlick.contentY = 0
      selectFirstRow()
      var index = focusKey ? filterController.indexForKey(focusKey) : -1
      if (index >= 0) {
        filterController.selectIndex(index)
        revealTimer.requestedKey = focusKey
        revealTimer.restart()
      }
    })
  }

  function showRepoActions(repo) {
    selectedRepoView = view
    selectedRepo = repo
    showView("repo")
  }

  function showAgentPicker(repo) {
    selectedAgentView = view
    selectedRepo = repo
    service.agentLaunchError = ""
    showView("agent")
  }

  function syncSelectedRepo() {
    if (!selectedRepo || !service) return
    var path = String(selectedRepo.path || "")
    var repo = service.changedRepos.concat(service.otherRepos).find(function(value) {
      return String(value.path || "") === path
    })
    if (repo) selectedRepo = repo
  }

  function activateAction(action, modifiers) {
    if (!service) return
    for (var group in actionGroups)
      if (action in actionGroups[group].actions) service.rememberGroupAction(group, action)
    if (action.indexOf("group:") === 0) {
      var groups = Object.assign({}, expandedGroups)
      groups[action.slice(6)] = !groups[action.slice(6)]
      expandedGroups = groups
    }
    else if (action === "context-refresh") service.refreshHerdrContext(true)
    else if (action === "repositories-refresh") service.refreshRepositories()
    else if (action === "back" && view === "agent") showView(selectedAgentView)
    else if (action === "log-refresh") service.refreshLog("refresh")
    else if (action === "log-web") { close(); service.openCommitsWeb(selectedLogRepo, modifiers) }
    else if (action === "log-more") showAllCommits()
    else if (action === "back" && view === "commits") showView(logAllView, "action:log-more")
    else if (action === "back" && view === "commit") showView(commitReturnView, selectedCommit ? commitKey(selectedCommit.repo, selectedCommit.commit) : "")
    else if (["commit-guide", "commit-review-patch", "commit-review-worktree"].indexOf(action) >= 0 && selectedCommit) { selectedCommitAgentTask = action.slice(7); showAgentPicker(selectedRepo) }
    else if (action.indexOf("commit-") === 0 && selectedCommit) { close(); service.openCommit(selectedCommit.repo, selectedCommit.commit, action.slice(7), modifiers) }
    else if (action === "pull-retry") service.pullRepositories(pullRun.repos, true)
    else if (action === "pull-terminal") { close(); service.openPullTerminal(modifiers) }
    else if (action === "pull-dismiss") service.clearPull()
    else if (action === "refresh") service.refresh()
    else if (action === "pull-changed") service.pullRepositories(service.changedRepos)
    else if (action.indexOf("upkeep-") === 0 && selectedRepo) {
      close()
      service.openUpkeep(repoSlug(selectedRepo), action.slice(7), upkeepBase)
    }
    else if (action === "changed" || action === "other") showView(action)
    else if (action === "agent") showAgentPicker(selectedRepo)
    else if (action === "back") showView(view === "repo" ? selectedRepoView : "overview")
    else if (action.indexOf("agent:") === 0 && selectedRepo) {
      if (selectedAgentView === "commit" && selectedCommit) service.openCommitAgent(selectedCommit.repo, selectedCommit.commit, selectedCommitAgentTask, action.slice(6), modifiers)
      else service.openAgent(selectedRepo, action.slice(6), "", modifiers)
    }
    else if (selectedRepo) {
      if (action === "pull") {
        service.openRepo(selectedRepo, action)
        return
      }
      close()
      service.openRepo(selectedRepo, action, modifiers)
    }
  }

  function activateEntry(entry, modifiers) {
    if (entry.kind === "toggle") toggleSection(entry.sectionId)
    else if (entry.kind === "action" || entry.kind === "navigation" || entry.kind === "header-action" || entry.kind === "log-action" || entry.kind === "pull-status-action") activateAction(entry.action, modifiers)
    else if (entry.kind === "log") activateLog(entry.value)
    else if (entry.kind === "context-action") { selectedRepo = entry.value; activateAction(entry.action, modifiers) }
    else if (entry.kind === "repo") showRepoActions(entry.value)
  }

  function repoDetail(repo) {
    if (repo.statusKnown === false) return "Status not tracked"
    var values = []
    if (Number(repo.modified || 0) > 0) values.push(repo.modified + " changed")
    if (Number(repo.ahead || 0) > 0) values.push(repo.ahead + " ahead")
    if (Number(repo.behind || 0) > 0) values.push(repo.behind + " behind")
    return values.join(" · ") || "Clean"
  }

  function repoSummary(rows) {
    var changed = 0, pull = 0, push = 0
    rows.forEach(function(row) {
      if (Number(row.value.modified || 0) > 0) changed++
      if (Number(row.value.behind || 0) > 0) pull++
      if (Number(row.value.ahead || 0) > 0) push++
    })
    var values = []
    if (changed > 0) values.push(changed + " changed")
    if (pull > 0) values.push(pull + " to pull")
    if (push > 0) values.push(push + " to push")
    return values.join(" · ") || String(rows.length)
  }

  Timer {
    interval: 1000
    running: root.opened && root.service !== null && root.service.pulling
    repeat: true
    triggeredOnStart: true
    onTriggered: root.pullNow = Date.now()
  }

  Shortcut {
    sequence: "Ctrl+P"
    context: Qt.ApplicationShortcut
    enabled: root.opened && root.view === "repo" && root.selectedRepoCanPull
    onActivated: root.activateAction("pull", Qt.NoModifier)
  }

  Connections {
    target: root.service
    function onAgentOpened() { if (root.view === "agent") root.close() }
    function onPanelUpdated() {
      var key = root.cursorKey
      root.syncSelectedRepo()
      Qt.callLater(function() {
        var index = filterController.indexForKey(key)
        if (index >= 0) filterController.selectIndex(index)
      })
    }
    function onContextUpdating() { root.contextCursorKey = root.cursorKey }
    function onContextUpdated() {
      Qt.callLater(function() {
        var index = filterController.indexForKey(root.contextCursorKey)
        if (index >= 0) filterController.selectIndex(index)
      })
    }
  }

  KeyboardPanel {
    id: panel
    anchorItem: root.anchorItem
    owner: root.barIdentity
    bar: root.bar
    open: root.opened
    focusTarget: filterController
    contentWidth: panel.fittedContentWidth(Style.space(450))
    contentHeight: panel.fittedContentHeight(contentColumn.implicitHeight, panel.screenH * 0.8)

    FilterablePanel {
      id: filterController
      anchors.fill: parent
      model: root.panelRows
      navigationModel: root.navigationRows
      backOnEmptyFilter: true
      onRevealRequested: { revealTimer.requestedKey = root.cursorKey; revealTimer.restart() }
      onActivateRequested: function(entry, modifiers) { root.activateEntry(entry, modifiers) }
      onBackRequested: if (root.view === "overview") root.close(); else root.activateAction("back")
      onCloseRequested: root.close()
      onTabRequested: function(direction) { root.switchPanel(direction) }
      onRefreshRequested: root.service.refresh()

      PanelFlickable {
        id: panelFlick
        anchors.fill: parent
        contentWidth: width
        contentHeight: contentColumn.implicitHeight
        clip: true
        boundsBehavior: Flickable.StopAtBounds
        flickableDirection: Flickable.VerticalFlick
        interactive: contentHeight > height
        ScrollBar.vertical: ScrollBar { policy: ScrollBar.AsNeeded }

        Column {
          id: contentColumn
          width: panelFlick.width
          spacing: Style.space(12)

          PanelHeader {
            id: panelHeader
            readonly property var backEntry: root.panelRows.find(function(row) { return row.navigation === true }) || null
            backText: backEntry ? backEntry.primaryText : ""
            backHasCursor: root.cursorKey === "action:back"
            onBackHovered: filterController.cursorIndex = filterController.indexForKey("action:back")
            onBackActivated: root.activateAction("back")
            title: root.view === "commit" ? (root.selectedCommit ? root.selectedCommit.commit.subject : "Commit") : (root.view === "agent" ? "Open in agent" : (root.view === "repo" && root.selectedRepo ? String(root.selectedRepo.name) : (root.view === "commits" ? (root.logRepoMode && root.selectedRepo ? String(root.selectedRepo.name) : "Recent commits") : (root.view === "overview" ? "Git" : (root.view === "changed" ? "Changed" : "Other")))))
            meta: root.view === "commit" ? (root.selectedCommit ? root.selectedCommit.repo.name + " · " + root.selectedCommit.commit.sha.slice(0, 7) : "") : (root.view === "agent" && root.selectedRepo ? String(root.selectedRepo.name) : (root.view === "repo" && root.selectedRepo ? root.repoDetail(root.selectedRepo) : (root.view === "commits" ? "Last " + root.logWindowHours + " hours" + (root.logRepoMode ? "" : " · all repositories") : (root.view === "overview" ? root.changedRepoCount + " changed" : (root.view === "changed" ? root.changedRepoCount + " repositories" : root.otherRepoCount + " repositories")))))
            foreground: root.contentForeground
            fontFamily: root.contentFontFamily
            look: root.look
            iconComponent: Component {
              Text {
                text: ""
                color: root.contentForeground
                font.family: root.contentFontFamily
                font.pixelSize: Style.font.title
              }
            }
          }

          Text {
            visible: root.view === "commit" && root.selectedCommit !== null
            width: parent.width
            text: root.selectedCommit ? [root.selectedCommit.commit.subject, root.selectedCommit.commit.sha, root.selectedCommit.commit.author + " · " + root.relativeTime(root.selectedCommit.commit.date) + (root.selectedCommit.commit.incoming ? " · not pulled yet" : "")].join("\n") : ""
            textFormat: Text.PlainText
            wrapMode: Text.WrapAnywhere
            color: root.contentForeground
            font.family: root.contentFontFamily
            font.pixelSize: Style.font.caption
          }

          PanelCard {
            visible: root.pullStatusShown
            look: root.look

            SectionHeading {
              id: pullStatusHeading
              visible: root.pullStatusShown
              icon: "󰜷"
              title: root.pullStatusTitle()
              foreground: root.pullRun && root.pullRun.ok === false ? root.urgentColor : root.contentForeground
              fontFamily: root.contentFontFamily
              collapsible: root.sectionsCollapsible
              expanded: root.sectionExpanded("pull-status")
              toggleHasCursor: root.cursorKey === "toggle:pull-status"
              onToggleHovered: filterController.cursorIndex = filterController.indexForKey("toggle:pull-status")
              onToggleRequested: root.toggleSection("pull-status")
            }

            Column {
              visible: root.pullStatusShown && root.sectionExpanded("pull-status")
              width: parent.width
              spacing: Style.space(8)
              Text {
                x: Style.space(16)
                width: parent.width - Style.space(32)
                text: root.pullStatusDetail()
                textFormat: Text.PlainText
                wrapMode: Text.WrapAnywhere
                color: root.pullRun && root.pullRun.ok === false ? root.urgentColor : root.dimColor
                font.family: root.contentFontFamily
                font.pixelSize: Style.font.caption
              }
              // dot update's output, followed live while the pull runs.
              OutputView {
                x: Style.space(16)
                width: parent.width - Style.space(32)
                text: root.service && root.service.pullOutput.trim() ? root.service.pullOutput.trim() : (root.service && root.service.pulling ? "Waiting for output…" : "No output")
                followTail: true
                foreground: root.contentForeground
                fontFamily: root.contentFontFamily
              }
              Repeater {
                id: pullStatusRepeater
                model: root.pullStatusRows
                CursorSurface {
                  radius: root.look.rowRadius
                  required property var modelData
                  x: Style.space(8)
                  width: parent.width - Style.space(16)
                  implicitHeight: pullStatusRow.implicitHeight + Style.space(12)
                  hasCursor: root.cursorKey === modelData.key
                  foreground: root.contentForeground
                  accent: root.contentForeground
                  MouseArea { anchors.fill: parent; hoverEnabled: true; cursorShape: Qt.PointingHandCursor; onEntered: filterController.cursorIndex = filterController.indexForKey(modelData.key); onClicked: function(mouse) { root.activateAction(modelData.action, mouse.modifiers) } }
                  Row {
                    id: pullStatusRow
                    anchors.left: parent.left
                    anchors.right: parent.right
                    anchors.verticalCenter: parent.verticalCenter
                    anchors.leftMargin: Style.space(8)
                    anchors.rightMargin: Style.space(8)
                    spacing: Style.space(10)
                    Text { width: Style.space(22); anchors.verticalCenter: parent.verticalCenter; text: modelData.icon; color: root.contentForeground; font.family: root.contentFontFamily; font.pixelSize: Style.font.icon; horizontalAlignment: Text.AlignHCenter }
                    Column {
                      width: Math.max(0, pullStatusRow.width - Style.space(32))
                      spacing: Style.space(2)
                      Text { width: parent.width; text: modelData.primaryText; color: root.contentForeground; font.family: root.contentFontFamily; font.pixelSize: Style.font.body; elide: Text.ElideRight }
                      Text { visible: !!modelData.secondaryText; width: parent.width; text: modelData.secondaryText; textFormat: Text.PlainText; color: root.dimColor; font.family: root.contentFontFamily; font.pixelSize: Style.font.caption; elide: Text.ElideRight }
                    }
                  }
                }
              }
            }
          }

          PanelCard {
            visible: root.contextShown
            look: root.look

            SectionHeading {
              id: contextHeading
              visible: root.contextShown
              icon: ""
              title: [root.workspaceContext?.workspace?.label.trim() || "Current workspace", root.contextSummary()].filter(Boolean).join(" · ")
              foreground: root.contentForeground
              fontFamily: root.contentFontFamily
              refreshable: true
              refreshing: root.service ? root.service.contextRefreshing : false
              hasCursor: root.cursorKey === "action:context-refresh"
              collapsible: root.sectionsCollapsible
              expanded: root.sectionExpanded("context")
              toggleHasCursor: root.cursorKey === "toggle:context"
              onToggleHovered: filterController.cursorIndex = filterController.indexForKey("toggle:context")
              onToggleRequested: root.toggleSection("context")
              onRefreshHovered: filterController.cursorIndex = filterController.indexForKey("action:context-refresh")
              onRefreshRequested: root.activateAction("context-refresh")
            }

            Component {
              id: filesSectionDelegate
              // A section of its own, or part of the workspace's on the overview
              PanelCard {
                id: filesSection
                look: root.look
                required property var modelData
                readonly property alias heading: filesHeading
                readonly property string sectionId: "files:" + modelData.target
                readonly property bool bodyShown: root.view === "overview" || root.sectionExpanded(sectionId)
                readonly property string expandKey: "files:" + modelData.path + "@" + modelData.target + "#" + (modelData.files || []).join("\n")
                readonly property bool expanded: !!root.expandedSections[expandKey]
                readonly property var detail: root.service ? root.service.changeDetail(modelData.path, modelData.target, modelData.files) : null
                readonly property string error: root.service ? root.service.changeDetailError(modelData.path, modelData.target, modelData.files) : ""
                readonly property bool overflowing: filesContent.implicitHeight > root.filesCollapsedHeight
                // On the overview these are the workspace's changes, shown under its heading.
                visible: root.view !== "overview" || root.sectionExpanded("context")
                width: parent ? parent.width : 0
                spacing: Style.space(8)
                SectionHeading {
                  id: filesHeading
                  visible: root.view !== "overview"
                  icon: ""
                  title: modelData.title
                  foreground: root.contentForeground
                  fontFamily: root.contentFontFamily
                  collapsible: root.sectionsCollapsible
                  expanded: filesSection.bodyShown
                  toggleHasCursor: root.cursorKey === "toggle:" + filesSection.sectionId
                  onToggleHovered: filterController.cursorIndex = filterController.indexForKey("toggle:" + filesSection.sectionId)
                  onToggleRequested: root.toggleSection(filesSection.sectionId)
                }
                Item {
                  visible: filesSection.bodyShown
                  x: Style.space(16)
                  width: parent.width - Style.space(32)
                  height: filesSection.overflowing && !filesSection.expanded ? root.filesCollapsedHeight : filesContent.implicitHeight
                  clip: true
                  Column {
                    id: filesContent
                    width: parent.width
                    Text {
                      width: parent.width
                      text: root.changeFilesText(filesSection.detail, filesSection.error, root.view === "overview" ? filesSection.modelData.title : "")
                      textFormat: Text.RichText
                      wrapMode: Text.Wrap
                      color: root.contentForeground
                      font.family: root.contentFontFamily
                      font.pixelSize: Style.font.caption
                    }
                    Repeater {
                      model: filesSection.detail ? filesSection.detail.files.slice(0, 50) : []
                      Row {
                        id: fileRow
                        required property var modelData
                        width: filesContent.width
                        spacing: Style.space(8)
                        Text {
                          id: fileStatus
                          text: String(fileRow.modelData.status).charAt(0)
                          color: root.fileStatusColour(fileRow.modelData)
                          font.family: root.contentFontFamily
                          font.pixelSize: Style.font.caption
                        }
                        Text {
                          width: Math.max(0, fileRow.width - fileStatus.implicitWidth - fileCounts.implicitWidth - fileRow.spacing * 2)
                          text: fileRow.modelData.path
                          textFormat: Text.PlainText
                          elide: Text.ElideMiddle
                          color: root.contentForeground
                          font.family: root.contentFontFamily
                          font.pixelSize: Style.font.caption
                        }
                        Text {
                          id: fileCounts
                          text: root.fileCountsText(fileRow.modelData)
                          textFormat: Text.RichText
                          color: root.contentForeground
                          font.family: root.contentFontFamily
                          font.pixelSize: Style.font.caption
                        }
                      }
                    }
                    Text {
                      visible: !!filesSection.detail && filesSection.detail.files.length > 50
                      text: filesSection.detail ? "…and " + (filesSection.detail.files.length - 50) + " more" : ""
                      color: root.dimColor
                      font.family: root.contentFontFamily
                      font.pixelSize: Style.font.caption
                    }
                  }
                }
                Text {
                  visible: filesSection.bodyShown && filesSection.overflowing
                  x: Style.space(16)
                  text: filesSection.expanded ? "Show less" : "Show more"
                  color: root.dimColor
                  font.family: root.contentFontFamily
                  font.pixelSize: Style.font.caption
                  font.underline: filesToggle.containsMouse
                  MouseArea {
                    id: filesToggle
                    anchors.fill: parent
                    hoverEnabled: true
                    cursorShape: Qt.PointingHandCursor
                    onClicked: root.toggleExpanded(filesSection.expandKey)
                  }
                }
                DiffBody {
                  readonly property string expandKey: "diff:" + filesSection.modelData.path + "@" + filesSection.modelData.target + "#" + (filesSection.modelData.files || []).join("\n")
                  visible: !!filesSection.modelData.withDiff && filesSection.bodyShown && !!filesSection.detail && !!filesSection.detail.preview
                  text: visible ? root.changeDiffText(filesSection.detail) : ""
                  expanded: !!root.expandedSections[expandKey]
                  onToggleRequested: root.toggleExpanded(expandKey)
                }
              }
            }

            Column {
              visible: root.contextRows.length > 0 && root.sectionExpanded("context")
              width: parent.width
              spacing: Style.space(2)
              Repeater {
                id: contextRepeater
                model: root.contextRows
                CursorSurface {
                  radius: root.look.rowRadius
                  required property var modelData
                  visible: !modelData.hidden
                  x: Style.space(8)
                  width: parent.width - Style.space(16)
                  implicitHeight: contextActionRow.implicitHeight + Style.space(12)
                  hasCursor: root.cursorKey === modelData.key
                  foreground: root.contentForeground
                  accent: root.contentForeground
                  MouseArea {
                    anchors.fill: parent
                    hoverEnabled: true
                    cursorShape: Qt.PointingHandCursor
                    onEntered: filterController.cursorIndex = filterController.indexForKey(modelData.key)
                    onClicked: function(mouse) { root.activateEntry(modelData, mouse.modifiers) }
                  }
                  Row {
                    id: contextActionRow
                    anchors.left: parent.left
                    anchors.right: parent.right
                    anchors.verticalCenter: parent.verticalCenter
                    anchors.margins: Style.space(8)
                    anchors.leftMargin: Style.space(modelData.child ? 28 : 8)
                    spacing: Style.space(10)
                    Text { width: Style.space(22); anchors.verticalCenter: parent.verticalCenter; text: modelData.icon; color: root.contentForeground; font.family: root.contentFontFamily; font.pixelSize: Style.font.icon; horizontalAlignment: Text.AlignHCenter }
                    Column {
                      visible: !modelData.quick
                      width: Math.max(0, contextActionRow.width - Style.space(32))
                      spacing: Style.space(2)
                      Text { width: parent.width; text: modelData.primaryText; color: root.contentForeground; font.family: root.contentFontFamily; font.pixelSize: Style.font.body; elide: Text.ElideRight }
                      Text { visible: !!modelData.showSecondary; width: parent.width; text: modelData.secondaryText; textFormat: Text.PlainText; color: root.dimColor; font.family: root.contentFontFamily; font.pixelSize: Style.font.caption; elide: Text.ElideRight }
                    }
                    Text { visible: !!modelData.quick; anchors.verticalCenter: parent.verticalCenter; text: modelData.label || ""; color: root.contentForeground; font.family: root.contentFontFamily; font.pixelSize: Style.font.body }
                    PanelActionButton {
                      radius: height / 2
                      id: contextQuickButton
                      readonly property var entry: modelData.quick || null
                      visible: entry !== null
                      anchors.verticalCenter: parent.verticalCenter
                      width: contextQuickMetrics.width + Style.space(20)
                      iconText: entry ? entry.icon + "  " + entry.chip : ""
                      tooltipText: entry ? entry.primaryText : ""
                      bordered: true
                      fontSize: Style.font.body
                      foreground: root.contentForeground
                      fontFamily: root.contentFontFamily
                      hasCursor: entry !== null && root.cursorKey === entry.key
                      onHovered: function(hovered) { if (hovered) filterController.cursorIndex = filterController.indexForKey(entry.key) }
                      onClicked: root.activateEntry(entry, Qt.NoModifier)
                      TextMetrics { id: contextQuickMetrics; font.family: root.contentFontFamily; font.pixelSize: Style.font.body; text: contextQuickButton.iconText }
                    }
                  }
                  Text { visible: !!modelData.quick; anchors.right: parent.right; anchors.rightMargin: Style.space(16); anchors.verticalCenter: parent.verticalCenter; text: modelData.chevron || ""; color: root.contentForeground; font.family: root.contentFontFamily; font.pixelSize: Style.font.body }
                }
              }
            }

            // The workspace repository's local changes follow its actions.
            Repeater {
              model: root.contextChangeSections
              delegate: filesSectionDelegate
            }
          }

          PanelCard {
            visible: root.actionsShown
            look: root.look

            SectionHeading {
              id: actionsHeading
              visible: root.actionsShown
              title: "Actions"
              icon: ""
              foreground: root.contentForeground
              fontFamily: root.contentFontFamily
              collapsible: root.sectionsCollapsible
              expanded: root.sectionExpanded("actions")
              toggleHasCursor: root.cursorKey === "toggle:actions"
              onToggleHovered: filterController.cursorIndex = filterController.indexForKey("toggle:actions")
              onToggleRequested: root.toggleSection("actions")
            }

            Column {
              visible: root.view !== "overview" && root.sectionExpanded("actions")
              width: parent.width
              spacing: Style.space(2)
              Repeater {
                id: actionRepeater
                model: root.filteredActions
                CursorSurface {
                  radius: root.look.rowRadius
                  required property int index
                  required property var modelData
                  visible: !modelData.hidden
                  x: Style.space(8)
                  width: parent.width - Style.space(16)
                  implicitHeight: actionRow.implicitHeight + Style.space(12)
                  hasCursor: filterController.cursorIndex === filterController.indexForKey(modelData.key)
                  foreground: root.contentForeground
                  accent: root.contentForeground
                  MouseArea { anchors.fill: parent; hoverEnabled: true; cursorShape: Qt.PointingHandCursor; onEntered: filterController.cursorIndex = filterController.indexForKey(modelData.key); onClicked: function(mouse) { root.activateAction(modelData.action, mouse.modifiers) } }
                  Row {
                    id: actionRow
                    anchors.left: parent.left
                    anchors.right: parent.right
                    anchors.verticalCenter: parent.verticalCenter
                    anchors.leftMargin: Style.space(modelData.child ? 28 : 8)
                    anchors.rightMargin: Style.space(8)
                    spacing: Style.space(10)
                    Text { width: Style.space(22); anchors.verticalCenter: parent.verticalCenter; text: modelData.icon; color: root.contentForeground; font.family: root.contentFontFamily; font.pixelSize: Style.font.icon; horizontalAlignment: Text.AlignHCenter }
                    Column {
                      visible: !modelData.quick
                      width: Math.max(0, actionRow.width - Style.space(32))
                      spacing: Style.space(2)
                      Text { width: parent.width; text: modelData.primaryText; color: root.contentForeground; font.family: root.contentFontFamily; font.pixelSize: Style.font.body; elide: Text.ElideRight }
                      Text { visible: !!modelData.secondaryText; width: parent.width; text: modelData.secondaryText; textFormat: Text.PlainText; color: root.dimColor; font.family: root.contentFontFamily; font.pixelSize: Style.font.caption; elide: Text.ElideRight }
                    }
                    Text { visible: !!modelData.quick; anchors.verticalCenter: parent.verticalCenter; text: modelData.label || ""; color: root.contentForeground; font.family: root.contentFontFamily; font.pixelSize: Style.font.body }
                    PanelActionButton {
                      radius: height / 2
                      id: actionQuickButton
                      readonly property var entry: modelData.quick || null
                      visible: entry !== null
                      anchors.verticalCenter: parent.verticalCenter
                      width: actionQuickMetrics.width + Style.space(20)
                      iconText: entry ? entry.icon + "  " + entry.chip : ""
                      tooltipText: entry ? entry.primaryText : ""
                      bordered: true
                      fontSize: Style.font.body
                      foreground: root.contentForeground
                      fontFamily: root.contentFontFamily
                      hasCursor: entry !== null && root.cursorKey === entry.key
                      onHovered: function(hovered) { if (hovered) filterController.cursorIndex = filterController.indexForKey(entry.key) }
                      onClicked: root.activateEntry(entry, Qt.NoModifier)
                      TextMetrics { id: actionQuickMetrics; font.family: root.contentFontFamily; font.pixelSize: Style.font.body; text: actionQuickButton.iconText }
                    }
                  }
                  Text { visible: !!modelData.quick; anchors.right: parent.right; anchors.rightMargin: Style.space(16); anchors.verticalCenter: parent.verticalCenter; text: modelData.chevron || ""; color: root.contentForeground; font.family: root.contentFontFamily; font.pixelSize: Style.font.body }
                }
              }
            }
          }

          // Each change section lists its files then its diff, after the actions.
          Repeater {
            id: filesRepeater
            model: root.changeSections.map(function(section) { return Object.assign({ withDiff: true }, section) })
            delegate: filesSectionDelegate
          }

          Text {
            visible: root.view === "agent" && root.service && root.service.agentLaunchError !== ""
            width: parent.width
            text: root.service ? root.service.agentLaunchError : ""
            textFormat: Text.PlainText
            wrapMode: Text.Wrap
            color: root.contentForeground
            font.family: root.contentFontFamily
            font.pixelSize: Style.font.caption
          }

          PanelCard {
            visible: root.repositoriesShown
            look: root.look

            SectionHeading {
              id: repositoriesHeading
              visible: root.repositoriesShown
              title: "Repositories · " + root.repoSummary(root.filteredRepos)
              icon: ""
              foreground: root.contentForeground
              fontFamily: root.contentFontFamily
              refreshable: true
              refreshing: root.service ? root.service.repositoriesBusy : false
              hasCursor: root.cursorKey === "action:repositories-refresh"
              collapsible: root.sectionsCollapsible
              expanded: root.sectionExpanded("repositories")
              toggleHasCursor: root.cursorKey === "toggle:repositories"
              onToggleHovered: filterController.cursorIndex = filterController.indexForKey("toggle:repositories")
              onToggleRequested: root.toggleSection("repositories")
              onRefreshHovered: filterController.cursorIndex = filterController.indexForKey("action:repositories-refresh")
              onRefreshRequested: root.activateAction("repositories-refresh")
              trailingControl: Component {
                PanelActionButton {
                  radius: height / 2
                  visible: root.view === "overview" || root.view === "changed"
                  enabled: root.service !== null && !root.service.pulling && root.service.pullableRepos.length > 0
                  iconText: ""
                  tooltipText: root.service && root.service.pulling ? "Pulling repositories" : "Pull incoming repository changes"
                  foreground: root.contentForeground
                  fontFamily: root.contentFontFamily
                  hasCursor: root.cursorKey === "action:pull-changed"
                  onHovered: function(hovered) { if (hovered) filterController.cursorIndex = filterController.indexForKey("action:pull-changed") }
                  onClicked: root.activateAction("pull-changed")
                }
              }
            }

            Column {
              visible: root.sectionExpanded("repositories")
              width: parent.width
              spacing: Style.space(2)
              Repeater {
                id: repoRepeater
                model: root.filteredRepos
                CursorSurface {
                  radius: root.look.rowRadius
                  required property int index
                  required property var modelData
                  x: Style.space(8)
                  width: parent.width - Style.space(16)
                  implicitHeight: repoColumn.implicitHeight + Style.space(12)
                  hasCursor: filterController.cursorIndex === filterController.indexForKey(modelData.key)
                  foreground: root.contentForeground
                  accent: root.contentForeground
                  Column {
                    id: repoColumn
                    anchors.left: parent.left
                    anchors.right: parent.right
                    anchors.verticalCenter: parent.verticalCenter
                    anchors.leftMargin: Style.space(8)
                    anchors.rightMargin: Style.space(8)
                    spacing: Style.space(2)
                    Text { width: parent.width; text: (modelData.value.locked === true ? "󰌾 " : "") + String(modelData.value.name || ""); color: root.contentForeground; font.family: root.contentFontFamily; font.pixelSize: Style.font.body; elide: Text.ElideRight }
                    Text { width: parent.width; text: root.repoDetail(modelData.value); color: root.dimColor; font.family: root.contentFontFamily; font.pixelSize: Style.font.caption; elide: Text.ElideRight }
                  }
                   MouseArea { anchors.fill: parent; hoverEnabled: true; cursorShape: Qt.PointingHandCursor; onEntered: filterController.cursorIndex = filterController.indexForKey(modelData.key); onClicked: root.showRepoActions(modelData.value) }
                }
              }
            }

            Text {
              visible: !filterController.filterText && (root.view === "overview" || root.view === "changed" || root.view === "other") && root.sectionExpanded("repositories") && root.filteredRepos.length === 0 && root.service && (root.service.panelError !== "" || !root.service.panelLoaded)
              width: parent.width
              text: root.service && root.service.panelError !== "" ? root.service.panelError : "Loading repositories"
              color: root.dimColor
              font.family: root.contentFontFamily
              font.pixelSize: Style.font.body
              horizontalAlignment: Text.AlignHCenter
            }

            Column {
              visible: root.view === "overview" && root.sectionExpanded("repositories")
              width: parent.width
              spacing: Style.space(2)
              Repeater {
                id: overviewActionRepeater
                model: root.filteredActions
                Column {
                  required property int index
                  required property var modelData
                  width: parent.width
                  spacing: Style.space(8)

                  CursorSurface {
                    radius: root.look.rowRadius
                    x: Style.space(8)
                    width: parent.width - Style.space(16)
                    implicitHeight: overviewActionRow.implicitHeight + Style.space(12)
                    hasCursor: filterController.cursorIndex === filterController.indexForKey(modelData.key)
                    foreground: root.contentForeground
                    accent: root.contentForeground
                    Row {
                      id: overviewActionRow
                      anchors.left: parent.left
                      anchors.right: parent.right
                      anchors.verticalCenter: parent.verticalCenter
                      anchors.leftMargin: Style.space(8)
                      anchors.rightMargin: Style.space(8)
                      spacing: Style.space(10)
                      Text { width: Style.space(22); text: modelData.icon; color: root.contentForeground; font.family: root.contentFontFamily; font.pixelSize: Style.font.icon; horizontalAlignment: Text.AlignHCenter }
                      Text { width: Math.max(0, overviewActionRow.width - Style.space(32)); text: modelData.primaryText; color: root.contentForeground; font.family: root.contentFontFamily; font.pixelSize: Style.font.body; elide: Text.ElideRight }
                    }
                    MouseArea { anchors.fill: parent; hoverEnabled: true; cursorShape: Qt.PointingHandCursor; onEntered: filterController.cursorIndex = filterController.indexForKey(modelData.key); onClicked: function(mouse) { root.activateAction(modelData.action, mouse.modifiers) } }
                  }
                }
              }
            }
          }

          PanelCard {
            visible: root.logShown
            look: root.look

            SectionHeading {
              id: logHeading
              visible: root.logShown
              title: (root.logRepoMode ? "Commits" : "Recent commits") + " · " + root.logHeadingCount()
              icon: ""
              foreground: root.contentForeground
              fontFamily: root.contentFontFamily
              refreshable: true
              refreshing: root.service ? root.service.logBusy : false
              hasCursor: root.cursorKey === "action:log-refresh"
              collapsible: root.sectionsCollapsible
              expanded: root.sectionExpanded("log")
              toggleHasCursor: root.cursorKey === "toggle:log"
              onToggleHovered: filterController.cursorIndex = filterController.indexForKey("toggle:log")
              onToggleRequested: root.toggleSection("log")
              onRefreshHovered: filterController.cursorIndex = filterController.indexForKey("action:log-refresh")
              onRefreshRequested: root.activateAction("log-refresh")
            }

            Text {
              readonly property string status: root.logStatus()
              visible: root.logShown && !filterController.filterText && root.sectionExpanded("log") && status !== ""
              width: parent.width
              text: status
              textFormat: Text.PlainText
              wrapMode: Text.WrapAnywhere
              color: root.dimColor
              font.family: root.contentFontFamily
              font.pixelSize: Style.font.caption
            }

            Column {
              visible: ["overview", "repo", "commits"].indexOf(root.view) >= 0 && root.sectionExpanded("log")
              width: parent.width
              spacing: Style.space(2)
              Repeater {
                id: logRepeater
                model: root.filteredLogRows
                CursorSurface {
                  radius: root.look.rowRadius
                  required property var modelData
                  x: Style.space(8)
                  width: parent.width - Style.space(16)
                  implicitHeight: logRow.implicitHeight + Style.space(12)
                  hasCursor: root.cursorKey === modelData.key
                  foreground: root.contentForeground
                  accent: root.contentForeground
                  Row {
                    id: logRow
                    anchors.left: parent.left
                    anchors.right: parent.right
                    anchors.verticalCenter: parent.verticalCenter
                    anchors.margins: Style.space(8)
                    spacing: Style.space(10)
                    Text { width: Style.space(22); text: modelData.icon; color: root.contentForeground; font.family: root.contentFontFamily; font.pixelSize: Style.font.icon; horizontalAlignment: Text.AlignHCenter }
                    Column {
                      width: Math.max(0, logRow.width - Style.space(32))
                      spacing: Style.space(2)
                      Text { width: parent.width; text: modelData.primaryText; textFormat: Text.PlainText; color: root.contentForeground; font.family: root.contentFontFamily; font.pixelSize: Style.font.body; elide: Text.ElideRight }
                      Text { visible: text !== ""; width: parent.width; text: modelData.secondaryText; textFormat: Text.PlainText; color: root.dimColor; font.family: root.contentFontFamily; font.pixelSize: Style.font.caption; elide: Text.ElideRight }
                    }
                  }
                  MouseArea {
                    anchors.fill: parent
                    hoverEnabled: true
                    cursorShape: Qt.PointingHandCursor
                    onEntered: filterController.cursorIndex = filterController.indexForKey(modelData.key)
                    onClicked: function(mouse) { root.activateEntry(modelData, mouse.modifiers) }
                  }
                }
              }
            }
          }

          Text {
            visible: filterController.filterText && filterController.count === 0
            width: parent.width
            text: "No matches for “" + filterController.filterText + "”"
            color: root.dimColor
            font.family: root.contentFontFamily
            font.pixelSize: Style.font.body
            horizontalAlignment: Text.AlignHCenter
          }
        }
      }
    }
  }
}
