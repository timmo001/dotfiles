/** `dot overlay copy` must crop to the video alone, and keep its shape. */
import { gen, property } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/bun";
import { expect } from "bun:test";
import { join } from "node:path";
import {
  type CopyClient,
  type CopyMonitor,
  planCopy,
  type Rect,
} from "../../src/lib/overlayCopy.js";

interface Extension {
  readonly cropInWindow: (
    video: { crop: Rect; part: Rect },
    window: { width: number; height: number },
    tab: { width: number; height: number },
  ) => { crop: Rect; part: Rect };
}

// The extension's own mapping, loaded by path as it sits outside this package
const { cropInWindow }: Extension = await import(
  join(import.meta.dir, "../../../chromium-extension/src/copiedCrop.ts")
);

const workspace = { id: 1, name: "1" };

const monitor: CopyMonitor = {
  id: 0,
  name: "eDP-1",
  x: 0,
  y: 0,
  width: 2880,
  height: 1800,
  scale: 2,
  transform: 0,
  focused: true,
  reserved: [0, 0, 0, 0],
  activeWorkspace: { id: 2, name: "2" },
  specialWorkspace: { id: 0, name: "" },
};

const layout = {
  place: "bottom-right",
  size: 30,
  opacity: 1,
  padding: 10,
  pinned: "",
};

const size = gen.int({ min: 300, max: 1400 });

// A player in a page, partly out of view or not
const scene = gen.record({
  width: size,
  height: size,
  toolbar: gen.int({ min: 0, max: 120 }),
  left: gen.int({ min: 0, max: 40 }),
  top: gen.int({ min: 0, max: 40 }),
  wide: gen.int({ min: 40, max: 60 }),
  tall: gen.int({ min: 40, max: 60 }),
  hidden: gen.int({ min: 0, max: 40 }),
});

propTest(
  "a copy shows only the video, in its own shape",
  property(scene, (s) => {
    const tab = { width: s.width, height: s.height - s.toolbar };
    const shown = 1 - s.hidden / 100;

    const video = cropInWindow(
      {
        crop: {
          x: s.left / 100,
          y: s.top / 100,
          w: s.wide / 100,
          h: (s.tall / 100) * shown,
        },
        part: { x: 0, y: 1 - shown, w: 1, h: shown },
      },
      { width: s.width, height: s.height },
      tab,
    );

    // The crop lands on the same pixels, below the toolbar
    expect(video.crop.x * s.width).toBeCloseTo((s.left / 100) * tab.width, 6);
    expect(video.crop.y * s.height).toBeCloseTo(
      s.toolbar + (s.top / 100) * tab.height,
      6,
    );
    expect(video.crop.w * s.width).toBeCloseTo((s.wide / 100) * tab.width, 6);

    const wanted = ((s.tall / 100) * tab.height) / ((s.wide / 100) * tab.width);

    const client: CopyClient = {
      address: "0x1",
      class: "chromium",
      pid: 1,
      title: "",
      mapped: true,
      hidden: false,
      floating: false,
      pinned: false,
      fullscreen: 0,
      focusHistoryID: 0,
      monitor: 0,
      workspace,
      at: [100, 50],
      size: [s.width, s.height],
    };

    for (const target of [
      { kind: "window", address: "0x1" },
      { kind: "workspace", id: 1 },
    ] as const) {
      const plan = planCopy(
        target,
        [client],
        [monitor],
        layout,
        new Map(),
        new Map([["0x1", video]]),
      );

      const piece = plan?.windows[0];

      if (!plan || !piece) throw new Error("nothing copied");

      // In the pixels it's drawn at, the part shown isn't stretched
      const { box } = plan;

      const frame =
        target.kind === "window"
          ? box
          : { w: box.w, h: box.w * (monitor.height / monitor.width) };

      const drawn = (piece.rect.h * frame.h) / (piece.rect.w * frame.w);
      const real = (video.crop.h * s.height) / (video.crop.w * s.width);

      expect(drawn / real).toBeCloseTo(1, 1);
      expect(piece.crop).toEqual(video.crop);

      // A window copy is the video's shape, bars and toolbar gone
      if (target.kind === "window")
        expect(box.h / box.w / wanted).toBeCloseTo(1, 1);
    }
  }),
);
