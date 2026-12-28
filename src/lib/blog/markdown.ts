import type { BlogImageItem } from "@/lib/data/blog";

export type InlineToken =
  | { type: "text"; text: string }
  | { type: "bold"; text: string }
  | { type: "italic"; text: string }
  | { type: "code"; text: string }
  | { type: "link"; text: string; href: string };

export type MarkdownBlock =
  | { type: "h2"; text: string }
  | { type: "h3"; text: string }
  | { type: "p"; text: string }
  | { type: "ul"; items: string[] }
  | { type: "ol"; items: string[] }
  | { type: "blockquote"; text: string }
  | { type: "hr" };

export function isSafeMarkdownHref(href: string): boolean {
  const trimmed = href.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith("/")) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

export function parseInlineMarkdown(text: string): InlineToken[] {
  const tokens: InlineToken[] = [];
  const pattern =
    /(\[[^\]]+\]\((?:[^()\s]+|\([^)]*\))+\)|\*\*[^*]+\*\*|__[^_]+__|`[^`]+`|\*[^*\n]+\*|_[^_\n]+_)/g;

  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      tokens.push({ type: "text", text: text.slice(lastIndex, match.index) });
    }

    const raw = match[0];
    if (raw.startsWith("[")) {
      const linkMatch = /^\[([^\]]+)\]\((.+)\)$/.exec(raw);
      if (linkMatch && isSafeMarkdownHref(linkMatch[2])) {
        tokens.push({
          type: "link",
          text: linkMatch[1],
          href: linkMatch[2].trim(),
        });
      } else {
        tokens.push({ type: "text", text: linkMatch ? linkMatch[1] : raw });
      }
    } else if (
      (raw.startsWith("**") && raw.endsWith("**")) ||
      (raw.startsWith("__") && raw.endsWith("__"))
    ) {
      tokens.push({ type: "bold", text: raw.slice(2, -2) });
    } else if (raw.startsWith("`") && raw.endsWith("`")) {
      tokens.push({ type: "code", text: raw.slice(1, -1) });
    } else if (
      (raw.startsWith("*") && raw.endsWith("*")) ||
      (raw.startsWith("_") && raw.endsWith("_"))
    ) {
      tokens.push({ type: "italic", text: raw.slice(1, -1) });
    } else {
      tokens.push({ type: "text", text: raw });
    }

    lastIndex = pattern.lastIndex;
  }

  if (lastIndex < text.length) {
    tokens.push({ type: "text", text: text.slice(lastIndex) });
  }

  return tokens;
}

export function parseMarkdownBlocks(content: string): MarkdownBlock[] {
  const lines = content.replace(/\r\n/g, "\n").split("\n");
  const blocks: MarkdownBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const trimmed = lines[i].trim();
    if (!trimmed) {
      i++;
      continue;
    }

    if (/^###\s+/.test(trimmed)) {
      blocks.push({ type: "h3", text: trimmed.replace(/^###\s+/, "").trim() });
      i++;
      continue;
    }

    if (/^##?\s+/.test(trimmed)) {
      blocks.push({ type: "h2", text: trimmed.replace(/^##?\s+/, "").trim() });
      i++;
      continue;
    }

    if (/^(---|\*\*\*|___)$/.test(trimmed)) {
      blocks.push({ type: "hr" });
      i++;
      continue;
    }

    if (/^>\s?/.test(trimmed)) {
      const quoteLines: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i].trim())) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ""));
        i++;
      }
      blocks.push({ type: "blockquote", text: quoteLines.join(" ") });
      continue;
    }

    if (/^[-*]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*]\s+/, ""));
        i++;
      }
      blocks.push({ type: "ul", items });
      continue;
    }

    if (/^\d+\.\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+\.\s+/, ""));
        i++;
      }
      blocks.push({ type: "ol", items });
      continue;
    }

    const paraLines: string[] = [];
    while (i < lines.length) {
      const line = lines[i].trim();
      if (
        !line ||
        /^###?\s+/.test(line) ||
        /^#\s+/.test(line) ||
        /^[-*]\s+/.test(line) ||
        /^\d+\.\s+/.test(line) ||
        /^>\s?/.test(line) ||
        /^(---|\*\*\*|___)$/.test(line)
      ) {
        break;
      }
      paraLines.push(line);
      i++;
    }
    if (paraLines.length > 0) {
      blocks.push({ type: "p", text: paraLines.join(" ") });
    }
  }

  return blocks;
}

export function extractSectionHeadings(content: string): string[] {
  return parseMarkdownBlocks(content)
    .filter((b): b is { type: "h2" | "h3"; text: string } => b.type === "h2" || b.type === "h3")
    .map((b) => b.text);
}

function normalizeSectionKey(input: string): string {
  return input
    .toLowerCase()
    .replace(/^#+\s*/, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export interface PlannedArticleMedia {
  inlineImagesByBlockIndex: Map<number, BlogImageItem[]>;
  galleryImages: BlogImageItem[];
}

/**
 * Places inline images near their matching section headings without repeating
 * the cover image or any inline image. Unmatched extra images remain in galleryImages.
 */
export function planArticleSectionImages(params: {
  blocks: MarkdownBlock[];
  coverImageUrl: string | null;
  images: BlogImageItem[];
}): PlannedArticleMedia {
  const inlineImagesByBlockIndex = new Map<number, BlogImageItem[]>();
  const galleryImages: BlogImageItem[] = [];
  const usedUrls = new Set<string>();

  if (params.coverImageUrl?.trim()) {
    usedUrls.add(params.coverImageUrl.trim());
  }

  const headingIndices: Array<{ index: number; key: string }> = [];
  params.blocks.forEach((block, index) => {
    if (block.type === "h2" || block.type === "h3") {
      headingIndices.push({ index, key: normalizeSectionKey(block.text) });
    }
  });

  for (const img of params.images) {
    const cleanUrl = img.url?.trim();
    if (!cleanUrl || usedUrls.has(cleanUrl)) continue;
    if (img.type === "cover") {
      usedUrls.add(cleanUrl);
      continue;
    }

    const sectionCandidate = img.section?.trim() || img.caption?.trim() || "";
    const targetKey = sectionCandidate ? normalizeSectionKey(sectionCandidate) : "";

    let matchedHeadingIdx: number | null = null;
    if (targetKey) {
      const exact = headingIndices.find((h) => h.key === targetKey);
      if (exact) {
        matchedHeadingIdx = exact.index;
      } else if (targetKey.length >= 6) {
        const partial = headingIndices.find(
          (h) => h.key.includes(targetKey) || targetKey.includes(h.key)
        );
        if (partial) matchedHeadingIdx = partial.index;
      }
    }

    if (matchedHeadingIdx !== null) {
      // Place after the first content block under the matched heading if one exists
      const nextBlock = params.blocks[matchedHeadingIdx + 1];
      const anchorIndex =
        nextBlock && nextBlock.type !== "h2" && nextBlock.type !== "h3"
          ? matchedHeadingIdx + 1
          : matchedHeadingIdx;

      const list = inlineImagesByBlockIndex.get(anchorIndex) ?? [];
      list.push(img);
      inlineImagesByBlockIndex.set(anchorIndex, list);
      usedUrls.add(cleanUrl);
    } else {
      galleryImages.push(img);
      usedUrls.add(cleanUrl);
    }
  }

  return { inlineImagesByBlockIndex, galleryImages };
}
