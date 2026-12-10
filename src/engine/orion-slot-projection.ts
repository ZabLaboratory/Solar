/**
 * `__cam.slots.*` projection out of `orion/state` (option A, Orion ADR 020 §4).
 *
 * Orion publishes the stream-level slot bindings on the 2.0 wire into
 * `orion/state`, under the same leaf names as the 1.1 mirror
 * (`__cam.slots.<slot_ref>` → peer label, `null` on clear). Solar used to
 * read those leaves only from the scene document's `defaults`
 * (`readReservedPeerLeaves`, projected by `NativeLsdpRuntime.reserved()`)
 * — which is exactly the 1.1 path that retires with the mirror. This module
 * is the 2.0 read side: pure extraction from an `orion/state` snapshot or
 * from one `lsdp.apply/1` operation, with no I/O and no guessing.
 *
 * Snapshot semantics (same as `ReservedCamLeaves`): the returned map is the
 * whole current assignment — a slot ABSENT from the map is UNBOUND and the
 * host releases it (`assign(slotRef, null)`), so a `meet.peer` node falls
 * back to its placeholder. Deltas use `null` for a clear; the caller merges
 * them into its current map and re-emits the snapshot.
 *
 * Fail-closed rules: a `slotRef` must be non-empty, ≤ 128 chars, with no
 * `/` (it rides a single JSON-pointer segment) and no `~` (pointer-escape
 * hazard). A value must be a non-empty string (assign) or `null` (clear);
 * anything else (number, object, empty string) is ignored, never coerced.
 */

export const CAM_SLOTS_PREFIX = "__cam.slots.";

export type SlotDelta = Record<string, string | null>;

export function isValidSlotRef(ref: string): boolean {
  return (
    ref.length >= 1 &&
    ref.length <= 128 &&
    !ref.includes("/") &&
    !ref.includes("~")
  );
}

function unescapePointerSegment(segment: string): string {
  return segment.replace(/~1/g, "/").replace(/~0/g, "~");
}

/** One leaf value → label, `null` (clear), or `undefined` (ignore). */
function leafValue(value: unknown): string | null | undefined {
  if (value === null) return null;
  if (typeof value === "string" && value !== "") return value;
  return undefined;
}

/**
 * Extract the slot leaves of a whole `orion/state` snapshot. Top-level
 * keys only: the sink writes the leaves at the state root, next to
 * `scene_control`.
 */
export function extractSlotsFromState(state: unknown): SlotDelta {
  const out: SlotDelta = {};
  if (!state || typeof state !== "object" || Array.isArray(state)) return out;
  for (const [key, value] of Object.entries(state as Record<string, unknown>)) {
    if (!key.startsWith(CAM_SLOTS_PREFIX)) continue;
    const ref = key.slice(CAM_SLOTS_PREFIX.length);
    if (!isValidSlotRef(ref)) continue;
    const leaf = leafValue(value);
    if (leaf !== undefined) out[ref] = leaf;
  }
  return out;
}

/**
 * Extract the slot leaves of one `lsdp.apply/1` operation. Handles the
 * mechanism ADR 020 §4 specifies — `add`/`replace` on
 * `/__cam.slots.<slot_ref>` — plus a whole-subtree `add`/`replace` on
 * `/__cam.slots` (object value) and a whole-state replace on `/` (object
 * value carrying slot keys). `remove` carries no value and is ignored: a
 * clear is expressed as `null`, never as a removal.
 */
export function extractSlotsFromOp(
  op:
    | {
        op?: string;
        path?: string;
        value?: unknown;
      }
    | null
    | undefined,
): SlotDelta {
  if (!op || typeof op.path !== "string") return {};
  if (op.op !== "add" && op.op !== "replace") return {};
  const path = op.path;
  if (path === "/" || path === "") {
    return extractSlotsFromState(op.value);
  }
  if (path === "/__cam.slots" || path === "/__cam.slots/") {
    if (!op.value || typeof op.value !== "object" || Array.isArray(op.value))
      return {};
    const out: SlotDelta = {};
    for (const [ref, value] of Object.entries(
      op.value as Record<string, unknown>,
    )) {
      if (!isValidSlotRef(ref)) continue;
      const leaf = leafValue(value);
      if (leaf !== undefined) out[ref] = leaf;
    }
    return out;
  }
  const prefix = "/__cam.slots.";
  if (!path.startsWith(prefix)) return {};
  const rest = path.slice(prefix.length);
  if (rest === "" || rest.includes("/")) return {};
  const ref = unescapePointerSegment(rest);
  if (!isValidSlotRef(ref)) return {};
  const leaf = leafValue(op.value);
  if (leaf === undefined) return {};
  return { [ref]: leaf };
}

/** Merge a delta into the current snapshot map. `null` releases the slot. */
export function applySlotDelta(
  current: Record<string, string>,
  delta: SlotDelta,
): Record<string, string> {
  const next = { ...current };
  for (const [ref, value] of Object.entries(delta)) {
    if (value === null) delete next[ref];
    else next[ref] = value;
  }
  return next;
}

export function slotsEqual(
  a: Record<string, string>,
  b: Record<string, string>,
): boolean {
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  return keysA.every((key) => a[key] === b[key]);
}
