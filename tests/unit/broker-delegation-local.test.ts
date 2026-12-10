// @vitest-environment node
// Bastion B4 — mTLS / delegation broker flow, local replay against the
// spec-faithful mock broker. Complements
// `scripts/prove-broker-delegation-local.mjs` (the end-to-end driver,
// 10 steps, evidence JSON) with granular in-process cases: the nominal
// mint → exactly-one Canvas GET → use-once + expiry / renewal cycle,
// and every negative the real sidecar must enforce (wrong SAN, missing
// clientAuth EKU, no client certificate, plaintext, spoofed identity
// header, revoked fingerprint, tampered / expired / traversal refs).
//
// Loopback + test material only. A pass here proves the client logic
// against the documented contract — it does not close B4 (real broker:
// ZabGate workload sidecar + identity agent + ZabAuth on the VPS).
import { generateKeyPairSync } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  canvasEnvelopeBytes,
  generateWorkloadTestCerts,
  startMockWorkloadBroker,
  verifyEs256,
  WORKLOAD_SAN,
  type MockBroker,
  type WorkloadTestCerts,
} from "../../scripts/mock-workload-broker.mjs";
import {
  sha256Digest,
  signResolvedSceneRef,
} from "../../scripts/verify-resolved-scene-ref.mjs";
import {
  certificateSha256,
  plaintextProbe,
  workloadRequest,
} from "../../scripts/workload-mtls-client.mjs";

const KID = "canvas-local-01";
const LOCATOR = "/api/v1/scenes/scene-1/resolved-scene-ref/rsr-0001";
const SCOPE = {
  principal: "principal-1",
  ownerId: "owner-1",
  tenantId: "tenant-1",
  streamId: "stream-1",
  action: "prepare-preview",
};

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

function mintBody(jws: string) {
  return {
    jws,
    principal: SCOPE.principal,
    owner_id: SCOPE.ownerId,
    tenant_id: SCOPE.tenantId,
    stream_id: SCOPE.streamId,
    action: SCOPE.action,
  };
}

describe("broker delegation (B4, local mock replay)", () => {
  let certs: WorkloadTestCerts;
  let broker: MockBroker;
  let shortBroker: MockBroker;
  let canvasKeys: ReturnType<typeof generateKeyPairSync>;
  let canvasTrust: Record<string, string>;
  let envelopeDigest: string;

  const mintRef = (overrides: Record<string, unknown> = {}) => {
    const now = Math.floor(Date.now() / 1000);
    return signResolvedSceneRef(canvasKeys.privateKey, KID, {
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
      expires_at: now + 300,
      canvas_locator: LOCATOR,
      ...overrides,
    });
  };

  beforeAll(async () => {
    certs = generateWorkloadTestCerts(mkdtempSync(join(tmpdir(), "b4-test-certs-")));
    canvasKeys = generateKeyPairSync("ed25519");
    canvasTrust = {
      [KID]: canvasKeys.publicKey
        .export({ format: "der", type: "spki" })
        .subarray(-32)
        .toString("base64"),
    };
    envelopeDigest = sha256Digest(canvasEnvelopeBytes(LOCATOR)!);
    broker = await startMockWorkloadBroker({
      certs,
      canvasTrust,
      verifyScope: SCOPE,
      delegationTtlSeconds: 300,
    });
    shortBroker = await startMockWorkloadBroker({
      canvasTrust,
      verifyScope: SCOPE,
      delegationTtlSeconds: 2,
    });
  }, 60_000);

  afterAll(async () => {
    await broker?.stop();
    await shortBroker?.stop();
  });

  const goodIdentity = () => ({ ...certs.clients.good, ca: certs.ca });

  it("mints a 300 s delegation and serves exactly one confined Canvas GET", async () => {
    const mint = await workloadRequest(broker.baseUrl, {
      identity: goodIdentity(),
      method: "POST",
      path: "/internal/v1/workload/delegations/mint",
      body: mintBody(mintRef()),
    });
    expect(mint.status).toBe(200);
    const body = mint.json as { jti: string; delegation_jws: string; deadline: number };
    const delegation = verifyEs256(body.delegation_jws, broker.gatePublicKeyPem) as {
      exp: number;
      iat: number;
      jti: string;
    };
    expect(delegation.exp - delegation.iat).toBe(300);
    expect(body.deadline).toBe(delegation.exp);
    expect(delegation.jti).toBe(body.jti);

    const canvas = await workloadRequest(broker.baseUrl, {
      identity: goodIdentity(),
      method: "POST",
      path: `/internal/v1/workload/delegations/${body.jti}/canvas`,
      body: { delegation_jws: body.delegation_jws },
    });
    expect(canvas.status).toBe(200);
    const canvasBody = canvas.json as { envelope_sha256: string; canvas_calls: number };
    expect(canvasBody.envelope_sha256).toBe(envelopeDigest);
    expect(canvasBody.canvas_calls).toBe(1);
    expect(broker.counters.canvasGets).toBe(1);
  });

  it("rejects a replayed delegation (use-once) and reconciles without a new GET", async () => {
    const mint = await workloadRequest(broker.baseUrl, {
      identity: goodIdentity(),
      method: "POST",
      path: "/internal/v1/workload/delegations/mint",
      body: mintBody(mintRef()),
    });
    const body = mint.json as { jti: string; delegation_jws: string };
    const before = broker.counters.canvasGets;
    const first = await workloadRequest(broker.baseUrl, {
      identity: goodIdentity(),
      method: "POST",
      path: `/internal/v1/workload/delegations/${body.jti}/canvas`,
      body: { delegation_jws: body.delegation_jws },
    });
    expect(first.status).toBe(200);
    const replay = await workloadRequest(broker.baseUrl, {
      identity: goodIdentity(),
      method: "POST",
      path: `/internal/v1/workload/delegations/${body.jti}/canvas`,
      body: { delegation_jws: body.delegation_jws },
    });
    expect(replay.status).toBe(409);
    expect((replay.json as { code: string }).code).toBe("DELEGATION_ALREADY_CONSUMED");
    const reconcile = await workloadRequest(broker.baseUrl, {
      identity: goodIdentity(),
      method: "POST",
      path: `/internal/v1/workload/delegations/${body.jti}/reconcile`,
      body: {},
    });
    expect(reconcile.status).toBe(200);
    expect((reconcile.json as { canvas_calls: number }).canvas_calls).toBe(1);
    expect(broker.counters.canvasGets).toBe(before + 1);
  });

  it("observes expiry, then renewal with a fresh delegation", async () => {
    const identity = { ...shortBroker.identities.good, ca: shortBroker.ca };
    const mint = await workloadRequest(shortBroker.baseUrl, {
      identity,
      method: "POST",
      path: "/internal/v1/workload/delegations/mint",
      body: mintBody(mintRef()),
    });
    expect(mint.status).toBe(200);
    const body = mint.json as { jti: string; delegation_jws: string };
    await sleep(2500);
    const expired = await workloadRequest(shortBroker.baseUrl, {
      identity,
      method: "POST",
      path: `/internal/v1/workload/delegations/${body.jti}/canvas`,
      body: { delegation_jws: body.delegation_jws },
    });
    expect(expired.status).toBe(403);
    expect((expired.json as { code: string }).code).toBe("DELEGATION_EXPIRED");
    const renewal = await workloadRequest(shortBroker.baseUrl, {
      identity,
      method: "POST",
      path: "/internal/v1/workload/delegations/mint",
      body: mintBody(mintRef()),
    });
    expect(renewal.status).toBe(200);
    const renewalBody = renewal.json as { jti: string; delegation_jws: string };
    expect(renewalBody.jti).not.toBe(body.jti);
    const renewed = await workloadRequest(shortBroker.baseUrl, {
      identity,
      method: "POST",
      path: `/internal/v1/workload/delegations/${renewalBody.jti}/canvas`,
      body: { delegation_jws: renewalBody.delegation_jws },
    });
    expect(renewed.status).toBe(200);
  }, 15_000);

  it("rejects tampered, expired, and traversal Canvas refs at mint", async () => {
    const tampered = mintRef().slice(0, -2) + "AA";
    for (const jws of [
      tampered,
      mintRef({ expires_at: Math.floor(Date.now() / 1000) - 60 }),
      mintRef({ canvas_locator: "/api/v1/scenes/../secret" }),
    ]) {
      const res = await workloadRequest(broker.baseUrl, {
        identity: goodIdentity(),
        method: "POST",
        path: "/internal/v1/workload/delegations/mint",
        body: mintBody(jws),
      });
      expect(res.status).toBe(403);
      expect((res.json as { code: string }).code).toBe("CANVAS_REF_REJECTED");
    }
  });

  it("rejects a wrong SAN, a missing clientAuth EKU, and no client certificate", async () => {
    const wrongSan = await workloadRequest(broker.baseUrl, {
      identity: { ...certs.clients.wrongSan, ca: certs.ca },
      method: "POST",
      path: "/internal/v1/workload/delegations/mint",
      body: mintBody(mintRef()),
    })
      .then((r) => ({ outcome: `http-${r.status}`, code: (r.json as { code?: string })?.code }))
      .catch((error: Error) => ({ outcome: "tls-failed", code: error.message }));
    expect(
      wrongSan.outcome === "tls-failed" || wrongSan.code === "WORKLOAD_SAN_MISMATCH",
    ).toBe(true);

    const noEku = await workloadRequest(broker.baseUrl, {
      identity: { ...certs.clients.noEku, ca: certs.ca },
      method: "POST",
      path: "/internal/v1/workload/delegations/mint",
      body: mintBody(mintRef()),
    })
      .then((r) => ({ outcome: `http-${r.status}`, code: (r.json as { code?: string })?.code }))
      .catch((error: Error) => ({ outcome: "tls-failed", code: error.message }));
    expect(noEku.outcome === "tls-failed" || noEku.code === "WORKLOAD_EKU_MISSING").toBe(true);

    const noCert = await workloadRequest(broker.baseUrl, {
      identity: undefined,
      method: "POST",
      path: "/internal/v1/workload/delegations/mint",
      body: mintBody(mintRef()),
    })
      .then((r) => ({ outcome: `http-${r.status}` }))
      .catch(() => ({ outcome: "tls-failed" }));
    expect(noCert.outcome).toBe("tls-failed");
    // The server-side handshake-failure event is delivered asynchronously
    // after the client observes the failure; poll briefly instead of
    // asserting on a fixed delay (VM load makes the delay vary).
    const deadline = Date.now() + 2_000;
    while (
      broker.counters.tlsClientErrors === 0 &&
      Date.now() < deadline
    )
      await sleep(50);
    expect(broker.counters.tlsClientErrors).toBeGreaterThan(0);
  });

  it("has no plaintext listener and ignores a spoofed identity header", async () => {
    const plain = await plaintextProbe(broker.baseUrl, {
      path: "/internal/v1/workload/delegations/mint",
    });
    expect(plain.reachable).toBe(false);

    const before = broker.counters.spoofedHeadersIgnored;
    const mint = await workloadRequest(broker.baseUrl, {
      identity: goodIdentity(),
      method: "POST",
      path: "/internal/v1/workload/delegations/mint",
      body: mintBody(mintRef()),
      headers: { "X-Workload-SAN": "spiffe://zab/workload/orion/production/orion-9" },
    });
    expect(mint.status).toBe(200);
    expect(broker.counters.spoofedHeadersIgnored).toBeGreaterThan(before);
    expect(broker.observedIdentities.at(-1)?.san).toBe(WORKLOAD_SAN);
  });

  it("denies a revoked certificate fingerprint before any mint", async () => {
    const revokedBroker = await startMockWorkloadBroker({
      certs,
      canvasTrust,
      verifyScope: SCOPE,
      revokedSha256: new Set([certificateSha256(certs.clients.good.cert).toLowerCase()]),
    });
    try {
      const res = await workloadRequest(revokedBroker.baseUrl, {
        identity: { ...revokedBroker.identities.good, ca: revokedBroker.ca },
        method: "POST",
        path: "/internal/v1/workload/delegations/mint",
        body: mintBody(mintRef()),
      })
        .then((r) => ({ status: r.status, code: (r.json as { code?: string })?.code }))
        .catch((error: Error) => ({ status: "tls-failed", code: error.message }));
      expect(res.status).toBe(403);
      expect(res.code).toBe("WORKLOAD_CERTIFICATE_REVOKED");
    } finally {
      await revokedBroker.stop();
    }
  });
});
