-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "FileKind" AS ENUM ('VIDEO', 'AUDIO', 'PHOTO', 'DESIGN', 'DOCUMENT', 'OTHER');

-- CreateEnum
CREATE TYPE "StorageClass" AS ENUM ('GLACIER_IR', 'STANDARD');

-- CreateEnum
CREATE TYPE "ChecksumType" AS ENUM ('COMPOSITE', 'FULL_OBJECT');

-- CreateEnum
CREATE TYPE "FileStatus" AS ENUM ('UPLOADING', 'VERIFYING', 'ACTIVE', 'FAILED', 'DELETED', 'PURGED');

-- CreateEnum
CREATE TYPE "Sensitivity" AS ENUM ('NORMAL', 'CONTAINS_PERSONAL_DATA');

-- CreateEnum
CREATE TYPE "FileSource" AS ENUM ('UPLOAD', 'ARCHIVE');

-- CreateEnum
CREATE TYPE "UploadMode" AS ENUM ('SINGLE', 'MULTIPART');

-- CreateEnum
CREATE TYPE "UploadSessionStatus" AS ENUM ('ACTIVE', 'COMPLETING', 'COMPLETED', 'ABORTED', 'EXPIRED', 'FAILED');

-- CreateEnum
CREATE TYPE "ArchiveJobStatus" AS ENUM ('PREPARING', 'IN_PROGRESS', 'VERIFIED', 'COMPLETED', 'FAILED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "ArchiveItemStatus" AS ENUM ('PENDING', 'UPLOADING', 'UPLOADED', 'VERIFIED', 'FAILED', 'SKIPPED');

-- CreateEnum
CREATE TYPE "DownloadStatus" AS ENUM ('ESTIMATED', 'AWAITING_CONFIRM', 'URL_ISSUED', 'CANCELLED', 'EXPIRED', 'DENIED');

-- CreateEnum
CREATE TYPE "ActivityResult" AS ENUM ('SUCCESS', 'DENIED', 'FAILED');

-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "display_name" TEXT NOT NULL,
    "entra_object_id" TEXT NOT NULL,
    "is_blocked" BOOLEAN NOT NULL DEFAULT false,
    "first_login_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_login_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "folders" (
    "id" UUID NOT NULL,
    "parent_id" UUID,
    "name" TEXT NOT NULL,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "folders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "files" (
    "id" UUID NOT NULL,
    "folder_id" UUID,
    "file_name" TEXT NOT NULL,
    "kind" "FileKind" NOT NULL,
    "content_type" TEXT NOT NULL,
    "size_bytes" BIGINT NOT NULL,
    "s3_bucket" TEXT NOT NULL,
    "s3_key" TEXT NOT NULL,
    "s3_version_id" TEXT,
    "storage_class" "StorageClass" NOT NULL,
    "checksum_sha256" TEXT,
    "checksum_type" "ChecksumType",
    "etag" TEXT,
    "status" "FileStatus" NOT NULL DEFAULT 'UPLOADING',
    "tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "description" TEXT,
    "sensitivity" "Sensitivity" NOT NULL DEFAULT 'NORMAL',
    "uploaded_by" UUID NOT NULL,
    "uploaded_at" TIMESTAMPTZ(6),
    "verified_at" TIMESTAMPTZ(6),
    "deleted_at" TIMESTAMPTZ(6),
    "deleted_by" UUID,
    "source" "FileSource" NOT NULL DEFAULT 'UPLOAD',
    "local_last_modified" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "files_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "upload_sessions" (
    "id" UUID NOT NULL,
    "file_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "s3_upload_id" TEXT,
    "mode" "UploadMode" NOT NULL,
    "part_size_bytes" INTEGER,
    "total_parts" INTEGER,
    "status" "UploadSessionStatus" NOT NULL DEFAULT 'ACTIVE',
    "client_file_fingerprint" TEXT NOT NULL,
    "archive_job_item_id" UUID,
    "started_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_activity_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completed_at" TIMESTAMPTZ(6),
    "failure_reason" TEXT,

    CONSTRAINT "upload_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "archive_jobs" (
    "id" UUID NOT NULL,
    "folder_id" UUID NOT NULL,
    "status" "ArchiveJobStatus" NOT NULL DEFAULT 'PREPARING',
    "local_folder_name" TEXT NOT NULL,
    "total_items" INTEGER NOT NULL DEFAULT 0,
    "total_bytes" BIGINT NOT NULL DEFAULT 0,
    "verified_items" INTEGER NOT NULL DEFAULT 0,
    "failed_items" INTEGER NOT NULL DEFAULT 0,
    "started_by" UUID NOT NULL,
    "report_generated_at" TIMESTAMPTZ(6),
    "cleanup_confirmed_by" UUID,
    "cleanup_confirmed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "archive_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "archive_job_items" (
    "id" UUID NOT NULL,
    "job_id" UUID NOT NULL,
    "relative_path" TEXT NOT NULL,
    "size_bytes" BIGINT NOT NULL,
    "local_last_modified" TIMESTAMPTZ(6) NOT NULL,
    "file_id" UUID,
    "status" "ArchiveItemStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "failure_reason" TEXT,
    "checksum_sha256" TEXT,
    "verified_at" TIMESTAMPTZ(6),

    CONSTRAINT "archive_job_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "download_requests" (
    "id" UUID NOT NULL,
    "file_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "size_bytes" BIGINT NOT NULL,
    "estimate_retrieval_usd" DECIMAL(12,4) NOT NULL,
    "estimate_transfer_usd" DECIMAL(12,4) NOT NULL,
    "estimate_total_usd" DECIMAL(12,4) NOT NULL,
    "status" "DownloadStatus" NOT NULL DEFAULT 'ESTIMATED',
    "strong_warning_shown" BOOLEAN NOT NULL DEFAULT false,
    "confirmed_at" TIMESTAMPTZ(6),
    "url_issued_at" TIMESTAMPTZ(6),
    "url_expires_at" TIMESTAMPTZ(6),
    "purpose" TEXT,
    "ip_address" TEXT,
    "user_agent" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "download_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "activity_logs" (
    "id" BIGSERIAL NOT NULL,
    "occurred_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "user_id" UUID,
    "actor_email" TEXT,
    "action" TEXT NOT NULL,
    "entity_type" TEXT,
    "entity_id" TEXT,
    "result" "ActivityResult" NOT NULL DEFAULT 'SUCCESS',
    "ip_address" TEXT,
    "user_agent" TEXT,
    "request_id" TEXT,
    "details" JSONB,

    CONSTRAINT "activity_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE UNIQUE INDEX "users_entra_object_id_key" ON "users"("entra_object_id");

-- CreateIndex
CREATE INDEX "users_is_blocked_idx" ON "users"("is_blocked");

-- CreateIndex
CREATE INDEX "folders_parent_id_idx" ON "folders"("parent_id");

-- CreateIndex
CREATE INDEX "files_folder_id_idx" ON "files"("folder_id");

-- CreateIndex
CREATE INDEX "files_status_idx" ON "files"("status");

-- CreateIndex
CREATE INDEX "files_uploaded_by_idx" ON "files"("uploaded_by");

-- CreateIndex
CREATE INDEX "files_kind_idx" ON "files"("kind");

-- CreateIndex
CREATE INDEX "files_uploaded_at_idx" ON "files"("uploaded_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "files_s3_bucket_s3_key_key" ON "files"("s3_bucket", "s3_key");

-- CreateIndex
CREATE INDEX "upload_sessions_file_id_idx" ON "upload_sessions"("file_id");

-- CreateIndex
CREATE INDEX "upload_sessions_user_id_status_idx" ON "upload_sessions"("user_id", "status");

-- CreateIndex
CREATE INDEX "upload_sessions_client_file_fingerprint_idx" ON "upload_sessions"("client_file_fingerprint");

-- CreateIndex
CREATE INDEX "upload_sessions_status_last_activity_at_idx" ON "upload_sessions"("status", "last_activity_at");

-- CreateIndex
CREATE INDEX "archive_jobs_folder_id_idx" ON "archive_jobs"("folder_id");

-- CreateIndex
CREATE INDEX "archive_jobs_status_idx" ON "archive_jobs"("status");

-- CreateIndex
CREATE INDEX "archive_job_items_job_id_status_idx" ON "archive_job_items"("job_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "archive_job_items_job_id_relative_path_key" ON "archive_job_items"("job_id", "relative_path");

-- CreateIndex
CREATE INDEX "download_requests_user_id_created_at_idx" ON "download_requests"("user_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "download_requests_file_id_idx" ON "download_requests"("file_id");

-- CreateIndex
CREATE INDEX "download_requests_status_idx" ON "download_requests"("status");

-- CreateIndex
CREATE INDEX "download_requests_created_at_idx" ON "download_requests"("created_at");

-- CreateIndex
CREATE INDEX "activity_logs_occurred_at_idx" ON "activity_logs"("occurred_at" DESC);

-- CreateIndex
CREATE INDEX "activity_logs_user_id_occurred_at_idx" ON "activity_logs"("user_id", "occurred_at" DESC);

-- CreateIndex
CREATE INDEX "activity_logs_entity_type_entity_id_idx" ON "activity_logs"("entity_type", "entity_id");

-- CreateIndex
CREATE INDEX "activity_logs_action_idx" ON "activity_logs"("action");

-- AddForeignKey
ALTER TABLE "folders" ADD CONSTRAINT "folders_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "folders"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "folders" ADD CONSTRAINT "folders_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "files" ADD CONSTRAINT "files_folder_id_fkey" FOREIGN KEY ("folder_id") REFERENCES "folders"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "files" ADD CONSTRAINT "files_uploaded_by_fkey" FOREIGN KEY ("uploaded_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "files" ADD CONSTRAINT "files_deleted_by_fkey" FOREIGN KEY ("deleted_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "upload_sessions" ADD CONSTRAINT "upload_sessions_file_id_fkey" FOREIGN KEY ("file_id") REFERENCES "files"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "upload_sessions" ADD CONSTRAINT "upload_sessions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "upload_sessions" ADD CONSTRAINT "upload_sessions_archive_job_item_id_fkey" FOREIGN KEY ("archive_job_item_id") REFERENCES "archive_job_items"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "archive_jobs" ADD CONSTRAINT "archive_jobs_folder_id_fkey" FOREIGN KEY ("folder_id") REFERENCES "folders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "archive_jobs" ADD CONSTRAINT "archive_jobs_started_by_fkey" FOREIGN KEY ("started_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "archive_jobs" ADD CONSTRAINT "archive_jobs_cleanup_confirmed_by_fkey" FOREIGN KEY ("cleanup_confirmed_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "archive_job_items" ADD CONSTRAINT "archive_job_items_job_id_fkey" FOREIGN KEY ("job_id") REFERENCES "archive_jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "archive_job_items" ADD CONSTRAINT "archive_job_items_file_id_fkey" FOREIGN KEY ("file_id") REFERENCES "files"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "download_requests" ADD CONSTRAINT "download_requests_file_id_fkey" FOREIGN KEY ("file_id") REFERENCES "files"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "download_requests" ADD CONSTRAINT "download_requests_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "activity_logs" ADD CONSTRAINT "activity_logs_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- ─────────────────────────────────────────────────────────────────────────────
-- Extra database rules that Prisma cannot express in schema.prisma
-- ─────────────────────────────────────────────────────────────────────────────

-- Fast "contains" search on file names (needs the pg_trgm extension).
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE INDEX "files_file_name_trgm_idx" ON "files" USING GIN ("file_name" gin_trgm_ops);

-- Fast tag search.
CREATE INDEX "files_tags_gin_idx" ON "files" USING GIN ("tags");

-- Two folders in the same place cannot have the same name (upper/lower case is ignored, like on Windows).
CREATE UNIQUE INDEX "folders_name_unique"
  ON "folders" (COALESCE("parent_id", '00000000-0000-0000-0000-000000000000'::uuid), lower("name"));

-- A live file name is unique inside its folder. Deleted, failed and purged files do not count,
-- so the same name can be uploaded again after a failure or a delete.
CREATE UNIQUE INDEX "files_live_name_unique"
  ON "files" (COALESCE("folder_id", '00000000-0000-0000-0000-000000000000'::uuid), lower("file_name"))
  WHERE "status" NOT IN ('DELETED', 'FAILED', 'PURGED');

-- Only one open archive job per folder.
CREATE UNIQUE INDEX "archive_jobs_one_open_per_folder"
  ON "archive_jobs" ("folder_id")
  WHERE "status" IN ('PREPARING', 'IN_PROGRESS', 'VERIFIED');

-- Emails are stored lowercase.
ALTER TABLE "users" ADD CONSTRAINT "users_email_lowercase" CHECK ("email" = lower("email"));
