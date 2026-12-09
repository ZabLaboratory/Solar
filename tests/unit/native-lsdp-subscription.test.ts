// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { readNativeSubscription } from "../../src/engine/native-lsdp-subscription";

function codedError(code: string): Error & { code: string } {
  const error = new Error(code) as Error & { code: string };
  error.code = code;
  return error;
}

function setup(behavior: {
  subscribe?: (request: Record<string, unknown>) => unknown;
  reads?: number;
}) {
  const transactions: Record<string, unknown>[] = [];
  let snapshot: {
    resolve: () => void;
    reject: (error: unknown) => void;
  } | null = null;
  let reads = 0;
  const peer = {
    async transaction(value: unknown): Promise<unknown> {
      const request = value as Record<string, unknown>;
      transactions.push(request);
      if (request.kind === "state.read") {
        reads++;
        queueMicrotask(() => snapshot?.resolve());
        return {};
      }
      if (request.kind === "subscribe") {
        if (behavior.subscribe) return behavior.subscribe(request);
        return { status: "subscribed" };
      }
      throw new Error(`unexpected ${JSON.stringify(request)}`);
    },
  };
  const hash = vi.fn(() => "tree-sha256:" + "a".repeat(64));
  const pending = (next: {
    resolve: () => void;
    reject: (error: unknown) => void;
  }): void => {
    snapshot = next;
  };
  const signal = new AbortController().signal;
  return { peer, transactions, hash, pending, signal, readCount: () => reads };
}

describe("readNativeSubscription resume (D-2)", () => {
  it("replays from since_sequence without a fresh snapshot", async () => {
    const { peer, transactions, hash, pending, signal, readCount } = setup({});
    await readNativeSubscription(
      peer as never,
      "scene",
      signal,
      hash,
      pending,
      {
        sinceSequence: 7,
      },
    );
    expect(readCount()).toBe(0);
    expect(transactions).toHaveLength(1);
    expect(transactions[0]).toEqual({
      kind: "subscribe",
      target: "scene",
      stateHash: "tree-sha256:" + "a".repeat(64),
      since_sequence: 7,
    });
  });

  it("falls back to a full snapshot on VERSION_GAP", async () => {
    let subscribes = 0;
    const { peer, transactions, hash, pending, signal, readCount } = setup({
      subscribe: (_request) => {
        subscribes++;
        if (subscribes === 1) throw codedError("VERSION_GAP");
        return { status: "subscribed" };
      },
    });
    await readNativeSubscription(
      peer as never,
      "scene",
      signal,
      hash,
      pending,
      {
        sinceSequence: 7,
      },
    );
    expect(readCount()).toBe(1);
    expect(transactions).toHaveLength(3);
    expect(transactions[0]).toMatchObject({ since_sequence: 7 });
    expect(transactions[2]).toEqual({
      kind: "subscribe",
      target: "scene",
      stateHash: "tree-sha256:" + "a".repeat(64),
    });
    expect(transactions[2]).not.toHaveProperty("since_sequence");
  });

  it("falls back when the server rejects the unknown field", async () => {
    let subscribes = 0;
    const { peer, transactions, hash, pending, signal, readCount } = setup({
      subscribe: (request) => {
        subscribes++;
        if ("since_sequence" in request) throw codedError("INVALID_REQUEST");
        return { status: "subscribed" };
      },
    });
    await readNativeSubscription(
      peer as never,
      "scene",
      signal,
      hash,
      pending,
      {
        sinceSequence: 3,
      },
    );
    expect(readCount()).toBe(1);
    expect(subscribes).toBe(2);
    expect(transactions.at(-1)).not.toHaveProperty("since_sequence");
  });

  it("skips the resume attempt without a snapshot or a sequence", async () => {
    const plain = setup({});
    await readNativeSubscription(
      plain.peer as never,
      "scene",
      plain.signal,
      plain.hash,
      plain.pending,
    );
    expect(plain.readCount()).toBe(1);
    expect(plain.transactions).toHaveLength(2);
    expect(plain.transactions[1]).not.toHaveProperty("since_sequence");

    const noHash = setup({});
    await readNativeSubscription(
      noHash.peer as never,
      "scene",
      noHash.signal,
      () => null,
      noHash.pending,
      { sinceSequence: 5 },
    );
    expect(noHash.readCount()).toBe(1);
    expect(noHash.transactions).toHaveLength(2);
  });

  it("keeps the BASE_MISMATCH retry on the snapshot path", async () => {
    let subscribes = 0;
    const { peer, transactions, hash, pending, signal, readCount } = setup({
      subscribe: () => {
        subscribes++;
        if (subscribes === 1) throw codedError("BASE_MISMATCH");
        return { status: "subscribed" };
      },
    });
    await readNativeSubscription(peer as never, "scene", signal, hash, pending);
    expect(readCount()).toBe(2);
    expect(subscribes).toBe(2);
    expect(transactions).toHaveLength(4);
  });
});
