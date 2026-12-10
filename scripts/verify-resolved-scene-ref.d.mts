// Types for the adjacent `verify-resolved-scene-ref.mjs` (strict
// `zabcanvas.resolved-scene-ref.v1` verifier, mirror of Orion
// `internal/attestation/verify.go`).
export const RESOLVED_SCENE_REF_ISSUER: string;
export const RESOLVED_SCENE_REF_AUDIENCE: string;
export const RESOLVED_SCENE_REF_ALG: string;
export const RESOLVED_SCENE_REF_TYP: string;
export const RESOLVED_SCENE_REF_SCHEMA: string;

export interface ResolvedSceneRefClaims {
  schema_version: string;
  ref_id: string;
  attestation_id: string;
  issuer: string;
  audience: string;
  subject: string;
  owner_id: string;
  tenant_id: string;
  show_id?: string;
  stream_id: string;
  allowed_actions: string[];
  scene_id: string;
  revision_id: string;
  scene_digest: string;
  artifact_set_digest: string;
  blue_program_digest?: string;
  render_bundle_digest?: string;
  readiness_attestation_id: string;
  readiness_digest: string;
  readiness_expires_at: number;
  issued_at: number;
  not_before: number;
  expires_at: number;
  kid: string;
  canvas_locator: string;
}

export interface VerifyResolvedSceneRefOptions {
  principal: string;
  ownerId: string;
  tenantId: string;
  showId?: string;
  streamId: string;
  action: string;
  locatorPrefix: string;
  clockSkewSeconds?: number;
  nowSeconds?: number;
}

export type ResolvedSceneRefTrust =
  | Record<string, string | Uint8Array>
  | Map<string, string | Uint8Array>;

export function verifyResolvedSceneRef(
  jws: string,
  trust: ResolvedSceneRefTrust,
  opts: VerifyResolvedSceneRefOptions,
): ResolvedSceneRefClaims;

export function signResolvedSceneRef(
  privateKey: unknown,
  kid: string,
  claims: Omit<ResolvedSceneRefClaims, "kid">,
): string;

export function sha256Digest(bytes: Uint8Array): string;
