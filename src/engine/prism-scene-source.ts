import { unzipSync } from "fflate";
import { decodeSceneSource, verifySceneSourceCapsule } from "../scenes/cache";
import { requireLSML, type LSMLDocument } from "../scenes/native-document";
import type { TrustStore } from "../scenes/signed-capsule";
import {
  validateRegistry,
  type OrionSceneRegistry,
  type SceneResolver,
} from "./orion-scene-control";

/**
 * Prism scene source — decision A (Q-M8, tranchée par Mathias 2026-12-10
 * 15:38 CET : « Go tout traiter »).
 *
 * Prism fournit tout : le registre des scènes et les bundles par
 * `scene_id`. Solar reste un exécuteur bête — ce module est l'adaptateur
 * HTTP côté Solar, Prism n'a qu'à servir des bytes ; aucune synchronisation
 * gateway côté Solar, aucun registre local. Le contrat HTTP que Prism doit
 * servir est spécifié dans `docs/development/prism-scene-source.md`.
 *
 * Failure semantics (décision A, §6 de `m8-scene-registry.md`) :
 * - `scene_id` inconnu (Prism 404) → le résolveur retourne `null` : la
 *   décision est `unknown-scene`, la scène courante est maintenue, le
 *   consommateur reste vivant.
 * - Bundle invalide (bytes illisibles, JSON non-LSML, identité
 *   `scene_id` / `scene_version` différente de la décision) → `null`,
 *   même maintien de scène. Jamais d'approximation : pas de « version la
 *   plus proche », pas de document partiel.
 * - Prism indisponible (réseau, 5xx, timeout) → `null` aussi, avec un
 *   rapport `unavailable` via `onError`. Une panne Prism transitoire ne
 *   doit jamais arrêter le consommateur en plein direct : la décision
 *   non résolue est une scène maintenue, pas un switch partiel. C'est
 *   une dérogation documentée à la règle §3.4 de `m8-scene-registry.md`
 *   (« un résolveur qui lève arrête le consommateur »), qui visait une
 *   bibliothèque locale corrompue, pas une panne réseau transitoire.
 *   L'hôte observe la panne via `onError` et l'événement
 *   `unknown-scene` (raison `unresolved`) du consommateur.
 * - Registre indisponible au démarrage → `fetchPrismRegistry` lève
 *   `PRISM_REGISTRY_UNAVAILABLE` : sans registre validé, le
 *   consommateur ne démarre pas (fail-closed côté démarrage).
 */

export const DEFAULT_PRISM_SCENE_TIMEOUT_MS = 5_000;

export type PrismSceneSourceErrorKind =
  | "unavailable"
  | "unknown-scene"
  | "invalid-bundle";

export interface PrismSceneSourceErrorReport {
  kind: PrismSceneSourceErrorKind;
  sceneId?: string;
  sceneVersion?: string | null;
  status?: number;
  error?: string;
}

export interface PrismSceneSourceConfig {
  /**
   * Base URL of the Prism scene source, e.g. `https://<prism-host>/scenes-api`.
   * The host provides it at runtime — never hard-code a production origin
   * here (deployment egress gate: closed `allowed-origins` list).
   * No trailing slash needed.
   */
  baseUrl: string;
  /** Injectable fetch (tests, host-provided agent). Defaults to global fetch. */
  fetchImpl?: typeof fetch;
  /** Per-request timeout. Defaults to 5000 ms. */
  timeoutMs?: number;
  /** Registry path. Defaults to `/scene-registry`. */
  registryPath?: string;
  /** Scenes path. Defaults to `/scenes`. */
  scenesPath?: string;
  /**
   * Called on every resolution failure with the cause — the only
   * observability for a `null` (the consumer only sees `unresolved`).
   * Never throws into the resolver: a throwing `onError` is swallowed.
   */
  onError?: (report: PrismSceneSourceErrorReport) => void;
  /**
   * Signed-capsule trust store (`lsdp-trust-roots/1`). When set, a zip
   * delivery without a valid detached capsule is refused (same rule as
   * the library resolver). Raw LSML JSON carries no capsule and is
   * refused as well when a trust store is set.
   */
  capsuleTrustStore?: TrustStore;
}

function trimBaseUrl(baseUrl: string): string {
  return baseUrl.replace(/\/+$/, "");
}

function report(
  config: PrismSceneSourceConfig,
  report: PrismSceneSourceErrorReport,
): void {
  try {
    config.onError?.(report);
  } catch {
    // Observability must never break resolution.
  }
}

function errorMessage(error: unknown): string {
  return String(error instanceof Error ? error.message : error);
}

interface PrismResponse {
  ok: boolean;
  status: number;
  bytes: Uint8Array;
}

async function fetchWithTimeout(
  fetchImpl: typeof fetch,
  url: string,
  timeoutMs: number,
): Promise<PrismResponse> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error("PRISM_SCENE_SOURCE_TIMEOUT"));
    }, timeoutMs);
  });
  try {
    return await Promise.race([
      fetchImpl(url, { signal: controller.signal, redirect: "error" }).then(
        async (response) => {
          if (!response.ok) {
            void response.body?.cancel().catch(() => {});
            return {
              ok: false,
              status: response.status,
              bytes: new Uint8Array(),
            };
          }
          // A server can send headers before its connection stalls. Keep the
          // same deadline until the complete registry or scene has arrived.
          return {
            ok: true,
            status: response.status,
            bytes: new Uint8Array(await response.arrayBuffer()),
          };
        },
      ),
      timeout,
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Decode one Prism bundle into its LSML document, or `null` when the bytes
 * are not an exact, valid bundle for (`sceneId`, `sceneVersion`).
 * Accepts the two serving shapes Prism may use:
 * 1. a `solar.scene-cache.v1` delivery (zip, same format as the library),
 * 2. raw LSML JSON bytes.
 */
async function decodePrismBundle(
  bytes: Uint8Array,
  sceneId: string,
  sceneVersion: string,
  capsuleTrustStore?: TrustStore,
): Promise<LSMLDocument | null> {
  try {
    const delivery = decodeSceneSource(bytes);
    if (delivery.sceneId !== sceneId || delivery.sceneVersion !== sceneVersion)
      return null;
    if (capsuleTrustStore)
      await verifySceneSourceCapsule(delivery, capsuleTrustStore);
    const raw =
      delivery.format === "lsml"
        ? delivery.data
        : unzipSync(delivery.data)["scene.lsml"];
    if (!raw) return null;
    const document = requireLSML(JSON.parse(new TextDecoder().decode(raw)));
    if (
      document.scene_id !== sceneId ||
      document.scene_version !== sceneVersion
    )
      return null;
    return document;
  } catch {
    // Not a delivery — fall through to the raw LSML JSON shape.
  }
  try {
    const document = requireLSML(JSON.parse(new TextDecoder().decode(bytes)));
    // Raw LSML JSON carries no detached capsule: with a trust store set
    // it cannot verify, so it is refused like an unsigned delivery.
    if (capsuleTrustStore) return null;
    if (
      document.scene_id !== sceneId ||
      document.scene_version !== sceneVersion
    )
      return null;
    return document;
  } catch {
    return null;
  }
}

/**
 * Decision-A bundle resolver: fetch the exact LSML document for
 * (`sceneId`, `sceneVersion`) from Prism at switch time, or `null` when
 * it is unknown, invalid, or Prism cannot be reached. Never throws for a
 * resolution failure (see the module header for the failure semantics);
 * never approximates — a decision without `sceneVersion` resolves to
 * `null`, like the library resolver.
 */
export function prismSceneResolver(
  config: PrismSceneSourceConfig,
): SceneResolver {
  const fetchImpl = config.fetchImpl ?? globalThis.fetch;
  const timeoutMs = config.timeoutMs ?? DEFAULT_PRISM_SCENE_TIMEOUT_MS;
  const scenesPath = config.scenesPath ?? "/scenes";
  const base = trimBaseUrl(config.baseUrl);
  return async (sceneId, sceneVersion) => {
    if (!sceneVersion) return null;
    const url = `${base}${scenesPath}/${encodeURIComponent(sceneId)}?version=${encodeURIComponent(sceneVersion)}`;
    let response: PrismResponse;
    try {
      response = await fetchWithTimeout(fetchImpl, url, timeoutMs);
    } catch (error) {
      report(config, {
        kind: "unavailable",
        sceneId,
        sceneVersion,
        error: errorMessage(error),
      });
      return null;
    }
    if (response.status === 404) {
      report(config, {
        kind: "unknown-scene",
        sceneId,
        sceneVersion,
        status: 404,
      });
      return null;
    }
    if (!response.ok) {
      report(config, {
        kind: "unavailable",
        sceneId,
        sceneVersion,
        status: response.status,
      });
      return null;
    }
    const document = await decodePrismBundle(
      response.bytes,
      sceneId,
      sceneVersion,
      config.capsuleTrustStore,
    );
    if (!document) {
      report(config, { kind: "invalid-bundle", sceneId, sceneVersion });
      return null;
    }
    return document;
  };
}

/**
 * Fetch and validate the scene registry from Prism. Throws
 * `PRISM_REGISTRY_UNAVAILABLE` when Prism cannot be reached (network,
 * non-200, timeout) and `ORION_SCENE_REGISTRY_INVALID` when the served
 * registry is not valid JSON or fails `validateRegistry` — in both cases
 * the consumer must not start.
 */
export async function fetchPrismRegistry(
  config: PrismSceneSourceConfig,
): Promise<OrionSceneRegistry> {
  const fetchImpl = config.fetchImpl ?? globalThis.fetch;
  const timeoutMs = config.timeoutMs ?? DEFAULT_PRISM_SCENE_TIMEOUT_MS;
  const url = `${trimBaseUrl(config.baseUrl)}${config.registryPath ?? "/scene-registry"}`;
  let response: PrismResponse;
  try {
    response = await fetchWithTimeout(fetchImpl, url, timeoutMs);
  } catch (error) {
    throw new Error(`PRISM_REGISTRY_UNAVAILABLE: ${errorMessage(error)}`);
  }
  if (!response.ok)
    throw new Error(
      `PRISM_REGISTRY_UNAVAILABLE: Prism answered ${response.status} for ${url}`,
    );
  let registry: unknown;
  try {
    registry = JSON.parse(new TextDecoder().decode(response.bytes));
  } catch {
    throw new Error(
      "ORION_SCENE_REGISTRY_INVALID: Prism registry is not valid JSON",
    );
  }
  validateRegistry(registry as OrionSceneRegistry);
  return registry as OrionSceneRegistry;
}
