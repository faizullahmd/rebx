import { randomUUID } from "crypto";
import fs from "fs/promises";
import path from "path";
import { NextResponse, type NextRequest } from "next/server";
import { requireAdminApi } from "@/lib/blog/admin-auth";
import { defaultUploadBlogImageToSpaces } from "@/lib/blog/images";
import { describeStorageError, getSpacesConfigOptional } from "@/lib/storage";

export const dynamic = "force-dynamic";

const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const ALLOWED_IMAGE_TYPES = new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
  "image/gif",
]);
const NO_STORE_HEADERS = { "Cache-Control": "private, no-store" };

function sanitizeFileName(fileName: string): string {
  const cleaned = fileName.replace(/[^a-zA-Z0-9.\-_]/g, "-").slice(-80);
  return cleaned || "image.png";
}

export async function POST(req: NextRequest) {
  const authResult = await requireAdminApi();
  if (authResult.errorResponse) return authResult.errorResponse;

  try {
    const formData = await req.formData();
    const file = formData.get("file") as File | null;

    if (!file) {
      return NextResponse.json(
        { success: false, error: "No image file provided." },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    if (!ALLOWED_IMAGE_TYPES.has(file.type.toLowerCase())) {
      return NextResponse.json(
        {
          success: false,
          error: "Invalid file type. Allowed: JPG, PNG, WebP, GIF.",
        },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    if (file.size <= 0 || file.size > MAX_IMAGE_BYTES) {
      return NextResponse.json(
        { success: false, error: "Image file must be between 1 byte and 8MB." },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const bytes = Buffer.from(await file.arrayBuffer());
    const safeName = sanitizeFileName(file.name);
    const uniqueName = `${randomUUID()}-${safeName}`;
    const spacesConfig = getSpacesConfigOptional();

    if (spacesConfig) {
      const publicUrl = await defaultUploadBlogImageToSpaces({
        key: `blog/manual/${uniqueName}`,
        bytes,
        contentType: file.type,
      });

      if (!publicUrl) {
        return NextResponse.json(
          { success: false, error: "Failed to upload image to cloud storage." },
          { status: 500, headers: NO_STORE_HEADERS }
        );
      }

      return NextResponse.json(
        {
          success: true,
          data: {
            url: publicUrl,
            fileName: file.name,
            size: file.size,
            storage: "spaces",
          },
        },
        { status: 201, headers: NO_STORE_HEADERS }
      );
    }

    if (process.env.NODE_ENV === "production") {
      return NextResponse.json(
        {
          success: false,
          error:
            "DigitalOcean Spaces is not configured for production image uploads.",
        },
        { status: 503, headers: NO_STORE_HEADERS }
      );
    }

    const localDir = path.join(process.cwd(), "public", "uploads", "blog");
    await fs.mkdir(localDir, { recursive: true });
    await fs.writeFile(path.join(localDir, uniqueName), bytes);

    return NextResponse.json(
      {
        success: true,
        data: {
          url: `/uploads/blog/${uniqueName}`,
          fileName: file.name,
          size: file.size,
          storage: "local",
        },
      },
      { status: 201, headers: NO_STORE_HEADERS }
    );
  } catch (error) {
    const detail = describeStorageError(error);
    console.error("Admin blog image upload error:", detail, error);
    return NextResponse.json(
      { success: false, error: detail },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
