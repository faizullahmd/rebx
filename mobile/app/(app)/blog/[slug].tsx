import { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Image,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useLocalSearchParams } from "expo-router";
import { fetchBlogBySlug } from "@/api/blog";
import type { BlogDetail, BlogImageItem } from "@/types";
import { resolveMediaUrl } from "@/utils/media";
import { colors } from "@/theme/colors";

function renderBoldText(text: string, keyPrefix: string) {
  const parts = text.split(/(\*\*[^*]+\*\*)/g);
  return parts.map((part, idx) => {
    if (part.startsWith("**") && part.endsWith("**")) {
      return (
        <Text key={`${keyPrefix}-${idx}`} style={styles.bold}>
          {part.slice(2, -2)}
        </Text>
      );
    }
    // Strip markdown link syntax to display readable label on mobile
    const cleaned = part.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1");
    return <Text key={`${keyPrefix}-${idx}`}>{cleaned}</Text>;
  });
}

function normalizeKey(s: string) {
  return s.toLowerCase().replace(/^#+\s*/, "").replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
}

export default function BlogReaderScreen() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  const [post, setPost] = useState<BlogDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!slug) return;
    void (async () => {
      setLoading(true);
      setError(null);
      try {
        const data = await fetchBlogBySlug(slug);
        setPost(data);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to load article.");
      } finally {
        setLoading(false);
      }
    })();
  }, [slug]);

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" color={colors.emerald} />
      </View>
    );
  }

  if (error || !post) {
    return (
      <View style={styles.center}>
        <Text style={styles.error}>{error || "Article not found."}</Text>
      </View>
    );
  }

  const coverUri = resolveMediaUrl(post.coverImageUrl);
  const usedUrls = new Set<string>();
  if (post.coverImageUrl) usedUrls.add(post.coverImageUrl);

  const lines = post.content.replace(/\r\n/g, "\n").split("\n");
  const blocks: Array<{ type: "h2" | "h3" | "p" | "li"; text: string }> = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (trimmed.startsWith("### ")) {
      blocks.push({ type: "h3", text: trimmed.replace(/^###\s+/, "") });
    } else if (trimmed.startsWith("## ") || trimmed.startsWith("# ")) {
      blocks.push({ type: "h2", text: trimmed.replace(/^##?\s+/, "") });
    } else if (/^[-*]\s+/.test(trimmed) || /^\d+\.\s+/.test(trimmed)) {
      blocks.push({
        type: "li",
        text: trimmed.replace(/^([-*]|\d+\.)\s+/, ""),
      });
    } else {
      blocks.push({ type: "p", text: trimmed });
    }
  }

  function popInlineImageForHeading(headingText: string): BlogImageItem | null {
    const hKey = normalizeKey(headingText);
    for (const img of post!.images) {
      if (!img.url || usedUrls.has(img.url) || img.type === "cover") continue;
      const target = img.section || img.caption || "";
      if (!target) continue;
      const tKey = normalizeKey(target);
      if (tKey === hKey || (tKey.length >= 6 && (hKey.includes(tKey) || tKey.includes(hKey)))) {
        usedUrls.add(img.url);
        return img;
      }
    }
    return null;
  }

  const remainingImages = post.images.filter(
    (img) => img.url && !usedUrls.has(img.url) && img.type !== "cover"
  );

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      {post.tags.length > 0 ? (
        <View style={styles.tagsRow}>
          {post.tags.map((tag) => (
            <Text key={tag} style={styles.tag}>
              {tag}
            </Text>
          ))}
        </View>
      ) : null}

      <Text style={styles.title}>{post.title}</Text>
      <Text style={styles.meta}>
        {new Date(post.publishedAt).toLocaleDateString("en-IN", {
          day: "numeric",
          month: "long",
          year: "numeric",
        })}{" "}
        · {post.readingTimeMinutes} min read
      </Text>

      {coverUri ? (
        <Image source={{ uri: coverUri }} style={styles.cover} resizeMode="cover" />
      ) : null}

      <View style={styles.body}>
        {blocks.map((block, idx) => {
          const inlineImg =
            block.type === "h2" || block.type === "h3"
              ? popInlineImageForHeading(block.text)
              : null;
          const inlineUri = inlineImg ? resolveMediaUrl(inlineImg.url) : null;

          return (
            <View key={idx}>
              {block.type === "h2" ? (
                <Text style={styles.h2}>{block.text}</Text>
              ) : block.type === "h3" ? (
                <Text style={styles.h3}>{block.text}</Text>
              ) : block.type === "li" ? (
                <Text style={styles.li}>• {renderBoldText(block.text, `li-${idx}`)}</Text>
              ) : (
                <Text style={styles.p}>{renderBoldText(block.text, `p-${idx}`)}</Text>
              )}

              {inlineUri ? (
                <View style={styles.figure}>
                  <Image
                    source={{ uri: inlineUri }}
                    style={styles.inlineImg}
                    resizeMode="cover"
                  />
                  {inlineImg?.caption || inlineImg?.alt ? (
                    <Text style={styles.caption}>
                      {inlineImg.caption || inlineImg.alt}
                    </Text>
                  ) : null}
                </View>
              ) : null}
            </View>
          );
        })}
      </View>

      {remainingImages.length > 0 ? (
        <View style={styles.gallery}>
          <Text style={styles.h2}>Visual Highlights</Text>
          {remainingImages.map((img, idx) => {
            const uri = resolveMediaUrl(img.url);
            if (!uri) return null;
            return (
              <View key={`${img.url}-${idx}`} style={styles.figure}>
                <Image source={{ uri }} style={styles.inlineImg} resizeMode="cover" />
                {img.caption || img.alt ? (
                  <Text style={styles.caption}>{img.caption || img.alt}</Text>
                ) : null}
              </View>
            );
          })}
        </View>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.white },
  content: { padding: 18, paddingBottom: 40 },
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: 24 },
  error: { color: "#B91C1C" },
  tagsRow: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginBottom: 10 },
  tag: {
    fontSize: 11,
    fontWeight: "600",
    color: colors.emeraldText,
    backgroundColor: colors.emeraldSoft,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    overflow: "hidden",
  },
  title: { fontSize: 25, fontWeight: "800", color: colors.slate900, lineHeight: 32 },
  meta: { marginTop: 8, fontSize: 13, color: colors.slate600 },
  cover: {
    marginTop: 16,
    width: "100%",
    height: 220,
    borderRadius: 16,
    backgroundColor: "#E2E8F0",
  },
  body: { marginTop: 14 },
  h2: { marginTop: 22, marginBottom: 6, fontSize: 20, fontWeight: "800", color: colors.slate900 },
  h3: { marginTop: 16, marginBottom: 4, fontSize: 17, fontWeight: "700", color: colors.slate900 },
  p: { marginTop: 8, fontSize: 15, lineHeight: 24, color: "#334155" },
  li: { marginTop: 6, paddingLeft: 8, fontSize: 15, lineHeight: 23, color: "#334155" },
  bold: { fontWeight: "700", color: colors.slate900 },
  figure: {
    marginTop: 14,
    borderRadius: 14,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: "#E2E8F0",
    backgroundColor: "#F8FAFC",
  },
  inlineImg: { width: "100%", height: 195 },
  caption: { padding: 10, fontSize: 12, color: colors.slate600 },
  gallery: { marginTop: 16, borderTopWidth: 1, borderTopColor: "#E2E8F0", paddingTop: 10 },
});
