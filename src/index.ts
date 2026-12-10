// Public surface of @zablab/solar: LSDP, validated ZabCanvas source delivery,
// and the Vision-backed renderer.

export { mount } from "./mount";
export { createCanvasSceneSourceProvider } from "./scenes/canvas";
export { createCachedSceneSourceProvider } from "./scenes/cache";
export {
  BrowserSceneSourceStore,
  sceneCacheNamespace,
} from "./scenes/browser-store";
export {
  createStartupSceneSourceProvider,
  synchronizeSceneSources,
} from "./scenes/startup";
export type { SceneCacheSync } from "./scenes/startup";
export type { SceneSourceStore } from "./scenes/cache";
export type { CanvasSceneSourceOptions } from "./scenes/canvas";
export { SceneSourceError } from "./scenes/types";
// Signed-capsule admission: the operator parses a `lsdp-trust-roots/1`
// document with `parseTrustStore` to build the `capsuleTrustStore` passed
// to the native server / Orion admission. Public entry point, not
// test-only: without this re-export the parser is dead product code.
export { parseTrustStore } from "./scenes/signed-capsule";
export type { TrustStore } from "./scenes/signed-capsule";
export type {
  SceneBlueManifest,
  SceneSourceProvider,
  SceneSourceRequest,
  SceneSourceDelivery,
  SceneSourceErrorCode,
} from "./scenes/types";
export type {
  MountOptions,
  NativeLSDPOptions,
  SolarHandle,
  SolarMode,
  SolarStatus,
  SolarToken,
  SolarTokenProvider,
  SolarError,
  SolarErrorCode,
  ResolveCaptureDevice,
} from "./types";
