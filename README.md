# Pocket Radio · ESP32 × Cloudflare Realtime SFU

**An ESP32-S3 with a phone number.**

Call the radio and you’ll hear a song stored on a tiny board powered by USB.
Open the exhibit in a browser and skip to the next track. The song changes
on your phone, too.

Pocket Radio streams one playlist over Wi-Fi through Cloudflare Realtime SFU.
Up to eight browsers can listen together, watch the spectrum and take turns
controlling playback. [Phone dial-in](worker/README.md#optional-phone-dial-in)
is optional and uses Cloudflare SIP and a Twilio number.

[![Watch the exhibit walkthrough][exhibit-preview]][exhibit-video]

[Watch the exhibit][exhibit-video]

[exhibit-preview]: https://customer-xh5ox2wjydphmvww.cloudflarestream.com/63cb96e2b4251276c47e3ebfd4e1ee5f/thumbnails/thumbnail.gif?time=12s&duration=4s&fps=8&width=600&height=338&fit=clip
[exhibit-video]: https://customer-xh5ox2wjydphmvww.cloudflarestream.com/63cb96e2b4251276c47e3ebfd4e1ee5f/watch

## Try it on a live radio

Sign in with the viewer password. If the host has connected a phone number,
you can call it immediately and enter the six-digit PIN shown under **Dial in**.

Select **Start listening** to hear the radio in your browser. Volume and
**Mute** affect only your browser. Try muting the music while watching the
spectrum. The bars keep moving because the ESP32-S3 calculates them as it plays.

Select **Take control**, then **Pause track**. The board holds its place and
sends silence to everyone, including callers. Watch the spectrum go flat.
Select **Resume track** to pick up where you left off.

Pick a color for the onboard RGB LED. The drawing follows the color the board
reports back. **Release control** gives another listener a turn. Under
**Board telemetry**, watch each core’s load and the chip temperature.

## How it works

[![The ESP32-S3 sends music, spectrum and telemetry through the SFU to browsers. Commands return to the board. An optional SIP line carries the music to callers.](docs/signal-path.svg)](docs/architecture.md)

The Rust firmware runs on ESP-IDF. On core 0, str0m sends stereo Opus packets
from flash over a single WebRTC connection. On core 1, the board decodes a
copy of the audio and runs a 2,048-point FFT with ESP-DSP. It sends 32 bands
to the browser 25 times a second.

Two data channels share that connection. `spectrum` carries the frequency
bands. `robot` carries telemetry, commands and acknowledgments. A Cloudflare
Worker and Durable Object handle sign-in, sessions and who has control.
The SFU forwards audio and data to each browser. Callers hear the same
track in 8 kHz mono.

[Explore the architecture](docs/architecture.md) to follow a song from flash
to a phone call or a command from a browser back to the LED.

## Try it locally

With Node 24 and Make, run these commands from the root of a clean checkout.

```sh
make setup-web
make dev
```

Open [localhost:11880](http://localhost:11880). **Board offline** is expected.
Select **ESP32-S3**, **Realtime SFU** or a panel title to explore the diagram.
This preview needs no board, credentials or Cloudflare account.

## Build your own

The [getting started guide](docs/getting-started.md) walks through deploying
the Worker, backing up an **ESP32-S3-DevKitC-1 N32R16V** and flashing your
music. Once configured, the board needs only USB power and Wi-Fi. Listeners
can be on a different network.

| Guide                                                   | What you’ll find                                         |
| ------------------------------------------------------- | -------------------------------------------------------- |
| [Firmware](firmware/README.md)                          | Rust tasks, WebRTC, audio analysis and hardware readings |
| [Worker and web app](worker/README.md)                  | React exhibit, live preview, deployment and phone setup  |
| [Playlist](docs/getting-started.md#change-the-playlist) | Music preparation, ordering and metadata                 |
| [Development](docs/getting-started.md#development)      | Formatting, host tests and device checks                 |
| [Integration notes](ERRATA.md)                          | Known issues, workarounds and compatibility              |
| [Archives](archive/README.md)                           | SFU experiments, FFT benchmark, C radio and str0m probe  |
| [Third-party components](THIRD_PARTY.md)                | Dependency versions and licenses                         |
