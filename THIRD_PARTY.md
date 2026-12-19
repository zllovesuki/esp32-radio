# Third-party components

External checkouts are downloaded by setup into ignored `.tools/vendor/` and
the configured SDK directory. Their original licenses continue to apply; they
are not relicensed by the application.

## Native components and tools

[scripts/project.py](scripts/project.py) pins downloads. Setup keeps them
outside the application source tree.

| Component | Revision | License |
| --- | --- | --- |
| [ESP-IDF 5.5.7](https://github.com/espressif/esp-idf/tree/v5.5.7) | `90072eb93770b5edeea9fe97456a240fc71645fd` | Primarily Apache-2.0, with component notices |
| [ESP-DSP](https://github.com/espressif/esp-dsp) | `3c8ac0fdfec83740b783e200862c8d0c056de0ad` | Apache-2.0 |
| [esp_audio_codec 2.6.2](https://github.com/espressif/esp-adf-libs/tree/da256e5f462a8e010667d35314a5ba5cdc4a8d9a/esp_audio_codec) | `da256e5f462a8e010667d35314a5ba5cdc4a8d9a` | Espressif Modified MIT |
| [Xtensa Rust](https://github.com/esp-rs/rust-build/releases/tag/v1.100.0.0) | 1.100.0.0 | Rust and LLVM licenses |
| [espup](https://github.com/esp-rs/espup) | 0.19.0 | MIT OR Apache-2.0 |
| [clang-format](https://github.com/ssciwr/clang-format-wheel) | 23.1.5 | Apache-2.0 |

The component manager resolves `led_strip` (Apache-2.0) in
[dependencies.lock](firmware/dependencies.lock).

## Rust packages

[Cargo.lock](firmware/Cargo.lock) records the exact dependency graph.
[esp-idf-hal and esp-idf-sys](https://github.com/esp-rs/esp-idf),
[embuild](https://github.com/esp-rs/embuild), [Serde and serde_json](https://github.com/serde-rs)
and [crc32fast](https://github.com/srijs/rust-crc32fast) offer MIT OR Apache-2.0.
The vendored sources retain their license files. Each patch note names the
upstream revision, the local changes and the conditions for removing them.

| Vendored crate | Upstream release | License used |
| --- | --- | --- |
| [str0m](firmware/vendor/str0m/PATCH.md) | 0.25.0 | MIT option |
| [sctp-proto](firmware/vendor/sctp-proto/PATCH.md) | 0.10.8 | MIT OR Apache-2.0 |
| [str0m-rust-crypto](firmware/vendor/str0m-rust-crypto/PATCH.md) | 0.7.0 | MIT option |
| [dimpl](firmware/vendor/dimpl/PATCH.md) | 0.9.0 | MIT OR Apache-2.0 |

## Browser and Worker

[package-lock.json](worker/package-lock.json) records the web dependencies.
The web application uses React, Hono, Zod, Floating UI, Tailwind CSS, Vite,
Prettier, and Cloudflare's Vite plugin (MIT), TypeScript (Apache-2.0), and
Wrangler (MIT OR Apache-2.0). Their package metadata contains the original licenses.
The self-hosted IBM Plex fonts come from Fontsource's
[Sans](https://fontsource.org/fonts/ibm-plex-sans/install) and
[Mono](https://fontsource.org/fonts/ibm-plex-mono/install) packages (SIL Open Font
License 1.1). Vite bundles the font assets; copyright and license
notices are distributed in [worker/public/fonts/LICENSE.txt](worker/public/fonts/LICENSE.txt).

## References and archives

The Cloudflare examples at
`cloudflare/realtime-examples` informed the signaling and data-channel flows. The
local reference checkout under `.tools/references/` is not required for building
this application.

Versioned experiments record their historical dependency set separately in
`archive/dependencies.json`, `archive/requirements.txt`, and their firmware
lockfiles. The Python host probes use aiortc (BSD-3-Clause), PyAV (BSD-3-Clause),
NumPy (BSD-3-Clause), pyserial (BSD), and esptool (GPL-2.0-or-later). These tools
are installed locally rather than copied into the source archive. The archived
hardware experiments also use `esp_peer` 1.5.5 (Espressif Modified MIT, including
a native transport binary) and `esp_libsrtp` 1.0.0 with its bundled license notices.
The str0m probe preserves its own copy of the patched RustCrypto provider.

Music inputs and generated packs stay private. Test fixtures contain Opus
silence, synthetic metadata, and spectrum bytes.
