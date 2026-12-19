# How Pocket Radio works

The ESP32-S3 plays a playlist from flash, even when nobody is listening.
It sends one copy of the stream over Wi-Fi to Cloudflare Realtime. The
selective forwarding unit (SFU) sends a copy to each listener. Joining halfway
through a song puts you at the board's current position.

[View the signal path](signal-path.svg) · [Set up a radio](getting-started.md) ·
[Firmware guide](../firmware/README.md) · [Worker guide](../worker/README.md)

## How does the board stream music?

When you [prepare the playlist](getting-started.md#change-the-playlist), your
computer encodes the music into 48 kHz stereo Opus packets. Each holds
20 ms of audio. At boot the board validates the catalog and builds an
index of packet offsets. A 32 KiB cache lets it read from a 16 MiB partition
without loading whole songs into RAM.

Every 20 ms the [radio task](../firmware/crates/esp32-radio/src/radio.rs)
hands one encoded packet to str0m's RTP writer. The writer takes ownership of
a copy, adds transport headers and protects the packet with SRTP. If the radio
falls behind, it skips expired packets to stay on schedule.

Song position and transport time can move independently. **Pause track** holds the
song position and sends encoded silence. **Next track** preserves the pause
state. **Restart** plays from the beginning of the current song. Throughout
these changes, the RTP clock keeps running and listeners stay connected.

## How does WebRTC fit on the board?

[The transport crate](../firmware/crates/radio-webrtc/src/) uses str0m, a
Rust WebRTC library. The crate supplies the clock and a nonblocking IPv4 UDP
socket. One task on core 0 feeds packets and timer events to str0m, then drains
its output until the next timeout. The same task schedules music and handles
commands. A separate task handles blocking HTTPS requests.

The board keeps the peer on the heap, favors external PSRAM for large
allocations and bounds the work queued for each task. ESP-IDF supplies Wi-Fi,
the scheduler and hardware crypto operations. The board generates a fresh
certificate after joining Wi-Fi and synchronizing time. Its network must
allow outbound UDP to the SFU. Listeners can be on other networks.

## Where does the spectrum come from?

After sending a music packet, core 0 queues a copy for core 1. If
the queue fills, the radio skips that analysis job and keeps sending audio.
The [analysis task](../firmware/crates/esp32-radio/src/analysis.rs) decodes
the copy, averages the stereo channels and keeps the latest 2,048 samples.

Every other packet, Rust applies a Hann window and calls ESP-DSP's fast
Fourier transform (FFT). It groups the result into 32 logarithmic bands
from 30 Hz to 20 kHz. Each bar represents the strongest frequency bin in
that band. During pause the board sends zeroes.

The [browser canvas](../worker/src/client/exhibit/spectrum/spectrum-canvas.tsx)
reads these values directly from the session buffer, so React can update
the rest of the page less often. The graph and audio follow the same source
clock. Separate network and playback buffers can shift them slightly apart.

## What does Cloudflare handle?

The **Worker** serves the page, authenticates requests and passes signaling
messages to **RobotRoom**, a Durable Object for one board. The room uses the
Realtime API to create sessions, register channels and grant control. The
**SFU** carries the actual WebRTC traffic between the board and browsers.

An offer describes the media and connection settings one peer proposes.
An answer confirms what the other peer can use. The board offers its audio
track at startup. The room gives this publishing session a unique ID called
a generation. Each browser answers two offers from the SFU, first for data
channels and then for audio.

```mermaid
sequenceDiagram
    participant Board as ESP32-S3
    participant Room as Worker + RobotRoom
    participant SFU as Realtime SFU
    participant Browser
    Board->>Room: Boot ID and offer
    Room->>SFU: Publish music
    SFU-->>Room: Answer
    Room-->>Board: Answer and generation
    Board->>SFU: Establish WebRTC
    Board->>Room: Request channel IDs
    Room->>SFU: Register both channels
    SFU-->>Room: Board channel IDs
    Room-->>Board: Assigned channel IDs
    Board->>Room: Ready
    Board->>SFU: Stream music and data
    Browser->>Room: Start listening
    Room->>SFU: Create viewer session
    SFU-->>Room: Data offer
    Room-->>Browser: Viewer token and data offer
    Browser->>Room: Answer
    Room->>SFU: Apply answer and join channels
    SFU-->>Room: Viewer channel IDs
    Room-->>Browser: Viewer channel IDs
    Browser->>SFU: Acknowledge channels
    Browser->>Room: Request music
    Room->>SFU: Subscribe to music
    SFU-->>Room: Audio offer
    Room-->>Browser: Audio offer
    Browser->>Room: Audio answer
    Room->>SFU: Apply audio answer
    SFU-->>Browser: Forward music and data
```

Each endpoint uses the IDs the SFU assigns to its own connection. These
three streams have different delivery requirements.

| Stream | Contents | Delivery |
| --- | --- | --- |
| `music` | Stereo Opus | One RTP packet per 20 ms of audio |
| `robot` | JSON metadata, telemetry, commands and acknowledgments | Reliable, ordered data channel. Telemetry twice a second |
| `spectrum` | 32 band values, timing, pause state and playback revision | Unordered data channel, up to 25 frames per second, zero retransmits |

The board also sends song metadata in its HTTPS heartbeats. This lets the
page show a title before the listener connects. A playback revision changes
on each restart or song change. Within a board session the browser accepts
newer metadata from either path and waits for matching telemetry before
showing a position. A late packet from the previous song cannot move the
new song's progress bar.

## Who can control the radio?

Up to eight browser listeners can join. One can **Take control** to change
the physical LED or shared playback. The room asks the SFU to enable replies
on that listener's `robot` channel. Once granted, commands travel over
WebRTC. When the controller picks a color, the browser sends three RGB
values and matches the board's acknowledgment to the command ID.

```mermaid
sequenceDiagram
    participant Listener as Controller
    participant Room as Worker + RobotRoom
    participant SFU as Realtime SFU
    participant Board as ESP32-S3
    Listener->>Room: Take control
    Room->>SFU: Enable replies on robot
    SFU-->>Room: Confirm permission
    Room-->>Listener: Grant 15-second lease
    Listener->>SFU: RGB values and command ID
    SFU->>Board: Forward command
    Board->>Board: Set LED on GPIO38
    Board-->>SFU: Confirm ID and color
    SFU-->>Listener: Forward acknowledgment
    Board-->>SFU: Report LED in telemetry
    Note over SFU: Forward to all listeners
    Listener->>Room: Release control
    Room->>SFU: Revoke replies before handoff
```

The browser sends a heartbeat every five seconds to renew an active lease.
If heartbeats stop, the room revokes permission when the lease expires.
Volume and mute act locally. Disconnecting leaves shared playback unchanged.

## How does a phone call join?

With [dial-in configured](../worker/README.md#optional-phone-dial-in), Twilio
asks the Worker for call instructions. The caller enters the six-digit PIN
shown to signed-in viewers. The room checks the PIN and Twilio dials the
Cloudflare SIP address with the current publisher generation as the destination.

The Worker verifies Cloudflare's webhook and queues the call. The room checks
the call's current status and destination, then connects it to `music`.
The phone gets 8 kHz mono audio for up to ten minutes. A call uses no browser
slot, has no controls and can continue after the page closes. Hang up on the
handset to end it.

## What happens when a connection fails?

| Symptom | What happens next |
| --- | --- |
| A browser loses its connection | It waits through a temporary interruption. A failed peer, a closed channel or an expired membership ends the session. Select **Start listening** again when the board is online. |
| A listener closes a tab | The browser tries to leave immediately. The room expires inactive membership after 45 seconds and retries failed cleanup. |
| Board heartbeats stop | The room shows the board offline after 25 seconds and discards its session after 90 seconds without contact. |
| The board loses WebRTC or encounters a fatal signaling error | The firmware restarts after a bounded delay. A new boot replaces the publisher generation, clears viewer membership and control, and gives dial-in a new PIN. |

For the exact recovery rules, see the [firmware runtime](../firmware/README.md#runtime),
[room lifecycle](../worker/README.md#session-and-media-flow) and
[integration notes](../ERRATA.md).
