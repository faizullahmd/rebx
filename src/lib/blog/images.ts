import { GoogleGenAI } from "@google/genai";
import { PutObjectCommand } from "@aws-sdk/client-s3";
import {
  buildSpacesPublicUrl,
  createSpacesClient,
  getSpacesConfigOptional,
} from "@/lib/storage";
import type { BlogImageItem } from "@/lib/data/blog";

export interface SceneImageCandidate {
  title: string;
  imageUrl: string | null;
  imagePath: string | null;
  imagePrompt: string;
}

export type GenerateImageFn = (prompt: string) => Promise<{
  bytes: Buffer;
  mimeType: string;
} | null>;

export type UploadImageFn = (params: {
  key: string;
  bytes: Buffer;
  contentType: string;
}) => Promise<string | null>;

export function isPubliclyUsableImageUrl(url: string | null | undefined): url is string {
  if (!url) return false;
  const trimmed = url.trim();
  if (!trimmed) return false;
  // Admin-authenticated preview endpoints cannot be rendered on public /blog pages
  if (trimmed.startsWith("/api/admin/")) return false;
  return (
    trimmed.startsWith("https://") ||
    trimmed.startsWith("http://") ||
    trimmed.startsWith("/uploads/")
  );
}

/**
 * Collects up to 3 unique, publicly usable images from existing VideoScene records.
 */
export function selectReusableSceneImages(
  scenes: SceneImageCandidate[],
  articleTitle: string
): BlogImageItem[] {
  const seen = new Set<string>();
  const images: BlogImageItem[] = [];

  for (const scene of scenes) {
    if (images.length >= 3) break;
    const candidate = scene.imageUrl?.trim();
    if (!isPubliclyUsableImageUrl(candidate)) continue;
    if (seen.has(candidate)) continue;

    seen.add(candidate);
    images.push({
      url: candidate,
      alt: scene.title || articleTitle,
      caption: scene.title || undefined,
      source: "video_scene",
    });
  }

  return images;
}

export async function defaultGenerateSupplementaryImage(
  prompt: string
): Promise<{ bytes: Buffer; mimeType: string } | null> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;

  const imageModel =
    process.env.GEMINI_IMAGE_MODEL?.trim() || "imagen-3.0-generate-002";

  try {
    const ai = new GoogleGenAI({ apiKey });
    const response = await ai.models.generateImages({
      model: imageModel,
      prompt: `${prompt}. Bright, natural, photorealistic Indian real-estate editorial photography, clean architectural lighting, no text or watermarks.`,
      config: {
        numberOfImages: 1,
        aspectRatio: "16:9",
        outputMimeType: "image/png",
      },
    });

    const b64 = response.generatedImages?.[0]?.image?.imageBytes;
    if (!b64) return null;
    return {
      bytes: Buffer.from(b64, "base64"),
      mimeType: "image/png",
    };
  } catch (err) {
    console.warn("Supplementary Gemini image generation skipped:", err);
    return null;
  }
}

export async function defaultUploadBlogImageToSpaces(params: {
  key: string;
  bytes: Buffer;
  contentType: string;
}): Promise<string | null> {
  const config = getSpacesConfigOptional();
  if (!config) return null;

  const client = createSpacesClient(config);
  await client.send(
    new PutObjectCommand({
      Bucket: config.bucket,
      Key: params.key,
      Body: params.bytes,
      ContentType: params.contentType,
      ACL: "public-read",
      CacheControl: "public, max-age=31536000, immutable",
    })
  );

  return buildSpacesPublicUrl(params.key, config);
}

/**
 * Reuses suitable existing VideoScene images whenever possible; if none are
 * publicly usable, generates a supplementary editorial image via Gemini and
 * stores it in DigitalOcean Spaces.
 */
export async function resolveAndPrepareBlogImages(params: {
  projectId: string;
  articleTitle: string;
  scenes: SceneImageCandidate[];
  fallbackImagePrompt?: string;
  generateImageFn?: GenerateImageFn;
  uploadImageFn?: UploadImageFn;
}): Promise<{
  coverImageUrl: string | null;
  images: BlogImageItem[];
}> {
  const reused = selectReusableSceneImages(params.scenes, params.articleTitle);
  if (reused.length > 0) {
    return {
      coverImageUrl: reused[0].url,
      images: reused,
    };
  }

  const prompt =
    params.fallbackImagePrompt?.trim() ||
    params.scenes.find((s) => s.imagePrompt?.trim())?.imagePrompt?.trim() ||
    `Editorial Indian real estate photography illustrating: ${params.articleTitle}`;

  const generateFn = params.generateImageFn ?? defaultGenerateSupplementaryImage;
  const uploadFn = params.uploadImageFn ?? defaultUploadBlogImageToSpaces;

  try {
    const generated = await generateFn(prompt);
    if (!generated) {
      return { coverImageUrl: null, images: [] };
    }

    const key = `blog/generated/${params.projectId}-${Date.now()}.png`;
    const publicUrl = await uploadFn({
      key,
      bytes: generated.bytes,
      contentType: generated.mimeType,
    });

    if (!publicUrl) {
      return { coverImageUrl: null, images: [] };
    }

    const item: BlogImageItem = {
      url: publicUrl,
      alt: params.articleTitle,
      caption: params.articleTitle,
      source: "gemini_generated",
    };

    return {
      coverImageUrl: publicUrl,
      images: [item],
    };
  } catch (err) {
    console.warn("Failed to generate/upload supplementary blog image:", err);
    return { coverImageUrl: null, images: [] };
  }
}
