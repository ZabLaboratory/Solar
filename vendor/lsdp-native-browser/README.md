# Native LSDP browser transport

Portable client files and conformance vectors from
`Lumencast/lumencast-lsdp-native`, revision
`e695e14f9f664f430ffc2e0e75d083fab88abc7f` (0.0.0-draft.2).
Apache-2.0; LICENSE is included. The adjacent declaration is Solar-owned.

**Exception (chantier 2/7, 2026-12-09) :** `vendor/lsdp-native-browser/src/browser.js` is no
longer byte-identical to upstream — it sends the frozen HELLO wire
`lsdp.v2` (D-15) and accepts the transitional HELLO names
`lsdp/2.0-tcp` / `LSDP-TCP/2.0-draft2` inbound. The other three
pinned files (`vendor/lsdp-native-browser/src/error.js`, `vendor/lsdp-native-browser/src/strict-json.js`,
`tree-vectors.json`) remain byte-identical to upstream.
`scripts/check-native-client.mjs` pins the current bytes of all
four files.

This local vendor boundary avoids a machine-specific npm file dependency on the
private upstream package. It includes neither a JS server nor the Node addon.
Solar connects to the real Rust lsdpd process using the frozen wire
`lsdp.v2` over WebSocket. Refresh the three portable files together and run the Rust interop
test after an upstream protocol update. `scripts/check-native-client.mjs`
verifies pinned bytes. The browser Merkle hash implementation in Solar follows
upstream spec/02-data.md and is checked against these upstream vectors and Rust.

The four pinned upstream Git blobs use CRLF. Their exact bytes are retained with
scoped `-text` attributes; checkout normalization must not alter their digests.
