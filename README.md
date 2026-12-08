# Solar

**Versioned scene render runtime for Prism preview, on-air control and Pulsar CEF browser sources.**

## Status

Last verified **2026-12-08**. Package `@zablab/solar` **v3.0.1**. Last commit
2026-11-21 (PR #90, "Integrate verified native scene presentation and Vision
provenance"). Status: **active, qualified locally, not yet integrated into
Prism.**

Local qualification verdict (5 October 2026):
`PASS_LOCAL_READY_FOR_PRISM_INTEGRATION` — ready for Prism integration, not a
production claim. See [local maturity and evidence](docs/development/maturity.md).

## Documentation

All documentation lives under [`docs/`](docs/README.md): architecture
([overview](docs/architecture/overview.md)), decisions
([ADR-002](docs/adr/ADR-002-solar-vision-single-render-path.md),
[ADR-003](docs/adr/ADR-003-lsdp-tcp-only.md)), contracts, runbooks
([Prism integration](docs/runbooks/prism-integration.md),
[render incident](docs/runbooks/incident-render.md)), the
[Solar / Vision security proposal](docs/proposals/solar-vision-security.md)
and [work items](docs/work-items.md).

## What Solar is

Solar is the host-side LSDP scene client for Zab broadcast hosts. The native
LSDP resource supplies the authoritative scene id, `scene_version` and live
leaf state; Solar fetches that exact published LSMLZ revision from ZabCanvas
and mounts it in Vision. Scene changes use the next authoritative LSDP
snapshot.

Once a mutation arrives over LSDP, Solar verifies and applies it, then Vision
renders it. This mutation contract is independent of its producer: no Orion
query, producer acknowledgement or `x-orion` projection is required. Solar's
reception and presentation events identify the native transaction and state;
they do not carry producer projections. Scene-selection coordination is a
separate contract.

## What Solar is not

- **Not a second render engine.** Vision is the only renderer; Solar hosts it.
  There is a single render path — Solar and Vision are not two engines doing
  the same job.
- Solar does not compile Blue, does not request or render compiled scene
  bundles, and does not retain a React tree.
- Solar does not execute Blue programs. Blue execution stays on its validated
  server path (Orion); Blue declaration and validation pins arrive with the
  ZabCanvas source manifest, and its LSML mutations arrive through LSDP.
- Solar is not standalone: it depends on the native LSDP server (Rust) and on
  ZabCanvas for exact source acquisition.
- Solar is not yet in production: Prism integration remains to be done.

## Where Solar sits

```
Figma (lumencast-figma) → LSML / LSMLZ
  → ZabCanvas (authoring, revisions, signed capsules, LSMLZ bundles)
  → Orion (executes Blue, publishes LSML mutations over native LSDP)
  → Solar (host-side LSDP client, fetches the exact LSMLZ revision by scene_version)
  → Vision (parses LSML/LSMLZ, retained scene, GPU rendering)
  → complete front canvas for CEF / Prism preview / Pulsar on-air
```

## How Solar and Vision work together

Vision owns LSML/LSMLZ parsing, retained scene state, assets and GPU
rendering. Solar owns the LSDP connection, pinned source acquisition, local
capture and receive-only peer streams, and camera texture updates. A scene
change is an LSDP state transition, not a compiled re-render.

Vision's presenter module and WASM engine are served from `public/vision/` and
copied into `dist/host/vision/` only by the host build. The library build
disables Vite's public-directory copy. `npm run check:layout` rejects duplicate
Vision assets, missing or changed copies, and every collision when the host is
promoted to the installed runtime root. It runs at build completion, in
`check:bundle`, before npm packing and immediately before release archive
creation. The four engine/host files are SHA-256 pinned in
public/vision/vision-assets.json. The generated JS and WASM are pinned from the
signed Vision source revision in `vision-assets.json`. Vision now measures
intrinsic image dimensions from admitted assets during layout, including linked
image sources and live-media descriptors. Its separate Vision3D API is not
exposed by this 2D host. Regenerate the checked-in assets from the configured
`lumencast-vision` source after changing its Rust or presenter code, then run
`npm run check:bundle`.

## Public API

```ts
import { createCanvasSceneSourceProvider, mount } from "@zablab/solar";

const handle = mount({
  target: document.getElementById("scene")!,
  nativeLSDP: { url: "ws://127.0.0.1:4007/lsdp", resource: "solar/program" },
  token: showToken,
  mode: "broadcast",
  sceneSourceProvider: createCanvasSceneSourceProvider({
    apiUrl: "https://zabgate.cyell.dev/canvas/api/v1",
    token: canvasToken,
  }),
});

handle.setToken(rotatedShowToken);
handle.disconnect();
```

The source provider requests by scene id, pins every fetch to the LSDP
`scene_version`, verifies response identity and hashes, and carries the
revision's Blue manifest beside the LSMLZ bytes. `createCachedSceneSourceProvider`
and `FileSceneSourceStore` now preserve verified immutable sources/assets/Blue
closure through that same boundary when supplied by the application host.
The standalone Solar host acquires the selected scene directly and performs no
catalog synchronization or inactive-scene preloading. Launcher synchronization
and account-scoped local source storage remain an integration task.
See [source cache](docs/development/source-cache.md).

Native Lumencast LSDP supplies the complete live LSML document. The mount
requires `nativeLSDP: { url, resource, selector? }`; the standalone host accepts
`/host.html?lsdp=<encoded-ws-url>&resource=scene`. `selector` pins one entry in
`solar/generations` or `solar/sessions`; unrelated entries never retarget the
renderer. Solar uses the byte-pinned Lumencast browser client and
`LSDP-TCP/2.0-draft2`; it reads a fragmented resource snapshot, subscribes at its
Merkle hash, and applies atomic `lsdp.apply/1` notifications. See
[native local development](docs/development/native-lsdp.md) for the Rust server
launcher and mutation endpoint.

A trusted physical lane host may also set `nativeComposition: { width, height }`
and `nativeCompositionLSDP: { url, resource: "solar/composition", graph: "A" | "B",
producer_id }`. The separate LSDP resource carries an active-scene composition
plan derived by Solar from the same LSML snapshot; Main owns the producer claim
for that physical host. This opt-in metadata path does not alter LSML snapshots
nor mutation receipts. It is a planning/publication contract, not a claim of
completed native Solar-band rendering: the current Pulsar consumer still
rejects unsupported surface, mask and blend content.

The `@zablab/solar/server` entry runs in a Node 22+/Electron-main host. It owns
the packaged Rust receiver, injects declared Solar/Orion resources and waits for
real protocol readiness. The browser entry never creates a process. Full LSML
is delivered to the existing native `state` route, where Rust computes the diff;
explicit operations use atomic application transactions. The application host owns one shared instance and supplies TCP to Orion and
WebSocket to Solar; wiring the installed Prism lifecycle remains its integration task.

## Host configuration

The served host gets its scene identity only from LSDP. A trusted embedding host
sets `globalThis.__SOLAR_CONFIG__ = { nativeLSDP, canvasApiUrl, canvasToken }` before
loading Solar. The default Canvas API is ZabGate's `/canvas/api/v1`; if no
Canvas-specific token is configured, Solar reuses the show token. Every mode
uses the same Vision scene path. Test sessions subscribe to `solar/sessions`
with the actual Orion API session ID as selector; closing that entry clears
the renderer. Program and Preview use separate role-stable resources.

## Development and checks

```bash
npm ci
npm run dev
npm run lint
npm run typecheck
npm run check:architecture
npm test
npm run build
npm run check:bundle
```

`npm run build` emits the public ESM API and a self-contained host page for
Orion static serving and Pulsar CEF. The peer-viewer compatibility dependency
is bundled from its WebRTC-only entry; its compiled-bundle renderer is not used.

Unit checks cover native snapshots/mutations, exact scene revision acquisition,
Vision activation, Blue manifest identity and camera/peer texture updates.
They do not prove authenticated production access, physical camera behavior,
Pulsar composition or deployment. Cache storage and exact offline reads are
available through exported adapters with bounded storage; startup synchronization
is not wired into the standalone host.
Prism integration remains outside this scope.

- [Qualification native, CEF et paquet installé](docs/runbooks/qualification.md)
- [Maturité locale et preuves](docs/development/maturity.md)
- [Architecture and current code index](docs/development/architecture.md)
- [Code, symbols and consumers](docs/development/code-map.md)
- [Maintenance and qualification tools](scripts/README.md)

`npm run code:map` refreshes the derived index; `npm run code:check` rejects drift.
`npm run code:read -- <path-or-symbol>` and `npm run code:find -- <query>` inspect
the current source graph. `npm run check:architecture` also verifies active local
documentation and named commands. Historical ADRs and evidence describe their own
candidate, not the current runtime.

## Limits, honestly

- Qualification is local only (5 October 2026): 512 distinct transactions
  paced over 2500 ms, 137 then 144 distinct states per second, 60 frames / 60
  counter values verified frame by frame, ~191 unit tests. It does not prove
  authenticated production access, physical camera behaviour, Pulsar
  composition or deployment.
- Pulsar still rejects unsupported surface, mask and blend content — Vision →
  Pulsar parity is not established.
- The Vision checkpoint states explicitly: no proof of universal pixel parity
  with Solar, no hard 10 ms bound for all scenes, physical scanout not
  measured.
- The deployed Canvas source route answered 404 in the qualification proof;
  the mTLS / delegation-broker flow was not exercised.
- Launcher synchronisation and account-scoped local source storage remain
  integration tasks.

## Open issues

- [#5](https://github.com/ZabLaboratory/Solar/issues/5) — chore(ci): decouple
  check-bundle-size from `@lumencast/runtime` chunk names (low priority, open
  since 2026-06-04).

## Related repositories

- [Lumencast/lumencast-vision](https://github.com/Lumencast/lumencast-vision) —
  the Vision renderer (Rust, retained GPU) that Solar hosts
- [Lumencast/lumencast-protocol](https://github.com/Lumencast/lumencast-protocol) —
  LSDP/1 and LSML specifications
- [Lumencast/lumencast-lsdp-native](https://github.com/Lumencast/lumencast-lsdp-native) —
  native LSDP server (LSDP-TCP/2.0-draft2) Solar connects to
- [ZabLaboratory/Orion](https://github.com/ZabLaboratory/Orion) — show runtime,
  executes Blue and publishes LSML over LSDP
- [ZabLaboratory/ZabCanvas](https://github.com/ZabLaboratory/ZabCanvas) — scene
  authoring, revisions and LSMLZ bundles
- [ZabLaboratory/Prism](https://github.com/ZabLaboratory/Prism) — control
  station, the integration target for Solar
- [ZabLaboratory/Pulsar](https://github.com/ZabLaboratory/Pulsar) — headless OBS
  diffusion, CEF consumer of Solar's front canvas
- [ZabLaboratory/Blue](https://github.com/ZabLaboratory/Blue) — blueprint engine
  whose programs Orion executes
