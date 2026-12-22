import { afterEach, describe, expect, it, vi } from "vitest";
import {
  loadOpenCvFromUrl,
  resolveOpenCvModule,
} from "@/workers/opencvLoader";

describe("resolveOpenCvModule", () => {
  it("resolves Emscripten self-referential thenable without hanging and strips resolved.then", async () => {
    const MockMat = vi.fn();
    let thenCalls = 0;

    // Mimics @techstark/opencv-js where the resolved Module retains its own .then
    const emscriptenModule: Record<string, unknown> = {};
    emscriptenModule.Mat = MockMat;
    emscriptenModule.then = (onFulfilled: (value: unknown) => void) => {
      thenCalls += 1;
      // Calling onFulfilled with the same object that still has .then would
      // cause infinite Promise assimilation if .then is not deleted first.
      onFulfilled(emscriptenModule);
    };

    const rawThenable = {
      then(onFulfilled: (value: unknown) => void) {
        thenCalls += 1;
        queueMicrotask(() => onFulfilled(emscriptenModule));
      },
    };

    const resolved = await resolveOpenCvModule(rawThenable, 1_000);

    expect(resolved.Mat).toBe(MockMat);
    expect("then" in resolved).toBe(false);
    expect(thenCalls).toBe(1);
  });

  it("resolves immediately without calling .then when object already has Mat and .then", async () => {
    const MockMat = vi.fn();
    const thenSpy = vi.fn(() => {
      throw new Error("Should not call .then on an already-initialized module");
    });

    const alreadyInitialized = {
      Mat: MockMat,
      then: thenSpy,
    };

    const resolved = await resolveOpenCvModule(alreadyInitialized, 1_000);

    expect(resolved.Mat).toBe(MockMat);
    expect("then" in resolved).toBe(false);
    expect(thenSpy).not.toHaveBeenCalled();
  });

  it("invokes factory function with {} and strips .then from resolved Emscripten module", async () => {
    const MockMat = vi.fn();
    const selfThenableModule: Record<string, unknown> = {
      Mat: MockMat,
    };
    selfThenableModule.then = (cb: (val: unknown) => void) => {
      cb(selfThenableModule);
    };

    const factory = vi.fn((config: Record<string, unknown>) => {
      expect(config).toEqual({});
      return {
        then(onFulfilled: (val: unknown) => void) {
          queueMicrotask(() => onFulfilled(selfThenableModule));
        },
      };
    });

    const resolved = await resolveOpenCvModule(factory, 1_000);

    expect(factory).toHaveBeenCalledTimes(1);
    expect(resolved.Mat).toBe(MockMat);
    expect("then" in resolved).toBe(false);
  });

  it("waits for onRuntimeInitialized when Mat is not yet available", async () => {
    const MockMat = vi.fn();
    const rawCv: {
      Mat?: unknown;
      onRuntimeInitialized?: () => void;
    } = {
      onRuntimeInitialized: undefined,
    };

    const promise = resolveOpenCvModule(rawCv, 1_000);

    queueMicrotask(() => {
      rawCv.Mat = MockMat;
      rawCv.onRuntimeInitialized?.();
    });

    const resolved = await promise;
    expect(resolved.Mat).toBe(MockMat);
  });

  it("resolves immediately if Mat becomes available synchronously when attaching onRuntimeInitialized", async () => {
    const MockMat = vi.fn();
    let runtimeCallback: (() => void) | undefined;
    const rawCv: {
      Mat?: unknown;
      onRuntimeInitialized?: () => void;
    } = {};

    Object.defineProperty(rawCv, "onRuntimeInitialized", {
      enumerable: true,
      configurable: true,
      get() {
        return runtimeCallback;
      },
      set(cb: (() => void) | undefined) {
        runtimeCallback = cb;
        // Simulate runtime finishing synchronously right as the hook is attached
        rawCv.Mat = MockMat;
      },
    });

    const resolved = await resolveOpenCvModule(rawCv, 1_000);
    expect(resolved.Mat).toBe(MockMat);
  });

  it("rejects with a clear timeout error if thenable never settles", async () => {
    const hangingThenable = {
      then: () => {
        // Never resolves
      },
    };

    await expect(resolveOpenCvModule(hangingThenable, 25)).rejects.toThrow(
      /timed out/i,
    );
  });

  it("rejects with a clear timeout error if onRuntimeInitialized never fires", async () => {
    const hangingModule = {
      onRuntimeInitialized: undefined,
    };

    await expect(resolveOpenCvModule(hangingModule, 25)).rejects.toThrow(
      /timed out/i,
    );
  });

  it("propagates rejection from a rejecting thenable", async () => {
    const failingThenable = {
      then: (_onFulfilled: unknown, onRejected: (err: unknown) => void) => {
        queueMicrotask(() => onRejected(new Error("WASM instantiate failed")));
      },
    };

    await expect(resolveOpenCvModule(failingThenable, 1_000)).rejects.toThrow(
      "WASM instantiate failed",
    );
  });
});

describe("loadOpenCvFromUrl", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("fetches and evaluates a UMD OpenCV script returning a self-referential Emscripten thenable", async () => {
    const umdScript = `
      (function (root, factory) {
        if (typeof module === "object" && module.exports) {
          module.exports = factory();
        }
      })(this, function () {
        var mod = {
          Mat: function MockMat() {
            this.delete = function () {};
          }
        };
        mod.then = function (onFulfilled) {
          onFulfilled(mod);
        };
        return {
          then: function (onFulfilled) {
            Promise.resolve().then(function () {
              onFulfilled(mod);
            });
          }
        };
      });
    `;

    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      statusText: "OK",
      text: vi.fn().mockResolvedValue(umdScript),
    });
    vi.stubGlobal("fetch", fetchMock);

    const cv = await loadOpenCvFromUrl("/assets/opencv.js", 1_000);

    expect(fetchMock).toHaveBeenCalledWith("/assets/opencv.js");
    expect(typeof cv.Mat).toBe("function");
    expect("then" in cv).toBe(false);
  });

  it("throws a descriptive error on non-200 HTTP response", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      status: 404,
      statusText: "Not Found",
      text: vi.fn().mockResolvedValue(""),
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      loadOpenCvFromUrl("/assets/missing-opencv.js", 1_000),
    ).rejects.toThrow(/404/);
  });
});
