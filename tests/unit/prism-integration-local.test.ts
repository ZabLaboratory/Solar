// @vitest-environment node
// Bastion B8 — Prism integration cycle, local replay over real HTTP.
//
// The runbook `docs/runbooks/prism-integration.md` §2 gate 1 requires
// the full cycle on the installed Prism application (launch →
// synchronisation → Program / Preview selection → live mutation →
// stop, then cold restart). Prism itself cannot run in this VM
// (Electron application, Windows native package in `predev`), so the
// replay runs the same cycle against the mock Prism scene source
// (`scripts/mock-prism-scene-source.mjs`, decision-A contract) with
// Solar's real adapter over real loopback HTTP — registry fetch, bundle
// fetch, the real `OrionSceneControl` consumer, and a cold restart with
// a persisted journal. The installed-Prism half stays a PC procedure
// (see `docs/runbooks/bastion-b2-b8-evidence.md` §B8).
import { describe, expect, it } from "vitest";
import { fetchPrismRegistry, prismSceneResolver } from "../../src/engine/prism-scene-source";
import {
  OrionSceneControl,
  emptyOrionSceneJournal,
  type OrionSceneJournal,
} from "../../src/engine/orion-scene-control";
import { resolveOrionSceneSource } from "../../src/server/orion-scene-source";
import type { LSMLDocument } from "../../src/scenes/native-document";
import { startMockPrismSceneSource } from "../../scripts/mock-prism-scene-source.mjs";
import {
  registry,
  sceneDocument,
  setup,
  turn,
  version,
  versionAlt,
} from "../helpers/orion-scene-control-harness";

const documents = {
  "native-burst": { [version]: sceneDocument("native-burst", version) },
  "native-burst-alt": { [versionAlt]: sceneDocument("native-burst-alt", versionAlt) },
};

describe("Prism integration cycle, local replay (B8)", () => {
  it("fetches and validates the registry from Prism over real HTTP", async () => {
    const mock = await startMockPrismSceneSource({ registry, documents });
    try {
      const fetched = await fetchPrismRegistry({ baseUrl: mock.baseUrl });
      expect(fetched).toEqual(registry);
      const source = await resolveOrionSceneSource({
        prism: { baseUrl: mock.baseUrl },
      });
      expect(source.registry).toEqual(registry);
      expect(typeof source.resolveScene).toBe("function");
      const document = await source.resolveScene!("native-burst-alt", versionAlt);
      expect(document?.scene_id).toBe("native-burst-alt");
      expect(document?.scene_version).toBe(versionAlt);
      expect(mock.requests.map((request) => request.url)).toContain("/scene-registry");
    } finally {
      await mock.stop();
    }
  });

  it("refuses to start when the Prism registry is unreachable", async () => {
    await expect(
      resolveOrionSceneSource({ prism: { baseUrl: "http://127.0.0.1:1" } }),
    ).rejects.toThrow(/PRISM_REGISTRY_UNAVAILABLE/);
    const mock = await startMockPrismSceneSource({
      registry,
      documents,
      failRegistryWith: 500,
    });
    try {
      await expect(
        resolveOrionSceneSource({ prism: { baseUrl: mock.baseUrl } }),
      ).rejects.toThrow(/PRISM_REGISTRY_UNAVAILABLE/);
    } finally {
      await mock.stop();
    }
  });

  it("runs launch → sync → Program/Preview → live mutation → stop → cold restart", async () => {
    const mock = await startMockPrismSceneSource({ registry, documents });
    const { server, events, createPeer } = setup();
    const journal = emptyOrionSceneJournal();
    const errors: Array<Record<string, unknown>> = [];
    const startControl = (restoredJournal: OrionSceneJournal) =>
      new OrionSceneControl({
        wsUrl: "ws://127.0.0.1:1/lsdp",
        registry,
        resolveScene: prismSceneResolver({
          baseUrl: mock.baseUrl,
          onError: (report) => errors.push(report as unknown as Record<string, unknown>),
        }),
        journal: restoredJournal,
        onEvent: (event) => events.push(event),
        createPeer,
      });
    try {
      // Launch + synchronisation: the consumer starts against the live
      // registry and an empty journal.
      const control = startControl(journal);
      await control.start();
      expect(control.running).toBe(true);

      // Program selection, then a live Preview mutation.
      await server.decide(
        "program",
        { scene_id: "native-burst-alt", scene_version: versionAlt, stream_id: "proof-stream-0001" },
        "ffff2001",
        "root",
      );
      await control.waitApplied(1);
      expect((server.snapshot("scene") as LSMLDocument).scene_id).toBe("native-burst-alt");
      await server.decide(
        "preview",
        { scene_id: "native-burst", scene_version: version, stream_id: "proof-stream-0002" },
        "ffff2002",
      );
      await control.waitApplied(2);
      expect(control.appliedScenes()).toMatchObject({
        program: { scene_id: "native-burst-alt" },
        preview: { scene_id: "native-burst" },
      });

      // Prism down mid-cycle: the decision is unresolved, the scene is
      // maintained, the consumer stays alive; recovery swaps normally.
      mock.down();
      await server.decide(
        "program",
        { scene_id: "native-burst", scene_version: version, stream_id: "proof-stream-0003" },
        "ffff2003",
      );
      await turn();
      await turn();
      expect(journal.applied).toHaveLength(2);
      expect(control.running).toBe(true);
      expect((server.snapshot("scene") as LSMLDocument).scene_id).toBe("native-burst-alt");
      expect(errors.some((error) => error.kind === "unavailable")).toBe(true);
      expect(events.some((event) => event.event === "unknown-scene")).toBe(true);
      mock.up();
      await server.decide(
        "program",
        { scene_id: "native-burst", scene_version: version, stream_id: "proof-stream-0004" },
        "ffff2004",
      );
      await control.waitApplied(3);
      expect((server.snapshot("scene") as LSMLDocument).scene_id).toBe("native-burst");

      // Stop, then cold restart with the persisted journal: catch-up
      // sees the same stream_ids and skips re-applying them.
      await control.stop();
      expect(control.running).toBe(false);
      const persisted = JSON.parse(JSON.stringify(journal)) as OrionSceneJournal;
      const restarted = startControl(persisted);
      await restarted.start();
      await turn();
      await turn();
      expect(persisted.applied).toHaveLength(3);
      expect(events.some((event) => event.event === "catchup-skipped")).toBe(true);
      expect((server.snapshot("scene") as LSMLDocument).scene_id).toBe("native-burst");
      expect(restarted.appliedScenes()).toMatchObject({
        program: { scene_id: "native-burst" },
        preview: { scene_id: "native-burst" },
      });
      await restarted.stop();

      // Cold restart with a lost journal: catch-up re-applies the
      // desired state from `orion/state` instead of trusting memory.
      const fresh = emptyOrionSceneJournal();
      const rehydrated = startControl(fresh);
      await rehydrated.start();
      await rehydrated.waitApplied(2);
      expect(fresh.applied).toHaveLength(2);
      expect(fresh.applied.map((entry) => entry.catchup)).toEqual([true, true]);
      expect(rehydrated.appliedScenes()).toMatchObject({
        program: { scene_id: "native-burst" },
        preview: { scene_id: "native-burst" },
      });
      await rehydrated.stop();
    } finally {
      await mock.stop();
    }
  }, 30_000);
});
