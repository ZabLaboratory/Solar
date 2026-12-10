import { nativeTreeHash } from "../../src/internal/native-tree";
import {
  type OrionPeer,
  type OrionSceneRegistry,
} from "../../src/engine/orion-scene-control";
import type { LSMLDocument } from "../../src/scenes/native-document";

/** Shared harness for the Orion scene-control suites: deterministic ids, fixtures and the in-memory LSDP server. */
export const version = `sha256:${"1".repeat(64)}`;
export const versionAlt = `sha256:${"2".repeat(64)}`;
export const counterKey = "__lit.text.text_msxz43eh_1";

export const registry: OrionSceneRegistry = {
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

export function sceneDocument(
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

export function clone<T>(value: T): T {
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
export class FakeServer {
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

export class FakePeer implements OrionPeer {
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

export function setup(initialScene = sceneDocument()) {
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

export const turn = (): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, 10));
