// Types for the adjacent `mock-prism-scene-source.mjs` (mock Prism
// decision-A scene source, Bastion B8 local replay).
export interface MockPrismSceneSource {
  baseUrl: string;
  port: number;
  requests: Array<{ method: string | undefined; url: string | undefined; at: number }>;
  down(): void;
  up(): void;
  stop(): Promise<void>;
}

export function startMockPrismSceneSource(options?: {
  port?: number;
  registry?: unknown;
  documents?: Record<string, Record<string, Record<string, unknown>>>;
  failRegistryWith?: number;
  failScenesWith?: number;
}): Promise<MockPrismSceneSource>;
