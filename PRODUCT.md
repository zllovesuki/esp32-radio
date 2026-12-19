# Product

## Audience and purpose

Pocket Radio is a hands-on exhibit for people exploring ESP32-S3 and Cloudflare
Realtime SFU. Visitors can listen, watch the board's spectrum and telemetry,
and take turns controlling its LED and playback from a phone or desktop.
A viewer with the password can also dial in when the host has a phone line.
Developers can inspect how the signals travel and reproduce the project.

## Tone and presentation

Keep the language approachable, concise, and curious. Let the board's behavior
provide the playfulness. The diagram connects the board and its tasks to the
SFU and working audio, spectrum, and control panels. Explanations open beside
the selected part. Avoid promotional slogans and decorative browser mockups.

## Following a signal

On desktop, show a complete signal path from the illustrated board through
Cloudflare to the player in the first screen. On phones, put listening and
dial-in first. Draw the three board-to-SFU paths with an endpoint for every
visible connector. Telephone audio branches from the same music publication.

Show board availability separately from the visitor’s connection. Keep
connection errors near the affected action. The board’s reported LED color
and command confirmation belong beside the controls, even when the drawing
has scrolled out of view.

## Product constraints

Show measured hardware state and distinguish unavailable readings from zero.
Core task names describe assignments; CPU meters show each core's sampled busy
percentage. Do not imply that every stream has a separate core or WebRTC
connection. Make shared LED/playback changes distinct from personal volume and mute.

Support phones, keyboard navigation, reduced motion, and readable controls.
Use text or shape as well as color for signal types and connection state.
Visitors can explore the diagram while the board is offline. Signing in is
enough to see dial-in details. Starting browser audio and taking control are
independent choices. Multiple callers can listen at once.
