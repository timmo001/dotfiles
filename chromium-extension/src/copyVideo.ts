/**
 * Asks Site Defluffer where the video is in the tabs `dot overlay copy` shows,
 * and passes it on to dot, which crops the copy to it. Nothing is asked while
 * nothing is copied.
 */
import { cropInWindow, type VideoView } from "./copiedCrop";
import { type ActiveTab, type CopiedPage, tabFor } from "./copiedTab";

export interface CopiedWindow extends CopiedPage {
  readonly address: string;
}

/** What dot says is copied, and Site Defluffer's ID on this machine. */
export interface CopiedWindows {
  readonly copied?: readonly CopiedWindow[];
  readonly defluffer?: string;
}

interface Watched {
  tab: number;
  view: VideoView | null;
  /** What dot was last told, so it only hears changes. */
  told: string;
}

interface Report {
  readonly tab: number;
  readonly video: VideoView | null;
}

// Keeps Site Defluffer's worker awake, and reconnects a page that reloaded
const PING_MS = 20_000;

const watched = new Map<string, Watched>();

let activeTabs: () => Promise<readonly ActiveTab[]>;
let copied: readonly CopiedWindow[] = [];
let defluffer: string | undefined;
let host: chrome.runtime.Port | undefined;
let link: chrome.runtime.Port | undefined;
let timer: ReturnType<typeof setInterval> | undefined;
let applying = Promise.resolve();

/** One change at a time, so an older one can't finish last. */
function queue(change: () => Promise<void>): void {
  applying = applying
    .then(change)
    .catch(() => console.error("Couldn't find the copy's video."));
}

async function tell(address: string): Promise<void> {
  const window = watched.get(address);

  if (!window) return;

  let video: VideoView | null = null;

  if (window.view) {
    const tab = await chrome.tabs.get(window.tab);
    const frame = await chrome.windows.get(tab.windowId);

    video = cropInWindow(
      window.view,
      { width: frame.width ?? 1, height: frame.height ?? 1 },
      { width: tab.width ?? 0, height: tab.height ?? 0 },
    );
  }

  const next = JSON.stringify(video);

  if (next === window.told) return;
  window.told = next;
  host?.postMessage({ type: "video", address, video });
}

function unlink(): void {
  link?.disconnect();
  link = undefined;
}

function heard({ tab, video }: Report): void {
  for (const [address, window] of watched) {
    if (window.tab !== tab) continue;

    window.view = video;
    queue(() => tell(address));
  }
}

function ask(): void {
  const tabs = [...watched.values()].map((window) => window.tab);

  if (!defluffer || tabs.length === 0) return unlink();

  if (!link) {
    link = chrome.runtime.connect(defluffer, { name: "copy" });
    link.onMessage.addListener(heard);
    link.onDisconnect.addListener(() => {
      // Not installed, or reloaded; the next ping tries again
      console.debug(chrome.runtime.lastError?.message);
      link = undefined;

      for (const [address, window] of watched) {
        window.view = null;
        queue(() => tell(address));
      }
    });
  }

  link.postMessage({ tabs });
}

/** The tab in front in each copied window, and no other. */
async function resolve(): Promise<void> {
  const tabs = await activeTabs();

  for (const [address, window] of watched) {
    if (copied.some((page) => page.address === address)) continue;

    window.view = null;
    await tell(address);
    watched.delete(address);
  }

  for (const page of copied) {
    const window = watched.get(page.address);
    const before = tabs.find((tab) => tab.id === window?.tab);

    // You may be in the copied window, so a focused one counts here
    const found =
      before &&
      (tabFor(page, [{ ...before, focused: false }]) !== undefined ||
        (before.width === page.width && before.height <= page.height))
        ? before.id
        : tabFor(
            page,
            tabs.map((tab) => ({ ...tab, focused: false })),
          );

    if (window && window.tab === found) continue;

    if (window) {
      window.view = null;
      await tell(page.address);
      watched.delete(page.address);
    }

    if (found !== undefined)
      watched.set(page.address, { tab: found, view: null, told: "null" });
  }

  ask();
}

function refresh(): void {
  if (copied.length > 0) queue(resolve);
}

export function followVideo(
  port: chrome.runtime.Port | undefined,
  message: CopiedWindows,
): void {
  host = port;
  copied = message.copied ?? [];
  defluffer = message.defluffer ?? defluffer;

  if (copied.length > 0) timer ??= setInterval(refresh, PING_MS);
  else {
    clearInterval(timer);
    timer = undefined;
  }

  queue(resolve);
}

export function watchCopiedVideos(
  tabs: () => Promise<readonly ActiveTab[]>,
): void {
  activeTabs = tabs;
  chrome.tabs.onActivated.addListener(refresh);
  chrome.tabs.onUpdated.addListener((_tab, change) => {
    if (change.status === "complete") refresh();
  });
  chrome.windows.onBoundsChanged.addListener(() => {
    for (const address of watched.keys()) queue(() => tell(address));
  });
}
