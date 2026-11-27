import { ForbiddenError } from "../lib/errors";

/**
 * There are NO roles. Every signed-in user can do everything except what is
 * limited by ownership. This file is the one place that rule lives.
 *
 *   Delete / restore a file  -> the person who uploaded it, or the founder.
 *   Delete a folder          -> the person who created it, or the founder.
 *
 * The founder is not a role: it is a short list of emails in the FOUNDER_EMAILS setting.
 * It exists so that files and folders of someone who left the company can still be removed.
 */

export interface Owned {
  uploadedById: string;
}

/** True when this email is in the FOUNDER_EMAILS list (case is ignored). */
export function isFounder(email: string, founderEmails: string[]): boolean {
  return founderEmails.includes(email.trim().toLowerCase());
}

export function canDeleteOrRestore(userId: string, file: Owned, founder = false): boolean {
  return founder || file.uploadedById === userId;
}

export function assertCanDeleteOrRestore(userId: string, file: Owned, founder = false): void {
  if (!canDeleteOrRestore(userId, file, founder)) {
    throw new ForbiddenError("Only the person who uploaded this file (or the founder) can delete or restore it");
  }
}
