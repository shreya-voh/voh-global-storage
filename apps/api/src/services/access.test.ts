import { describe, expect, it } from "vitest";
import { assertCanDeleteOrRestore, canDeleteOrRestore, isFounder } from "./access";

describe("ownership rule (the only restriction; there are no roles)", () => {
  it("lets the uploader delete or restore", () => {
    expect(canDeleteOrRestore("u1", { uploadedById: "u1" })).toBe(true);
    expect(() => assertCanDeleteOrRestore("u1", { uploadedById: "u1" })).not.toThrow();
  });

  it("refuses everybody else", () => {
    expect(canDeleteOrRestore("u2", { uploadedById: "u1" })).toBe(false);
    expect(() => assertCanDeleteOrRestore("u2", { uploadedById: "u1" })).toThrow(/uploaded/);
  });

  it("lets the founder delete or restore any file", () => {
    expect(canDeleteOrRestore("u2", { uploadedById: "u1" }, true)).toBe(true);
    expect(() => assertCanDeleteOrRestore("u2", { uploadedById: "u1" }, true)).not.toThrow();
  });

  it("finds the founder by email, ignoring case and spaces", () => {
    const list = ["nishchal@vohnetwork.com"];
    expect(isFounder("Nishchal@VOHnetwork.com ", list)).toBe(true);
    expect(isFounder("someone@vohnetwork.com", list)).toBe(false);
    expect(isFounder("nishchal@vohnetwork.com", [])).toBe(false);
  });
});
