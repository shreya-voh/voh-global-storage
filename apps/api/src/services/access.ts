import { ForbiddenError } from "../lib/errors";

/**
 * There are NO roles. Every signed-in user can do everything except what is
 * limited by ownership. This file is the one place that rule lives.
 *
 *   Delete / restore a file  -> only the person who uploaded it.
 */

export interface Owned {
  uploadedById: string;
}

export function canDeleteOrRestore(userId: string, file: Owned): boolean {
  return file.uploadedById === userId;
}

export function assertCanDeleteOrRestore(userId: string, file: Owned): void {
  if (!canDeleteOrRestore(userId, file)) {
    throw new ForbiddenError("Only the person who uploaded this file can delete or restore it");
  }
}
