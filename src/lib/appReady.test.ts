import { describe, expect, expectTypeOf, it } from "vitest";
import * as appModule from "@/lib/appReady";
import { appReady } from "@/lib/appReady";

describe("appReady", () => {
  it("exports appReady as true", () => {
    const value = Object.hasOwn(appModule, "appReady")
      ? (appModule as { appReady?: unknown }).appReady
      : undefined;
    expect(value).toBe(true);
  });

  it("enforces strict boolean typing for appReady", () => {
    expectTypeOf(appReady).toEqualTypeOf<boolean>();
    expectTypeOf<"bad">().not.toEqualTypeOf<boolean>();
  });
});
