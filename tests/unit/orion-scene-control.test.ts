// @vitest-environment node
import { describe, expect, it } from "vitest";
import { nativeTreeHash } from "../../src/internal/native-tree";
import {
  OrionSceneControl,
  emptyOrionSceneJournal,
  extractDesired,
  type OrionPeer,
  type OrionSceneJournal,
  type OrionSceneRegistry,
} from "../../src/engine/orion-scene-control";
import {
  applySlotDelta,
  extractSlotsFromOp,
  extractSlotsFromState,
} from "../../src/engine/orion-slot-projection";
import type { LSMLDocument } from "../../src/scenes/native-document";

const version = `sha256:${"1".repeat(64)}`;
const versionAlt = `sha256:${"2".repeat(64)}`;
const counterKey = "__lit.text.text_msxz43eh_1";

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
  counterKey,
  counterTotal: 512,
};

function sceneDocument(
  sceneId = "native-burst",
  sceneVersion = version,
): LSMLDocument {
  return {
    lsml: "1.1",
    scene_id: sceneId,
    scene_version: sceneVersion,
    layout: { type: "frame", children: [] },
    defaults: { [counterKey]: "0000/0512" },
  } as LSMLDocument;
}

function clone<T>(value: T): T {
  return structuredClone(value);
}

function setPath(
  state: Record<string, unknown>,
  path: string,
  value: unknown,
  createMissing: boolean,
): boolean {
  const parts = path
    .split("/")
    .slice(1)
    .map((part) => part.replace(/~1/g, "/").replace(/~0/g, "~"));
  let node: Record<string, unknown> = state;
  for (let i = 0; i < parts.length - 1; i++) {
    const part = parts[i]!;
    const next = node[part];
    if (next === undefined) {
      if (!createMissing) return false;
      const created: Record<string, unknown> = {};
      node[part] = created;
      node = created;
    } else if (typeof next !== "object" || next === null) {
      return false;
    } else {
      node = next as Record<string, unknown>;
    }
  }
  node[parts.at(-1)!] = value;
  return true;
}

function hasPath(state: unknown, path: string): boolean {
  const parts = path
    .split("/")
    .slice(1)
    .map((part) => part.replace(/~1/g, "/").replace(/~0/g, "~"));
  let node: unknown = state;
  for (const part of parts) {
    if (!node || typeof node !== "object" || !(part in node)) return false;
    node = (node as Record<string, unknown>)[part];
  }
  return true;
}

/** In-memory LSDP server: hash-pinned reads, subscribes, applies, routes. */
class FakeServer {
  states = new Map<string, { state: unknown; seq: number }>();
  appliedIds = new Set<string>();
  subscribers = new Map<string, Set<FakePeer>>();
  failNextApply: { code: string } | null = null;
  failAllApplies: { code: string } | null = null;

  constructor(initial: Record<string, unknown>) {
    for (const [target, state] of Object.entries(initial))
      this.states.set(target, { state: clone(state), seq: 0 });
  }

  hash(target: string): string {
    return nativeTreeHash(this.states.get(target)!.state);
  }

  snapshot(target: string): unknown {
    return clone(this.states.get(target)!.state);
  }

  /** Simulate Orion's sink writing a decision to orion/state. */
  async decide(
    lane: string,
    selection: { scene_id: string; scene_version?: string; stream_id: string },
    activationId: string,
    shape: "deep" | "root" = "deep",
  ): Promise<void> {
    const target = "orion/state";
    const entry = this.states.get(target)!;
    const beforeHash = nativeTreeHash(entry.state);
    const op =
      shape === "root"
        ? {
            op: "add",
            path: "/scene_control",
            value: { defaults: { desired: { [lane]: selection } } },
          }
        : {
            op: "replace",
            path: `/scene_control/defaults/desired/${lane}`,
            value: selection,
          };
    if (
      !setPath(entry.state as Record<string, unknown>, op.path, op.value, true)
    )
      throw new Error("fake decide failed");
    entry.seq += 1;
    const afterHash = nativeTreeHash(entry.state);
    const event = {
      kind: "applied_change",
      sequence: entry.seq,
      mutation: {
        id: activationId,
        target,
        format: "lsdp.apply/1",
        beforeHash,
        afterHash,
        operations: [op],
      },
      receipt: {
        transactionId: activationId,
        target,
        stateHash: afterHash,
      },
    };
    for (const peer of [...(this.subscribers.get(target) ?? [])])
      await peer.options.onTransaction?.(event, {
        metadata: { profile: "lsdp.state.subscription/1", target },
        signal: new AbortController().signal,
      });
  }

  /** Simulate Orion's sink publishing slot leaves into orion/state. */
  async publishSlotOps(
    ops: Array<{ op: string; path: string; value?: unknown }>,
    activationId: string,
  ): Promise<void> {
    const target = "orion/state";
    const entry = this.states.get(target)!;
    const beforeHash = nativeTreeHash(entry.state);
    for (const op of ops) {
      if (
        !setPath(
          entry.state as Record<string, unknown>,
          op.path,
          op.value,
          op.op === "add",
        )
      )
        throw new Error("fake slot publish failed");
    }
    entry.seq += 1;
    const afterHash = nativeTreeHash(entry.state);
    const event = {
      kind: "applied_change",
      sequence: entry.seq,
      mutation: {
        id: activationId,
        target,
        format: "lsdp.apply/1",
        beforeHash,
        afterHash,
        operations: ops,
      },
      receipt: {
        transactionId: activationId,
        target,
        stateHash: afterHash,
      },
    };
    for (const peer of [...(this.subscribers.get(target) ?? [])])
      await peer.options.onTransaction?.(event, {
        metadata: { profile: "lsdp.state.subscription/1", target },
        signal: new AbortController().signal,
      });
  }
}

class FakePeer implements OrionPeer {
  readonly ready = Promise.resolve();
  readonly options: OrionPeer["options"] = {};
  closed = false;

  constructor(
    private readonly server: FakeServer,
    readonly url: string,
  ) {}

  async transaction(value: unknown): Promise<unknown> {
    const request = value as {
      kind?: string;
      format?: string;
      target?: string;
      port?: string;
      stateHash?: string;
      beforeHash?: string;
      operations?: Array<{ op: string; path: string; value?: unknown }>;
      id?: string;
      payload?: unknown;
    };
    const target = request.target ?? request.port ?? "";
    if (request.kind === "state.read") {
      const state = this.server.snapshot(target);
      queueMicrotask(
        () =>
          void this.options.onTransaction?.(state, {
            metadata: { profile: "lsdp.state.read/1", target },
            signal: new AbortController().signal,
          }),
      );
      return { result: null };
    }
    if (request.kind === "subscribe") {
      const current = this.server.hash(target);
      if (request.stateHash !== current) {
        const error = new Error("BASE_MISMATCH") as Error & { code: string };
        error.code = "BASE_MISMATCH";
        throw error;
      }
      let set = this.server.subscribers.get(target);
      if (!set) {
        set = new Set();
        this.server.subscribers.set(target, set);
      }
      set.add(this);
      return { status: "subscribed", target, stateHash: current };
    }
    if (request.format === "lsdp.apply/1") {
      const failure = this.server.failAllApplies ?? this.server.failNextApply;
      this.server.failNextApply = null;
      if (failure) {
        const error = new Error(failure.code) as Error & { code: string };
        error.code = failure.code;
        throw error;
      }
      if (this.server.appliedIds.has(request.id!)) {
        const error = new Error("ID_REUSED") as Error & { code: string };
        error.code = "ID_REUSED";
        throw error;
      }
      const entry = this.server.states.get(target)!;
      const beforeHash = nativeTreeHash(entry.state);
      if (request.beforeHash !== beforeHash) {
        const error = new Error("BASE_MISMATCH") as Error & { code: string };
        error.code = "BASE_MISMATCH";
        throw error;
      }
      if (!entry.state || typeof entry.state !== "object") {
        // A null resource has no /defaults leaf to patch.
        const error = new Error("PATH_MISSING") as Error & { code: string };
        error.code = "PATH_MISSING";
        throw error;
      }
      for (const op of request.operations ?? []) {
        if (op.op === "replace" && !hasPath(entry.state, op.path)) {
          const error = new Error("PATH_MISSING") as Error & { code: string };
          error.code = "PATH_MISSING";
          throw error;
        }
        setPath(
          entry.state as Record<string, unknown>,
          op.path,
          op.value,
          op.op === "add",
        );
      }
      this.server.appliedIds.add(request.id!);
      entry.seq += 1;
      const afterHash = nativeTreeHash(entry.state);
      const event = {
        kind: "applied_change",
        sequence: entry.seq,
        mutation: {
          id: request.id,
          target,
          format: "lsdp.apply/1",
          beforeHash,
          afterHash,
          operations: request.operations,
        },
        receipt: {
          transactionId: request.id,
          target,
          stateHash: afterHash,
        },
      };
      for (const peer of [...(this.server.subscribers.get(target) ?? [])])
        await peer.options.onTransaction?.(event, {
          metadata: { profile: "lsdp.state.subscription/1", target },
          signal: new AbortController().signal,
        });
      return { level: "applied" };
    }
    if (request.kind === "route") {
      if (this.server.appliedIds.has(request.id!)) {
        const error = new Error("ID_REUSED") as Error & { code: string };
        error.code = "ID_REUSED";
        throw error;
      }
      this.server.appliedIds.add(request.id!);
      const entry = this.server.states.get(target)!;
      entry.state = clone(request.payload);
      entry.seq = 0;
      return { status: "completed" };
    }
    throw new Error(`fake peer: unsupported ${JSON.stringify(request)}`);
  }

  close(): void {
    this.closed = true;
    this.options.onClose?.(new Error("CONNECTION_LOST"));
  }
}

function setup(initialScene = sceneDocument()) {
  const server = new FakeServer({
    scene: initialScene,
    "solar/preview": null,
    "orion/state": {},
  });
  const events: Record<string, unknown>[] = [];
  const peers: FakePeer[] = [];
  const createPeer = (
    url: string,
    options?: ConstructorParameters<
      typeof import("../../vendor/lsdp-native-browser/src/browser.js").BrowserLSDP
    >[1],
  ) => {
    const peer = new FakePeer(server, url);
    if (options?.onTransaction)
      peer.options.onTransaction = options.onTransaction;
    if (options?.onClose) peer.options.onClose = options.onClose;
    peers.push(peer);
    return peer;
  };
  return { server, events, peers, createPeer };
}

const turn = (): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, 10));

describe("extractDesired", () => {
  it("reads the four add/replace shapes and ignores the rest", () => {
    const selection = {
      scene_id: "native-burst",
      scene_version: version,
      stream_id: "proof-stream-0001",
    };
    expect(
      extractDesired({
        path: "/scene_control",
        value: { defaults: { desired: { program: selection } } },
      }),
    ).toEqual({ program: selection });
    expect(
      extractDesired({
        path: "/scene_control/defaults",
        value: { desired: { preview: selection } },
      }),
    ).toEqual({ preview: selection });
    expect(
      extractDesired({
        path: "/scene_control/defaults/desired",
        value: { program: selection },
      }),
    ).toEqual({ program: selection });
    expect(
      extractDesired({
        path: "/scene_control/defaults/desired/preview",
        value: selection,
      }),
    ).toEqual({ preview: selection });
    expect(
      extractDesired({ path: "/solar_presentation_program", value: {} }),
    ).toEqual({});
    expect(extractDesired(null)).toEqual({});
  });
});

describe("OrionSceneControl, patch mode", () => {
  it("applies decisions in order and skips duplicates", async () => {
    const { server, events, createPeer } = setup();
    const journal = emptyOrionSceneJournal();
    const control = new OrionSceneControl({
      wsUrl: "ws://127.0.0.1:1/lsdp",
      registry,
      journal,
      onEvent: (event) => events.push(event),
      createPeer,
    });
    await control.start();
    await server.decide(
      "program",
      {
        scene_id: "native-burst",
        scene_version: version,
        stream_id: "proof-stream-0001",
      },
      "aaaa0001",
      "root",
    );
    await server.decide(
      "program",
      {
        scene_id: "native-burst-alt",
        scene_version: versionAlt,
        stream_id: "proof-stream-0002",
      },
      "aaaa0002",
    );
    await control.waitApplied(2);
    expect(journal.applied).toHaveLength(2);
    expect(journal.applied[0]).toMatchObject({
      activationId: "aaaa0001",
      lane: "program",
      scene_id: "native-burst",
      step: 1,
      value: "0001/0512",
    });
    expect(journal.applied[1]).toMatchObject({
      activationId: "aaaa0002",
      scene_id: "native-burst-alt",
      step: 2,
      value: "0002/0512",
    });
    expect(
      (server.snapshot("scene") as { defaults: Record<string, unknown> })
        .defaults[counterKey],
    ).toBe("0002/0512");
    // Re-delivery of the last decision is a duplicate: no new patch.
    await server.decide(
      "program",
      {
        scene_id: "native-burst-alt",
        scene_version: versionAlt,
        stream_id: "proof-stream-0002",
      },
      "aaaa0002",
    );
    await turn();
    await turn();
    expect(journal.applied).toHaveLength(2);
    expect(events.some((e) => e.event === "duplicate-skipped")).toBe(true);
    await control.stop();
  });

  it("ignores unknown scenes, malformed decisions and unknown lanes", async () => {
    const { server, createPeer } = setup();
    const journal = emptyOrionSceneJournal();
    const control = new OrionSceneControl({
      wsUrl: "ws://127.0.0.1:1/lsdp",
      registry,
      journal,
      createPeer,
    });
    await control.start();
    await server.decide(
      "program",
      {
        scene_id: "no-such-scene",
        scene_version: version,
        stream_id: "proof-stream-0001",
      },
      "bbbb0001",
      "root",
    );
    await server.decide(
      "program",
      // @ts-expect-error malformed on purpose: no stream_id
      { scene_id: "native-burst" },
      "bbbb0002",
    );
    await server.decide(
      "side",
      {
        scene_id: "native-burst",
        scene_version: version,
        stream_id: "proof-stream-0003",
      },
      "bbbb0003",
    );
    await turn();
    await turn();
    expect(journal.applied).toHaveLength(0);
    expect(control.running).toBe(true);
    expect(
      (server.snapshot("scene") as { defaults: Record<string, unknown> })
        .defaults[counterKey],
    ).toBe("0000/0512");
    await control.stop();
  });

  it("retries once on BASE_MISMATCH and once as add on PATH_MISSING", async () => {
    const { server, createPeer } = setup();
    const journal = emptyOrionSceneJournal();
    const control = new OrionSceneControl({
      wsUrl: "ws://127.0.0.1:1/lsdp",
      registry,
      journal,
      createPeer,
    });
    await control.start();
    server.failNextApply = { code: "BASE_MISMATCH" };
    await server.decide(
      "program",
      {
        scene_id: "native-burst",
        scene_version: version,
        stream_id: "proof-stream-0001",
      },
      "cccc0001",
      "root",
    );
    await control.waitApplied(1);
    expect(journal.applied[0]).toMatchObject({ step: 1, value: "0001/0512" });

    // Preview lane target primed with a document whose defaults lack the
    // counter leaf: replace fails PATH_MISSING, add works. (In the bench
    // the preview target starts null and is never primed — patching a null
    // target is PATH_MISSING too, covered by the fake above.)
    const server2 = new FakeServer({
      scene: { ...sceneDocument(), defaults: {} },
      "solar/preview": {
        ...sceneDocument("native-burst", version),
        defaults: {},
      },
      "orion/state": {},
    });
    const peers: FakePeer[] = [];
    const createPeer2 = (
      url: string,
      options?: ConstructorParameters<
        typeof import("../../vendor/lsdp-native-browser/src/browser.js").BrowserLSDP
      >[1],
    ) => {
      const peer = new FakePeer(server2, url);
      if (options?.onTransaction)
        peer.options.onTransaction = options.onTransaction;
      if (options?.onClose) peer.options.onClose = options.onClose;
      peers.push(peer);
      return peer;
    };
    const journal2 = emptyOrionSceneJournal();
    const control2 = new OrionSceneControl({
      wsUrl: "ws://127.0.0.1:1/lsdp",
      registry,
      journal: journal2,
      createPeer: createPeer2,
    });
    await control2.start();
    await server2.decide(
      "preview",
      {
        scene_id: "native-burst",
        scene_version: version,
        stream_id: "proof-stream-0001",
      },
      "cccc0002",
      "root",
    );
    await control2.waitApplied(1);
    expect(journal2.applied[0]).toMatchObject({
      lane: "preview",
      target: "solar/preview",
      value: "0001/0512",
    });
    await control.stop();
    await control2.stop();
  });

  it("stops fail-closed on a refused patch and keeps the scene", async () => {
    const { server, createPeer } = setup();
    const journal = emptyOrionSceneJournal();
    const control = new OrionSceneControl({
      wsUrl: "ws://127.0.0.1:1/lsdp",
      registry,
      journal,
      createPeer,
    });
    await control.start();
    server.failAllApplies = { code: "WRITE_FORBIDDEN" };
    await server.decide(
      "program",
      {
        scene_id: "native-burst",
        scene_version: version,
        stream_id: "proof-stream-0001",
      },
      "dddd0001",
      "root",
    );
    await expect(control.waitApplied(1, 2000)).rejects.toThrow();
    expect(control.running).toBe(false);
    expect(control.failure).toBeInstanceOf(Error);
    expect(journal.applied).toHaveLength(0);
    expect(
      (server.snapshot("scene") as { defaults: Record<string, unknown> })
        .defaults[counterKey],
    ).toBe("0000/0512");
    await control.stop();
  });

  it("catches up from the journal on start", async () => {
    const { server, createPeer } = setup();
    // A decision is already desired before the consumer starts.
    await server.decide(
      "program",
      {
        scene_id: "native-burst",
        scene_version: version,
        stream_id: "proof-stream-0001",
      },
      "eeee0001",
      "root",
    );
    const journal = emptyOrionSceneJournal();
    const control = new OrionSceneControl({
      wsUrl: "ws://127.0.0.1:1/lsdp",
      registry,
      journal,
      createPeer,
    });
    await control.start();
    await control.waitApplied(1);
    expect(journal.applied[0]).toMatchObject({
      activationId: "catchup:program:proof-stream-0001",
      catchup: true,
      value: "0001/0512",
    });
    await control.stop();

    // Restart with the journal: the same desired state is skipped.
    const journal2: OrionSceneJournal = structuredClone(journal);
    const control2 = new OrionSceneControl({
      wsUrl: "ws://127.0.0.1:1/lsdp",
      registry,
      journal: journal2,
      createPeer,
    });
    await control2.start();
    await turn();
    await turn();
    expect(journal2.applied).toHaveLength(1);
    await control2.stop();
  });

  it("reports a dropped subscriber peer via onDisconnect", async () => {
    const { peers, createPeer } = setup();
    let disconnected = 0;
    const control = new OrionSceneControl({
      wsUrl: "ws://127.0.0.1:1/lsdp",
      registry,
      onDisconnect: () => disconnected++,
      createPeer,
    });
    await control.start();
    peers[0]!.close();
    expect(disconnected).toBe(1);
    await control.stop();
  });

  it("rejects an invalid registry and a double start", async () => {
    const { createPeer } = setup();
    expect(
      () =>
        new OrionSceneControl({
          wsUrl: "ws://127.0.0.1:1/lsdp",
          registry: { version: 1, lanes: {}, scenes: {} },
          createPeer,
        }),
    ).toThrow("ORION_SCENE_REGISTRY_INVALID");
    expect(
      () =>
        new OrionSceneControl({
          wsUrl: "ws://127.0.0.1:1/lsdp",
          registry: { ...registry, counterKey: undefined },
          createPeer,
        }),
    ).toThrow("ORION_SCENE_REGISTRY_INVALID");
    const control = new OrionSceneControl({
      wsUrl: "ws://127.0.0.1:1/lsdp",
      registry,
      createPeer,
    });
    await control.start();
    await expect(control.start()).rejects.toThrow("ORION_SCENE_CONTROL_ACTIVE");
    await control.stop();
  });
});

describe("OrionSceneControl, swap mode", () => {
  const documents: Record<string, LSMLDocument> = {
    "native-burst": sceneDocument("native-burst", version),
    "native-burst-alt": sceneDocument("native-burst-alt", versionAlt),
  };
  const resolveScene = async (sceneId: string, sceneVersion: string | null) => {
    const document = documents[sceneId];
    if (!document || document.scene_version !== sceneVersion) return null;
    return clone(document);
  };

  it("swaps the lane document and verifies the new state", async () => {
    const { server, createPeer } = setup();
    const journal = emptyOrionSceneJournal();
    const control = new OrionSceneControl({
      wsUrl: "ws://127.0.0.1:1/lsdp",
      registry,
      resolveScene,
      journal,
      createPeer,
    });
    await control.start();
    await server.decide(
      "program",
      {
        scene_id: "native-burst-alt",
        scene_version: versionAlt,
        stream_id: "proof-stream-0001",
      },
      "ffff0001",
      "root",
    );
    await control.waitApplied(1);
    expect(journal.applied[0]).toMatchObject({
      mode: "swap",
      scene_id: "native-burst-alt",
      target: "scene",
    });
    expect((server.snapshot("scene") as LSMLDocument).scene_id).toBe(
      "native-burst-alt",
    );
    expect((server.snapshot("scene") as LSMLDocument).scene_version).toBe(
      versionAlt,
    );
    expect(journal.applied[0]!.sceneHashAfter).toBe(server.hash("scene"));
    await control.stop();
  });

  it("keeps the scene when the revision is unresolvable or mismatched", async () => {
    const { server, createPeer } = setup();
    const journal = emptyOrionSceneJournal();
    const control = new OrionSceneControl({
      wsUrl: "ws://127.0.0.1:1/lsdp",
      registry,
      resolveScene,
      journal,
      createPeer,
    });
    await control.start();
    await server.decide(
      "program",
      {
        scene_id: "native-burst",
        scene_version: `sha256:${"9".repeat(64)}`,
        stream_id: "proof-stream-0001",
      },
      "ffff0002",
      "root",
    );
    await server.decide(
      "program",
      {
        scene_id: "native-burst-alt",
        scene_version: version,
        stream_id: "proof-stream-0002",
      },
      "ffff0003",
    );
    await turn();
    await turn();
    expect(journal.applied).toHaveLength(0);
    expect(control.running).toBe(true);
    expect((server.snapshot("scene") as LSMLDocument).scene_id).toBe(
      "native-burst",
    );
    await control.stop();
  });

  it("stops when the resolver itself fails", async () => {
    const { server, createPeer } = setup();
    const journal = emptyOrionSceneJournal();
    const control = new OrionSceneControl({
      wsUrl: "ws://127.0.0.1:1/lsdp",
      registry,
      resolveScene: async () => {
        throw new Error("library unavailable");
      },
      journal,
      createPeer,
    });
    await control.start();
    await server.decide(
      "program",
      {
        scene_id: "native-burst",
        scene_version: version,
        stream_id: "proof-stream-0001",
      },
      "ffff0004",
      "root",
    );
    await expect(control.waitApplied(1, 2000)).rejects.toThrow();
    expect(control.running).toBe(false);
    await control.stop();
  });
});

describe("orion/state slot projection (option A)", () => {
  it("extracts slot leaves from a snapshot and ignores the rest", () => {
    expect(
      extractSlotsFromState({
        scene_control: { defaults: { desired: {} } },
        "__cam.slots.cam-left": "alice",
        "__cam.slots.cam-right": "bob",
        "__cam.slots.empty": "",
        "__cam.slots.count": 42,
        "__cam.slots.obj": { peer: "alice" },
        "__cam.slots.bad/ref": "alice",
        "__cam.viewer": "{}",
        solar_presentation_program: 1,
      }),
    ).toEqual({ "cam-left": "alice", "cam-right": "bob" });
    expect(extractSlotsFromState(null)).toEqual({});
    expect(extractSlotsFromState("orion/state")).toEqual({});
    expect(extractSlotsFromState({ "__cam.slots.cam-left": null })).toEqual({
      "cam-left": null,
    });
  });

  it("extracts slot leaves from apply ops (leaf, subtree, whole state)", () => {
    expect(
      extractSlotsFromOp({
        op: "add",
        path: "/__cam.slots.cam-left",
        value: "alice",
      }),
    ).toEqual({ "cam-left": "alice" });
    expect(
      extractSlotsFromOp({
        op: "replace",
        path: "/__cam.slots.cam-left",
        value: null,
      }),
    ).toEqual({ "cam-left": null });
    expect(
      extractSlotsFromOp({
        op: "replace",
        path: "/__cam.slots",
        value: { "cam-left": "alice", "cam-right": "" },
      }),
    ).toEqual({ "cam-left": "alice" });
    expect(
      extractSlotsFromOp({
        op: "add",
        path: "/",
        value: { "__cam.slots.cam-left": "alice", scene_control: {} },
      }),
    ).toEqual({ "cam-left": "alice" });
    // Not slot ops: decision paths, removals, nested paths, bad values.
    expect(
      extractSlotsFromOp({
        op: "replace",
        path: "/scene_control/defaults/desired/program",
        value: { scene_id: "native-burst" },
      }),
    ).toEqual({});
    expect(
      extractSlotsFromOp({ op: "remove", path: "/__cam.slots.cam-left" }),
    ).toEqual({});
    expect(
      extractSlotsFromOp({
        op: "replace",
        path: "/__cam.slots.cam-left/extra",
        value: "alice",
      }),
    ).toEqual({});
    expect(
      extractSlotsFromOp({
        op: "replace",
        path: "/__cam.slots.cam-left",
        value: 42,
      }),
    ).toEqual({});
    expect(extractSlotsFromOp(null)).toEqual({});
  });

  it("merges deltas into a snapshot (null releases the slot)", () => {
    expect(
      applySlotDelta({ "cam-left": "alice" }, { "cam-right": "bob" }),
    ).toEqual({ "cam-left": "alice", "cam-right": "bob" });
    expect(
      applySlotDelta(
        { "cam-left": "alice", "cam-right": "bob" },
        { "cam-left": null },
      ),
    ).toEqual({ "cam-right": "bob" });
  });

  it("emits the catch-up slot snapshot at start, then live deltas", async () => {
    const server = new FakeServer({
      scene: sceneDocument(),
      "solar/preview": null,
      "orion/state": {
        "__cam.slots.cam-left": "alice",
        "__cam.slots.cam-right": "bob",
      },
    });
    const events: Record<string, unknown>[] = [];
    const slotsSeen: Record<string, string>[] = [];
    const peers: FakePeer[] = [];
    const createPeerOnServer = (
      url: string,
      options?: ConstructorParameters<
        typeof import("../../vendor/lsdp-native-browser/src/browser.js").BrowserLSDP
      >[1],
    ) => {
      const peer = new FakePeer(server, url);
      if (options?.onTransaction)
        peer.options.onTransaction = options.onTransaction;
      if (options?.onClose) peer.options.onClose = options.onClose;
      peers.push(peer);
      return peer;
    };
    const control = new OrionSceneControl({
      wsUrl: "ws://127.0.0.1:1/lsdp",
      registry,
      onEvent: (event) => events.push(event),
      onSlots: (slots) => slotsSeen.push({ ...slots }),
      createPeer: createPeerOnServer,
    });
    await control.start();
    expect(slotsSeen).toEqual([{ "cam-left": "alice", "cam-right": "bob" }]);
    expect(control.slotSnapshot()).toEqual({
      "cam-left": "alice",
      "cam-right": "bob",
    });

    await server.publishSlotOps(
      [{ op: "replace", path: "/__cam.slots.cam-left", value: "carol" }],
      "slot0001",
    );
    await turn();
    await turn();
    expect(slotsSeen.at(-1)).toEqual({
      "cam-left": "carol",
      "cam-right": "bob",
    });

    // Clear: null releases the slot, the snapshot drops the key.
    await server.publishSlotOps(
      [{ op: "replace", path: "/__cam.slots.cam-right", value: null }],
      "slot0002",
    );
    await turn();
    await turn();
    expect(slotsSeen.at(-1)).toEqual({ "cam-left": "carol" });
    expect(control.slotSnapshot()).toEqual({ "cam-left": "carol" });

    // Re-delivery of the same assignment emits nothing new.
    const seen = slotsSeen.length;
    await server.publishSlotOps(
      [{ op: "replace", path: "/__cam.slots.cam-left", value: "carol" }],
      "slot0001",
    );
    await turn();
    await turn();
    expect(slotsSeen.length).toBe(seen);

    // A decision and a slot change in one mutation apply both.
    await server.publishSlotOps(
      [
        {
          op: "add",
          path: "/scene_control/defaults/desired/program",
          value: {
            scene_id: "native-burst",
            scene_version: version,
            stream_id: "proof-stream-0001",
          },
        },
        { op: "add", path: "/__cam.slots.cam-caster-1", value: "dave" },
      ],
      "slot0003",
    );
    await control.waitApplied(1);
    expect(control.slotSnapshot()).toEqual({
      "cam-left": "carol",
      "cam-caster-1": "dave",
    });
    expect(control.appliedScenes()).toEqual({
      program: {
        scene_id: "native-burst",
        scene_version: version,
        stream_id: "proof-stream-0001",
      },
    });
    expect(
      events.some(
        (e) =>
          e.event === "slots-changed" &&
          (e.slots as Record<string, string>)["cam-caster-1"] === "dave",
      ),
    ).toBe(true);
    await control.stop();
  });

  it("ignores malformed slot leaves live and keeps running", async () => {
    const { server, createPeer } = setup();
    const slotsSeen: Record<string, string>[] = [];
    const control = new OrionSceneControl({
      wsUrl: "ws://127.0.0.1:1/lsdp",
      registry,
      onSlots: (slots) => slotsSeen.push({ ...slots }),
      createPeer,
    });
    await control.start();
    expect(slotsSeen).toEqual([{}]);
    await server.publishSlotOps(
      [{ op: "add", path: "/__cam.slots.cam-left", value: 42 }],
      "slot0001",
    );
    await turn();
    await turn();
    expect(slotsSeen).toEqual([{}]);
    expect(control.running).toBe(true);
    await control.stop();
  });
});
