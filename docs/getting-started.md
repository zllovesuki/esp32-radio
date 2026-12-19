# Get Pocket Radio on the air

This guide takes you from a clean checkout to a song playing in your browser.
Run commands from the repository root unless a linked guide says otherwise.
To explore the exhibit without hardware, start with the
[local preview](../README.md#try-it-locally).

## Set up

Use an **ESP32-S3-DevKitC-1 N32R16V** with 32 MiB octal flash, 16 MiB octal
PSRAM and an RGB LED on GPIO38. The firmware targets this
[memory configuration](../ERRATA.md#n32r16v-memory-configuration). The ESP32-C6
is unsupported. You’ll need a USB data cable, Wi-Fi with internet access and
at least one audio file. The board uses HTTPS for signaling and outbound IPv4
UDP for WebRTC.

### Install the tools

Use Linux x86_64 with Git, Make, GCC/G++, CMake, pkg-config and the
[ESP-IDF v5.5.7 Linux prerequisites](https://docs.espressif.com/projects/esp-idf/en/v5.5.7/esp32s3/get-started/linux-macos-setup.html#step-1-install-prerequisites).
Install Node 24 with npm, Python 3.11 with venv support and Rust via rustup.
CI uses host Rust 1.100.0 with rustfmt and Clippy. For music preparation,
install `ffmpeg` with the libopus encoder and `ffprobe`.

```sh
make setup
make tooling-check
```

Setup installs the web dependencies, C formatter, ESP-IDF, native libraries
and flashing tools. The SDK lives in `.tools/sdk-5.5.7/` by default. Export
`RADIO_SDK_ROOT` before setup to use a different directory, and keep it set
for builds and flashes. The Xtensa Rust toolchain is named `esp-radio-1.100`.
Your default Rust toolchain and shell profile stay unchanged.
`make tooling-check` verifies the installed versions and source revisions.

### Configure credentials

Create a [Cloudflare Realtime SFU app](https://developers.cloudflare.com/realtime/sfu/get-started/)
and save its App ID and App Secret. For a new installation, make a private
copy of the [credentials template](../.credential.env.example). Keep any
existing `.credential.env` in place.

```sh
test -e .credential.env || install -m 600 .credential.env.example .credential.env
```

Edit `.credential.env` at the repository root.

| Setting                           | Value                                               |
| --------------------------------- | --------------------------------------------------- |
| `REALTIME_APP_ID`                 | Realtime SFU App ID                                 |
| `REALTIME_APP_TOKEN`              | Realtime SFU App Secret                             |
| `WIFI_SSID`, `WIFI_PASSWORD`      | Wi-Fi credentials for the board                     |
| `DEVICE_TOKEN`, `VIEWER_PASSWORD` | Leave blank on first setup for automatic generation |
| `SIP_CONFIG_ID`                   | Leave blank until you add a phone line              |

Choose an HTTPS origin on a domain in your Cloudflare account. Substitute
your own hostname below, with no path.

```sh
make secrets
export SIGNALING_URL=https://radio.example.com
```

`make secrets` generates the device token and viewer password or imports
them from an older Worker secrets file. Keep the ignored `.credential.env`
private. Development and builds refresh `worker/.dev.vars` automatically.
Keep `SIGNALING_URL` exported for firmware builds, live previews and archive
restoration. Set it again in each new shell.

## Deploy the Worker

Follow [Worker deployment](../worker/README.md#deployment) to sign in with
Wrangler, set the custom domain in `worker/wrangler.jsonc`, run the checks
and deploy. The hostname must match `SIGNALING_URL`. Open that origin and
sign in with `VIEWER_PASSWORD`. Expect **Board offline** until the board
publishes its first session.

To change the viewer password, edit `VIEWER_PASSWORD` in `.credential.env`
and run `make deploy`. Restart `make dev` to pick up local changes.

## Back up and flash

Connect the board’s native **USB** port with a data cable. Your account needs
serial access, commonly membership in `dialout` on Debian or Ubuntu. Start a
new login session after changing group membership. If you have multiple
boards connected, export `ESP32_PORT` with the intended device’s
`/dev/serial/by-id/` path.

**Backups, flashes and explicit resets interrupt playback.** Let listeners
know before running them. Reconnect browsers after a reboot.

### Preserve the original flash

Use a separate backup directory for each board. The default is
`artifacts/hardware-validation/`. To choose another, export
`RADIO_BACKUP_DIR` before the backup and keep it set for later checks and
flashes of that board.

```sh
make backup
```

This enters the bootloader, reads all 32 MiB and verifies the image against
the device. It takes several minutes and refuses to overwrite an existing
backup. Keep the image and its verification record together in private
storage. The record includes the image’s SHA-256 and the board’s USB identity.

`make backup-check` verifies the saved image size and SHA-256 offline.
Before flashing firmware or music, the helper also matches the backup to
the connected board. This requires a stable USB serial number.

Older records with a matching native Espressif `/dev/serial/by-id/` path
still work. For records without a port, keep the original
`flash-backup-verify.log` beside the image. It must show successful
verification of the full image and the same board’s USB MAC address.
A saved port such as `/dev/ttyACM0` alone cannot identify a board. If the
match fails, check `ESP32_PORT` and `RADIO_BACKUP_DIR`. Preserve the original
backup and choose a separate directory for any new backup.

### Prepare music and build the firmware

Put one or more audio files in the ignored `tracks/` directory. Start with a
short song or two. The first command prepares them in filename order. For a
custom order, use the [playlist options](#change-the-playlist) below.

```sh
make music TRACK=tracks/
make build-firmware
```

The build embeds the board’s Wi-Fi credentials, device token and Worker
origin. Keep the build directory and firmware images private.

### Flash and check the first boot

Leave `FLASH_ARGS` empty on the first flash so the helper writes the
bootloader, partition table, firmware **and music**. The board reboots
automatically.

```sh
make flash FLASH_ARGS=
make monitor MONITOR_ARGS=--check
```

The monitor waits up to 90 seconds for a successful HTTPS heartbeat and
exits with a nonzero status on failure. Use `make monitor` for filtered USB
logs until you press Ctrl+C. To reboot deliberately and check both the
startup banner and heartbeat, run
`make monitor MONITOR_ARGS="--check --reset"`.

Open your Worker URL and sign in. When the status shows **On air**, select
**Start listening**. Check that you hear music and see the spectrum move.
Select **Take control**, pick an LED color and compare the reported color
with the physical LED. Use **Release control** when you’re done.

The board can now run on USB power and Wi-Fi alone. To let people listen
by telephone, follow [optional phone dial-in](../worker/README.md#optional-phone-dial-in)
after the board is online. Calls use a paid Twilio number and the same
Realtime SFU app. Hang up on the handset to end a call.

## Change the playlist

Update `tracks/` with FLAC, WAV, MP3, M4A, Ogg or Opus files. For filename
order, run `make music TRACK=tracks/`. For a custom order, copy
[playlist.example.json](../playlist.example.json) to the ignored
`playlist.json`, edit the entries and run `make music PLAYLIST=playlist.json`.
Paths are relative to the playlist file. Each entry can override `title`,
`artist` and the bitrate target, for example with `"bitrateKbps": 88`.

The encoder produces 48 kHz stereo Opus with a default variable bitrate
target of 96 kb/s. Check `artifacts/radio/music.json` for each song’s target
and the encoded catalog size. The [music format](../firmware/docs/music.md)
allows up to 32 songs, 10 minutes per song and 60 minutes total. The entire
catalog must also fit in 16 MiB.

To replace music on a running radio, let listeners know the board will
reboot, then run `make flash-music`. The helper checks the installed
partition table first. For an older 4 MiB partition, install the current
firmware and partition table together before a music-only update. See
[music pack compatibility](../ERRATA.md#music-pack-compatibility).

Reconnect after the reboot. The board supplies titles, artists and durations
without a Worker deployment. The playlist loops. **Next track** keeps the
current pause state. **Restart** plays the current song from the beginning.

## Development

`make fmt` formats Rust, C and web source. Use `make fmt-c` or
`make check-c-format` for the C adapters alone. For host checks without the
ESP-IDF SDK, install the host prerequisites above and run `make setup-web`
and `make setup-c-format`. These checks need no hardware or real credentials.

| Command                        | Coverage                                                                |
| ------------------------------ | ----------------------------------------------------------------------- |
| `make check`                   | Formatting, type checks, portable tests, host tools, Clippy and rustdoc |
| `make test-worker`             | Worker and Durable Object behavior in the Cloudflare Vitest runtime     |
| `make test-worker-bundle`      | Production bundle and scheduled controller expiry                       |
| `make check-transport-patches` | Vendored transport tests after patch or dependency changes              |

For device changes, run `make build-firmware` to compile Rust and C for
Xtensa. See [firmware build and test](../firmware/README.md#build-and-test) for
on-device checks and the [native boundary](../firmware/docs/ffi.md) for
Rust and C ownership rules.

After rebuilding, plain `make flash` updates firmware and preserves music.
The helper caches verified images privately in `artifacts/flash-cache/` by
USB identity and partition layout. Later writes can update changed sectors
and verify the complete image. A stale baseline triggers a full write. To
force a complete firmware write, run `make flash FLASH_ARGS="--firmware-only --full"`.

To preview web changes with your deployed board, use
[the live API proxy](../worker/README.md#preview-a-deployed-radio) with `make dev-live`.
The [browser tests](../worker/README.md#browser-tests) cover offline layouts
and live WebRTC. The live test takes two listener slots and changes shared
playback and the LED.

Maintained code lives in [firmware/](../firmware/), [worker/](../worker/) and
[scripts/](../scripts/). [Archived experiments](../archive/README.md) stay
outside normal builds and CI. Downloads in `.tools/`, local experiments in
`experiments/` and generated output in `artifacts/` stay out of Git.
