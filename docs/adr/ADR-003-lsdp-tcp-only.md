# ADR-003 — Solar speaks LSDP-TCP/2.0-draft2, not LSDP/1

- **Status: Accepted as a state of fact, not resolved as a divergence —
  last verified 2026-12-08.**
- **Repo:** ZabLaboratory/Solar, `@zablab/solar` v3.0.1.

## Context

The published Lumencast specification is **LSDP/1** (v1.1): WebSocket
only, JSON text frames, sub-protocols `lsdp.v1` / `lsdp.v1.1`,
envelope `{"v": 1, "type", "seq"?, "ts"?}`, `snapshot` / `delta` /
`scene_changed` / `error` / `pong`. Solar, by contrast, uses the
byte-pinned Lumencast browser client and **LSDP-TCP/2.0-draft2**: it
reads a fragmented resource snapshot, subscribes to its Merkle hash,
and applies atomic `lsdp.apply/1` notifications. The server is the
native Rust LSDP server (`Lumencast/lumencast-lsdp-native`, `lsdpd`).

## Decision

- Solar does **not** claim to speak LSDP/1. Its documentation, contracts
  and runbooks name LSDP-TCP/2.0-draft2 everywhere the wire is at stake.
- The native Rust server is the only transport authority for Solar;
  no LSDP/1 fallback is implemented.
- The LSDP/1 ↔ LSDP-TCP/2.0-draft2 divergence is an open ecosystem
  risk, not a Solar implementation detail: an LSDP/1 consumer does not
  talk to an LSDP-TCP/2.0 server, and vice versa.

## Consequences

- Do not present Solar as an "LSDP/1 client" in Prism, in the READMEs
  or in the contracts. The exact wire name is LSDP-TCP/2.0-draft2.
- Any new integrator must target the native Rust server and its draft2
  WebSocket binding, documented in
  [docs/development/native-lsdp.md](../development/native-lsdp.md).
- Convergence (a single wire, or an adapter shipped with a migration
  issue and a date) is a P0 ecosystem work item — see
  [WORK-ITEMS.md](../../WORK-ITEMS.md). Until it ships, LSDP-TCP/2.0
  remains a draft: its version number and draft status must stay
  visible in every document that cites it.

## Addendum — LSDP/2.0 freeze (2026-12-09, branch `Anaïs-Recherche-solar-lsdp-2`)

The LSDP/2.0 + LSML 1.2 freeze (`Lumencast/lumencast-protocol`, main
`46bafae4`, 18 decisions D-1 to D-18) renames the wire. Solar's state:

- **Frozen names (D-15) — SETTLED (chantier 2/7, 2026-12-09).** Single
  value: **`lsdp.v2`** for the HELLO `wire` field of the TCP binding
  as well as for the binding name; WebSocket sub-protocol
  `lsdp.v2-ws`, **JSON text frames only, binary forbidden** (§4). The
  tension is resolved: D-15, D-1, ADR 0001 Accepted (option C), the
  spec §2 table and the §3 title all say `lsdp.v2`; only spec §3 line
  139 (`wire: "lsdp/2.0-tcp"`) diverged — a single occurrence, an
  example in a frame list, not a decision; it is a leftover of the
  draft2 naming, fixed by erratum on the `lumencast-protocol` side
  (branch `Anaïs-Recherche-lsdp-2-wire-d15`). `lsdp/2.0-tcp` contains
  `/`, invalid as a sub-protocol token (RFC 6455): it cannot serve as
  the unified name of both bindings. Choosing `lsdp/2.0-tcp` would
  have required rewriting D-15, D-1, ADR 0001 and the §2 table;
  choosing `lsdp.v2` touches a single spec line.
- **Correction D-15 (2026-12-10, décision Mathias).** Le gel ci-dessus
  est renversé : le wire TCP est **`lsdp/2.0-tcp`**, PAS `lsdp.v2`.
  `lsdp/2.0-tcp` contient `/`, invalide comme token de sous-protocole
  WebSocket (RFC 6455) : le token WS reste donc `lsdp.v2-ws` (binding
  JSON texte §4, B1). En entrée, pendant la fenêtre D-15, `lsdp.v2`,
  `draft2` et `LSDP-TCP/2.0-draft2` restaient acceptés ; la fenêtre
  est fermée depuis l'étape 5 (2026-12-10, voir ci-dessous). Solar
  annonce `lsdp/2.0-tcp` (`NATIVE_WIRE`), le client vendored l'envoie
  (`WIRE`) et le manifest packagé le porte ; les contrôles de manifest
  acceptaient les noms transitoires en entrée (retiré à l'étape 5).
- **What is done.** The vendored browser client
  (`vendor/lsdp-native-browser/src/browser.js`) **now sends `lsdp/2.0-tcp`**
  in its HELLO and accepts the server HELLO under `lsdp/2.0-tcp` only
  since step 5 (2026-12-10), which removed the transitional
  `D15-WINDOW` acceptance of `lsdp.v2`, `draft2` and
  `LSDP-TCP/2.0-draft2`; the negotiated name is retained
  (`this.wire`); the byte pin is updated
  (`scripts/check-native-client.mjs`). Solar announces `lsdp/2.0-tcp`
  (`NATIVE_WIRE`, `src/server/native-server.ts`) and requires a
  packaged manifest `wire: "lsdp/2.0-tcp"` (transitional names accepted
  on input until step 5); `NATIVE_WIRE_V2` (the old §3
  name, declared but never used for sending) is removed. The packaging
  scripts (`check-native-package.mjs`, `package-native-server.mjs`)
  and the tooled test fixtures follow the same value.
- **What is NOT done — and why.** The WS sub-protocol is not renamed
  to `lsdp.v2-ws`: the frozen `lsdp.v2-ws` is JSON text, a different
  framing from the current binary. Renaming without the JSON-text
  client (chantier **B1**, rewrite of the vendored client) would offer
  a binding the client cannot honour. B1 is not in this branch.
- **Coordinated deployment sequence (nothing switches alone).**
  Thanks to the transitional acceptance of all three values on input
  on all three sides (server, Solar, Orion — `D15-WINDOW` marker),
  the order inside the window no longer matters: each side can switch
  first without breaking the handshake of the other two. The window
  remains a single planned operation, with an end-to-end handshake
  check after each switch:
  1. The server deploys the `lsdp/2.0-tcp` announcement (+ transitional
     `lsdp.v2` + `draft2` acceptance) and the `lsdp.v2-ws`
     JSON-text endpoint.
  2. The new JSON-text WS client (B1) ships.
  3. Solar switches sending + manifest + pins (this branch).
  4. Orion migrates its client (this branch, via the vendored client,
     already `lsdp/2.0-tcp`).
  5. Removal of the transitional acceptances (`D15-WINDOW`) on all
     three sides: D-15 then applies strictly (`VERSION_MISMATCH` for
     any other name). **DONE on the Solar side 2026-12-10 (this
     branch, step 5)** — the server and Orion removals remain theirs
     to confirm.
- **D-9 — IMPLEMENTED on this branch (chantier 1/7, 2026-12-09),
  merge-blocked on Mathias's confirmation.** The impact report said
  "Solar conformant de facto"; that was true for rendering
  (`JSON.stringify`, 13/13 corpus cases) but false for the tree hash:
  `nativeTreeHash` went through `strictJSON`, which **rejected**
  integers > 2^53 (`UNSAFE_NUMBER`) instead of rounding them (gel
  rule 5). `strict-json.js` (vendored copy, same change as the native
  addons) no longer rejects them: JS numbers already round to the
  nearest float64, so `nativeTreeHash` now rounds per rule 5 and the
  13 `number-canon.json` cases hold end to end
  (`tests/unit/native-document-lsdp-2-0.test.ts`); the byte pin in
  `scripts/check-native-client.mjs` is updated. Same position as
  Vision and the native server. The branch must not merge before
  Mathias confirms D-9 (explicit precision loss, gel §5 point 1).
- **D-11 — corpus in tests.** The 32 `host-entries.json` entries and
  the 13 `number-canon.json` cases are verbatim fixtures
  (`tests/fixtures/lsdp-2.0/`) exercised by
  `tests/unit/native-document-lsdp-2-0.test.ts`. Consequence: the
  historical test host `images.example` is rejected by the corpus
  (reserved `.example` TLD, like `host.example`); the fixtures moved
  to `images.example.com` (the corpus's accepted form).
- **Images (LSML 1.2 §5, T2).** `http:` is now refused for images,
  including on redirect. Known deviation, out of scope:
  `data:image/svg+xml` remains admitted although spec §6.4 rejects it
  ("can carry script"). The qualification harness
  `scripts/qualify-instance-runtime.mjs` serves its fixtures over
  `http://127.0.0.1` and will break under strict refusal — it must
  move to local self-signed HTTPS before being re-run.
- **`since_sequence` resume (dormant).** Prepared on the Solar side
  (`native-lsdp-subscription.ts`, `native-lsdp-runtime.ts`,
  `NativeLSDPOptions.resume`, default `false`) with best-effort
  fallback to the full snapshot on any failure. The current server
  rejects the field (`exact()` validation on `subscribe`): the flag
  must stay OFF until the server announces support.
- **Signed admission: wired on the antenna path (2026-12-10, step 5
  push): `sceneLibraryResolver(library, { capsuleTrustStore })` +
  `OrionSceneControlConfig.capsuleTrustStore`, opt-in, fail-closed;
  see [signed-admission-state.md](../contracts/signed-admission-state.md).**
- **`orion/state` → scene consumer: see
  [orion-scene-control.md](../development/orion-scene-control.md).**
