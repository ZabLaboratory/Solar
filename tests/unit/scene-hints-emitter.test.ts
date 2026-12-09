// Tests — émetteur Solar de hints de scène (`pulsar:SetSceneHints`).
// Pulsar objectif 2, chantier 3/6 (phase 3, 2026-12-09). Couverture visée :
// 100 % du module (le seuil coverage du repo est à 100 %) — logique pure
// `buildSceneHint` + cycle de vie de `SceneHintsEmitter` sur un transport
// factice. NON EXÉCUTÉ localement (pas de toolchain Solar dans cette VM) :
// lancer `npm test -- tests/unit/scene-hints-emitter.test.ts` dans le repo
// Solar avant tout merge.
import { describe, expect, it, vi } from "vitest";
import {
  BrowserWebSocketTransport,
  buildSceneHint,
  SceneHintsEmitter,
  webCryptoSha256Base64,
  type SceneHintsTransport,
} from "../../src/engine/scene-hints-emitter";

const viewport = { width: 1280, height: 720 };

class FakeTransport implements SceneHintsTransport {
  sent: string[] = [];
  onOpen: (() => void) | null = null;
  onMessage: ((text: string) => void) | null = null;
  onError: ((error: unknown) => void) | null = null;
  onClose: (() => void) | null = null;
  connect = vi.fn();
  close = vi.fn();

  send(text: string): void {
    this.sent.push(text);
  }

  receive(text: string): void {
    this.onMessage?.(text);
  }

  open(): void {
    this.onOpen?.();
  }

  lastSent(): Record<string, unknown> {
    return JSON.parse(this.sent[this.sent.length - 1]!) as Record<
      string,
      unknown
    >;
  }
}

describe("buildSceneHint", () => {
  it("construit la carte combinée fond + texte, fond d'abord", () => {
    const hint = buildSceneHint({
      frameId: 42,
      viewport,
      changed: [{ x: 248, y: 256, width: 560, height: 120, cls: "text" }],
      cut: false,
    });
    expect(hint).toEqual({
      frame_id: 42,
      regions: [
        {
          top: 0,
          bottom: 720,
          left: 0,
          right: 1280,
          class: "background",
          priority: -0.1,
        },
        {
          top: 256,
          bottom: 376,
          left: 248,
          right: 808,
          class: "text",
          priority: 0.1,
        },
      ],
      cut: false,
      complexity: (560 * 120) / (1280 * 720),
    });
  });

  it("refuse frameId non entier, négatif ou viewport trop petit", () => {
    const base = {
      viewport,
      changed: [{ x: 0, y: 0, width: 100, height: 100 }],
      cut: false,
    };
    expect(buildSceneHint({ ...base, frameId: 1.5 })).toBeNull();
    expect(buildSceneHint({ ...base, frameId: -1 })).toBeNull();
    expect(
      buildSceneHint({
        ...base,
        frameId: 1,
        viewport: { width: 10, height: 10 },
      }),
    ).toBeNull();
    expect(
      buildSceneHint({
        ...base,
        frameId: 1,
        viewport: { width: Number.NaN, height: 720 },
      }),
    ).toBeNull();
  });

  it("abandonne les rects < 16 px et les priorités NaN, clamp à ±0,3", () => {
    const hint = buildSceneHint({
      frameId: 7,
      viewport,
      changed: [
        { x: 0, y: 0, width: 10, height: 100 }, // trop étroit
        { x: 200, y: 0, width: 100, height: 10 }, // trop court
        { x: 0, y: 0, width: 100, height: 100, priority: Number.NaN },
        { x: 100, y: 100, width: 200, height: 200, priority: 0.9 },
        { x: 400, y: 400, width: 200, height: 200, priority: -0.8 },
        { x: Number.NaN, y: 0, width: 100, height: 100 },
      ],
      cut: true,
    });
    expect(hint?.regions).toEqual([
      {
        top: 0,
        bottom: 720,
        left: 0,
        right: 1280,
        class: "background",
        priority: -0.1,
      },
      {
        top: 100,
        bottom: 300,
        left: 100,
        right: 300,
        class: "",
        priority: 0.3,
      },
      {
        top: 400,
        bottom: 600,
        left: 400,
        right: 600,
        class: "",
        priority: -0.3,
      },
    ]);
    expect(hint?.cut).toBe(true);
  });

  it("clamp les rects au viewport et garde les 15 plus grands", () => {
    const changed = Array.from({ length: 20 }, (_, i) => ({
      x: 0,
      y: 0,
      width: 1280 - i,
      height: 720,
    }));
    const hint = buildSceneHint({ frameId: 1, viewport, changed, cut: false });
    // Fond + 15 changées = 16 régions max.
    expect(hint?.regions).toHaveLength(16);
    expect(hint?.regions[0]?.class).toBe("background");
    expect(hint?.complexity).toBeLessThanOrEqual(1);
    expect(hint?.complexity).toBeGreaterThan(0);
  });

  it("sans rect changé : fond seul, complexité 0", () => {
    const hint = buildSceneHint({
      frameId: 1,
      viewport,
      changed: [],
      cut: false,
    });
    expect(hint?.regions).toHaveLength(1);
    expect(hint?.complexity).toBe(0);
  });

  it("sans fond et sans rect : null", () => {
    expect(
      buildSceneHint({
        frameId: 1,
        viewport,
        changed: [],
        cut: false,
        includeBackground: false,
      }),
    ).toBeNull();
  });
});

describe("SceneHintsEmitter", () => {
  it("exige une URL et un heartbeat positif", () => {
    expect(() => new SceneHintsEmitter({ url: "" })).toThrow(
      "SCENE_HINTS_URL_REQUIRED",
    );
    expect(
      () =>
        new SceneHintsEmitter({ url: "ws://127.0.0.1:4455", heartbeatMs: 0 }),
    ).toThrow("SCENE_HINTS_HEARTBEAT_INVALID");
  });

  it("identifie sans auth puis envoie SetSceneHints (op 9)", () => {
    const transport = new FakeTransport();
    const emitter = new SceneHintsEmitter({
      url: "ws://127.0.0.1:4455",
      transport,
      heartbeatMs: 60000,
    });
    emitter.start();
    expect(transport.connect).toHaveBeenCalledWith("ws://127.0.0.1:4455");
    transport.open();
    transport.receive(JSON.stringify({ op: 0, d: {} }));
    expect(JSON.parse(transport.sent[0]!)).toEqual({
      op: 1,
      d: { rpcVersion: 1 },
    });
    transport.receive(JSON.stringify({ op: 2, d: {} }));
    expect(emitter.connected).toBe(true);
    emitter.emitChange({
      frameId: 9,
      viewport,
      changed: [{ x: 248, y: 256, width: 560, height: 120, cls: "text" }],
      cut: false,
    });
    const request = transport.lastSent();
    expect(request.op).toBe(9);
    const data = request.d as Record<string, unknown>;
    expect(data.vendorName).toBe("pulsar");
    expect(data.requestType).toBe("SetSceneHints");
    expect(data.requestData).toEqual(
      buildSceneHint({
        frameId: 9,
        viewport,
        changed: [{ x: 248, y: 256, width: 560, height: 120, cls: "text" }],
        cut: false,
      }),
    );
    emitter.stop();
    expect(transport.close).toHaveBeenCalled();
  });

  it("authentifie en v5 quand Pulsar envoie challenge + salt", async () => {
    const transport = new FakeTransport();
    const hasher = vi.fn(async (value: string) => `hash(${value})`);
    const emitter = new SceneHintsEmitter({
      url: "ws://127.0.0.1:4455",
      password: "secret",
      transport,
      hasher,
      heartbeatMs: 60000,
    });
    emitter.start();
    transport.open();
    transport.receive(
      JSON.stringify({
        op: 0,
        d: { authentication: { challenge: "c", salt: "s" } },
      }),
    );
    await vi.waitFor(() => expect(transport.sent.length).toBe(1));
    expect(hasher).toHaveBeenNthCalledWith(1, "secrets");
    expect(hasher).toHaveBeenNthCalledWith(2, "hash(secrets)c");
    expect(JSON.parse(transport.sent[0]!)).toEqual({
      op: 1,
      d: { rpcVersion: 1, authentication: "hash(hash(secrets)c)" },
    });
    emitter.stop();
  });

  it("signale l'absence de mot de passe quand l'auth est exigée", async () => {
    const errors: unknown[] = [];
    const transport = new FakeTransport();
    const emitter = new SceneHintsEmitter({
      url: "ws://127.0.0.1:4455",
      transport,
      onError: (error) => errors.push(error),
      heartbeatMs: 60000,
    });
    emitter.start();
    transport.open();
    transport.receive(
      JSON.stringify({
        op: 0,
        d: { authentication: { challenge: "c", salt: "s" } },
      }),
    );
    await vi.waitFor(() => expect(errors).toHaveLength(1));
    expect(String(errors[0])).toContain(
      "SCENE_HINTS_AUTH_REQUIRED_NO_PASSWORD",
    );
    emitter.stop();
  });

  it("fail-open : hint invalide, message malformé et refus Pulsar ne lèvent pas", async () => {
    const errors: unknown[] = [];
    const transport = new FakeTransport();
    const emitter = new SceneHintsEmitter({
      url: "ws://127.0.0.1:4455",
      transport,
      onError: (error) => errors.push(error),
      heartbeatMs: 60000,
    });
    emitter.start();
    transport.open();
    transport.receive("ceci n'est pas du json");
    transport.receive(JSON.stringify({ op: 0, d: {} }));
    transport.receive(JSON.stringify({ op: 2, d: {} }));
    expect(() =>
      emitter.emitChange({
        frameId: -3,
        viewport,
        changed: [],
        cut: false,
      }),
    ).not.toThrow();
    expect(emitter.currentHintForTest()).toBeNull();
    emitter.emitChange({
      frameId: 1,
      viewport,
      changed: [],
      cut: false,
    });
    transport.receive(
      JSON.stringify({
        op: 10,
        d: {
          requestStatus: {
            result: false,
            code: 400,
            comment: "regions empty",
          },
        },
      }),
    );
    await vi.waitFor(() => expect(errors).toHaveLength(1));
    expect(String(errors[0])).toContain("SCENE_HINTS_REJECTED");
    emitter.stop();
  });

  it("ignore emitChange après stop et double start", () => {
    const transport = new FakeTransport();
    const emitter = new SceneHintsEmitter({
      url: "ws://127.0.0.1:4455",
      transport,
      heartbeatMs: 60000,
    });
    emitter.start();
    emitter.start();
    expect(transport.connect).toHaveBeenCalledTimes(1);
    emitter.stop();
    emitter.stop();
    expect(() =>
      emitter.emitChange({ frameId: 1, viewport, changed: [], cut: false }),
    ).not.toThrow();
    expect(transport.sent).toHaveLength(0);
  });

  it("ne régresse jamais : frame_id effectif monotone après resync LSDP", () => {
    const transport = new FakeTransport();
    const emitter = new SceneHintsEmitter({
      url: "ws://127.0.0.1:4455",
      transport,
      heartbeatMs: 60000,
    });
    emitter.start();
    transport.open();
    transport.receive(JSON.stringify({ op: 0, d: {} }));
    transport.receive(JSON.stringify({ op: 2, d: {} }));
    const change = (frameId: number) => ({
      frameId,
      viewport,
      changed: [],
      cut: false,
    });
    emitter.emitChange(change(10));
    expect(
      (transport.lastSent().d as Record<string, unknown>).requestData as Record<
        string,
        unknown
      >,
    ).toMatchObject({ frame_id: 10 });
    // La séquence LSDP repart de zéro après resync : l'émetteur avance
    // quand même (11), sinon Pulsar rejetterait chaque hint.
    emitter.emitChange(change(3));
    expect(
      (transport.lastSent().d as Record<string, unknown>).requestData as Record<
        string,
        unknown
      >,
    ).toMatchObject({ frame_id: 11 });
    emitter.emitChange(change(20));
    expect(
      (transport.lastSent().d as Record<string, unknown>).requestData as Record<
        string,
        unknown
      >,
    ).toMatchObject({ frame_id: 20 });
    emitter.stop();
  });

  it("met en file le hint avant Identified et l'envoie à l'arrivée de op 2", () => {
    const transport = new FakeTransport();
    const emitter = new SceneHintsEmitter({
      url: "ws://127.0.0.1:4455",
      transport,
      heartbeatMs: 60000,
    });
    emitter.start();
    transport.open();
    emitter.emitChange({ frameId: 5, viewport, changed: [], cut: false });
    expect(transport.sent).toHaveLength(0);
    transport.receive(JSON.stringify({ op: 0, d: {} }));
    transport.receive(JSON.stringify({ op: 2, d: {} }));
    expect(transport.sent).toHaveLength(2);
    expect(JSON.parse(transport.sent[1]!)).toMatchObject({ op: 9 });
    emitter.stop();
  });

  it("absorbe connect/close qui lèvent et relaie onError/onClose", () => {
    const errors: unknown[] = [];
    const transport = new FakeTransport();
    transport.connect = vi.fn(() => {
      throw new Error("CONNECT_FAIL");
    });
    transport.close = vi.fn(() => {
      throw new Error("CLOSE_FAIL");
    });
    const emitter = new SceneHintsEmitter({
      url: "ws://127.0.0.1:4455",
      transport,
      onError: (error) => errors.push(error),
      heartbeatMs: 60000,
    });
    expect(() => emitter.start()).not.toThrow();
    expect(String(errors[0])).toContain("CONNECT_FAIL");
    transport.connect = vi.fn();
    emitter.start();
    transport.onError?.(new Error("SOCKET_FAIL"));
    expect(String(errors[1])).toContain("SOCKET_FAIL");
    transport.onClose?.();
    expect(emitter.connected).toBe(false);
    expect(() => emitter.stop()).not.toThrow();
    expect(String(errors[2])).toContain("CLOSE_FAIL");
  });

  it("ignore le second Hello pendant une identification en cours", async () => {
    let resolveHasher: (value: string) => void = () => {};
    const gate = new Promise<string>((resolve) => {
      resolveHasher = resolve;
    });
    const hasher = vi.fn(() => gate);
    const transport = new FakeTransport();
    const emitter = new SceneHintsEmitter({
      url: "ws://127.0.0.1:4455",
      password: "secret",
      transport,
      hasher,
      heartbeatMs: 60000,
    });
    emitter.start();
    transport.open();
    const hello = JSON.stringify({
      op: 0,
      d: { authentication: { challenge: "c", salt: "s" } },
    });
    transport.receive(hello);
    transport.receive(hello);
    expect(hasher).toHaveBeenCalledTimes(1);
    resolveHasher("hash(secrets)");
    await vi.waitFor(() => expect(transport.sent.length).toBe(1));
    emitter.stop();
  });

  it("ignore une réponse vendor acceptée et un onError qui lève", async () => {
    const transport = new FakeTransport();
    const emitter = new SceneHintsEmitter({
      url: "ws://127.0.0.1:4455",
      transport,
      onError: () => {
        throw new Error("REPORTER_FAIL");
      },
      heartbeatMs: 60000,
    });
    emitter.start();
    transport.open();
    transport.receive(JSON.stringify({ op: 0, d: {} }));
    transport.receive(JSON.stringify({ op: 2, d: {} }));
    emitter.emitChange({ frameId: 1, viewport, changed: [], cut: false });
    expect(() =>
      transport.receive(
        JSON.stringify({ op: 10, d: { requestStatus: { result: true } } }),
      ),
    ).not.toThrow();
    expect(() =>
      transport.receive(JSON.stringify({ op: 10, d: {} })),
    ).not.toThrow();
    emitter.stop();
  });

  it("utilise les défauts constructeur et absorbe les erreurs sans onError", () => {
    const transport = new FakeTransport();
    transport.connect = vi.fn(() => {
      throw new Error("CONNECT_FAIL");
    });
    // Ni mot de passe, ni heartbeat, ni onError : les défauts
    // s'appliquent ("" / 250 ms / noop) et l'erreur de connexion est
    // absorbée par le onError par défaut.
    const emitter = new SceneHintsEmitter({
      url: "ws://127.0.0.1:4455",
      transport,
    });
    expect(() => emitter.start()).not.toThrow();
    expect(emitter.connected).toBe(false);
    emitter.stop();
  });

  it("ré-émet le hint vivant à chaque battement", () => {
    vi.useFakeTimers();
    try {
      const transport = new FakeTransport();
      const emitter = new SceneHintsEmitter({
        url: "ws://127.0.0.1:4455",
        transport,
        heartbeatMs: 10,
      });
      emitter.start();
      transport.open();
      transport.receive(JSON.stringify({ op: 0, d: {} }));
      transport.receive(JSON.stringify({ op: 2, d: {} }));
      emitter.emitChange({ frameId: 1, viewport, changed: [], cut: false });
      const vendorRequests = () =>
        transport.sent.filter(
          (text) => (JSON.parse(text) as { op?: number }).op === 9,
        );
      expect(vendorRequests()).toHaveLength(1);
      vi.advanceTimersByTime(25);
      expect(vendorRequests()).toHaveLength(3);
      emitter.stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it("n'émet rien quand le hint construit est null", () => {
    const transport = new FakeTransport();
    const emitter = new SceneHintsEmitter({
      url: "ws://127.0.0.1:4455",
      transport,
      heartbeatMs: 60000,
    });
    emitter.start();
    transport.open();
    transport.receive(JSON.stringify({ op: 0, d: {} }));
    transport.receive(JSON.stringify({ op: 2, d: {} }));
    const vendorRequests = () =>
      transport.sent.filter(
        (text) => (JSON.parse(text) as { op?: number }).op === 9,
      );
    // Tous les rects abandonnés + pas de fond : buildSceneHint → null.
    emitter.emitChange({
      frameId: 5,
      viewport,
      changed: [{ x: 0, y: 0, width: 100, height: 10 }],
      cut: false,
      includeBackground: false,
    });
    expect(emitter.currentHintForTest()).toBeNull();
    expect(vendorRequests()).toHaveLength(0);
    // Le frame_id suivant repart normalement.
    emitter.emitChange({ frameId: 6, viewport, changed: [], cut: false });
    expect(vendorRequests()).toHaveLength(1);
    emitter.stop();
  });

  it("rapporte sans lever quand la construction du hint lève", () => {
    const errors: unknown[] = [];
    const transport = new FakeTransport();
    const emitter = new SceneHintsEmitter({
      url: "ws://127.0.0.1:4455",
      transport,
      onError: (error) => errors.push(error),
      heartbeatMs: 60000,
    });
    emitter.start();
    transport.open();
    transport.receive(JSON.stringify({ op: 0, d: {} }));
    transport.receive(JSON.stringify({ op: 2, d: {} }));
    expect(() =>
      emitter.emitChange({
        frameId: 1,
        viewport,
        changed: null as unknown as never[],
        cut: false,
      }),
    ).not.toThrow();
    expect(errors).toHaveLength(1);
    expect(
      transport.sent.filter(
        (text) => (JSON.parse(text) as { op?: number }).op === 9,
      ),
    ).toHaveLength(0);
    emitter.stop();
  });

  it("ignore un open tardif après stop", () => {
    const transport = new FakeTransport();
    const emitter = new SceneHintsEmitter({
      url: "ws://127.0.0.1:4455",
      transport,
      heartbeatMs: 60000,
    });
    emitter.start();
    emitter.stop();
    transport.open();
    expect(emitter.connected).toBe(false);
    expect(() =>
      emitter.emitChange({ frameId: 1, viewport, changed: [], cut: false }),
    ).not.toThrow();
    expect(transport.sent).toHaveLength(0);
  });

  it("ignore un close déjà fermé", () => {
    const transport = new FakeTransport();
    const emitter = new SceneHintsEmitter({
      url: "ws://127.0.0.1:4455",
      transport,
      heartbeatMs: 60000,
    });
    emitter.start();
    transport.open();
    transport.receive(JSON.stringify({ op: 0, d: {} }));
    transport.receive(JSON.stringify({ op: 2, d: {} }));
    expect(emitter.connected).toBe(true);
    emitter.stop();
    transport.onClose?.();
    expect(emitter.connected).toBe(false);
  });

  it("rapporte sans lever quand l'envoi lève", () => {
    const errors: unknown[] = [];
    const transport = new FakeTransport();
    const emitter = new SceneHintsEmitter({
      url: "ws://127.0.0.1:4455",
      transport,
      onError: (error) => errors.push(error),
      heartbeatMs: 60000,
    });
    emitter.start();
    transport.open();
    transport.receive(JSON.stringify({ op: 0, d: {} }));
    transport.receive(JSON.stringify({ op: 2, d: {} }));
    transport.send = () => {
      throw new Error("SEND_FAIL");
    };
    expect(() =>
      emitter.emitChange({ frameId: 1, viewport, changed: [], cut: false }),
    ).not.toThrow();
    expect(errors).toHaveLength(1);
    expect(String(errors[0])).toContain("SEND_FAIL");
    emitter.stop();
  });

  it("ignore les op inconnues et signale un refus sans code ni commentaire", async () => {
    const errors: unknown[] = [];
    const transport = new FakeTransport();
    const emitter = new SceneHintsEmitter({
      url: "ws://127.0.0.1:4455",
      transport,
      onError: (error) => errors.push(error),
      heartbeatMs: 60000,
    });
    emitter.start();
    transport.open();
    transport.receive(JSON.stringify({ op: 0, d: {} }));
    transport.receive(JSON.stringify({ op: 2, d: {} }));
    expect(() =>
      transport.receive(JSON.stringify({ op: 7, d: {} })),
    ).not.toThrow();
    expect(errors).toHaveLength(0);
    emitter.emitChange({ frameId: 1, viewport, changed: [], cut: false });
    transport.receive(
      JSON.stringify({ op: 10, d: { requestStatus: { result: false } } }),
    );
    await vi.waitFor(() => expect(errors).toHaveLength(1));
    expect(String(errors[0])).toContain("SCENE_HINTS_REJECTED code=?");
    emitter.stop();
  });
});

describe("webCryptoSha256Base64", () => {
  it("calcule base64(sha256('abc'))", async () => {
    await expect(webCryptoSha256Base64("abc")).resolves.toBe(
      "ungWv48Bz+pBQUDeXa4iI7ADYaOWF3qctBD/YfIAFa0=",
    );
  });

  it("échoue proprement sans WebCrypto", async () => {
    const cryptoBefore = globalThis.crypto;
    Object.defineProperty(globalThis, "crypto", {
      value: {},
      configurable: true,
    });
    await expect(webCryptoSha256Base64("abc")).rejects.toThrow(
      "SCENE_HINTS_NO_WEBCRYPTO",
    );
    Object.defineProperty(globalThis, "crypto", {
      value: cryptoBefore,
      configurable: true,
    });
  });
});

describe("BrowserWebSocketTransport", () => {
  it("connecte, envoie, relaie les événements et ferme", () => {
    const listeners = new Map<string, Array<(event: unknown) => void>>();
    const instances: Array<Record<string, unknown>> = [];
    class FakeWebSocket {
      static OPEN = 1;
      readyState = 1;
      url: string;
      send = vi.fn();
      close = vi.fn();
      constructor(url: string) {
        this.url = url;
        instances.push(this as unknown as Record<string, unknown>);
      }
      addEventListener(type: string, fn: (event: unknown) => void): void {
        const list = listeners.get(type) ?? [];
        list.push(fn);
        listeners.set(type, list);
      }
    }
    const webSocketBefore = globalThis.WebSocket;
    Object.defineProperty(globalThis, "WebSocket", {
      value: FakeWebSocket,
      configurable: true,
    });
    try {
      const transport = new BrowserWebSocketTransport();
      const opened: unknown[] = [];
      const messages: unknown[] = [];
      const transportErrors: unknown[] = [];
      const closed: unknown[] = [];
      transport.onOpen = () => opened.push(true);
      transport.onMessage = (text) => messages.push(text);
      transport.onError = (error) => transportErrors.push(error);
      transport.onClose = () => closed.push(true);
      transport.connect("ws://127.0.0.1:4455");
      expect(instances[0]?.url).toBe("ws://127.0.0.1:4455");
      listeners.get("open")?.[0]?.({});
      expect(opened).toHaveLength(1);
      listeners.get("message")?.[0]?.({ data: '{"op":2}' });
      expect(messages).toEqual(['{"op":2}']);
      listeners.get("message")?.[0]?.({ data: new ArrayBuffer(0) });
      expect(messages).toHaveLength(1);
      const failure = new Error("WS_FAIL");
      listeners.get("error")?.[0]?.(failure);
      expect(transportErrors).toEqual([failure]);
      listeners.get("close")?.[0]?.({});
      expect(closed).toHaveLength(1);
      transport.send("hello");
      expect(
        (instances[0]?.send as ReturnType<typeof vi.fn>).mock.calls,
      ).toEqual([["hello"]]);
      transport.close();
      expect(
        (instances[0]?.close as ReturnType<typeof vi.fn>).mock.calls,
      ).toHaveLength(1);
      // Envoi après fermeture : socket null, rien ne se passe.
      transport.send("late");
      expect(
        (instances[0]?.send as ReturnType<typeof vi.fn>).mock.calls,
      ).toHaveLength(1);
    } finally {
      Object.defineProperty(globalThis, "WebSocket", {
        value: webSocketBefore,
        configurable: true,
      });
    }
  });
});
