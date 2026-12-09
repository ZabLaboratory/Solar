// Faux WebSocket obs-websocket v5 minimal pour les tests d'émission Solar
// (`pulsar:SetSceneHints`). Installe la classe sur `globalThis.WebSocket`
// avant de construire le runtime ; chaque instance enregistre ses envois
// et rejoue les événements côté serveur (open, Hello, Identified).
export class FakeObsWebSocket {
  static OPEN = 1;
  static readonly instances: FakeObsWebSocket[] = [];
  readonly url: string;
  readyState = 1;
  sent: string[] = [];
  closed = 0;
  private listeners = new Map<string, Array<(event: unknown) => void>>();

  constructor(url: string) {
    this.url = url;
    FakeObsWebSocket.instances.push(this);
  }

  addEventListener(type: string, listener: (event: unknown) => void): void {
    const list = this.listeners.get(type) ?? [];
    list.push(listener);
    this.listeners.set(type, list);
  }

  send(text: string): void {
    this.sent.push(text);
  }

  close(): void {
    this.closed += 1;
  }

  open(): void {
    this.listeners.get("open")?.forEach((listener) => listener({}));
  }

  hello(authentication?: { challenge: string; salt: string }): void {
    const payload = JSON.stringify({
      op: 0,
      d: authentication ? { authentication } : {},
    });
    this.listeners
      .get("message")
      ?.forEach((listener) => listener({ data: payload }));
  }

  identified(): void {
    const payload = JSON.stringify({ op: 2, d: {} });
    this.listeners
      .get("message")
      ?.forEach((listener) => listener({ data: payload }));
  }

  lastSent(): Record<string, unknown> {
    return JSON.parse(this.sent[this.sent.length - 1]!) as Record<
      string,
      unknown
    >;
  }

  vendorRequests(): Array<Record<string, unknown>> {
    return this.sent
      .map((text) => JSON.parse(text) as Record<string, unknown>)
      .filter((message) => message.op === 9);
  }

  static reset(): void {
    FakeObsWebSocket.instances.length = 0;
  }
}

/** WebSocket dont le constructeur lève (panne de connexion). */
export class ThrowingObsWebSocket extends FakeObsWebSocket {
  constructor(url: string) {
    super(url);
    throw new Error("CONNECT_FAIL");
  }
}

/** WebSocket dont le constructeur lève une valeur non-Error. */
export class ThrowingStringObsWebSocket extends FakeObsWebSocket {
  constructor(url: string) {
    super(url);
    throw "BOOM_STRING";
  }
}

export function installFakeObsWebSocket(
  implementation: typeof FakeObsWebSocket = FakeObsWebSocket,
): () => void {
  const previous = globalThis.WebSocket;
  Object.defineProperty(globalThis, "WebSocket", {
    value: implementation,
    configurable: true,
  });
  return () => {
    Object.defineProperty(globalThis, "WebSocket", {
      value: previous,
      configurable: true,
    });
    FakeObsWebSocket.reset();
  };
}
