# Integration notes

Use this guide when troubleshooting a radio or upgrading a dependency.
[Setup](docs/getting-started.md) covers normal operation. The
[architecture guide](docs/architecture.md) explains how the components interact.

## ICE candidate parsing

**Symptom.** The Worker accepts the startup offer with HTTP 200, then the
board times out waiting for WebRTC.

**Cause.** The SFU can send `ufrag` before `generation`. The SDP parser in
str0m 0.25.0 silently discards candidates with this extension order.

**Workaround.** The [ICE patch](firmware/vendor/str0m/ice-candidate-order.patch)
uses the standalone candidate parser for SDP attributes.

**Upstream.** [str0m #1218](https://github.com/algesten/str0m/pull/1218) merged
after 0.26.0. Remove this patch once a published version accepts both orders in
a complete answer and the board connects to the SFU.

## Negotiated data channels

**Symptom.** WebRTC connects but the application channels fail to open, or
receiving fragmented data consumes too much memory.

**Channel IDs.** The board reserves stream 0 for SFU events. Each endpoint
has its own SCTP association. Use the IDs assigned to that endpoint. An SFU
response may contain only a channel name and ID. Apply the requested profile
for omitted settings and reject explicit conflicts. The `robot` channel is
ordered and reliable. The `spectrum` channel is unordered with zero retries.

**Receive limits.** The 512-byte command limit takes effect after reassembly.
Limit retained payloads, fragments and live stream states during reassembly.
Keep the advertised credit consistent with those limits, including cached
SNAP initialization. Preserve support for high numerical stream IDs.

**Upstream.** Recheck the [SCTP budgets](firmware/vendor/sctp-proto/PATCH.md)
and [str0m configuration](firmware/vendor/str0m/PATCH.md) together on upgrade.
Run `make check-transport-patches` and verify live audio and control.

## N32R16V memory configuration

**Symptom.** A build for a generic ESP32-S3 fails to boot or cannot use the
installed memory.

**Board settings.** The N32R16V uses 32 MiB octal flash and 16 MiB octal
PSRAM at 1.8 V. Preserve the OPI/DTR settings in
[sdkconfig.defaults](firmware/sdkconfig.defaults) and the
[partition layout](firmware/partitions.csv). C6 and C61 are separate targets.

## str0m task stack

**Symptoms.** Peer construction exhausts internal RAM, or the idle watchdog
fires during startup.

**Memory.** Keep `Rtc` boxed and the radio task's 64 KiB internal stack.
The SDK's 16 KiB malloc threshold exhausted internal memory. The configured
1 KiB threshold favors PSRAM for large allocations, reserving internal RAM
for task stacks, Wi-Fi and the FFT scratch buffer.

**Watchdog.** Catalog validation runs on core 0. Yield between flash cache
fills even with a single validation pass. After transport upgrades check
the radio stack low-water mark and largest free internal memory block.

## Recovery after software restart

**Symptom.** Every failed boot waits only five seconds plus jitter.

**Cause.** ESP-IDF [reinitializes RTC data on software restart](https://github.com/espressif/esp-idf/blob/v5.5.7/components/esp_system/test_apps/esp_system_unity_tests/main/test_reset_reason.c#L163-L175).

**Handling.** The board validates the count and its complement in RTC
no-init memory on software restart. Cold boots and a successful Ready
response clear the count. See the [native contract](firmware/docs/ffi.md#failure-and-teardown).

## RustCrypto certificate generation

**Symptoms.** AWS-LC headers reject Xtensa, or DTLS setup triggers the
watchdog while validating provider capabilities.

**Workaround.** Disable the upstream certificate generator and supply a fresh
mbedTLS certificate on each boot. Choose the provider explicitly to avoid
an unintended backend through Cargo feature unification. Configure P-256
key exchange before dimpl validates groups. Keep P-384 signature verification
on mbedTLS. Preserve provider, signature and fingerprint checks.

**Upstream.** [dimpl #225](https://github.com/algesten/dimpl/pull/225) and
[str0m #1222](https://github.com/algesten/str0m/pull/1222) address certificate
generation. Review the [provider](firmware/vendor/str0m-rust-crypto/PATCH.md)
and [curve features](firmware/vendor/dimpl/PATCH.md) separately before
retiring either patch.

## Crypto adapter boundaries

**Upgrade risk.** A new SDK may change the ownership of hardware or the
contents of a SHA context without changing its size.

**Checks.** The pinned S3 SHA contexts contain only values. The port
releases its hardware lock between updates. Recheck both properties for
each SDK or target change. Derive both in-place AES-GCM arguments from one
exclusive Rust pointer to keep its aliasing guarantees.

The native provider uses mbedTLS for both curves. Earlier measurements found
hardware-assisted P-256 slower than software. Compare full connection startup
with matching compiler settings before changing the backend. Run the
[extended self-test](firmware/README.md#when-changing-native-code) on the
board, then verify live audio and data.

## Rust and ESP-IDF linking

**Symptoms.** Linker errors, stale bindings or inconsistent time values
after changing the SDK or configuration.

**Build requirements.** Set `espidf_time64` for ESP-IDF 5, link the C
adapter with `WHOLE_ARCHIVE` and leave `compiler-builtins-weak-intrinsics`
disabled. Keep HAL `binstart` and `libstart` disabled because `entry.c` owns
`app_main`. Use the Xtensa toolchain's libclang.

**Bindings.** Cargo can miss changes to `CARGO_CMAKE_BUILD_*` metadata.
The CMake build fingerprints the SDK configuration and include context in
Rust flags. Keep this until changes reliably regenerate bindings upstream.
Run `make build-firmware` to compile the HAL path. Host tests use a stub.

## Worker session cleanup and leases

**Symptoms.** A viewer cannot claim control, a slot remains busy, or cleanup
blocks a new board session.

**Handling.** [Discard an expired or replaced generation](worker/README.md#publisher-generations)
without waiting for old SFU resources. Within the current generation, save
successful IDs even when other allocation items fail. The optional
`pendingChannels` and `pendingMids` receipts survive eviction until cleanup
succeeds. Before rolling back to code without receipts, close listeners
and replace the board session under the current Worker.

Keep the earliest pending alarm. A lost permission response can leave the
SFU grant active. Record the prospective controller before granting access,
and confirm revocation before handing control to someone else.

**Upstream.** During cleanup, HTTP 404/410 and HTTP 200 with
`close_track_error` mean the resource is gone. Check the whole response
and every track and channel. Retry other failures, including
`internal_error`. See the [SFU clarification](https://github.com/cloudflare/cloudflare-docs/pull/33455).

## Optional phone configuration

**Symptom.** Clearing the local configuration can leave a deployed number visible.

**Cause.** Wrangler [keeps omitted secrets](https://developers.cloudflare.com/workers/configuration/secrets/#upload-secrets-alongside-code).

**Handling.** The build sets `PHONE_ENABLED` explicitly. Follow the
[disable procedure](worker/README.md#optional-phone-dial-in) and check this
flag before rolling back to a version that relied on secret presence alone.

## SIP hangup

**Symptom.** Ending a call in the exhibit stopped audio. Cloudflare reported
`sip.call_ended`, but Twilio kept both call legs active until the caller hung up.

**Workaround.** Hang up on the handset. The exhibit hides **End call** and
**End all calls**. Each call still has a ten-minute limit.

**Upstream.** A Cloudflare SIP beta issue is suspected. The provider responsible
remains unconfirmed. Restore the controls only after a live test disconnects the
handset and completes both Twilio legs without manual hangup.

## Music pack compatibility

**Symptom.** A board rejects a catalog after an upgrade or rollback.

**Upgrade.** Current firmware reads v1–v3 standalone songs and v4 playlists.
A board with the older 4 MiB music partition needs a full firmware and
partition-table flash before `make flash-music`. The helper checks the
installed table. The browser accepts 48-byte v2 spectrum packets with playback
revisions and 44-byte v1 packets. Deploy a compatible Worker and browser first
and refresh existing pages before changing the protocol.

**Rollback.** The archived C radio and FFT harness need both the 4 MiB
partition and v1 music. The archive flash helper supplies them together.

## Runtime metrics

**Symptoms.** Core 1 appears busy throughout pause, or missing readings appear
as zeros.

**Handling.** Use ESP-IDF's timer-backed U64 counters. Idle time is recorded
at task switches, so wake the sampler on core 1 even during pause. Keep
floating-point temperature conversion on the pinned sampler to avoid implicit
FPU task pinning. Preserve unavailable values through to the browser.
