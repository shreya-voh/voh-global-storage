import { describe, expect, it } from "vitest";
import { assertCanDeleteOrRestore, canDeleteOrRestore } from "./access";

describe("ownership rule (the only restriction; there are no roles)", () => {
  it("lets the uploader delete or restore", () => {
    expect(canDeleteOrRestore("u1", { uploadedById: "u1" })).toBe(true);
    expect(() => assertCanDeleteOrRestore("u1", { uploadedById: "u1" })).not.toThrow();
  });

  it("refuses everybody else", () => {
    expect(canDeleteOrRestore("u2", { uploadedById: "u1" })).toBe(false);
    expect(() => assertCanDeleteOrRestore("u2", { uploadedById: "u1" })).toThrow(/uploaded/);
  });
});
