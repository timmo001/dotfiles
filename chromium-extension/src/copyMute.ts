/**
 * Mutes the tabs dot names, which is a page `dot overlay copy` opened, until
 * you unmute it. Chromium records which extension muted a tab, so only tabs
 * muted here are ever unmuted, a tab you muted stays muted, and nothing needs
 * storing: whatever ends this, the next start gives the sound back.
 */
import { isClosedTab } from "./closedTab";
import { type ActiveTab, type CopiedPage, tabFor } from "./copiedTab";
import { HOST_NAME } from "./dot";

let port: chrome.runtime.Port | undefined;
let wanted: readonly CopiedPage[] = [];
let applying = Promise.resolve();

const isOurs = (tab: chrome.tabs.Tab) =>
  tab.mutedInfo?.muted === true &&
  tab.mutedInfo.extensionId === chrome.runtime.id;

async function activeTabs(): Promise<readonly ActiveTab[]> {
  const windows = await chrome.windows.getAll({ populate: true });

  return windows.flatMap((window) =>
    (window.tabs ?? [])
      .filter((tab) => tab.active && tab.id !== undefined)
      .map((tab) => ({
        id: tab.id ?? 0,
        url: tab.url || tab.pendingUrl || "",
        title: tab.title ?? "",
        width: window.width ?? 0,
        height: window.height ?? 0,
        focused: window.focused,
      })),
  );
}

async function mute(): Promise<void> {
  const tabs = await activeTabs();
  const all = await chrome.tabs.query({});
  const muted = new Set(all.filter(isOurs).map((tab) => tab.id));
  const keep = new Set(wanted.map((page) => tabFor(page, tabs)));

  for (const tab of all) {
    if (tab.id === undefined) continue;

    try {
      if (muted.has(tab.id) && !keep.has(tab.id))
        await chrome.tabs.update(tab.id, { muted: false });
      else if (keep.has(tab.id) && !tab.mutedInfo?.muted)
        await chrome.tabs.update(tab.id, { muted: true });
    } catch (error: unknown) {
      // The other tabs still need their change
      if (!isClosedTab(error)) throw error;
    }
  }
}

/** One change at a time, so a mute can't overtake the unmute after it. */
function apply(pages: readonly CopiedPage[]): void {
  wanted = pages;
  applying = applying
    .then(mute)
    .catch(() => console.error("Couldn't mute the copy."));
}

/** Keeps a port to dot open; it is what says which tabs to mute. */
function listen(): void {
  if (port) return;

  port = chrome.runtime.connectNative(HOST_NAME);
  port.onMessage.addListener((message: { pages?: readonly CopiedPage[] }) => {
    apply(message.pages ?? []);
  });
  port.onDisconnect.addListener(() => {
    // Read, so Chromium doesn't report a machine without dot as an error
    console.debug(chrome.runtime.lastError?.message);
    port = undefined;
    apply([]);
  });
  port.postMessage({ type: "listen" });
}

export function muteCopiedTabs(): void {
  apply([]);
  listen();
  chrome.runtime.onStartup.addListener(listen);
  // Picks it up again after the port drops, such as when dot is replaced
  chrome.windows.onFocusChanged.addListener(listen);
}
