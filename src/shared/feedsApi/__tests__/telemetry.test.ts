import { describe, expect, it } from "vitest";
import { LogFieldSchemas } from "shared/feedsApi/telemetry";

describe("log field schemas", () => {
  it.each([
    ["route", "/"],
    ["route", "/stream/$streamKey"],
    ["appVersion", "dev"],
    ["status", 500],
    ["step", "token"],
  ] as const)("accepts %s %s", (key, value) => {
    expect(LogFieldSchemas[key].safeParse(value).success).toBe(true);
  });

  it.each([
    ["route", "/feeds?token=1"],
    ["route", "/stream/123"],
    ["note", "x".repeat(501)],
    ["reportId", "XYZ"],
    ["status", -1],
    ["errorName", "a b"],
    ["appVersion", "v1.0"],
  ] as const)("rejects %s %s", (key, value) => {
    expect(LogFieldSchemas[key].safeParse(value).success).toBe(false);
  });
});
