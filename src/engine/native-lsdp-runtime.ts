import {
  selectNativeDocument,
  reportNativeLsdpError,
  measureNativeLsdpStage,
} from "./native-lsdp-runtime-support";
import {
  disconnectVisionSession,
  prewarmVisionSession,
} from "./vision-presenter";
import { createPeerViewerFromInjection } from "@lumencast/runtime";
import type { Operation } from "fast-json-patch";
import jsonPatch from "fast-json-patch";
import {
  BrowserLSDP,
  type IncomingContext,
} from "../../vendor/lsdp-native-browser/src/browser.js";
import { nativeTreeHash } from "../internal/native-tree";
import { NativeState } from "../internal/native-state";
import {
  NativeWorkerClient,
  verifiedNativeWorkerState,
} from "./native-worker-client";
import { scalarOperations } from "../internal/native-stream";
import {
  defaultsPatch,
  NativeSceneAssets,
  requireLSML,
  type LSMLDocument,
} from "../scenes/native-document";
import { nativeTransition } from "./native-transition";
import { presentationFeedback } from "./control-feedback";
import { FramePatches } from "./frame-patches";
import { NativePresentation } from "./native-presentation";
import {
  NativeRenderSupervision,
  checkNativeDelivery,
  isUnsupportedNativeRender,
} from "./native-render-supervision";
import { readNativeSubscription } from "./native-lsdp-subscription";
import { NativeSceneFrames } from "./native-scene-frames";
import { NativeCompositionSession } from "./native-composition-session";
import { NativeLsdpReconnect } from "./native-lsdp-reconnect";
import type { NativeCompositionProjection } from "../scenes/native-composition";
import { createCaptureResolver } from "../sources/capture";
import { createPeerSources } from "../sources/peers";
import { readReservedPeerLeaves } from "../peer-viewer/injection";
import type { MountOptions, SolarToken } from "../types";
import { SceneHintsEmitter } from "./scene-hints-emitter";
import { isSceneCut, resolveChangedRects } from "./scene-hints-resolver";
import { CaptureStreamPool, LiveMediaController } from "./live-media";
import { VisionSound } from "./sound/controller";
import { renderSound } from "./sound/offline";
import { VisionAnimations, animationDocument } from "./animations";
import {
  activateVisionScene,
  type VisionSceneHandle,
} from "./vision-presenter";

interface Change {
  kind: "change" | "applied_change";
  sequence: number;
  mutation: {
    format: string;
    id: string;
    target: string;
    beforeHash: string;
    afterHash?: string;
    operations: Operation[];
  };
  receipt: {
    transactionId: string;
    target: string;
    level: string;
    stateHash?: string;
  };
}

/**
 * Émetteur de hints Pulsar, opt-in par `MountOptions.sceneHints` (hôte
 * Program seulement). Toute erreur de construction désactive l'émetteur
 * sans jamais faire échouer le montage : Solar se comporte alors
 * exactement comme sans `sceneHints`.
 */
function createSceneHintsEmitter(
  options: MountOptions,
): SceneHintsEmitter | null {
  const config = options.sceneHints;
  if (!config?.pulsarWebSocketUrl) return null;
  const report = (error: unknown): void =>
    options.onError?.({
      code: "SCENE_HINTS_FAILED",
      message: `Scene hints: ${error instanceof Error ? error.message : String(error)}`,
      recoverable: true,
    });
  try {
    return new SceneHintsEmitter({
      url: config.pulsarWebSocketUrl,
      password: config.pulsarWebSocketPassword,
      heartbeatMs: config.heartbeatMs,
      onError: report,
    });
  } catch (error) {
    report(error);
    return null;
  }
}

/** Native binary transport → authoritative in-memory LSML → the same Vision presenter. */
export class NativeLsdpRuntime {
  private readonly sound: VisionSound;
  private readonly supervision: NativeRenderSupervision;
  private patches: FramePatches<{
    detail: Record<string, unknown>;
    check: () => void;
    document: LSMLDocument;
  }> | null = null;
  private visualQueue: Promise<void> = Promise.resolve();
  private readonly animations = new VisionAnimations(
    async (frames) => {
      await this.visual(async () => {
        const scene = this.current?.scene;
        const signal = this.abort?.signal;
        if (!scene) return;
        await this.presented.animate(
          frames,
          scene,
          () =>
            this.active && this.current?.scene === scene && !signal?.aborted,
          (document, hash) => this.acceptComposition(document, scene, hash),
        );
      });
    },
    (error) => this.report(error),
    (playback) => this.sound.attach(playback),
  );
  private visual<T>(action: () => Promise<T>): Promise<T> {
    const work = this.visualQueue.then(action);
    this.visualQueue = work.then(
      () => {},
      () => {},
    );
    return work;
  }
  private active = false;
  private peer: BrowserLSDP | null = null;
  private readonly reconnectTimer: NativeLsdpReconnect;
  private abort: AbortController | null = null;
  private token: SolarToken;
  private document: LSMLDocument | null = null;
  private readonly presented = new NativePresentation();
  private nativeState: Pick<NativeState, "value" | "stateHash"> | null = null;
  private hasSnapshot = false;
  private hash: string | null = null;
  private sequence: number | null = null;
  private assets: NativeSceneAssets | null = null;
  private readonly frames: NativeSceneFrames;
  private readonly composition: NativeCompositionSession;
  private readonly measure: (
    stage: string,
    start: number,
    extra?: Record<string, unknown>,
  ) => void;
  private finalizedPresentation: string | null = null;
  private presentation: {
    id: string;
    document: LSMLDocument;
    scene: VisionSceneHandle;
    assets: NativeSceneAssets;
    composition: NativeCompositionProjection | null;
    previousComposition: NativeCompositionProjection | null;
    committed: boolean;
    finalized?: boolean;
    previous: { scene: VisionSceneHandle; media: LiveMediaController } | null;
    previousDocument: LSMLDocument | null;
    previousAssets: NativeSceneAssets | null;
  } | null = null;
  private current: {
    scene: VisionSceneHandle;
    media: LiveMediaController;
  } | null = null;
  private snapshot: {
    resolve: () => void;
    reject: (error: unknown) => void;
  } | null = null;
  private readonly capturePool = new CaptureStreamPool();
  private readonly peers: ReturnType<typeof createPeerSources>;
  private readonly resolveCaptureDevice: ReturnType<
    typeof createCaptureResolver
  >;
  private readonly sceneHintsEmitter: SceneHintsEmitter | null;

  constructor(private readonly options: MountOptions) {
    this.supervision = new NativeRenderSupervision(options);
    this.reconnectTimer = new NativeLsdpReconnect({
      active: () => this.active,
      connectPrimary: () => void this.connect(),
      reconnectComposition: () =>
        void this.reconnectTimer.recoverComposition(
          this.token,
          (authToken) => this.composition.start(authToken),
          (error) => this.report(error),
        ),
      connecting: () => this.options.onStatus?.("connecting"),
    });
    this.measure = (stage, start, extra) =>
      measureNativeLsdpStage(
        stage,
        start,
        this.document?.scene_id,
        options.nativeLSDP.resource,
        extra,
      );
    this.sound = new VisionSound(options.sceneAudio === true, (error) =>
      options.onError?.({
        code: "SOUND_FAILED",
        message: error instanceof Error ? error.message : String(error),
        recoverable: true,
      }),
    );
    this.token = options.token;
    this.frames = new NativeSceneFrames(
      options,
      (scene) => {
        if (this.current?.scene === scene)
          this.current.media.update(scene.mediaSources);
      },
      (error) => this.report(error),
      () => this.abort?.signal,
      this.measure,
    );
    this.composition = new NativeCompositionSession(
      options,
      () => this.reconnectTimer.schedule("composition"),
      () => this.reconnectTimer.reset(),
    );
    this.peers = createPeerSources(options, createPeerViewerFromInjection);
    this.resolveCaptureDevice = createCaptureResolver(options);
    this.sceneHintsEmitter = createSceneHintsEmitter(options);
  }

  start(): void {
    if (this.active) return;
    this.active = true;
    this.sceneHintsEmitter?.start();
    void this.connect();
  }

  disconnect(): void {
    this.active = false;
    this.supervision.clear();
    this.animations.dispose();
    this.sound.dispose();
    this.reconnectTimer.clear();
    this.closePeer();
    this.sceneHintsEmitter?.stop();
    if (this.presentation) {
      if (this.presentation.scene !== this.current?.scene)
        this.presentation.scene.dispose();
      if (
        this.presentation.previous &&
        this.presentation.previous !== this.current
      ) {
        this.presentation.previous.scene.dispose();
        this.presentation.previous.media.dispose();
      }
      this.presentation = null;
    }
    this.current?.media.dispose();
    this.current?.scene.dispose();
    this.composition.retire();
    disconnectVisionSession(this.options.target);
    this.current = null;
    this.document = null;
    this.presented.record(null, null, null);
    this.assets = null;
    this.hash = null;
    this.nativeState = null;
    this.peers.dispose();
    this.options.onStatus?.("disconnected");
  }

  setToken(token: SolarToken): void {
    this.token = token;
    if (!this.active) return;
    this.closePeer();
    this.reconnectTimer.schedule("primary");
  }
  private closePeer(): void {
    this.patches?.close();
    this.patches = null;
    this.abort?.abort();
    this.abort = null;
    this.snapshot?.reject(new Error("Native LSDP connection closed."));
    this.snapshot = null;
    const peer = this.peer;
    this.peer = null;
    peer?.close();
  }

  private async connect(): Promise<void> {
    if (!this.active || this.abort) return;
    this.options.onStatus?.("connecting");
    const abort = new AbortController();
    this.abort = abort;
    try {
      // Prewarm both engines before scene admission and observe failures immediately.
      const engineReady = prewarmVisionSession(
        this.options.target,
        (error) => this.report(error),
        this.options.installationFonts,
      );
      void engineReady.catch(() => {});
      const authToken =
        typeof this.token === "string" ? this.token : await this.token.fetch();
      abort.signal.throwIfAborted();
      this.composition.start(authToken);
      const callbacks = {
        authToken,
        onTransaction: (value: unknown, context: IncomingContext) =>
          this.receive(value, context, peer, abort.signal),
        onIncomingFailed: (_context: IncomingContext, error: Error) =>
          this.fail(peer, error),
        onClose: (error: Error) => this.fail(peer, error),
      };
      const peer: BrowserLSDP =
        typeof Worker === "function"
          ? new NativeWorkerClient(
              this.options.nativeLSDP.url,
              callbacks,
              this.options.nativeLSDP.resource,
              this.options.nativeLSDP.selector,
            )
          : new BrowserLSDP(this.options.nativeLSDP.url, callbacks);
      this.peer = peer;
      this.patches = new FramePatches(
        async (patch, receipts) => {
          await this.visual(async () => {
            receipts.forEach((receipt) => receipt.check());
            const submittedScene = this.current?.scene;
            if (!submittedScene) throw new Error("NATIVE_SCENE_NOT_ACTIVE");
            const last = receipts.at(-1)!;
            await this.presented.scalar(
              submittedScene,
              patch,
              last.document,
              last.detail.stateHash,
              () => receipts.forEach((receipt) => receipt.check()),
              () =>
                this.acceptComposition(
                  last.document,
                  submittedScene,
                  last.detail.stateHash,
                ),
            );
            for (const receipt of receipts)
              this.options.target.dispatchEvent(
                new CustomEvent("solar:lsdp-applied", {
                  detail: {
                    ...receipt.detail,
                    presentation: {
                      throughSequence: last.detail.sequence,
                      stateHash: last.detail.stateHash,
                      mutationCount: receipts.length,
                    },
                  },
                }),
              );
          });
        },
        (error) => this.fail(peer, error),
      );
      await Promise.all([peer.ready, engineReady]);
      abort.signal.throwIfAborted();
      await this.readSubscribe(peer, abort.signal);
      abort.signal.throwIfAborted();
      this.reconnectTimer.reset();
      if (!this.supervision.isBlocked) this.options.onStatus?.("live");
    } catch (error) {
      if (!abort.signal.aborted) {
        this.report(error);
        this.closePeer();
        this.reconnectTimer.schedule("primary");
      }
    }
  }

  private readSubscribe(peer: BrowserLSDP, signal: AbortSignal): Promise<void> {
    return readNativeSubscription(
      peer,
      this.options.nativeLSDP.resource,
      signal,
      () => this.hash,
      (snapshot) => {
        this.snapshot = snapshot;
      },
    );
  }

  private fail(peer: BrowserLSDP, error: unknown): void {
    if (this.peer !== peer || !this.active) return;
    this.report(error);
    this.closePeer();
    this.reconnectTimer.schedule("primary");
  }

  private async receive(
    value: unknown,
    context: IncomingContext,
    peer: BrowserLSDP,
    signal: AbortSignal,
  ): Promise<unknown> {
    return this.supervision.receive(
      () => this.receiveCurrent(value, context, peer, signal),
      value,
      context,
      () => this.nativeState,
      () =>
        checkNativeDelivery(signal, context, this.active && this.peer === peer),
      (blocked) => {
        this.nativeState = blocked.state;
        this.document = blocked.document;
        this.hash = blocked.hash;
        this.sequence = blocked.sequence;
        this.hasSnapshot = true;
        this.snapshot?.resolve();
        this.snapshot = null;
      },
    );
  }

  private async receiveCurrent(
    value: unknown,
    context: IncomingContext,
    peer: BrowserLSDP,
    signal: AbortSignal,
  ): Promise<unknown> {
    signal = AbortSignal.any([signal, context.signal]);
    const check = (): void =>
      checkNativeDelivery(signal, context, this.active && this.peer === peer);
    check();
    const resource = this.options.nativeLSDP!.resource;
    if (context.metadata.target !== resource)
      throw new Error("Unexpected native resource.");
    if (context.metadata.profile === "lsdp.state.read/1") {
      if (!this.snapshot) throw new Error("Unexpected native snapshot.");
      try {
        await this.patches?.flush();
        const verified = verifiedNativeWorkerState(context);
        if (peer instanceof NativeWorkerClient && !verified)
          throw new Error("Verified worker snapshot required.");
        const state = verified ?? NativeState.from(value);
        this.supervision.check(state.stateHash);
        const handled = await this.visual(() =>
          this.transition(state.value, check, signal),
        );
        const document = handled
          ? this.document
          : selectNativeDocument(state.value, this.options.nativeLSDP.selector);
        const hash = state.stateHash;
        if (handled) {
          /* coordinated presentation owns the visible frame */
        } else if (document) {
          const operations =
            !this.supervision.isBlocked &&
            this.presented.document &&
            this.presented.document.scene_id === document.scene_id &&
            this.presented.document.scene_version === document.scene_version
              ? jsonPatch.compare(this.presented.document, document)
              : null;
          const patch = operations ? defaultsPatch(operations, document) : null;
          if (
            patch &&
            this.current &&
            this.current.scene.canApplyPatch?.(patch) !== false
          ) {
            await this.visual(async () => {
              check();
              const submittedScene = this.current?.scene;
              if (!submittedScene) throw new Error("NATIVE_SCENE_NOT_ACTIVE");
              await this.presented.scalar(
                submittedScene,
                patch,
                document,
                hash,
                check,
                () => this.acceptComposition(document, submittedScene, hash),
              );
            });
          } else
            await this.visual(() =>
              this.render(
                animationDocument(document, this.animations.current(document)),
                check,
                signal,
                hash,
              ),
            );
        } else {
          this.animations.clear();
          await this.current?.media.pause();
          await this.current?.scene.flush?.();
          this.current?.media.dispose();
          this.current?.scene.dispose();
          await this.current?.scene.flush?.();
          this.current = null;
          this.assets = null;
          this.composition.clear();
        }
        check();
        this.document = document;
        this.presented.record(document, hash, this.current?.scene ?? null);
        this.supervision.recover(hash);
        if (document) await this.updatePlayback(document);
        else this.sound.clear();
        check();
        if (handled) this.composition.acceptCurrent(document, hash);
        this.nativeState = state;
        this.hasSnapshot = true;
        this.hash = hash;
        this.sequence = null;
        if (document) this.reserved(document);
        this.snapshot.resolve();
        this.snapshot = null;
        return { level: "applied", stateHash: hash };
      } catch (error) {
        if (!isUnsupportedNativeRender(error)) this.snapshot?.reject(error);
        throw error;
      }
    }
    if (
      context.metadata.profile !== "lsdp.state.subscription/1" ||
      !this.hasSnapshot
    )
      throw new Error("Unexpected native notification.");
    const resync = value as { kind?: string; target?: string; reason?: string };
    if (resync.kind === "resync") {
      if (resync.target !== resource || typeof resync.reason !== "string")
        throw new Error("Invalid native resync notification.");
      this.options.target.dispatchEvent(
        new CustomEvent("solar:lsdp-resync", {
          detail: { target: resource, reason: resync.reason },
        }),
      );
      await this.readSubscribe(peer, signal);
      check();
      return { level: "received" };
    }
    const event = value as Change;
    const application = event.kind === "applied_change";
    const mutation = event.mutation;
    if (
      (!application && event.kind !== "change") ||
      mutation?.format !== (application ? "lsdp.apply/1" : "lsdp.tree/1") ||
      mutation.target !== resource ||
      event.receipt?.target !== resource ||
      event.receipt?.transactionId !== mutation.id ||
      !Number.isSafeInteger(event.sequence) ||
      (this.sequence !== null && event.sequence <= this.sequence) ||
      mutation.beforeHash !== this.hash
    )
      throw new Error(
        "Invalid native event or resource requires resynchronization.",
      );
    if (
      !Array.isArray(mutation.operations) ||
      mutation.operations.some(
        (op) => !["add", "remove", "replace", "test"].includes(op.op),
      )
    )
      throw new Error("Unsupported native operation.");
    const classifiedAt = performance.now();
    const verified = verifiedNativeWorkerState(context);
    if (peer instanceof NativeWorkerClient && !verified)
      throw new Error("Verified worker change required.");
    const state =
      verified ??
      (this.nativeState instanceof NativeState
        ? this.nativeState.patch(mutation.operations)
        : (() => {
            throw new Error("Native snapshot required.");
          })());
    const resourceState = state.value;
    let next = selectNativeDocument(
      resourceState,
      this.options.nativeLSDP.selector,
    );
    const hash = state.stateHash;
    if (
      !application &&
      (hash !== mutation.afterHash || hash !== event.receipt.stateHash)
    )
      throw new Error("Native event integrity check failed.");
    this.supervision.check(hash);
    const selector = this.options.nativeLSDP!.selector;
    const prefix = selector ? `/${selector}` : "";
    const selectedOperations = selector
      ? (mutation.operations
          .filter(
            (op) =>
              op.path === "" ||
              op.path === prefix ||
              op.path.startsWith(`${prefix}/`),
          )
          .map((op) => ({
            ...op,
            path: op.path === "" ? "" : op.path.slice(prefix.length),
          })) as Operation[])
      : mutation.operations;
    const changed = selectedOperations.length > 0 || this.supervision.isBlocked;
    // Coordinator assignments may finalize an already prepared Vision scene.
    const patch = next
      ? (defaultsPatch(selectedOperations, next) ??
        (this.presented.document?.scene_id === next.scene_id &&
        this.presented.document.scene_version === next.scene_version
          ? defaultsPatch(
              jsonPatch.compare(this.presented.document, next),
              next,
            )
          : null))
      : null;
    this.measure("classify", classifiedAt);
    // Scalar transport reports "received"; Vision owns apply ACKs. Commands,
    // structure and coordinated lane transitions remain synchronous.
    const scalar = scalarOperations(selectedOperations);
    if (
      next &&
      scalar &&
      !this.supervision.isBlocked &&
      patch &&
      this.current &&
      this.patches &&
      this.current.scene.canApplyPatch?.(patch) !== false &&
      this.document?.scene_id === next?.scene_id &&
      this.document?.scene_version === next?.scene_version &&
      !next?.["x-solar-transition"] &&
      !this.presentation
    ) {
      const previousDocument = this.document;
      this.document = next;
      this.nativeState = state;
      this.hash = hash;
      this.sequence = event.sequence;
      this.emitSceneHint(
        event.sequence,
        selectedOperations,
        next,
        previousDocument,
        false,
      );
      const detail = {
        transactionId: mutation.id,
        target: resource,
        sequence: event.sequence,
        stateHash: hash,
        render: "patch",
      };
      this.patches.add(patch, {
        detail,
        check,
        document: next,
      });
      this.options.target.dispatchEvent(
        new CustomEvent("solar:lsdp-received", { detail }),
      );
      return { level: "received", transactionId: mutation.id, stateHash: hash };
    }
    await this.patches?.flush();
    let rendering = "unchanged";
    const coordinated =
      changed &&
      (await this.visual(() => this.transition(resourceState, check, signal)));
    if (coordinated) {
      next = this.document;
      rendering = "coordinated";
    } else if (!changed) {
      // Changes to the other physical lane/session are acknowledged without rendering.
    } else if (!next) {
      rendering = "document";
      this.animations.clear();
      await this.current?.media.pause();
      await this.current?.scene.flush?.();
      this.current?.media.dispose();
      this.current?.scene.dispose();
      await this.current?.scene.flush?.();
      this.current = null;
      this.assets = null;
      this.composition.clear();
    } else if (
      next &&
      !this.supervision.isBlocked &&
      this.document &&
      (next === this.document || hash === this.hash)
    ) {
      rendering = "unchanged";
    } else if (
      next &&
      !this.supervision.isBlocked &&
      patch &&
      this.current &&
      this.current.scene.canApplyPatch?.(patch) !== false &&
      this.document?.scene_id === next.scene_id &&
      this.document?.scene_version === next.scene_version
    ) {
      rendering = "patch";
      const patchedDocument = next;
      await this.visual(async () => {
        check();
        const submittedScene = this.current?.scene;
        if (!submittedScene) throw new Error("NATIVE_SCENE_NOT_ACTIVE");
        await this.presented.scalar(
          submittedScene,
          patch,
          patchedDocument,
          hash,
          check,
          () => this.acceptComposition(patchedDocument, submittedScene, hash),
        );
      });
    } else {
      rendering = "document";
      await this.visual(() =>
        this.render(
          animationDocument(next!, this.animations.current(next!)),
          check,
          signal,
          hash,
        ),
      );
    }
    check();
    const previousDocument = this.document;
    this.document = next;
    this.presented.record(next, hash, this.current?.scene ?? null);
    this.supervision.recover(hash);
    if (next && changed) await this.updatePlayback(next);
    else if (!next) this.sound.clear();
    check();
    if (coordinated || !changed) this.composition.acceptCurrent(next, hash);
    this.nativeState = state;
    this.hash = hash;
    this.sequence = event.sequence;
    if (next && changed) this.reserved(next);
    if (changed)
      this.emitSceneHint(
        event.sequence,
        selectedOperations,
        next,
        previousDocument,
        isSceneCut(rendering),
      );
    // This ACK follows Vision submission; the writer's ACK alone proves no render.
    const detail = {
      transactionId: mutation.id,
      target: resource,
      sequence: event.sequence,
      stateHash: hash,
      render: rendering,
    };
    this.options.target.dispatchEvent(
      new CustomEvent("solar:lsdp-applied", { detail }),
    );
    return application
      ? { level: "applied", transactionId: mutation.id }
      : { level: "applied", stateHash: hash };
  }

  private async transition(
    state: unknown,
    check: () => void,
    signal: AbortSignal,
  ): Promise<boolean> {
    const metadata = nativeTransition(state, this.options.nativeLSDP.resource);
    if (!metadata) return false;
    const { transition, lane } = metadata;
    if (!transition) {
      // Orion seeds its admitted mirror while Blue is still behind the gate.
      // Finalization owns the retained compensation frame, not this source seed.
      // A null mirror seed also retains the committed frame until finalize;
      // after finalize, null remains an authoritative clear of that frame.
      if (this.presentation?.finalized) {
        const pending = this.presentation;
        if (pending.previous && pending.previous.scene !== this.current?.scene)
          this.frames.retire(pending.previous.scene);
        if (pending.previous?.media !== this.current?.media)
          pending.previous?.media.dispose();
        this.finalizedPresentation = pending.id;
        this.presentation = null;
      } else if (this.presentation?.committed) return true;
      else if (this.presentation) {
        this.presentation.scene.dispose();
        this.presentation = null;
      }
      return false;
    }
    const ack = async (phase: string, error?: string): Promise<void> => {
      const started = performance.now();
      check();
      const document = this.presentation?.document ?? this.document;
      await presentationFeedback(
        this.options.nativeLSDP.url,
        lane!,
        {
          request_id: transition.request_id,
          transition_phase: transition.phase,
          phase,
          scene_id: document?.scene_id ?? null,
          scene_version: document?.scene_version ?? null,
          ...(error ? { error } : {}),
        },
        signal,
      );
      this.measure("feedback", started, { phase });
    };
    try {
      if (
        transition.phase === "finalize" &&
        this.finalizedPresentation === transition.request_id
      ) {
        await ack("active");
        return true;
      }
      // A fresh renderer can join after commit. Its authoritative snapshot
      // carries the admitted source, so it reconstructs that confirmed stage.
      if (
        !this.presentation &&
        !this.hasSnapshot &&
        ["commit", "finalize"].includes(transition.phase)
      ) {
        const document = requireLSML(
          transition.source ??
            selectNativeDocument(state, this.options.nativeLSDP.selector),
        );
        const frame = await this.frames.prepare(
          document,
          check,
          signal,
          this.assets,
        );
        this.presentation = {
          id: transition.request_id,
          document,
          ...frame,
          previousComposition: this.composition.currentProjection,
          committed: false,
          previous: this.current,
          previousDocument: this.document,
          previousAssets: this.assets,
        };
      }
      if (transition.phase === "prepare") {
        const document = requireLSML(transition.source);
        if (this.presentation?.id === transition.request_id) {
          if (
            nativeTreeHash(this.presentation.document) !==
            nativeTreeHash(document)
          )
            throw new Error("SOLAR_TRANSITION_ID_REUSED");
        } else {
          if (this.presentation) throw new Error("SOLAR_TRANSITION_BUSY");
          await this.current?.media.pause();
          await this.current?.scene.flush?.();
          try {
            const frame = await this.frames.prepare(
              document,
              check,
              signal,
              this.assets,
            );
            this.presentation = {
              id: transition.request_id,
              document,
              ...frame,
              previousComposition: this.composition.currentProjection,
              committed: false,
              previous: this.current,
              previousDocument: this.document,
              previousAssets: this.assets,
            };
          } finally {
            this.current?.media.resume();
          }
        }
        await ack("prepared");
      } else if (transition.phase === "abort") {
        if (this.finalizedPresentation === transition.request_id)
          throw new Error("SOLAR_TRANSITION_FINALIZED");
        const pending = this.presentation;
        if (pending && pending.id !== transition.request_id)
          throw new Error("SOLAR_TRANSITION_ID_MISMATCH");
        // A subscriber joining after compensation receives the restored source
        // with abort metadata. Present that source before confirming recovery.
        if (!pending && !this.hasSnapshot) {
          const restored = selectNativeDocument(
            state,
            this.options.nativeLSDP.selector,
          );
          if (restored) {
            await this.render(restored, check, signal);
            this.document = restored;
          }
        }
        if (pending) {
          await this.current?.media.pause();
          await this.current?.scene.flush?.();
          if (pending.committed) {
            pending.previous?.scene.activate();
            if (this.current?.media !== pending.previous?.media)
              this.current?.media.dispose();
            this.current = pending.previous;
            this.composition.use(pending.previousComposition);
            this.document = pending.previousDocument;
            this.assets = pending.previousAssets;
            if (this.current)
              this.current.media.update(this.current.scene.mediaSources);
          }
          pending.scene.dispose();
          this.presentation = null;
          this.current?.media.resume();
        }
        await ack("aborted");
      } else {
        const pending = this.presentation;
        if (!pending || pending.id !== transition.request_id)
          throw new Error("SOLAR_TRANSITION_NOT_PREPARED");
        if (!pending.committed) {
          if (transition.phase !== "commit" && this.hasSnapshot)
            throw new Error("SOLAR_TRANSITION_NOT_COMMITTED");
          await this.current?.media.pause();
          await this.current?.scene.flush?.();
          check();
          const media =
            this.current?.media ??
            new LiveMediaController({
              liveAudio: this.options.liveAudio === true,
              resolveCaptureDevice: this.resolveCaptureDevice,
              peers: this.peers,
              capturePool: this.capturePool,
              onError: (error) => this.options.onError?.(error),
              getScene: () => this.current?.scene ?? pending.scene,
            });
          pending.scene.activate(); // old frame remains available until Orion finalizes.
          pending.previous?.scene.deactivate?.();
          this.current = { scene: pending.scene, media };
          this.composition.use(pending.composition);
          this.assets = pending.assets;
          this.document = pending.document;
          media.update(pending.scene.mediaSources);
          media.resume();
          pending.committed = true;
          this.reserved(pending.document);
        }
        if (transition.phase === "finalize") {
          // Confirm active before discarding the compensation frame. Lost feedback
          // can be replayed without remounting or rerunning Blue.
          await ack("active");
          // Retain compensation until the coordinator removes the metadata.
          // A lost active receipt can still be reconciled or aborted safely.
          pending.finalized = true;
        } else await ack("committed");
      }
    } catch (error) {
      if (signal.aborted) throw error;
      await ack(
        "failed",
        error instanceof Error ? error.message : String(error),
      );
      if (isUnsupportedNativeRender(error)) throw error;
      this.report(error);
    }
    return true;
  }

  private async render(
    document: LSMLDocument,
    check: () => void,
    signal: AbortSignal,
    compositionStateHash?: string,
  ): Promise<void> {
    let next: VisionSceneHandle | null = null;
    let media: LiveMediaController | null = this.current?.media ?? null;
    const reusedMedia = media !== null;
    const previous = this.current;
    let committed = false;
    try {
      // Avoid overlapping Vision WebGL renders; keep tracks during replacement.
      await previous?.media.pause();
      await previous?.scene.flush?.();
      check();
      const frame = await this.frames.prepare(
        document,
        check,
        signal,
        this.assets,
      );
      next = frame.scene;
      const assets = frame.assets;
      check();
      media ??= new LiveMediaController({
        liveAudio: this.options.liveAudio === true,
        resolveCaptureDevice: this.resolveCaptureDevice,
        peers: this.peers,
        capturePool: this.capturePool,
        onError: (error) => this.options.onError?.(error),
        getScene: () => this.current?.scene ?? next,
      });
      activateVisionScene(next, previous?.scene, true);
      committed = true;
      this.current = { scene: next, media };
      this.composition.use(frame.composition);
      this.assets = assets;
      media.update(next.mediaSources);
      await previous?.scene.flush?.();
      if (previous && previous.scene !== next)
        this.frames.retire(previous.scene);
      check();
      media.resume();
      if (previous && previous.media !== media) previous.media.dispose();
      if (compositionStateHash !== undefined)
        this.composition.acceptCurrent(document, compositionStateHash);
    } catch (error) {
      if (!committed) {
        if (!reusedMedia) media?.dispose();
        next?.dispose();
      }
      throw error;
    } finally {
      // Also resume the last accepted scene if staging failed or was cancelled.
      this.current?.media.resume();
    }
  }
  private acceptComposition(
    document: LSMLDocument,
    scene: VisionSceneHandle,
    hash: unknown,
  ): void {
    if (this.current?.scene !== scene) return;
    this.composition.acceptDocument(document, scene, this.frames, hash);
  }
  private reserved(document: LSMLDocument): void {
    this.peers.onReservedLeaves?.(
      readReservedPeerLeaves(document.defaults ?? {}),
    );
  }

  /**
   * Émet un hint Pulsar pour un changement LSDP accepté. Fail-open :
   * sans émetteur, sans viewport ou sans rect résolu, rien n'est envoyé
   * et le runtime continue exactement comme sans `sceneHints`. Le viewport
   * vient de la projection de composition quand elle existe, sinon de
   * `nativeComposition` (hôte physique).
   */
  private emitSceneHint(
    sequence: number,
    operations: Operation[],
    document: LSMLDocument | null,
    previousDocument: LSMLDocument | null,
    cut: boolean,
  ): void {
    const emitter = this.sceneHintsEmitter;
    if (!emitter) return;
    const projection = this.composition.currentProjection;
    const viewport =
      projection?.viewport ?? this.options.nativeComposition ?? null;
    if (!viewport) return;
    emitter.emitChange({
      frameId: sequence,
      viewport,
      changed: resolveChangedRects(
        operations,
        projection,
        document,
        previousDocument,
      ),
      cut,
    });
  }
  private async updatePlayback(document: LSMLDocument): Promise<void> {
    try {
      await this.sound.prepare(
        document,
        this.assets?.soundAssets() ?? new Map(),
      );
      if (!this.active || this.document !== document)
        throw Error("Stale sound admission");
      if (this.options.sceneAudio)
        this.sound.setMix(document.defaults?.["__audio.mix"]);
      this.animations.update(document);
    } catch (error) {
      this.sound.clear();
      throw error;
    }
  }
  resumeAudio(): Promise<void> {
    return this.sound.resume();
  }
  audioStream(): MediaStream | null {
    return this.sound.stream();
  }
  audioStatus(): ReturnType<VisionSound["status"]> {
    return this.sound.status();
  }
  renderAudio(animationId: string): Promise<AudioBuffer> {
    if (!this.document || !this.assets) throw Error("No active sound scene");
    return renderSound(this.document, this.assets.soundAssets(), animationId);
  }

  private report(error: unknown): void {
    reportNativeLsdpError(this.options.onError, error);
  }
}
