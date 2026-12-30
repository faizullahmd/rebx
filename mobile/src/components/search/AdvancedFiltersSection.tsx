import { useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { colors } from "@/theme/colors";
import {
  AVAILABILITY_OPTIONS,
  FACING_OPTIONS,
  FURNISHING_OPTIONS,
  PROPERTY_AGE_OPTIONS,
  getAreaValidationError,
  type SearchFiltersState,
} from "./searchTypes";

const PARKING_OPTIONS = ["", "1", "2", "3"];

function toggleInList(list: string[], value: string): string[] {
  return list.includes(value) ? list.filter((x) => x !== value) : [...list, value];
}

export default function AdvancedFiltersSection({
  filters,
  onPatch,
}: {
  filters: SearchFiltersState;
  onPatch: (patch: Partial<SearchFiltersState>) => void;
}) {
  const [expanded, setExpanded] = useState(false);

  const activeCount =
    (filters.minArea || filters.maxArea ? 1 : 0) +
    filters.furnishings.length +
    filters.availabilities.length +
    filters.facings.length +
    (filters.parkingSpots ? 1 : 0) +
    filters.propertyAgeRanges.length +
    (filters.tag.trim() ? 1 : 0);

  const areaError = getAreaValidationError(filters.minArea, filters.maxArea);
  const showResidentialExtras = filters.purpose !== "COMMERCIAL";

  return (
    <View style={styles.card}>
      <Pressable
        style={styles.headerRow}
        onPress={() => setExpanded((prev) => !prev)}
      >
        <View style={styles.headerLeft}>
          <Ionicons name="options-outline" size={18} color={colors.charcoal} />
          <Text style={styles.title}>
            More Filters{activeCount > 0 ? ` (${activeCount})` : ""}
          </Text>
        </View>
        <Ionicons
          name={expanded ? "chevron-up" : "chevron-down"}
          size={18}
          color={colors.slate600}
        />
      </Pressable>

      {expanded ? (
        <View style={styles.body}>
          <Text style={styles.label}>Area (sq ft)</Text>
          <View style={styles.inputRow}>
            <View style={styles.col}>
              <TextInput
                style={styles.input}
                value={filters.minArea}
                onChangeText={(val) =>
                  onPatch({ minArea: val.replace(/[^0-9]/g, "") })
                }
                keyboardType="numeric"
                placeholder="Min sq ft"
                placeholderTextColor={colors.slate400}
              />
            </View>
            <View style={styles.col}>
              <TextInput
                style={styles.input}
                value={filters.maxArea}
                onChangeText={(val) =>
                  onPatch({ maxArea: val.replace(/[^0-9]/g, "") })
                }
                keyboardType="numeric"
                placeholder="Max sq ft"
                placeholderTextColor={colors.slate400}
              />
            </View>
          </View>
          {areaError ? <Text style={styles.error}>{areaError}</Text> : null}

          <Text style={styles.label}>Furnishing</Text>
          <View style={styles.wrap}>
            {FURNISHING_OPTIONS.map((opt) => {
              const active = filters.furnishings.includes(opt.value);
              return (
                <Pressable
                  key={opt.value}
                  style={[styles.chip, active && styles.chipActive]}
                  onPress={() =>
                    onPatch({
                      furnishings: toggleInList(filters.furnishings, opt.value),
                    })
                  }
                >
                  <Text style={[styles.chipText, active && styles.chipTextActive]}>
                    {opt.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <Text style={styles.label}>Property Age & Availability</Text>
          <View style={styles.wrap}>
            {AVAILABILITY_OPTIONS.map((opt) => {
              const active = filters.availabilities.includes(opt.value);
              return (
                <Pressable
                  key={opt.value}
                  style={[styles.chip, active && styles.chipActive]}
                  onPress={() =>
                    onPatch({
                      availabilities: toggleInList(filters.availabilities, opt.value),
                    })
                  }
                >
                  <Text style={[styles.chipText, active && styles.chipTextActive]}>
                    {opt.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <View style={[styles.wrap, { marginTop: 8 }]}>
            {PROPERTY_AGE_OPTIONS.map((opt) => {
              const active = filters.propertyAgeRanges.includes(opt.value);
              return (
                <Pressable
                  key={opt.value}
                  style={[styles.chip, active && styles.chipActive]}
                  onPress={() =>
                    onPatch({
                      propertyAgeRanges: toggleInList(
                        filters.propertyAgeRanges,
                        opt.value
                      ),
                    })
                  }
                >
                  <Text style={[styles.chipText, active && styles.chipTextActive]}>
                    {opt.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <Text style={styles.label}>Parking Spaces</Text>
          <View style={styles.wrap}>
            {PARKING_OPTIONS.map((p) => {
              const active = filters.parkingSpots === p;
              return (
                <Pressable
                  key={p || "any"}
                  style={[styles.chip, active && styles.chipActive]}
                  onPress={() => onPatch({ parkingSpots: p })}
                >
                  <Text style={[styles.chipText, active && styles.chipTextActive]}>
                    {p ? `${p}+` : "Any"}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          {showResidentialExtras ? (
            <>
              <Text style={styles.label}>Facing Direction</Text>
              <View style={styles.wrap}>
                {FACING_OPTIONS.map((opt) => {
                  const active = filters.facings.includes(opt.value);
                  return (
                    <Pressable
                      key={opt.value}
                      style={[styles.chip, active && styles.chipActive]}
                      onPress={() =>
                        onPatch({
                          facings: toggleInList(filters.facings, opt.value),
                        })
                      }
                    >
                      <Text style={[styles.chipText, active && styles.chipTextActive]}>
                        {opt.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </>
          ) : null}

          <Text style={styles.label}>Tag (Optional)</Text>
          <TextInput
            style={styles.input}
            value={filters.tag}
            onChangeText={(val) => onPatch({ tag: val })}
            placeholder="e.g. Featured, New"
            placeholderTextColor={colors.slate400}
          />
        </View>
      ) : null}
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
  headerRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  headerLeft: { flexDirection: "row", alignItems: "center", gap: 8 },
  title: { fontSize: 15, fontWeight: "700", color: colors.charcoal },
  body: { marginTop: 10 },
  label: {
    fontSize: 12,
    fontWeight: "700",
    color: colors.slate600,
    marginTop: 12,
    marginBottom: 6,
  },
  wrap: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: {
    borderWidth: 1,
    borderColor: colors.slate300,
    borderRadius: 999,
    paddingHorizontal: 11,
    paddingVertical: 6,
    backgroundColor: colors.white,
  },
  chipActive: {
    borderColor: colors.emerald,
    backgroundColor: colors.emeraldSoft,
  },
  chipText: { fontSize: 12, fontWeight: "600", color: colors.slate600 },
  chipTextActive: { color: colors.emeraldText },
  inputRow: { flexDirection: "row", gap: 10 },
  col: { flex: 1 },
  input: {
    borderWidth: 1,
    borderColor: colors.slate300,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 14,
    color: colors.charcoal,
    backgroundColor: "#F8FAFC",
  },
  error: {
    marginTop: 6,
    fontSize: 12,
    fontWeight: "600",
    color: "#B91C1C",
  },
});
