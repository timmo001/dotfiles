/**
 * What `dot overlay copy` opens or shows, worked out from what Hyprland and
 * the browser report. Nothing here touches the machine.
 */
import { isHiddenOutput } from "../commands/AgentScreen.js";

/** A rectangle, in logical pixels or in fractions of another one. */
export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/** The part of a picture that shows all of it. */
export const WHOLE: Rect = { x: 0, y: 0, w: 1, h: 1 };

/** The one thing being copied. */
export type CopyTarget =
  | { readonly kind: "window"; readonly address: string }
  | { readonly kind: "workspace"; readonly id: number };

/** Hyprland gives a named workspace, such as the media screen's, no id. */
export interface CopyWorkspace {
  readonly id?: number;
  readonly name?: string;
}

/** A window, as `hyprctl -j clients` reports it. */
export interface CopyClient {
  readonly address: string;
  readonly class: string;
  readonly pid: number;
  readonly title: string;
  readonly mapped: boolean;
  readonly hidden: boolean;
  readonly floating: boolean;
  readonly pinned: boolean;
  readonly fullscreen: number;
  readonly focusHistoryID: number;
  readonly monitor: number;
  readonly workspace: CopyWorkspace;
  readonly at: readonly [number, number];
  readonly size: readonly [number, number];
}

/** A monitor, as `hyprctl -j monitors` reports it. */
export interface CopyMonitor {
  readonly id: number;
  readonly name: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly scale: number;
  readonly transform: number;
  readonly focused: boolean;
  /** Left, top, right and bottom, as bars reserve them. */
  readonly reserved: readonly number[];
  readonly activeWorkspace: CopyWorkspace;
  readonly specialWorkspace: CopyWorkspace;
}

/** Where the media screen's view goes, from its saved layout and theme. */
export interface CopyLayout {
  readonly place: string;
  /** Width as a percentage of the monitor's, for a 16:9 picture. */
  readonly size: number;
  readonly opacity: number;
  readonly padding: number;
  /** The monitor the media screen is pinned to, or `""` to follow focus. */
  readonly pinned: string;
}

/** A browser window the dot links extension mutes or crops to. */
export interface CopyPage {
  readonly address: string;
  readonly title: string;
  readonly width: number;
  readonly height: number;
}

/** The video in a copied window, as the dot links extension reports it. */
export interface CopyVideo {
  /** The part of the window to show, in fractions of the window. */
  readonly crop: Rect;
  /** Where that part sits in the whole video, in fractions of the video. */
  readonly part: Rect;
}

/** One window of the copy. */
export interface CopyPiece {
  readonly address: string;
  /** Where it sits in the copy, in fractions of the copy. */
  readonly rect: Rect;
  /** The part of the window to show, in fractions of the window. */
  readonly crop: Rect;
}

/** The copy as it should be now. */
export interface CopyPlan {
  /** Whether it shows: only while no monitor shows the original. */
  readonly shown: boolean;
  /** The monitor the original is on, which has to redraw for the copy to move. */
  readonly source: string;
  /** The monitor the copy shows on. */
  readonly screen: string;
  /** The copy's place on that monitor, from its top left. */
  readonly box: Rect;
  readonly windows: readonly CopyPiece[];
}

const BROWSER =
  /^(chromium|google-chrome|brave|microsoft-edge|chrome-|msedge-)/i;

/** Whether a window belongs to a Chromium browser. */
export const isBrowser = (windowClass: string) => BROWSER.test(windowClass);

const logicalSize = (monitor: CopyMonitor) => {
  const turned = monitor.transform % 2 === 1;

  return {
    w: (turned ? monitor.height : monitor.width) / monitor.scale,
    h: (turned ? monitor.width : monitor.height) / monitor.scale,
  };
};

/** The windows a target covers, the lowest first. */
export const copiedClients = <T extends CopyClient>(
  target: CopyTarget,
  clients: readonly T[],
): readonly T[] =>
  clients
    .filter(
      (client) =>
        client.mapped &&
        (target.kind === "window"
          ? client.address === target.address
          : client.workspace.id === target.id && !client.hidden),
    )
    .toSorted(
      (a, b) =>
        Number(a.fullscreen > 0) - Number(b.fullscreen > 0) ||
        Number(a.floating) - Number(b.floating) ||
        b.focusHistoryID - a.focusHistoryID,
    );

const overlaps = (a: Rect, b: Rect) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

const GAP = 12;

/**
 * The copy's place on a monitor: the media screen's corner and size, keeping
 * about the same area whatever shape the picture is, moved clear of the media
 * screen's own views.
 */
export const copyBox = (
  monitor: CopyMonitor,
  layout: CopyLayout,
  aspect: number,
  taken: readonly Rect[],
): Rect => {
  const screen = logicalSize(monitor);
  const [left = 0, top = 0, right = 0, bottom = 0] = monitor.reserved;

  const area = {
    x: left + layout.padding,
    y: top + layout.padding,
    w: Math.max(1, screen.w - left - right - layout.padding * 2),
    h: Math.max(1, screen.h - top - bottom - layout.padding * 2),
  };

  let w = (screen.w * layout.size * Math.sqrt(9 / 16 / aspect)) / 100;
  const fit = Math.min(1, area.w / w, area.h / (w * aspect));
  w = Math.max(1, Math.round(w * fit));
  const h = Math.max(1, Math.round(w * aspect));

  const x = layout.place.endsWith("left")
    ? area.x
    : layout.place.endsWith("right")
      ? area.x + area.w - w
      : area.x + (area.w - w) / 2;

  const y = layout.place.startsWith("top")
    ? area.y
    : layout.place.startsWith("bottom")
      ? area.y + area.h - h
      : area.y + (area.h - h) / 2;

  const box = { x: Math.round(x), y: Math.round(y), w, h };

  // A view covering most of the monitor leaves nowhere to go
  const views = taken.filter(
    (view) => view.w * view.h < screen.w * screen.h * 0.6,
  );

  const clear = (rect: Rect) =>
    rect.x >= 0 &&
    rect.y >= 0 &&
    rect.x + rect.w <= screen.w &&
    rect.y + rect.h <= screen.h &&
    !views.some((view) => overlaps(rect, view));

  if (clear(box)) return box;

  const stacked = views.flatMap((view) => [
    { ...box, y: Math.round(view.y - GAP - h) },
    { ...box, y: Math.round(view.y + view.h + GAP) },
    { ...box, x: Math.round(view.x + view.w + GAP) },
    { ...box, x: Math.round(view.x - GAP - w) },
  ]);

  return stacked.find(clear) ?? box;
};

/**
 * The copy as it should be now, or undefined once there is nothing to copy:
 * the window closed, or the workspace has none left.
 *
 * @param taken - The media screen's views, by monitor name, from its monitor's top left.
 * @param videos - The video in a window, by address; all of the window shows without one.
 */
export const planCopy = (
  target: CopyTarget,
  clients: readonly CopyClient[],
  monitors: readonly CopyMonitor[],
  layout: CopyLayout,
  taken: ReadonlyMap<string, readonly Rect[]> = new Map(),
  videos: ReadonlyMap<string, CopyVideo> = new Map(),
): CopyPlan | undefined => {
  const copied = copiedClients(target, clients);
  const first = copied[0];

  if (!first) return undefined;

  const real = monitors.filter((monitor) => !isHiddenOutput(monitor.name));

  const source =
    monitors.find((monitor) => monitor.id === first.monitor) ?? real[0];

  const screen =
    real.find((monitor) => monitor.name === layout.pinned) ??
    real.find((monitor) => monitor.focused) ??
    real[0];

  if (!source || !screen) return undefined;

  const workspaceKey = ({ id, name }: CopyWorkspace) => id ?? name;

  const visible =
    target.kind === "window"
      ? isShown(first, monitors)
      : real.some((monitor) =>
          [monitor.activeWorkspace, monitor.specialWorkspace]
            .map(workspaceKey)
            .includes(workspaceKey(first.workspace)),
        );

  const whole = logicalSize(source);

  const frame =
    target.kind === "window"
      ? { x: first.at[0], y: first.at[1], w: first.size[0], h: first.size[1] }
      : { x: source.x, y: source.y, ...whole };

  // The whole video, in its window's pixels
  const heightPerWidth = ({ crop, part }: CopyVideo, { size }: CopyClient) =>
    ((crop.h / part.h) * size[1]) / ((crop.w / part.w) * size[0]);

  const only = target.kind === "window" ? videos.get(first.address) : undefined;

  const aspect = only
    ? heightPerWidth(only, first)
    : Math.max(1, frame.h) / Math.max(1, frame.w);

  const piece = (client: CopyClient): CopyPiece => {
    const video = videos.get(client.address);
    const { address } = client;

    if (target.kind === "window")
      return {
        address,
        rect: video?.part ?? WHOLE,
        crop: video?.crop ?? WHOLE,
      };

    const [width, height] = client.size;
    let [x, y] = client.at;
    let [w, h] = client.size;
    let part = WHOLE;

    // The video alone, in the middle of its window's place
    if (video) {
      w = Math.min(width, height / heightPerWidth(video, client));
      h = w * heightPerWidth(video, client);
      x += (width - w) / 2;
      y += (height - h) / 2;
      part = video.part;
    }

    return {
      address,
      rect: {
        x: (x - frame.x + part.x * w) / frame.w,
        y: (y - frame.y + part.y * h) / frame.h,
        w: (part.w * w) / frame.w,
        h: (part.h * h) / frame.h,
      },
      crop: video?.crop ?? WHOLE,
    };
  };

  return {
    shown: !visible,
    source: source.name,
    screen: screen.name,
    box: copyBox(screen, layout, aspect, taken.get(screen.name) ?? []),
    windows: copied.map(piece),
  };
};

/** The copied browser windows, for the dot links extension to mute and crop to. */
export const copiedPages = (
  copied: readonly CopyClient[],
): readonly CopyPage[] =>
  copied.flatMap(({ address, class: kind, title, size: [width, height] }) =>
    isBrowser(kind) ? [{ address, title, width, height }] : [],
  );

/** A tab, as the Relaunch As App extension records it. */
export interface BrowserTab {
  readonly title: string;
  readonly url: string;
  readonly active: boolean;
}

/** What browsers add after a tab's title to name its window. */
const BROWSER_NAMES = ["Chromium", "Google Chrome", "Brave", "Microsoft Edge"];

/**
 * The address of the page a browser window shows, from the tab whose title
 * names it, or nothing when no tab does or two different pages could be it.
 * Web apps are named by their title alone.
 */
export const pageAddress = (
  window: Pick<CopyClient, "class" | "title">,
  tabs: readonly BrowserTab[],
): string | undefined => {
  const names = tabs.filter(
    ({ title, url }) =>
      title !== "" &&
      /^(https?|file):/i.test(url) &&
      (window.title === title ||
        (window.title.startsWith(`${title} - `) &&
          BROWSER_NAMES.some((name) => window.title.endsWith(` - ${name}`)))),
  );

  // The fullest title, as one tab's can be the start of another's
  const longest = Math.max(0, ...names.map(({ title }) => title.length));
  let found = names.filter(({ title }) => title.length === longest);

  // A web app's class names the site it was opened on
  const site = found.filter(
    ({ url }) =>
      URL.canParse(url) &&
      window.class.startsWith(`chrome-${new URL(url).hostname}__`),
  );

  if (site.length > 0) found = site;

  const only = (list: readonly BrowserTab[]) =>
    new Set(list.map(({ url }) => url)).size === 1 ? list[0]?.url : undefined;

  return only(found) ?? only(found.filter(({ active }) => active));
};

/** What mpv is given for a page, and where in it to start, in seconds. */
export interface PlayerAddress {
  readonly target: string;
  readonly start?: number;
}

/**
 * What to give mpv for a page's address, and where to start: a YouTube video
 * without the playlist it was opened in, from `position` seconds when known.
 * Any other address is opened as it is.
 */
export const playerAddress = (
  address: string,
  position: number | undefined,
): PlayerAddress => {
  if (!URL.canParse(address)) return { target: address };

  const url = new URL(address);
  const host = url.hostname.replace(/^(www|m|music)\./, "");

  const video =
    (host === "youtube.com" &&
      ((url.pathname === "/watch" && url.searchParams.has("v")) ||
        url.pathname.startsWith("/shorts/"))) ||
    (host === "youtu.be" && url.pathname.length > 1);

  if (!video) return { target: address };

  // mpv would play the whole playlist from its first video
  for (const name of ["list", "index", "start_radio"])
    url.searchParams.delete(name);

  if (position === undefined) return { target: url.href };

  // The address's own time would take over from the one given mpv
  url.searchParams.delete("t");

  return { target: url.href, start: position };
};

/**
 * Whether a monitor of yours shows a window's workspace, or the window itself
 * pinned there.
 */
export const isShown = (
  window: CopyClient,
  monitors: readonly CopyMonitor[],
): boolean => {
  const key = ({ id, name }: CopyWorkspace) => id ?? name;

  return monitors.some(
    (monitor) =>
      !isHiddenOutput(monitor.name) &&
      ([monitor.activeWorkspace, monitor.specialWorkspace]
        .map(key)
        .includes(key(window.workspace)) ||
        // A pinned window shows on every workspace of its monitor
        (window.pinned && monitor.id === window.monitor)),
  );
};
