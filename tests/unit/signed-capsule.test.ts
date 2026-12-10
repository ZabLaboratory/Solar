/**
 * Signed capsule (`lsdp-signed-capsule/1`) — `docs/contracts/signed-capsule-1.md`.
 * Valid capsule accepted, tampered payload / signature / missing capsule /
 * unknown key rejected fail-closed, plus the shared interop vector and the
 * antenna resolver admission (capsule required when a trust store is
 * configured), plus the closed `provenance` bypass in `NativeSceneAssets`.
 */
import { readFileSync } from "node:fs";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { bundleAddress, canonicalize } from "@lumencast/canonical";
import { sha256 } from "@noble/hashes/sha256";
import { bytesToHex } from "@noble/hashes/utils";
import { strToU8, unzipSync, zipSync } from "fflate";
import {
  CAPSULE_FORMAT,
  TRUST_FORMAT,
  SignedCapsuleError,
  parseTrustStore,
  signingInput,
  verifySignedCapsule,
  type TrustStore,
} from "../../src/scenes/signed-capsule";
import {
  loadTrustStoreFromFile,
  resolveCapsuleTrustStore,
} from "../../src/scenes/trust-roots-file";
import {
  decodeSceneSource,
  encodeSceneSource,
  verifySceneSourceCapsule,
} from "../../src/scenes/cache";
import { sceneLibraryResolver } from "../../src/engine/orion-scene-control";
import {
  NativeSceneAssets,
} from "../../src/scenes/native-document";
import type { SceneSourceDelivery } from "../../src/scenes/types";
import type { SceneSourceLibrary } from "../../src/server/scene-library";
import { nativeManifest } from "../helpers/native-source";

const hash = (bytes: Uint8Array) => `sha256:${bytesToHex(sha256(bytes))}`;
const KEY_ID = "zabcanvas-test-01";

function base64(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes));
}

/** Ephemeral test keypair (WebCrypto, generated in-process, never stored). */
async function testKey() {
  const pair = await crypto.subtle.generateKey(
    { name: "Ed25519" },
    true,
    ["sign", "verify"],
  );
  const raw = new Uint8Array(
    await crypto.subtle.exportKey("raw", pair.publicKey),
  );
  return { pair, publicB64: base64(raw) };
}

function trustStore(
  publicB64: string,
  extra: Record<string, unknown> = {},
  revoked: string[] = [],
): TrustStore {
  return parseTrustStore({
    format: TRUST_FORMAT,
    keys: [
      {
        key_id: KEY_ID,
        public_key_b64: publicB64,
        role: "zabcanvas-test",
        status: "active",
        ...extra,
      },
    ],
    revoked_key_ids: revoked,
  });
}

async function signCapsule(
  pair: CryptoKeyPair,
  payload: Uint8Array,
  overrides: Record<string, unknown> = {},
  keyId: string = KEY_ID,
): Promise<Uint8Array> {
  const payloadSha256 = bytesToHex(sha256(payload));
  const sig = await crypto.subtle.sign(
    { name: "Ed25519" },
    pair.privateKey,
    new TextEncoder().encode(signingInput(keyId, payloadSha256)),
  );
  return strToU8(
    JSON.stringify({
      format: CAPSULE_FORMAT,
      alg: "Ed25519",
      key_id: keyId,
      payload_sha256: payloadSha256,
      signature: base64(new Uint8Array(sig)),
      ...overrides,
    }),
  );
}

const PAYLOAD = strToU8(
  JSON.stringify({ lsml: "1.2", scene_id: "capsule-test" }),
);

describe("verifySignedCapsule", () => {
  it("accepts a valid capsule and returns the key id", async () => {
    const { pair, publicB64 } = await testKey();
    const capsule = await signCapsule(pair, PAYLOAD);
    await expect(
      verifySignedCapsule(PAYLOAD, capsule, trustStore(publicB64)),
    ).resolves.toBe(KEY_ID);
  });

  it("verifies the shared interop vector", async () => {
    const fixture = JSON.parse(
      readFileSync(
        "fixtures/signed-capsule-v1-test-vector.json",
        "utf8",
      ),
    );
    const payload = strToU8(fixture.payload_utf8);
    await expect(
      verifySignedCapsule(
        payload,
        strToU8(JSON.stringify(fixture.capsule)),
        parseTrustStore(fixture.trust_store),
      ),
    ).resolves.toBe("zabcanvas-test-2026-12-09-01");
  });

  it("rejects a tampered payload", async () => {
    const { pair, publicB64 } = await testKey();
    const capsule = await signCapsule(pair, PAYLOAD);
    const tampered = new Uint8Array(PAYLOAD);
    tampered[10] = (tampered[10] ?? 0) ^ 0xff;
    await expect(
      verifySignedCapsule(tampered, capsule, trustStore(publicB64)),
    ).rejects.toMatchObject({ code: "HASH_MISMATCH" });
  });

  it("rejects a tampered signature", async () => {
    const { pair, publicB64 } = await testKey();
    const capsule = JSON.parse(
      new TextDecoder().decode(await signCapsule(pair, PAYLOAD)),
    );
    const sig = new Uint8Array(
      [...atob(capsule.signature)].map((c) => c.charCodeAt(0)),
    );
    sig[0] = (sig[0] ?? 0) ^ 0xff;
    capsule.signature = base64(sig);
    await expect(
      verifySignedCapsule(
        PAYLOAD,
        strToU8(JSON.stringify(capsule)),
        trustStore(publicB64),
      ),
    ).rejects.toMatchObject({ code: "BAD_SIGNATURE" });
  });

  it("rejects a missing capsule", async () => {
    const { publicB64 } = await testKey();
    await expect(
      verifySignedCapsule(PAYLOAD, new Uint8Array(0), trustStore(publicB64)),
    ).rejects.toBeInstanceOf(SignedCapsuleError);
    await expect(
      verifySignedCapsule(PAYLOAD, "{}", trustStore(publicB64)),
    ).rejects.toMatchObject({ code: "MALFORMED_CAPSULE" });
  });

  it("rejects an unknown key", async () => {
    const { publicB64 } = await testKey();
    const other = await testKey();
    const capsule = await signCapsule(
      other.pair,
      PAYLOAD,
      {},
      "zabcanvas-test-02",
    );
    await expect(
      verifySignedCapsule(PAYLOAD, capsule, trustStore(publicB64)),
    ).rejects.toMatchObject({ code: "UNKNOWN_KEY" });
  });

  it("rejects revoked and expired keys, accepts retiring ones", async () => {
    const { pair, publicB64 } = await testKey();
    const capsule = await signCapsule(pair, PAYLOAD);
    await expect(
      verifySignedCapsule(
        PAYLOAD,
        capsule,
        trustStore(publicB64, { status: "revoked" }),
      ),
    ).rejects.toMatchObject({ code: "REVOKED_KEY" });
    await expect(
      verifySignedCapsule(
        PAYLOAD,
        capsule,
        trustStore(publicB64, {}, [KEY_ID]),
      ),
    ).rejects.toMatchObject({ code: "REVOKED_KEY" });
    await expect(
      verifySignedCapsule(
        PAYLOAD,
        capsule,
        trustStore(publicB64, { valid_until: "2026-01-01T00:00:00Z" }),
      ),
    ).rejects.toMatchObject({ code: "KEY_NOT_VALID" });
    await expect(
      verifySignedCapsule(
        PAYLOAD,
        capsule,
        trustStore(publicB64, { valid_from: "2999-01-01T00:00:00Z" }),
      ),
    ).rejects.toMatchObject({ code: "KEY_NOT_VALID" });
    await expect(
      verifySignedCapsule(
        PAYLOAD,
        capsule,
        trustStore(publicB64, { status: "retiring" }),
      ),
    ).resolves.toBe(KEY_ID);
  });

  it("rejects malformed capsules", async () => {
    const { pair, publicB64 } = await testKey();
    const base = JSON.parse(
      new TextDecoder().decode(await signCapsule(pair, PAYLOAD)),
    );
    const cases: Array<Record<string, unknown>> = [
      { ...base, extra: "nope" },
      { ...base, format: "lsdp-signed-capsule/2" },
      { ...base, key_id: "evil key;id" },
      {
        ...base,
        payload_sha256: (
          base.payload_sha256 as string
        ).toUpperCase(),
      },
      { ...base, issued_at: "not-a-date" },
    ];
    for (const capsule of cases) {
      await expect(
        verifySignedCapsule(
          PAYLOAD,
          strToU8(JSON.stringify(capsule)),
          trustStore(publicB64),
        ),
      ).rejects.toMatchObject({ code: "MALFORMED_CAPSULE" });
    }
  });
});

/** Build a published LSMLZ delivery, optionally with a capsule sibling. */
async function signedDelivery(
  capsuleBytes?: Uint8Array,
): Promise<SceneSourceDelivery> {
  const asset = strToU8("asset bytes");
  const path = `assets/${hash(asset).slice(7)}.png`;
  const document = {
    lsml: "1.2",
    scene_id: "complete-scene",
    scene_version: "",
    layout: { type: "frame", children: [] },
    defaults: { title: "published" },
  };
  document.scene_version = await bundleAddress(document);
  const bytes = strToU8(canonicalize(document));
  const manifest = nativeManifest(document.scene_id, document.scene_version);
  manifest.readiness.offline_ready = true;
  manifest.readiness.binding_closure_complete = true;
  manifest.binding_closure = [
    { binding_id: "blue-1", source_digest: "validated-blue" },
  ];
  const { manifest_digest: _digest, ...unsigned } = manifest;
  manifest.manifest_digest = hash(strToU8(canonicalize(unsigned)));
  return {
    sceneId: document.scene_id,
    sceneVersion: document.scene_version,
    revision: 1,
    sourceDigest: hash(bytes),
    format: "lsmlz",
    data: zipSync({
      "scene.lsml": bytes,
      ...(capsuleBytes ? { "capsule.json": capsuleBytes } : {}),
      [path]: asset,
    }),
    assets: new Map(),
    blueManifest: manifest,
  };
}

describe("antenna admission (scene library resolver)", () => {
  it("accepts a signed scene, refuses unsigned or wrongly signed ones", async () => {
    const { pair, publicB64 } = await testKey();
    const trust = trustStore(publicB64);
    const signed = await signedDelivery();
    // The capsule signs the scene.lsml bytes (the payload), not the
    // LSMLZ archive bytes.
    const sceneBytes = unzipSync(signed.data)["scene.lsml"]!;
    const goodCapsule = await signCapsule(pair, sceneBytes);
    const withCapsule = await signedDelivery(goodCapsule);
    const library = {
      read: async () => encodeSceneSource(withCapsule),
    } as unknown as SceneSourceLibrary;
    const resolve = sceneLibraryResolver(library, {
      capsuleTrustStore: trust,
    });
    const document = await resolve(
      withCapsule.sceneId,
      withCapsule.sceneVersion,
    );
    expect(document?.scene_id).toBe("complete-scene");

    // No capsule at all: fail-closed, scene not switched.
    const unsigned = await signedDelivery();
    const unsignedLibrary = {
      read: async () => encodeSceneSource(unsigned),
    } as unknown as SceneSourceLibrary;
    await expect(
      sceneLibraryResolver(unsignedLibrary, { capsuleTrustStore: trust })(
        unsigned.sceneId,
        unsigned.sceneVersion,
      ),
    ).resolves.toBeNull();

    // Capsule signed by an unknown key: fail-closed.
    const other = await testKey();
    const wrongCapsule = await signCapsule(
      other.pair,
      sceneBytes,
      {},
      "zabcanvas-test-02",
    );
    const wrong = await signedDelivery(wrongCapsule);
    const wrongLibrary = {
      read: async () => encodeSceneSource(wrong),
    } as unknown as SceneSourceLibrary;
    await expect(
      sceneLibraryResolver(wrongLibrary, { capsuleTrustStore: trust })(
        wrong.sceneId,
        wrong.sceneVersion,
      ),
    ).resolves.toBeNull();

    // Legacy mode (no trust store configured): unchanged behaviour.
    await expect(
      sceneLibraryResolver(unsignedLibrary)(
        unsigned.sceneId,
        unsigned.sceneVersion,
      ),
    ).resolves.not.toBeNull();
  });

  it("verifySceneSourceCapsule rejects a delivery without capsule.json", async () => {
    const { publicB64 } = await testKey();
    const unsigned = await signedDelivery();
    const decoded = decodeSceneSource(encodeSceneSource(unsigned));
    await expect(
      verifySceneSourceCapsule(decoded, trustStore(publicB64)),
    ).rejects.toThrow("SOURCE_INTEGRITY_FAILED");
  });
});

describe("provenance bypass (NativeSceneAssets)", () => {
  it("refuses a local-authoring origin whose digest does not match its bytes", async () => {
    const { sceneId, sceneVersion, sourceDigest, data, assets } =
      await (async () => {
        const delivery = await signedDelivery();
        const sceneBytes = unzipSync(delivery.data)["scene.lsml"]!;
        return {
          sceneId: delivery.sceneId,
          sceneVersion: delivery.sceneVersion,
          sourceDigest: delivery.sourceDigest,
          data: sceneBytes,
          assets: delivery.assets,
        };
      })();
    const tampered = new Uint8Array(data);
    tampered[20] = (tampered[20] ?? 0) ^ 0xff;
    expect(
      () =>
        new NativeSceneAssets({
          provenance: "local-authoring",
          fontDigests: [],
          sceneId,
          revision: 0,
          sceneVersion,
          sourceDigest,
          format: "lsml",
          data: tampered,
          assets,
        }),
    ).toThrow("Local authoring source integrity mismatch");
    // Untouched bytes still pass (integrity re-verified, not just trusted).
    const assetsOk = new NativeSceneAssets({
      provenance: "local-authoring",
      fontDigests: [],
      sceneId,
      revision: 0,
      sceneVersion,
      sourceDigest,
      format: "lsml",
      data,
      assets,
    });
    expect(assetsOk).toBeDefined();
  });
});

describe("trust store seed (loadTrustStoreFromFile)", () => {
  function tempStore(contents: string): string {
    const dir = mkdtempSync(join(tmpdir(), "solar-trust-"));
    const path = join(dir, "trust-roots.json");
    writeFileSync(path, contents);
    return path;
  }

  it("loads the shared interop vector's trust store from a file and verifies it", async () => {
    const fixture = JSON.parse(
      readFileSync("fixtures/signed-capsule-v1-test-vector.json", "utf8"),
    );
    const path = tempStore(JSON.stringify(fixture.trust_store));
    const loaded = loadTrustStoreFromFile(path);
    expect(loaded.keys).toHaveLength(1);
    expect(loaded.keys[0]?.key_id).toBe("zabcanvas-test-2026-12-09-01");
    await expect(
      verifySignedCapsule(
        strToU8(fixture.payload_utf8),
        strToU8(JSON.stringify(fixture.capsule)),
        loaded,
      ),
    ).resolves.toBe("zabcanvas-test-2026-12-09-01");
    rmSync(path, { force: true });
  });

  it("loads the shipped seed (zero keys) — which verifies nothing", async () => {
    const loaded = loadTrustStoreFromFile("config/trust-roots.example.json");
    expect(loaded.format).toBe(TRUST_FORMAT);
    expect(loaded.keys).toHaveLength(0);
    const { pair, publicB64 } = await testKey();
    const capsule = await signCapsule(pair, PAYLOAD);
    await expect(
      verifySignedCapsule(PAYLOAD, capsule, loaded),
    ).rejects.toMatchObject({ code: "UNKNOWN_KEY" });
    expect(publicB64).toBeTruthy();
  });

  it("refuses a missing, malformed, or wrong-format file", () => {
    expect(() =>
      loadTrustStoreFromFile(join(tmpdir(), "no-such-trust.json")),
    ).toThrow(/cannot read trust store/);
    expect(() => loadTrustStoreFromFile(tempStore("{not json"))).toThrow(
      /not valid JSON/,
    );
    expect(() =>
      loadTrustStoreFromFile(
        tempStore(JSON.stringify({ format: "other/1", keys: [] })),
      ),
    ).toThrow(/not a valid lsdp-trust-roots\/1 document/);
  });

  it("resolves the inline store, the seed file, or neither — and refuses both", async () => {
    const { publicB64 } = await testKey();
    const trust = trustStore(publicB64);
    expect(resolveCapsuleTrustStore({ capsuleTrustStore: trust })).toBe(trust);
    const fromFile = resolveCapsuleTrustStore({
      capsuleTrustStorePath: tempStore(JSON.stringify(trust)),
    });
    expect(fromFile?.keys).toHaveLength(1);
    expect(resolveCapsuleTrustStore({})).toBeUndefined();
    expect(() =>
      resolveCapsuleTrustStore({
        capsuleTrustStore: trust,
        capsuleTrustStorePath: tempStore(JSON.stringify(trust)),
      }),
    ).toThrow("ORION_SCENE_CONTROL_TRUST_STORE_AMBIGUOUS");
  });

  it("drives the antenna resolver from a file-loaded store", async () => {
    const { pair, publicB64 } = await testKey();
    const trust = trustStore(publicB64);
    const path = tempStore(JSON.stringify(trust));
    const loaded = loadTrustStoreFromFile(path);
    const signed = await signedDelivery();
    const sceneBytes = unzipSync(signed.data)["scene.lsml"]!;
    const goodCapsule = await signCapsule(pair, sceneBytes);
    const withCapsule = await signedDelivery(goodCapsule);
    const library = {
      read: async () => encodeSceneSource(withCapsule),
    } as unknown as SceneSourceLibrary;
    const document = await sceneLibraryResolver(library, {
      capsuleTrustStore: loaded,
    })(withCapsule.sceneId, withCapsule.sceneVersion);
    expect(document?.scene_id).toBe("complete-scene");
    rmSync(path, { force: true });
  });
});
