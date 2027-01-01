---
name: dot-overlays
description: Show something to the user on the media screen (dot overlay), a screen of its own drawn in a corner of their monitor, without taking their focus. Use when asked to play a video or stream, show a camera, a file, a page or preview you built, or an app "on the overlay", "on the media screen" or "in the corner", and when an agent screen task needs the user to step in (dot agent screen flag).
license: Apache-2.0
compatibility: Requires the dot CLI on an Omarchy machine with the timmo.agent-screen shell plugin and the OVERLAY output from hypr/monitors.lua.
---

# Overlays

The media screen belongs to the user. Put things on it when they ask to see
them, or when the task is to show them something, not to watch your own work;
browse sessions have their own agent screens (`browser-access`).

## Show Something

Use the `dot` Code Mode tools, or the same `dot overlay` commands in the shell:

- `overlay_open` with `target`: a link or a file. YouTube links and video, audio
  and picture files play in mpv. A Twitch channel or video opens in Twitch's
  pop-out player in your own browser, so signed in. Anything else, such as an
  `http://localhost` preview or an HTML file you wrote, opens as a web app.
- `overlay_camera` with a Kestrel `camera` id, such as `reolink-front-door/1`.
  A camera already showing comes to the front instead of opening again.
- `overlay_app` with `command` and `args` for any other app.

Each lands without taking focus, fills the media screen and shows it if it was
hidden, and prints the window's address. Keep that address: it's how you
close it. Pass `maximised: true` only when the app needs its own bar and gaps.

A page you build and serve has to stay up while it shows; run the server in
the background (`pitchfork-dev-servers`) rather than in the foreground of the
tool call.

## Tidy Up

- `overlay_status` lists every window there and who opened it (`by`, your
  session ID).
- `overlay_close` with `window` closes one window. Close only the ones you
  opened, once the user is done with them or asks; leave theirs and other
  sessions' alone. The media screen turns off by itself when its last window
  closes.
- `overlay_view` and `overlay_place` change how and where it shows. Use them
  only when the user asks: they're the user's layout. `hidden` hides
  everything there without closing it; closing removes your window. The `tile`
  view is a window of the shell's, titled Media screen, which stays where they
  put it: leave it there.

Leave `dot overlay move`, `toggle`, `size`, `opacity` and `padding`, and
`dot agent screen take`, to the user: they act on the user's focused window,
pointer or settings.

## Ask The User To Step In

When your browse window on an agent screen needs the user (a sign-in, 2FA,
anything only they can do), run `agent_screen_flag` with a short `message`
saying what to do. Their view of your desk grows, stops dodging the pointer
and gets an accent border, the bar icon lights up, and a notification tells
them Super + Ctrl + S takes it over. Taking it over clears the flag; run
`agent_screen_unflag` if you no longer need them before they get there.
