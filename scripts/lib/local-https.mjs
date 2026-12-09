/**
 * Local self-signed HTTPS for qualification harnesses (Solar chantier 5/7).
 *
 * Since the LSDP/2.0 freeze Solar refuses `http:` image URLs
 * (`native-document.ts`), so a harness that serves its image fixtures over
 * plain `http://127.0.0.1` no longer qualifies anything — every remote
 * image is refused before fetch. The fixtures must be served over HTTPS,
 * and the only certificate a loopback harness can mint on its own is a
 * self-signed one.
 *
 * `ensureLocalHttpsCert(cacheDir)` mints (once, via the `openssl` CLI)
 * an RSA-2048 cert for `127.0.0.1` + `localhost` (SAN IP + DNS) and caches
 * it as `local-https-key.pem` / `local-https-cert.pem` in `cacheDir`. A
 * cached pair is reused while it is still valid; an expired pair is
 * regenerated. Nothing here is ever shipped or trusted outside the
 * harness: Playwright runs the qualification page with
 * `ignoreHTTPSErrors: true`, and the cert never leaves the cache dir.
 */
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:https";
import { resolve } from "node:path";

export const LOCAL_HTTPS_KEY_NAME = "local-https-key.pem";
export const LOCAL_HTTPS_CERT_NAME = "local-https-cert.pem";

function certStillValid(certPath) {
  try {
    execFileSync(
      "openssl",
      ["x509", "-in", certPath, "-noout", "-checkend", "0"],
      {
        stdio: "ignore",
        timeout: 10_000,
      },
    );
    return true;
  } catch {
    return false;
  }
}

/**
 * Return `{ key, cert, keyPath, certPath }` for a loopback self-signed
 * certificate, minting it with openssl when the cache is missing/expired.
 */
export function ensureLocalHttpsCert(cacheDir) {
  mkdirSync(cacheDir, { recursive: true });
  const keyPath = resolve(cacheDir, LOCAL_HTTPS_KEY_NAME);
  const certPath = resolve(cacheDir, LOCAL_HTTPS_CERT_NAME);
  if (existsSync(keyPath) && existsSync(certPath) && certStillValid(certPath)) {
    return {
      key: readFileSync(keyPath),
      cert: readFileSync(certPath),
      keyPath,
      certPath,
    };
  }
  const tmpKey = `${keyPath}.tmp`;
  const tmpCert = `${certPath}.tmp`;
  execFileSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-keyout",
      tmpKey,
      "-out",
      tmpCert,
      "-days",
      "365",
      "-nodes",
      "-subj",
      "/CN=127.0.0.1",
      "-addext",
      "subjectAltName=IP:127.0.0.1,DNS:localhost",
    ],
    { stdio: "ignore", timeout: 30_000 },
  );
  // Atomic-ish publish: rename only after both files exist.
  if (!existsSync(tmpKey) || !existsSync(tmpCert))
    throw new Error("local-https: openssl did not produce a certificate");
  writeFileSync(keyPath, readFileSync(tmpKey));
  writeFileSync(certPath, readFileSync(tmpCert));
  return {
    key: readFileSync(keyPath),
    cert: readFileSync(certPath),
    keyPath,
    certPath,
  };
}

/** An `https.Server` serving `handler` on loopback with the cached cert. */
export function createLocalHttpsServer(cacheDir, handler) {
  const { key, cert } = ensureLocalHttpsCert(cacheDir);
  return createServer({ key, cert }, handler);
}

/** mtime helper used by the test to prove the cache is reused. */
export function certMtimes(cacheDir) {
  return {
    key: statSync(resolve(cacheDir, LOCAL_HTTPS_KEY_NAME)).mtimeMs,
    cert: statSync(resolve(cacheDir, LOCAL_HTTPS_CERT_NAME)).mtimeMs,
  };
}
