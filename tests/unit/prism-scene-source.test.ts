// @vitest-environment node
import { describe, expect, it } from "vitest";
import { encodeSceneSource } from "../../src/scenes/cache";
import { cacheSource } from "../helpers/cache-source";
import {
  DEFAULT_PRISM_SCENE_TIMEOUT_MS,
  fetchPrismRegistry,
  prismSceneResolver,
  type PrismSceneSourceConfig,
  type PrismSceneSourceErrorReport,
} from "../../src/engine/prism-scene-source";
import type { OrionSceneRegistry } from "../../src/engine/orion-scene-control";

const version = `sha256:${"1".repeat(64)}`;
const versionAlt = `sha256:${"2".repeat(64)}`;

const registry: OrionSceneRegistry = {
  version: 1,
  lanes: {
    program: { target: "scene" },
    preview: { target: "solar/preview" },
  },
  scenes: {
    "native-burst": { label: "native-burst" },
    "native-burst-alt": { label: "native-burst-alt" },
  },
};

const sceneUrl = (sceneId: string, sceneVersion: string): string =>
  `https://prism.example/api/scenes/${encodeURIComponent(sceneId)}?version=${encodeURIComponent(sceneVersion)}`;

function lsmlJson(sceneId: string, sceneVersion: string): string {
  return JSON.stringify({
    lsml: "1.1",
    scene_id: sceneId,
    scene_version: sceneVersion,
    layout: { type: "frame", children: [] },
    defaults: {},
  });
}

type Route = { status: number; body: Uint8Array | string } | Error | "hang";

/** Fake fetch: exact-URL routes, records calls, `hang` never settles. */
function fakeFetch(routes: Map<string, Route>, calls: string[]): typeof fetch {
  return (async (input: string | URL) => {
    const url = String(input);
    calls.push(url);
    const route = routes.get(url);
    if (route instanceof Error) throw route;
    if (route === "hang") return new Promise<Response>(() => {});
    if (!route) return new Response("not found", { status: 404 });
    const body =
      typeof route.body === "string"
        ? new TextEncoder().encode(route.body)
        : route.body;
    return new Response(body as BodyInit, { status: route.status });
  }) as typeof fetch;
}

function config(
  routes: Map<string, Route>,
  calls: string[],
  errors: PrismSceneSourceErrorReport[],
  extra: Partial<PrismSceneSourceConfig> = {},
): PrismSceneSourceConfig {
  return {
    baseUrl: "https://prism.example/api",
    fetchImpl: fakeFetch(routes, calls),
    onError: (report) => errors.push(report),
    ...extra,
  };
}

describe("prismSceneResolver (decision A)", () => {
  it("resolves raw LSML JSON bytes from Prism", async () => {
    const calls: string[] = [];
    const errors: PrismSceneSourceErrorReport[] = [];
    const resolve = prismSceneResolver(
      config(
        new Map([
          [
            sceneUrl("native-burst", version),
            { status: 200, body: lsmlJson("native-burst", version) },
          ],
        ]),
        calls,
        errors,
      ),
    );
    const document = await resolve("native-burst", version);
    expect(document?.scene_id).toBe("native-burst");
    expect(document?.scene_version).toBe(version);
    expect(calls).toHaveLength(1);
    expect(errors).toHaveLength(0);
  });

  it("resolves a solar.scene-cache.v1 zip delivery from Prism", async () => {
    const delivery = await cacheSource();
    const calls: string[] = [];
    const errors: PrismSceneSourceErrorReport[] = [];
    const resolve = prismSceneResolver(
      config(
        new Map([
          [
            sceneUrl(delivery.sceneId, delivery.sceneVersion),
            { status: 200, body: encodeSceneSource(delivery) },
          ],
        ]),
        calls,
        errors,
      ),
    );
    const document = await resolve(delivery.sceneId, delivery.sceneVersion);
    expect(document?.scene_id).toBe(delivery.sceneId);
    expect(document?.scene_version).toBe(delivery.sceneVersion);
    expect(errors).toHaveLength(0);
  });

  it("returns null without fetching when the decision carries no version", async () => {
    const calls: string[] = [];
    const errors: PrismSceneSourceErrorReport[] = [];
    const resolve = prismSceneResolver(config(new Map(), calls, errors));
    expect(await resolve("native-burst", null)).toBeNull();
    expect(calls).toHaveLength(0);
  });

  it("unknown scene (404) resolves to null and reports unknown-scene", async () => {
    const calls: string[] = [];
    const errors: PrismSceneSourceErrorReport[] = [];
    const resolve = prismSceneResolver(
      config(
        new Map([
          [
            sceneUrl("native-burst", version),
            { status: 404, body: "no such scene" },
          ],
        ]),
        calls,
        errors,
      ),
    );
    expect(await resolve("native-burst", version)).toBeNull();
    expect(errors).toEqual([
      {
        kind: "unknown-scene",
        sceneId: "native-burst",
        sceneVersion: version,
        status: 404,
      },
    ]);
  });

  it("Prism 500 resolves to null and reports unavailable", async () => {
    const calls: string[] = [];
    const errors: PrismSceneSourceErrorReport[] = [];
    const resolve = prismSceneResolver(
      config(
        new Map([
          [sceneUrl("native-burst", version), { status: 500, body: "boom" }],
        ]),
        calls,
        errors,
      ),
    );
    expect(await resolve("native-burst", version)).toBeNull();
    expect(errors[0]).toMatchObject({
      kind: "unavailable",
      sceneId: "native-burst",
      status: 500,
    });
  });

  it("Prism down (fetch rejects) resolves to null and reports unavailable", async () => {
    const calls: string[] = [];
    const errors: PrismSceneSourceErrorReport[] = [];
    const resolve = prismSceneResolver(
      config(
        new Map([
          [
            sceneUrl("native-burst", version),
            new Error("connect ECONNREFUSED"),
          ],
        ]),
        calls,
        errors,
      ),
    );
    expect(await resolve("native-burst", version)).toBeNull();
    expect(errors[0]).toMatchObject({
      kind: "unavailable",
      error: "connect ECONNREFUSED",
    });
  });

  it("Prism timeout resolves to null and reports unavailable", async () => {
    const calls: string[] = [];
    const errors: PrismSceneSourceErrorReport[] = [];
    const resolve = prismSceneResolver(
      config(
        new Map([[sceneUrl("native-burst", version), "hang"]]),
        calls,
        errors,
        { timeoutMs: 10 },
      ),
    );
    expect(await resolve("native-burst", version)).toBeNull();
    expect(errors[0]).toMatchObject({
      kind: "unavailable",
      error: "PRISM_SCENE_SOURCE_TIMEOUT",
    });
  });

  it("invalid bundle (200, unreadable bytes) resolves to null", async () => {
    const calls: string[] = [];
    const errors: PrismSceneSourceErrorReport[] = [];
    const resolve = prismSceneResolver(
      config(
        new Map([
          [
            sceneUrl("native-burst", version),
            { status: 200, body: "this is neither a delivery nor LSML" },
          ],
        ]),
        calls,
        errors,
      ),
    );
    expect(await resolve("native-burst", version)).toBeNull();
    expect(errors).toEqual([
      {
        kind: "invalid-bundle",
        sceneId: "native-burst",
        sceneVersion: version,
      },
    ]);
  });

  it("identity mismatch (valid LSML for another scene) resolves to null", async () => {
    const calls: string[] = [];
    const errors: PrismSceneSourceErrorReport[] = [];
    const resolve = prismSceneResolver(
      config(
        new Map([
          [
            sceneUrl("native-burst", version),
            { status: 200, body: lsmlJson("native-burst-alt", versionAlt) },
          ],
        ]),
        calls,
        errors,
      ),
    );
    expect(await resolve("native-burst", version)).toBeNull();
    expect(errors[0]?.kind).toBe("invalid-bundle");
  });

  it("strips a trailing slash from baseUrl", async () => {
    const calls: string[] = [];
    const errors: PrismSceneSourceErrorReport[] = [];
    const resolve = prismSceneResolver(
      config(
        new Map([
          [
            sceneUrl("native-burst", version),
            { status: 200, body: lsmlJson("native-burst", version) },
          ],
        ]),
        calls,
        errors,
        { baseUrl: "https://prism.example/api/" },
      ),
    );
    expect((await resolve("native-burst", version))?.scene_id).toBe(
      "native-burst",
    );
    expect(calls).toEqual([sceneUrl("native-burst", version)]);
  });

  it("default timeout is 5 s", () => {
    expect(DEFAULT_PRISM_SCENE_TIMEOUT_MS).toBe(5_000);
  });
});

describe("fetchPrismRegistry (decision A)", () => {
  it("fetches and returns a valid registry", async () => {
    const calls: string[] = [];
    const errors: PrismSceneSourceErrorReport[] = [];
    const fetched = await fetchPrismRegistry(
      config(
        new Map([
          [
            "https://prism.example/api/scene-registry",
            { status: 200, body: JSON.stringify(registry) },
          ],
        ]),
        calls,
        errors,
      ),
    );
    expect(fetched).toEqual(registry);
    expect(calls).toEqual(["https://prism.example/api/scene-registry"]);
  });

  it("refuses an invalid registry (ORION_SCENE_REGISTRY_INVALID)", async () => {
    const calls: string[] = [];
    const errors: PrismSceneSourceErrorReport[] = [];
    await expect(
      fetchPrismRegistry(
        config(
          new Map([
            [
              "https://prism.example/api/scene-registry",
              {
                status: 200,
                body: JSON.stringify({ ...registry, version: 2 }),
              },
            ],
          ]),
          calls,
          errors,
        ),
      ),
    ).rejects.toThrow("ORION_SCENE_REGISTRY_INVALID");
  });

  it("refuses a non-JSON registry (ORION_SCENE_REGISTRY_INVALID)", async () => {
    const calls: string[] = [];
    const errors: PrismSceneSourceErrorReport[] = [];
    await expect(
      fetchPrismRegistry(
        config(
          new Map([
            [
              "https://prism.example/api/scene-registry",
              { status: 200, body: "not json{" },
            ],
          ]),
          calls,
          errors,
        ),
      ),
    ).rejects.toThrow("ORION_SCENE_REGISTRY_INVALID");
  });

  it("Prism 500 on the registry throws PRISM_REGISTRY_UNAVAILABLE", async () => {
    const calls: string[] = [];
    const errors: PrismSceneSourceErrorReport[] = [];
    await expect(
      fetchPrismRegistry(
        config(
          new Map([
            [
              "https://prism.example/api/scene-registry",
              { status: 500, body: "boom" },
            ],
          ]),
          calls,
          errors,
        ),
      ),
    ).rejects.toThrow("PRISM_REGISTRY_UNAVAILABLE");
  });

  it("Prism down on the registry throws PRISM_REGISTRY_UNAVAILABLE", async () => {
    const calls: string[] = [];
    const errors: PrismSceneSourceErrorReport[] = [];
    await expect(
      fetchPrismRegistry(
        config(
          new Map([
            [
              "https://prism.example/api/scene-registry",
              new Error("connect ECONNREFUSED"),
            ],
          ]),
          calls,
          errors,
        ),
      ),
    ).rejects.toThrow("PRISM_REGISTRY_UNAVAILABLE");
  });

  it("registry timeout throws PRISM_REGISTRY_UNAVAILABLE", async () => {
    const calls: string[] = [];
    const errors: PrismSceneSourceErrorReport[] = [];
    await expect(
      fetchPrismRegistry(
        config(
          new Map([["https://prism.example/api/scene-registry", "hang"]]),
          calls,
          errors,
          { timeoutMs: 10 },
        ),
      ),
    ).rejects.toThrow("PRISM_REGISTRY_UNAVAILABLE");
  });
});

it("bounds an interrupted response body for both the registry and a scene", async () => {
  const config: PrismSceneSourceConfig = {
    baseUrl: "http://127.0.0.1",
    timeoutMs: 30,
    fetchImpl: async (_url, init) =>
      new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(Uint8Array.of(123));
            init?.signal?.addEventListener(
              "abort",
              () => controller.error(new Error("aborted")),
              { once: true },
            );
          },
        }),
      ),
  };
  await expect(fetchPrismRegistry(config)).rejects.toThrow(
    "PRISM_REGISTRY_UNAVAILABLE",
  );
  expect(await prismSceneResolver(config)("native-burst", version)).toBeNull();
});
