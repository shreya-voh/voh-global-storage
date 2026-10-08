export const JOB_TONE = { PREPARING: "gray", IN_PROGRESS: "blue", VERIFIED: "ok", COMPLETED: "ok", FAILED: "bad", CANCELLED: "gray" } as const;
export const JOB_LABEL = {
  PREPARING: "Preparing",
  IN_PROGRESS: "In progress",
  VERIFIED: "Verified — needs your confirmation",
  COMPLETED: "Completed",
  FAILED: "Failed",
  CANCELLED: "Cancelled",
} as const;

export const ITEM_TONE = { PENDING: "gray", UPLOADING: "blue", UPLOADED: "blue", VERIFIED: "ok", FAILED: "bad", SKIPPED: "gray" } as const;
