# Browser and Cloudflare Worker

The React app lets listeners hear the board, watch the spectrum and share
control. The Worker serves the app and authenticates requests. A Durable
Object named `RobotRoom` manages sessions for one board.

See [how the radio works](../docs/architecture.md) for the WebRTC exchange
and [getting started](../docs/getting-started.md) for a new installation.

## Local development

### Preview the app offline

A clean checkout needs Node 24 and Make for these commands. If local credentials
or an existing Worker secrets export are present, Vite also runs the Python
credential sync helper. Run these commands from the repository root.

```sh
make setup-web
make dev
```

Open [localhost:11880](http://localhost:11880). The local Worker has its own
room. A board publishing to a deployed Worker appears offline here. The
diagram and its information buttons work offline.

### Preview a deployed radio

Stop the local server to free port 11880. Use the deployed Worker's HTTPS
origin and sign in with its viewer password. The firmware toolchain is only
needed to build or flash the board.

```sh
export SIGNALING_URL=https://radio.example.com
make dev-live
```

Open the same local URL. The proxy forwards viewer APIs, including login, to
the deployed Worker. Device endpoints stay local. Audio and data travel
through the SFU. Shared controls affect the live board and its listeners.

### Preview on a phone

Allow the development machine's LAN IP or a hostname that resolves on both
devices. Put the value in ignored `worker/.env.local`.

```dotenv
RADIO_DEV_HOSTS=192.168.1.20
```

Replace the example with your machine's address, restart the dev server, and
open `http://192.168.1.20:11880` on the phone. Comma-separated entries configure
both Vite and the proxy. Use exact hosts without schemes or ports. The phone
must reach the development machine on its LAN. Only loopback hosts bypass
authentication on the local Worker. The deployed API always requires login.

## Deployment

Use a Cloudflare account with an
[active zone for your domain](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/).
If you haven't already, [configure credentials](../docs/getting-started.md#configure-credentials)
for your Realtime SFU app and run `make secrets`. Authenticate from `worker/`
with the installed CLI.

```sh
./node_modules/.bin/wrangler login
```

In [wrangler.jsonc](wrangler.jsonc), set `routes` to your own hostname with
`custom_domain` enabled.

```json
{ "routes": [{ "pattern": "radio.example.com", "custom_domain": true }] }
```

Keep the Worker name `esp32-radio` so the build and deployment helpers can
find `dist/esp32_radio/`. The firmware's `SIGNALING_URL` must match the
configured HTTPS origin. Run the checks and deploy from the repository root.

```sh
make check
make test-worker
make test-worker-bundle
make deploy-dry-run
make deploy
```

The deploy helper reads Worker secrets from the root `.credential.env` and
uses Vite's generated Worker configuration. Only `dist/client/` contains
public assets. Keep the rest of `dist/` private because Worker output can
include a local `.dev.vars`.

Compatible deployments preserve `RobotRoom`'s class name, migration history,
and stored state. Changes to persisted state need a migration and rollback plan.
To roll back, run `./node_modules/.bin/wrangler rollback <version-id>` from
`worker/`, after checking the [compatibility and cleanup constraints](../ERRATA.md).

## Optional phone dial-in

Leave `SIP_CONFIG_ID` blank for browser-only listening. To enable
[phone calls](../docs/architecture.md#how-does-a-phone-call-join), use the
board's existing SFU app and `music` track. Both provider webhooks must
reach the same deployed Worker as the board.

1. Follow [Cloudflare's dial-in setup](https://developers.cloudflare.com/realtime/sfu/features/sip/receive-a-call/#create-a-dial-in-address)
   to create an address in the board's SFU app. Set the webhook to the Worker's
   public HTTPS URL ending in `/webhooks/sip`. Generate a fresh 64-character
   lowercase hex signing secret. Save it as `SIP_SIGNING_SECRET` in the root
   `.credential.env`. Copy the returned `id`, `username`, `password` and
   `sipUri` into `SIP_CONFIG_ID`, `SIP_USERNAME`, `SIP_PASSWORD` and `SIP_URI`.
   Save the password immediately. Cloudflare returns it only once.
2. Set `TWILIO_PHONE_NUMBER` to a voice-capable number on a paid Twilio account
   in E.164 format. Generate a separate random `TWILIO_WEBHOOK_PASSWORD`
   using `openssl rand -hex 32`. The Worker needs no Twilio account token.
   Deploy the Worker with these settings and bring the board online.
3. Configure the number's incoming voice webhook to send an HTTPS POST to
   `https://radio:WEBHOOK_PASSWORD@radio.example.com/webhooks/voice`.
   Replace the host and password with your own. Twilio supports
   [HTTP authentication](https://www.twilio.com/docs/usage/security#http-authentication).
   Keep this URL private. The Worker returns TwiML to collect digits and dial
   Cloudflare. Do not also route this number through a TwiML Bin.
4. With music playing, sign in and look under **Dial in** for the number and
   six-digit PIN. Call and enter the PIN. To try changing songs, select
   **Start listening**, mute the browser locally and **Take control**.
   Pausing the board sends silence to every listener.

Signed-in viewers can see the PIN before starting browser audio. Each board
session gets a fresh PIN. Anyone with the number and PIN can call while the
board is online. Multiple callers can listen at once for up to ten minutes
each, using no browser slots. The count reflects connected calls at the latest
status refresh. [Hang up on the phone](../ERRATA.md#sip-hangup) even if the
page closes or the board stops sending music.

To disable dial-in, disconnect the number, end active calls, clear
`SIP_CONFIG_ID` and redeploy. Vite derives `PHONE_ENABLED` from the validated
local configuration. When disabled, the Worker omits the number and PIN
and returns 404 on both provider webhooks, even with
[old secrets still deployed](../ERRATA.md#optional-phone-configuration).

Twilio bills incoming and SIP minutes. Cloudflare's
[SIP provider connection](https://developers.cloudflare.com/realtime/sfu/features/sip/providers/)
uses TLS for signaling and unencrypted 8 kHz G.711 audio. Cloudflare publishes
the caller's voice as a separate track. The radio never subscribes to it.
Keep webhook bodies, TwiML responses, PINs and phone numbers out of logs.

## Code map

| Change                                                 | Start here                                                                                    |
| ------------------------------------------------------ | --------------------------------------------------------------------------------------------- |
| Application shell and login                            | [App.tsx](src/client/App.tsx), [ui/](src/client/ui/)                                          |
| Board, panels, wire layout and explanations            | [exhibit/](src/client/exhibit/)                                                               |
| Session lifetime, typed API and packet decoding        | [radio/](src/client/radio/)                                                                   |
| Zod schemas and inferred wire types                    | [shared/contracts/](src/shared/contracts/)                                                    |
| Hono routing and authentication                        | [index.ts](src/server/index.ts), [routes/](src/server/routes/), [auth.ts](src/server/auth.ts) |
| Request validation and serializable errors             | [http.ts](src/server/http.ts), [rpc.ts](src/server/rpc.ts)                                    |
| RobotRoom state, controller leases, cleanup and alarms | [room/](src/server/room/)                                                                     |
| SFU requests, allocation receipts and SIP operations   | [realtime/](src/server/realtime/)                                                             |
| Call lifecycle, PINs, verified webhooks and TwiML      | [phone/](src/server/phone/)                                                                   |

### Working on the browser

[use-radio.ts](src/client/radio/use-radio.ts) connects React to
[RadioSession](src/client/radio/session.ts) and attaches the audio element.
The exhibit gives each panel the fields and actions it uses. On small screens
audio and dial-in appear first. On desktop the diagram extends each path to
its panel. The spectrum canvas reads the 25 Hz buffer directly and stops
animating when the signal goes idle.

Each connection has a cancellation signal for negotiation in
[peer.ts](src/client/radio/peer.ts) and [webrtc.ts](src/client/radio/webrtc.ts).
[PersonalAudio](src/client/radio/personal-audio.ts) handles the audio track,
mute and sound recovery. [Membership](src/client/radio/membership.ts) reconciles
status polls with heartbeats and control changes.
[Commands](src/client/radio/commands.ts) matches one pending command by ID.
After five seconds without confirmation it reports a timeout.

### Tooling and imports

[package.json](package.json) and the lockfile pin the TypeScript, React,
Tailwind, Floating UI, Vite and Cloudflare tooling. Vite bundles self-hosted
IBM Plex Sans and Mono from Fontsource with their
[license notices](public/fonts/LICENSE.txt). Wrangler generates
`worker-configuration.d.ts` from bindings and required secret names, including
in CI without real credentials.

Use `@/` for `src/`, `@dev/` for `dev/` and `@tests/` for `tests/` across directories.
Neighboring modules can use `./` imports. Vite and tests share
[dev/aliases.ts](dev/aliases.ts) with matching
[TypeScript paths](tsconfig.paths.json). Preload the alias hook when running
a Node test that imports these modules directly from `worker/`.

```sh
node --import ./dev/register-aliases.ts --test src/client/radio/*.test.ts
```

## Session and media flow

[The connection diagram](../docs/architecture.md#what-does-cloudflare-handle)
shows the order of the board and browser exchanges. The SFU forwards media
and data. The Worker validates HTTP input and uses typed RPC to call
[RobotRoom](src/server/room/robot-room.ts), which serializes SFU mutations
across asynchronous requests.

| HTTP path                                      | Purpose                                                                                                                                     |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `/api/device/{start,channels,ready,heartbeat}` | The board uses its bearer token to publish and renew a session                                                                              |
| `/api/login`, `/api/status`                    | Login issues a signed 24-hour HttpOnly cookie. Status includes metadata before WebRTC connects                                              |
| `/api/viewers`                                 | Join consumes one of eight slots after the SFU returns a valid offer                                                                        |
| `/api/viewers/:id/*`                           | Answer offers, subscribe to audio, renew membership, claim or release control and leave. Each operation also needs the token issued at join |

### Control and cleanup

The room saves the prospective controller's ID with an expired lease before
enabling `canReply` on the SFU's `robot` channel. Only a confirmed grant
activates the 15-second lease. A heartbeat every five seconds renews an active
lease. If the SFU applies a grant but the response is lost, the room still
knows which viewer's permission to revoke before handoff. Failed revocations
stay pending for retry.

SFU allocations can return channel IDs or track mids alongside an error.
The room saves these IDs before validating the response and retries cleanup
before replacing those resources.
Failed viewer cleanup survives eviction. Alarms prioritize expired control
permissions and handle at most one viewer teardown each. Status polling can
restore a missing alarm without postponing an earlier alarm.

### Publisher generations

On a new boot or after 90 seconds without board contact, the room discards
the publisher generation, viewers and controller. The old WebRTC transports
expire independently at the SFU. The room can allocate a new session
immediately. Requests tied to the old generation cannot change its replacement.
Retries of a completed startup with the same boot ID, offer and metadata
reuse its answer. Browsers close obsolete peers when the board goes offline,
its generation changes or the room rejects membership.

[Playback state](src/client/radio/playback.ts) also resets on a generation
change. Within a generation the browser accepts newer metadata revisions from
either HTTPS status or `robot`. Telemetry and spectrum frames carrying a
revision must match it. Track position stays blank until matching telemetry
arrives. See [changing the playlist](../docs/getting-started.md#change-the-playlist).

## Worker tests

Run these from the repository root. They use synthetic inputs and require
neither hardware nor live credentials.

| Command                   | Coverage                                                                                                                                 |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `make check-web`          | Generated bindings, TypeScript, portable Node tests and Prettier. The full `make check` includes this target                             |
| `make test-worker`        | [Runtime tests](tests/runtime/) of the source Worker and Durable Object, including alarms and eviction                                   |
| `make test-worker-bundle` | Production bundle in Miniflare with the built compatibility settings, scheduled lease expiry and disabled dial-in with inherited secrets |

The suites share the [synthetic SFU and API helper](tests/helpers/).
The [Cloudflare Vitest plugin](https://developers.cloudflare.com/workers/testing/vitest-integration/)
runs the source tests in a local Workers runtime with fresh storage per case.
Its [configuration](vitest.config.ts) shares frontend aliases and keeps the
live API proxy off. Update Vitest and the plugin together.

From `worker/`, use `npm test` for portable tests or
`npm run test:worker:watch` to rerun runtime cases as you edit.

## Browser tests

Node 24 runs the TypeScript tests directly. Start a dedicated Chromium
instance in another terminal with a Chrome DevTools Protocol endpoint.
Substitute your installed Chrome or Chromium executable as needed.

```sh
chromium --headless=new --remote-debugging-address=127.0.0.1 \
  --remote-debugging-port=19223 --user-data-dir="$(mktemp -d)" about:blank
```

### Offline fixtures

With `make dev` running, execute the following commands from `worker/`.

```sh
export RADIO_CDP_URL=http://127.0.0.1:19223
RADIO_TEST_URL=http://localhost:11880 node tests/layout.ts
RADIO_TEST_URL=http://localhost:11880 node tests/popovers.ts
RADIO_TEST_URL=http://localhost:11880 node tests/states.ts
```

`layout.ts` and `popovers.ts` supply an offline board fixture. `states.ts`
uses a fixture at the React/session boundary to check geometry, long metadata,
keyboard focus and pending actions. It requires Vite dev mode. Production
builds exclude the fixture entry points.

### Live board

**The live test changes the LED and shared playback.** Close other test
listeners first. From `worker/`, use the deployed Worker origin or the local
URL with `make dev-live`. The test reads `VIEWER_PASSWORD` from the root
`.credential.env`.

```sh
export RADIO_CDP_URL=http://127.0.0.1:19223
RADIO_TEST_URL=https://radio.example.com node tests/live.ts
```

The test opens two listeners and checks audio, spectrum, hardware telemetry,
metadata and controller handoff. Results and screenshots go to ignored
`artifacts/worker/`.

| Optional variable                       | Extra check                                                                            |
| --------------------------------------- | -------------------------------------------------------------------------------------- |
| `RADIO_EXPECT_TRACK='Your track title'` | Match the expected track                                                               |
| `RADIO_EXPECT_PLAYLIST=1`               | Advance with **Next track** without reconnecting                                       |
| `RADIO_EXPECT_AUTO_ADVANCE=1`           | Verify an automatic transition on a short synthetic playlist within the 45-second wait |
