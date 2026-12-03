import { renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";
import { useVisibility, VisibilityProvider } from "../useVisibility";

describe("useVisibility", () => {
  it("reads the document by default", () => {
    const { result } = renderHook(() => useVisibility());

    expect(result.current()).toBe(document.visibilityState);
  });

  it("reads what the provider is given", () => {
    const wrapper = ({ children }: { children: ReactNode }) => (
      <VisibilityProvider read={() => "hidden"}>{children}</VisibilityProvider>
    );
    const { result } = renderHook(() => useVisibility(), { wrapper });

    expect(result.current()).toBe("hidden");
  });
});
