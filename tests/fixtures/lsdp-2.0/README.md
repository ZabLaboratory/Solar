# LSDP/2.0 conformance fixtures (D-11, D-9)

Verbatim copies of the frozen fixtures from `Lumencast/lumencast-protocol`,
branch `Anaïs-Recherche-lsdp-2-freeze`:

- `host-entries.json` — issue #42 corpus, 32 entries (3 accept, 29 reject).
  Blob `e79eaeb7e66cf8b2308fc4abb01ed973c9d91ad0`.
- `number-canon.json` — issue #41, 13 number canonicalisation cases (LSML
  §3 rule 5). Blob `d4836cb01f49b01144873e1d231a03aa79806764`.

Do not edit: re-fetch from the protocol repo if the corpus changes. The
tests in `tests/unit/native-document-lsdp-2-0.test.ts` assert Solar's
`allowedHosts` gate and number rendering against these verdicts.
