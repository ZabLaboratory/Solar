// Strict verification of a `zabcanvas.resolved-scene-ref.v1` JWS.
//
// This is the Solar-side mirror of Orion `internal/attestation/verify.go`
// (ADR-BLUE-012 §6.2): the same strict profile — exact protected header,
// Ed25519 signature against a pinned trust map, required claims, issuer /
// audience pinning, locator confinement, expiry / readiness expiry, and
// scope authorization. It is used by the local Bastion B4 replay
// (`scripts/prove-broker-delegation-local.mjs`, mock broker) so the replay
// exercises the real contract instead of a permissive stand-in.
//
// It is NOT the production verifier: the production proof
// (`scripts/prove-authenticated-canvas.mjs`) keeps its own inline check
// against the live Canvas trust endpoint, and Orion remains the authority
// that gates Canvas I/O. Any divergence found against `verify.go` is a
// bug in this file, not a relaxation of the contract.
import {
  createHash,
  createPublicKey,
  sign as cryptoSign,
  verify as cryptoVerify,
} from "node:crypto";

export const RESOLVED_SCENE_REF_ISSUER = "https://zabcanvas.internal";
export const RESOLVED_SCENE_REF_AUDIENCE = "orion";
export const RESOLVED_SCENE_REF_ALG = "EdDSA";
export const RESOLVED_SCENE_REF_TYP = "zabcanvas-resolved-scene-ref+jws";
export const RESOLVED_SCENE_REF_SCHEMA = "zabcanvas.resolved-scene-ref.v1";

const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const DIGEST_PATTERN = /^sha256:[0-9a-f]{64}$/;

const CLAIM_FIELDS = new Set([
  "schema_version",
  "ref_id",
  "attestation_id",
  "issuer",
  "audience",
  "subject",
  "owner_id",
  "tenant_id",
  "show_id",
  "stream_id",
  "allowed_actions",
  "scene_id",
  "revision_id",
  "scene_digest",
  "artifact_set_digest",
  "blue_program_digest",
  "render_bundle_digest",
  "readiness_attestation_id",
  "readiness_digest",
  "readiness_expires_at",
  "issued_at",
  "not_before",
  "expires_at",
  "kid",
  "canvas_locator",
]);

const REQUIRED_STRING_CLAIMS = [
  "schema_version",
  "ref_id",
  "attestation_id",
  "issuer",
  "audience",
  "subject",
  "owner_id",
  "tenant_id",
  "stream_id",
  "scene_id",
  "revision_id",
  "scene_digest",
  "artifact_set_digest",
  "readiness_attestation_id",
  "readiness_digest",
  "canvas_locator",
];

const REQUIRED_TIMESTAMP_CLAIMS = [
  "readiness_expires_at",
  "issued_at",
  "not_before",
  "expires_at",
];

const ID_CLAIMS = [
  "ref_id",
  "attestation_id",
  "scene_id",
  "revision_id",
  "owner_id",
  "tenant_id",
  "stream_id",
];

function fail(code, detail) {
  throw new Error(`RESOLVED_SCENE_REF_${code}: ${detail}`);
}

function b64urlDecode(segment, what) {
  try {
    return Buffer.from(segment, "base64url");
  } catch {
    fail("MALFORMED", `undecodable ${what} segment`);
  }
}

function publicKeyBytes(entry) {
  if (typeof entry === "string")
    return Buffer.from(entry, "base64");
  if (entry instanceof Uint8Array) return Buffer.from(entry);
  fail("UNKNOWN_KEY", "trust entry is neither base64 nor raw bytes");
}

/** Reject a top-level JSON object with a repeated key (JSON.parse keeps the last). */
function assertNoDuplicateTopLevelKeys(raw, what) {
  const text = new TextDecoder().decode(raw);
  let i = 0;
  const skipWs = () => {
    while (i < text.length && /\s/.test(text[i])) i++;
  };
  const parseString = () => {
    if (text[i] !== '"') fail("PAYLOAD", `${what} is not a JSON object`);
    i++;
    let out = "";
    while (i < text.length) {
      const ch = text[i];
      if (ch === "\\") {
        const esc = text[i + 1];
        if (esc === "u") {
          out += String.fromCharCode(Number.parseInt(text.slice(i + 2, i + 6), 16));
          i += 6;
        } else {
          out += esc === "n" ? "\n" : esc === "t" ? "\t" : esc === "r" ? "\r" : esc;
          i += 2;
        }
      } else if (ch === '"') {
        i++;
        return out;
      } else {
        out += ch;
        i++;
      }
    }
    fail("PAYLOAD", `${what} has an unterminated string`);
  };
  const skipValue = () => {
    skipWs();
    const ch = text[i];
    if (ch === '"') {
      parseString();
    } else if (ch === "{") {
      let depth = 0;
      while (i < text.length) {
        if (text[i] === '"') parseString();
        else if (text[i] === "{") {
          depth++;
          i++;
        } else if (text[i] === "}") {
          depth--;
          i++;
          if (depth === 0) return;
        } else i++;
      }
    } else if (ch === "[") {
      let depth = 0;
      while (i < text.length) {
        if (text[i] === '"') parseString();
        else if (text[i] === "[") {
          depth++;
          i++;
        } else if (text[i] === "]") {
          depth--;
          i++;
          if (depth === 0) return;
        } else i++;
      }
    } else {
      while (i < text.length && !/[,\]}]/.test(text[i])) i++;
    }
  };
  skipWs();
  if (text[i] !== "{") fail("PAYLOAD", `${what} is not a JSON object`);
  i++;
  const seen = new Set();
  for (;;) {
    skipWs();
    if (text[i] === "}") return;
    const key = parseString();
    if (seen.has(key)) fail("PAYLOAD", `duplicate key ${JSON.stringify(key)} in ${what}`);
    seen.add(key);
    skipWs();
    if (text[i] !== ":") fail("PAYLOAD", `${what} is not a JSON object`);
    i++;
    skipValue();
    skipWs();
    if (text[i] === ",") {
      i++;
      continue;
    }
    if (text[i] === "}") return;
    fail("PAYLOAD", `${what} is not a JSON object`);
  }
}

function isNFC(value) {
  return value.normalize("NFC") === value;
}

function validateLocator(locator, prefix) {
  if (locator === "") fail("LOCATOR", "empty");
  if (locator.includes("\\")) fail("LOCATOR", "backslash");
  if (locator.includes("://") || locator.startsWith("//"))
    fail("LOCATOR", "absolute/scheme-relative");
  if (locator.includes("#") || locator.includes("@"))
    fail("LOCATOR", "fragment/userinfo");
  if (locator.startsWith("/") && !prefix.startsWith("/"))
    fail("LOCATOR", "absolute path");
  if (!locator.startsWith(prefix)) fail("LOCATOR", "outside configured prefix");
  for (const segment of locator.split("/"))
    if (segment === ".." || segment === ".")
      fail("LOCATOR", "traversal segment");
}

/**
 * Verify a compact `zabcanvas.resolved-scene-ref.v1` JWS.
 *
 * @param {string} jws compact serialization
 * @param {Record<string, string | Uint8Array>} trust kid -> Ed25519 public
 *   key (standard base64, as in `canvas-trust.json`, or raw 32 bytes)
 * @param {object} opts { principal, ownerId, tenantId, showId?, streamId,
 *   action, locatorPrefix, clockSkewSeconds?, nowSeconds? }
 * @returns {object} the parsed claims on success; throws fail-closed.
 */
export function verifyResolvedSceneRef(jws, trust, opts) {
  const parts = String(jws).split(".");
  if (parts.length !== 3) fail("MALFORMED", "expected 3 JWS segments");
  const [headerB64, payloadB64, sigB64] = parts;
  const headerRaw = b64urlDecode(headerB64, "header");
  const payloadRaw = b64urlDecode(payloadB64, "payload");
  const signature = b64urlDecode(sigB64, "signature");

  assertNoDuplicateTopLevelKeys(headerRaw, "header");
  let header;
  try {
    header = JSON.parse(new TextDecoder().decode(headerRaw));
  } catch {
    fail("HEADER", "header is not valid JSON");
  }
  if (header === null || typeof header !== "object" || Array.isArray(header))
    fail("HEADER", "header is not a JSON object");
  if ("crit" in header) fail("HEADER", "crit present");
  for (const key of Object.keys(header))
    if (!["alg", "kid", "typ"].includes(key))
      fail("HEADER", `unexpected header parameter ${JSON.stringify(key)}`);
  if (header.alg !== RESOLVED_SCENE_REF_ALG) fail("HEADER", "alg");
  if (header.typ !== RESOLVED_SCENE_REF_TYP) fail("HEADER", "typ");
  if (typeof header.kid !== "string" || header.kid === "")
    fail("HEADER", "missing or empty kid");
  const kid = header.kid;

  const trustEntry = trust instanceof Map ? trust.get(kid) : trust[kid];
  if (trustEntry === undefined) fail("UNKNOWN_KEY", `untrusted kid ${kid}`);
  const publicKey = publicKeyBytes(trustEntry);
  if (publicKey.length !== 32) fail("UNKNOWN_KEY", `bad key length for kid ${kid}`);

  // Ed25519 SPKI prefix, as in `prove-authenticated-canvas.mjs`.
  const spki = Buffer.concat([
    Buffer.from("302a300506032b6570032100", "hex"),
    publicKey,
  ]);
  let ok;
  try {
    ok = cryptoVerify(
      null,
      Buffer.from(`${headerB64}.${payloadB64}`),
      createPublicKey({ format: "der", type: "spki", key: spki }),
      signature,
    );
  } catch {
    fail("BAD_SIGNATURE", "signature verification failed");
  }
  if (!ok) fail("BAD_SIGNATURE", "signature verification failed");

  assertNoDuplicateTopLevelKeys(payloadRaw, "payload");
  let payloadText;
  try {
    payloadText = new TextDecoder("utf-8", { fatal: true }).decode(payloadRaw);
  } catch {
    fail("PAYLOAD", "invalid UTF-8");
  }
  let claims;
  try {
    claims = JSON.parse(payloadText);
  } catch {
    fail("PAYLOAD", "payload is not valid JSON");
  }
  if (claims === null || typeof claims !== "object" || Array.isArray(claims))
    fail("PAYLOAD", "payload is not a JSON object");
  for (const key of Object.keys(claims))
    if (!CLAIM_FIELDS.has(key))
      fail("PAYLOAD", `unknown claim ${JSON.stringify(key)}`);
  if (claims.kid !== kid)
    fail("PAYLOAD", "payload kid does not match protected header");
  for (const name of REQUIRED_STRING_CLAIMS)
    if (typeof claims[name] !== "string" || claims[name] === "")
      fail("PAYLOAD", `missing ${name}`);
  for (const name of REQUIRED_TIMESTAMP_CLAIMS)
    if (!Number.isInteger(claims[name]) || claims[name] === 0)
      fail("PAYLOAD", `missing timestamp ${name}`);
  const idFields = Object.fromEntries(
    ID_CLAIMS.map((name) => [name, claims[name]]),
  );
  if (typeof claims.show_id === "string" && claims.show_id !== "")
    idFields.show_id = claims.show_id;
  for (const [name, value] of Object.entries(idFields))
    if (!ID_PATTERN.test(value) || !isNFC(value))
      fail("PAYLOAD", `invalid id ${name}`);
  for (const name of ["scene_digest", "artifact_set_digest", "readiness_digest"])
    if (!DIGEST_PATTERN.test(claims[name]))
      fail("PAYLOAD", `invalid digest ${name}`);
  for (const name of ["blue_program_digest", "render_bundle_digest"])
    if (
      typeof claims[name] === "string" &&
      claims[name] !== "" &&
      !DIGEST_PATTERN.test(claims[name])
    )
      fail("PAYLOAD", `invalid digest ${name}`);
  if (!Array.isArray(claims.allowed_actions) || claims.allowed_actions.length === 0)
    fail("PAYLOAD", "empty allowed_actions");
  const sorted = [...claims.allowed_actions].sort();
  const seenActions = new Set();
  claims.allowed_actions.forEach((action, index) => {
    if (typeof action !== "string") fail("PAYLOAD", "non-string allowed_action");
    if (seenActions.has(action))
      fail("PAYLOAD", `duplicate allowed_action ${JSON.stringify(action)}`);
    seenActions.add(action);
    if (action !== sorted[index])
      fail("PAYLOAD", "allowed_actions not lexically ordered");
  });

  if (
    claims.issuer !== RESOLVED_SCENE_REF_ISSUER ||
    claims.audience !== RESOLVED_SCENE_REF_AUDIENCE
  )
    fail("ISSUER_AUDIENCE", "issuer/audience mismatch");
  validateLocator(claims.canvas_locator, opts.locatorPrefix);

  const now = opts.nowSeconds ?? Math.floor(Date.now() / 1000);
  const skew = Math.max(0, opts.clockSkewSeconds ?? 0);
  if (now < claims.not_before && now + skew < claims.not_before)
    fail("EXPIRED", "not yet valid");
  if (now >= claims.expires_at) fail("EXPIRED", "expired");
  if (now >= claims.readiness_expires_at)
    fail("READINESS_EXPIRED", "readiness attestation expired");

  if (claims.subject !== opts.principal) fail("MISMATCH", "subject");
  if (claims.owner_id !== opts.ownerId || claims.tenant_id !== opts.tenantId)
    fail("MISMATCH", "owner/tenant");
  if (claims.stream_id !== opts.streamId) fail("MISMATCH", "stream_id");
  if (opts.showId !== undefined && opts.showId !== "" && claims.show_id !== opts.showId)
    fail("MISMATCH", "show_id");
  if (!claims.allowed_actions.includes(opts.action))
    fail("MISMATCH", `action ${JSON.stringify(opts.action)} not allowed`);

  return claims;
}

/** Mint a `zabcanvas.resolved-scene-ref.v1` JWS (test / mock use only). */
export function signResolvedSceneRef(privateKey, kid, claims) {
  const header = { alg: RESOLVED_SCENE_REF_ALG, kid, typ: RESOLVED_SCENE_REF_TYP };
  const headerB64 = Buffer.from(JSON.stringify(header)).toString("base64url");
  const payloadB64 = Buffer.from(
    JSON.stringify({ ...claims, kid }),
  ).toString("base64url");
  const signature = cryptoSign(null, Buffer.from(`${headerB64}.${payloadB64}`), privateKey);
  return `${headerB64}.${payloadB64}.${Buffer.from(signature).toString("base64url")}`;
}

export function sha256Digest(bytes) {
  return "sha256:" + createHash("sha256").update(bytes).digest("hex");
}
