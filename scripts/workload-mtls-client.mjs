// Minimal mTLS workload client (Bastion B4 local replay).
//
// Mirrors the Orion workload transport contract documented in
// `orion-workload-identity.md`: one TLS handshake per call (no keep-alive),
// the client certificate presented on every call, and the
// `x-workload-certificate-sha256` header carrying the SHA-256 fingerprint
// of the presented certificate. The server — never the client — is the
// authority on the SAN: a client-supplied `X-Workload-SAN` header is
// never sent, and a spoofed value is ignored by the broker.
import { createHash } from "node:crypto";
import { Agent as HttpsAgent, request as httpsRequest } from "node:https";
import { request as httpRequest } from "node:http";

export function certificateSha256(certPem) {
  const body = String(certPem)
    .replace(/-----BEGIN CERTIFICATE-----/g, "")
    .replace(/-----END CERTIFICATE-----/g, "")
    .replace(/\s+/g, "");
  return createHash("sha256").update(Buffer.from(body, "base64")).digest("hex");
}

/**
 * One mTLS request. `identity` is `{ cert, key, ca }` (PEM strings).
 * Rejects on TLS failure, timeout, or a non-2xx/expected status — the
 * caller decides which statuses are expected.
 */
export function workloadRequest(baseUrl, { identity, method = "GET", path, body, headers = {}, timeoutMs = 10_000 }) {
  const url = new URL(path, baseUrl);
  const payload = body === undefined ? undefined : JSON.stringify(body);
  return new Promise((resolve, reject) => {
    const req = httpsRequest(
      url,
      {
        method,
        headers: {
          ...(payload === undefined ? {} : { "Content-Type": "application/json" }),
          ...(identity
            ? { "x-workload-certificate-sha256": certificateSha256(identity.cert) }
            : {}),
          ...headers,
        },
        cert: identity?.cert,
        key: identity?.key,
        ca: identity?.ca,
        rejectUnauthorized: true,
        // One handshake per call, like the Orion workload transport.
        agent: new HttpsAgent({ keepAlive: false }),
        signal: AbortSignal.timeout(timeoutMs),
      },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          const bytes = Buffer.concat(chunks);
          let json;
          try {
            json = JSON.parse(new TextDecoder().decode(bytes));
          } catch {
            // Binary envelope: no JSON body.
          }
          resolve({ status: res.statusCode, headers: res.headers, bytes, json });
        });
      },
    );
    req.on("error", reject);
    req.on("timeout", () => req.destroy(new Error("WORKLOAD_CLIENT_TIMEOUT")));
    if (payload !== undefined) req.write(payload);
    req.end();
  });
}

/** Plaintext probe: the workload sidecar has no plaintext listener at all. */
export function plaintextProbe(baseUrl, { path = "/", timeoutMs = 5_000 } = {}) {
  const url = new URL(path, baseUrl);
  url.protocol = "http:";
  return new Promise((resolve) => {
    const req = httpRequest(
      url,
      { method: "GET", signal: AbortSignal.timeout(timeoutMs) },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () =>
          resolve({ reachable: true, status: res.statusCode, bytes: Buffer.concat(chunks) }),
        );
      },
    );
    req.on("error", (error) => resolve({ reachable: false, error: error.code ?? error.message }));
    req.end();
  });
}
