import { useCallback, useState } from "react";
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
import { useFocusEffect, useRouter, type Href } from "expo-router";
import { fetchMyListings } from "@/api/myListings";
import type { MyListingSummary } from "@/types";
import { formatListingPrice, resolveMediaUrl } from "@/utils/media";
import { colors } from "@/theme/colors";

const STATUS_STYLE: Record<string, { bg: string; fg: string }> = {
  ACTIVE: { bg: "#ECFDF5", fg: "#047857" },
  DRAFT: { bg: "#FEF3C7", fg: "#92400E" },
  UNDER_OFFER: { bg: "#DBEAFE", fg: "#1D4ED8" },
  SOLD: { bg: "#F1F5F9", fg: "#475569" },
};

export default function MyListingsScreen() {
  const router = useRouter();
  const [items, setItems] = useState<MyListingSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setError(null);
    try {
      const data = await fetchMyListings();
      setItems(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load properties.");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load])
  );

  return (
    <View style={styles.container}>
      <View style={styles.topBar}>
        <Text style={styles.countText}>
          {items.length} propert{items.length === 1 ? "y" : "ies"}
        </Text>
        <Pressable
          style={styles.addBtn}
          onPress={() => router.push("/(app)/create-listing" as Href)}
        >
          <Text style={styles.addBtnText}>+ Add Property</Text>
        </Pressable>
      </View>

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
            const img = resolveMediaUrl(item.imageUrl);
            const badge = STATUS_STYLE[item.status] ?? STATUS_STYLE.DRAFT;
            return (
              <View style={styles.card}>
                <Pressable
                  onPress={() => router.push(`/(app)/listing/${item.id}` as Href)}
                >
                  {img ? (
                    <Image source={{ uri: img }} style={styles.image} resizeMode="cover" />
                  ) : null}
                  <View style={styles.body}>
                    <View style={styles.badgeRow}>
                      <Text
                        style={[
                          styles.status,
                          { backgroundColor: badge.bg, color: badge.fg },
                        ]}
                      >
                        {item.status}
                      </Text>
                      <Text style={styles.metaSmall}>
                        {item.dealCount} deals · {item.videoCount} videos
                      </Text>
                    </View>

                    <Text style={styles.price}>{formatListingPrice(item)}</Text>
                    <Text style={styles.title} numberOfLines={2}>
                      {item.title}
                    </Text>
                    <Text style={styles.loc}>
                      {item.addressLine}, {item.city}
                    </Text>
                  </View>
                </Pressable>

                <View style={[styles.actionsRow, { paddingHorizontal: 14, paddingBottom: 14, marginTop: 0 }]}>
                  <Pressable
                    style={styles.editBtn}
                    onPress={() =>
                      router.push(`/(app)/edit-listing/${item.id}` as Href)
                    }
                  >
                    <Text style={styles.editText}>Edit Property</Text>
                  </Pressable>
                  <Pressable
                    style={styles.videoBtn}
                    onPress={() =>
                      router.push(`/(app)/listing-videos/${item.id}` as Href)
                    }
                  >
                    <Text style={styles.videoText}>Videos ({item.videoCount})</Text>
                  </Pressable>
                </View>
              </View>
            );
          }}
          ListEmptyComponent={
            <View style={styles.center}>
              <Text style={styles.emptyTitle}>No properties yet</Text>
              <Text style={styles.emptySub}>
                Tap "+ Add Property" to list your first property from mobile.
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
  topBar: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    padding: 12,
    backgroundColor: colors.white,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  countText: { fontSize: 13, fontWeight: "700", color: colors.slate600 },
  addBtn: {
    backgroundColor: colors.emerald,
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  addBtnText: { color: colors.white, fontSize: 13, fontWeight: "700" },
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
  badgeRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  status: {
    fontSize: 10,
    fontWeight: "700",
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    overflow: "hidden",
  },
  metaSmall: { fontSize: 11, color: colors.slate600, fontWeight: "600" },
  price: { marginTop: 6, fontSize: 18, fontWeight: "800", color: colors.slate900 },
  title: { marginTop: 2, fontSize: 15, fontWeight: "700", color: colors.slate900 },
  loc: { marginTop: 2, fontSize: 12, color: colors.slate600 },
  actionsRow: { flexDirection: "row", gap: 8, marginTop: 12 },
  editBtn: {
    flex: 1,
    backgroundColor: colors.navy,
    borderRadius: 10,
    paddingVertical: 9,
    alignItems: "center",
  },
  editText: { color: colors.white, fontSize: 12, fontWeight: "700" },
  videoBtn: {
    flex: 1,
    borderWidth: 1,
    borderColor: colors.slate300,
    borderRadius: 10,
    paddingVertical: 9,
    alignItems: "center",
    backgroundColor: "#F8FAFC",
  },
  videoText: { color: colors.slate900, fontSize: 12, fontWeight: "700" },
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: 24 },
  error: { color: "#B91C1C" },
  emptyTitle: { fontSize: 16, fontWeight: "700", color: colors.slate900 },
  emptySub: { marginTop: 6, fontSize: 13, color: colors.slate600, textAlign: "center" },
});
