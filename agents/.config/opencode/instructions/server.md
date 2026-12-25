# Server Instructions

This machine is Station, an always-on server and TV games console, usually reached over SSH. These override the global instructions here.

- Plannotator is on, with this machine's own Inbox. The "Desktop:" rules for the Plannotator Inbox, reviews, checklists and the `change-review-handoff` skill apply here too. The other "Desktop:" rules (pkexec, Omarchy and the browser) still don't.
- Files in `/tmp/opencode/` are deleted here after 12 hours without changes, not a day. Put anything needed for longer, such as overnight, in `~/.cache/agent-scratch/`.
- Nothing here opens a browser. A plan or review prints its address, which opens from the person's devices over Tailscale: put that address in the Inbox message that asks for the decision.
