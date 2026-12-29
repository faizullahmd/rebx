"use client";

import { useState } from "react";

interface ManualPreviewImage {
  type: "cover" | "inline";
  section?: string;
  alt: string;
  caption?: string;
  prompt?: string;
  url?: string;
}

interface ParsedManualPreview {
  title: string;
  slug: string;
  excerpt: string;
  content: string;
  seoTitle: string;
  metaDescription: string;
  category: string;
  tags: string[];
  keywords: string[];
  images: ManualPreviewImage[];
  wordCount: number;
  readingTimeMinutes: number;
}

const EXAMPLE_MANUAL_JSON = JSON.stringify(
  {
    title: "Important Legal Documents Before Buying a Flat in India",
    slug: "legal-documents-before-buying-a-flat-india",
    excerpt:
      "Learn which important legal documents, RERA records, and title checks to verify before purchasing a flat in India.",
    content: [
      "## Introduction",
      "",
      "Buying a flat in India is a major financial milestone. Before paying a booking advance, buyers and brokers should verify key legal and regulatory records so the transaction stays transparent and dispute-free.",
      "",
      "## Essential Documents to Verify",
      "",
      "Start with the Title Deed and Encumbrance Certificate to confirm clear ownership and ensure there are no pending mortgages or legal claims. For under-construction or newly launched projects, verify the RERA registration number on the official state RERA portal.",
      "",
      "## Practical Tips for Homebuyers",
      "",
      "Request copies of the sanctioned building plan, commencement certificate, and occupancy certificate (for ready-to-move homes). Compare the carpet area mentioned in the Agreement for Sale against the developer's RERA filing, and [Explore verified listings](/listings) on REBX before finalizing.",
      "",
      "## Conclusion",
      "",
      "A structured legal checklist protects your investment and keeps negotiations smooth from booking to registration.",
    ].join("\n"),
    seoTitle: "Legal Documents to Check Before Buying a Flat | REBX",
    metaDescription:
      "Understand the important legal documents, RERA checks, and certificates to verify before buying a flat in India.",
    category: "Buyer Guide",
    tags: ["Real Estate", "Home Buying", "RERA"],
    keywords: ["property documents", "flat purchase", "RERA checklist"],
    images: [
      {
        type: "cover",
        alt: "Indian homebuyer reviewing property documents",
        prompt:
          "Bright natural photorealistic Indian real-estate editorial photograph of a family reviewing flat documents with an advisor in a sunlit apartment",
      },
      {
        type: "inline",
        section: "Essential Documents to Verify",
        alt: "Property documents and floor plan on a desk",
        prompt:
          "Bright natural photorealistic Indian real-estate editorial photograph of architectural floor plans and legal folders on a wooden desk",
      },
    ],
  },
  null,
  2
);

function countWordsSimple(text: string): number {
  const m = text.trim().match(/\S+/g);
  return m ? m.length : 0;
}

function slugifySimple(text: string): string {
  return (
    text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/(^-|-$)/g, "")
      .slice(0, 180) || "rebx-real-estate-guide"
  );
}

export default function ManualBlogCreator({
  onCreated,
}: {
  onCreated: (createdPostId: string, message: string) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [jsonText, setJsonText] = useState("");
  const [validationError, setValidationError] = useState<string | null>(null);
  const [preview, setPreview] = useState<ParsedManualPreview | null>(null);
  const [uploadingIdx, setUploadingIdx] = useState<number | "new" | null>(null);
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);

  async function handleCopyPrompt(promptText: string, idx: number) {
    try {
      await navigator.clipboard.writeText(promptText);
      setCopiedIdx(idx);
      setTimeout(() => setCopiedIdx((curr) => (curr === idx ? null : curr)), 2000);
    } catch {
      setValidationError("Unable to copy to clipboard in this browser.");
    }
  }

  function parseAndValidateJson(raw: string): ParsedManualPreview | null {
    setValidationError(null);
    if (!raw.trim()) {
      setValidationError("Please paste your ChatGPT blog JSON first.");
      setPreview(null);
      return null;
    }

    let obj: Record<string, unknown>;
    try {
      const cleaned = raw
        .trim()
        .replace(/^```(?:json)?\s*/i, "")
        .replace(/\s*```$/i, "")
        .trim();
      const parsed = JSON.parse(cleaned);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new Error("Root JSON value must be an object.");
      }
      obj = parsed as Record<string, unknown>;
    } catch (err) {
      setValidationError(
        err instanceof Error
          ? `Invalid JSON syntax: ${err.message}`
          : "Invalid JSON syntax."
      );
      setPreview(null);
      return null;
    }

    const title = typeof obj.title === "string" ? obj.title.trim() : "";
    const excerpt = typeof obj.excerpt === "string" ? obj.excerpt.trim() : "";
    const content = typeof obj.content === "string" ? obj.content.trim() : "";
    const seoTitle = typeof obj.seoTitle === "string" ? obj.seoTitle.trim() : "";
    const metaDescription =
      typeof obj.metaDescription === "string" ? obj.metaDescription.trim() : "";
    const category = typeof obj.category === "string" ? obj.category.trim() : "";
    const slug =
      typeof obj.slug === "string" && obj.slug.trim()
        ? slugifySimple(obj.slug.trim())
        : slugifySimple(title);

    const tags = Array.isArray(obj.tags)
      ? obj.tags.filter((t): t is string => typeof t === "string" && t.trim().length > 0)
      : [];
    const keywords = Array.isArray(obj.keywords)
      ? obj.keywords.filter((k): k is string => typeof k === "string" && k.trim().length > 0)
      : [];

    const errors: string[] = [];
    if (title.length < 10) errors.push("title must be at least 10 characters.");
    if (excerpt.length < 20) errors.push("excerpt must be at least 20 characters.");
    if (content.length < 200) errors.push("content must be at least 200 characters.");
    if (seoTitle.length < 10) errors.push("seoTitle must be at least 10 characters.");
    if (metaDescription.length < 40 || metaDescription.length > 320) {
      errors.push("metaDescription must be between 40 and 320 characters.");
    }
    if (category.length < 2) errors.push("category is required.");
    if (tags.length === 0) errors.push("tags must include at least 1 tag.");

    const rawImages = Array.isArray(obj.images) ? obj.images : [];
    const images: ManualPreviewImage[] = [];
    rawImages.forEach((entry, idx) => {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
        errors.push(`images[${idx}] must be an object.`);
        return;
      }
      const imgObj = entry as Record<string, unknown>;
      const url = typeof imgObj.url === "string" ? imgObj.url.trim() : undefined;
      const prompt = typeof imgObj.prompt === "string" ? imgObj.prompt.trim() : undefined;
      const alt = typeof imgObj.alt === "string" ? imgObj.alt.trim() : "";

      if (alt.length < 2) {
        errors.push(`images[${idx}].alt must be at least 2 characters.`);
      }
      if (!url && !prompt) {
        errors.push(`images[${idx}] must provide either a url or a prompt.`);
      }
      if (
        url &&
        !url.startsWith("https://") &&
        !url.startsWith("http://") &&
        !url.startsWith("/uploads/")
      ) {
        errors.push(`images[${idx}].url must start with https://, http://, or /uploads/.`);
      }

      images.push({
        type: imgObj.type === "cover" ? "cover" : "inline",
        section: typeof imgObj.section === "string" ? imgObj.section : undefined,
        alt: alt || title,
        caption: typeof imgObj.caption === "string" ? imgObj.caption : undefined,
        prompt,
        url,
      });
    });

    if (errors.length > 0) {
      setValidationError(errors.join(" "));
      setPreview(null);
      return null;
    }

    const wordCount = countWordsSimple(content);
    const readingTimeMinutes = Math.max(1, Math.round(wordCount / 160));
    const parsedPreview: ParsedManualPreview = {
      title,
      slug,
      excerpt,
      content,
      seoTitle,
      metaDescription,
      category,
      tags,
      keywords,
      images,
      wordCount,
      readingTimeMinutes,
    };
    setPreview(parsedPreview);
    return parsedPreview;
  }

  async function handleImageUpload(file: File, targetIndex: number | "new") {
    setUploadingIdx(targetIndex);
    setValidationError(null);
    try {
      const formData = new FormData();
      formData.append("file", file);

      const res = await fetch("/api/admin/blog/upload-image", {
        method: "POST",
        body: formData,
      });
      const json = await res.json();
      if (!res.ok || !json.success || !json.data?.url) {
        throw new Error(json.error || "Image upload failed");
      }

      const uploadedUrl = json.data.url as string;
      const parsed = JSON.parse(jsonText) as Record<string, unknown>;
      const existingImages = Array.isArray(parsed.images) ? [...parsed.images] : [];

      if (targetIndex === "new") {
        existingImages.push({
          type: existingImages.length === 0 ? "cover" : "inline",
          alt: preview?.title || "REBX real estate guide",
          url: uploadedUrl,
        });
      } else if (existingImages[targetIndex] && typeof existingImages[targetIndex] === "object") {
        existingImages[targetIndex] = {
          ...(existingImages[targetIndex] as Record<string, unknown>),
          url: uploadedUrl,
        };
      }

      const updatedObj = { ...parsed, images: existingImages };
      const updatedRaw = JSON.stringify(updatedObj, null, 2);
      setJsonText(updatedRaw);
      parseAndValidateJson(updatedRaw);
    } catch (err) {
      setValidationError(
        err instanceof Error ? err.message : "Failed to upload image"
      );
    } finally {
      setUploadingIdx(null);
    }
  }

  async function handleSaveManual() {
    const validated = parseAndValidateJson(jsonText);
    if (!validated) return;

    setSaving(true);
    setValidationError(null);
    try {
      const cleanedJson = jsonText
        .trim()
        .replace(/^```(?:json)?\s*/i, "")
        .replace(/\s*```$/i, "")
        .trim();

      const res = await fetch("/api/admin/blog/manual", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: cleanedJson,
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || "Failed to save manual blog article");
      }

      const createdId = json.data?.id as string;
      setJsonText("");
      setPreview(null);
      setOpen(false);
      await onCreated(
        createdId,
        `Manual article "${validated.title}" saved as PENDING_REVIEW.`
      );
    } catch (err) {
      setValidationError(
        err instanceof Error ? err.message : "Failed to save article"
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="rounded-xl border border-neutral-200 bg-white p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <span className="inline-block rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-800">
            Option A &middot; No Gemini Key Required
          </span>
          <h2 className="mt-1 text-sm font-semibold text-neutral-900">
            Manual Blog Creation (ChatGPT JSON)
          </h2>
          <p className="text-xs text-neutral-500">
            Paste structured JSON prepared by ChatGPT (recommended 700–800
            words, ~5 min read, with introduction, clear <code>##</code>{" "}
            headings, practical examples/checklist, conclusion, and CTA),
            validate &amp; preview, upload optional images, and save as{" "}
            <code>PENDING_REVIEW</code>.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setOpen((prev) => !prev)}
          className="rounded-lg bg-emerald-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-800"
        >
          {open ? "Close Manual Creator" : "+ Create Manual Blog"}
        </button>
      </div>

      {open && (
        <div className="mt-4 space-y-4 border-t border-neutral-200 pt-4">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setJsonText(EXAMPLE_MANUAL_JSON);
                parseAndValidateJson(EXAMPLE_MANUAL_JSON);
              }}
              className="rounded-lg border border-neutral-300 bg-neutral-50 px-3 py-1.5 text-xs font-medium text-neutral-700 hover:bg-neutral-100"
            >
              Load Example JSON
            </button>
            <button
              type="button"
              onClick={() => parseAndValidateJson(jsonText)}
              className="rounded-lg bg-neutral-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-neutral-800"
            >
              Validate &amp; Preview JSON
            </button>
            {preview && (
              <button
                type="button"
                disabled={saving}
                onClick={handleSaveManual}
                className="rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                {saving ? "Saving..." : "Save Draft (Pending Review)"}
              </button>
            )}
          </div>

          {validationError && (
            <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800">
              {validationError}
            </div>
          )}

          <div className="grid gap-4 lg:grid-cols-2">
            <div>
              <label className="text-xs font-semibold text-neutral-700">
                Paste Blog JSON
              </label>
              <textarea
                rows={16}
                value={jsonText}
                onChange={(e) => setJsonText(e.target.value)}
                placeholder='{"title": "...", "excerpt": "...", "content": "## Introduction...", ...}'
                className="mt-1 w-full rounded-lg border border-neutral-300 bg-neutral-50 p-3 font-mono text-xs leading-5 text-neutral-900"
              />
            </div>

            <div className="rounded-lg border border-neutral-200 bg-neutral-50 p-4">
              {!preview ? (
                <p className="text-xs text-neutral-500">
                  Click <strong>Validate &amp; Preview JSON</strong> to inspect the
                  article, SEO metadata, word count, and image prompts before saving.
                </p>
              ) : (
                <div className="space-y-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-200 pb-2">
                    <span className="font-semibold text-emerald-800">
                      Valid JSON &middot; {preview.wordCount} words &middot;{" "}
                      {preview.readingTimeMinutes} min read
                    </span>
                    <span className="rounded-full bg-neutral-200 px-2 py-0.5 text-[11px] font-medium text-neutral-800">
                      {preview.category}
                    </span>
                  </div>

                  <div>
                    <p className="text-sm font-bold text-neutral-900">
                      {preview.title}
                    </p>
                    <p className="text-[11px] text-neutral-500">
                      Slug: /blog/{preview.slug}
                    </p>
                    <p className="mt-1 text-neutral-700">{preview.excerpt}</p>
                  </div>

                  <div className="rounded border border-neutral-200 bg-white p-2.5">
                    <p>
                      <strong>SEO Title:</strong> {preview.seoTitle}
                    </p>
                    <p className="mt-1">
                      <strong>Meta Description:</strong> {preview.metaDescription}
                    </p>
                    <p className="mt-1">
                      <strong>Tags:</strong> {preview.tags.join(", ")}
                    </p>
                  </div>

                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <p className="font-semibold text-neutral-800">
                        Images &amp; Prompts ({preview.images.length})
                      </p>
                      <label className="cursor-pointer rounded border border-neutral-300 bg-white px-2 py-1 text-[11px] font-medium text-neutral-700 hover:bg-neutral-100">
                        {uploadingIdx === "new" ? "Uploading..." : "+ Upload Image"}
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp,image/gif"
                          className="hidden"
                          disabled={uploadingIdx !== null}
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) void handleImageUpload(f, "new");
                          }}
                        />
                      </label>
                    </div>

                    {preview.images.map((img, idx) => (
                      <div
                        key={idx}
                        className="rounded border border-neutral-200 bg-white p-2.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold uppercase text-neutral-700">
                            {img.type} {img.section ? `· ${img.section}` : ""}
                          </span>
                          <div className="flex items-center gap-1.5">
                            {img.prompt ? (
                              <button
                                type="button"
                                onClick={() => handleCopyPrompt(img.prompt!, idx)}
                                className="rounded border border-neutral-300 bg-neutral-50 px-2 py-0.5 text-[11px] font-medium text-neutral-700 hover:bg-neutral-100"
                              >
                                {copiedIdx === idx ? "Copied!" : "Copy Prompt"}
                              </button>
                            ) : null}
                            <label className="cursor-pointer rounded border border-neutral-300 px-2 py-0.5 text-[11px] font-medium text-neutral-700 hover:bg-neutral-100">
                              {uploadingIdx === idx
                                ? "Uploading..."
                                : img.url
                                  ? "Replace Image"
                                  : "Upload Image"}
                              <input
                                type="file"
                                accept="image/png,image/jpeg,image/webp,image/gif"
                                className="hidden"
                                disabled={uploadingIdx !== null}
                                onChange={(e) => {
                                  const f = e.target.files?.[0];
                                  if (f) void handleImageUpload(f, idx);
                                }}
                              />
                            </label>
                          </div>
                        </div>
                        <p className="mt-1 text-neutral-600">Alt: {img.alt}</p>
                        {img.url ? (
                          <img
                            src={img.url}
                            alt={img.alt}
                            className="mt-1.5 h-24 w-full rounded object-cover"
                          />
                        ) : (
                          <p className="mt-1 text-amber-700">
                            Prompt only (not generated): {img.prompt}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>

                  <div className="max-h-48 overflow-y-auto whitespace-pre-wrap rounded border border-neutral-200 bg-white p-2.5 text-neutral-800">
                    {preview.content}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
