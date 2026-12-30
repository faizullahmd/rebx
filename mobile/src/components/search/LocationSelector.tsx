import { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import {
  fetchLocationSuggestions,
  type LocalitySelection,
  type LocationSuggestion,
} from "@/api/listings";
import {
  getRecentLocations,
  recordRecentLocation,
  type RecentLocationItem,
} from "@/state/searchFilterStore";
import { colors } from "@/theme/colors";
import { formatLocalityLabel } from "./searchTypes";

export default function LocationSelector({
  selectedCities,
  selectedLocalities,
  onChange,
}: {
  selectedCities: string[];
  selectedLocalities: LocalitySelection[];
  onChange: (next: {
    locations: string[];
    localities: LocalitySelection[];
  }) => void;
}) {
  const [input, setInput] = useState("");
  const [citySuggestions, setCitySuggestions] = useState<LocationSuggestion[]>([]);
  const [localitySuggestions, setLocalitySuggestions] = useState<LocationSuggestion[]>([]);
  const [recents, setRecents] = useState<RecentLocationItem[]>(() =>
    getRecentLocations()
  );
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      setLoading(true);
      fetchLocationSuggestions(input, { signal: controller.signal })
        .then((res) => {
          if (controller.signal.aborted) return;
          setCitySuggestions(res.cities);
          setLocalitySuggestions(res.localities);
        })
        .catch(() => {
          if (!controller.signal.aborted) {
            setCitySuggestions([]);
            setLocalitySuggestions([]);
          }
        })
        .finally(() => {
          if (!controller.signal.aborted) setLoading(false);
        });
    }, 250);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [input]);

  function addCity(raw: string) {
    const cleaned = raw.trim();
    if (!cleaned) return;
    const exists = selectedCities.some(
      (s) => s.toLowerCase() === cleaned.toLowerCase()
    );
    const nextCities = exists ? selectedCities : [...selectedCities, cleaned];
    onChange({ locations: nextCities, localities: selectedLocalities });
    recordRecentLocation({ type: "city", city: cleaned, label: cleaned });
    setRecents(getRecentLocations());
    setInput("");
  }

  function addLocality(locality: string, city?: string) {
    const cleanLoc = locality.trim();
    const cleanCity = city?.trim() || undefined;
    if (!cleanLoc) return;
    const exists = selectedLocalities.some(
      (s) =>
        s.locality.toLowerCase() === cleanLoc.toLowerCase() &&
        (s.city ?? "").toLowerCase() === (cleanCity ?? "").toLowerCase()
    );
    const nextLocalities = exists
      ? selectedLocalities
      : [...selectedLocalities, { locality: cleanLoc, city: cleanCity }];
    onChange({ locations: selectedCities, localities: nextLocalities });
    recordRecentLocation({
      type: "locality",
      locality: cleanLoc,
      city: cleanCity ?? "",
      label: cleanCity ? `${cleanLoc}, ${cleanCity}` : cleanLoc,
    });
    setRecents(getRecentLocations());
    setInput("");
  }

  function removeCity(city: string) {
    onChange({
      locations: selectedCities.filter((s) => s !== city),
      localities: selectedLocalities,
    });
  }

  function removeLocality(target: LocalitySelection) {
    onChange({
      locations: selectedCities,
      localities: selectedLocalities.filter(
        (s) =>
          !(
            s.locality.toLowerCase() === target.locality.toLowerCase() &&
            (s.city ?? "").toLowerCase() === (target.city ?? "").toLowerCase()
          )
      ),
    });
  }

  const visibleCities = citySuggestions.filter(
    (s) => !selectedCities.some((sel) => sel.toLowerCase() === s.city.toLowerCase())
  );

  const visibleLocalities = localitySuggestions.filter(
    (s) =>
      !selectedLocalities.some(
        (sel) =>
          sel.locality.toLowerCase() === (s.locality ?? "").toLowerCase() &&
          (sel.city ?? "").toLowerCase() === s.city.toLowerCase()
      )
  );

  const visibleRecents = recents.filter((r) => {
    if (r.type === "city") {
      return !selectedCities.some((c) => c.toLowerCase() === r.city.toLowerCase());
    }
    return !selectedLocalities.some(
      (l) =>
        l.locality.toLowerCase() === (r.locality ?? "").toLowerCase() &&
        (l.city ?? "").toLowerCase() === r.city.toLowerCase()
    );
  });

  const isTyping = input.trim().length > 0;

  return (
    <View style={styles.card}>
      <Text style={styles.title}>Locations</Text>
      <Text style={styles.subtitle}>
        Search and select multiple cities or localities (e.g. Mokila, Hyderabad)
      </Text>

      <View style={styles.inputRow}>
        <Ionicons name="location-outline" size={18} color={colors.slate400} />
        <TextInput
          style={styles.input}
          value={input}
          onChangeText={setInput}
          placeholder="Search city or locality..."
          placeholderTextColor={colors.slate400}
          returnKeyType="done"
          onSubmitEditing={() => addCity(input)}
        />
        {isTyping ? (
          <Pressable hitSlop={6} onPress={() => setInput("")}>
            <Ionicons name="close-circle" size={17} color={colors.slate400} />
          </Pressable>
        ) : null}
        {isTyping ? (
          <Pressable style={styles.addBtn} onPress={() => addCity(input)}>
            <Text style={styles.addBtnText}>Add</Text>
          </Pressable>
        ) : null}
      </View>

      {selectedCities.length > 0 || selectedLocalities.length > 0 ? (
        <View style={styles.chipsWrap}>
          {selectedCities.map((city) => (
            <View key={`city-${city}`} style={styles.selectedChip}>
              <Ionicons name="business-outline" size={12} color={colors.emeraldText} />
              <Text style={styles.selectedChipText}>{city}</Text>
              <Pressable hitSlop={6} onPress={() => removeCity(city)}>
                <Ionicons name="close" size={14} color={colors.emeraldText} />
              </Pressable>
            </View>
          ))}
          {selectedLocalities.map((loc) => {
            const label = formatLocalityLabel(loc);
            return (
              <View key={`loc-${label}`} style={styles.selectedChip}>
                <Ionicons name="location-outline" size={12} color={colors.emeraldText} />
                <Text style={styles.selectedChipText}>{label}</Text>
                <Pressable hitSlop={6} onPress={() => removeLocality(loc)}>
                  <Ionicons name="close" size={14} color={colors.emeraldText} />
                </Pressable>
              </View>
            );
          })}
        </View>
      ) : null}

      {!isTyping && visibleRecents.length > 0 ? (
        <View style={styles.suggestSection}>
          <Text style={styles.suggestHeading}>Recently Searched</Text>
          <View style={styles.chipsWrap}>
            {visibleRecents.map((item) => (
              <Pressable
                key={`recent-${item.type}-${item.label}`}
                style={styles.suggestChip}
                onPress={() =>
                  item.type === "locality" && item.locality
                    ? addLocality(item.locality, item.city)
                    : addCity(item.city)
                }
              >
                <Ionicons name="time-outline" size={13} color={colors.slate600} />
                <Text style={styles.suggestText}>{item.label}</Text>
              </Pressable>
            ))}
          </View>
        </View>
      ) : null}

      {loading ? (
        <View style={styles.suggestionRow}>
          <ActivityIndicator size="small" color={colors.emerald} />
          <Text style={styles.hint}>Searching locations...</Text>
        </View>
      ) : (
        <>
          {visibleCities.length > 0 ? (
            <View style={styles.suggestSection}>
              <Text style={styles.suggestHeading}>
                {isTyping ? "Matching Cities" : "Popular Cities"}
              </Text>
              <View style={styles.chipsWrap}>
                {visibleCities.map((item) => (
                  <Pressable
                    key={`sug-city-${item.city}`}
                    style={styles.suggestChip}
                    onPress={() => addCity(item.city)}
                  >
                    <Ionicons name="add" size={14} color={colors.slate600} />
                    <Text style={styles.suggestText}>
                      {item.city} ({item.count})
                    </Text>
                  </Pressable>
                ))}
              </View>
            </View>
          ) : null}

          {isTyping && visibleLocalities.length > 0 ? (
            <View style={styles.suggestSection}>
              <Text style={styles.suggestHeading}>Matching Localities</Text>
              <View style={styles.localityList}>
                {visibleLocalities.slice(0, 8).map((item) => (
                  <Pressable
                    key={`sug-loc-${item.label}`}
                    style={styles.localityRow}
                    onPress={() => addLocality(item.locality ?? item.label, item.city)}
                  >
                    <View style={styles.localityLeft}>
                      <Ionicons name="location-outline" size={15} color={colors.emerald} />
                      <View>
                        <Text style={styles.localityName}>{item.locality}</Text>
                        <Text style={styles.localityCity}>{item.city}</Text>
                      </View>
                    </View>
                    <Text style={styles.localityCount}>
                      {item.count} listing{item.count === 1 ? "" : "s"}
                    </Text>
                  </Pressable>
                ))}
              </View>
            </View>
          ) : null}
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.white,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 14,
  },
  title: { fontSize: 15, fontWeight: "700", color: colors.charcoal },
  subtitle: { marginTop: 2, fontSize: 12, color: colors.slate600, marginBottom: 10 },
  inputRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderWidth: 1,
    borderColor: colors.slate300,
    borderRadius: 12,
    paddingHorizontal: 12,
    backgroundColor: "#F8FAFC",
  },
  input: {
    flex: 1,
    paddingVertical: 10,
    fontSize: 14,
    color: colors.charcoal,
  },
  addBtn: {
    backgroundColor: colors.emerald,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  addBtnText: { color: colors.white, fontSize: 12, fontWeight: "700" },
  chipsWrap: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    marginTop: 8,
  },
  selectedChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    backgroundColor: colors.emeraldSoft,
    borderColor: colors.emerald,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  selectedChipText: {
    fontSize: 12,
    fontWeight: "700",
    color: colors.emeraldText,
  },
  suggestionRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginTop: 10,
  },
  hint: { fontSize: 12, color: colors.slate600 },
  suggestSection: { marginTop: 12 },
  suggestHeading: { fontSize: 11, fontWeight: "700", color: colors.slate600 },
  suggestChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: colors.slate100,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  suggestText: { fontSize: 12, fontWeight: "600", color: colors.charcoal },
  localityList: {
    marginTop: 8,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 12,
    overflow: "hidden",
  },
  localityRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderBottomWidth: 1,
    borderBottomColor: "#F1F5F9",
    backgroundColor: colors.white,
  },
  localityLeft: { flexDirection: "row", alignItems: "center", gap: 8 },
  localityName: { fontSize: 13, fontWeight: "700", color: colors.charcoal },
  localityCity: { fontSize: 11, color: colors.slate600 },
  localityCount: { fontSize: 11, fontWeight: "600", color: colors.slate600 },
});
