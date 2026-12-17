import { renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useTier } from "../useTier";

const stubWidth = (query: string) => {
  vi.stubGlobal("matchMedia", (media: string) => ({
    matches: media === query,
    addEventListener: vi.fn<() => void>(),
    removeEventListener: vi.fn<() => void>(),
  }));
};

describe("useTier", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("reads desktop when matchMedia is missing", () => {
    vi.stubGlobal("matchMedia", undefined);
    expect(renderHook(() => useTier()).result.current).toBe("desktop");
  });

  it("reads phone below the tablet breakpoint", () => {
    stubWidth("");
    expect(renderHook(() => useTier()).result.current).toBe("phone");
  });

  it("reads tablet between the breakpoints", () => {
    stubWidth("(min-width: 40rem)");
    expect(renderHook(() => useTier()).result.current).toBe("tablet");
  });

  it("reads desktop at the desktop breakpoint", () => {
    stubWidth("(min-width: 64rem)");
    expect(renderHook(() => useTier()).result.current).toBe("desktop");
  });
});
