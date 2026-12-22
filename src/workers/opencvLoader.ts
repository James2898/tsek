import type { DeletableMat } from "@/workers/omrPipeline";

export interface LoadedOpenCv {
  Mat?: new () => DeletableMat;
}

export const DEFAULT_OPENCV_LOAD_TIMEOUT_MS = 25_000;

interface OpenCvCandidate extends LoadedOpenCv {
  then?: (
    onFulfilled: (value: unknown) => unknown,
    onRejected?: (reason: unknown) => unknown,
  ) => unknown;
  onRuntimeInitialized?: () => void;
}

function isObjectRecord(value: unknown): value is OpenCvCandidate {
  return value !== null && typeof value === "object";
}

function stripThenable(value: unknown): void {
  // Emscripten modules retain their own .then; strip it before Promise assimilation to prevent an infinite loop.
  if (value !== null && typeof value === "object" && "then" in value) {
    try {
      delete (value as { then?: unknown }).then;
    } catch {
      // Ignore non-configurable properties
    }
  }
}

export function resolveOpenCvModule(
  rawCv: unknown,
  timeoutMs: number = DEFAULT_OPENCV_LOAD_TIMEOUT_MS,
): Promise<LoadedOpenCv> {
  const effectiveTimeoutMs =
    typeof timeoutMs === "number" &&
    Number.isFinite(timeoutMs) &&
    timeoutMs > 0
      ? timeoutMs
      : DEFAULT_OPENCV_LOAD_TIMEOUT_MS;

  let candidate: unknown = rawCv;
  if (typeof candidate === "function") {
    try {
      candidate = (candidate as (config: Record<string, never>) => unknown)({});
    } catch (err) {
      return Promise.reject(err);
    }
  }

  if (!isObjectRecord(candidate)) {
    return Promise.resolve({});
  }

  if (typeof candidate.Mat === "function") {
    stripThenable(candidate);
    return Promise.resolve(candidate);
  }

  if (typeof candidate.then === "function") {
    const thenable = candidate;
    return new Promise<LoadedOpenCv>((resolve, reject) => {
      let settled = false;
      const timer = globalThis.setTimeout(() => {
        if (!settled) {
          settled = true;
          reject(
            new Error(
              `OpenCV initialization timed out after ${effectiveTimeoutMs}ms.`,
            ),
          );
        }
      }, effectiveTimeoutMs);

      const finish = (resolved: unknown) => {
        if (settled) return;
        settled = true;
        globalThis.clearTimeout(timer);
        stripThenable(resolved);
        resolve(isObjectRecord(resolved) ? resolved : {});
      };

      const fail = (err: unknown) => {
        if (settled) return;
        settled = true;
        globalThis.clearTimeout(timer);
        reject(err);
      };

      try {
        thenable.then!(finish, fail);
      } catch (err) {
        fail(err);
      }
    });
  }

  if ("onRuntimeInitialized" in candidate) {
    const mod = candidate;
    return new Promise<LoadedOpenCv>((resolve, reject) => {
      let settled = false;
      const timer = globalThis.setTimeout(() => {
        if (!settled) {
          settled = true;
          reject(
            new Error(
              `OpenCV initialization timed out after ${effectiveTimeoutMs}ms.`,
            ),
          );
        }
      }, effectiveTimeoutMs);

      const finish = () => {
        if (settled) return;
        settled = true;
        globalThis.clearTimeout(timer);
        stripThenable(mod);
        resolve(mod);
      };

      const prevCallback = mod.onRuntimeInitialized;
      mod.onRuntimeInitialized = () => {
        try {
          prevCallback?.();
        } finally {
          finish();
        }
      };

      if (typeof mod.Mat === "function") {
        finish();
      }
    });
  }

  stripThenable(candidate);
  return Promise.resolve(candidate);
}

export async function loadOpenCvFromUrl(
  url: string,
  timeoutMs: number = DEFAULT_OPENCV_LOAD_TIMEOUT_MS,
): Promise<LoadedOpenCv> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(
      `Failed to fetch OpenCV bundle (${response.status} ${response.statusText || "HTTP error"}).`,
    );
  }

  const scriptText = await response.text();
  // Bypass Vite 8 CJS interop ({ ...m.default, default: m.default }) which copies Emscripten's .then and hangs import().
  const mod: { exports: unknown } = { exports: {} };
  const evaluate = new Function("module", "exports", "define", scriptText) as (
    module: { exports: unknown },
    exports: unknown,
    define: undefined,
  ) => void;
  evaluate(mod, mod.exports, undefined);

  return await resolveOpenCvModule(mod.exports, timeoutMs);
}
