/**
 * What `dot overlay copy` opens, worked out from what Hyprland and the browser
 * report. Nothing here touches the machine.
 */
import { isHiddenOutput } from "../commands/AgentScreen.js";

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
  readonly pinned: boolean;
  readonly fullscreen: number;
  readonly focusHistoryID: number;
  readonly monitor: number;
  readonly workspace: CopyWorkspace;
  readonly size: readonly [number, number];
}

/** A monitor, as `hyprctl -j monitors` reports it. */
export interface CopyMonitor {
  readonly id: number;
  readonly name: string;
  readonly activeWorkspace: CopyWorkspace;
  readonly specialWorkspace: CopyWorkspace;
}

/** A browser window the dot links extension mutes. */
export interface CopyPage {
  readonly address: string;
  readonly title: string;
  readonly width: number;
  readonly height: number;
  /** The address dot opened the copy at, when it marked it with one. */
  readonly url?: string;
}

const BROWSER =
  /^(chromium|google-chrome|brave|microsoft-edge|chrome-|msedge-)/i;

/** Whether a window belongs to a Chromium browser. */
export const isBrowser = (windowClass: string) => BROWSER.test(windowClass);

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
