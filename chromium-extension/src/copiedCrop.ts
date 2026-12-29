/** A rectangle in fractions of another one. */
export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/** A video, as Site Defluffer reports it in a tab. */
export interface VideoView {
  /** The part of the picture in view. */
  readonly crop: Rect;
  /** Where that part sits in the whole picture. */
  readonly part: Rect;
}

interface Size {
  readonly width: number;
  readonly height: number;
}

/**
 * A crop of a tab's page as a crop of its whole window. Toolbars are taken to
 * be above the page and anything beside it on the right, as Chromium has them.
 */
export function cropInWindow(
  { crop, part }: VideoView,
  window: Size,
  tab: Size,
): VideoView {
  const wide = Math.min(1, tab.width / window.width);
  const tall = Math.min(1, tab.height / window.height);

  return {
    part,
    crop: {
      x: crop.x * wide,
      y: 1 - tall + crop.y * tall,
      w: crop.w * wide,
      h: crop.h * tall,
    },
  };
}
