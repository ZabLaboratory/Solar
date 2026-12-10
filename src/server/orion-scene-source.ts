import {
  fetchPrismRegistry,
  prismSceneResolver,
  type PrismSceneSourceConfig,
} from "../engine/prism-scene-source";
import {
  sceneLibraryResolver,
  type OrionSceneRegistry,
  type SceneResolver,
} from "../engine/orion-scene-control";
import type { TrustStore } from "../scenes/signed-capsule";
import { resolveCapsuleTrustStore } from "../scenes/trust-roots-file";
import type { SceneSourceLibrary } from "./scene-library";

/**
 * Scene-source options for the `orion/state` consumer (M8): exactly one
 * bundle source, plus the registry those scenes are validated against.
 * Extracted from `src/server/native-server.ts` so the reception server
 * stays under its reviewed file-size ceiling: the server owns the
 * connection/recovery lifecycle, this module owns source resolution.
 */
export interface OrionSceneSourceConfig {
  /**
   * Scene registry. Required unless `prism` is set — in decision-A mode
   * the registry is fetched from Prism at start (and re-fetched on
   * restart) and validated fail-closed.
   */
  registry?: OrionSceneRegistry;
  /** Production document swap. Absent: bench patch mode (counter leaf). */
  resolveScene?: SceneResolver;
  /** Builds the resolver from Solar's disk scene library (only current,
   * authorized, published revisions). Mutually exclusive with `resolveScene`;
   * the library must be synchronized before starting, otherwise every
   * decision is unresolvable and the scene stays put. */
  sceneLibrary?: SceneSourceLibrary;
  /**
   * Decision A (Q-M8, 2026-12-10) : Prism fournit le registre ET les
   * bundles. The registry is fetched from Prism at start (validated
   * fail-closed, `PRISM_REGISTRY_UNAVAILABLE` / `ORION_SCENE_REGISTRY_INVALID`
   * refuse the start) and each bundle is fetched from Prism at switch
   * time (`prismSceneResolver`). Mutually exclusive with `resolveScene`
   * and `sceneLibrary`; when set, `registry` must be omitted (the fetched
   * registry wins). A Prism outage at switch time keeps the current
   * scene — see `src/engine/prism-scene-source.ts`.
   */
  prism?: PrismSceneSourceConfig;
  /** Signed-capsule trust store (`lsdp-trust-roots/1`) for the antenna path:
   * when set, library resolution requires a valid detached capsule; without
   * it, legacy behaviour applies (no check, never `allowUnsignedLegacy`). */
  capsuleTrustStore?: TrustStore;
  /** Path to a `lsdp-trust-roots/1` file, loaded at startup like
   * `capsuleTrustStore` (mutually exclusive; unset = legacy behaviour). */
  capsuleTrustStorePath?: string;
}

/** Resolved scene source: validated registry + bundle resolver. */
export interface OrionSceneSource {
  registry: OrionSceneRegistry;
  resolveScene?: SceneResolver;
}

/**
 * Resolve the scene source for one `startOrionSceneControl` call.
 * Enforces the three-way exclusivity (`ORION_SCENE_CONTROL_RESOLVER_AMBIGUOUS`),
 * resolves the effective capsule trust store (inline store or seed file,
 * `ORION_SCENE_CONTROL_TRUST_STORE_AMBIGUOUS` when both are set), fetches
 * and validates the registry from Prism in decision-A mode (re-fetched on
 * every restart from the stored config), and builds the bundle resolver
 * for the configured source. A missing registry refuses the start
 * (`ORION_SCENE_REGISTRY_INVALID`).
 */
export async function resolveOrionSceneSource(
  config: OrionSceneSourceConfig,
): Promise<OrionSceneSource> {
  if (
    [config.resolveScene, config.sceneLibrary, config.prism].filter(Boolean)
      .length > 1
  )
    throw new Error("ORION_SCENE_CONTROL_RESOLVER_AMBIGUOUS");
  const capsuleTrustStore = resolveCapsuleTrustStore(config);
  // Decision A: the registry comes from Prism (fetched and validated
  // here, re-fetched on every restart from the stored config) and the
  // resolver fetches each bundle from Prism at switch time. Otherwise
  // the host-provided registry applies.
  const registry = config.prism
    ? await fetchPrismRegistry(config.prism)
    : config.registry;
  if (!registry)
    throw new Error(
      "ORION_SCENE_REGISTRY_INVALID: no registry provided and no Prism source configured",
    );
  return {
    registry,
    resolveScene:
      config.resolveScene ??
      (config.sceneLibrary
        ? sceneLibraryResolver(config.sceneLibrary, {
            capsuleTrustStore,
          })
        : config.prism
          ? prismSceneResolver({
              ...config.prism,
              capsuleTrustStore:
                config.prism.capsuleTrustStore ?? capsuleTrustStore,
            })
          : undefined),
  };
}
