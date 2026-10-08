import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListPartsCommand,
  PutObjectCommand,
  S3Client,
  UploadPartCommand,
  type CompletedPart,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import type { Env } from "./env";
import { BadGatewayError } from "./errors";

/** Originals are always written as Glacier Instant Retrieval (approved decision). */
export const ORIGINAL_STORAGE_CLASS = "GLACIER_IR" as const;
/** Small preview files (proxies, thumbnails) are cheap to read, so they stay in Standard. */
export type StorageClassName = "GLACIER_IR" | "STANDARD";

/**
 * The S3 client. Credentials come from the AWS default chain: the EC2 role on the server,
 * or AWS_PROFILE on a laptop. There are NO access keys in code or in .env.
 *
 * requestChecksumCalculation WHEN_REQUIRED stops newer SDK versions from adding their own
 * CRC32 checksum headers to signed links, which would make the browser's request fail.
 */
export function createS3Client(env: Env): S3Client {
  return new S3Client({ region: env.AWS_REGION, requestChecksumCalculation: "WHEN_REQUIRED" });
}

export interface PartInfo {
  partNumber: number;
  size: number;
  etag: string;
  checksumSha256?: string;
}

export interface ObjectInfo {
  size: number;
  storageClass: string;
  encryption?: string;
  versionId?: string;
  etag?: string;
  checksumSha256?: string;
  checksumType?: string;
}

export interface SignedRequest {
  url: string;
  /** Headers the browser MUST send exactly like this (they are part of the signature). */
  headers: Record<string, string>;
  expiresAt: string;
}

function isNoSuchUpload(e: unknown): boolean {
  return typeof e === "object" && e !== null && (e as { name?: string }).name === "NoSuchUpload";
}

function wrap(what: string, e: unknown): never {
  const name = e instanceof Error ? e.name : "Error";
  console.error(JSON.stringify({ level: "error", msg: "s3_error", what, name }));
  throw new BadGatewayError(`File storage could not ${what}`);
}

/**
 * Every call to S3 goes through this class, so the rest of the code never touches the SDK and
 * tests can replace S3 completely. The file bytes never pass through here: the browser sends
 * them straight to S3 using the links this class signs.
 */
export class Storage {
  constructor(
    private readonly s3: S3Client,
    readonly bucket: string,
    private readonly ttlSeconds: number
  ) {}

  private expiry(): string {
    return new Date(Date.now() + this.ttlSeconds * 1000).toISOString();
  }

  /** Start a multipart upload as Glacier IR. Returns S3's upload id. */
  async createMultipart(key: string, contentType: string, withChecksum: boolean, storageClass: StorageClassName = ORIGINAL_STORAGE_CLASS): Promise<string> {
    try {
      const r = await this.s3.send(
        new CreateMultipartUploadCommand({
          Bucket: this.bucket,
          Key: key,
          ContentType: contentType,
          StorageClass: storageClass,
          ...(withChecksum ? { ChecksumAlgorithm: "SHA256" as const } : {}),
        })
      );
      if (!r.UploadId) throw new Error("no upload id");
      return r.UploadId;
    } catch (e) {
      return wrap("start the upload", e);
    }
  }

  /** A signed link for ONE part. The browser sends the part with PUT. */
  async presignPart(key: string, uploadId: string, partNumber: number, checksumSha256?: string): Promise<SignedRequest> {
    const headers: Record<string, string> = {};
    if (checksumSha256) headers["x-amz-checksum-sha256"] = checksumSha256;
    const url = await getSignedUrl(
      this.s3,
      new UploadPartCommand({
        Bucket: this.bucket,
        Key: key,
        UploadId: uploadId,
        PartNumber: partNumber,
        ...(checksumSha256 ? { ChecksumSHA256: checksumSha256 } : {}),
      }),
      { expiresIn: this.ttlSeconds, ...(checksumSha256 ? { unhoistableHeaders: new Set(["x-amz-checksum-sha256"]) } : {}) }
    );
    return { url, headers, expiresAt: this.expiry() };
  }

  /** A signed link for a small file: one PUT. The storage class is part of the signature. */
  async presignPut(key: string, contentType: string, checksumSha256?: string, storageClass: StorageClassName = ORIGINAL_STORAGE_CLASS): Promise<SignedRequest> {
    const headers: Record<string, string> = { "Content-Type": contentType, "x-amz-storage-class": storageClass };
    if (checksumSha256) headers["x-amz-checksum-sha256"] = checksumSha256;
    const unhoistable = new Set(["x-amz-storage-class", ...(checksumSha256 ? ["x-amz-checksum-sha256"] : [])]);
    const url = await getSignedUrl(
      this.s3,
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        ContentType: contentType,
        StorageClass: storageClass,
        ...(checksumSha256 ? { ChecksumSHA256: checksumSha256 } : {}),
      }),
      { expiresIn: this.ttlSeconds, unhoistableHeaders: unhoistable }
    );
    return { url, headers, expiresAt: this.expiry() };
  }

  /**
   * A signed DOWNLOAD link. Nothing is stored: the link is made when asked, works for a short time,
   * and carries the file name so the browser saves it correctly. inline = show in the browser (previews).
   */
  async presignGet(key: string, fileName: string, ttlSeconds: number, opts: { inline?: boolean; contentType?: string } = {}): Promise<SignedRequest> {
    const safeName = fileName.replace(/[^A-Za-z0-9._-]/g, "_");
    const url = await getSignedUrl(
      this.s3,
      new GetObjectCommand({
        Bucket: this.bucket,
        Key: key,
        ResponseContentDisposition: `${opts.inline ? "inline" : "attachment"}; filename="${safeName}"`,
        ...(opts.contentType ? { ResponseContentType: opts.contentType } : {}),
      }),
      { expiresIn: ttlSeconds }
    );
    return { url, headers: {}, expiresAt: new Date(Date.now() + ttlSeconds * 1000).toISOString() };
  }

  /** Every part S3 has received so far (S3 returns 1,000 per call, so we page). null = upload no longer exists. */
  async listParts(key: string, uploadId: string): Promise<PartInfo[] | null> {
    const parts: PartInfo[] = [];
    let marker: string | undefined;
    try {
      for (;;) {
        const r = await this.s3.send(
          new ListPartsCommand({ Bucket: this.bucket, Key: key, UploadId: uploadId, PartNumberMarker: marker, MaxParts: 1000 })
        );
        for (const p of r.Parts ?? []) {
          if (p.PartNumber === undefined || p.ETag === undefined) continue;
          parts.push({ partNumber: p.PartNumber, size: p.Size ?? 0, etag: p.ETag, checksumSha256: p.ChecksumSHA256 });
        }
        if (!r.IsTruncated || !r.NextPartNumberMarker) break;
        marker = r.NextPartNumberMarker;
      }
      return parts;
    } catch (e) {
      if (isNoSuchUpload(e)) return null;
      return wrap("read the upload progress", e);
    }
  }

  async completeMultipart(key: string, uploadId: string, parts: PartInfo[]): Promise<void> {
    const completed: CompletedPart[] = parts
      .slice()
      .sort((a, b) => a.partNumber - b.partNumber)
      .map((p) => ({ PartNumber: p.partNumber, ETag: p.etag, ...(p.checksumSha256 ? { ChecksumSHA256: p.checksumSha256 } : {}) }));
    try {
      await this.s3.send(
        new CompleteMultipartUploadCommand({ Bucket: this.bucket, Key: key, UploadId: uploadId, MultipartUpload: { Parts: completed } })
      );
    } catch (e) {
      if (isNoSuchUpload(e)) throw e;
      wrap("finish the upload", e);
    }
  }

  /** Cancel an upload and throw away its parts. A missing upload is fine. */
  async abortMultipart(key: string, uploadId: string): Promise<void> {
    try {
      await this.s3.send(new AbortMultipartUploadCommand({ Bucket: this.bucket, Key: key, UploadId: uploadId }));
    } catch (e) {
      if (isNoSuchUpload(e)) return;
      wrap("cancel the upload", e);
    }
  }

  /** What S3 really stored. null = the object does not exist. */
  async head(key: string): Promise<ObjectInfo | null> {
    try {
      const r = await this.s3.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key, ChecksumMode: "ENABLED" }));
      return {
        size: Number(r.ContentLength ?? 0),
        // S3 leaves StorageClass out for STANDARD objects.
        storageClass: r.StorageClass ?? "STANDARD",
        encryption: r.ServerSideEncryption,
        versionId: r.VersionId,
        etag: r.ETag,
        checksumSha256: r.ChecksumSHA256,
        checksumType: r.ChecksumType,
      };
    } catch (e) {
      const status = (e as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
      if (status === 404 || (e instanceof Error && (e.name === "NotFound" || e.name === "NoSuchKey"))) return null;
      return wrap("check the stored file", e);
    }
  }
}
