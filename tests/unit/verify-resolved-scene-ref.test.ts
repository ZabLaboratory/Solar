// @vitest-environment node
// Bastion B4 — strict `zabcanvas.resolved-scene-ref.v1` verifier unit
// tests. The verifier mirrors Orion `internal/attestation/verify.go`
// (ADR-BLUE-012 §6.2); every rejection below is a case `verify.go`
// rejects, and the one acceptance is the exact fixture shape from
// ZabGate `tests/fixtures/workload_contract_v1.json` (re-minted here
// with a fresh Ed25519 key — the fixture's own JWS is time-locked to
// `now: 2000000000` and is not reused).
import { generateKeyPairSync, sign } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  sha256Digest,
  signResolvedSceneRef,
  verifyResolvedSceneRef,
} from "../../scripts/verify-resolved-scene-ref.mjs";

const KID = "canvas-local-01";
const LOCATOR = "/api/v1/scenes/scene-1/resolved-scene-ref/rsr-0001";
const SCOPE = {
  principal: "principal-1",
  ownerId: "owner-1",
  tenantId: "tenant-1",
  streamId: "stream-1",
  action: "prepare-preview",
  locatorPrefix: "/api/v1/scenes/",
};

function fixtureKeys() {
  const keys = generateKeyPairSync("ed25519");
  const publicBase64 = keys.publicKey
    .export({ format: "der", type: "spki" })
    .subarray(-32)
    .toString("base64");
  return { keys, trust: { [KID]: publicBase64 } };
}

function fixtureClaims(overrides: Record<string, unknown> = {}) {
  const now = Math.floor(Date.now() / 1000);
  const digest = `sha256:${"1".repeat(64)}`;
  return {
    schema_version: "zabcanvas.resolved-scene-ref.v1",
    ref_id: "rsr-0001",
    attestation_id: "att-0001",
    issuer: "https://zabcanvas.internal",
    audience: "orion",
    subject: "principal-1",
    owner_id: "owner-1",
    tenant_id: "tenant-1",
    stream_id: "stream-1",
    allowed_actions: ["prepare-preview", "take-on-air"],
    scene_id: "scene-1",
    revision_id: "revision-1",
    scene_digest: digest,
    artifact_set_digest: digest,
    blue_program_digest: "",
    readiness_attestation_id: "ready-1",
    readiness_digest: digest,
    readiness_expires_at: now + 300,
    issued_at: now,
    not_before: now,
    expires_at: now + 300,
    canvas_locator: LOCATOR,
    ...overrides,
  };
}

describe("verifyResolvedSceneRef (B4, mirror of Orion verify.go)", () => {
  it("accepts a well-formed ref and returns the claims verbatim", () => {
    const { keys, trust } = fixtureKeys();
    const claims = fixtureClaims();
    const jws = signResolvedSceneRef(keys.privateKey, KID, claims);
    const verified = verifyResolvedSceneRef(jws, trust, SCOPE);
    expect(verified.ref_id).toBe("rsr-0001");
    expect(verified.canvas_locator).toBe(LOCATOR);
    expect(verified.scene_digest).toBe(`sha256:${"1".repeat(64)}`);
  });

  it("rejects a tampered signature", () => {
    const { keys, trust } = fixtureKeys();
    const jws = signResolvedSceneRef(keys.privateKey, KID, fixtureClaims());
    const tampered = jws.slice(0, -2) + "AA";
    expect(() => verifyResolvedSceneRef(tampered, trust, SCOPE)).toThrow(
      /BAD_SIGNATURE/,
    );
  });

  it("rejects an unknown kid", () => {
    const { keys, trust } = fixtureKeys();
    const jws = signResolvedSceneRef(keys.privateKey, "canvas-unknown", fixtureClaims());
    expect(() => verifyResolvedSceneRef(jws, trust, SCOPE)).toThrow(/UNKNOWN_KEY/);
  });

  it("rejects a payload kid that differs from the header kid", () => {
    const { keys, trust } = fixtureKeys();
    const header = Buffer.from(
      JSON.stringify({ alg: "EdDSA", kid: KID, typ: "zabcanvas-resolved-scene-ref+jws" }),
    ).toString("base64url");
    const payload = Buffer.from(
      JSON.stringify({ ...fixtureClaims(), kid: "canvas-other" }),
    ).toString("base64url");
    const signature = sign(null, Buffer.from(`${header}.${payload}`), keys.privateKey);
    const jws = `${header}.${payload}.${Buffer.from(signature).toString("base64url")}`;
    expect(() => verifyResolvedSceneRef(jws, trust, SCOPE)).toThrow(/PAYLOAD/);
  });

  it("rejects an expired ref and a ref that is not yet valid", () => {
    const { keys, trust } = fixtureKeys();
    const now = Math.floor(Date.now() / 1000);
    const expired = signResolvedSceneRef(keys.privateKey, KID, fixtureClaims({
      expires_at: now - 60,
    }));
    expect(() => verifyResolvedSceneRef(expired, trust, SCOPE)).toThrow(/EXPIRED/);
    const early = signResolvedSceneRef(keys.privateKey, KID, fixtureClaims({
      not_before: now + 600,
      expires_at: now + 900,
      readiness_expires_at: now + 900,
    }));
    expect(() => verifyResolvedSceneRef(early, trust, SCOPE)).toThrow(/EXPIRED/);
  });

  it("rejects an expired readiness attestation", () => {
    const { keys, trust } = fixtureKeys();
    const now = Math.floor(Date.now() / 1000);
    const jws = signResolvedSceneRef(keys.privateKey, KID, fixtureClaims({
      readiness_expires_at: now - 1,
    }));
    expect(() => verifyResolvedSceneRef(jws, trust, SCOPE)).toThrow(/READINESS_EXPIRED/);
  });

  it("rejects a wrong owner, tenant, stream, subject, or action", () => {
    const { keys, trust } = fixtureKeys();
    const jws = signResolvedSceneRef(keys.privateKey, KID, fixtureClaims());
    expect(() => verifyResolvedSceneRef(jws, trust, { ...SCOPE, ownerId: "owner-2" })).toThrow(
      /MISMATCH/,
    );
    expect(() => verifyResolvedSceneRef(jws, trust, { ...SCOPE, tenantId: "tenant-2" })).toThrow(
      /MISMATCH/,
    );
    expect(() => verifyResolvedSceneRef(jws, trust, { ...SCOPE, streamId: "stream-2" })).toThrow(
      /MISMATCH/,
    );
    expect(() => verifyResolvedSceneRef(jws, trust, { ...SCOPE, principal: "principal-2" })).toThrow(
      /MISMATCH/,
    );
    expect(() => verifyResolvedSceneRef(jws, trust, { ...SCOPE, action: "take-on-air-x" })).toThrow(
      /MISMATCH/,
    );
  });

  it("rejects a locator outside the prefix, with traversal, or absolute", () => {
    const { keys, trust } = fixtureKeys();
    for (const locator of [
      "/api/v1/scenes/../secret",
      "/api/v1/other/scene-1",
      "https://evil.example/api/v1/scenes/scene-1",
      "/api/v1/scenes/scene-1/resolved-scene-ref/rsr-0001#frag",
    ]) {
      const jws = signResolvedSceneRef(keys.privateKey, KID, fixtureClaims({
        canvas_locator: locator,
      }));
      expect(() => verifyResolvedSceneRef(jws, trust, SCOPE)).toThrow(/LOCATOR/);
    }
  });

  it("rejects a duplicate top-level key in the payload", () => {
    const { keys, trust } = fixtureKeys();
    const header = Buffer.from(
      JSON.stringify({ alg: "EdDSA", kid: KID, typ: "zabcanvas-resolved-scene-ref+jws" }),
    ).toString("base64url");
    const rawPayload = JSON.stringify(fixtureClaims()).replace(
      '"ref_id":"rsr-0001"',
      '"ref_id":"rsr-0001","ref_id":"rsr-0002"',
    );
    const payload = Buffer.from(rawPayload).toString("base64url");
    const signature = sign(null, Buffer.from(`${header}.${payload}`), keys.privateKey);
    const jws = `${header}.${payload}.${Buffer.from(signature).toString("base64url")}`;
    expect(() => verifyResolvedSceneRef(jws, trust, SCOPE)).toThrow(/PAYLOAD/);
  });

  it("rejects a malformed header (wrong alg, extra parameter, crit)", () => {
    const { keys, trust } = fixtureKeys();
    const claims = fixtureClaims();
    const payload = Buffer.from(JSON.stringify({ ...claims, kid: KID })).toString("base64url");
    for (const header of [
      { alg: "ES256", kid: KID, typ: "zabcanvas-resolved-scene-ref+jws" },
      { alg: "EdDSA", kid: KID, typ: "other+jws" },
      { alg: "EdDSA", kid: KID, typ: "zabcanvas-resolved-scene-ref+jws", extra: "1" },
      { alg: "EdDSA", kid: KID, typ: "zabcanvas-resolved-scene-ref+jws", crit: ["exp"] },
    ]) {
      const headerB64 = Buffer.from(JSON.stringify(header)).toString("base64url");
      const signature = sign(null, Buffer.from(`${headerB64}.${payload}`), keys.privateKey);
      const jws = `${headerB64}.${payload}.${Buffer.from(signature).toString("base64url")}`;
      expect(() => verifyResolvedSceneRef(jws, trust, SCOPE)).toThrow(/HEADER/);
    }
  });

  it("rejects an unsorted or duplicated allowed_actions list", () => {
    const { keys, trust } = fixtureKeys();
    for (const actions of [
      ["take-on-air", "prepare-preview"],
      ["prepare-preview", "prepare-preview"],
    ]) {
      const jws = signResolvedSceneRef(keys.privateKey, KID, fixtureClaims({
        allowed_actions: actions,
      }));
      expect(() => verifyResolvedSceneRef(jws, trust, SCOPE)).toThrow(/PAYLOAD/);
    }
  });

  it("sha256Digest matches the envelope digest shape", () => {
    expect(sha256Digest(Buffer.from("abc"))).toBe(
      "sha256:ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
  });
});
