import type { Env } from "./env";
import { GIB } from "./multipart";

export interface CostEstimate {
  retrievalUsd: number;
  transferUsd: number;
  totalUsd: number;
}

const round4 = (n: number) => Math.round(n * 10000) / 10000;

/**
 * What a download will roughly cost: the Glacier Instant Retrieval read fee plus the internet transfer fee.
 * AWS bills per GB of 1024^3 bytes. Files in Standard (small previews) have no retrieval fee.
 * This is an ESTIMATE shown to the user; the real bill comes from AWS.
 */
export function estimateCost(
  sizeBytes: number,
  storageClass: string,
  rates: Pick<Env, "COST_RETRIEVAL_USD_PER_GB" | "COST_TRANSFER_USD_PER_GB">
): CostEstimate {
  const gb = sizeBytes / GIB;
  const retrievalUsd = storageClass === "GLACIER_IR" ? round4(gb * rates.COST_RETRIEVAL_USD_PER_GB) : 0;
  const transferUsd = round4(gb * rates.COST_TRANSFER_USD_PER_GB);
  return { retrievalUsd, transferUsd, totalUsd: round4(retrievalUsd + transferUsd) };
}

/** First moment of the current calendar month (UTC). Monthly limits restart here. */
export function monthStart(now: Date = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}
