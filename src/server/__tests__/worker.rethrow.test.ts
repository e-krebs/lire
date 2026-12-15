import { createContext, env } from "cloudflare:test";
import { afterEach, describe, expect, it, vi } from "vitest";
import worker from "../worker";

describe("worker access gate", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  describe("when verifyAccess throws something other than an AccessError", () => {
    it("rethrows a failure that is not an AccessError", async () => {
      const { ctx, settle } = createContext();
      await expect(
        worker.fetch(
          new Request("https://lire.krebs.tech/api/auth/status"),
          {
            ...env,
            get ACCESS_TEAM_DOMAIN(): string {
              throw new Error("boom");
            },
          },
          ctx,
        ),
      ).rejects.toThrow("boom");
      await settle();
    });

    it("reports only the error name, then rethrows", async () => {
      const posts: { url: string; body: string }[] = [];
      vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
        posts.push({ url, body: JSON.stringify(init.body) });
        return Promise.resolve(new Response(null, { status: 200 }));
      });
      vi.stubGlobal("console", { ...console, error: vi.fn<(...args: unknown[]) => void>() });
      const { ctx, settle } = createContext();
      await expect(
        worker.fetch(
          new Request("https://lire.krebs.tech/api/auth/status"),
          {
            ...env,
            APPSIGNAL_LOG_SOURCE_KEY: "key",
            get ACCESS_TEAM_DOMAIN(): string {
              throw new TypeError("token=abc https://x.test/?k=v");
            },
          },
          ctx,
        ),
      ).rejects.toThrow("token=abc");
      await settle();
      expect(posts).toHaveLength(1);
      expect(posts[0]?.body).toContain("unexpected_worker_error");
      expect(posts[0]?.body).toContain("TypeError");
      expect(posts[0]?.body).not.toContain("abc");
      expect(posts[0]?.body).not.toContain("x.test");
    });

    it("logs no error name for a thrown non-Error", async () => {
      vi.stubGlobal("console", { ...console, error: vi.fn<(...args: unknown[]) => void>() });
      const { ctx, settle } = createContext();
      await expect(
        worker.fetch(
          new Request("https://lire.krebs.tech/api/auth/status"),
          {
            ...env,
            get ACCESS_TEAM_DOMAIN(): string {
              throw "boom";
            },
          },
          ctx,
        ),
      ).rejects.toBe("boom");
      await settle();
    });
  });
});
