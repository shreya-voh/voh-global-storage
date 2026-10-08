import { describe, expect, it } from "vitest";
import { estimateCost, monthStart } from "./cost";
import { GIB } from "./multipart";

const rates = { COST_RETRIEVAL_USD_PER_GB: 0.03, COST_TRANSFER_USD_PER_GB: 0.09 };

describe("estimateCost", () => {
  it("100 GB from Glacier costs about $12 (retrieval $3 + transfer $9)", () => {
    expect(estimateCost(100 * GIB, "GLACIER_IR", rates)).toEqual({ retrievalUsd: 3, transferUsd: 9, totalUsd: 12 });
  });

  it("files in Standard have no retrieval fee", () => {
    expect(estimateCost(100 * GIB, "STANDARD", rates)).toEqual({ retrievalUsd: 0, transferUsd: 9, totalUsd: 9 });
  });

  it("small files cost almost nothing and keep four decimals", () => {
    expect(estimateCost(1 * GIB, "GLACIER_IR", rates).totalUsd).toBe(0.12);
    expect(estimateCost(1024 * 1024, "GLACIER_IR", rates).totalUsd).toBeLessThan(0.001);
  });

  it("uses the rates it is given", () => {
    expect(estimateCost(10 * GIB, "GLACIER_IR", { COST_RETRIEVAL_USD_PER_GB: 1, COST_TRANSFER_USD_PER_GB: 2 }).totalUsd).toBe(30);
  });
});

describe("monthStart", () => {
  it("is the first day of the month at 00:00 UTC", () => {
    expect(monthStart(new Date("2026-10-18T13:45:00Z")).toISOString()).toBe("2026-10-01T00:00:00.000Z");
  });
});
