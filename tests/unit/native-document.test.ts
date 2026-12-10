import { describe, expect, it, vi } from "vitest";
import { bundleAddress } from "@lumencast/canonical";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import {
  nativeTreeHash,
  validateNativeJSON,
} from "../../src/internal/native-tree";
import { NativeState } from "../../src/internal/native-state";
import { requireLSML } from "../../src/scenes/native-document";
import {
  defaultsPatch,
  NativeSceneAssets,
  visionTextPatch,
  visionImageValue,
} from "../../src/scenes/native-document";
import type { SceneSourceDelivery } from "../../src/scenes/types";
import rawVectors from "../../vendor/lsdp-native-browser/tree-vectors.json?raw";
import { nativeManifest } from "../helpers/native-source";
const vectors = JSON.parse(rawVectors) as Array<{
  name: string;
  value: unknown;
  hash: string;
}>;

const version = `sha256:${"1".repeat(64)}`;
const document = {
  lsml: "1.1",
  scene_id: "native-scene",
  scene_version: version,
  layout: { type: "frame", children: [] },
  defaults: { "__lit.text.title": "before", "a/b~c": [1, 2] },
};

describe("native Merkle hash compatibility", () => {
  it("validates producer JSON without a hash and retains portable limits", () => {
    for (const { value } of vectors)
      expect(() => validateNativeJSON(value)).not.toThrow();
    for (const value of [
      undefined,
      { x: undefined },
      { x: NaN },
      { x: Infinity },
      { x: "\ud800" },
      { x: 1n },
      { x: () => 1 },
    ])
      expect(() => validateNativeJSON(value)).toThrow();
    let deep: unknown = null;
    for (let i = 0; i < 129; i++) deep = [deep];
    expect(() => validateNativeJSON(deep)).toThrow("JSON_LIMIT");
    const cycle: Record<string, unknown> = {};
    cycle.self = cycle;
    expect(() => validateNativeJSON(cycle)).toThrow();
  });
  it.each(vectors)("matches upstream vector $name", ({ value, hash }) => {
    expect(nativeTreeHash(value)).toBe(hash);
  });
  it("is independent of field insertion order", () => {
    expect(nativeTreeHash({ z: 1, é: true, a: 3 })).toBe(
      nativeTreeHash({ a: 3, z: 1, é: true }),
    );
  });
  it("rounds big integers to the nearest float64 before hashing (D-9 rule 5)", () => {
    expect(nativeTreeHash({ v: Number("9007199254740993") })).toBe(
      nativeTreeHash({ v: 9007199254740992 }),
    );
    expect(nativeTreeHash({ v: Number("1234567890123456789") })).toBe(
      nativeTreeHash({ v: 1234567890123456800 }),
    );
  });
});

describe("native LSML mutation and runtime package", () => {
  it.each([
    { kind: "stack", children: [] },
    { kind: "stack", direction: "horizontal", children: [] },
    { kind: "stack", direction: "diagonal", children: [] },
    { kind: "stack", children: [{ kind: "frame", children: [] }] },
  ])(
    "keeps the private LSML geometry unchanged when a fixed native surface is requested",
    async (layout) => {
      const scene = { ...document, layout };
      const original = structuredClone(scene);
      const assets = new NativeSceneAssets({
        sceneId: scene.scene_id,
        sceneVersion: version,
        revision: 1,
        format: "lsml",
        data: strToU8(JSON.stringify(scene)),
        assets: new Map(),
        sourceDigest: version,
        blueManifest: nativeManifest(scene.scene_id, version),
      });
      const [ordinary, native] = await Promise.all([
        assets.renderPackage(scene),
        assets.renderPackage(scene, undefined, { width: 1920, height: 1080 }),
      ]);
      const ordinaryLayout = JSON.parse(
        strFromU8(unzipSync(ordinary.data)["scene.lsml"]!),
      ).layout;
      const nativeLayout = JSON.parse(
        strFromU8(unzipSync(native.data)["scene.lsml"]!),
      ).layout;
      expect(native.surface).toEqual({ width: 1920, height: 1080 });
      expect(nativeLayout).toEqual(ordinaryLayout);
      expect(scene).toEqual(original);
    },
  );
  it("preserves capture geometry and bindings in the canonical package", async () => {
    const scene = {
      ...document,
      layout: {
        kind: "frame",
        size: { w: 640, h: 360 },
        children: [
          {
            kind: "x-zab.capture",
            id: "camera",
            size: { w: 320, h: 180 },
            position: { x: 125, y: 30 },
            rotation: 23,
            opacity: 0.6,
            bind: { "position.x": "camera-x" },
            crop: { top: 12 },
          },
        ],
      },
      defaults: { ...document.defaults, "camera-x": 42 },
    };
    const original = structuredClone(scene);
    const assets = new NativeSceneAssets({
      sceneId: scene.scene_id,
      sceneVersion: version,
      revision: 1,
      format: "lsml",
      data: strToU8(JSON.stringify(scene)),
      assets: new Map(),
      sourceDigest: version,
      blueManifest: nativeManifest(scene.scene_id, version),
    });
    const [ordinary, native] = await Promise.all([
      assets.renderPackage(scene),
      assets.renderPackage(scene, undefined, { width: 1920, height: 1080 }),
    ]);
    const ordinaryLayout = JSON.parse(
      strFromU8(unzipSync(ordinary.data)["scene.lsml"]!),
    ).layout;
    const nativeLayout = JSON.parse(
      strFromU8(unzipSync(native.data)["scene.lsml"]!),
    ).layout;
    expect(native.surface).toEqual({ width: 1920, height: 1080 });
    expect(nativeLayout).toEqual(ordinaryLayout);
    expect(nativeLayout.children[0]).toMatchObject({
      position: { x: 125, y: 30 },
      rotation: 23,
      opacity: 0.6,
      crop: { top: 12 },
    });
    expect(scene).toEqual(original);
  });
  it("does not ask LSML packaging to infer missing capture bounds", async () => {
    const scene = {
      ...document,
      layout: {
        kind: "frame",
        children: [{ kind: "x-zab.capture", id: "camera" }],
      },
    };
    const assets = new NativeSceneAssets({
      sceneId: scene.scene_id,
      sceneVersion: version,
      revision: 1,
      format: "lsml",
      data: strToU8(JSON.stringify(scene)),
      assets: new Map(),
      sourceDigest: version,
      blueManifest: nativeManifest(scene.scene_id, version),
    });

    const runtime = await assets.renderPackage(scene, undefined, {
      width: 1920,
      height: 1080,
    });
    expect(runtime.surface).toEqual({ width: 1920, height: 1080 });
    const rendering = JSON.parse(
      strFromU8(unzipSync(runtime.data)["scene.lsml"]!),
    );
    expect(rendering.layout.children[0]).toMatchObject({
      kind: "x-zab.capture",
    });
    expect(rendering.layout.children[0]).not.toHaveProperty("size");
  });
  it("separates fonts only for persistent runtime transfer and keeps source packaging intact", async () => {
    const font = new Uint8Array([1, 2, 3]);
    const origin: SceneSourceDelivery = {
      sceneId: document.scene_id,
      sceneVersion: document.scene_version,
      revision: 1,
      format: "lsml",
      data: strToU8(JSON.stringify(document)),
      assets: new Map([["assets/font.ttf", font]]),
      sourceDigest: "sha256:" + "0".repeat(64),
      blueManifest: nativeManifest(document.scene_id, document.scene_version),
    };
    const assets = new NativeSceneAssets(origin);
    const runtime = await assets.renderPackage(
      document,
      undefined,
      undefined,
      true,
    );
    expect(unzipSync(runtime.data)["assets/font.ttf"]).toBeUndefined();
    expect(runtime.hostFonts?.map((face) => face.copy())).toEqual([font]);
    font.fill(9);
    const rebuilt = await assets.renderPackage(
      document,
      undefined,
      undefined,
      true,
    );
    expect(rebuilt.hostFonts?.[0]).toBe(runtime.hostFonts?.[0]);
    expect(rebuilt.hostFonts?.[0]?.copy()).toEqual(new Uint8Array([1, 2, 3]));
    font.set([1, 2, 3]);
    expect(
      unzipSync((await assets.renderPackage(document)).data)["assets/font.ttf"],
    ).toEqual(font);
    expect(origin.assets.get("assets/font.ttf")).toEqual(font);
    const corrupted = {
      ...origin,
      assets: new Map([[`assets/${"a".repeat(64)}.ttf`, font]]),
    };
    await expect(
      new NativeSceneAssets(corrupted).renderPackage(
        document,
        undefined,
        undefined,
        true,
      ),
    ).rejects.toThrow("Scene font content address mismatch");
  });
  it("direct transfer matches archive LSML/assets and preserves HTTP image mutation aliases", async () => {
    const scene = {
      ...document,
      assets: { allowedHosts: ["images.example.com"] },
      defaults: { logo: "https://images.example.com/first.png" },
      layout: { kind: "image", bind: { src: "logo" } },
    };
    const origin: SceneSourceDelivery = {
      sceneId: scene.scene_id,
      sceneVersion: version,
      revision: 1,
      format: "lsml",
      data: strToU8(JSON.stringify(scene)),
      assets: new Map(),
      sourceDigest: version,
      blueManifest: nativeManifest(scene.scene_id, version),
    };
    const fetchImage = vi.fn(
      async (url: RequestInfo | URL) =>
        new Response(new Uint8Array([String(url).includes("first") ? 1 : 2]), {
          headers: { "content-type": "image/png" },
        }),
    );
    const assets = new NativeSceneAssets(origin, fetchImage as typeof fetch);
    const archive = unzipSync(
      (await assets.renderPackage(scene, undefined, undefined, true)).data,
    );
    const direct = await assets.renderPackage(
      scene,
      undefined,
      undefined,
      true,
      true,
    );
    expect(direct.data).toEqual(archive["scene.lsml"]);
    delete archive["scene.lsml"];
    expect(
      Object.fromEntries(
        direct.assets!.map((asset) => [asset.path, asset.bytes]),
      ),
    ).toEqual(archive);
    const patch = await assets.prepareImagePatch(
      { logo: "https://images.example.com/second.png" },
      direct.imageBindings,
      scene,
    );
    expect(patch.values.logo).not.toBe(direct.imageValues.logo);
    expect(patch.assets[0]!.bytes).toEqual(new Uint8Array([2]));
    patch.release();
    expect(fetchImage).toHaveBeenCalledTimes(2);
    expect(scene.defaults.logo).toBe("https://images.example.com/first.png");
  });
  it("keeps positional camera authority out of Vision defaults without changing the native document", async () => {
    const scene = {
      ...document,
      defaults: {
        score: 5,
        "__cam.slots.@0": "peer",
        "__cam.viewer": '{"rooms":[]}',
      },
    };
    const delivery: SceneSourceDelivery = {
      sceneId: scene.scene_id,
      sceneVersion: scene.scene_version,
      revision: 1,
      format: "lsml",
      data: strToU8(JSON.stringify(scene)),
      assets: new Map(),
      sourceDigest: "sha256:" + "0".repeat(64),
      blueManifest: nativeManifest(scene.scene_id, scene.scene_version),
    };
    const rendered = await new NativeSceneAssets(delivery).renderPackage(scene);
    const variant = JSON.parse(
      strFromU8(unzipSync(rendered.data)["scene.lsml"]!),
    );
    expect(variant.defaults).toEqual({ score: 5 });
    expect(scene.defaults["__cam.slots.@0"]).toBe("peer");
    expect(scene.defaults["__cam.viewer"]).toBe('{"rooms":[]}');
  });
  it("packages permitted remote images in RAM, reuses bytes and preserves the raw URL", async () => {
    const scene = {
      ...document,
      assets: { allowedHosts: ["images.example.com"] },
      defaults: { champion: "https://images.example.com/champion.png" },
      layout: { kind: "image", bind: { src: "champion" } },
    };
    const before = structuredClone(scene);
    const origin: SceneSourceDelivery = {
      sceneId: document.scene_id,
      sceneVersion: version,
      sourceDigest: version,
      revision: 1,
      data: strToU8(JSON.stringify(scene)),
      format: "lsml",
      assets: new Map(),
      blueManifest: nativeManifest(document.scene_id, version),
    };
    const image = new Uint8Array([1, 2, 3]);
    const fetchImage = vi.fn(
      async () =>
        new Response(image, { headers: { "content-type": "image/png" } }),
    );
    const assets = new NativeSceneAssets(origin, fetchImage as typeof fetch);
    const rendered = await assets.renderPackage(scene);
    const files = unzipSync(rendered.data);
    const variant = JSON.parse(strFromU8(files["scene.lsml"]!));
    const alias = rendered.imageBindings.champion!;
    const path = rendered.imageAssets[scene.defaults.champion]!;
    expect(files[path]).toEqual(image);
    expect(variant.defaults[alias]).toBe(path);
    expect(variant.defaults.champion).toBe(scene.defaults.champion);
    expect(variant.layout.bind.src).toBe(alias);
    await assets.renderPackage(scene);
    expect(fetchImage).toHaveBeenCalledOnce();
    const patch = await assets.prepareImagePatch(
      { champion: scene.defaults.champion },
      rendered.imageBindings,
      scene,
    );
    expect(patch.values).toEqual({ champion: path });
    expect(patch.assets).toEqual([{ path, bytes: image }]);
    patch.release();
    await expect(
      assets.prepareImagePatch(
        { champion: "assets/missing.png" },
        rendered.imageBindings,
        scene,
      ),
    ).rejects.toThrow("unavailable");
    expect(fetchImage).toHaveBeenCalledWith(scene.defaults.champion, {
      credentials: "omit",
      signal: undefined,
    });
    await expect(
      assets.renderPackage({
        ...scene,
        defaults: { champion: "https://forbidden.example/image.png" },
      }),
    ).rejects.toThrow("host is not allowed");
    expect(fetchImage).toHaveBeenCalledOnce();
    expect(scene).toEqual(before);
  });
  it("starts independent image requests together and deduplicates repeated bindings", async () => {
    const scene = {
      ...document,
      assets: { allowedHosts: ["images.example.com"] },
      defaults: {
        first: "https://images.example.com/first.png",
        second: "https://images.example.com/second.png",
      },
      layout: {
        kind: "stack",
        children: [
          { kind: "image", bind: { src: "first" } },
          { kind: "image", bind: { src: "second" } },
          { kind: "image", bind: { src: "first" } },
        ],
      },
    };
    const before = structuredClone(scene);
    const origin: SceneSourceDelivery = {
      sceneId: scene.scene_id,
      sceneVersion: version,
      sourceDigest: version,
      revision: 1,
      data: strToU8(JSON.stringify(scene)),
      format: "lsml",
      assets: new Map(),
      blueManifest: nativeManifest(scene.scene_id, version),
    };
    const pending: Array<(value: Response) => void> = [];
    const fetchImage = vi.fn(
      () => new Promise<Response>((resolve) => pending.push(resolve)),
    );
    const assets = new NativeSceneAssets(origin, fetchImage as typeof fetch);
    const preparing = assets.renderPackage(scene);
    // The sequential implementation starts only one request and cannot satisfy
    // this barrier until the first response is released.
    await vi.waitFor(() => expect(fetchImage).toHaveBeenCalledTimes(2));
    pending.forEach((resolve, index) =>
      resolve(
        new Response(new Uint8Array([index + 1]), {
          headers: { "content-type": "image/png" },
        }),
      ),
    );
    const result = await preparing;
    const variant = JSON.parse(
      strFromU8(unzipSync(result.data)["scene.lsml"]!),
    );
    expect(variant.layout.children[0].bind.src).toBe(
      variant.layout.children[2].bind.src,
    );
    expect(variant.layout.children[0].bind.src).not.toBe(
      variant.layout.children[1].bind.src,
    );
    await assets.renderPackage(scene);
    expect(fetchImage).toHaveBeenCalledTimes(2);
    expect(scene).toEqual(before);
  });
  it("uses trusted host bytes only after the LSML host policy and preserves URL deduplication", async () => {
    const scene = {
      ...document,
      assets: { allowedHosts: ["images.example.com"] },
      defaults: { logo: "https://images.example.com/logo.png" },
      layout: { kind: "image", bind: { src: "logo" } },
    };
    const origin: SceneSourceDelivery = {
      sceneId: scene.scene_id,
      sceneVersion: version,
      sourceDigest: version,
      revision: 1,
      format: "lsml",
      data: strToU8(JSON.stringify(scene)),
      assets: new Map(),
      blueManifest: nativeManifest(scene.scene_id, version),
    };
    const bytes = new Uint8Array([1, 2, 3]);
    const get = vi.fn(async () => ({ data: bytes, contentType: "image/png" }));
    const fetchImage = vi.fn();
    const assets = new NativeSceneAssets(origin, fetchImage, { get });
    const rendered = await assets.renderPackage(scene);
    const patch = await assets.prepareImagePatch(
      { logo: scene.defaults.logo },
      rendered.imageBindings,
      scene,
    );
    patch.release();
    expect(get).toHaveBeenCalledOnce();
    expect(fetchImage).not.toHaveBeenCalled();
    expect(
      unzipSync(rendered.data)[rendered.imageAssets[scene.defaults.logo]!],
    ).toEqual(bytes);
    await expect(
      assets.renderPackage({
        ...scene,
        defaults: { logo: "https://forbidden.example/logo.png" },
      }),
    ).rejects.toThrow("host is not allowed");
    expect(get).toHaveBeenCalledOnce();
    expect(scene.defaults.logo).toBe("https://images.example.com/logo.png");
  });
  it("renders numeric scores as text without changing their numeric layout use or source", async () => {
    const scene = {
      ...document,
      defaults: { score: 0, "__solar.text.0": "authored" },
      layout: {
        kind: "stack",
        bind: { width: "score" },
        children: [
          { kind: "text", bind: { value: "score" } },
          { kind: "text", bind: { value: "row.message" } },
        ],
      },
    };
    const before = structuredClone(scene);
    const origin: SceneSourceDelivery = {
      sceneId: document.scene_id,
      sceneVersion: version,
      sourceDigest: version,
      revision: 1,
      data: strToU8(JSON.stringify(scene)),
      format: "lsml",
      assets: new Map(),
      blueManifest: nativeManifest(document.scene_id, version),
    };
    const rendered = await new NativeSceneAssets(origin).renderPackage(scene);
    const variant = JSON.parse(
      strFromU8(unzipSync(rendered.data)["scene.lsml"]!),
    );
    const alias = rendered.textBindings.score!;
    expect(alias).not.toBe("__solar.text.0");
    expect(variant.defaults[alias]).toBe("0");
    expect(variant.defaults.score).toBe(0);
    expect(variant.layout.bind.width).toBe("score");
    expect(variant.layout.children[0].bind.value).toBe(alias);
    expect(variant.layout.children[1].bind.value).toBe("row.message");
    expect(visionTextPatch({ score: 7.9 }, rendered.textBindings)).toEqual({
      score: 7.9,
      [alias]: "7.9",
    });
    expect(visionTextPatch({ score: null }, rendered.textBindings)).toEqual({
      score: null,
      [alias]: "",
    });
    expect(visionTextPatch({ score: false }, rendered.textBindings)).toEqual({
      score: false,
      [alias]: "false",
    });
    expect(visionTextPatch({ other: 4 }, rendered.textBindings)).toEqual({
      other: 4,
    });
    expect(scene).toEqual(before);
  });
  it("rolls back an entire batch when a later test fails", () => {
    expect(() =>
      requireLSML(
        NativeState.from(document).patch([
          {
            op: "replace",
            path: "/defaults/__lit.text.title",
            value: "edited",
          },
          { op: "test", path: "/defaults/__lit.text.title", value: "wrong" },
        ]).value,
      ),
    ).toThrow();
    expect(document.defaults["__lit.text.title"]).toBe("before");
  });
  it("handles escaped keys and ordered array operations", () => {
    const next = requireLSML(
      NativeState.from(document).patch([
        { op: "add", path: "/defaults/a~1b~0c/1", value: 9 },
        { op: "remove", path: "/defaults/a~1b~0c/0" },
      ]).value,
    );
    expect(next.defaults?.["a/b~c"]).toEqual([9, 2]);
    expect(document.defaults["a/b~c"]).toEqual([1, 2]);
  });
  it("rejects unsupported operations and invalid pointers", () => {
    expect(() =>
      requireLSML(
        NativeState.from(document).patch([
          { op: "move", from: "/layout", path: "/other" },
        ]).value,
      ),
    ).toThrow();
    expect(() =>
      requireLSML(
        NativeState.from(document).patch([
          { op: "add", path: "/defaults/x~2", value: 1 },
        ]).value,
      ),
    ).toThrow();
  });
  it("updates literal defaults directly but rebuilds layout and removals", () => {
    expect(
      defaultsPatch(
        [{ op: "replace", path: "/defaults/__lit.text.title", value: "x" }],
        document,
      ),
    ).toEqual({ "__lit.text.title": "before" });
    expect(
      defaultsPatch(
        [{ op: "remove", path: "/defaults/__lit.text.title" }],
        document,
      ),
    ).toBeNull();
    expect(
      defaultsPatch([{ op: "replace", path: "/layout", value: {} }], document),
    ).toBeNull();
    expect(
      defaultsPatch(
        [{ op: "add", path: "/defaults/__cam.viewer", value: {} }],
        document,
      ),
    ).toEqual({}); // Camera controller consumes this leaf without a Vision rebuild.
    expect(
      defaultsPatch(
        [
          {
            op: "add",
            path: "/x-orion",
            value: { runtime_instance_id: "blue" },
          },
        ],
        document,
      ),
    ).toEqual({});
  });
  it("preserves original bytes, binary assets and validation pins", async () => {
    const asset = strToU8("original asset bytes");
    const data = zipSync({
      "scene.lsml": strToU8(JSON.stringify(document)),
      "assets/example.png": asset,
    });
    const origin: SceneSourceDelivery = {
      sceneId: document.scene_id,
      sceneVersion: version,
      sourceDigest: version,
      revision: 1,
      data,
      format: "lsmlz",
      assets: new Map(),
      blueManifest: nativeManifest(document.scene_id, version),
    };
    const before = data.slice();
    const pins = structuredClone(origin.blueManifest);
    const edited = requireLSML(
      NativeState.from(document).patch([
        { op: "add", path: "/layout/background", value: "#ff9900" },
      ]).value,
    );
    const rendered = await new NativeSceneAssets(origin).renderPackage(edited);
    const files = unzipSync(rendered.data);
    const variant = JSON.parse(strFromU8(files["scene.lsml"]!));
    expect(variant.layout.background).toBe("#ff9900");
    expect(variant.scene_version).toBe(await bundleAddress(variant));
    expect(variant.scene_version).not.toBe(version);
    expect(edited.scene_version).toBe(version);
    expect(files["assets/example.png"]).toEqual(asset);
    expect(origin.data).toEqual(before);
    expect(origin.blueManifest).toEqual(pins);
  });
  it("accepts plain LSML with delivered assets", async () => {
    const origin: SceneSourceDelivery = {
      sceneId: document.scene_id,
      sceneVersion: version,
      sourceDigest: version,
      revision: 1,
      data: strToU8(JSON.stringify(document)),
      format: "lsml",
      assets: new Map([["assets/test.bin", strToU8("asset")]]),
      blueManifest: nativeManifest(document.scene_id, version),
    };
    const rendered = await new NativeSceneAssets(origin).renderPackage(
      document,
    );
    expect(strFromU8(unzipSync(rendered.data)["assets/test.bin"]!)).toBe(
      "asset",
    );
  });
  it("renders empty Blue image bindings as a real transparent asset without changing source", async () => {
    const source = {
      ...document,
      layout: { type: "image", bind: { src: "logo" } },
      defaults: { logo: "" },
    };
    const origin: SceneSourceDelivery = {
      sceneId: source.scene_id,
      sceneVersion: version,
      sourceDigest: version,
      revision: 1,
      data: strToU8(JSON.stringify(source)),
      format: "lsml",
      assets: new Map(),
      blueManifest: nativeManifest(source.scene_id, version),
    };
    const result = await new NativeSceneAssets(origin).renderPackage(source);
    const files = unzipSync(result.data),
      variant = JSON.parse(strFromU8(files["scene.lsml"]!));
    const alias = result.imageBindings.logo!;
    expect(files[variant.defaults[alias]]).toBeInstanceOf(Uint8Array);
    expect(visionImageValue(null, {})).toBe(variant.defaults[alias]);
    expect(visionImageValue("", {})).toBe(variant.defaults[alias]);
    expect(visionImageValue("unknown.png", {})).toBe("unknown.png");
    expect(source.defaults.logo).toBe("");
  });
});

describe("LSDP/2.0 gel: D-6 exclusivity, D-7 reserved __lit.*", () => {
  const originFor = (scene: unknown): SceneSourceDelivery => ({
    sceneId: document.scene_id,
    sceneVersion: version,
    sourceDigest: version,
    revision: 1,
    data: strToU8(JSON.stringify(scene)),
    format: "lsml",
    assets: new Map(),
    blueManifest: nativeManifest(document.scene_id, version),
  });

  it("D-6: rejects an image node carrying both src and bind.src", async () => {
    const scene = {
      ...document,
      layout: {
        kind: "stack",
        children: [
          {
            kind: "image",
            id: "hero",
            src: "https://assets.example.com/hero.png",
            bind: { src: "__lit.image.hero" },
          },
        ],
      },
      defaults: { "__lit.image.hero": "https://assets.example.com/hero.png" },
    };
    await expect(
      new NativeSceneAssets(originFor(scene)).renderPackage(scene),
    ).rejects.toThrow(/D-6.*hero.*src\/bind\.src/);
  });

  it("D-6: rejects a text node carrying both value and bind.value", async () => {
    const scene = {
      ...document,
      layout: {
        kind: "stack",
        children: [
          {
            kind: "text",
            id: "title",
            value: "static",
            bind: { value: "__lit.text.title" },
          },
        ],
      },
      defaults: { "__lit.text.title": "seeded" },
    };
    await expect(
      new NativeSceneAssets(originFor(scene)).renderPackage(scene),
    ).rejects.toThrow(/D-6.*title.*value\/bind\.value/);
  });

  it("D-6: one side alone still packages (bind.src without static src)", async () => {
    const scene = {
      ...document,
      assets: { allowedHosts: ["assets.example.com"] },
      layout: {
        kind: "stack",
        children: [{ kind: "image", bind: { src: "__lit.image.hero" } }],
      },
      defaults: { "__lit.image.hero": "https://assets.example.com/hero.png" },
    };
    const image = new Uint8Array([1, 2, 3]);
    const fetchImage = vi.fn(
      async () =>
        new Response(image, { headers: { "content-type": "image/png" } }),
    );
    const rendered = await new NativeSceneAssets(
      originFor(scene),
      fetchImage as typeof fetch,
    ).renderPackage(scene);
    const variant = JSON.parse(strFromU8(unzipSync(rendered.data)["scene.lsml"]!));
    expect(variant.layout.children[0].bind.src).toMatch(/^__solar\.image\.\d+$/);
    expect(fetchImage).toHaveBeenCalledOnce();
  });

  it("D-7: never writes a __lit.* leaf (seeder provenance only, aliases are __solar.*)", async () => {
    const scene = {
      ...document,
      layout: {
        kind: "stack",
        children: [{ kind: "text", bind: { value: "__lit.text.title" } }],
      },
      defaults: { "__lit.text.title": "seeded" },
    };
    const rendered = await new NativeSceneAssets(originFor(scene)).renderPackage(scene);
    const variant = JSON.parse(strFromU8(unzipSync(rendered.data)["scene.lsml"]!));
    // The seeded literal is read, never rewritten: no new __lit.* key.
    expect(Object.keys(variant.defaults).filter((k: string) => k.startsWith("__lit."))).toEqual([
      "__lit.text.title",
    ]);
    expect(variant.defaults["__lit.text.title"]).toBe("seeded");
    // The bind now points at a Solar-owned alias, not at the literal.
    expect(variant.layout.children[0].bind.value).toMatch(/^__solar\.text\.\d+$/);
    // D-7 provenance: a patch operation targeting a __lit.* leaf can only
    // forward the value already present in the incoming bundle's defaults
    // (the seeder) — an adapter-supplied foreign value never reaches the wire.
    const next = { ...scene, defaults: { "__lit.text.title": "seeded" } };
    expect(
      defaultsPatch(
        [{ op: "replace", path: "/defaults/__lit.text.title", value: "hijacked" }],
        next as never,
      ),
    ).toEqual({ "__lit.text.title": "seeded" });
  });
});
