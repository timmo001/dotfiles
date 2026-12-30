/** A tab can close before a call naming it lands, which is nothing to report. */
export const isClosedTab = (cause: unknown): boolean =>
  cause instanceof Error && cause.message.startsWith("No tab with id:");
