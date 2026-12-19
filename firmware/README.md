# ESP32-S3 firmware

The radio runs Rust `std` on ESP-IDF. It reads a playlist from flash, publishes
Opus and data over WebRTC, and controls the onboard LED. After setup it needs
power and Wi-Fi. USB remains available for logs, ping and reboot.

See [how the radio works](../docs/architecture.md) for the path to listeners,
[the music format](docs/music.md) for the catalog layout and
[the native boundary](docs/ffi.md) for ownership and buffer lifetimes.

## Build and test

Complete [setup](../docs/getting-started.md#set-up) for the **ESP32-S3-DevKitC-1
N32R16V**. Keep `SIGNALING_URL` set to the deployed Worker's HTTPS origin.
Run these commands from the repository root.

```sh
make tooling-check
make check-rust
make build-firmware
```

`make check-rust` runs formatting, tests, Clippy and rustdoc on the host. Tests
use synthetic inputs for playback and analysis. Transport tests exercise UDP,
DTLS, negotiated channels, packet loss and repeated teardown. The host build
uses a stub for task configuration. `make build-firmware` compiles the ESP-IDF
HAL path for Xtensa and leaves the board running its current image.

For a first installation, follow [backup and flashing](../docs/getting-started.md#back-up-and-flash).
Flashing restarts the board and interrupts listeners. For behavior or ABI
changes, run the [live browser test](../worker/README.md#browser-tests) on
the device to check timing, memory, Wi-Fi, audio and controls.
[Replacing the playlist](../docs/getting-started.md#change-the-playlist)
only requires a music flash on a board with the current partition layout.

### When changing native code

Use `make fmt-c` for C sources and headers under [platform/](platform/).
The editor executable `.tools/clang-format/bin/clang-format` uses the same
[style](.clang-format) and pinned version as CI.

For crypto adapter changes, build the extended tests with
`python3 scripts/build_firmware.py --crypto-self-test`, then flash and monitor
the image before checking live audio. It exercises public key and signature
fixtures, cross-library P-256 signing and key agreement, invalid inputs and
buffer bounds before streaming.

For AES/HMAC profiling, build with
`python3 scripts/build_firmware.py --crypto-profile`, then flash and monitor.
After five seconds of streaming the image measures calls for 30 seconds. USB
output reports aggregate elapsed times and requested mbedTLS allocations by
task. Normal builds omit the test fixtures, profiler and linker wrappers.

Run `make check-transport-patches` after changing vendored transport code. See
[str0m](vendor/str0m/PATCH.md) and [sctp-proto](vendor/sctp-proto/PATCH.md)
for patch provenance and their separate host test graph. CI runs both library
suites and the continuity, keyframe and packet-loss integration tests.

### Build settings

The build uses `RADIO_SDK_ROOT` or the local SDK under `.tools/`. Keep
`<SDK root>/rust-radio-build` private. It contains generated Wi-Fi and device
headers and the firmware image. [scripts/project.py](../scripts/project.py),
[Cargo.lock](Cargo.lock), [dependencies.lock](dependencies.lock) and
`vendor/*/PATCH.md` record tool versions, dependencies and patch provenance.

CMake links the `xtensa-esp32s3-espidf` static library built with the
`esp-radio-1.100` Rust toolchain. It passes SDK configuration and include paths to
`esp-idf-sys` to generate HAL bindings. Rust uses release `opt-level = "s"`.
The build helper checks the separate ESP-IDF and C settings for `-O2`,
assertions, hardware AES/SHA/MPI and a 1 KiB PSRAM allocation threshold.

Keep the octal flash and PSRAM settings, runtime counters and partition
addresses in [sdkconfig.defaults](sdkconfig.defaults) and
[partitions.csv](partitions.csv). To reapply changed defaults, remove the
generated `firmware/sdkconfig` before rebuilding. See
[integration notes](../ERRATA.md) for SDK and linking constraints.

## Modules

| Where to edit | Responsibility |
| --- | --- |
| [radio-core](crates/radio-core/src/) | Catalog validation and indexing, playback clock, metadata, message formats, spectrum calculations, metrics and signaling policy |
| [radio-webrtc](crates/radio-webrtc/src/) | str0m peer, UDP socket, timers, RTP writer, negotiated channels and bounded queues |
| [esp32-radio](crates/esp32-radio/src/) | Device startup, tasks, playback, signaling, USB console and recovery |
| [Rust platform wrappers](crates/esp32-radio/src/platform/) | Safe access to ESP-IDF HAL, the private C ABI and the str0m crypto provider |
| [Native adapters](platform/) | Drivers, PSRAM, HTTPS, certificates, cryptography, Opus decoding and DSP |

All three crates are private. `radio-core` and `radio-webrtc` forbid unsafe
code and run on desktop Rust without the ESP SDK.

## Runtime

### Task ownership

[Startup](crates/esp32-radio/src/app.rs) creates Rust threads. A guard restores
the creator's pthread settings after each configured spawn.

| Task | Core | Priority | Stack | Owns |
| --- | --- | --- | --- | --- |
| [Radio](crates/esp32-radio/src/radio.rs) | 0 | 5 | 64 KiB | Peer, socket, LED, playlist position, packet buffers and counters |
| [Analysis](crates/esp32-radio/src/analysis.rs) | 1 | 4 | 20 KiB | Opus decoder, PCM history and FFT |
| [Metrics](crates/esp32-radio/src/metrics.rs) | 1 | 2 | 8 KiB | Temperature sensor, CPU and memory sampling |
| [Signaling](crates/esp32-radio/src/signaling.rs) | Either | SDK default | 16 KiB | Blocking HTTPS client, setup and heartbeats |

Radio and signaling exchange requests and events through bounded queues.
Each request has a separate acknowledgment channel. The shared `Station`
holds metadata in an immutable `Arc`. Signaling clones it under a short lock
and releases the lock before HTTPS. Setup responses borrow the client's
24 KiB buffer until parsing produces owned state.

### WebRTC transport

The radio task owns a heap-allocated str0m peer and a nonblocking IPv4 UDP
socket. Its network must allow outbound UDP to the SFU. The firmware has no
TURN or TCP fallback. [The packet loop](crates/radio-webrtc/src/network.rs)
processes up to eight datagrams per poll and feeds accepted packets and
expired timers to `handle_input`. After each protocol mutation it drains
`poll_output` through the next timeout, including all transmits and events.

The radio, analysis and metrics stacks and the aligned FFT scratch buffer
use internal RAM. Allocations above 1 KiB prefer PSRAM, leaving internal
space for Wi-Fi and HTTPS. Catalog validation yields between cache fills so
core 0's idle task can service its watchdog.

### Cryptography

The board generates a fresh ECDSA P-256 key and self-signed certificate after
Wi-Fi and time synchronization. The [provider](crates/esp32-radio/src/platform/crypto/)
uses mbedTLS for AES-CTR, AES-GCM, SHA/HMAC, P-256 key exchange and P-256/P-384
signatures. RustCrypto supplies ChaCha20-Poly1305 and fallback primitives.
str0m and dimpl handle nonces, replay protection and fingerprint checks.

The [provider patch](vendor/str0m-rust-crypto/PATCH.md) lets the application
supply its certificate and select crypto without the AWS-LC generator. The
provider preserves cipher-suite metadata and order. Startup checks cover GCM
authentication failure, key derivation, multipart HMAC and SHA snapshots
alongside dimpl's provider validation. See [crypto ownership](docs/ffi.md)
before changing key buffers, hardware locks or SHA context snapshots.

### Data channels

The board establishes SCTP with `server-events` on stream 0. It checks the
names and distinct IDs assigned by the SFU before opening `robot` (ordered,
reliable) and `spectrum` (unordered, zero retransmits). Each peer uses its own
allocation. See the [Rust protocol](crates/radio-core/src/protocol.rs) and
[browser contracts](../worker/src/shared/contracts/) when changing a message.

| Boundary | Limit | Handling |
| --- | --- | --- |
| Incoming commands | 16 text messages, up to 512 bytes each | Drop excess input. Parse at most one command per loop |
| Outgoing application data | 2 KiB per message, 8 KiB buffered per channel | Drop a backpressured message and increment `dataErrors` |
| SCTP reassembly | 8 KiB per message, 32 KiB retained DATA, 64 fragments and eight stream states | A hard violation closes SCTP and triggers recovery |

The SCTP budgets bound retained DATA. High stream IDs remain valid and SCTP
control allocations have separate costs. The board counts malformed commands
separately from dropped input. Each browser command carries a `command_id`
and either an RGB triple in `led` or an `action` (`play`, `pause`, `restart`
or `next`). The board echoes the ID, result, LED color and pause state in
its `ack` message. The browser waits for one acknowledgment at a time.

### Audio and spectrum analysis

[Playback](crates/radio-core/src/playback.rs) uses absolute 20 ms deadlines.
A delayed command first accounts for missed slots under the previous playback
state. Restart and Next begin at frame zero. Play resumes the frozen frame.
Pause sends encoded silence without reading music from flash. Automatic song
changes commit at the next deadline, so a command during the last packet
still targets the announced song.

The RTP writer owns a copy of each Opus payload before the radio reuses its
buffer. Sequence numbers and the 48 kHz transport clock continue through
silence and song changes. A playback revision changes on restart or track
change. The board sends the latest metadata on `robot` and in HTTPS
heartbeats so the title is available before listeners connect.

Analysis has a separate epoch that also changes on pause and resume. The
radio offers packet copies to a four-item queue without waiting. Analysis
keeps the PCM ring and periodic Hann window in PSRAM and computes 32 bands
from a 2,048-point ESP-DSP FFT. A packet gap resets decoder and window
continuity. The radio discards results from earlier epochs or older than
120 ms. It sends zero bands during pause.

### Recovery

Setup makes up to three attempts per request on transient failures. Retries
reuse the same boot ID and offer. The board normally sends a heartbeat every
five seconds and can send one sooner after a track change. A non-429 HTTP
4xx heartbeat response or more than 55 seconds without a successful heartbeat
triggers recovery. Loss of the peer, a fatal analysis error or a send error
other than backpressure or UDP `WouldBlock` also ends the session. One task
schedules a restart after 5, 10, 20 or 40 seconds plus jitter. A successful
Ready response resets the delay. A failed metrics sampler leaves
audio and controls running.

## Reading telemetry

The board sends telemetry twice a second on `robot`. To diagnose a stall,
compare skipped frames, playback reads and analysis counters over time.

| Field | Meaning |
| --- | --- |
| `skippedFrames` | Expired 20 ms slots skipped before selecting a packet |
| `music.reads`, `music.maxReadUs` | Playback cache fills and slowest read after validation counters reset |
| `spectrum` | Decode and analysis timing, dropped jobs and results, stale results and resets |

The USB boot log reports the time and cache fills used to validate the music catalog.

### Hardware metrics

The sampler runs once a second. `hardware.sampledAtMs` is boot-relative.
The two `cpuBusyBps` readings (0–10000) use differences in ESP-IDF's 64-bit
microsecond idle counters. They estimate non-idle scheduled time subject to
interrupt accounting. Waking the sampler updates core 1's idle accounting
during pause. `sampleCostUs` includes preemption.

The sampler reports `chipTemperatureMc` in milli-Celsius (configured range
−10 to 80 °C), RSSI and free bytes for `internal` RAM and `psram`. Minimum
free memory, largest block and stack readings refresh every five seconds.
Stack readings show the lowest unused space since task creation. Analysis
refreshes its reading only while processing packets.

Unavailable sensors, initial CPU windows and invalid counter deltas yield
`null`. The radio checks a one-item queue without waiting. With no sample or
one older than three seconds it reports `null` for both `hardware` and `rssi`.
