import crypto from "crypto";
import fs from "fs/promises";
import path from "path";
import { NextResponse } from "next/server";
import { PutObjectCommand } from "@aws-sdk/client-s3";
import { getMobileAuthUser } from "@/lib/mobile-auth";
import {
  buildSpacesPublicUrl,
  createSpacesClient,
  getSpacesConfigOptional,
} from "@/lib/storage";

export const dynamic = "force-dynamic";

const ALLOWED_TYPES = new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
  "image/gif",
]);
const MAX_BYTES = 8 * 1024 * 1024; // 8 MB

function sanitizeExt(filename: string, mime: string): string {
  const fromName = path.extname(filename).toLowerCase().replace(/[^.a-z0-9]/g, "");
  if (fromName && [".jpg", ".jpeg", ".png", ".webp", ".gif"].includes(fromName)) {
    return fromName;
  }
  if (mime.includes("png")) return ".png";
  if (mime.includes("webp")) return ".webp";
  if (mime.includes("gif")) return ".gif";
  return ".jpg";
}

export async function POST(req: Request) {
  const user = await getMobileAuthUser(req);
  if (!user) {
    return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
  }
  if (!["AGENT", "DEVELOPER", "ADMIN"].includes(user.role)) {
    return NextResponse.json(
      { success: false, error: "Only agents, developers, or admins can upload property photos." },
      { status: 403 }
    );
  }

  try {
    let bytes: Buffer;
    let contentType = "image/jpeg";
    let originalName = "photo.jpg";

    const reqContentType = req.headers.get("content-type") || "";
    if (reqContentType.includes("application/json")) {
      const body = await req.json().catch(() => null);
      const rawBase64 = typeof body?.base64 === "string" ? body.base64.trim() : "";
      if (!rawBase64) {
        return NextResponse.json(
          { success: false, error: "Image data is missing." },
          { status: 400 }
        );
      }

      const cleanedBase64 = rawBase64.replace(/^data:[^;]+;base64,/, "");
      bytes = Buffer.from(cleanedBase64, "base64");
      contentType =
        typeof body?.mimeType === "string" && body.mimeType.trim()
          ? body.mimeType.trim().toLowerCase()
          : "image/jpeg";
      originalName =
        typeof body?.filename === "string" && body.filename.trim()
          ? body.filename.trim()
          : "photo.jpg";
    } else {
      const formData = await req.formData();
      const file = formData.get("file");
      if (!(file instanceof File)) {
        return NextResponse.json(
          { success: false, error: "Please attach an image file." },
          { status: 400 }
        );
      }
      bytes = Buffer.from(await file.arrayBuffer());
      contentType = file.type.toLowerCase();
      originalName = file.name;
    }

    if (!ALLOWED_TYPES.has(contentType)) {
      return NextResponse.json(
        { success: false, error: "Only JPG, PNG, WebP, or GIF images are supported." },
        { status: 400 }
      );
    }

    if (bytes.length === 0 || bytes.length > MAX_BYTES) {
      return NextResponse.json(
        { success: false, error: "Image must be between 1 byte and 8 MB." },
        { status: 400 }
      );
    }

    const ext = sanitizeExt(originalName, contentType);
    const filename = `${crypto.randomUUID()}${ext}`;

    const spacesConfig = getSpacesConfigOptional();
    if (spacesConfig) {
      const key = `listings/${filename}`;
      const client = createSpacesClient(spacesConfig);
      await client.send(
        new PutObjectCommand({
          Bucket: spacesConfig.bucket,
          Key: key,
          Body: bytes,
          ContentType: contentType,
          ACL: "public-read",
          CacheControl: "public, max-age=31536000, immutable",
        })
      );
      const url = buildSpacesPublicUrl(key, spacesConfig);
      return NextResponse.json({ success: true, data: { url } });
    }

    // Local development fallback when Spaces is not configured
    const uploadDir = path.join(process.cwd(), "public", "uploads", "listings");
    await fs.mkdir(uploadDir, { recursive: true });
    await fs.writeFile(path.join(uploadDir, filename), bytes);
    return NextResponse.json({
      success: true,
      data: { url: `/uploads/listings/${filename}` },
    });
  } catch (error) {
    console.error("POST /api/mobile/upload-image error:", error);
    return NextResponse.json(
      { success: false, error: "Failed to upload image." },
      { status: 500 }
    );
  }
}
