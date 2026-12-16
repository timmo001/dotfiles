---
name: dot-session-queue
description: Move an OpenCode 2 session to another machine through Upkeep's Move, with dot session send, queue and cancel. Use when the user asks to send, park, queue or move this session (or another one) to another machine, the laptop, the desktop or Station, asks what moves are waiting for a machine, or wants a waiting move cancelled.
license: Apache-2.0
compatibility: Requires the dot CLI and the upkeep CLI with $UPKEEP_SERVER and $UPKEEP_ADMIN_TOKEN.
---

# Session Moves

`dot session` runs Upkeep's Move, the same as **Move to another machine** in
Upkeep's dashboard. A move takes the session and everything under it on its
machine (its workers there and every subagent), stops a running turn, carries
the checkouts' uncommitted changes and unpushed commits into fresh worktrees at
the same commit, and sends the copy a handoff so it carries on by itself. The
original is archived once the copy has landed. Nobody picks it up by hand.

## Send A Session

1. Only send when the user asks. Pick the machine they name and run
   `dot session send --to <machine> --json` (the `dot` Code Mode `session_send`
   tool takes `sessionId` and `to`). `dot session queue --json` lists the
   machines in `targets`.
2. To send this session, leave the ID out: it uses `$OPENCODE_SESSION_ID`,
   which OpenCode sets for its shell and Code Mode tools, then the session
   Herdr reports for your own pane (`dot session current` prints the one it
   would pick). Never ask the user for the ID and never guess it from the
   directory or the latest session. To send another session, pass the ID the
   user gives or the one Herdr reports for that pane (`agent_session.value`
   from the `herdr` Code Mode namespace's agent get, or
   `herdr agent get <pane-id>`).
3. Moving your own session stops your turn as it starts, so say what is
   happening in the Inbox first, then send it last. Nothing after it runs.
   The copy on the other machine gets a handoff and carries on from there.
4. A subagent can't move on its own: send its parent.

## List And Cancel

- The `dot` Code Mode namespace's `session_queue` tool, or
  `dot session queue --json`, lists the moves going on (`moving`, `waiting`
  for a machine that's off, or `landed` with only archiving the original
  left) and the machines to move to.
- `session_cancel` (`dot session cancel <move-id>...`) drops a move that's
  waiting for its machine, leaving the originals where they are. Cancel only
  moves the user asked about or that you started by mistake. One that has
  started landing finishes.

## When It Fails

- The error is Upkeep's reason, such as "It's already on Station" or
  "Desktop is offline, so its sessions can't move until it's back". Report it
  rather than retrying in a loop.
- "upkeep isn't installed" or a missing `$UPKEEP_SERVER` or
  `$UPKEEP_ADMIN_TOKEN`: this machine can't reach Upkeep, so the user moves
  it from the dashboard instead.
