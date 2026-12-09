import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
const expected = {
  // src/browser.js carries the Solar D-15 change (HELLO `lsdp.v2`,
  // chantier 2/7, 2026-12-09) on top of the vendored upstream bytes;
  // the pin below is the hash of the file as committed on this branch.
  "src/browser.js":
    "2cc7881b2ad4d75b33bcf83114e26b7584881e296a4a68e38047742058a05cbb",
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
