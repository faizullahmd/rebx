import "server-only";

import path from "path";
import fs from "fs/promises";
import { GetObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { prisma } from "@/lib/prisma";
import { s3Client, SPACES_BUCKET, getSpacesConfigOptional } from "@/lib/storage";

export function getPrivateVideoStudioDir(): string {
  return path.join(process.cwd(), "storage", "video-studio");
}

export function getPublishingStorageProvider(): "spaces" | "local" {
  const explicit = process.env.STORAGE_PROVIDER?.toLowerCase().trim();
  const isProd = process.env.NODE_ENV === "production";

  if (isProd) {
    if (explicit === "local" || explicit === "filesystem") {
      throw new Error(
        `Invalid storage configuration: STORAGE_PROVIDER="${explicit}" is not allowed in production.`
      );
    }
    return "spaces";
  }

  if (explicit === "spaces" || explicit === "s3") {
    return "spaces";
  }

  return "local";
}
import {
  AssetPreparationError,
  type PreparedVideoAsset,
  type SocialPublishJob,
  type WorkerLogger,
} from "./types";

export interface PublishingAssetServiceOptions {
  signedUrlExpiresInSeconds?: number;
  logger?: WorkerLogger;
}

/**
 * Service responsible for resolving and preparing video render outputs for publishing.
 * Supports DigitalOcean Spaces presigned URLs and local filesystem paths (dev/testing).
 *
 * Security & Invariant Rules:
 * - Checks video render job completion and project ownership before accessing media.
 * - DigitalOcean Spaces uses short-lived presigned GET URLs (default 900s).
 * - Never returns or logs raw cloud storage credentials or persistent tokens.
 * - Local filesystem paths are verified to strictly reside within private storage root
 *   to eliminate directory traversal attacks.
 */
export class PublishingAssetService {
  private readonly signedUrlExpiresInSeconds: number;
  private readonly logger?: WorkerLogger;

  constructor(options?: PublishingAssetServiceOptions) {
    this.signedUrlExpiresInSeconds = options?.signedUrlExpiresInSeconds ?? 900;
    this.logger = options?.logger;
  }

  /**
   * Prepares a video asset for a given publishing job.
   */
  public async prepareAsset(job: SocialPublishJob): Promise<PreparedVideoAsset> {
    if (!job.renderJobId) {
      throw new AssetPreparationError(`Publish job "${job.id}" has no associated renderJobId.`);
    }
    const renderJobId = job.renderJobId;

    if (!job.projectId) {
      throw new AssetPreparationError(
        `Publish job "${job.id}" has no associated projectId.`,
        renderJobId
      );
    }
    const projectId = job.projectId;

    // 1. Fetch render job and verify validity
    const renderJob = await prisma.videoRenderJob.findUnique({
      where: { id: renderJobId },
    });

    if (!renderJob) {
      throw new AssetPreparationError(
        `Render job "${renderJobId}" not found for publish job "${job.id}".`,
        renderJobId
      );
    }

    if (renderJob.status !== "COMPLETED") {
      throw new AssetPreparationError(
        `Render job "${renderJobId}" is not COMPLETED (status: ${renderJob.status}). Cannot publish incomplete render.`,
        renderJobId
      );
    }

    if (renderJob.projectId !== projectId) {
      throw new AssetPreparationError(
        `Render job "${renderJobId}" belongs to project "${renderJob.projectId}", not "${projectId}".`,
        renderJobId
      );
    }

    // 2. Resolve storage output key
    const rawOutputKey =
      renderJob.outputStorageKey ||
      ((job.contentSnapshot as Record<string, unknown> | null)?.videoUrl as string | undefined);

    if (!rawOutputKey || typeof rawOutputKey !== "string" || !rawOutputKey.trim()) {
      throw new AssetPreparationError(
        `Render job "${renderJobId}" does not have a valid output storage key.`,
        renderJobId
      );
    }

    const outputKey = rawOutputKey.trim();

    // Prevent path traversal characters
    if (outputKey.includes("..") || /[\0\r\n]/.test(outputKey)) {
      throw new AssetPreparationError(
        `Render job output storage key contains illegal path traversal characters: "${outputKey}".`,
        renderJobId
      );
    }

    // Determine storage provider
    let provider: "spaces" | "local" = "spaces";
    if (outputKey.startsWith("local-private:")) {
      provider = "local";
    } else if (outputKey.startsWith("video-studio/")) {
      const explicit = process.env.STORAGE_PROVIDER?.toLowerCase().trim();
      if (explicit === "local" || explicit === "filesystem") {
        provider = "local";
      } else {
        provider = "spaces";
      }
    } else {
      try {
        provider = getPublishingStorageProvider();
      } catch {
        provider = "local";
      }
    }

    const durationSec = job.historicalVideoDuration ?? null;
    const aspectRatio = job.historicalVideoAspectRatio ?? null;

    // 3. Handle local private filesystem storage
    if (provider === "local" || outputKey.startsWith("local-private:")) {
      const privateStudioRoot = getPrivateVideoStudioDir();
      let filename: string;
      let targetDir: string;

      if (outputKey.startsWith("local-private:")) {
        filename = outputKey.slice("local-private:".length);
        targetDir = privateStudioRoot;
      } else {
        // e.g. video-studio/<projectId>/renders/render_<jobId>.mp4
        targetDir = path.join(privateStudioRoot, projectId, "renders");
        filename = path.posix.basename(outputKey);
      }

      // Security check: filename must not traverse or contain slashes
      if (!filename || filename === "." || filename === ".." || /[\\/\0]/.test(filename)) {
        throw new AssetPreparationError(
          `Invalid local asset filename extracted from output key: "${outputKey}".`,
          renderJobId
        );
      }

      const candidatePath = path.join(targetDir, filename);
      // Path traversal containment check
      const normalizedRoot = path.resolve(privateStudioRoot);
      const normalizedPath = path.resolve(candidatePath);

      if (!normalizedPath.startsWith(normalizedRoot + path.sep) && normalizedPath !== normalizedRoot) {
        throw new AssetPreparationError(
          `Resolved local asset path escaped private storage root.`,
          renderJobId
        );
      }

      // Verify file existence on disk
      try {
        const stat = await fs.stat(candidatePath);
        this.logger?.debug("Prepared local video asset", {
          jobId: job.id,
          renderJobId,
          provider: "local",
          fileSizeBytes: stat.size,
        });

        return {
          provider: "local",
          localFilePath: candidatePath,
          durationSec,
          aspectRatio,
          format: "mp4",
          contentLengthBytes: stat.size,
        };
      } catch (err) {
        throw new AssetPreparationError(
          `Render output file not found on disk at "${candidatePath}".`,
          renderJobId,
          err
        );
      }
    }

    // 4. Handle DigitalOcean Spaces storage
    const spacesConfig = getSpacesConfigOptional();
    const bucketName =
      spacesConfig?.bucket || process.env.SPACES_BUCKET || SPACES_BUCKET || (process.env.NODE_ENV !== "production" ? "rebx-media" : "");

    if (!bucketName) {
      throw new AssetPreparationError(
        `DigitalOcean Spaces bucket is not configured. Missing SPACES_BUCKET.`,
        renderJobId
      );
    }

    const cleanKey = outputKey.replace(/^\/+/, "");

    try {
      const command = new GetObjectCommand({
        Bucket: bucketName,
        Key: cleanKey,
      });

      const signedUrl = await getSignedUrl(s3Client, command, {
        expiresIn: this.signedUrlExpiresInSeconds,
      });

      this.logger?.debug("Prepared Spaces presigned video asset URL", {
        jobId: job.id,
        renderJobId,
        provider: "spaces",
        bucket: bucketName,
        expiresInSec: this.signedUrlExpiresInSeconds,
      });

      return {
        provider: "spaces",
        assetUrl: signedUrl,
        durationSec,
        aspectRatio,
        format: "mp4",
      };
    } catch (err) {
      throw new AssetPreparationError(
        `Failed to generate presigned GET URL for Spaces key "${cleanKey}".`,
        renderJobId,
        err
      );
    }
  }
}
