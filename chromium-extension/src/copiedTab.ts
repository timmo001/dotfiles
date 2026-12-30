/** A browser window `dot overlay copy` names, to mute. */
export interface CopiedPage {
  readonly title: string;
  readonly width: number;
  readonly height: number;
  /** The copy's own address, sent when no other tab can have it. */
  readonly url?: string;
}

/** A window's active tab. */
export interface ActiveTab {
  readonly id: number;
  readonly url: string;
  readonly title: string;
  readonly width: number;
  readonly height: number;
  readonly focused: boolean;
}

const BROWSER_NAMES = ["Chromium", "Google Chrome", "Brave", "Microsoft Edge"];

/**
 * The mark dot puts in a copy's address, which the page keeps however it
 * reorders or adds to the rest.
 */
function mark(address: string): string | null {
  return URL.canParse(address)
    ? new URL(address).searchParams.get("dot-copy")
    : null;
}

/**
 * The one tab in a copied window, or undefined when none or several could be
 * it: muting a window you're listening to is worse than not muting at all.
 * The mark in a copy's address names it outright. Without one, a window's title
 * is its tab's, with the browser's name after it unless it's a web app, and a
 * copied window is off your desk, so never the focused one.
 */
export function tabFor(
  page: CopiedPage,
  tabs: readonly ActiveTab[],
): number | undefined {
  const { url } = page;

  if (url !== undefined) {
    const wanted = mark(url);

    // Any page can carry a mark, so only one of the copy's own origin counts
    const own = tabs.filter(
      (tab) =>
        !!wanted &&
        mark(tab.url) === wanted &&
        new URL(tab.url).origin === new URL(url).origin,
    );

    return own.length === 1 ? own[0]?.id : undefined;
  }

  let found = tabs.filter(
    (tab) =>
      !tab.focused &&
      (page.title === tab.title ||
        BROWSER_NAMES.some((name) => page.title === `${tab.title} - ${name}`)),
  );

  if (found.length > 1)
    found = found.filter(
      (tab) => tab.width === page.width && tab.height === page.height,
    );

  return found.length === 1 ? found[0]?.id : undefined;
}
