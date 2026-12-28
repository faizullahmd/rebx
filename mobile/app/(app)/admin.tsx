import { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import {
  fetchAdminSummary,
  respondDeveloperRequest,
  type AdminSummaryPayload,
} from "@/api/admin";
import { colors } from "@/theme/colors";

export default function AdminPanelScreen() {
  const [data, setData] = useState<AdminSummaryPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [banner, setBanner] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setError(null);
    try {
      const res = await fetchAdminSummary();
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load admin panel.");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleRequest(id: number, decision: "APPROVED" | "REJECTED") {
    setBanner(null);
    setError(null);
    try {
      await respondDeveloperRequest(id, decision);
      setBanner(`Developer request #${id} ${decision.toLowerCase()}.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update request.");
    }
  }

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" color={colors.emerald} />
      </View>
    );
  }

  if (error && !data) {
    return (
      <View style={styles.center}>
        <Ionicons name="shield-outline" size={38} color="#B91C1C" />
        <Text style={styles.error}>{error}</Text>
      </View>
    );
  }

  if (!data) return null;

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.content}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => void load(true)}
          tintColor={colors.emerald}
        />
      }
    >
      {banner ? (
        <View style={styles.okBox}>
          <Text style={styles.okText}>{banner}</Text>
        </View>
      ) : null}
      {error ? (
        <View style={styles.errBox}>
          <Text style={styles.errText}>{error}</Text>
        </View>
      ) : null}

      <View style={styles.statsGrid}>
        <View style={styles.statCard}>
          <Text style={styles.statVal}>{data.counts.listings}</Text>
          <Text style={styles.statLbl}>Listings</Text>
        </View>
        <View style={styles.statCard}>
          <Text style={styles.statVal}>{data.counts.deals}</Text>
          <Text style={styles.statLbl}>Deals</Text>
        </View>
        <View style={styles.statCard}>
          <Text style={styles.statVal}>{data.counts.users}</Text>
          <Text style={styles.statLbl}>Users</Text>
        </View>
        <View style={styles.statCard}>
          <Text style={[styles.statVal, { color: "#B45309" }]}>
            {data.counts.pendingBlogs + data.counts.pendingDevRequests}
          </Text>
          <Text style={styles.statLbl}>Pending</Text>
        </View>
      </View>

      <Text style={styles.sectionTitle}>
        Developer Requests ({data.pendingRequests.length})
      </Text>
      {data.pendingRequests.length === 0 ? (
        <Text style={styles.empty}>No pending developer requests.</Text>
      ) : (
        data.pendingRequests.map((r) => (
          <View key={r.id} style={styles.card}>
            <Text style={styles.cTitle}>{r.companyName}</Text>
            <Text style={styles.cMeta}>
              {r.contactName} ({r.contactEmail})
            </Text>
            <Text style={styles.cMeta}>Listing: {r.listingTitle}</Text>
            <View style={styles.btnRow}>
              <Pressable
                style={styles.approveBtn}
                onPress={() => void handleRequest(r.id, "APPROVED")}
              >
                <Text style={styles.approveText}>Approve</Text>
              </Pressable>
              <Pressable
                style={styles.rejectBtn}
                onPress={() => void handleRequest(r.id, "REJECTED")}
              >
                <Text style={styles.rejectText}>Reject</Text>
              </Pressable>
            </View>
          </View>
        ))
      )}

      <Text style={styles.sectionTitle}>
        Pending Blog Articles ({data.pendingBlogs.length})
      </Text>
      {data.pendingBlogs.length === 0 ? (
        <Text style={styles.empty}>No blog articles waiting for review.</Text>
      ) : (
        data.pendingBlogs.map((b) => (
          <View key={b.id} style={styles.card}>
            <Text style={styles.cTitle}>{b.title}</Text>
            <Text style={styles.cMeta}>
              {b.wordCount} words · Review &amp; publish from web Admin Panel
            </Text>
          </View>
        ))
      )}

      <Text style={styles.sectionTitle}>
        Recent Users ({data.recentUsers.length})
      </Text>
      {data.recentUsers.map((u) => (
        <View key={u.id} style={styles.userRow}>
          <View style={{ flex: 1 }}>
            <Text style={styles.uName}>{u.name}</Text>
            <Text style={styles.uEmail}>{u.email}</Text>
          </View>
          <Text style={styles.uRole}>{u.role}</Text>
        </View>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.surface },
  content: { padding: 14, paddingBottom: 32 },
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: 24, gap: 8 },
  error: { color: "#B91C1C" },
  okBox: {
    backgroundColor: colors.emeraldSoft,
    borderRadius: 10,
    padding: 10,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: "#A7F3D0",
  },
  okText: { color: colors.emeraldText, fontWeight: "600", fontSize: 13 },
  errBox: {
    backgroundColor: "#FEF2F2",
    borderRadius: 10,
    padding: 10,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: "#FECACA",
  },
  errText: { color: "#B91C1C", fontSize: 13 },
  statsGrid: { flexDirection: "row", gap: 8, marginBottom: 14 },
  statCard: {
    flex: 1,
    backgroundColor: colors.white,
    borderRadius: 14,
    paddingVertical: 12,
    alignItems: "center",
    borderWidth: 1,
    borderColor: colors.border,
  },
  statVal: { fontSize: 20, fontWeight: "800", color: colors.charcoal },
  statLbl: { marginTop: 2, fontSize: 11, fontWeight: "600", color: colors.slate600 },
  sectionTitle: {
    fontSize: 15,
    fontWeight: "800",
    color: colors.charcoal,
    marginTop: 10,
    marginBottom: 8,
  },
  empty: { fontSize: 13, color: colors.slate600, marginBottom: 10 },
  card: {
    backgroundColor: colors.white,
    borderRadius: 14,
    padding: 13,
    borderWidth: 1,
    borderColor: colors.border,
    marginBottom: 10,
  },
  cTitle: { fontSize: 14, fontWeight: "700", color: colors.charcoal },
  cMeta: { marginTop: 2, fontSize: 12, color: colors.slate600 },
  btnRow: { flexDirection: "row", gap: 8, marginTop: 10 },
  approveBtn: {
    flex: 1,
    backgroundColor: colors.emerald,
    borderRadius: 9,
    paddingVertical: 8,
    alignItems: "center",
  },
  approveText: { color: colors.white, fontSize: 12, fontWeight: "700" },
  rejectBtn: {
    flex: 1,
    backgroundColor: "#FEF2F2",
    borderRadius: 9,
    paddingVertical: 8,
    alignItems: "center",
  },
  rejectText: { color: "#B91C1C", fontSize: 12, fontWeight: "700" },
  userRow: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: colors.white,
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: colors.border,
    marginBottom: 8,
  },
  uName: { fontSize: 13, fontWeight: "700", color: colors.charcoal },
  uEmail: { fontSize: 11, color: colors.slate600 },
  uRole: {
    fontSize: 10,
    fontWeight: "700",
    color: colors.emeraldText,
    backgroundColor: colors.emeraldSoft,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    overflow: "hidden",
  },
});
