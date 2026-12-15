import { afterEach, describe, expect, it, vi } from "vitest";
import { createLogger, type Logger } from "../logger";

// The hostile cases feed values the types forbid. A method signature takes them bivariantly.
const loose = (logger: Logger): { error(entry: Record<string, unknown>): void } => logger;

const waited: Promise<unknown>[] = [];
const ctx = { waitUntil: (promise: Promise<unknown>) => void waited.push(promise) };

const stubConsole = () => {
  const out: Record<"log" | "warn" | "error", string[]> = { log: [], warn: [], error: [] };
  vi.stubGlobal("console", {
    log: (line: string) => out.log.push(line),
    warn: (line: string) => out.warn.push(line),
    error: (line: string) => out.error.push(line),
  });
  return out;
};

describe("createLogger", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    waited.length = 0;
  });

  it("writes one JSON line per level and keeps only typed fields", () => {
    const out = stubConsole();
    const logger = createLogger({ requestId: "r", env: {}, ctx });
    logger.identify("abc");
    logger.info({
      event: "oauth_callback_failed",
      status: 200,
      durationMs: 5,
      route: "/",
    });
    logger.warn({ event: "oauth_callback_failed", step: "token" });
    loose(logger).error({
      event: "oauth_callback_failed",
      step: "nope",
      code: 7,
      status: 1.5,
      durationMs: -1,
      route: "/api/feeds?token=1",
      errorName: "a b",
      cookie: "x",
    });
    expect(JSON.parse(out.log[0])).toEqual({
      level: "info",
      event: "oauth_callback_failed",
      requestId: "r",
      logId: "abc",
      status: 200,
      durationMs: 5,
      route: "/",
    });
    expect(JSON.parse(out.warn[0])).toMatchObject({ step: "token" });
    expect(JSON.parse(out.error[0])).toEqual({
      level: "error",
      event: "oauth_callback_failed",
      requestId: "r",
      logId: "abc",
    });
  });

  it("keeps the new report fields and drops the ones outside their type", () => {
    const out = stubConsole();
    const logger = createLogger({ requestId: "r", env: {}, ctx });
    logger.error({
      event: "user_report",
      reportId: "0a1b2c3d",
      clientRequestId: "0b7f3a52-1c3e-4f4e-9a55-6a0d2f6b8c11",
      code: "render_failed",
      appVersion: "abc1234",
      note: "blank",
    });
    loose(logger).error({
      event: "user_report",
      reportId: "XYZ",
      clientRequestId: "not-a-uuid",
      appVersion: "v1",
      note: "x".repeat(501),
    });
    expect(JSON.parse(out.error[0])).toEqual({
      level: "error",
      event: "user_report",
      requestId: "r",
      reportId: "0a1b2c3d",
      clientRequestId: "0b7f3a52-1c3e-4f4e-9a55-6a0d2f6b8c11",
      code: "render_failed",
      appVersion: "abc1234",
      note: "blank",
    });
    expect(JSON.parse(out.error[1])).toEqual({
      level: "error",
      event: "user_report",
      requestId: "r",
    });
  });

  it("sends nothing without a key, with an empty key, or with an empty queue", () => {
    stubConsole();
    let sent = 0;
    vi.stubGlobal("fetch", async () => {
      sent += 1;
      return Promise.resolve(new Response(null, { status: 200 }));
    });
    for (const env of [{}, { APPSIGNAL_LOG_SOURCE_KEY: "" }]) {
      const logger = createLogger({ requestId: "r", env, ctx });
      logger.info({ event: "oauth_callback_failed" });
      logger.flush();
    }
    createLogger({ requestId: "r", env: { APPSIGNAL_LOG_SOURCE_KEY: "k" }, ctx }).flush();
    expect(sent).toBe(0);
    expect(waited).toHaveLength(0);
  });

  it("posts one NDJSON object per line with the AppSignal fields", async () => {
    stubConsole();
    const calls: { url: string; init: { headers: unknown; body: string } }[] = [];
    vi.stubGlobal("fetch", async (url: string, init: { headers: unknown; body: string }) => {
      calls.push({ url, init });
      return Promise.resolve(new Response(null, { status: 200 }));
    });
    const logger = createLogger({ requestId: "r", env: { APPSIGNAL_LOG_SOURCE_KEY: "k" }, ctx });
    logger.info({ event: "oauth_callback_failed", status: 200 });
    logger.error({ event: "unexpected_worker_error", errorName: "TypeError" });
    logger.flush();
    await Promise.all(waited);
    expect(calls[0]?.url).toBe("https://appsignal-endpoint.net/logs/json?api_key=k");
    expect(calls[0]?.init.headers).toEqual({ "Content-Type": "application/x-ndjson" });
    const body = calls[0]?.init.body ?? "";
    const stamps = [...body.matchAll(/"timestamp":"([^"]*)",/g)].map((match) => match[1]);
    expect(stamps).toHaveLength(2);
    for (const stamp of stamps) expect(stamp).toMatch(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/);
    const lines = body
      .replace(/"timestamp":"[^"]*",/g, "")
      .split("\n")
      .map((line): unknown => JSON.parse(line));
    expect(lines).toEqual([
      {
        group: "lire-worker",
        severity: "info",
        message: "oauth_callback_failed",
        hostname: "lire-worker",
        attributes: { event: "oauth_callback_failed", requestId: "r", status: 200 },
      },
      {
        group: "lire-worker",
        severity: "error",
        message: "unexpected_worker_error",
        hostname: "lire-worker",
        attributes: {
          event: "unexpected_worker_error",
          requestId: "r",
          errorName: "TypeError",
        },
      },
    ]);
  });

  it("swallows a failed send and omits logId when absent", async () => {
    const out = stubConsole();
    const bodies: string[] = [];
    vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
      bodies.push(JSON.stringify(init.body));
      return Promise.reject(new Error("https://appsignal-endpoint.net/logs?api_key=k"));
    });
    const logger = createLogger({ requestId: "r", env: { APPSIGNAL_LOG_SOURCE_KEY: "k" }, ctx });
    logger.error({ event: "unexpected_worker_error", errorName: "TypeError" });
    logger.flush();
    await expect(Promise.all(waited)).resolves.toEqual([undefined]);
    expect(bodies[0]).not.toContain("logId");
    expect(JSON.stringify(out.error)).not.toContain("api_key");
  });
});
