import { describe, expect, it } from "vitest";
import { loadEnv } from "./env";

const good = {
  DATABASE_URL: "postgresql://x",
  JWT_SECRET: "a".repeat(32),
  VOH_INTERNAL_SECRETS: "one, two",
  AZURE_AD_TENANT_ID: "tenant-1",
};

describe("loadEnv", () => {
  it("accepts a valid environment and applies defaults", () => {
    const env = loadEnv(good);
    expect(env.API_PORT).toBe(4005);
    expect(env.VOH_INTERNAL_SECRETS).toEqual(["one", "two"]);
    expect(env.SSO_ALLOWED_DOMAINS).toEqual(["vohnetwork.com"]);
    expect(env.RETENTION_DAYS).toBe(30);
  });

  it("refuses to start without JWT_SECRET and names the key", () => {
    const { JWT_SECRET: _omit, ...rest } = good;
    expect(() => loadEnv(rest)).toThrow(/JWT_SECRET/);
  });

  it("refuses a short JWT_SECRET (no weak fallback)", () => {
    expect(() => loadEnv({ ...good, JWT_SECRET: "short" })).toThrow(/at least 32/);
  });

  it("refuses to start without an internal secret", () => {
    expect(() => loadEnv({ ...good, VOH_INTERNAL_SECRETS: " , " })).toThrow(/VOH_INTERNAL_SECRETS/);
  });

  it("reports every problem at once", () => {
    expect(() => loadEnv({})).toThrow(/DATABASE_URL[\s\S]*JWT_SECRET[\s\S]*VOH_INTERNAL_SECRETS[\s\S]*AZURE_AD_TENANT_ID/);
  });
});
