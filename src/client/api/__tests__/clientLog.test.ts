import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Sent = { path: string; init: RequestInit };

const sent: Sent[] = [];

const loadClientLog = async () => {
  vi.resetModules();
  return import("client/utils/clientLog");
};

const isBatch = (value: unknown): value is { events: unknown[] } =>
  typeof value === "object" && value !== null && "events" in value && Array.isArray(value.events);

const eventsOf = (call: Sent): unknown[] => {
  const body: unknown = typeof call.init.body === "string" ? JSON.parse(call.init.body) : undefined;
  return isBatch(body) ? body.events : [];
};

const failure = (status: number) =>
  ({ level: "warn", event: "request_failed", fields: { status } }) as const;

describe("clientLog", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubEnv("VITE_API_MODE", "real");
    vi.stubGlobal("fetch", async (url: URL, init: RequestInit) => {
      sent.push({ path: url.pathname, init });
      await Promise.resolve();
      return new Response(null, { status: 204 });
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    sent.length = 0;
  });

  it("does nothing outside real mode", async () => {
    vi.stubEnv("VITE_API_MODE", "mock");
    const { clientLog } = await loadClientLog();

    clientLog(failure(500));
    await vi.advanceTimersByTimeAsync(5_000);

    expect(sent).toEqual([]);
  });

  it("batches events into one POST to /api/log five seconds after the first", async () => {
    const { clientLog } = await loadClientLog();

    clientLog(failure(500));
    clientLog(failure(502));
    await vi.advanceTimersByTimeAsync(4_999);
    expect(sent).toEqual([]);

    await vi.advanceTimersByTimeAsync(1);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.path).toBe("/api/log");
    expect(sent[0]?.init).toMatchObject({ method: "POST" });
    expect(eventsOf(sent[0])).toEqual([failure(500), failure(502)]);
  });

  it("sends at once when the batch reaches ten events", async () => {
    const { clientLog } = await loadClientLog();

    for (let status = 500; status < 510; status++) clientLog(failure(status));

    expect(sent).toHaveLength(1);
    expect(eventsOf(sent[0])).toHaveLength(10);
  });

  it("drops a repeat seen in the last 60 seconds and sends it again after", async () => {
    const { clientLog } = await loadClientLog();

    clientLog(failure(500));
    clientLog(failure(500));
    await vi.advanceTimersByTimeAsync(30_000);
    clientLog(failure(500));
    await vi.advanceTimersByTimeAsync(30_000);
    expect(eventsOf(sent[0])).toEqual([failure(500)]);

    sent.length = 0;
    await vi.advanceTimersByTimeAsync(60_000);
    clientLog(failure(500));
    await vi.advanceTimersByTimeAsync(5_000);
    expect(eventsOf(sent[0])).toEqual([failure(500)]);
  });

  it("does not dedupe an event the budget dropped", async () => {
    const { clientLog } = await loadClientLog();

    for (let status = 500; status < 520; status++) clientLog(failure(status));
    await vi.advanceTimersByTimeAsync(30_000);
    clientLog(failure(600));
    await vi.advanceTimersByTimeAsync(30_000);
    sent.length = 0;

    clientLog(failure(600));
    await vi.advanceTimersByTimeAsync(5_000);

    expect(eventsOf(sent[0])).toEqual([failure(600)]);
  });

  it("still dedupes after older keys are pruned", async () => {
    const { clientLog } = await loadClientLog();

    for (let status = 500; status < 510; status++) clientLog(failure(status));
    await vi.advanceTimersByTimeAsync(61_000);
    sent.length = 0;

    clientLog(failure(500));
    clientLog(failure(500));
    await vi.advanceTimersByTimeAsync(5_000);

    expect(sent).toHaveLength(1);
    expect(eventsOf(sent[0])).toEqual([failure(500)]);
  });

  it("sends at most twenty events in a minute", async () => {
    const { clientLog } = await loadClientLog();

    for (let status = 500; status < 525; status++) clientLog(failure(status));
    await vi.advanceTimersByTimeAsync(5_000);

    const total = sent.reduce((count, call) => count + eventsOf(call).length, 0);
    expect(total).toBe(20);
  });

  it("never sends an event the Worker would reject", async () => {
    const { clientLog } = await loadClientLog();

    clientLog({ level: "warn", event: "request_failed", requestId: "not-a-uuid" });
    await vi.advanceTimersByTimeAsync(5_000);

    expect(sent).toEqual([]);
  });

  it("flushes on pagehide with keepalive and the JSON Content-Type of the transport", async () => {
    const { clientLog } = await loadClientLog();

    clientLog(failure(500));
    window.dispatchEvent(new Event("pagehide"));

    const leaving = sent.find((call) => eventsOf(call).length === 1);
    expect(leaving?.init).toMatchObject({ method: "POST", keepalive: true });
    expect(leaving?.init.headers).toMatchObject({ "Content-Type": "application/json" });
  });
});
