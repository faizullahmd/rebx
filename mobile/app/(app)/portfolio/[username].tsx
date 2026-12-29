import { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useLocalSearchParams, useRouter, type Href } from "expo-router";
import { fetchPortfolio } from "@/api/portfolio";
import type { PortfolioPayload } from "@/types";
import { formatListingPrice, resolveMediaUrl } from "@/utils/media";
import { colors } from "@/theme/colors";

export default function PortfolioScreen() {
  const { username } = useLocalSearchParams<{ username: string }>();
  const router = useRouter();
  const [data, setData] = useState<PortfolioPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!username) return;
    void (async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetchPortfolio(username);
        setData(res);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Portfolio not found.");
      } finally {
        setLoading(false);
      }
    })();
  }, [username]);

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" color={colors.emerald} />
      </View>
    );
  }

  if (error || !data) {
    return (
      <View style={styles.center}>
        <Ionicons name="person-outline" size={38} color={colors.slate400} />
        <Text style={styles.error}>{error || "Portfolio not found."}</Text>
      </View>
    );
  }

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <View style={styles.profileCard}>
        <View style={styles.avatar}>
          <Text style={styles.avatarText}>
            {data.user.name.charAt(0).toUpperCase()}
          </Text>
        </View>
        <Text style={styles.name}>{data.user.name}</Text>
        <Text style={styles.roleText}>
          {data.user.companyName || data.user.agencyName || data.user.role}
        </Text>
        {data.user.username ? (
          <Text style={styles.handle}>@{data.user.username}</Text>
        ) : null}

        {data.avgRating !== null ? (
          <View style={styles.ratingPill}>
            <Ionicons name="star" size={13} color="#D97706" />
            <Text style={styles.ratingText}>
              {data.avgRating} ({data.reviewCount} review
              {data.reviewCount === 1 ? "" : "s"})
            </Text>
          </View>
        ) : null}

        {data.user.bio ? <Text style={styles.bio}>{data.user.bio}</Text> : null}
        {data.user.phone ? (
          <View style={styles.metaRow}>
            <Ionicons name="call-outline" size={14} color={colors.emerald} />
            <Text style={styles.metaText}>{data.user.phone}</Text>
          </View>
        ) : null}
      </View>

      <Text style={styles.sectionTitle}>
        Active Listings ({data.listings.length})
      </Text>
      {data.listings.length === 0 ? (
        <Text style={styles.empty}>No active listings right now.</Text>
      ) : (
        data.listings.map((item) => {
          const img = resolveMediaUrl(item.imageUrl);
          return (
            <Pressable
              key={item.id}
              style={styles.listingCard}
              onPress={() => router.push(`/(app)/listing/${item.id}` as Href)}
            >
              {img ? (
                <Image source={{ uri: img }} style={styles.listingImg} />
              ) : null}
              <View style={styles.listingBody}>
                <Text style={styles.price}>{formatListingPrice(item)}</Text>
                <Text style={styles.lTitle}>{item.title}</Text>
                <Text style={styles.lLoc}>
                  {item.addressLine}, {item.city}
                </Text>
              </View>
            </Pressable>
          );
        })
      )}

      {data.reviews.length > 0 ? (
        <>
          <Text style={styles.sectionTitle}>
            Client Reviews ({data.reviews.length})
          </Text>
          {data.reviews.map((r) => (
            <View key={r.id} style={styles.reviewCard}>
              <View style={styles.reviewTop}>
                <Text style={styles.rName}>{r.name}</Text>
                <Text style={styles.rStars}>{"★".repeat(r.rating)}</Text>
              </View>
              <Text style={styles.rComment}>{r.comment}</Text>
            </View>
          ))}
        </>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.surface },
  content: { padding: 14, paddingBottom: 32 },
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: 24, gap: 8 },
  error: { color: "#B91C1C" },
  profileCard: {
    backgroundColor: colors.white,
    borderRadius: 20,
    padding: 20,
    alignItems: "center",
    borderWidth: 1,
    borderColor: colors.border,
    marginBottom: 16,
  },
  avatar: {
    width: 68,
    height: 68,
    borderRadius: 34,
    backgroundColor: colors.charcoal,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 10,
  },
  avatarText: { fontSize: 28, fontWeight: "800", color: colors.emeraldBright },
  name: { fontSize: 20, fontWeight: "800", color: colors.charcoal },
  roleText: { marginTop: 2, fontSize: 13, fontWeight: "600", color: colors.slate600 },
  handle: { marginTop: 2, fontSize: 12, fontWeight: "600", color: colors.emerald },
  ratingPill: {
    marginTop: 10,
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    backgroundColor: "#FEF3C7",
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  ratingText: { fontSize: 12, fontWeight: "700", color: "#92400E" },
  bio: { marginTop: 12, fontSize: 13, lineHeight: 20, color: "#475569", textAlign: "center" },
  metaRow: { marginTop: 10, flexDirection: "row", alignItems: "center", gap: 6 },
  metaText: { fontSize: 13, fontWeight: "600", color: colors.charcoal },
  sectionTitle: { fontSize: 15, fontWeight: "800", color: colors.charcoal, marginBottom: 10, marginTop: 6 },
  empty: { fontSize: 13, color: colors.slate600, marginBottom: 12 },
  listingCard: {
    backgroundColor: colors.white,
    borderRadius: 16,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: colors.border,
    marginBottom: 12,
  },
  listingImg: { width: "100%", height: 150, backgroundColor: "#E2E8F0" },
  listingBody: { padding: 12 },
  price: { fontSize: 17, fontWeight: "800", color: colors.charcoal },
  lTitle: { marginTop: 2, fontSize: 14, fontWeight: "700", color: colors.charcoal },
  lLoc: { marginTop: 2, fontSize: 12, color: colors.slate600 },
  reviewCard: {
    backgroundColor: colors.white,
    borderRadius: 14,
    padding: 13,
    borderWidth: 1,
    borderColor: colors.border,
    marginBottom: 10,
  },
  reviewTop: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  rName: { fontSize: 13, fontWeight: "700", color: colors.charcoal },
  rStars: { fontSize: 12, color: "#D97706" },
  rComment: { marginTop: 5, fontSize: 13, lineHeight: 19, color: "#475569" },
});
