/**
 * SHA-256 of a file or a part, as base64 (the format S3 expects in x-amz-checksum-sha256).
 * S3 checks it again on its side, so a part damaged on the way is refused and sent again.
 * crypto.subtle only works on https pages and on localhost.
 */
export async function sha256Base64(blob: Blob): Promise<string> {
  if (!globalThis.crypto?.subtle) {
    throw new Error("This page must be opened with https:// (or on localhost) so the browser can check files while uploading");
  }
  const digest = await crypto.subtle.digest("SHA-256", await blob.arrayBuffer());
  let binary = "";
  const bytes = new Uint8Array(digest);
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]!);
  return btoa(binary);
}
