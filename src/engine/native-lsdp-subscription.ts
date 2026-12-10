import type { BrowserLSDP } from "../../vendor/lsdp-native-browser/src/browser.js";

/**
 * Hash-pinned snapshot/subscribe handshake; only a verified admitted
 * snapshot supplies its hash.
 *
 * Resume (D-2): when the caller holds a verified snapshot (`hash()`
 * non-null) and the last applied `seq`, `sinceSequence` attempts a
 * replay first — the server replays the missed deltas onto the cached
 * state, no fresh snapshot is needed. The attempt is best-effort: ANY
 * failure (VERSION_GAP, unknown field on a server that does not accept
 * `since_sequence` yet, dropped connection) falls through to the full
 * snapshot path below. A `scene_changed` on the server side is answered
 * the same way (the server cannot replay across it).
 *
 * The flag that enables this on the caller side must stay OFF against a
 * server whose `subscribe` rejects unknown fields — the draft2 server
 * and the `lsdp-server-rust` branch both do (`exact()` in `host.rs`),
 * even though the branch already owns the replay buffer (`lsdp2.rs`).
 */
export async function readNativeSubscription(
  peer: BrowserLSDP,
  resource: string,
  signal: AbortSignal,
  hash: () => string | null,
  pending: (snapshot: {
    resolve: () => void;
    reject: (error: unknown) => void;
  }) => void,
  options?: { sinceSequence?: number },
): Promise<void> {
  const sinceSequence = options?.sinceSequence;
  const baseline = hash();
  if (
    sinceSequence !== undefined &&
    Number.isSafeInteger(sinceSequence) &&
    sinceSequence >= 0 &&
    baseline !== null
  ) {
    try {
      await peer.transaction(
        {
          kind: "subscribe",
          target: resource,
          stateHash: baseline,
          since_sequence: sinceSequence,
        },
        { signal },
      );
      return;
    } catch {
      // Best-effort resume: fall through to the full snapshot path.
      signal.throwIfAborted();
    }
  }
  for (let attempt = 0; attempt < 4; attempt++) {
    const ready = new Promise<void>((resolve, reject) =>
      pending({ resolve, reject }),
    );
    void ready.catch(() => {});
    await peer.transaction(
      { kind: "state.read", target: resource },
      { signal },
    );
    await ready;
    try {
      await peer.transaction(
        { kind: "subscribe", target: resource, stateHash: hash() },
        { signal },
      );
      return;
    } catch (error) {
      if (
        attempt === 3 ||
        !(error instanceof Error) ||
        !("code" in error) ||
        error.code !== "BASE_MISMATCH"
      )
        throw error;
      signal.throwIfAborted();
    }
  }
}
