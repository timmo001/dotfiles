/** A browser window `dot overlay copy` shows, to mute while it does. */
export interface CopiedPage {
  readonly title: string;
  readonly width: number;
  readonly height: number;
}

/** A window's active tab. */
export interface ActiveTab {
  readonly id: number;
  readonly title: string;
  readonly width: number;
  readonly height: number;
  readonly focused: boolean;
}

const BROWSER_NAMES = ["Chromium", "Google Chrome", "Brave", "Microsoft Edge"];

/**
 * The one tab in a copied window, or undefined when none or several could be
 * it: muting a window you're listening to is worse than not muting at all.
 * A window's title is its tab's, with the browser's name after it unless it's
 * a web app. A copied window is off your desk, so never the focused one.
 */
export function tabFor(
  page: CopiedPage,
  tabs: readonly ActiveTab[],
): number | undefined {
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
