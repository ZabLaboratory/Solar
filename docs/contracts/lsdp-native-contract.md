# Native LSDP contract (as used by Solar)

> **Status — last verified: 2026-12-10 (correction D-15).**
> Wire: **`lsdp/2.0-tcp`** (D-15, décision Mathias 2026-12-10 : le wire
> TCP est `lsdp/2.0-tcp`, pas `lsdp.v2` — valeur du 2026-12-09,
> renversée ; le token WS `lsdp.v2-ws` est inchangé). Server: native
> Rust LSDP server (`Lumencast/lumencast-lsdp-native`, `lsdpd`). This
> is **not** LSDP/1 (JSON WebSocket, published spec). See
> [ADR-003](../adr/ADR-003-lsdp-tcp-only.md). Since step 5
> (2026-12-10) the D-15 window is closed: only the `lsdp/2.0-tcp`
> HELLO is accepted on input; `lsdp.v2`, `draft2` and
> `LSDP-TCP/2.0-draft2` are refused.

## 1. What Solar expects from the server

- A complete LSML resource, read via the server's draft2 WebSocket
  binding.
- A fragmented resource snapshot, then a subscription to that
  snapshot's Merkle hash.
- Atomic `lsdp.apply/1` notifications, applied in order, with
  verification of every intermediate hash and no resynchronisation in
  the nominal case (512 distinct transactions paced over 2500 ms in
  the 5 October 2026 qualification).
- Native receipts (ACKs) identifying transaction and state.

## 2. What Solar provides to the server

- `nativeLSDP: { url, resource, selector? }` (required by `mount()`).
  `selector` pins one entry in `solar/generations` or
  `solar/sessions`; unlinked entries never redirect the renderer. Test
  sessions subscribe to `solar/sessions` with the real Orion API
  session ID as selector; closing that entry clears the renderer.
- Program and Preview use distinct resources, stable per role.

## 3. Resume rules

- A snapshot that became stale during render preparation is re-read
  (four bounded attempts, hash checks intact).
- A transaction of uncertain outcome is not re-emitted under a new
  identity.
- The resume demonstrated in the qualification is within the validity
  of real references (five minutes) and of readiness (one minute); no
  offline Blue authority of indefinite duration is added.
- `since_sequence` resume (LSDP/2.0 freeze, prepared, **dormant**):
  `NativeLSDPOptions.resume` (default `false`) attempts a replay
  (`subscribe` with the current `stateHash` + `since_sequence`) before
  the full snapshot; any failure (`VERSION_GAP`, unknown field, lost
  connection) falls back to the full snapshot. The current server
  rejects the field: the flag must stay OFF until the server announces
  support. See [ADR-003](../adr/ADR-003-lsdp-tcp-only.md).

## 4. `orion/state` → scene consumer

- `SolarReceptionServer.startOrionSceneControl(config)` wires the
  `orion/state` consumer (`orion.scene-control.v1`) to the `orion/state`
  resource: each decision `{scene_id, scene_version, stream_id}` on a
  `program` / `preview` lane is applied in order, with idempotence
  (activation id / `stream_id`), a single retry on `BASE_MISMATCH`,
  and fail-closed stop on a refused patch. Two modes: **patch**
  (counter `/defaults/<counterKey>`, behaviour of the 2026-12-08
  bench) and **swap** (with `SceneResolver`: load the LSML by
  `scene_id` + `scene_version` from the scene library, verify by
  re-reading). Not auto-started: the Prism host calls it explicitly.
  See [orion-scene-control.md](../development/orion-scene-control.md).

## 5. Out of contract

- The mTLS / delegation broker flow was not exercised in the 5 October
  2026 qualification.
- The 404 obtained with the operator bearer on a broker-only locator
  is the expected refusal; it does not prove an absence of artefacts.
- The exhaustive immediate-burst delivery of the native subscription
  buffer and the server's internal apply time are not deduced from the
  paced proof (the historical burst — 512 native ACKs in 507 ms, 108
  intermediate events before resynchronisation — is not re-qualified
  by the paced test).
- LSDP server authentication / TLS is outside this contract: it
  belongs to the native server and its deployment, not to Solar.
