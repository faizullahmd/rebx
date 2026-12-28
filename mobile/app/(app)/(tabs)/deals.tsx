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
import { Ionicons } from "@expo/vector-icons";
import { useFocusEffect, useRouter, type Href } from "expo-router";
import { fetchDeals } from "@/api/deals";
import type { DealSummary } from "@/types";
import { resolveMediaUrl } from "@/utils/media";
import { colors } from "@/theme/colors";

const STAGE_STYLE: Record<string, { bg: string; fg: string }> = {
  NEW: { bg: "#EFF6FF", fg: "#1D4ED8" },
  CONTACTED: { bg: "#ECFEFF", fg: "#0E7490" },
  VIEWING_SCHEDULED: { bg: "#F3E8FF", fg: "#6D28D9" },
  NEGOTIATION: { bg: "#FEF3C7", fg: "#92400E" },
  CLOSED_WON: { bg: "#ECFDF5", fg: "#047857" },
  CLOSED_LOST: { bg: "#FEE2E2", fg: "#991B1B" },
};

export default function DealsScreen() {
  const router = useRouter();
  const [deals, setDeals] = useState<DealSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setError(null);
    try {
      const data = await fetchDeals();
      setDeals(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load deals.");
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
      {error ? (
        <View style={styles.center}>
          <Ionicons name="cloud-offline-outline" size={38} color="#B91C1C" />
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
          data={deals}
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
            const thumb = resolveMediaUrl(item.listing.imageUrl);
            const stageColors = STAGE_STYLE[item.stage] ?? {
              bg: colors.emeraldSoft,
              fg: colors.emeraldText,
            };
            return (
              <Pressable
                style={styles.card}
                onPress={() => router.push(`/(app)/deal/${item.id}` as Href)}
              >
                <View style={styles.cardTop}>
                  {thumb ? (
                    <Image
                      source={{ uri: thumb }}
                      style={styles.thumb}
                      resizeMode="cover"
                    />
                  ) : (
                    <View style={styles.thumbFallback}>
                      <Ionicons
                        name="home-outline"
                        size={24}
                        color={colors.slate400}
                      />
                    </View>
                  )}

                  <View style={styles.cardMain}>
                    <View style={styles.topRow}>
                      <Text
                        style={[
                          styles.stage,
                          {
                            backgroundColor: stageColors.bg,
                            color: stageColors.fg,
                          },
                        ]}
                      >
                        {item.stage.replace(/_/g, " ")}
                      </Text>
                      <View style={styles.msgPill}>
                        <Ionicons
                          name="chatbubble-outline"
                          size={12}
                          color={colors.slate600}
                        />
                        <Text style={styles.msgCount}>{item.messageCount}</Text>
                      </View>
                    </View>

                    <Text style={styles.title} numberOfLines={1}>
                      {item.listing.title}
                    </Text>

                    <View style={styles.metaRow}>
                      <Ionicons
                        name="location-outline"
                        size={12}
                        color={colors.slate600}
                      />
                      <Text style={styles.meta} numberOfLines={1}>
                        {item.listing.city} · Agent: {item.agent.name}
                      </Text>
                    </View>
                  </View>
                </View>

                {item.nextVisit ? (
                  <View style={styles.visitBadge}>
                    <Ionicons
                      name="calendar-outline"
                      size={13}
                      color="#6D28D9"
                    />
                    <Text style={styles.visitBadgeText}>
                      Visit: {item.nextVisit.date} · {item.nextVisit.timeSlot} (
                      {item.nextVisit.status})
                    </Text>
                  </View>
                ) : null}

                {item.message ? (
                  <Text style={styles.preview} numberOfLines={1}>
                    {item.message}
                  </Text>
                ) : null}

                <View style={styles.cardFooter}>
                  <Text style={styles.cta}>Open Deal &amp; Chat</Text>
                  <Ionicons
                    name="chevron-forward"
                    size={15}
                    color={colors.emerald}
                  />
                </View>
              </Pressable>
            );
          }}
          ListEmptyComponent={
            <View style={styles.center}>
              <Ionicons
                name="chatbubbles-outline"
                size={40}
                color={colors.slate400}
              />
              <Text style={styles.emptyTitle}>No deals yet</Text>
              <Text style={styles.emptySub}>
                Open any property in Explore and tap Send Inquiry to start a deal.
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
  list: { padding: 14, gap: 12 },
  card: {
    backgroundColor: colors.white,
    borderRadius: 18,
    padding: 14,
    borderWidth: 1,
    borderColor: colors.border,
    shadowColor: "#0F172A",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 8,
    elevation: 2,
  },
  cardTop: { flexDirection: "row", gap: 12, alignItems: "center" },
  thumb: {
    width: 64,
    height: 64,
    borderRadius: 14,
    backgroundColor: "#E2E8F0",
  },
  thumbFallback: {
    width: 64,
    height: 64,
    borderRadius: 14,
    backgroundColor: colors.slate100,
    alignItems: "center",
    justifyContent: "center",
  },
  cardMain: { flex: 1 },
  topRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  stage: {
    fontSize: 10,
    fontWeight: "700",
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    overflow: "hidden",
  },
  msgPill: { flexDirection: "row", alignItems: "center", gap: 4 },
  msgCount: { fontSize: 11, color: colors.slate600, fontWeight: "700" },
  title: {
    marginTop: 5,
    fontSize: 15,
    fontWeight: "700",
    color: colors.charcoal,
  },
  metaRow: { marginTop: 2, flexDirection: "row", alignItems: "center", gap: 3 },
  meta: { flex: 1, fontSize: 12, color: colors.slate600 },
  visitBadge: {
    marginTop: 10,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    alignSelf: "flex-start",
    backgroundColor: "#F3E8FF",
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 8,
  },
  visitBadgeText: { fontSize: 11, fontWeight: "700", color: "#6D28D9" },
  preview: {
    marginTop: 8,
    fontSize: 12.5,
    color: "#475569",
  },
  cardFooter: {
    marginTop: 10,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: "#F1F5F9",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  cta: { fontSize: 12, fontWeight: "700", color: colors.emerald },
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 24,
    gap: 8,
  },
  error: { color: "#B91C1C", textAlign: "center" },
  emptyTitle: { fontSize: 16, fontWeight: "700", color: colors.charcoal },
  emptySub: {
    fontSize: 13,
    color: colors.slate600,
    textAlign: "center",
  },
  retryBtn: {
    marginTop: 6,
    backgroundColor: colors.emerald,
    paddingHorizontal: 18,
    paddingVertical: 9,
    borderRadius: 10,
  },
  retryText: { color: colors.white, fontWeight: "700" },
});
