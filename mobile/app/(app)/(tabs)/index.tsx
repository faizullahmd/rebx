import { useCallback, useMemo, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Image,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useFocusEffect, useRouter, type Href } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import { fetchListings } from "@/api/listings";
import { fetchShortlist, toggleShortlist } from "@/api/shortlist";
import { useAuth } from "@/auth/AuthContext";
import RebxLogo from "@/components/RebxLogo";
import type { ListingSummary } from "@/types";
import { formatListingPrice, resolveMediaUrl } from "@/utils/media";
import { colors } from "@/theme/colors";

type QuickFilter =
  | "ALL"
  | "FOR_SALE"
  | "FOR_RENT"
  | "APARTMENT"
  | "VILLA"
  | "COMMERCIAL";

const FILTERS: Array<{ key: QuickFilter; label: string }> = [
  { key: "ALL", label: "All" },
  { key: "FOR_SALE", label: "For Sale" },
  { key: "FOR_RENT", label: "For Rent" },
  { key: "APARTMENT", label: "Apartment" },
  { key: "VILLA", label: "Villa" },
  { key: "COMMERCIAL", label: "Commercial" },
];

export default function ExploreScreen() {
  const router = useRouter();
  const { user } = useAuth();
  const [items, setItems] = useState<ListingSummary[]>([]);
  const [savedIds, setSavedIds] = useState<Set<number>>(new Set());
  const [query, setQuery] = useState("");
  const [activeFilter, setActiveFilter] = useState<QuickFilter>("ALL");
  const [showMoreFilters, setShowMoreFilters] = useState(false);
  const [cityFilter, setCityFilter] = useState("");
  const [minPrice, setMinPrice] = useState("");
  const [maxPrice, setMaxPrice] = useState("");
  const [bedroomsFilter, setBedroomsFilter] = useState<string>("");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    async (
      searchText?: string,
      isRefresh = false,
      overrides?: {
        city?: string;
        minPrice?: string;
        maxPrice?: string;
        bedrooms?: string;
      }
    ) => {
      if (isRefresh) setRefreshing(true);
      else setLoading(true);
      setError(null);
      try {
        const [listingsData, shortlistData] = await Promise.all([
          fetchListings({
            q: searchText,
            city: overrides ? overrides.city : cityFilter,
            minPrice: overrides ? overrides.minPrice : minPrice,
            maxPrice: overrides ? overrides.maxPrice : maxPrice,
            bedrooms: overrides ? overrides.bedrooms : bedroomsFilter,
          }),
          fetchShortlist().catch(() => []),
        ]);
        setItems(listingsData);
        setSavedIds(new Set(shortlistData.map((s) => s.listingId)));
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to load listings.");
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [cityFilter, minPrice, maxPrice, bedroomsFilter]
  );

  const activeAdvCount = [cityFilter, minPrice, maxPrice, bedroomsFilter].filter(
    (v) => v.trim().length > 0
  ).length;

  useFocusEffect(
    useCallback(() => {
      void load(query);
    }, [load]) // eslint-disable-line react-hooks/exhaustive-deps
  );

  const filteredItems = useMemo(() => {
    if (activeFilter === "ALL") return items;
    return items.filter((item) => {
      if (activeFilter === "FOR_SALE" || activeFilter === "FOR_RENT") {
        return item.transactionType === activeFilter;
      }
      if (activeFilter === "COMMERCIAL") {
        return item.propertyCategory === "COMMERCIAL";
      }
      return item.propertyType === activeFilter;
    });
  }, [items, activeFilter]);

  async function handleToggleSave(listingId: number) {
    // Optimistic toggle for crisp feel
    setSavedIds((prev) => {
      const next = new Set(prev);
      if (next.has(listingId)) next.delete(listingId);
      else next.add(listingId);
      return next;
    });
    try {
      const res = await toggleShortlist(listingId);
      setSavedIds((prev) => {
        const next = new Set(prev);
        if (res.saved) next.add(listingId);
        else next.delete(listingId);
        return next;
      });
    } catch {
      // Revert on error
      setSavedIds((prev) => {
        const next = new Set(prev);
        if (next.has(listingId)) next.delete(listingId);
        else next.add(listingId);
        return next;
      });
    }
  }

  function renderCard({ item }: { item: ListingSummary }) {
    const cover = resolveMediaUrl(item.imageUrl);
    const isSaved = savedIds.has(item.id);
    return (
      <Pressable
        style={styles.card}
        onPress={() => router.push(`/(app)/listing/${item.id}` as Href)}
      >
        <View style={styles.imageWrap}>
          {cover ? (
            <Image source={{ uri: cover }} style={styles.image} resizeMode="cover" />
          ) : (
            <View style={styles.imageFallback}>
              <Ionicons name="home-outline" size={34} color={colors.slate400} />
              <Text style={styles.fallbackText}>REBX Property</Text>
            </View>
          )}

          <View style={styles.overlayTop}>
            <View style={styles.typePill}>
              <Text style={styles.typePillText}>
                {item.transactionType.replace("_", " ")}
              </Text>
            </View>
            <Pressable
              style={styles.heartBtn}
              hitSlop={8}
              onPress={() => void handleToggleSave(item.id)}
            >
              <Ionicons
                name={isSaved ? "heart" : "heart-outline"}
                size={19}
                color={isSaved ? "#E11D48" : colors.slate900}
              />
            </Pressable>
          </View>
        </View>

        <View style={styles.cardBody}>
          <View style={styles.priceRow}>
            <Text style={styles.price}>{formatListingPrice(item)}</Text>
            {item.tagName ? (
              <Text style={styles.tagBadge}>{item.tagName}</Text>
            ) : null}
          </View>

          <Text style={styles.title} numberOfLines={2}>
            {item.title}
          </Text>

          <View style={styles.locationRow}>
            <Ionicons name="location-outline" size={14} color={colors.slate600} />
            <Text style={styles.location} numberOfLines={1}>
              {item.addressLine}, {item.city}
            </Text>
          </View>

          {(item.bedrooms || item.bathrooms || item.areaSqFt) ? (
            <View style={styles.specsRow}>
              {item.bedrooms ? (
                <View style={styles.specItem}>
                  <Ionicons name="bed-outline" size={14} color={colors.emerald} />
                  <Text style={styles.spec}>{item.bedrooms} Beds</Text>
                </View>
              ) : null}
              {item.bathrooms ? (
                <View style={styles.specItem}>
                  <Ionicons name="water-outline" size={14} color={colors.emerald} />
                  <Text style={styles.spec}>{item.bathrooms} Baths</Text>
                </View>
              ) : null}
              {item.areaSqFt ? (
                <View style={styles.specItem}>
                  <Ionicons name="resize-outline" size={14} color={colors.emerald} />
                  <Text style={styles.spec}>
                    {item.areaSqFt.toLocaleString("en-IN")} sq ft
                  </Text>
                </View>
              ) : null}
            </View>
          ) : null}
        </View>
      </Pressable>
    );
  }

  return (
    <SafeAreaView style={styles.safeArea} edges={["top"]}>
      {/* Clean White Branded Header (matches rebx.app) */}
      <View style={styles.header}>
        <View>
          <RebxLogo height={24} />
          <Text style={styles.greeting}>
            {user?.name
              ? `Hi ${user.name.split(" ")[0]}, find your next home`
              : "Find your next home"}
          </Text>
        </View>
        <Pressable
          style={styles.headerIconBtn}
          onPress={() => router.push("/(app)/shortlist" as Href)}
        >
          <Ionicons name="heart-outline" size={21} color={colors.charcoal} />
          {savedIds.size > 0 ? (
            <View style={styles.countDot}>
              <Text style={styles.countDotText}>
                {savedIds.size > 9 ? "9+" : savedIds.size}
              </Text>
            </View>
          ) : null}
        </Pressable>
      </View>

      {/* Modern Search Bar */}
      <View style={styles.searchWrap}>
        <View style={styles.searchBar}>
          <Ionicons name="search" size={18} color={colors.slate400} />
          <TextInput
            style={styles.searchInput}
            value={query}
            onChangeText={setQuery}
            placeholder="Search city, project, or developer..."
            placeholderTextColor={colors.slate400}
            returnKeyType="search"
            onSubmitEditing={() => void load(query)}
          />
          {query.length > 0 ? (
            <Pressable
              onPress={() => {
                setQuery("");
                void load("");
              }}
            >
              <Ionicons name="close-circle" size={18} color={colors.slate400} />
            </Pressable>
          ) : null}
          <Pressable style={styles.goBtn} onPress={() => void load(query)}>
            <Ionicons name="arrow-forward" size={16} color={colors.white} />
          </Pressable>
        </View>

        {/* Horizontal Filter Pills */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.filtersRow}
        >
          {FILTERS.map((f) => {
            const active = activeFilter === f.key;
            return (
              <Pressable
                key={f.key}
                style={[styles.filterPill, active && styles.filterPillActive]}
                onPress={() => setActiveFilter(f.key)}
              >
                <Text
                  style={[
                    styles.filterText,
                    active && styles.filterTextActive,
                  ]}
                >
                  {f.label}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>

        {/* Option B: Collapsible More Filters Row */}
        <Pressable
          style={styles.moreToggle}
          onPress={() => setShowMoreFilters((prev) => !prev)}
        >
          <View style={styles.moreToggleLeft}>
            <Ionicons
              name="options-outline"
              size={14}
              color={activeAdvCount > 0 ? colors.emeraldText : colors.slate600}
            />
            <Text
              style={[
                styles.moreToggleText,
                activeAdvCount > 0 && { color: colors.emeraldText },
              ]}
            >
              More Filters (City, Price, BHK)
              {activeAdvCount > 0 ? ` · ${activeAdvCount} active` : ""}
            </Text>
          </View>
          <Ionicons
            name={showMoreFilters ? "chevron-up" : "chevron-down"}
            size={16}
            color={colors.slate600}
          />
        </Pressable>

        {showMoreFilters ? (
          <View style={styles.inlineFilterPanel}>
            <Text style={styles.filterLabel}>City</Text>
            <TextInput
              style={styles.filterInput}
              value={cityFilter}
              onChangeText={setCityFilter}
              placeholder="e.g. Hyderabad"
              placeholderTextColor={colors.slate400}
            />

            <View style={{ flexDirection: "row", gap: 10 }}>
              <View style={{ flex: 1 }}>
                <Text style={styles.filterLabel}>Min Price (₹)</Text>
                <TextInput
                  style={styles.filterInput}
                  value={minPrice}
                  onChangeText={setMinPrice}
                  keyboardType="numeric"
                  placeholder="Any"
                  placeholderTextColor={colors.slate400}
                />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.filterLabel}>Max Price (₹)</Text>
                <TextInput
                  style={styles.filterInput}
                  value={maxPrice}
                  onChangeText={setMaxPrice}
                  keyboardType="numeric"
                  placeholder="Any"
                  placeholderTextColor={colors.slate400}
                />
              </View>
            </View>

            <Text style={styles.filterLabel}>Bedrooms</Text>
            <View style={styles.bhkRow}>
              {["", "1", "2", "3", "4"].map((b) => {
                const active = bedroomsFilter === b;
                return (
                  <Pressable
                    key={b || "any"}
                    style={[
                      styles.filterPill,
                      active && styles.filterPillActive,
                    ]}
                    onPress={() => setBedroomsFilter(b)}
                  >
                    <Text
                      style={[
                        styles.filterText,
                        active && styles.filterTextActive,
                      ]}
                    >
                      {b ? `${b}+` : "Any"}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <View style={styles.inlineBtnRow}>
              <Pressable
                style={styles.resetBtn}
                onPress={() => {
                  setCityFilter("");
                  setMinPrice("");
                  setMaxPrice("");
                  setBedroomsFilter("");
                  setShowMoreFilters(false);
                  void load(query, false, {
                    city: "",
                    minPrice: "",
                    maxPrice: "",
                    bedrooms: "",
                  });
                }}
              >
                <Text style={styles.resetText}>Reset</Text>
              </Pressable>
              <Pressable
                style={styles.applyBtn}
                onPress={() => {
                  setShowMoreFilters(false);
                  void load(query);
                }}
              >
                <Text style={styles.applyText}>Apply Filters</Text>
              </Pressable>
            </View>
          </View>
        ) : null}
      </View>

      {error ? (
        <View style={styles.centerBox}>
          <Ionicons name="cloud-offline-outline" size={38} color="#B91C1C" />
          <Text style={styles.errorText}>{error}</Text>
          <Pressable style={styles.retryBtn} onPress={() => void load(query)}>
            <Text style={styles.retryText}>Retry</Text>
          </Pressable>
        </View>
      ) : loading ? (
        <View style={styles.centerBox}>
          <ActivityIndicator size="large" color={colors.emerald} />
        </View>
      ) : (
        <FlatList
          data={filteredItems}
          keyExtractor={(item) => String(item.id)}
          renderItem={renderCard}
          contentContainerStyle={styles.listContent}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => void load(query, true)}
              tintColor={colors.emerald}
            />
          }
          ListHeaderComponent={
            <Text style={styles.resultsCount}>
              {filteredItems.length} propert{filteredItems.length === 1 ? "y" : "ies"} available
            </Text>
          }
          ListEmptyComponent={
            <View style={styles.centerBox}>
              <Ionicons name="search-outline" size={38} color={colors.slate400} />
              <Text style={styles.emptyText}>No matching properties found.</Text>
            </View>
          }
        />
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colors.white },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 18,
    paddingTop: 10,
    paddingBottom: 10,
    backgroundColor: colors.white,
  },
  greeting: { marginTop: 4, fontSize: 12, color: colors.slate600, fontWeight: "500" },
  headerIconBtn: {
    width: 42,
    height: 42,
    borderRadius: 12,
    backgroundColor: colors.slate100,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: "center",
    justifyContent: "center",
  },
  countDot: {
    position: "absolute",
    top: -4,
    right: -4,
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: "#E11D48",
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 4,
  },
  countDotText: { color: colors.white, fontSize: 10, fontWeight: "800" },
  searchWrap: {
    backgroundColor: colors.white,
    paddingTop: 12,
    paddingBottom: 10,
    borderBottomWidth: 1,
    borderBottomColor: "#E2E8F0",
  },
  searchBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginHorizontal: 14,
    backgroundColor: "#F1F5F9",
    borderRadius: 999,
    paddingLeft: 14,
    paddingRight: 5,
    paddingVertical: 5,
  },
  searchInput: {
    flex: 1,
    fontSize: 14,
    color: colors.slate900,
    paddingVertical: 6,
  },
  goBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: colors.emerald,
    alignItems: "center",
    justifyContent: "center",
  },
  filtersRow: {
    gap: 8,
    paddingHorizontal: 14,
    paddingTop: 10,
  },
  filterPill: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: "#F1F5F9",
  },
  filterPillActive: {
    backgroundColor: colors.navy,
  },
  filterText: { fontSize: 12, fontWeight: "600", color: colors.slate600 },
  filterTextActive: { color: colors.white },
  listContent: {
    padding: 14,
    paddingBottom: 24,
    gap: 16,
    backgroundColor: "#F1F5F9",
    flexGrow: 1,
  },
  resultsCount: { fontSize: 12, fontWeight: "700", color: colors.slate600, marginBottom: -4 },
  card: {
    backgroundColor: colors.white,
    borderRadius: 20,
    overflow: "hidden",
    shadowColor: "#0F172A",
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.08,
    shadowRadius: 10,
    elevation: 3,
  },
  imageWrap: { position: "relative" },
  image: { width: "100%", height: 200, backgroundColor: "#E2E8F0" },
  imageFallback: {
    width: "100%",
    height: 160,
    backgroundColor: "#E2E8F0",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
  },
  fallbackText: { color: colors.slate600, fontWeight: "600", fontSize: 12 },
  overlayTop: {
    position: "absolute",
    top: 12,
    left: 12,
    right: 12,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  typePill: {
    backgroundColor: "rgba(15,23,42,0.78)",
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
  },
  typePillText: {
    color: colors.white,
    fontSize: 10,
    fontWeight: "700",
    letterSpacing: 0.5,
  },
  heartBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: "rgba(255,255,255,0.92)",
    alignItems: "center",
    justifyContent: "center",
  },
  cardBody: { padding: 15 },
  priceRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  price: { fontSize: 21, fontWeight: "800", color: colors.slate900 },
  tagBadge: {
    fontSize: 10,
    fontWeight: "700",
    color: "#1E3A8A",
    backgroundColor: "#DBEAFE",
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 999,
    overflow: "hidden",
  },
  title: { marginTop: 4, fontSize: 16, fontWeight: "700", color: colors.slate900 },
  locationRow: { marginTop: 5, flexDirection: "row", alignItems: "center", gap: 4 },
  location: { flex: 1, fontSize: 12, color: colors.slate600 },
  specsRow: {
    marginTop: 12,
    paddingTop: 11,
    borderTopWidth: 1,
    borderTopColor: "#F1F5F9",
    flexDirection: "row",
    gap: 16,
  },
  specItem: { flexDirection: "row", alignItems: "center", gap: 5 },
  spec: { fontSize: 12, fontWeight: "600", color: colors.slate900 },
  centerBox: {
    flex: 1,
    backgroundColor: "#F1F5F9",
    alignItems: "center",
    justifyContent: "center",
    padding: 28,
    gap: 10,
  },
  errorText: { color: "#B91C1C", textAlign: "center", fontSize: 14 },
  emptyText: { color: colors.slate600, fontSize: 14, fontWeight: "500" },
  retryBtn: {
    marginTop: 6,
    backgroundColor: colors.emerald,
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: 10,
  },
  retryText: { color: colors.white, fontWeight: "700" },
  moreToggle: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginHorizontal: 14,
    marginTop: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: "#F8FAFC",
    borderWidth: 1,
    borderColor: colors.border,
  },
  moreToggleLeft: { flexDirection: "row", alignItems: "center", gap: 6 },
  moreToggleText: { fontSize: 12, fontWeight: "600", color: colors.slate600 },
  inlineFilterPanel: {
    marginHorizontal: 14,
    marginTop: 8,
    padding: 12,
    borderRadius: 14,
    backgroundColor: "#F8FAFC",
    borderWidth: 1,
    borderColor: colors.border,
  },
  filterLabel: {
    fontSize: 11,
    fontWeight: "700",
    color: colors.slate600,
    marginBottom: 4,
  },
  filterInput: {
    borderWidth: 1,
    borderColor: colors.slate300,
    borderRadius: 9,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 13,
    color: colors.charcoal,
    backgroundColor: colors.white,
    marginBottom: 10,
  },
  bhkRow: { flexDirection: "row", flexWrap: "wrap", gap: 7, marginBottom: 12 },
  inlineBtnRow: { flexDirection: "row", gap: 10 },
  resetBtn: {
    flex: 1,
    borderWidth: 1,
    borderColor: colors.slate300,
    borderRadius: 10,
    paddingVertical: 10,
    alignItems: "center",
    backgroundColor: colors.white,
  },
  resetText: { color: colors.charcoal, fontWeight: "700", fontSize: 13 },
  applyBtn: {
    flex: 2,
    backgroundColor: colors.emerald,
    borderRadius: 10,
    paddingVertical: 10,
    alignItems: "center",
  },
  applyText: { color: colors.white, fontWeight: "700", fontSize: 13 },
});
