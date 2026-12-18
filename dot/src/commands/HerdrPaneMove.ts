import { Cause, Effect, Schema } from "effect";
import { herdrAppDo, herdrAppList } from "../lib/hc.js";
import { formatCause } from "../lib/schema.js";

/** Split placement for a moved pane. */
export type HerdrPaneMoveSplit = "auto" | "right" | "down";

/** Parsed pane-move options. */
export interface HerdrPaneMoveOptions {
  /** Pane ID or terminal address to move; defaults to the focused pane. */
  readonly pane?: string;
  /** Destination direction (`left`, `right`, `up`, `down`) or target pane ID. */
  readonly to?: string;
  /** Unused legacy option retained for CLI compatibility. */
  readonly workspace?: string;
  /** Target pane ID in the same tab to swap with. */
  readonly target?: string;
  /** Split direction. */
  readonly split?: HerdrPaneMoveSplit;
  /** Leave focus where it is. */
  readonly noFocus: boolean;
  /** Print the move result as JSON. */
  readonly json: boolean;
}

/** Domain error raised when a pane cannot be swapped or moved. */
export class HerdrPaneMoveError extends Schema.TaggedError<HerdrPaneMoveError>()(
  "HerdrPaneMoveError",
  {
    message: Schema.String,
    exitCode: Schema.Union([Schema.Literal(1), Schema.Literal(2)]),
  },
) {}

const DIRECTIONS = new Set(["left", "right", "up", "down"]);

/** Swap panes within the active tab through `herdr-app do pane.swap`. */
export const herdrPaneMove = Effect.fn("herdrPaneMove")(
  function* (options: HerdrPaneMoveOptions) {
    const { spaces } = yield* herdrAppList();
    const activeSpace = spaces.find((space) => space.active);
    const activeTab = activeSpace?.tabs.find((tab) => tab.active);

    const resolvePane = (value: string | undefined): string | undefined => {
      if (!value) return undefined;

      for (const space of spaces) {
        for (const tab of space.tabs) {
          const hit = tab.terminals.find(
            (term) =>
              term.pane === value ||
              term.terminal === value ||
              term.name === value,
          );

          if (hit) return hit.pane;
        }
      }

      return value;
    };

    const sourcePane = resolvePane(options.pane);
    const targetPane = resolvePane(options.target);

    if (targetPane) {
      yield* herdrAppDo("pane.swap", {
        pane: sourcePane,
        target: targetPane,
      });

      process.stdout.write(
        options.json
          ? `${JSON.stringify({ pane: sourcePane ?? null, target: targetPane })}\n`
          : `Swapped pane with ${targetPane}\n`,
      );

      return;
    }

    const direction =
      options.to && DIRECTIONS.has(options.to.toLowerCase())
        ? options.to.toLowerCase()
        : options.split && options.split !== "auto"
          ? options.split
          : undefined;

    if (!direction) {
      return yield* new HerdrPaneMoveError({
        message: `Pass --target <pane> or --to left|right|up|down${activeTab ? ` (active tab: ${activeTab.name})` : ""}`,
        exitCode: 2,
      });
    }

    yield* herdrAppDo("pane.swap", { pane: sourcePane, direction });

    process.stdout.write(
      options.json
        ? `${JSON.stringify({ pane: sourcePane ?? null, direction })}\n`
        : `Swapped pane ${direction}\n`,
    );
  },
  Effect.catchCause((cause) => {
    const error = Cause.squash(cause);

    return Effect.sync(() => {
      process.stderr.write(
        `${error instanceof HerdrPaneMoveError ? error.message : formatCause(error)}\n`,
      );
      process.exitCode =
        error instanceof HerdrPaneMoveError ? error.exitCode : 1;
    });
  }),
  Effect.asVoid,
);
