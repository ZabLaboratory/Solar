import { vi } from "vitest";
import type { VisionPresenterMessage } from "../../src/engine/vision-contracts";

export const fake = vi.hoisted(() => ({
  heldTypes: new Set<string>(),
  held: [] as Array<{ type: string; deliver: () => void }>,
  listeners: [] as Array<
    ((event: { data: VisionPresenterMessage }) => void) | null
  >,
  created: 0,
  terminated: 0,
  failTerminate: false,
  failInitEmpty: 0,
  silentInitEmpty: 0,
  failPreloadFonts: 0,
  failLoads: 0,
  requests: [] as string[],
  sent: [] as Record<string, unknown>[],
  composition: null as unknown,
  canvasSizeOverride: null as [number, number] | null,
  refuseNativeMode: false,
}));

vi.mock("http://localhost:3000/vision/ui/mainpresenter.mjs", () => ({
  createMainThreadPresenter: (canvas: HTMLCanvasElement) => {
    fake.created++;
    let engineReady = false;
    let nativeComposition = false;
    let listener: ((event: { data: VisionPresenterMessage }) => void) | null =
      null;
    return {
      addEventListener: (_type: string, next: typeof listener) => {
        listener = next;
        fake.listeners.push(next);
      },
      postMessage: (request: Record<string, unknown>) => {
        canvas.width = 1920;
        canvas.height = 1080;
        const type = String(request.type);
        if (type === "native-composition-mode")
          nativeComposition = request.enabled === true;
        const composition = fake.composition as {
          canvasSize?: number[];
        } | null;
        if (nativeComposition && composition?.canvasSize) {
          canvas.width = composition.canvasSize[0]!;
          canvas.height = composition.canvasSize[1]!;
        }
        if (fake.canvasSizeOverride) {
          [canvas.width, canvas.height] = fake.canvasSizeOverride;
        }
        fake.requests.push(type);
        fake.sent.push(request);
        const rejectInitEmpty = type === "init-empty" && fake.failInitEmpty > 0;
        if (rejectInitEmpty) fake.failInitEmpty--;
        const silenceInitEmpty =
          type === "init-empty" && fake.silentInitEmpty > 0;
        if (silenceInitEmpty) fake.silentInitEmpty--;
        const rejectPreload =
          type === "preload-fonts" && fake.failPreloadFonts > 0;
        if (rejectPreload) fake.failPreloadFonts--;
        const rejectLoad = type === "load" && fake.failLoads > 0;
        if (rejectLoad) fake.failLoads--;
        const deliver = (): void => {
          if (type === "init-empty" && !rejectInitEmpty) engineReady = true;
          listener?.({
            data:
              rejectInitEmpty ||
              rejectPreload ||
              rejectLoad ||
              (type === "preload-fonts" && !engineReady)
                ? {
                    type: "error",
                    seq: request.seq as number,
                    phase: type,
                    message: rejectInitEmpty
                      ? "empty engine initialization failed"
                      : rejectPreload
                        ? "font admission failed"
                        : type === "preload-fonts"
                          ? "The Rust GPU engine is not ready."
                          : "Malformed Repeat key.",
                  }
                : {
                    type:
                      type === "init-empty"
                        ? "engine-ready"
                        : type === "native-composition-mode"
                          ? "native-composition-mode-set"
                          : "frame-submitted",
                    seq: request.seq as number,
                    ...(type === "native-composition-mode"
                      ? {
                          enabled: fake.refuseNativeMode
                            ? false
                            : nativeComposition,
                        }
                      : {}),
                    ...(nativeComposition && type !== "native-composition-mode"
                      ? { composition: fake.composition }
                      : {}),
                    timing: { gpuSubmitCallMs: 2.5 },
                  },
          });
        };
        if (fake.heldTypes.has(type)) fake.held.push({ type, deliver });
        else if (!silenceInitEmpty) queueMicrotask(deliver);
      },
      flush: async () => {},
      terminate: () => {
        fake.terminated++;
        if (fake.failTerminate) throw new Error("presenter termination failed");
      },
    };
  },
}));
