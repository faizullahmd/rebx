import { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Image,
  Linking,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { fetchVideos } from "@/api/videos";
import type { VideoItem } from "@/types";
import { resolveMediaUrl } from "@/utils/media";
import { colors } from "@/theme/colors";

export default function VideosScreen() {
  const [videos, setVideos] = useState<VideoItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setError(null);
    try {
      const data = await fetchVideos();
      setVideos(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load videos.");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  function openVideo(url: string) {
    const resolved = resolveMediaUrl(url);
    if (resolved) {
      void Linking.openURL(resolved);
    }
  }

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
          data={videos}
          keyExtractor={(item) => String(item.id)}
          contentContainerStyle={styles.list}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => void load(true)}
              tintColor={colors.emerald}
            />
          }
          renderItem={({ item }) => {
            const thumb = resolveMediaUrl(item.thumbnailUrl);
            return (
              <Pressable style={styles.card} onPress={() => openVideo(item.url)}>
                {thumb ? (
                  <Image source={{ uri: thumb }} style={styles.thumb} resizeMode="cover" />
                ) : (
                  <View style={styles.thumbFallback}>
                    <Text style={styles.playGlyph}>▶</Text>
                  </View>
                )}
                <View style={styles.body}>
                  <Text style={styles.provider}>{item.provider.toUpperCase()}</Text>
                  <Text style={styles.title} numberOfLines={2}>
                    {item.title}
                  </Text>
                  <Text style={styles.tapHint}>Tap to watch video ↗</Text>
                </View>
              </Pressable>
            );
          }}
          ListEmptyComponent={
            <View style={styles.center}>
              <Text style={styles.empty}>No property videos available yet.</Text>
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
  thumb: { width: "100%", height: 190, backgroundColor: colors.navy },
  thumbFallback: {
    width: "100%",
    height: 150,
    backgroundColor: colors.navy,
    alignItems: "center",
    justifyContent: "center",
  },
  playGlyph: { fontSize: 36, color: "#10B981" },
  body: { padding: 14 },
  provider: {
    fontSize: 10,
    fontWeight: "700",
    color: colors.emeraldText,
    marginBottom: 4,
  },
  title: { fontSize: 16, fontWeight: "700", color: colors.slate900 },
  tapHint: { marginTop: 6, fontSize: 12, fontWeight: "600", color: colors.emerald },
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
