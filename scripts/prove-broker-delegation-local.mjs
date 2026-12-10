// Local Bastion B4 replay: mTLS / delegation broker flow, end to end,
// against the spec-faithful mock broker (`mock-workload-broker.mjs`).
//
// What this proves (loopback, test material only): the client side of
// the documented ZabGate workload contract — Canvas JWS issuance,
// delegation mint, exactly-one confined Canvas GET, use-once + expiry /
// renewal, and the negative cases (wrong SAN, no EKU, no client cert,
// plaintext, spoofed identity header, revoked certificate, tampered /
// expired / traversal references). The delegation TTL exercised is the
// real 300 s (5 minutes); expiry is observed on a second broker with a
// 2 s TTL so the replay stays fast.
//
// What this does NOT prove: the real broker. The real flow needs the
// ZabGate workload sidecar + identity agent + ZabAuth on the VPS
// (`zab-internal`, no host port), the Orion workload certificate mounted
// from the VPS only, and Prism as the caller. See
// `docs/runbooks/bastion-b2-b8-evidence.md` §B4 and the PC procedure
// there. Verdict `PASS_BROKER_DELEGATION_LOCAL` covers the local replay
// only — never a production claim.
import { generateKeyPairSync } from "node:crypto";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  canvasEnvelopeBytes,
  generateWorkloadTestCerts,
  startMockWorkloadBroker,
  verifyEs256,
  WORKLOAD_SAN,
} from "./mock-workload-broker.mjs";
import {
  sha256Digest,
  signResolvedSceneRef,
  verifyResolvedSceneRef,
} from "./verify-resolved-scene-ref.mjs";
import {
  certificateSha256,
  plaintextProbe,
  workloadRequest,
} from "./workload-mtls-client.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const KID = "canvas-local-01";
const LOCATOR = "/api/v1/scenes/scene-1/resolved-scene-ref/rsr-0001";
const SCOPE = {
  principal: "principal-1",
  ownerId: "owner-1",
  tenantId: "tenant-1",
  streamId: "stream-1",
  action: "prepare-preview",
};

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

function refClaims({ envelopeDigest, expiresInSeconds = 300, locator = LOCATOR }) {
  const now = Math.floor(Date.now() / 1000);
  return {
    schema_version: "zabcanvas.resolved-scene-ref.v1",
    ref_id: "rsr-0001",
    attestation_id: "att-0001",
    issuer: "https://zabcanvas.internal",
    audience: "orion",
    subject: SCOPE.principal,
    owner_id: SCOPE.ownerId,
    tenant_id: SCOPE.tenantId,
    stream_id: SCOPE.streamId,
    allowed_actions: ["prepare-preview", "take-on-air"],
    scene_id: "scene-1",
    revision_id: "revision-1",
    scene_digest: envelopeDigest,
    artifact_set_digest: envelopeDigest,
    blue_program_digest: "",
    readiness_attestation_id: "ready-1",
    readiness_digest: envelopeDigest,
    readiness_expires_at: now + 300,
    issued_at: now,
    not_before: now,
    expires_at: now + expiresInSeconds,
    canvas_locator: locator,
  };
}

async function main() {
  const steps = [];
  const record = (name, status, detail = {}) => {
    steps.push({ name, status, ...detail });
    console.log(`${status === "PASS" ? "PASS" : "FAIL"} ${name}`);
  };
  const report = {
    schema: "solar.bastion-b4-local.v1",
    result: "RUNNING",
    date: new Date().toISOString(),
    scope: "local mock replay only — not the real broker (see header)",
    contract: {
      canvasRef: "zabcanvas.resolved-scene-ref.v1 (Orion internal/attestation/verify.go)",
      gateDelegation: "zabgate-auth-context+jws ES256 (ZabGate workload-delegation.md)",
      delegationTtlSeconds: 300,
      workloadSan: WORKLOAD_SAN,
      locatorPrefix: "/api/v1/scenes/",
    },
    steps,
  };
  const evidencePath = join(
    ROOT,
    "evidence",
    `bastion-b4-local-${new Date().toISOString().replace(/[:.]/g, "-")}.json`,
  );
  let broker = null;
  let shortBroker = null;
  try {
    const certsDir = mkdtempSync(join(tmpdir(), "b4-prove-certs-"));
    const certs = generateWorkloadTestCerts(certsDir);
    const canvasKeys = generateKeyPairSync("ed25519");
    const canvasPublicBase64 = canvasKeys.publicKey
      .export({ format: "der", type: "spki" })
      .subarray(-32)
      .toString("base64");
    const canvasTrust = { [KID]: canvasPublicBase64 };
    const envelope = canvasEnvelopeBytes(LOCATOR);
    const envelopeDigest = sha256Digest(envelope);
    const mintRef = (overrides = {}) =>
      signResolvedSceneRef(canvasKeys.privateKey, KID, {
        ...refClaims({ envelopeDigest }),
        ...overrides,
      });
    const goodIdentity = { ...certs.clients.good, ca: certs.ca };

    broker = await startMockWorkloadBroker({
      certs,
      canvasTrust,
      verifyScope: SCOPE,
      delegationTtlSeconds: 300,
    });

    // 1. Nominal mint: real 300 s TTL, delegation verifies.
    const ref = mintRef();
    const mint = await workloadRequest(broker.baseUrl, {
      identity: goodIdentity,
      method: "POST",
      path: "/internal/v1/workload/delegations/mint",
      body: { jws: ref, principal: SCOPE.principal, owner_id: SCOPE.ownerId, tenant_id: SCOPE.tenantId, stream_id: SCOPE.streamId, action: SCOPE.action },
    });
    const mintOk = mint.status === 200 && mint.json?.jti && mint.json?.delegation_jws;
    const delegation = mintOk ? verifyEs256(mint.json.delegation_jws, broker.gatePublicKeyPem) : null;
    const ttlOk = mintOk && delegation.exp - delegation.iat === 300 && mint.json.deadline === delegation.exp;
    record("mint-nominal-300s", mintOk && ttlOk ? "PASS" : "FAIL", {
      httpStatus: mint.status,
      jti: mint.json?.jti,
      deadlineMinusIat: delegation ? delegation.exp - delegation.iat : null,
    });

    // The client verifies the Canvas ref itself before trusting the mint
    // (same strict profile as the broker).
    let clientVerified = false;
    try {
      const claims = verifyResolvedSceneRef(ref, canvasTrust, {
        principal: SCOPE.principal,
        ownerId: SCOPE.ownerId,
        tenantId: SCOPE.tenantId,
        streamId: SCOPE.streamId,
        action: SCOPE.action,
        locatorPrefix: "/api/v1/scenes/",
      });
      clientVerified = claims.scene_digest === envelopeDigest;
    } catch {
      clientVerified = false;
    }
    record("client-verifies-canvas-ref", clientVerified ? "PASS" : "FAIL", {
      sceneDigest: envelopeDigest,
    });

    // 2. Nominal Canvas GET: exactly one, envelope digest matches the ref.
    const jti = mint.json.jti;
    const canvas = await workloadRequest(broker.baseUrl, {
      identity: goodIdentity,
      method: "POST",
      path: `/internal/v1/workload/delegations/${jti}/canvas`,
      body: { delegation_jws: mint.json.delegation_jws },
    });
    record("canvas-get-once", canvas.status === 200 &&
      canvas.json?.envelope_sha256 === envelopeDigest &&
      canvas.json?.canvas_calls === 1 ? "PASS" : "FAIL", {
      httpStatus: canvas.status,
      envelopeSha256: canvas.json?.envelope_sha256,
      canvasCalls: canvas.json?.canvas_calls,
    });

    // 3. Replay of the consumed delegation is rejected (use-once).
    const replay = await workloadRequest(broker.baseUrl, {
      identity: goodIdentity,
      method: "POST",
      path: `/internal/v1/workload/delegations/${jti}/canvas`,
      body: { delegation_jws: mint.json.delegation_jws },
    });
    record("canvas-replay-rejected", replay.status === 409 &&
      replay.json?.code === "DELEGATION_ALREADY_CONSUMED" ? "PASS" : "FAIL", {
      httpStatus: replay.status,
      code: replay.json?.code,
    });

    // 4. Reconcile reads state only — no extra Canvas GET.
    const reconcile = await workloadRequest(broker.baseUrl, {
      identity: goodIdentity,
      method: "POST",
      path: `/internal/v1/workload/delegations/${jti}/reconcile`,
      body: {},
    });
    record("reconcile-no-extra-get", reconcile.status === 200 &&
      reconcile.json?.canvas_calls === 1 &&
      broker.counters.canvasGets === 1 ? "PASS" : "FAIL", {
      httpStatus: reconcile.status,
      canvasCalls: reconcile.json?.canvas_calls,
      brokerCanvasGets: broker.counters.canvasGets,
    });

    // 5. Expiry + renewal, observed end to end (2 s TTL broker).
    shortBroker = await startMockWorkloadBroker({
      canvasTrust,
      verifyScope: SCOPE,
      delegationTtlSeconds: 2,
    });
    const shortIdentity = { ...shortBroker.identities.good, ca: shortBroker.ca };
    const shortMint = await workloadRequest(shortBroker.baseUrl, {
      identity: shortIdentity,
      method: "POST",
      path: "/internal/v1/workload/delegations/mint",
      body: { jws: mintRef(), principal: SCOPE.principal, owner_id: SCOPE.ownerId, tenant_id: SCOPE.tenantId, stream_id: SCOPE.streamId, action: SCOPE.action },
    });
    await sleep(2500);
    const expiredCall = await workloadRequest(shortBroker.baseUrl, {
      identity: shortIdentity,
      method: "POST",
      path: `/internal/v1/workload/delegations/${shortMint.json.jti}/canvas`,
      body: { delegation_jws: shortMint.json.delegation_jws },
    });
    const renewalMint = await workloadRequest(shortBroker.baseUrl, {
      identity: shortIdentity,
      method: "POST",
      path: "/internal/v1/workload/delegations/mint",
      body: { jws: mintRef(), principal: SCOPE.principal, owner_id: SCOPE.ownerId, tenant_id: SCOPE.tenantId, stream_id: SCOPE.streamId, action: SCOPE.action },
    });
    const renewalCall = await workloadRequest(shortBroker.baseUrl, {
      identity: shortIdentity,
      method: "POST",
      path: `/internal/v1/workload/delegations/${renewalMint.json.jti}/canvas`,
      body: { delegation_jws: renewalMint.json.delegation_jws },
    });
    record("expiry-then-renewal", shortMint.status === 200 &&
      expiredCall.status === 403 && expiredCall.json?.code === "DELEGATION_EXPIRED" &&
      renewalMint.status === 200 && renewalMint.json.jti !== shortMint.json.jti &&
      renewalCall.status === 200 ? "PASS" : "FAIL", {
      expiredStatus: expiredCall.status,
      expiredCode: expiredCall.json?.code,
      renewalStatus: renewalCall.status,
    });

    // 6. Negative cases: tampered / expired / traversal Canvas refs.
    const tampered = mintRef().slice(0, -2) + "AA";
    const tamperedMint = await workloadRequest(broker.baseUrl, {
      identity: goodIdentity,
      method: "POST",
      path: "/internal/v1/workload/delegations/mint",
      body: { jws: tampered, principal: SCOPE.principal, owner_id: SCOPE.ownerId, tenant_id: SCOPE.tenantId, stream_id: SCOPE.streamId, action: SCOPE.action },
    });
    const expiredRef = mintRef({ expires_at: Math.floor(Date.now() / 1000) - 60 });
    const expiredMint = await workloadRequest(broker.baseUrl, {
      identity: goodIdentity,
      method: "POST",
      path: "/internal/v1/workload/delegations/mint",
      body: { jws: expiredRef, principal: SCOPE.principal, owner_id: SCOPE.ownerId, tenant_id: SCOPE.tenantId, stream_id: SCOPE.streamId, action: SCOPE.action },
    });
    const traversalRef = mintRef({ canvas_locator: "/api/v1/scenes/../secret" });
    const traversalMint = await workloadRequest(broker.baseUrl, {
      identity: goodIdentity,
      method: "POST",
      path: "/internal/v1/workload/delegations/mint",
      body: { jws: traversalRef, principal: SCOPE.principal, owner_id: SCOPE.ownerId, tenant_id: SCOPE.tenantId, stream_id: SCOPE.streamId, action: SCOPE.action },
    });
    record("tampered-expired-traversal-refs-rejected",
      tamperedMint.status === 403 && expiredMint.status === 403 && traversalMint.status === 403
        ? "PASS" : "FAIL", {
        tamperedStatus: tamperedMint.status,
        expiredStatus: expiredMint.status,
        traversalStatus: traversalMint.status,
      });

    // 7. Identity negatives: wrong SAN, no EKU, no client cert, plaintext.
    const wrongSan = await workloadRequest(broker.baseUrl, {
      identity: { ...certs.clients.wrongSan, ca: certs.ca },
      method: "POST",
      path: "/internal/v1/workload/delegations/mint",
      body: { jws: ref, principal: SCOPE.principal, owner_id: SCOPE.ownerId, tenant_id: SCOPE.tenantId, stream_id: SCOPE.streamId, action: SCOPE.action },
    }).then((r) => ({ outcome: `http-${r.status}`, code: r.json?.code }))
      .catch((e) => ({ outcome: "tls-failed", code: e.code ?? e.message }));
    const noEku = await workloadRequest(broker.baseUrl, {
      identity: { ...certs.clients.noEku, ca: certs.ca },
      method: "POST",
      path: "/internal/v1/workload/delegations/mint",
      body: { jws: ref, principal: SCOPE.principal, owner_id: SCOPE.ownerId, tenant_id: SCOPE.tenantId, stream_id: SCOPE.streamId, action: SCOPE.action },
    }).then((r) => ({ outcome: `http-${r.status}`, code: r.json?.code }))
      .catch((e) => ({ outcome: "tls-failed", code: e.code ?? e.message }));
    const noCert = await workloadRequest(broker.baseUrl, {
      identity: undefined,
      method: "POST",
      path: "/internal/v1/workload/delegations/mint",
      body: { jws: ref, principal: SCOPE.principal, owner_id: SCOPE.ownerId, tenant_id: SCOPE.tenantId, stream_id: SCOPE.streamId, action: SCOPE.action },
    }).then((r) => ({ outcome: `http-${r.status}` }))
      .catch((e) => ({ outcome: "tls-failed", code: e.code ?? e.message }));
    const plain = await plaintextProbe(broker.baseUrl, { path: "/internal/v1/workload/delegations/mint" });
    record("identity-negatives",
      (wrongSan.outcome === "tls-failed" || wrongSan.code === "WORKLOAD_SAN_MISMATCH") &&
      (noEku.outcome === "tls-failed" || noEku.code === "WORKLOAD_EKU_MISSING") &&
      noCert.outcome === "tls-failed" && !plain.reachable ? "PASS" : "FAIL", {
      wrongSan, noEku, noCert, plaintextReachable: plain.reachable,
      tlsClientErrors: broker.counters.tlsClientErrors,
    });

    // 8. Spoofed identity header is ignored: the broker records the
    // certificate SAN, not the header value.
    const spoofed = await workloadRequest(broker.baseUrl, {
      identity: goodIdentity,
      method: "POST",
      path: "/internal/v1/workload/delegations/mint",
      body: { jws: mintRef(), principal: SCOPE.principal, owner_id: SCOPE.ownerId, tenant_id: SCOPE.tenantId, stream_id: SCOPE.streamId, action: SCOPE.action },
      headers: { "X-Workload-SAN": "spiffe://zab/workload/orion/production/orion-9" },
    });
    const lastIdentity = broker.observedIdentities.at(-1);
    record("spoofed-header-ignored", spoofed.status === 200 &&
      lastIdentity?.san === WORKLOAD_SAN &&
      broker.counters.spoofedHeadersIgnored >= 1 ? "PASS" : "FAIL", {
      httpStatus: spoofed.status,
      recordedSan: lastIdentity?.san,
      spoofedHeadersIgnored: broker.counters.spoofedHeadersIgnored,
    });

    // 9. Revoked certificate fingerprint is denied before any mint.
    const revokedBroker = await startMockWorkloadBroker({
      certs,
      canvasTrust,
      verifyScope: SCOPE,
      revokedSha256: new Set([certificateSha256(certs.clients.good.cert).toLowerCase()]),
    });
    const revoked = await workloadRequest(revokedBroker.baseUrl, {
      identity: { ...revokedBroker.identities.good, ca: revokedBroker.ca },
      method: "POST",
      path: "/internal/v1/workload/delegations/mint",
      body: { jws: mintRef(), principal: SCOPE.principal, owner_id: SCOPE.ownerId, tenant_id: SCOPE.tenantId, stream_id: SCOPE.streamId, action: SCOPE.action },
    }).then((r) => ({ httpStatus: r.status, code: r.json?.code }))
      .catch((e) => ({ httpStatus: "tls-failed", code: e.code ?? e.message }));
    await revokedBroker.stop();
    record("revoked-cert-denied", revoked.httpStatus === 403 &&
      revoked.code === "WORKLOAD_CERTIFICATE_REVOKED" ? "PASS" : "FAIL", revoked);

    report.counters = broker.counters;
    report.envelopeSha256 = envelopeDigest;
    report.result = steps.every((s) => s.status === "PASS")
      ? "PASS_BROKER_DELEGATION_LOCAL"
      : "FAIL";
  } catch (error) {
    report.result = "FAIL";
    report.error = error.message ?? String(error);
    record("prove-driver", "FAIL", { error: report.error });
  } finally {
    if (broker) await broker.stop();
    if (shortBroker) await shortBroker.stop();
    mkdirSync(dirname(evidencePath), { recursive: true });
    writeFileSync(evidencePath, JSON.stringify(report, null, 2));
    console.log(JSON.stringify({ result: report.result, evidence: evidencePath }));
    if (report.result !== "PASS_BROKER_DELEGATION_LOCAL") process.exitCode = 1;
  }
}

await main();
