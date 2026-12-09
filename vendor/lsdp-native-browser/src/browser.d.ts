export interface IncomingContext {
  metadata: { profile?: string; target?: string };
  signal: AbortSignal;
}
export class BrowserLSDP {
  constructor(url: string, options?: {
    authToken?: string;
    onTransaction?: (value: unknown, context: IncomingContext) => Promise<unknown>;
    onIncomingFailed?: (context: IncomingContext, error: Error) => void;
    onClose?: (error: Error) => void;
  });
  readonly options: {
    onTransaction?: (value: unknown, context: IncomingContext) => Promise<unknown>;
    onIncomingFailed?: (context: IncomingContext, error: Error) => void;
    onClose?: (error: Error) => void;
  };
  /**
   * Wire name negotiated in the server HELLO (`WIRE` or `WIRE_V2`).
   * Optional: worker-based peers (`NativeWorkerClient`) speak the same
   * protocol but do not expose the negotiated name.
   */
  wire?: string;
  readonly ready: Promise<void>;
  transaction(value: unknown, options?: { signal?: AbortSignal }): Promise<unknown>;
  close(): void;
}
