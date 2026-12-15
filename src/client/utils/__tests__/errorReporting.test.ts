import { destroy } from "@appsignal/browser";
import { http, HttpResponse } from "msw";
import { z } from "zod";
import { afterEach, describe, expect, it, vi } from "vitest";
import { initErrorReporting, reportError } from "client/utils/errorReporting";
import { server } from "test/msw";

const INGEST = "https://appsignal-endpoint.net/ingest/browser/errors";

const PayloadSchema = z.object({
  error: z.object({ message: z.string(), backtrace: z.array(z.string()) }),
  environment: z.object({ url: z.string() }),
});
type Payload = z.infer<typeof PayloadSchema>;

const captureIngest = (): Payload[] => {
  const payloads: Payload[] = [];
  server.use(
    http.post(INGEST, async ({ request }) => {
      payloads.push(PayloadSchema.parse(JSON.parse(await request.text())));
      return new HttpResponse(null, { status: 200 });
    }),
  );
  return payloads;
};

const startReporting = (): void => {
  vi.stubEnv("VITE_API_MODE", "real");
  vi.stubEnv("DEV", false);
  initErrorReporting({ key: "frontend-key", appVersion: "abc1234" });
};

const report = ({ message, stack }: { message: string; stack?: string }): void => {
  const error = new Error(message);
  if (stack) error.stack = stack;
  reportError({ error, requestId: undefined, route: "/" });
};

describe("errorReporting", () => {
  afterEach(() => {
    destroy();
    vi.unstubAllEnvs();
    window.history.pushState({}, "", "/");
  });

  it("sends nothing outside real mode", () => {
    vi.stubEnv("VITE_API_MODE", "mock");
    const payloads = captureIngest();

    initErrorReporting({ key: "frontend-key", appVersion: "abc1234" });
    report({ message: "boom" });

    expect(payloads).toHaveLength(0);
  });

  it("sends the scrubbed message to the AppSignal endpoint", async () => {
    const payloads = captureIngest();
    startReporting();

    report({
      message: "Failed https://x.test/feeds/123?t=1 for a@b.co abcdefghijklmnopqrstuvwxyz",
    });

    await vi.waitFor(() => {
      expect(payloads).toHaveLength(1);
    });
    expect(payloads[0]?.error.message).toBe("Failed <url> for <redacted> <redacted>");
  });

  it("rebuilds the stack header from the scrubbed message", async () => {
    const payloads = captureIngest();
    startReporting();

    report({
      message: "bad https://x.test/stream/42/entry/7 a@b.co",
      stack:
        "Error: bad https://x.test/stream/42/entry/7 a@b.co\n    at load (https://x.test/assets/a.js:1:2)",
    });

    await vi.waitFor(() => {
      expect(payloads).toHaveLength(1);
    });
    expect(payloads[0]?.error.backtrace[0]).toBe("Error: bad <url> <redacted>");
    expect(payloads[0]?.error.backtrace.join("\n")).not.toContain("/stream/42");
  });

  it("keeps the origin of own asset frames and shrinks other origins", async () => {
    const payloads = captureIngest();
    startReporting();
    const own = window.location.origin;

    report({
      message: "boom",
      stack: [
        "Error: boom",
        `    at load (${own}/assets/app-abc.js?v=1#h:10:20)`,
        "    at dep (https://cdn.test/lib/deep/vendor.js:3:4)",
      ].join("\n"),
    });

    await vi.waitFor(() => {
      expect(payloads).toHaveLength(1);
    });
    expect(payloads[0]?.error.backtrace).toEqual([
      "Error: boom",
      `    at load (${own}/assets/app-abc.js:10:20)`,
      "    at dep (https://cdn.test/vendor.js:3:4)",
    ]);
  });

  it("reports the route template, never an id path", async () => {
    const payloads = captureIngest();
    window.history.pushState({}, "", "/stream/secret-feed-id/entry/secret-entry-id");
    startReporting();

    report({ message: "boom" });

    await vi.waitFor(() => {
      expect(payloads).toHaveLength(1);
    });
    const raw = JSON.stringify(payloads[0]);
    expect(raw).not.toContain("secret-feed-id");
    expect(raw).not.toContain("secret-entry-id");
    expect(payloads[0]?.environment.url).toContain("/stream/:streamKey/entry/:entryId");
  });
});
