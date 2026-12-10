# Solar native reception host

This Node/Electron-main entry owns the unchanged Lumencast Rust process. It is
separate from the browser renderer. A single instance accepts declared resources
for Solar and Orion; neither consumer launches a second daemon.

`SolarReceptionServer.start()` injects resource seeds and typed local routes over
stdin, waits for listeners and checks native capabilities. `readCurrent()` requests the current tree and
its native hash together on a shared loopback LSDP connection. An active immutable
LSML witness is returned only after a separate native subscription confirms that
exact hash. A missing or conflicting witness falls back to reading the full tree. Reads above the
512 KiB receipt budget use streamed snapshots. Closing the receiver closes the
reader and invalidates pending results. `replace()` sends the full desired LSML to Rust's existing
state route, which computes the diff. `apply()` sends explicit operations with a
baseline precondition. `stop()` cancels requests and reaps the owned process.

The receiver also accepts the exact `solar/composition` resource with type
`solar.native-composition/1`. Its declared seed and full replacements must satisfy
the same `solar.native-composition.state/1` envelope used by the browser publisher:
only A/B producer claims and their owned A/B graphs are valid. Arbitrary resource
types, this type on another target, and malformed seeds are rejected before the
native process starts. `apply()` retains native atomic patch and hash-precondition
semantics for producer claims and graph updates; consumers read/watch the one Rust
resource. Recovery restores the declared empty composition seed, so the active
publisher must republish its current graph. The built host contract advertises
`solar.native-composition.resource.v1` for package admission; this does not change
the `solar.host.v2` protocol or the LSML renderer. The real-process regression is
`scripts/test-composition-reception.mjs` with an exact `lsdpd` binary path.

The application main host is the lifecycle authority: supply its local HTTP origin, distribute the
TCP/WebSocket addresses and invalidate readiness on terminal `onFailure`.
Rust alone owns accepted resource state. A failed child is replaced on the same
ports with empty scene resources and declared control-state seeds. Producers must
republish the active selection; no previously accepted scene is restored.
Explicit consumer watchers reconnect; `status()` exposes recovering/ready,
and `onRecovery` reports attempts. Recovery defaults to three bounded attempts.
An individual watch failure resynchronizes against the live receiver. It never
restarts a healthy child from the watcher's older state. Child exit or a
failed readiness probe remains the authority for process recovery. Watched state
uses immutable path copies and cached normative hashes, shared with Solar's reader.
Read snapshots of the currently active LSML identity reuse bounded, verified subtree
digests. A different scene identity replaces that resource's digests, and receiver
shutdown clears them. Full read snapshots are still independently validated and hashed;
the original returned state remains unchanged for callers.
`recoveryAttempts: 0` retains an explicit fatal-exit policy. `stop()` cancels
recovery and reaps children. Explicit stop/start seeds the original state.
No journal, outbox or mutated LSML is written. A lost parent cannot recover live
RAM; Orion re-admits immutable sources using its desired selection file instead.

The installed runtime resolves `native/manifest.json` and checks the platform
binary's SHA-256. Runtime startup requires neither Cargo, esbuild nor a Lumencast
source checkout. `scripts/package-native-server.mjs` supplies that release artifact.
Unit and real-native integration checks live with Solar's tests/scripts.

`FileSceneSourceStore` is the Node adapter for immutable source capsules. It
publishes once by same-directory staging/link and accepts only opaque SHA-256 keys.
Identical concurrent writes succeed; conflicting bytes preserve the accepted file.
The cached provider verifies each capsule before reuse. Supply a per-account
application directory and retention policy. No credential/live mutation is saved.
This store does not replace Orion's signed Blue/source admission or daemon lifecycle.

## Installation fonts

`installation-fonts.ts` owns immutable font files under the installation user-data
`Solar/fonts` directory. It enumerates packaged editor fonts, Windows system and
per-user font directories, and registered external Windows font paths from
`windows-fonts.ts`. Only new/modified sources are copied and content-addressed;
unchanged files reuse the installation index. TTF/OTF/TTC/WOFF/WOFF2 are admitted.
Malformed or incompatible cache indexes are reconstructed from installed sources;
genuine filesystem failures remain errors. A requested corrupt or missing cached
copy is atomically repaired from a still-matching installed source, including
equal-length corruption. Changed source bytes are never returned under an old
digest. Valid warm preparation still reuses metadata without hashing all fonts.
`report.indexRecovered` and `report.repaired` expose these recovery events.
Legacy Windows FON/FNT bitmap files are reported as unsupported. The authenticated
`<fontCatalog.url>/report` endpoint and `SolarReceptionServer.status().fonts`
expose preparation state, deduplicated prepared file/byte counts, source reads and
reuse, extension-based exclusion counts, repaired files and capacity limits.
Diagnostics contain no source paths or catalogue token. A failed startup retains
its bounded preparation failure code after cleanup. Prepared files are not a
claim that a browser engine has registered every font; engine registration remains
measured separately. The file catalogue is bounded to 2,048 distinct files,
1 GiB of encoded bytes and 64 MiB per source file; the report states these actual
limits rather than promising unrestricted coverage. The authenticated
loopback catalogue belongs to the receiver lifecycle and has explicit origin,
file-count, byte and digest checks. No scene data is written to this catalogue.
The browser receives its endpoint through `ReceptionConnection.fontCatalog`.
`tests/unit/installation-fonts.test.ts` covers cold/warm preparation, incremental
additions, deduplication, endpoint authorization and corrupt file rejection.

`SolarReceptionServer.replace` validates portable JSON, Unicode, safe numbers and
the native depth/node budgets before its route transaction. It does not compute a
Merkle hash whose result would be discarded: the Rust receiver hashes the accepted
resource, and subscribers continue checking normative before/after hashes. Snapshot
read verification and initial resource checks retain their existing Merkle hashes.

## Launcher scene library

`SceneSourceLibrary` owns immutable sources only. Its directory is partitioned by
SHA-256(gateway, stable account id); no token is persisted. `synchronize` walks every
accessible catalogue page and verifies current descriptors before disk reuse.
Each catalogue pass performs capsule decoding, integrity checks and encoding on one
lazily created Node worker. Its parent owns network access and index publication.
Cancellation rejects pending codec operations and terminates the worker.
Sources include the published LSMLZ assets and complete Blue closure. A completed
pass atomically publishes its index and prunes obsolete capsules; interrupted passes
never publish a partial catalogue. An index on disk cannot authorize reads after restart.
`read` serves only revisions admitted by the current pass. `revoke` clears admission.
The application owns launch waiting, refresh cadence and abort on account/logout.
Tests exercise 75 scenes, unchanged transfers, revised sources, removals and cancellation.


For active LSML reads the host follows the current physical resource and applies
its verified LSDP changes to an immutable document. Before returning that
document it opens a short-lived subscription at its exact tree hash on the
local Rust receiver. A changed hash, a concurrent confirmation or a missing
witness falls back to the native snapshot read. Empty resources, failed watches
and receiver shutdown release the witness. The local reception probe covers
concurrent reads, independent confirmation and replacement.

Prism obtains registry v1 scene IDs from `SceneSourceLibrary.listSceneIds()`. The snapshot uses the same in-memory authorization index as exact-version reads. A new session starts empty and revocation immediately clears the list.
