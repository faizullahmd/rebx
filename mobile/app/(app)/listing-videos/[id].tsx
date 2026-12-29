import { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useLocalSearchParams } from "expo-router";
import {
  addListingVideo,
  fetchMyListingById,
  removeListingVideo,
} from "@/api/myListings";
import { colors } from "@/theme/colors";

interface VideoRow {
  id: number;
  url: string;
  title: string | null;
}

export default function ListingVideosScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [propertyTitle, setPropertyTitle] = useState("");
  const [videos, setVideos] = useState<VideoRow[]>([]);
  const [videoUrl, setVideoUrl] = useState("");
  const [videoTitle, setVideoTitle] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    setError(null);
    try {
      const data = await fetchMyListingById(id);
      setPropertyTitle(data.title);
      setVideos(data.videos);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load videos.");
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleAdd() {
    if (!id) return;
    setError(null);
    if (!videoUrl.trim().startsWith("http")) {
      setError("Please enter a valid http/https video URL.");
      return;
    }
    setSaving(true);
    try {
      const created = await addListingVideo(id, {
        url: videoUrl.trim(),
        title: videoTitle.trim() || undefined,
      });
      setVideos((prev) => [...prev, created]);
      setVideoUrl("");
      setVideoTitle("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to add video.");
    } finally {
      setSaving(false);
    }
  }

  async function handleRemove(videoId: number) {
    if (!id) return;
    try {
      await removeListingVideo(id, videoId);
      setVideos((prev) => prev.filter((v) => v.id !== videoId));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to remove video.");
    }
  }

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      {propertyTitle ? <Text style={styles.heading}>{propertyTitle}</Text> : null}

      {error ? (
        <View style={styles.errorBox}>
          <Text style={styles.errorText}>{error}</Text>
        </View>
      ) : null}

      <View style={styles.formCard}>
        <Text style={styles.formTitle}>Attach Video Link</Text>
        <TextInput
          style={styles.input}
          value={videoTitle}
          onChangeText={setVideoTitle}
          placeholder="Video title (optional)"
          placeholderTextColor={colors.slate400}
        />
        <TextInput
          style={styles.input}
          value={videoUrl}
          onChangeText={setVideoUrl}
          placeholder="https://youtube.com/..."
          placeholderTextColor={colors.slate400}
          autoCapitalize="none"
        />
        <Pressable
          style={[styles.addBtn, saving && styles.disabled]}
          onPress={() => void handleAdd()}
          disabled={saving}
        >
          <Text style={styles.addBtnText}>{saving ? "Adding..." : "+ Add Video"}</Text>
        </Pressable>
      </View>

      <Text style={styles.sectionTitle}>Attached Videos ({videos.length})</Text>
      {loading ? (
        <ActivityIndicator size="large" color={colors.emerald} />
      ) : videos.length === 0 ? (
        <Text style={styles.empty}>No videos attached yet.</Text>
      ) : (
        videos.map((v) => (
          <View key={v.id} style={styles.card}>
            <Text style={styles.vTitle}>{v.title || "Property Walkthrough"}</Text>
            <Text style={styles.vUrl} numberOfLines={1}>
              {v.url}
            </Text>
            <View style={styles.btnRow}>
              <Pressable
                style={styles.openBtn}
                onPress={() => void Linking.openURL(v.url)}
              >
                <Text style={styles.openText}>Open ↗</Text>
              </Pressable>
              <Pressable
                style={styles.delBtn}
                onPress={() => void handleRemove(v.id)}
              >
                <Text style={styles.delText}>Remove</Text>
              </Pressable>
            </View>
          </View>
        ))
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#F8FAFC" },
  content: { padding: 14, paddingBottom: 32 },
  heading: { fontSize: 17, fontWeight: "800", color: colors.slate900, marginBottom: 12 },
  errorBox: {
    backgroundColor: "#FEF2F2",
    borderColor: "#FECACA",
    borderWidth: 1,
    borderRadius: 10,
    padding: 10,
    marginBottom: 12,
  },
  errorText: { color: "#B91C1C", fontSize: 13 },
  formCard: {
    backgroundColor: colors.white,
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: "#E2E8F0",
    marginBottom: 16,
  },
  formTitle: { fontSize: 15, fontWeight: "700", color: colors.slate900, marginBottom: 10 },
  input: {
    borderWidth: 1,
    borderColor: colors.slate300,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    color: colors.slate900,
    backgroundColor: "#F8FAFC",
    marginBottom: 10,
  },
  addBtn: {
    backgroundColor: colors.emerald,
    borderRadius: 10,
    paddingVertical: 11,
    alignItems: "center",
  },
  disabled: { opacity: 0.6 },
  addBtnText: { color: colors.white, fontWeight: "700", fontSize: 14 },
  sectionTitle: { fontSize: 15, fontWeight: "700", color: colors.slate900, marginBottom: 10 },
  empty: { fontSize: 13, color: colors.slate600 },
  card: {
    backgroundColor: colors.white,
    borderRadius: 12,
    padding: 13,
    borderWidth: 1,
    borderColor: "#E2E8F0",
    marginBottom: 10,
  },
  vTitle: { fontSize: 14, fontWeight: "700", color: colors.slate900 },
  vUrl: { marginTop: 2, fontSize: 12, color: colors.slate600 },
  btnRow: { flexDirection: "row", gap: 8, marginTop: 10 },
  openBtn: {
    backgroundColor: colors.navy,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  openText: { color: colors.white, fontSize: 12, fontWeight: "700" },
  delBtn: {
    backgroundColor: "#FEF2F2",
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  delText: { color: "#B91C1C", fontSize: 12, fontWeight: "700" },
});
