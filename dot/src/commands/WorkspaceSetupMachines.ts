/**
 * What `dot workspace setup` opens on each machine. The engine that carries it
 * out is in `WorkspaceSetup.ts`.
 */

/** Explicit workspace setup layout, bypassing work-time detection. */
export type WorkspaceSetupMode = "work" | "normal";

/** Regexes a window has to satisfy, every one given. */
export interface WindowMatch {
  /** Matches class, initialClass, title or initialTitle. */
  readonly any?: string;
  /** Matches class or initialClass. */
  readonly class?: string;
  /** Matches none of the four. */
  readonly not?: string;
}

/** A window a layout opens or reuses. */
export interface LayoutWindow {
  /** Hyprland tag that marks the window chosen for it. */
  readonly tag: string;
  /** Name shown when it has to be closed first or didn't open. */
  readonly name: string;
  readonly match: WindowMatch;
  /** What a window with the tag still has to match; `match` without it. */
  readonly tagged?: WindowMatch;
  /** Run to open it. */
  readonly command: string;
  /**
   * `command` gets Upkeep's dashboard as `--app`, and its app window class also
   * matches. Skipped when there's no address.
   */
  readonly dashboard?: boolean;
  /** Pitchfork daemon to start before any window opens. */
  readonly daemon?: string;
  /** Take the window focused at start, when its class matches this. */
  readonly preferFocused?: string;
}

/** Puts `window` to the right of or below `of`, in the order listed. */
export interface Split {
  readonly window: LayoutWindow;
  readonly side: "right" | "below";
  readonly of: LayoutWindow;
  /** Also preselected before the window opens. */
  readonly onOpen?: boolean;
}

/**
 * Pixels, or a share of the logical width of the window's monitor, keeping the
 * height the layout gave it.
 */
export type Size =
  | { readonly width: number; readonly height: number }
  | { readonly share: number };

export interface Workspace {
  readonly id: number;
  /** Name while this mode is on; other modes restore the default name. */
  readonly name?: string;
  /** In the order they're lifted off to be split again. */
  readonly windows: readonly LayoutWindow[];
  readonly splits?: readonly Split[];
  /** In the order they're set. */
  readonly sizes?: readonly (readonly [LayoutWindow, Size])[];
  /** Tags cleared before the windows open. */
  readonly untag?: readonly string[];
  /** Any other tiled window here has to be closed first. */
  readonly allows?: readonly LayoutWindow[];
  /** The first window stays put and the others are split from it. */
  readonly keepsFirst?: boolean;
  /** Set the sizes even when a window is missing. */
  readonly sizesAnyway?: boolean;
}

export interface Mode {
  readonly id: WorkspaceSetupMode;
  /** Word for the mode in progress messages. */
  readonly label?: string;
  /** Programs this mode needs on top of the machine's. */
  readonly requires?: readonly string[];
  /** Windows that have to be closed first, wherever they are. */
  readonly closeFirst?: readonly LayoutWindow[];
  readonly workspaces: readonly [Workspace, ...Workspace[]];
  /** Workspace shown at the end. */
  readonly show: number;
}

export interface Machine {
  readonly name: string;
  /** Programs every mode needs, besides `hyprctl`. */
  readonly requires: readonly string[];
  /**
   * The window focused at start isn't picked for a layout window, and gets
   * focus again after the first workspace.
   */
  readonly keepsFocusedWindow?: boolean;
  /**
   * Only change what isn't already as listed: windows in place aren't moved,
   * floating ones are tiled, and one that didn't open is notified.
   */
  readonly onlyFixes?: boolean;
  /** The first one runs outside work time. */
  readonly modes: readonly [Mode, ...Mode[]];
}

export const TAG_PREFIX = "wssetup-";

export const TAGS = {
  slack: `${TAG_PREFIX}ws1-slack`,
  discord: `${TAG_PREFIX}ws1-discord`,
  browser: `${TAG_PREFIX}ws1-browser-main`,
  plannotator: `${TAG_PREFIX}ws1-plannotator`,
  workspace2Terminal: `${TAG_PREFIX}ws2-term`,
  upkeep: `${TAG_PREFIX}ws2-upkeep`,
  workspace2Cursor: `${TAG_PREFIX}ws2-cursor`,
  workBrowser: `${TAG_PREFIX}ws3-browser`,
} as const;

const CHROMIUM =
  'uwsm app -- chromium --new-window --ozone-platform=wayland --profile-directory="Default" --force-device-scale-factor=0.8';

// Chrome takes its window class from whichever launch starts it, so every
// work Chrome launch passes --class, including app windows.
const WORK_CHROME =
  "uwsm app -- google-chrome-stable --new-window --ozone-platform=wayland --force-device-scale-factor=0.8 --profile-directory=Profile\\ 1 --user-data-dir=$HOME/.config/google-chrome-work --class=work-browser";

// The Inbox's web app window from dot plannotator inbox, by its title, which
// the Inbox prefixes with an unread count such as "(1) ".
const INBOX_TITLE = "Plannotator Inbox$";

const INBOX: LayoutWindow = {
  tag: TAGS.plannotator,
  name: "Plannotator",
  match: { any: INBOX_TITLE },
  command: "dot plannotator inbox",
  // Before the Inbox window, so it finds pitchfork's Inbox running rather
  // than starting one of its own.
  daemon: "plannotator/server",
};

// Upkeep's dashboard as a Chromium web app, whose class starts with `chrome-`
// and whose title is "Upkeep". Titles change, so a tagged app window stays it.
const UPKEEP: LayoutWindow = {
  tag: TAGS.upkeep,
  name: "Upkeep",
  match: { any: "^Upkeep$", class: "^chrome-", not: INBOX_TITLE },
  tagged: { class: "^chrome-", not: INBOX_TITLE },
  command: CHROMIUM,
  dashboard: true,
};

const SLACK: LayoutWindow = {
  tag: TAGS.slack,
  name: "Slack",
  match: { any: "^chrome-app\\.slack\\.com__client" },
  command: `${WORK_CHROME} --app=https://app.slack.com/client`,
};

const DISCORD: LayoutWindow = {
  tag: TAGS.discord,
  name: "Discord",
  match: { any: "^discord$" },
  command: "uwsm app -- launch-discord",
};

const BROWSER: LayoutWindow = {
  tag: TAGS.browser,
  name: "Chromium",
  match: { any: "^chromium$" },
  command: CHROMIUM,
  preferFocused: "^chromium$",
};

const HERDR: LayoutWindow = {
  tag: TAGS.workspace2Terminal,
  name: "Herdr",
  match: { any: "^herdr-app$" },
  command: "uwsm app -- herdr-app",
};

const WORK_BROWSER: LayoutWindow = {
  tag: TAGS.workBrowser,
  name: "the work browser",
  match: { any: "^(work-browser|google-chrome)$" },
  command: WORK_CHROME,
};

/** Windows a close-first message can name, the first match winning. */
export const NAMED_WINDOWS: readonly LayoutWindow[] = [
  SLACK,
  DISCORD,
  WORK_BROWSER,
  HERDR,
  {
    tag: "",
    name: "Ghostty",
    match: { any: "^com\\.mitchellh\\.ghostty$" },
    command: "",
  },
  INBOX,
  UPKEEP,
  BROWSER,
];

// The laptop's Chromium app windows keep their class while titles change.
const LAPTOP_INBOX: LayoutWindow = {
  ...INBOX,
  match: { class: "^chrome-localhost__-Default$" },
};

// Upkeep is installed as a web app on the laptop.
const LAPTOP_UPKEEP_APP = "chrome-glmboeniabffcndcnfkbfnoldgndingl-Default";

const LAPTOP_UPKEEP: LayoutWindow = {
  tag: UPKEEP.tag,
  name: UPKEEP.name,
  match: { class: `^${LAPTOP_UPKEEP_APP}$` },
  command: `uwsm app -- ${LAPTOP_UPKEEP_APP}.desktop`,
};

// Herdr on the left half of workspace 2 and Upkeep on the right half.
const DESKTOP_WORKSPACE_2: Workspace = {
  id: 2,
  windows: [HERDR, UPKEEP],
  splits: [{ window: UPKEEP, side: "right", of: HERDR }],
  // Half of the 2400-wide main monitor, leaving Upkeep the other half.
  // Resizing Upkeep itself moves the wrong edge.
  sizes: [[HERDR, { width: 1200, height: 1326 }]],
  untag: [TAGS.workspace2Cursor],
  keepsFirst: true,
};

const DESKTOP: Machine = {
  name: "desktop",
  requires: ["uwsm", "chromium", "herdr-app"],
  keepsFocusedWindow: true,
  modes: [
    {
      id: "normal",
      label: "non-work",
      closeFirst: [SLACK, DISCORD, WORK_BROWSER],
      workspaces: [
        {
          id: 1,
          windows: [BROWSER, INBOX],
          splits: [{ window: INBOX, side: "below", of: BROWSER }],
          sizes: [[INBOX, { width: 1348, height: 850 }]],
          untag: [TAGS.slack, TAGS.discord],
          allows: [HERDR, BROWSER, INBOX, UPKEEP],
          sizesAnyway: true,
        },
        DESKTOP_WORKSPACE_2,
      ],
      show: 2,
    },
    {
      id: "work",
      label: "work",
      requires: ["google-chrome-stable"],
      workspaces: [
        {
          id: 1,
          name: "Comms",
          windows: [SLACK, DISCORD, BROWSER, INBOX],
          splits: [
            { window: BROWSER, side: "below", of: SLACK },
            { window: INBOX, side: "below", of: BROWSER, onOpen: true },
            { window: DISCORD, side: "right", of: SLACK, onOpen: true },
          ],
          sizes: [
            [SLACK, { width: 671, height: 660 }],
            [DISCORD, { width: 671, height: 660 }],
            [BROWSER, { width: 1348, height: 850 }],
            [INBOX, { width: 1348, height: 850 }],
          ],
          allows: [HERDR, BROWSER, INBOX, UPKEEP, SLACK, DISCORD, WORK_BROWSER],
          sizesAnyway: true,
        },
        DESKTOP_WORKSPACE_2,
        { id: 3, name: "Work Browser", windows: [WORK_BROWSER] },
      ],
      show: 2,
    },
  ],
};

const LAPTOP: Machine = {
  name: "laptop",
  requires: ["uwsm"],
  onlyFixes: true,
  modes: [
    {
      id: "normal",
      workspaces: [
        {
          id: 2,
          windows: [LAPTOP_INBOX, LAPTOP_UPKEEP],
          splits: [{ window: LAPTOP_UPKEEP, side: "right", of: LAPTOP_INBOX }],
          sizes: [[LAPTOP_INBOX, { share: 0.57 }]],
        },
      ],
      show: 2,
    },
  ],
};

/** The layouts for an `OMARCHY_HOST`; unknown or unset is the desktop. */
export function machineFor(host: string | undefined): Machine {
  return host === "laptop" ? LAPTOP : DESKTOP;
}
