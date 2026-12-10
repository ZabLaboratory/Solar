import { unzipSync } from "fflate";
import { BrowserLSDP } from "../../vendor/lsdp-native-browser/src/browser.js";
import type { IncomingContext } from "../../vendor/lsdp-native-browser/src/browser.js";
import {
  applySlotDelta,
  extractSlotsFromOp,
  extractSlotsFromState,
  slotsEqual,
  type SlotDelta,
} from "./orion-slot-projection";
import { nativeTreeHash } from "../internal/native-tree";
import { decodeSceneSource, verifySceneSourceCapsule } from "../scenes/cache";
import type { TrustStore } from "../scenes/signed-capsule";
import {
  requireLSML,
  type LSMLDocument,
} from "../scenes/native-document";
import type { SceneSourceLibrary } from "../server/scene-library";

/**
 * Automatic `orion/state` -> scene consumer (M8).
 *
 * Orion decides, the native server holds the decision state, and this
 * consumer translates published decisions into scene switches on the lane
 * targets. It is a TypeScript port of the 2026-12-08 prototype
 * (`orion-state-consumer/consumer.mjs`, 8/8 checks against the real `lsdpd`
 * and the real Orion `lsdpv2.Sink`): same extraction of the four
 * `add`/`replace` shapes, same serial queue, same journal idempotence by
 * activation id, same fail-closed rules (unknown scene, malformed
 * decision, refused patch).
 *
 * Two apply modes:
 * - patch mode (no resolver): the proven bench behaviour — a counter leaf
 *   (`/defaults/<counterKey>`) is written on the lane target. The bench
 *   scenes share one document, so the patch is the only observable switch.
 * - swap mode (resolver provided): the LSML document for
 *   (`scene_id`, `scene_version`) is resolved and published on the lane
 *   target with a `route` transaction. This is the production switch.
 *
 * The consumer never guesses and never silently corrects: an unknown
 * `scene_id`, an unresolvable revision, or a refused patch leaves the
 * current scene untouched. A refused patch stops the consumer; restart
 * replays from the journal (catch-up keyed by `stream_id` per lane).
 *
 * NOT started automatically: the host (Prism) starts it explicitly once
 * the scene registry — and, for swap mode, the bundle source — is ready.
 * See `docs/development/orion-scene-control.md`.
 *
 * Slot projection (option A, Orion ADR 020 §4): the same subscription
 * also reads the `__cam.slots.*` leaves Orion publishes into
 * `orion/state` and forwards the full snapshot through `onSlots` — the
 * 2.0 replacement for the 1.1 mirror's scene-target leaves, which Solar
 * used to read from the scene document's `defaults` instead.
 */

export const ORION_STATE_TARGET = "orion/state";
const DESIRED_PREFIX = "/scene_control/defaults/desired";
const TARGET_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,127}$/;

export interface OrionSceneSelection {
  scene_id: string;
  scene_version?: string;
  stream_id: string;
}

export interface OrionSceneRegistry {
  version: 1;
  lanes: Record<string, { target: string; type?: string }>;
  scenes: Record<string, { label?: string }>;
  /** Patch mode only: counter leaf written per applied decision. */
  counterKey?: string;
  counterTotal?: number;
}

export interface OrionSceneJournalEntry {
  activationId: string | null;
  lane: string;
  scene_id: string;
  scene_version: string | null;
  stream_id: string;
  step: number | null;
  value: string | null;
  sceneHashAfter: string;
  target: string;
  mode: "patch" | "swap";
  at: string;
  catchup: boolean;
}

export interface OrionSceneJournal {
  lastApplied: OrionSceneJournalEntry | null;
  lastStep: Record<string, number>;
  applied: OrionSceneJournalEntry[];
}

export function emptyOrionSceneJournal(): OrionSceneJournal {
  return { lastApplied: null, lastStep: {}, applied: [] };
}

/** Production bundle source: (scene_id, scene_version) -> LSML, or null.
 * Two providers exist: `sceneLibraryResolver` (option B, Solar disk
 * library) and `prismSceneResolver` (decision A, Prism serves the bytes
 * over HTTP — see `src/engine/prism-scene-source.ts`). */
export type SceneResolver = (
  sceneId: string,
  sceneVersion: string | null,
) => Promise<LSMLDocument | null>;

/**
 * Resolver backed by Solar's disk scene library: only current, authorized,
 * published revisions are exposed. The library itself is the trust
 * boundary (synchronized from the ZabCanvas gateway). When a
 * `capsuleTrustStore` is passed via `admission`, the detached signed
 * capsule is verified before the scene is returned — see
 * `docs/contracts/signed-admission-state.md`.
 */
export function sceneLibraryResolver(
  library: SceneSourceLibrary,
  admission?: { capsuleTrustStore?: TrustStore },
): SceneResolver {
  return async (sceneId, sceneVersion) => {
    if (!sceneVersion) return null;
    const bytes = await library.read(sceneId, sceneVersion);
    if (!bytes) return null;
    let raw: Uint8Array | undefined;
    try {
      const delivery = decodeSceneSource(bytes);
      if (
        delivery.sceneId !== sceneId ||
        delivery.sceneVersion !== sceneVersion
      )
        return null;
      // Antenna admission: when a trust store is configured, the detached
      // signed capsule is required and must verify — otherwise the scene
      // is not switched and the current scene is kept. Without a trust
      // store the legacy behaviour applies (no capsule check).
      if (admission?.capsuleTrustStore) {
        await verifySceneSourceCapsule(delivery, admission.capsuleTrustStore);
      }
      raw =
        delivery.format === "lsml"
          ? delivery.data
          : unzipSync(delivery.data)["scene.lsml"];
    } catch {
      return null;
    }
    if (!raw) return null;
    try {
      return requireLSML(JSON.parse(new TextDecoder().decode(raw)));
    } catch {
      return null;
    }
  };
}

export interface OrionPeer {
  readonly ready: Promise<unknown>;
  readonly options: {
    onTransaction?: (
      value: unknown,
      context: IncomingContext,
    ) => Promise<unknown>;
    onClose?: (error: Error) => void;
    onIncomingFailed?: (
      context: IncomingContext,
      error: Error,
    ) => void;
  };
  transaction(
    value: unknown,
    options?: { signal?: AbortSignal },
  ): Promise<unknown>;
  close(): void;
}

export interface OrionSceneControlOptions {
  wsUrl: string;
  registry: OrionSceneRegistry;
  resolveScene?: SceneResolver;
  journal?: OrionSceneJournal;
  onJournal?: (journal: OrionSceneJournal) => void;
  onEvent?: (event: Record<string, unknown>) => void;
  /**
   * Slot projection (option A, Orion ADR 020 §4): called with the FULL
   * current `__cam.slots.*` snapshot — a slot absent from the map is
   * unbound — once at start (catch-up read of `orion/state`) and on every
   * change afterwards. The host forwards it to the peer-viewer path
   * (`applyReservedLeaves({ slots })`); the consumer itself never touches
   * the viewer. Absent: slot deltas are read but not forwarded.
   */
  onSlots?: (slots: Record<string, string>) => void;
  /** Called when the subscriber peer drops while the control is running. */
  onDisconnect?: () => void;
  createPeer?: (
    url: string,
    options?: ConstructorParameters<typeof BrowserLSDP>[1],
  ) => OrionPeer;
}

interface AppliedChangeEvent {
  kind?: string;
  mutation?: {
    id?: string;
    target?: string;
    operations?: Array<{
      op?: string;
      path?: string;
      value?: unknown;
    }>;
  };
  sequence?: number;
  catchup?: boolean;
}

/**
 * Extract `{lane: selection}` from one `orion/state` mutation operation.
 * Handles the four `add`/`replace` shapes: the first decision against an
 * empty state arrives as `add /scene_control` with the whole nested
 * structure (Orion sink `desiredOp` fix); later decisions arrive deeper.
 */
export function extractDesired(
  op: { path?: string; value?: unknown } | null | undefined,
): Record<string, OrionSceneSelection> {
  if (!op || typeof op.path !== "string") return {};
  const v = op.value as
    | { defaults?: { desired?: Record<string, OrionSceneSelection> } }
    | { desired?: Record<string, OrionSceneSelection> }
    | Record<string, OrionSceneSelection>
    | null
    | undefined;
  // Loose record: the union members do not all declare `defaults` /
  // `desired`, so read them through one shape instead of the union.
  const obj = (v ?? {}) as {
    defaults?: { desired?: Record<string, OrionSceneSelection> };
    desired?: Record<string, OrionSceneSelection>;
  };
  if (op.path === "/scene_control") return obj.defaults?.desired ?? {};
  if (op.path === "/scene_control/defaults") return obj.desired ?? {};
  if (op.path === DESIRED_PREFIX)
    return v && typeof v === "object" ? (v as Record<string, OrionSceneSelection>) : {};
  if (op.path.startsWith(`${DESIRED_PREFIX}/`)) {
    const lane = op.path.slice(DESIRED_PREFIX.length + 1);
    if (lane && !lane.includes("/") && v && typeof v === "object")
      return { [lane]: v as OrionSceneSelection };
  }
  return {};
}

function stepFromStream(streamId: string, lastStep: number): number {
  const match = /^proof-stream-(\d+)$/.exec(streamId || "");
  if (match) return parseInt(match[1]!, 10);
  return (lastStep || 0) + 1;
}

async function deterministicId(seed: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(`orion-consumer:${seed}`),
  );
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("")
    .slice(0, 32);
}

export function validateRegistry(registry: OrionSceneRegistry): void {
  if (!registry || registry.version !== 1)
    throw new Error("ORION_SCENE_REGISTRY_INVALID");
  const lanes = Object.entries(registry.lanes ?? {});
  if (!lanes.length) throw new Error("ORION_SCENE_REGISTRY_INVALID");
  for (const [lane, config] of lanes) {
    if (
      !lane ||
      lane.includes("/") ||
      !config ||
      typeof config.target !== "string" ||
      !TARGET_PATTERN.test(config.target) ||
      config.target.includes("//") ||
      (config.type !== undefined && config.type !== "solar.lsml/1")
    )
      throw new Error("ORION_SCENE_REGISTRY_INVALID");
  }
  if (!Object.keys(registry.scenes ?? {}).length)
    throw new Error("ORION_SCENE_REGISTRY_INVALID");
}

export class OrionSceneControl {
  private readonly registry: OrionSceneRegistry;
  private readonly journal: OrionSceneJournal;
  private readonly onJournal?: (journal: OrionSceneJournal) => void;
  private readonly onEvent: (event: Record<string, unknown>) => void;
  private readonly onSlots?: (slots: Record<string, string>) => void;
  private currentSlots: Record<string, string> = {};
  private readonly onDisconnect?: () => void;
  private readonly createPeer: NonNullable<
    OrionSceneControlOptions["createPeer"]
  >;
  private readonly wsUrl: string;
  private readonly resolveScene?: SceneResolver;
  private peers: OrionPeer[] = [];
  private queue: AppliedChangeEvent[] = [];
  private processing = false;
  private stopped = false;
  private started = false;
  private fatalError: Error | null = null;

  constructor(options: OrionSceneControlOptions) {
    validateRegistry(options.registry);
    if (
      !options.resolveScene &&
      (typeof options.registry.counterKey !== "string" ||
        !Number.isSafeInteger(options.registry.counterTotal) ||
        (options.registry.counterTotal ?? 0) < 1)
    )
      throw new Error(
        "ORION_SCENE_REGISTRY_INVALID: patch mode requires counterKey/counterTotal",
      );
    this.registry = options.registry;
    this.wsUrl = options.wsUrl;
    this.resolveScene = options.resolveScene;
    this.journal = options.journal ?? emptyOrionSceneJournal();
    this.onJournal = options.onJournal;
    this.onSlots = options.onSlots;
    this.onEvent = options.onEvent ?? (() => {});
    this.onDisconnect = options.onDisconnect;
    this.createPeer =
      options.createPeer ?? ((url, peerOptions) => new BrowserLSDP(url, peerOptions));
  }

  get running(): boolean {
    return this.started && !this.stopped;
  }

  get journalSnapshot(): OrionSceneJournal {
    return this.journal;
  }

  get failure(): Error | null {
    return this.fatalError;
  }

  /** Last applied scene per lane (from the journal), for the host to display. */
  appliedScenes(): Record<
    string,
    { scene_id: string; scene_version: string | null; stream_id: string }
  > {
    const out: Record<
      string,
      { scene_id: string; scene_version: string | null; stream_id: string }
    > = {};
    for (const entry of this.journal.applied) {
      out[entry.lane] = {
        scene_id: entry.scene_id,
        scene_version: entry.scene_version,
        stream_id: entry.stream_id,
      };
    }
    return out;
  }

  /** Current `__cam.slots.*` snapshot as read from `orion/state`. */
  slotSnapshot(): Record<string, string> {
    return { ...this.currentSlots };
  }

  async waitApplied(count: number, timeoutMs = 30_000): Promise<void> {
    const started = Date.now();
    while (this.journal.applied.length < count) {
      if (this.fatalError) throw this.fatalError;
      if (Date.now() - started > timeoutMs)
        throw new Error(
          `orion-scene-control timeout: ${this.journal.applied.length}/${count} decisions applied`,
        );
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
  }

  async start(): Promise<void> {
    if (this.started) throw new Error("ORION_SCENE_CONTROL_ACTIVE");
    const subscriber = this.createPeer(this.wsUrl, {
      onClose: (error) => {
        if (this.started && !this.stopped) {
          this.emit("connection-lost", { error: String(error?.message ?? error) });
          this.onDisconnect?.();
        }
      },
    });
    const writer = this.createPeer(this.wsUrl);
    const reader = this.createPeer(this.wsUrl);
    this.peers = [subscriber, writer, reader];
    await Promise.all([subscriber.ready, writer.ready, reader.ready]);
    this.started = true;

    // Catch-up: full read of orion/state (the wire has no since_sequence
    // on subscribe yet), decisions compared by stream_id per lane.
    const current = await this.readTarget(reader, ORION_STATE_TARGET);
    const desired = (current.state as {
      scene_control?: {
        defaults?: { desired?: Record<string, OrionSceneSelection> };
      };
    })?.scene_control?.defaults?.desired ?? {};
    // Slot projection (option A): the catch-up snapshot is the authority.
    // Emit it even when empty, so a restart releases bindings `orion/state`
    // no longer holds instead of leaving the host on stale assignments.
    this.setSlots(extractSlotsFromState(current.state), true);
    for (const [lane, selection] of Object.entries(desired)) {
      const last = [...this.journal.applied]
        .reverse()
        .find((entry) => entry.lane === lane);
      if (last && last.stream_id === selection?.stream_id) {
        this.emit("catchup-skipped", {
          lane,
          stream_id: selection.stream_id,
        });
      } else if (selection?.scene_id) {
        this.emit("catchup-pending", {
          lane,
          scene_id: selection.scene_id,
          stream_id: selection.stream_id,
        });
        this.enqueue({
          kind: "applied_change",
          mutation: {
            id: `catchup:${lane}:${selection.stream_id}`,
            target: ORION_STATE_TARGET,
            operations: [
              {
                op: "replace",
                path: `${DESIRED_PREFIX}/${lane}`,
                value: selection,
              },
            ],
          },
          catchup: true,
        });
      }
    }

    subscriber.options.onTransaction = async (value) => {
      const event = value as AppliedChangeEvent;
      if (
        event?.kind === "applied_change" &&
        event.mutation?.target === ORION_STATE_TARGET
      )
        this.enqueue(event);
      return {
        level: "applied",
        transactionId: event?.mutation?.id,
      };
    };
    const base = await this.readTarget(subscriber, ORION_STATE_TARGET);
    await subscriber.transaction({
      kind: "subscribe",
      target: ORION_STATE_TARGET,
      stateHash: base.stateHash,
    });
    this.emit("started", {
      ws: this.wsUrl,
      orionStateHash: base.stateHash,
      mode: this.resolveScene ? "swap" : "patch",
    });
  }

  async stop(): Promise<void> {
    this.stopped = true;
    for (const peer of this.peers) {
      try {
        peer.close();
      } catch {
        // Closing a dead peer is not an error.
      }
    }
    this.peers = [];
  }

  private emit(event: string, fields: Record<string, unknown> = {}): void {
    this.onEvent({ at: new Date().toISOString(), event, ...fields });
  }

  /**
   * Merge a slot delta into the current snapshot and forward the new
   * snapshot to the host when it changed (or unconditionally at start).
   * Emits nothing when there is no `onSlots` listener and nothing changed.
   */
  private setSlots(delta: SlotDelta, force = false): void {
    const next = applySlotDelta(this.currentSlots, delta);
    if (!force && slotsEqual(this.currentSlots, next)) return;
    this.currentSlots = next;
    const snapshot = { ...next };
    this.emit("slots-changed", { slots: snapshot });
    this.onSlots?.(snapshot);
  }

  private enqueue(event: AppliedChangeEvent): void {
    this.queue.push(event);
    void this.drain();
  }

  private async drain(): Promise<void> {
    if (this.processing || this.stopped) return;
    this.processing = true;
    try {
      while (this.queue.length && !this.stopped) {
        const event = this.queue.shift()!;
        await this.handleEvent(event);
      }
    } catch {
      // A fatal decision failure is recorded on fatalError (fail-closed);
      // waitApplied() rethrows it. The queue stays stopped, it never
      // skips to the next decision.
    } finally {
      this.processing = false;
    }
  }

  private async handleEvent(event: AppliedChangeEvent): Promise<void> {
    const mutation = event?.mutation ?? {};
    const activationId = mutation.id ?? null;
    const isCatchup = !!event.catchup;
    for (const op of mutation.operations ?? []) {
      // Slot projection (option A): slot leaves ride the same `orion/state`
      // mutations as the decisions, on independent paths. Merging is
      // idempotent, so a re-delivered event emits nothing new.
      this.setSlots(extractSlotsFromOp(op));
      const desired = extractDesired(op);
      for (const [lane, selection] of Object.entries(desired)) {
        if (
          !selection ||
          typeof selection !== "object" ||
          !selection.scene_id ||
          !selection.stream_id
        ) {
          this.emit("invalid-decision", {
            lane,
            activationId,
            scene_id: selection?.scene_id ?? null,
          });
          continue;
        }
        if (
          !isCatchup &&
          activationId &&
          this.journal.applied.some(
            (entry) => entry.activationId === activationId,
          )
        ) {
          this.emit("duplicate-skipped", {
            lane,
            activationId,
            stream_id: selection.stream_id,
          });
          continue;
        }
        if (!this.registry.scenes[selection.scene_id]) {
          this.emit("unknown-scene", {
            lane,
            activationId,
            scene_id: selection.scene_id,
            stream_id: selection.stream_id,
          });
          continue;
        }
        await this.applyDecision({
          lane,
          selection,
          activationId,
          isCatchup,
        });
      }
    }
  }

  private async applyDecision({
    lane,
    selection,
    activationId,
    isCatchup,
  }: {
    lane: string;
    selection: OrionSceneSelection;
    activationId: string | null;
    isCatchup: boolean;
  }): Promise<void> {
    const laneConfig = this.registry.lanes[lane];
    if (!laneConfig) {
      this.emit("invalid-decision", {
        lane,
        activationId,
        reason: "unknown-lane",
      });
      return;
    }
    if (this.resolveScene) {
      await this.applySwap({
        lane,
        target: laneConfig.target,
        type: laneConfig.type ?? "solar.lsml/1",
        selection,
        activationId,
        isCatchup,
      });
      return;
    }
    await this.applyPatch({
      lane,
      target: laneConfig.target,
      selection,
      activationId,
      isCatchup,
    });
  }

  private async applySwap({
    lane,
    target,
    type,
    selection,
    activationId,
    isCatchup,
  }: {
    lane: string;
    target: string;
    type: string;
    selection: OrionSceneSelection;
    activationId: string | null;
    isCatchup: boolean;
  }): Promise<void> {
    let document: LSMLDocument | null;
    try {
      document = await this.resolveScene!(
        selection.scene_id,
        selection.scene_version ?? null,
      );
    } catch (error) {
      this.fail("resolve-failed", {
        lane,
        activationId,
        scene_id: selection.scene_id,
        stream_id: selection.stream_id,
        error: String(error instanceof Error ? error.message : error),
      });
      throw error;
    }
    if (!document) {
      this.emit("unknown-scene", {
        lane,
        activationId,
        scene_id: selection.scene_id,
        stream_id: selection.stream_id,
        reason: "unresolved",
      });
      return;
    }
    if (
      document.scene_id !== selection.scene_id ||
      (selection.scene_version &&
        document.scene_version !== selection.scene_version)
    ) {
      this.emit("invalid-decision", {
        lane,
        activationId,
        scene_id: selection.scene_id,
        stream_id: selection.stream_id,
        reason: "scene-mismatch",
      });
      return;
    }
    const [, writer, reader] = this.peers;
    const id = await deterministicId(
      activationId ?? `${lane}:${selection.stream_id}`,
    );
    try {
      const result = (await writer!.transaction({
        kind: "route",
        id,
        port: target,
        type,
        payload: document,
      })) as { status?: string };
      if (result?.status !== "completed")
        throw new Error(`LSDP_ROUTE_INCOMPLETE: ${JSON.stringify(result)}`);
      const after = await this.readTarget(reader!, target);
      const state = after.state as LSMLDocument;
      if (
        after.stateHash !== nativeTreeHash(after.state) ||
        state?.scene_id !== selection.scene_id ||
        (selection.scene_version &&
          state?.scene_version !== selection.scene_version)
      )
        throw new Error("orion-scene-control swap verification failed");
      this.record({
        activationId,
        lane,
        scene_id: selection.scene_id,
        scene_version: selection.scene_version ?? null,
        stream_id: selection.stream_id,
        step: null,
        value: null,
        sceneHashAfter: after.stateHash,
        target,
        mode: "swap",
        catchup: isCatchup,
      });
    } catch (error) {
      this.fail("patch-refused", {
        lane,
        activationId,
        scene_id: selection.scene_id,
        stream_id: selection.stream_id,
        error: String(error instanceof Error ? error.message : error),
      });
      throw error;
    }
  }

  private async applyPatch({
    lane,
    target,
    selection,
    activationId,
    isCatchup,
  }: {
    lane: string;
    target: string;
    selection: OrionSceneSelection;
    activationId: string | null;
    isCatchup: boolean;
  }): Promise<void> {
    const [, writer, reader] = this.peers;
    const step = stepFromStream(
      selection.stream_id,
      this.journal.lastStep[lane] || 0,
    );
    const value = `${String(step).padStart(4, "0")}/${String(
      this.registry.counterTotal,
    ).padStart(4, "0")}`;
    const mutationId = await deterministicId(
      activationId ?? `${lane}:${selection.stream_id}`,
    );
    const path = `/defaults/${this.registry.counterKey}`;
    let lastError: unknown = null;
    let op = "replace";
    for (let attempt = 0; attempt < 2; attempt++) {
      const before = await this.readTarget(reader!, target);
      try {
        const receipt = (await writer!.transaction({
          format: "lsdp.apply/1",
          id: mutationId,
          target,
          beforeHash: before.stateHash,
          operations: [{ op, path, value }],
          require: "applied",
        })) as { level?: string };
        if (receipt?.level !== "applied")
          throw new Error(`receipt ${JSON.stringify(receipt)}`);
        const after = await this.readTarget(reader!, target);
        const expected = nativeTreeHash(after.state);
        if (after.stateHash !== expected)
          throw new Error(
            `hash local ${expected} != serveur ${after.stateHash}`,
          );
        const state = after.state as { defaults?: Record<string, unknown> };
        if (state?.defaults?.[this.registry.counterKey!] !== value)
          throw new Error(
            `compteur apres patch ${String(state?.defaults?.[this.registry.counterKey!])} != ${value}`,
          );
        this.record({
          activationId,
          lane,
          scene_id: selection.scene_id,
          scene_version: selection.scene_version ?? null,
          stream_id: selection.stream_id,
          step,
          value,
          sceneHashAfter: after.stateHash,
          target,
          mode: "patch",
          catchup: isCatchup,
        });
        return;
      } catch (error) {
        lastError = error;
        const message = String(
          error instanceof Error ? error.message : error,
        );
        // Single retry: PATH_MISSING -> `add`; BASE_MISMATCH -> `replace`
        // again with a fresh hash; anything else fails closed.
        if (attempt === 0 && /PATH_MISSING/i.test(message)) {
          this.emit("patch-retry-add", { lane, activationId, error: message });
          op = "add";
          continue;
        }
        if (attempt === 0 && /BASE_MISMATCH/i.test(message)) {
          this.emit("patch-retry-basemismatch", {
            lane,
            activationId,
            error: message,
          });
          op = "replace";
          continue;
        }
        break;
      }
    }
    this.fail("patch-refused", {
      lane,
      activationId,
      scene_id: selection.scene_id,
      stream_id: selection.stream_id,
      error: String(
        lastError instanceof Error ? lastError.message : lastError,
      ),
    });
    throw lastError;
  }

  private record(
    entry: Omit<OrionSceneJournalEntry, "at">,
  ): void {
    const full: OrionSceneJournalEntry = {
      ...entry,
      at: new Date().toISOString(),
    };
    this.journal.applied.push(full);
    this.journal.lastApplied = full;
    if (entry.step !== null) this.journal.lastStep[entry.lane] = entry.step;
    this.onJournal?.(this.journal);
    this.emit("decision-applied", { ...full });
  }

  private fail(
    event: string,
    fields: Record<string, unknown>,
  ): void {
    this.emit(event, fields);
    this.fatalError =
      fields.error instanceof Error
        ? fields.error
        : new Error(String(fields.error ?? event));
    this.stopped = true;
  }

  private async readTarget(
    peer: OrionPeer,
    target: string,
    timeoutMs = 30_000,
  ): Promise<{ state: unknown; stateHash: string }> {
    const previous = peer.options.onTransaction;
    let resolveSnapshot!: (snapshot: {
      state: unknown;
      stateHash: string;
    }) => void;
    let rejectSnapshot!: (error: unknown) => void;
    const snapshot = new Promise<{ state: unknown; stateHash: string }>(
      (resolve, reject) => {
        resolveSnapshot = resolve;
        rejectSnapshot = reject;
      },
    );
    void snapshot.catch(() => {});
    const timer = setTimeout(
      () => rejectSnapshot(new Error("Native snapshot timed out.")),
      timeoutMs,
    );
    peer.options.onTransaction = async (value, context) => {
      if (
        context.metadata.profile !== "lsdp.state.read/1" ||
        context.metadata.target !== target
      ) {
        if (previous) return previous(value, context);
        throw new Error("Unexpected native download.");
      }
      const stateHash = nativeTreeHash(value);
      resolveSnapshot({ state: value, stateHash });
      return { level: "applied", stateHash };
    };
    try {
      await peer.transaction({ kind: "state.read", target });
      return await snapshot;
    } finally {
      clearTimeout(timer);
      peer.options.onTransaction = previous;
    }
  }
}
