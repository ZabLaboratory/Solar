/**
 * Node-only trust-store loading (`lsdp-trust-roots/1` from a file).
 *
 * Kept in its own module — and out of `signed-capsule.ts` — so the
 * verifier stays runnable in the browser (WebCrypto, no `node:fs`). Only
 * the Node server (`src/server/native-server.ts`) imports this module:
 * `resolveCapsuleTrustStore` turns `capsuleTrustStorePath` from the
 * scene-control config into the parsed store the antenna resolver
 * verifies against.
 *
 * The file is deployed by the operator; it is never supplied by a bundle
 * and never fetched. The shipped seed is `config/trust-roots.example.json`
 * (zero keys — fail-closed by construction). Policy:
 * `docs/trust-roots-policy.md` in the native server repo (reference) and
 * the decision record `TOUT-7-CAPSULE-TRUST.md`.
 */

import { readFileSync } from "node:fs";
import {
  TRUST_FORMAT,
  parseTrustStore,
  type TrustStore,
} from "./signed-capsule";

/** Read and parse a `lsdp-trust-roots/1` file. Throws on any problem. */
export function loadTrustStoreFromFile(path: string): TrustStore {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    throw new Error(
      `cannot read trust store ${path}: ${(error as Error).message}`,
    );
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Error(`trust store ${path} is not valid JSON`);
  }
  try {
    return parseTrustStore(value);
  } catch (error) {
    throw new Error(
      `trust store ${path} is not a valid ${TRUST_FORMAT} document: ${(error as Error).message}`,
    );
  }
}

/**
 * Resolve the effective trust store from the scene-control config: the
 * inline store wins, otherwise the seed file at `capsuleTrustStorePath`
 * is loaded once at startup. Both set is ambiguous. Neither set means
 * legacy behaviour (no capsule check). Throws on any problem.
 */
export function resolveCapsuleTrustStore(config: {
  capsuleTrustStore?: TrustStore;
  capsuleTrustStorePath?: string;
}): TrustStore | undefined {
  if (config.capsuleTrustStore && config.capsuleTrustStorePath)
    throw new Error("ORION_SCENE_CONTROL_TRUST_STORE_AMBIGUOUS");
  return (
    config.capsuleTrustStore ??
    (config.capsuleTrustStorePath
      ? loadTrustStoreFromFile(config.capsuleTrustStorePath)
      : undefined)
  );
}
