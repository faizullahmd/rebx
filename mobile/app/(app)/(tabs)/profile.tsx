import { useCallback, useState } from "react";
import { Ionicons } from "@expo/vector-icons";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useFocusEffect, useRouter, type Href } from "expo-router";
import { fetchDashboardSummary, type DashboardStat } from "@/api/dashboard";
import { useAuth } from "@/auth/AuthContext";
import { API_BASE_URL } from "@/config/env";
import { colors } from "@/theme/colors";

function MenuRow({
  icon,
  iconBg,
  iconColor,
  label,
  subtitle,
  onPress,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  iconBg: string;
  iconColor: string;
  label: string;
  subtitle: string;
  onPress: () => void;
}) {
  return (
    <Pressable style={styles.menuBtn} onPress={onPress}>
      <View style={[styles.iconWrap, { backgroundColor: iconBg }]}>
        <Ionicons name={icon} size={20} color={iconColor} />
      </View>
      <View style={styles.menuContent}>
        <Text style={styles.menuText}>{label}</Text>
        <Text style={styles.menuSub}>{subtitle}</Text>
      </View>
      <Ionicons name="chevron-forward" size={18} color="#94A3B8" />
    </Pressable>
  );
}

export default function ProfileScreen() {
  const router = useRouter();
  const { user, logout } = useAuth();
  const [stats, setStats] = useState<DashboardStat[]>([]);

  useFocusEffect(
    useCallback(() => {
      void fetchDashboardSummary()
        .then((res) => setStats(res.stats))
        .catch(() => undefined);
    }, [])
  );

  const canManageProperties =
    user?.role === "AGENT" ||
    user?.role === "DEVELOPER" ||
    user?.role === "ADMIN";

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <View style={styles.card}>
        <View style={styles.avatar}>
          <Text style={styles.avatarText}>
            {(user?.name || "U").charAt(0).toUpperCase()}
          </Text>
        </View>

        <Text style={styles.name}>{user?.name || "REBX Member"}</Text>
        <Text style={styles.email}>{user?.email}</Text>
        {user?.username ? (
          <Text style={styles.username}>@{user.username}</Text>
        ) : null}

        <View style={styles.badge}>
          <Ionicons name="shield-checkmark" size={13} color={colors.emeraldText} />
          <Text style={styles.badgeText}>{user?.role ?? "USER"} ACCOUNT</Text>
        </View>
      </View>

      {stats.length > 0 ? (
        <View style={styles.statsRow}>
          {stats.map((s) => (
            <View key={s.label} style={styles.statBox}>
              <Text style={styles.statVal}>{s.value}</Text>
              <Text style={styles.statLbl}>{s.label}</Text>
            </View>
          ))}
        </View>
      ) : null}

      <View style={styles.menuGroup}>
        <MenuRow
          icon="create-outline"
          iconBg="#EFF6FF"
          iconColor="#1D4ED8"
          label="Edit Profile & Password"
          subtitle="Update name, bio, phone & security"
          onPress={() => router.push("/(app)/edit-profile" as Href)}
        />
        {canManageProperties && user?.username ? (
          <MenuRow
            icon="globe-outline"
            iconBg="#ECFDF5"
            iconColor={colors.emeraldText}
            label="View My Portfolio"
            subtitle={`@${user.username} public showcase`}
            onPress={() =>
              router.push(`/(app)/portfolio/${user.username}` as Href)
            }
          />
        ) : null}
        {canManageProperties ? (
          <MenuRow
            icon="business-outline"
            iconBg="#ECFDF5"
            iconColor={colors.emeraldText}
            label="My Properties"
            subtitle="Add, edit & manage your listings"
            onPress={() => router.push("/(app)/my-listings" as Href)}
          />
        ) : null}
        {user?.role === "ADMIN" ? (
          <MenuRow
            icon="shield-checkmark-outline"
            iconBg="#FEF3C7"
            iconColor="#B45309"
            label="Admin Panel"
            subtitle="Quick approvals & platform overview"
            onPress={() => router.push("/(app)/admin" as Href)}
          />
        ) : null}
        <MenuRow
          icon="heart-outline"
          iconBg="#FFF1F2"
          iconColor="#E11D48"
          label="My Shortlist"
          subtitle="Saved properties you liked"
          onPress={() => router.push("/(app)/shortlist" as Href)}
        />
        <MenuRow
          icon="calendar-outline"
          iconBg="#F3E8FF"
          iconColor="#7C3AED"
          label="My Site Visits"
          subtitle="Upcoming & past property tours"
          onPress={() => router.push("/(app)/site-visits" as Href)}
        />
      </View>

      <View style={styles.metaCard}>
        <View style={styles.infoRow}>
          <Text style={styles.infoLabel}>User ID</Text>
          <Text style={styles.infoValue}>#{user?.id}</Text>
        </View>
        <View style={styles.infoDivider} />
        <View style={styles.infoRow}>
          <Text style={styles.infoLabel}>API Server</Text>
          <Text style={styles.infoValue} numberOfLines={1}>
            {API_BASE_URL}
          </Text>
        </View>
      </View>

      <Pressable style={styles.logoutBtn} onPress={() => void logout()}>
        <Ionicons name="log-out-outline" size={18} color={colors.white} />
        <Text style={styles.logoutText}>Log Out</Text>
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#F1F5F9" },
  content: { padding: 16, paddingBottom: 32, gap: 14 },
  card: {
    backgroundColor: colors.white,
    borderRadius: 20,
    padding: 24,
    alignItems: "center",
    shadowColor: "#0F172A",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 8,
    elevation: 2,
  },
  avatar: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: colors.navy,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 14,
  },
  avatarText: { fontSize: 30, fontWeight: "800", color: "#10B981" },
  name: { fontSize: 21, fontWeight: "800", color: colors.slate900 },
  email: { marginTop: 2, fontSize: 14, color: colors.slate600 },
  username: { marginTop: 2, fontSize: 13, fontWeight: "600", color: colors.emerald },
  badge: {
    marginTop: 12,
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    backgroundColor: colors.emeraldSoft,
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 999,
  },
  badgeText: {
    color: colors.emeraldText,
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 0.6,
  },
  statsRow: { flexDirection: "row", gap: 8 },
  statBox: {
    flex: 1,
    backgroundColor: colors.white,
    borderRadius: 14,
    paddingVertical: 12,
    paddingHorizontal: 6,
    alignItems: "center",
    borderWidth: 1,
    borderColor: colors.border,
  },
  statVal: { fontSize: 18, fontWeight: "800", color: colors.charcoal },
  statLbl: { marginTop: 2, fontSize: 10, fontWeight: "600", color: colors.slate600 },
  menuGroup: { gap: 10 },
  menuBtn: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: colors.white,
    borderRadius: 16,
    padding: 14,
    gap: 12,
    shadowColor: "#0F172A",
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.04,
    shadowRadius: 6,
    elevation: 1,
  },
  iconWrap: {
    width: 42,
    height: 42,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  menuContent: { flex: 1 },
  menuText: { fontSize: 15, fontWeight: "700", color: colors.slate900 },
  menuSub: { marginTop: 1, fontSize: 12, color: colors.slate600 },
  metaCard: {
    backgroundColor: colors.white,
    borderRadius: 16,
    paddingHorizontal: 16,
    paddingVertical: 8,
    shadowColor: "#0F172A",
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.04,
    shadowRadius: 6,
    elevation: 1,
  },
  infoRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    paddingVertical: 10,
  },
  infoDivider: { height: 1, backgroundColor: "#F1F5F9" },
  infoLabel: { fontSize: 13, color: colors.slate600, fontWeight: "500" },
  infoValue: {
    fontSize: 13,
    color: colors.slate900,
    fontWeight: "600",
    maxWidth: "65%",
  },
  logoutBtn: {
    marginTop: 4,
    flexDirection: "row",
    gap: 8,
    backgroundColor: "#DC2626",
    borderRadius: 14,
    paddingVertical: 14,
    alignItems: "center",
    justifyContent: "center",
  },
  logoutText: { color: colors.white, fontSize: 15, fontWeight: "700" },
});
