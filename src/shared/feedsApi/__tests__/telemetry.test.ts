import { describe, expect, it } from "vitest";
import { LogRequestSchema, ReportRequestSchema } from "shared/feedsApi/telemetry";

describe("telemetry contract", () => {
  describe("when a client posts a log batch", () => {
    it("accepts a batch of client events with typed fields", () => {
      expect(
        LogRequestSchema.safeParse({
          events: [
            {
              level: "error",
              event: "request_failed",
              requestId: "0b7f3a52-1c3e-4f4e-9a55-6a0d2f6b8c11",
              fields: { status: 500, route: "/stream/$streamKey", durationMs: 12, step: "token" },
            },
          ],
        }).success,
      ).toBe(true);
    });

    it("accepts the root route", () => {
      expect(
        LogRequestSchema.safeParse({
          events: [{ level: "info", event: "render_failed", fields: { route: "/" } }],
        }).success,
      ).toBe(true);
    });

    it.each([
      ["a URL route", { route: "/feeds?token=1" }],
      ["a concrete stream path", { route: "/stream/123" }],
      ["a token in a route", { route: "/stream/secretToken" }],
      ["a free-text note", { note: "my feed" }],
      ["a report id", { reportId: "0a1b2c3d" }],
      ["an unknown field", { cookie: "x" }],
      ["a negative status", { status: -1 }],
      ["a bad error name", { errorName: "a b" }],
    ])("rejects %s", (_label, fields) => {
      expect(
        LogRequestSchema.safeParse({ events: [{ level: "info", event: "render_failed", fields }] })
          .success,
      ).toBe(false);
    });
  });

  describe("when a client sends a report", () => {
    it("accepts a dev build and rejects a version outside the pattern", () => {
      expect(ReportRequestSchema.safeParse({ route: "/", appVersion: "dev" }).success).toBe(true);
      expect(ReportRequestSchema.safeParse({ route: "/", appVersion: "v1.0" }).success).toBe(false);
    });
  });
});
