import { afterEach, describe, expect, it, vi } from "vitest";
import { httpTransport } from "../adapters/http";
import { ApiError, getProfile } from "../client";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const stubFetch = (respond: () => Response): RequestInit[] => {
  const calls: RequestInit[] = [];
  vi.stubGlobal("fetch", async (_url: URL, init: RequestInit) => {
    calls.push(init);
    await Promise.resolve();
    return respond();
  });
  return calls;
};

const sentId = (init: RequestInit): string => new Headers(init.headers).get("X-Request-Id") ?? "";

describe("request id", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("sends a fresh UUID in X-Request-Id on every call", async () => {
    const calls = stubFetch(() => new Response(null, { status: 204 }));

    await httpTransport({ method: "GET", path: "/api/profile" });
    await httpTransport({ method: "GET", path: "/api/profile" });

    expect(sentId(calls[0])).toMatch(UUID);
    expect(sentId(calls[1])).not.toBe(sentId(calls[0]));
  });

  it("answers with the id it sent", async () => {
    const calls = stubFetch(() => new Response(null, { status: 204 }));

    const response = await httpTransport({ method: "GET", path: "/api/profile" });

    expect(response.requestId).toBe(sentId(calls[0]));
  });

  it("keeps the sent id on the ApiError of a failed call", async () => {
    vi.stubEnv("VITE_API_MODE", "real");
    const calls = stubFetch(() => new Response(JSON.stringify({ error: "boom" }), { status: 500 }));

    const error = await getProfile().catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ requestId: sentId(calls[0]) });
  });
});
