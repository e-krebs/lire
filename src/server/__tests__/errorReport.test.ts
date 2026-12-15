import { createContext } from "cloudflare:test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { reportUnexpectedError } from "../errorReport";

const capture = () => {
  const posts: { url: string; body: string }[] = [];
  // The test pool defines `process`, which makes the SDK pick its Node transport. Workers have none.
  vi.stubGlobal("process", undefined);
  vi.stubGlobal("self", globalThis);
  vi.stubGlobal("fetch", async (url: string, init: { body: string }) => {
    posts.push({ url, body: init.body });
    return Promise.resolve(new Response(null, { status: 200 }));
  });
  return posts;
};

describe("reportUnexpectedError", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("sends a fixed message with the error name", async () => {
    const posts = capture();
    const { ctx, settle } = createContext();
    reportUnexpectedError({
      env: { APPSIGNAL_FRONTEND_API_KEY: "k" },
      ctx,
      errorName: "TypeError",
    });
    await settle();
    expect(posts).toHaveLength(1);
    expect(posts[0]?.url).toContain("appsignal");
    expect(posts[0]?.body).toContain("unexpected_worker_error");
    expect(posts[0]?.body).toContain("TypeError");
  });

  it("keeps the default name when none is given", async () => {
    const posts = capture();
    const { ctx, settle } = createContext();
    reportUnexpectedError({ env: { APPSIGNAL_FRONTEND_API_KEY: "k" }, ctx, errorName: undefined });
    await settle();
    expect(posts).toHaveLength(1);
  });

  it("sends nothing without a key", async () => {
    const posts = capture();
    const { ctx, settle } = createContext();
    reportUnexpectedError({ env: {}, ctx, errorName: "TypeError" });
    reportUnexpectedError({ env: { APPSIGNAL_FRONTEND_API_KEY: "" }, ctx, errorName: "TypeError" });
    await settle();
    expect(posts).toHaveLength(0);
  });

  it("swallows a failed send", async () => {
    vi.stubGlobal("process", undefined);
    vi.stubGlobal("self", globalThis);
    vi.stubGlobal("fetch", async () => Promise.reject(new Error("net")));
    const { ctx, settle } = createContext();
    reportUnexpectedError({ env: { APPSIGNAL_FRONTEND_API_KEY: "k" }, ctx, errorName: "E" });
    await expect(settle()).resolves.toBeUndefined();
  });

  it("does not throw when the send cannot be queued", () => {
    vi.stubGlobal("process", undefined);
    vi.stubGlobal("self", globalThis);
    const ctx = {
      waitUntil() {
        throw new Error("boom");
      },
    };
    expect(() => {
      reportUnexpectedError({ env: { APPSIGNAL_FRONTEND_API_KEY: "k" }, ctx, errorName: "E" });
    }).not.toThrow();
  });
});
