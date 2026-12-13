/**
 * @file Boxed tables for CLI output, measured without ANSI codes and fitted
 * to the terminal by shortening the columns allowed to shrink.
 */
import { Predicate } from "effect";
import type { Styler } from "./ansi.js";

/** A table cell: plain text, coloured by `paint` after it has been fitted. */
export interface Cell {
  /** Plain text, measured and truncated before painting. */
  readonly text: string;
  /** Colour applied to the fitted text. */
  readonly paint?: (text: string) => string;
}

/** A table column. */
export interface Column {
  /** Header text; the header row shows when any column has one. */
  readonly header?: string;
  /** Text alignment within the column, left by default. */
  readonly align?: "left" | "right";
  /** Whether the column may shrink, truncating its cells, to fit the width. */
  readonly flex?: boolean;
}

/** A table row. */
export interface Row {
  /**
   * The group the row belongs to, shown in a leading column on the group's
   * first row only, with a rule between groups.
   */
  readonly group?: string;
  /** Draw a rule above this row. */
  readonly rule?: boolean;
  /** One cell per column. */
  readonly cells: readonly (Cell | string)[];
}

/** Options for {@link renderTable}. */
export interface TableOptions {
  /** Text set into the top border. */
  readonly title?: Cell | string;
  /** Header of the leading group column, when rows have groups. */
  readonly groupHeader?: string;
  /** The columns after the group column. */
  readonly columns: readonly Column[];
  /** The rows, in order. */
  readonly rows: readonly Row[];
  /** Styler for borders, headers and the title. */
  readonly style: Styler;
  /** Widest the table may be; defaults to the terminal less the log indent. */
  readonly width?: number;
}

/** Narrowest a flexible column shrinks to. */
const MIN_FLEX_WIDTH = 8;

const ELLIPSIS = "…";

const cellOf = (cell: Cell | string): Cell =>
  Predicate.isString(cell) ? { text: cell } : cell;

/** Display width of plain text, ignoring ANSI codes. */
const widthOf = (text: string) => Bun.stringWidth(text);

/** Cut `text` to `width` columns, ending in `…` when anything was cut. */
export function truncate(text: string, width: number): string {
  if (widthOf(text) <= width) return text;

  if (width <= 0) return "";

  const characters = Array.from(text);

  while (characters.length > 0 && widthOf(characters.join("")) > width - 1)
    characters.pop();

  return `${characters.join("").trimEnd()}${ELLIPSIS}`;
}

/** The width tables fit by default: the terminal less `OutputLog.info`'s indent. */
export const tableWidth = () => (process.stdout.columns ?? 80) - 2;

/** The lines of a boxed table, fitted to the width. Empty without rows. */
export function renderTable(opts: TableOptions): string[] {
  const { style, rows } = opts;

  if (rows.length === 0) return [];

  const grouped = rows.some((row) => row.group !== undefined);

  const columns: readonly Column[] = grouped
    ? [{ header: opts.groupHeader ?? "" }, ...opts.columns]
    : opts.columns;

  const groupSizes = new Map<string | undefined, number>();

  for (const row of rows)
    groupSizes.set(row.group, (groupSizes.get(row.group) ?? 0) + 1);

  const body = rows.map((row, index) => {
    const previous = rows[index - 1];
    const firstOfGroup = previous === undefined || previous.group !== row.group;
    const cells = row.cells.map(cellOf);

    // Rules only frame groups of several rows, so one-line groups stay compact.
    const groupRule =
      grouped &&
      firstOfGroup &&
      ((groupSizes.get(row.group) ?? 0) > 1 ||
        (groupSizes.get(previous?.group) ?? 0) > 1);

    return {
      rule: index > 0 && (row.rule === true || groupRule),
      cells: grouped
        ? [{ text: firstOfGroup ? (row.group ?? "") : "" }, ...cells]
        : cells,
    };
  });

  const headed = columns.some((column) => column.header);

  const widths = columns.map((column, index) =>
    Math.max(
      headed ? widthOf(column.header ?? "") : 0,
      ...body.map((row) => widthOf(row.cells[index]?.text ?? "")),
    ),
  );

  const limit = opts.width ?? tableWidth();
  const total = () => widths.reduce((sum, width) => sum + width + 3, 1);

  while (total() > limit) {
    let widest = -1;

    for (const [index, column] of columns.entries()) {
      const width = widths[index] ?? 0;

      if (
        column.flex &&
        width > MIN_FLEX_WIDTH &&
        (widest < 0 || width > (widths[widest] ?? 0))
      )
        widest = index;
    }

    if (widest < 0) break;

    widths[widest] = (widths[widest] ?? 0) - 1;
  }

  const rule = (left: string, join: string, right: string) =>
    style.dim(
      `${left}${widths.map((width) => "─".repeat(width + 2)).join(join)}${right}`,
    );

  const bar = style.dim("│");

  const line = (cells: readonly Cell[], header = false) =>
    `${bar}${widths
      .map((width, index) => {
        const cell = cells[index] ?? { text: "" };
        const text = truncate(cell.text, width);
        const pad = " ".repeat(width - widthOf(text));

        const painted = header
          ? style.label(text)
          : (cell.paint ?? String)(text);

        return ` ${columns[index]?.align === "right" ? `${pad}${painted}` : `${painted}${pad}`} `;
      })
      .join(bar)}${bar}`;

  const top = () => {
    const border = rule("╭", "┬", "╮");

    if (opts.title === undefined) return border;

    const title = cellOf(opts.title);
    const plain = `╭${widths.map((width) => "─".repeat(width + 2)).join("┬")}╮`;
    const text = truncate(title.text, total() - 6);

    // Too narrow for any of the title: a gap with nothing in it would also
    // push the corner off the end.
    if (text === "") return border;

    const start = 4 + widthOf(text);

    return `${style.dim("╭─ ")}${(title.paint ?? style.label)(text)}${style.dim(` ${Array.from(plain).slice(start).join("")}`)}`;
  };

  return [
    top(),
    ...(headed
      ? [
          line(
            columns.map((column) => ({ text: column.header ?? "" })),
            true,
          ),
          rule("├", "┼", "┤"),
        ]
      : []),
    ...body.flatMap((row) => [
      ...(row.rule ? [rule("├", "┼", "┤")] : []),
      line(row.cells),
    ]),
    rule("╰", "┴", "╯"),
  ];
}
