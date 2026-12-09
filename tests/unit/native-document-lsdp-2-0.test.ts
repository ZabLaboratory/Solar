// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { strToU8 } from "fflate";
import {
  nativeTreeHash,
  validateNativeJSON,
} from "../../src/internal/native-tree";
import {
  NativeSceneAssets,
  isValidAllowedHostEntry,
} from "../../src/scenes/native-document";
import type { SceneSourceDelivery } from "../../src/scenes/types";
import { nativeManifest } from "../helpers/native-source";

const fixtures = new URL("../fixtures/lsdp-2.0/", import.meta.url);
const hostEntries = JSON.parse(
  readFileSync(new URL("host-entries.json", fixtures), "utf8"),
) as {
  entries: Array<{ entry: string; reason: string; verdict: string }>;
};
const numberCanon = JSON.parse(
  readFileSync(new URL("number-canon.json", fixtures), "utf8"),
) as {
  cases: Array<{ canonical: string; input: string; note: string }>;
};

const version = `sha256:${"1".repeat(64)}`;
const bytes = new Uint8Array([1, 2, 3]);

function assetsFor(hosts: string[], fetchImage: unknown) {
  const scene = {
    lsml: "1.1",
    scene_id: "native-scene",
    scene_version: version,
    layout: { kind: "image", bind: { src: "logo" } },
    assets: { allowedHosts: hosts },
    defaults: { logo: "" },
  };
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
  const assets = new NativeSceneAssets(origin, fetchImage as typeof fetch);
  return { scene, assets };
}

async function bindingsFor(hosts: string[], fetchImage: unknown) {
  const { scene, assets } = assetsFor(hosts, fetchImage);
  const rendered = await assets.renderPackage(scene);
  return { scene, assets, bindings: rendered.imageBindings };
}

describe("D-11 host-entries corpus (#42)", () => {
  it("holds 32 entries: 3 accept, 29 reject", () => {
    expect(hostEntries.entries).toHaveLength(32);
    expect(
      hostEntries.entries.filter((entry) => entry.verdict === "accept"),
    ).toHaveLength(3);
    expect(
      hostEntries.entries.filter((entry) => entry.verdict === "reject"),
    ).toHaveLength(29);
  });

  it.each(hostEntries.entries)(
    "entry $entry is $verdict ($reason)",
    ({ entry, verdict }) => {
      expect(isValidAllowedHostEntry(entry)).toBe(verdict === "accept");
    },
  );

  it("admits the accepted hosts and refuses the rejected ones at fetch", async () => {
    for (const { entry, verdict } of hostEntries.entries) {
      const fetchImage = vi.fn(
        async () =>
          new Response(bytes, { headers: { "content-type": "image/png" } }),
      );
      const { scene, assets, bindings } = await bindingsFor(
        [entry],
        fetchImage,
      );
      const url = `https://${entry}/x.png`;
      if (verdict === "accept") {
        const patch = await assets.prepareImagePatch(
          { logo: url },
          bindings,
          scene,
        );
        expect(patch.assets).toHaveLength(1);
        expect(fetchImage).toHaveBeenCalledTimes(1);
        patch.release();
      } else if (
        // Entries that form a parseable https URL reach the gate; the
        // structurally dead ones (empty, space, wildcard) never do, and
        // unaddressable ones (bare `fd00::1`) fail URL parsing first.
        entry &&
        !entry.includes(" ") &&
        !entry.includes("*")
      ) {
        try {
          new URL(`https://${entry}/x.png`);
        } catch {
          continue;
        }
        await expect(
          assets.prepareImagePatch({ logo: url }, bindings, scene),
        ).rejects.toThrow("Scene image host is not allowed");
        expect(fetchImage).not.toHaveBeenCalled();
      }
    }
  });
});

describe("image scheme gate (LSML 1.2 §5, T2)", () => {
  it("refuses http: images outright", async () => {
    const fetchImage = vi.fn(
      async () =>
        new Response(bytes, { headers: { "content-type": "image/png" } }),
    );
    const { scene, assets, bindings } = await bindingsFor(
      ["images.example.com"],
      fetchImage,
    );
    await expect(
      assets.prepareImagePatch(
        { logo: "http://images.example.com/x.png" },
        bindings,
        scene,
      ),
    ).rejects.toThrow("Scene image scheme is not allowed: http:");
    expect(fetchImage).not.toHaveBeenCalled();
  });

  it("refuses an http: redirect after an https: start", async () => {
    const response = new Response(bytes, {
      headers: { "content-type": "image/png" },
    });
    Object.defineProperty(response, "url", {
      value: "http://images.example.com/redirected.png",
    });
    const fetchImage = vi.fn(async () => response);
    const { scene, assets, bindings } = await bindingsFor(
      ["images.example.com"],
      fetchImage,
    );
    await expect(
      assets.prepareImagePatch(
        { logo: "https://images.example.com/x.png" },
        bindings,
        scene,
      ),
    ).rejects.toThrow("Scene image redirect host is not allowed.");
  });

  it("admits an https: redirect on the same allowed host", async () => {
    const response = new Response(bytes, {
      headers: { "content-type": "image/png" },
    });
    Object.defineProperty(response, "url", {
      value: "https://images.example.com/redirected.png",
    });
    const fetchImage = vi.fn(async () => response);
    const { scene, assets, bindings } = await bindingsFor(
      ["images.example.com"],
      fetchImage,
    );
    const patch = await assets.prepareImagePatch(
      { logo: "https://images.example.com/x.png" },
      bindings,
      scene,
    );
    expect(patch.assets).toHaveLength(1);
    patch.release();
  });
});

describe("D-9 number canonicalisation (#41, rule 5, de facto)", () => {
  it("holds the 13 frozen cases", () => {
    expect(numberCanon.cases).toHaveLength(13);
  });

  it.each(numberCanon.cases)(
    "renders $input as $canonical",
    ({ input, canonical }) => {
      // Solar renders numbers with JSON.stringify, i.e. ECMAScript
      // Number::toString — the rule 5 rendering. This pins the
      // rendering layer only; the tree-hash layer is pinned separately
      // below (UNSAFE_NUMBER, D-9 open).
      expect(JSON.stringify(JSON.parse(input))).toBe(canonical);
    },
  );

  it("refuses non-finite numbers and folds -0; big integers are rejected (D-9 open)", () => {
    expect(() => validateNativeJSON({ v: Number.NaN })).toThrow();
    expect(() => validateNativeJSON({ v: Number.POSITIVE_INFINITY })).toThrow();
    expect(JSON.stringify(-0)).toBe("0");
    expect(nativeTreeHash({ v: -0 })).toBe(nativeTreeHash({ v: 0 }));
    // D-9 NOT YET DECIDED, pinned as-is: the rendering layer rounds
    // (13/13 cases above), but the tree-hash layer rejects integers
    // beyond 2^53 (strictJSON UNSAFE_NUMBER) instead of rounding them.
    // Solar is therefore NOT conformant de facto on rule 5 as a whole —
    // same position as Vision and the native server. Do not change this
    // without Mathias's D-9 confirmation (gel §5 point 1).
    // Note: the values come from JSON.parse, as on the wire — a source
    // literal `9007199254740993` cannot even be written (it parses to
    // 2^53, itself already unsafe, which is the whole D-9 point).
    expect(() => nativeTreeHash({ v: JSON.parse("9007199254740993") })).toThrow(
      "UNSAFE_NUMBER",
    );
    expect(() =>
      nativeTreeHash({ v: JSON.parse("1234567890123456789") }),
    ).toThrow("UNSAFE_NUMBER");
    expect(nativeTreeHash({ v: 1e-7 })).not.toBe(nativeTreeHash({ v: 1e-6 }));
  });
});
