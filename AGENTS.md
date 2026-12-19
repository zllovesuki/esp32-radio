# Project guidance

Start with README.md for the exhibit, docs/getting-started.md for commands
and docs/architecture.md for cross-component behavior. Firmware-specific
ownership rules are in firmware/AGENTS.md and firmware/docs/ffi.md.
The active web application and its frontend/backend conventions are in
worker/README.md and worker/AGENTS.md.

Keep public documentation generic and focused on current behavior, architecture,
and developer workflows. Omit personal usernames and deployment hosts.
Use ERRATA.md for integration issues, workarounds and retirement conditions.
Keep detailed measurements, validation logs, research diaries and session history
in ignored artifacts/. Do not duplicate those records across guides.

Experiments must be explicit, reproducible and separate from the default firmware.
Selected historical experiments are versioned under archive/ with their own
guidance. Other local prototypes live in ignored experiments/. Downloaded SDKs
and reference checkouts live in ignored .tools/. Maintained builds and CI must
not depend on either archive or experiment source. Keep supported tests and
synthetic fixtures in version control.
Preserve the working radio and its private credentials, music and original flash
backup. Describe hardware interruptions before flashing or resetting the board.
