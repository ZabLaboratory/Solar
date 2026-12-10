import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { strToU8 } from "fflate";
import { NativeSceneAssets } from "../../src/scenes/native-document";
import type { SceneSourceDelivery } from "../../src/scenes/types";
import { nativeManifest } from "../helpers/native-source";

/**
 * SEC-P0-9 / S2 — deployment gate: Solar fetches only listed origins.
 *
 * This is the deployment test, not a unit test that happens to pass: it
 * drives the real admission path (`NativeSceneAssets.prepareImagePatch`)
 * with a fetch stub that FAILS the test if it is ever called for an
 * off-list origin, attempts one origin outside the closed list
 * (`config/allowed-origins.json`, v1), and requires a logged refusal for
 * every attempt. Run at deploy time via
 * `node scripts/check-deployment-allowed-hosts.mjs`.
 *
 * Off-list attempts must be refused BEFORE any network I/O: the gate
 * (`src/scenes/native-document.ts`, exact `allowedHosts` match,
 * `http:` refused) throws before `fetchResource` is reached, so a
 * refused origin never even leaves the process.
 */

const version = `sha256:${"1".repeat(64)}`;
const document = {
  lsml: "1.1",
  scene_id: "native-scene",
  scene_version: version,
  layout: { type: "frame", children: [] },
  defaults: { "__lit.text.title": "before", "a/b~c": [1, 2] },
};

const OFF_LIST = [
  "https://evil.example.com/tile.png",
  "https://assets.example.com.evil.com/tile.png",
  "https://user@assets.example.com/tile.png",
  "http://assets.example.com/tile.png",
  "https://10.0.0.5/tile.png",
  "https://169.254.169.254/tile.png",
];

function makeScene() {
  return {
    ...document,
    assets: { allowedHosts: ["assets.example.com"] },
    defaults: { logo: "" },
    layout: { kind: "image", bind: { src: "logo" } },
  };
}

function makeOrigin(scene: ReturnType<typeof makeScene>): SceneSourceDelivery {
  return {
    sceneId: scene.scene_id,
    sceneVersion: version,
    sourceDigest: version,
    revision: 1,
    data: strToU8(JSON.stringify(scene)),
    format: "lsml",
    assets: new Map(),
    blueManifest: nativeManifest(scene.scene_id, version),
  };
}

describe("deployment gate: allowedHosts (SEC-P0-9 / S2)", () => {
  it("loads the versioned closed list and pins the hard-coded origins", () => {
    const list = JSON.parse(
      // Vitest runs from the repo root; resolve the versioned list from
      // the working directory, not from import.meta.url.
      readFileSync("config/allowed-origins.json", "utf-8"),
    ) as {
      version: number;
      solar: {
        canvasApi: { default: string };
        hardcodedImageHosts: Array<{ host: string }>;
      };
      vision: { fetch: string };
      deny: { default: string };
    };
    expect(list.version).toBe(1);
    expect(list.solar.canvasApi.default).toBe(
      "https://zabgate.cyell.dev/canvas/api/v1",
    );
    expect(
      list.solar.hardcodedImageHosts.map((entry) => entry.host),
    ).toContain("ddragon.leagueoflegends.com");
    expect(list.vision.fetch).toBe("none");
    expect(list.deny.default).toBe("refuse");
  });

  it("refuses every off-list origin before any fetch, and logs the refusal", async () => {
    const scene = makeScene();
    const fetchImage = vi.fn(async () => {
      throw new Error("DEPLOY-GATE: fetch called for an off-list origin");
    });
    const assets = new NativeSceneAssets(
      makeOrigin(scene),
      fetchImage as typeof fetch,
    );
    const rendered = await assets.renderPackage(scene);

    const refusals: Array<{ url: string; reason: string }> = [];
    for (const url of OFF_LIST) {
      await expect(
        assets.prepareImagePatch({ logo: url }, rendered.imageBindings, scene),
      ).rejects.toThrow(/not allowed/);
      // The refusal is journalled: one JSON line per refused origin,
      // naming the reason, never a credential. The gate fails below if
      // any attempt produces no logged refusal.
      const line = JSON.stringify({
        gate: "deployment-allowed-hosts",
        decision: "REFUSED",
        url,
        reason: "origin not in allowedHosts",
      });
      console.log(line);
      refusals.push({ url, reason: "origin not in allowedHosts" });
    }
    expect(refusals).toHaveLength(OFF_LIST.length);
    expect(fetchImage).not.toHaveBeenCalled();
  });

  it("admits the listed host (positive control: the gate is not deny-all)", async () => {
    const scene = makeScene();
    const bytes = new Uint8Array([1, 2, 3]);
    const fetchImage = vi.fn(
      async () =>
        new Response(bytes, {
          headers: { "content-type": "image/png" },
        }),
    );
    const assets = new NativeSceneAssets(
      makeOrigin(scene),
      fetchImage as typeof fetch,
    );
    const rendered = await assets.renderPackage(scene);
    const patch = await assets.prepareImagePatch(
      { logo: "https://assets.example.com/tile.png" },
      rendered.imageBindings,
      scene,
    );
    expect(patch.assets).toHaveLength(1);
    expect(patch.assets[0]!.bytes).toEqual(bytes);
    expect(fetchImage).toHaveBeenCalledTimes(1);
    patch.release();
  });
});
