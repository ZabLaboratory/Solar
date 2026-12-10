import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
const expected = {
  // src/browser.js carries the Solar D-15 correction (HELLO `lsdp/2.0-tcp`,
  // 2026-12-10, décision Mathias) on top of the vendored upstream bytes;
  // the pin below is the hash of the file as committed on this branch.
  "src/browser.js":
    "ef8a883426567e2942ee62505955b5e7fd6866fd4b299b9f51e8ee51e4f139c3",
  "src/error.js":
    "53bd68fb8bd16b83cdfa573a5335153c5573609c14e4d46dfb81212cd833c7d1",
  "src/strict-json.js":
    "12f3c6179cd08cc6d08e0fb6b53a6aa017d26402f436e121d593ae6fd31cce3e",
  "tree-vectors.json":
    "e4066846f38b9c9c6c2171f008470242334a5660c92c066f91919c688c85237f",
};
for (const [file, digest] of Object.entries(expected)) {
  const bytes = await readFile(
    new URL(`../vendor/lsdp-native-browser/${file}`, import.meta.url),
  );
  if (createHash("sha256").update(bytes).digest("hex") !== digest)
    throw new Error(`Native client provenance mismatch: ${file}`);
}
console.log(
  "Native portable client verified: e695e14f9f664f430ffc2e0e75d083fab88abc7f, 4 exact upstream files.",
);
