import { describe, expect, it } from "vitest";
import { logIdOf } from "../logId";

describe("logIdOf", () => {
  it("returns a stable HMAC and changes with the secret", async () => {
    const id = await logIdOf({ userId: 42, secret: "s" });
    expect(id).toBe("94568d5108ef7f10");
    expect(await logIdOf({ userId: "42", secret: "s" })).toBe(id);
    expect(await logIdOf({ userId: 42, secret: "other" })).not.toBe(id);
  });
});
