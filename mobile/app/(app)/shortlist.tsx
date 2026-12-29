import { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Image,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useRouter, type Href } from "expo-router";
import {
  fetchShortlist,
  toggleShortlist,
  updateShortlistNotes,
} from "@/api/shortlist";
import type { ShortlistItem } from "@/types";
import { formatListingPrice, resolveMediaUrl } from "@/utils/media";
import { colors } from "@/theme/colors";

export default function ShortlistScreen() {
  const router = useRouter();
  const [items, setItems] = useState<ShortlistItem[]>([]);
  const [noteDrafts, setNoteDrafts] = useState<Record<number, string>>({});
  const [savingNoteId, setSavingNoteId] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setError(null);
    try {
      const data = await fetchShortlist();
      setItems(data);
      const drafts: Record<number, string> = {};
      for (const s of data) {
        drafts[s.listingId] = s.notes || "";
      }
      setNoteDrafts(drafts);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load shortlist.");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleRemove(listingId: number) {
    try {
      await toggleShortlist(listingId);
      setItems((prev) => prev.filter((item) => item.listingId !== listingId));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to remove item.");
    }
  }

  async function handleSaveNote(listingId: number) {
    setSavingNoteId(listingId);
    setError(null);
    try {
      const noteText = noteDrafts[listingId] ?? "";
      const res = await updateShortlistNotes(listingId, noteText);
      setItems((prev) =>
        prev.map((item) =>
          item.listingId === listingId ? { ...item, notes: res.notes } : item
        )
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save note.");
    } finally {
      setSavingNoteId(null);
    }
  }

  return (
    <View style={styles.container}>
      {error ? (
        <View style={styles.center}>
          <Text style={styles.error}>{error}</Text>
        </View>
      ) : loading ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color={colors.emerald} />
        </View>
      ) : (
        <FlatList
          data={items}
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
            const img = resolveMediaUrl(item.listing.imageUrl);
            return (
              <Pressable
                style={styles.card}
                onPress={() => router.push(`/(app)/listing/${item.listingId}` as Href)}
              >
                {img ? (
                  <Image source={{ uri: img }} style={styles.image} resizeMode="cover" />
                ) : null}
                <View style={styles.body}>
                  <Text style={styles.price}>{formatListingPrice(item.listing)}</Text>
                  <Text style={styles.title} numberOfLines={2}>
                    {item.listing.title}
                  </Text>
                  <Text style={styles.loc}>
                    {item.listing.addressLine}, {item.listing.city}
                  </Text>
                  <View style={styles.noteRow}>
                    <TextInput
                      style={styles.noteInput}
                      value={noteDrafts[item.listingId] ?? ""}
                      onChangeText={(txt) =>
                        setNoteDrafts((prev) => ({
                          ...prev,
                          [item.listingId]: txt,
                        }))
                      }
                      placeholder="Add personal note (e.g. near metro)..."
                      placeholderTextColor={colors.slate400}
                    />
                    <Pressable
                      style={styles.saveNoteBtn}
                      disabled={savingNoteId === item.listingId}
                      onPress={() => void handleSaveNote(item.listingId)}
                    >
                      <Text style={styles.saveNoteText}>
                        {savingNoteId === item.listingId ? "..." : "Save"}
                      </Text>
                    </Pressable>
                  </View>
                  <Pressable
                    style={styles.removeBtn}
                    onPress={() => void handleRemove(item.listingId)}
                  >
                    <Text style={styles.removeText}>Remove from Shortlist</Text>
                  </Pressable>
                </View>
              </Pressable>
            );
          }}
          ListEmptyComponent={
            <View style={styles.center}>
              <Text style={styles.emptyTitle}>No saved properties yet</Text>
              <Text style={styles.emptySub}>
                Tap Save on any property in Explore to keep it here.
              </Text>
            </View>
          }
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.surface },
  list: { padding: 14, gap: 14 },
  card: {
    backgroundColor: colors.white,
    borderRadius: 18,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: colors.border,
    shadowColor: "#0F172A",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.06,
    shadowRadius: 8,
    elevation: 2,
  },
  image: { width: "100%", height: 150, backgroundColor: "#E2E8F0" },
  body: { padding: 14 },
  price: { fontSize: 18, fontWeight: "800", color: colors.slate900 },
  title: { marginTop: 2, fontSize: 15, fontWeight: "700", color: colors.slate900 },
  loc: { marginTop: 2, fontSize: 12, color: colors.slate600 },
  noteRow: { flexDirection: "row", gap: 8, marginTop: 10, alignItems: "center" },
  noteInput: {
    flex: 1,
    borderWidth: 1,
    borderColor: colors.slate300,
    borderRadius: 9,
    paddingHorizontal: 10,
    paddingVertical: 7,
    fontSize: 12,
    color: colors.charcoal,
    backgroundColor: "#F8FAFC",
  },
  saveNoteBtn: {
    backgroundColor: colors.emerald,
    borderRadius: 9,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  saveNoteText: { color: colors.white, fontSize: 12, fontWeight: "700" },
  removeBtn: {
    marginTop: 10,
    alignSelf: "flex-start",
    backgroundColor: "#FEF2F2",
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
  },
  removeText: { fontSize: 12, fontWeight: "600", color: "#B91C1C" },
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: 24 },
  error: { color: "#B91C1C" },
  emptyTitle: { fontSize: 16, fontWeight: "700", color: colors.slate900 },
  emptySub: { marginTop: 6, fontSize: 13, color: colors.slate600, textAlign: "center" },
});
