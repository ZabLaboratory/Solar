// Mock ZabGate workload broker (Bastion B4 local replay).
//
// Implements the wire contract documented in ZabGate
// `docs/runbooks/workload-delegation.md` (ADR-BLUE-012 R6) and Orion
// `docs/runbooks/orion-workload-identity.md`, on loopback, with
// locally-generated test material only:
//
// - mTLS termination: the dedicated workload CA, exact SPIFFE SAN
//   `spiffe://zab/workload/orion/production/orion-1`, clientAuth EKU,
//   certificate SHA-256 fingerprinting, revocation deny-list. The
//   verified SAN comes from the presented certificate, never from a
//   client-supplied `X-Workload-SAN` header (spoofed values are recorded
//   and ignored). No plaintext listener exists.
// - `POST /internal/v1/workload/delegations/mint` — verifies the Canvas
//   `zabcanvas.resolved-scene-ref.v1` JWS (strict profile, see
//   `verify-resolved-scene-ref.mjs`) and mints a Gate delegation JWS
//   (ES256, `zabgate-auth-context+jws`, `retry_sequence: 0`,
//   `deadline`/`exp` = now + TTL, default 300 s — the real 5 minutes).
// - `POST /internal/v1/workload/delegations/{jti}/canvas` — verifies the
//   delegation, reserves atomically, performs exactly one confined Canvas
//   GET (locator under the configured prefix), then finalizes. A second
//   call with the same `jti` is rejected (use-once).
// - `POST /internal/v1/workload/delegations/{jti}/reconcile` — reads
//   state only, never emits another Canvas request.
//
// TEST MATERIAL ONLY: the CA, server/client certificates and the Gate
// signing key are generated per run (openssl / in-process P-256) and must
// never leave the loopback replay. This mock proves the client logic
// against a spec-faithful broker; it is not the real broker, and a pass
// here does not close B4 — see `docs/runbooks/bastion-b2-b8-evidence.md`.
import { execFileSync } from "node:child_process";
import { createHash, generateKeyPairSync, sign, verify } from "node:crypto";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { createServer as createHttpsServer } from "node:https";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { certificateSha256 } from "./workload-mtls-client.mjs";
import { verifyResolvedSceneRef } from "./verify-resolved-scene-ref.mjs";

export const WORKLOAD_SAN = "spiffe://zab/workload/orion/production/orion-1";
export const WORKLOAD_SAN_WRONG = "spiffe://zab/workload/orion/production/orion-2";
export const WORKLOAD_LOCATOR_PREFIX = "/api/v1/scenes/";
export const GATE_DELEGATION_KID = "gate-local-01";
export const GATE_DELEGATION_TYP = "zabgate-auth-context+jws";

/** Deterministic mock Canvas envelope bytes for a locator. */
export function canvasEnvelopeBytes(locator) {
  const match = /^\/api\/v1\/scenes\/([^/]+)\/resolved-scene-ref\/([^/]+)$/.exec(locator);
  if (!match) return undefined;
  return Buffer.from(
    JSON.stringify({
      schema: "zabcanvas.envelope.v1",
      locator,
      scene_id: match[1],
      ref_id: match[2],
      payload: "mock-canvas-envelope",
    }),
  );
}

function openssl(args, cwd) {
  execFileSync("openssl", args, { cwd, stdio: "pipe" });
}

function writeExtFile(path, lines) {
  writeFileSync(path, lines.join("\n") + "\n");
}

/**
 * Generate a test CA + server cert + client certs (good SAN, wrong SAN,
 * no EKU) with openssl. Private keys are chmod 0600. Returns the paths
 * and PEM contents.
 */
export function generateWorkloadTestCerts(dir) {
  mkdirSync(dir, { recursive: true });
  openssl(
    ["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:P-256",
      "-keyout", "ca-key.pem", "-out", "ca.pem", "-days", "2", "-nodes",
      "-subj", "/CN=zab-workload-test-ca"],
    dir,
  );
  const issue = (name, subj, extLines) => {
    openssl(
      ["req", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:P-256",
        "-keyout", `${name}-key.pem`, "-out", `${name}.csr`, "-nodes",
        "-subj", subj],
      dir,
    );
    writeExtFile(join(dir, `${name}.ext`), extLines);
    openssl(
      ["x509", "-req", "-in", `${name}.csr`, "-CA", "ca.pem", "-CAkey",
        "ca-key.pem", "-CAcreateserial", "-out", `${name}.pem`, "-days", "2",
        "-extfile", `${name}.ext`],
      dir,
    );
    chmodSync(join(dir, `${name}-key.pem`), 0o600);
  };
  issue("server", "/CN=localhost", [
    "subjectAltName=DNS:localhost,IP:127.0.0.1",
    "extendedKeyUsage=serverAuth",
  ]);
  issue("client-good", "/CN=orion-workload", [
    `subjectAltName=URI:${WORKLOAD_SAN}`,
    "extendedKeyUsage=clientAuth",
  ]);
  issue("client-wrong-san", "/CN=orion-workload", [
    `subjectAltName=URI:${WORKLOAD_SAN_WRONG}`,
    "extendedKeyUsage=clientAuth",
  ]);
  issue("client-no-eku", "/CN=orion-workload", [
    `subjectAltName=URI:${WORKLOAD_SAN}`,
  ]);
  const read = (name) => readFileSync(join(dir, name), "utf8");
  return {
    dir,
    ca: read("ca.pem"),
    server: { cert: read("server.pem"), key: read("server-key.pem") },
    clients: {
      good: { cert: read("client-good.pem"), key: read("client-good-key.pem") },
      wrongSan: { cert: read("client-wrong-san.pem"), key: read("client-wrong-san-key.pem") },
      noEku: { cert: read("client-no-eku.pem"), key: read("client-no-eku-key.pem") },
    },
  };
}

function signEs256(privateKey, header, payload) {
  const headerB64 = Buffer.from(JSON.stringify(header)).toString("base64url");
  const payloadB64 = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const signature = sign("sha256", Buffer.from(`${headerB64}.${payloadB64}`), {
    key: privateKey,
    dsaEncoding: "ieee-p1363",
  });
  return `${headerB64}.${payloadB64}.${Buffer.from(signature).toString("base64url")}`;
}

export function verifyEs256(jws, publicKey) {
  const parts = String(jws).split(".");
  if (parts.length !== 3) throw new Error("GATE_DELEGATION_MALFORMED");
  const [headerB64, payloadB64, sigB64] = parts;
  const header = JSON.parse(Buffer.from(headerB64, "base64url").toString("utf8"));
  if (
    header.alg !== "ES256" ||
    header.kid !== GATE_DELEGATION_KID ||
    header.typ !== GATE_DELEGATION_TYP
  )
    throw new Error("GATE_DELEGATION_HEADER");
  const ok = verify(
    "sha256",
    Buffer.from(`${headerB64}.${payloadB64}`),
    { key: publicKey, dsaEncoding: "ieee-p1363" },
    Buffer.from(sigB64, "base64url"),
  );
  if (!ok) throw new Error("GATE_DELEGATION_BAD_SIGNATURE");
  return JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8"));
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"));
      } catch {
        reject(new Error("INVALID_JSON_BODY"));
      }
    });
    req.on("error", reject);
  });
}

function send(res, status, body) {
  const bytes = Buffer.from(JSON.stringify(body));
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(bytes);
}

/**
 * Start the mock broker. Options:
 * - port (0 = ephemeral), certsDir (generated when omitted),
 *   expectedSan, locatorPrefix, delegationTtlSeconds (default 300),
 *   canvasTrust { kid: base64 Ed25519 pubkey },
 *   envelopeFor(locator) -> Buffer | undefined (default
 *   `canvasEnvelopeBytes`), verifyScope { principal, ownerId, tenantId,
 *   streamId, action }, revokedSha256 Set<string>.
 */
export function startMockWorkloadBroker(options = {}) {
  const expectedSan = options.expectedSan ?? WORKLOAD_SAN;
  const locatorPrefix = options.locatorPrefix ?? WORKLOAD_LOCATOR_PREFIX;
  const delegationTtlSeconds = options.delegationTtlSeconds ?? 300;
  const envelopeFor = options.envelopeFor ?? canvasEnvelopeBytes;
  const revoked = options.revokedSha256 ?? new Set();
  const certs = options.certs ??
    generateWorkloadTestCerts(options.certsDir ?? mkdtempSync(join(tmpdir(), "mock-broker-")));
  const { publicKey: gatePublicKey, privateKey: gatePrivateKey } =
    generateKeyPairSync("ec", { namedCurve: "P-256" });
  const gatePublicKeyPem = gatePublicKey.export({ format: "pem", type: "spki" });

  const counters = {
    mint: 0,
    mintRejected: 0,
    canvas: 0,
    canvasRejected: 0,
    reconcile: 0,
    canvasGets: 0,
    tlsClientErrors: 0,
    spoofedHeadersIgnored: 0,
  };
  const delegations = new Map();
  const observedIdentities = [];

  const server = createHttpsServer(
    {
      key: certs.server.key,
      cert: certs.server.cert,
      ca: certs.ca,
      requestCert: true,
      rejectUnauthorized: true,
    },
    async (req, res) => {
      const peer = req.socket.getPeerCertificate(true);
      const nowSeconds = Math.floor(Date.now() / 1000);
      // Identity comes from the presented certificate, never the header.
      if (req.headers["x-workload-san"] !== undefined)
        counters.spoofedHeadersIgnored += 1;
      const sans = String(peer.subjectaltname ?? "")
        .split(", ")
        .map((entry) => entry.replace(/^URI:/, ""));
      const presentedSan = sans.find((entry) => entry.startsWith("spiffe://"));
      const fingerprint = peer.raw ? createHash("sha256").update(peer.raw).digest("hex") : "";
      if (!peer.raw || presentedSan !== expectedSan) {
        counters.mintRejected += 1;
        send(res, 403, { code: "WORKLOAD_SAN_MISMATCH", detail: "client SAN not accepted" });
        return;
      }
      const ekus = peer.ext_key_usage ?? [];
      if (!ekus.includes("1.3.6.1.5.5.7.3.2")) {
        counters.mintRejected += 1;
        send(res, 403, { code: "WORKLOAD_EKU_MISSING", detail: "clientAuth EKU required" });
        return;
      }
      if (revoked.has(fingerprint.toLowerCase())) {
        counters.mintRejected += 1;
        send(res, 403, { code: "WORKLOAD_CERTIFICATE_REVOKED", detail: "fingerprint denied" });
        return;
      }
      observedIdentities.push({ san: presentedSan, sha256: fingerprint });
      const url = new URL(req.url, "https://broker.local");

      try {
        if (req.method === "POST" && url.pathname === "/internal/v1/workload/delegations/mint") {
          const body = await readJsonBody(req);
          let claims;
          try {
            claims = verifyResolvedSceneRef(body.jws, options.canvasTrust ?? {}, {
              principal: options.verifyScope?.principal,
              ownerId: options.verifyScope?.ownerId,
              tenantId: options.verifyScope?.tenantId,
              streamId: options.verifyScope?.streamId,
              action: options.verifyScope?.action,
              locatorPrefix,
              nowSeconds,
            });
          } catch (error) {
            counters.mintRejected += 1;
            send(res, 403, { code: "CANVAS_REF_REJECTED", detail: error.message });
            return;
          }
          const jti = `${Date.now().toString(16)}-${Math.random().toString(16).slice(2, 10)}-4111-8111-111111111111`;
          const deadline = nowSeconds + delegationTtlSeconds;
          const delegationJws = signEs256(
            gatePrivateKey,
            { alg: "ES256", kid: GATE_DELEGATION_KID, typ: GATE_DELEGATION_TYP },
            {
              action: claims.allowed_actions.includes("take-on-air") ? "take-on-air" : claims.allowed_actions[0],
              aud: "zabgate-delegation",
              canvas_locator: claims.canvas_locator,
              deadline,
              exp: deadline,
              iat: nowSeconds,
              idempotency_key: `idem-${jti}`,
              intent_id: `intent-${claims.ref_id}`,
              iss: "zabgate",
              jti,
              nbf: nowSeconds,
              owner_id: claims.owner_id,
              ref_id: claims.ref_id,
              retry_sequence: 0,
              scene_digest: claims.scene_digest.replace(/^sha256:/, ""),
              scopes: ["canvas.scene.resolve"],
              stream_id: claims.stream_id,
              sub: claims.subject,
              tenant_id: claims.tenant_id,
            },
          );
          delegations.set(jti, {
            state: "minted",
            refId: claims.ref_id,
            locator: claims.canvas_locator,
            sceneDigest: claims.scene_digest,
            deadline,
            canvasCalls: 0,
          });
          counters.mint += 1;
          send(res, 200, { jti, delegation_jws: delegationJws, deadline, retry_sequence: 0 });
          return;
        }
        const canvasMatch = /^\/internal\/v1\/workload\/delegations\/([^/]+)\/canvas$/.exec(url.pathname);
        if (req.method === "POST" && canvasMatch) {
          const jti = decodeURIComponent(canvasMatch[1]);
          const body = await readJsonBody(req);
          let delegation;
          try {
            delegation = verifyEs256(body.delegation_jws, gatePublicKey);
          } catch (error) {
            counters.canvasRejected += 1;
            send(res, 403, { code: "DELEGATION_REJECTED", detail: error.message });
            return;
          }
          const record = delegations.get(jti);
          if (!record || delegation.jti !== jti) {
            counters.canvasRejected += 1;
            send(res, 404, { code: "DELEGATION_NOT_FOUND", detail: "unknown jti" });
            return;
          }
          if (nowSeconds >= delegation.exp) {
            counters.canvasRejected += 1;
            send(res, 403, { code: "DELEGATION_EXPIRED", detail: "delegation deadline passed" });
            return;
          }
          if (record.state === "finalized") {
            counters.canvasRejected += 1;
            send(res, 409, { code: "DELEGATION_ALREADY_CONSUMED", detail: "use-once delegation" });
            return;
          }
          // Reserve atomically, exactly one confined Canvas GET, finalize.
          const envelope = envelopeFor(record.locator);
          counters.canvasGets += 1;
          record.canvasCalls += 1;
          if (envelope === undefined) {
            counters.canvasRejected += 1;
            send(res, 502, { code: "CANVAS_ENVELOPE_NOT_FOUND", detail: "no envelope for locator" });
            return;
          }
          record.state = "finalized";
          counters.canvas += 1;
          send(res, 200, {
            status: "finalized",
            envelope_sha256: `sha256:${createHash("sha256").update(envelope).digest("hex")}`,
            envelope_bytes: envelope.length,
            envelope: envelope.toString("utf8"),
            canvas_calls: record.canvasCalls,
          });
          return;
        }
        const reconcileMatch = /^\/internal\/v1\/workload\/delegations\/([^/]+)\/reconcile$/.exec(url.pathname);
        if (req.method === "POST" && reconcileMatch) {
          const jti = decodeURIComponent(reconcileMatch[1]);
          const record = delegations.get(jti);
          if (!record) {
            send(res, 404, { code: "DELEGATION_NOT_FOUND", detail: "unknown jti" });
            return;
          }
          counters.reconcile += 1;
          send(res, 200, { jti, state: record.state, canvas_calls: record.canvasCalls });
          return;
        }
        send(res, 404, { code: "ROUTE_NOT_FOUND", detail: url.pathname });
      } catch (error) {
        send(res, 400, { code: "BROKER_ERROR", detail: error.message });
      }
    },
  );
  server.on("tlsClientError", () => {
    counters.tlsClientErrors += 1;
  });
  return new Promise((resolve, reject) => {
    server.listen(options.port ?? 0, "127.0.0.1", () => {
      const address = server.address();
      resolve({
        baseUrl: `https://127.0.0.1:${address.port}`,
        port: address.port,
        ca: certs.ca,
        identities: certs.clients,
        serverCertSha256: certificateSha256(certs.server.cert),
        gatePublicKeyPem,
        counters,
        observedIdentities,
        delegations,
        stop: () =>
          new Promise((done) => {
            server.close(() => done());
          }),
      });
    });
    server.on("error", reject);
  });
}

// CLI: run a standalone mock broker for the PC procedure / manual replay.
// Prints { baseUrl, port, ... } as JSON and stays alive until SIGINT/SIGTERM.
// Test material only — never point a production client at it.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = new Map();
  for (let i = 2; i < process.argv.length; i += 2)
    args.set(process.argv[i], process.argv[i + 1]);
  const dir = args.get("--dir") ?? mkdtempSync(join(tmpdir(), "mock-broker-"));
  const broker = await startMockWorkloadBroker({
    port: Number(args.get("--port") ?? 0),
    certsDir: dir,
    delegationTtlSeconds: Number(args.get("--ttl") ?? 300),
    canvasTrust: {},
  });
  const publicMaterial = {
    baseUrl: broker.baseUrl,
    port: broker.port,
    certsDir: dir,
    expectedSan: WORKLOAD_SAN,
    locatorPrefix: WORKLOAD_LOCATOR_PREFIX,
    gatePublicKeyPem: broker.gatePublicKeyPem,
    ca: broker.ca,
  };
  writeFileSync(join(dir, "broker.json"), JSON.stringify(publicMaterial, null, 2));
  console.log(JSON.stringify({ ...publicMaterial, note: "TEST MATERIAL ONLY" }, null, 2));
  for (const signal of ["SIGINT", "SIGTERM"])
    process.on(signal, () => void broker.stop().then(() => process.exit(0)));
}
