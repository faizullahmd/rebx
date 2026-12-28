import { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Image,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useRouter, type Href } from "expo-router";
import { fetchPublishedBlogs } from "@/api/blog";
import type { BlogSummary } from "@/types";
import { resolveMediaUrl } from "@/utils/media";
import { colors } from "@/theme/colors";

export default function BlogListScreen() {
  const router = useRouter();
  const [items, setItems] = useState<BlogSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setError(null);
    try {
      const data = await fetchPublishedBlogs({ page: 1 });
      setItems(data.items);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load blog articles.");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <View style={styles.container}>
      {error ? (
        <View style={styles.center}>
          <Text style={styles.error}>{error}</Text>
          <Pressable style={styles.retryBtn} onPress={() => void load()}>
            <Text style={styles.retryText}>Retry</Text>
          </Pressable>
        </View>
      ) : loading ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color={colors.emerald} />
        </View>
      ) : (
        <FlatList
          data={items}
          keyExtractor={(item) => item.id}
          contentContainerStyle={styles.list}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => void load(true)}
              tintColor={colors.emerald}
            />
          }
          renderItem={({ item }) => {
            const cover = resolveMediaUrl(item.coverImageUrl);
            return (
              <Pressable
                style={styles.card}
                onPress={() => router.push(`/(app)/blog/${item.slug}` as Href)}
              >
                {cover ? (
                  <Image source={{ uri: cover }} style={styles.image} resizeMode="cover" />
                ) : null}
                <View style={styles.body}>
                  <View style={styles.metaRow}>
                    <Text style={styles.meta}>
                      {new Date(item.publishedAt).toLocaleDateString("en-IN", {
                        day: "numeric",
                        month: "short",
                        year: "numeric",
                      })}
                    </Text>
                    <Text style={styles.metaDot}>·</Text>
                    <Text style={styles.meta}>{item.readingTimeMinutes} min read</Text>
                  </View>
                  <Text style={styles.title}>{item.title}</Text>
                  {item.excerpt || item.metaDescription ? (
                    <Text style={styles.excerpt} numberOfLines={3}>
                      {item.excerpt || item.metaDescription}
                    </Text>
                  ) : null}
                  {item.tags.length > 0 ? (
                    <View style={styles.tagsRow}>
                      {item.tags.slice(0, 3).map((tag) => (
                        <Text key={tag} style={styles.tag}>
                          {tag}
                        </Text>
                      ))}
                    </View>
                  ) : null}
                </View>
              </Pressable>
            );
          }}
          ListEmptyComponent={
            <View style={styles.center}>
              <Text style={styles.empty}>No published articles yet.</Text>
            </View>
          }
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#F8FAFC" },
  list: { padding: 14, gap: 14 },
  card: {
    backgroundColor: colors.white,
    borderRadius: 16,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: "#E2E8F0",
  },
  image: { width: "100%", height: 175, backgroundColor: "#E2E8F0" },
  body: { padding: 14 },
  metaRow: { flexDirection: "row", alignItems: "center", gap: 6, marginBottom: 6 },
  meta: { fontSize: 12, color: colors.slate600, fontWeight: "500" },
  metaDot: { color: colors.slate400 },
  title: { fontSize: 17, fontWeight: "700", color: colors.slate900, lineHeight: 23 },
  excerpt: { marginTop: 6, fontSize: 13, lineHeight: 19, color: colors.slate600 },
  tagsRow: { marginTop: 10, flexDirection: "row", flexWrap: "wrap", gap: 6 },
  tag: {
    fontSize: 10,
    fontWeight: "600",
    color: colors.emeraldText,
    backgroundColor: colors.emeraldSoft,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    overflow: "hidden",
  },
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: 24 },
  error: { color: "#B91C1C", textAlign: "center" },
  empty: { color: colors.slate600 },
  retryBtn: {
    marginTop: 12,
    backgroundColor: colors.emerald,
    paddingHorizontal: 18,
    paddingVertical: 9,
    borderRadius: 10,
  },
  retryText: { color: colors.white, fontWeight: "700" },
});
