import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { colors } from "@/theme/colors";
import {
  AVAILABILITY_OPTIONS,
  FACING_OPTIONS,
  FURNISHING_OPTIONS,
  PROPERTY_AGE_OPTIONS,
  PROPERTY_TYPE_LABEL_MAP,
  PURPOSE_LABELS,
  formatBudgetSummary,
  formatLocalityLabel,
  type SearchFiltersState,
} from "./searchTypes";

interface ChipItem {
  key: string;
  label: string;
  onRemove: () => void;
}

export default function SelectedFilterChips({
  filters,
  onChange,
  onClearAll,
}: {
  filters: SearchFiltersState;
  onChange: (next: SearchFiltersState) => void;
  onClearAll: () => void;
}) {
  const chips: ChipItem[] = [];

  if (filters.purpose !== "ALL") {
    chips.push({
      key: "purpose",
      label: PURPOSE_LABELS[filters.purpose],
      onRemove: () => onChange({ ...filters, purpose: "ALL", propertyTypes: [] }),
    });
  }

  for (const loc of filters.locations) {
    chips.push({
      key: `city-${loc}`,
      label: loc,
      onRemove: () =>
        onChange({
          ...filters,
          locations: filters.locations.filter((x) => x !== loc),
        }),
    });
  }

  for (const loc of filters.localities) {
    const label = formatLocalityLabel(loc);
    chips.push({
      key: `loc-${label}`,
      label,
      onRemove: () =>
        onChange({
          ...filters,
          localities: filters.localities.filter(
            (x) =>
              !(
                x.locality.toLowerCase() === loc.locality.toLowerCase() &&
                (x.city ?? "").toLowerCase() === (loc.city ?? "").toLowerCase()
              )
          ),
        }),
    });
  }

  const budget = formatBudgetSummary(filters.minPrice, filters.maxPrice);
  if (budget) {
    chips.push({
      key: "budget",
      label: budget,
      onRemove: () => onChange({ ...filters, minPrice: "", maxPrice: "" }),
    });
  }

  for (const pt of filters.propertyTypes) {
    chips.push({
      key: `pt-${pt}`,
      label: PROPERTY_TYPE_LABEL_MAP[pt] ?? pt,
      onRemove: () =>
        onChange({
          ...filters,
          propertyTypes: filters.propertyTypes.filter((x) => x !== pt),
        }),
    });
  }

  for (const b of filters.bedroomsList) {
    chips.push({
      key: `bhk-${b}`,
      label: b === "0" ? "1 RK" : `${b} BHK`,
      onRemove: () =>
        onChange({
          ...filters,
          bedroomsList: filters.bedroomsList.filter((x) => x !== b),
        }),
    });
  }

  if (filters.bathrooms) {
    chips.push({
      key: "baths",
      label: `${filters.bathrooms}+ Baths`,
      onRemove: () => onChange({ ...filters, bathrooms: "" }),
    });
  }

  if (filters.minArea || filters.maxArea) {
    const label =
      filters.minArea && filters.maxArea
        ? `${filters.minArea}–${filters.maxArea} sq ft`
        : filters.minArea
        ? `${filters.minArea}+ sq ft`
        : `Up to ${filters.maxArea} sq ft`;
    chips.push({
      key: "area",
      label,
      onRemove: () => onChange({ ...filters, minArea: "", maxArea: "" }),
    });
  }

  for (const f of filters.furnishings) {
    const found = FURNISHING_OPTIONS.find((x) => x.value === f);
    chips.push({
      key: `furn-${f}`,
      label: found?.label ?? f,
      onRemove: () =>
        onChange({
          ...filters,
          furnishings: filters.furnishings.filter((x) => x !== f),
        }),
    });
  }

  for (const a of filters.availabilities) {
    const found = AVAILABILITY_OPTIONS.find((x) => x.value === a);
    chips.push({
      key: `avail-${a}`,
      label: found?.label ?? a,
      onRemove: () =>
        onChange({
          ...filters,
          availabilities: filters.availabilities.filter((x) => x !== a),
        }),
    });
  }

  for (const fc of filters.facings) {
    const found = FACING_OPTIONS.find((x) => x.value === fc);
    chips.push({
      key: `facing-${fc}`,
      label: `${found?.label ?? fc} Facing`,
      onRemove: () =>
        onChange({
          ...filters,
          facings: filters.facings.filter((x) => x !== fc),
        }),
    });
  }

  if (filters.parkingSpots) {
    chips.push({
      key: "parking",
      label: `${filters.parkingSpots}+ Parking`,
      onRemove: () => onChange({ ...filters, parkingSpots: "" }),
    });
  }

  for (const ar of filters.propertyAgeRanges) {
    const found = PROPERTY_AGE_OPTIONS.find((x) => x.value === ar);
    chips.push({
      key: `age-${ar}`,
      label: found?.label ?? ar,
      onRemove: () =>
        onChange({
          ...filters,
          propertyAgeRanges: filters.propertyAgeRanges.filter((x) => x !== ar),
        }),
    });
  }

  if (filters.tag.trim()) {
    chips.push({
      key: "tag",
      label: filters.tag.trim(),
      onRemove: () => onChange({ ...filters, tag: "" }),
    });
  }

  if (chips.length === 0) return null;

  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.row}
    >
      <Pressable style={styles.clearBtn} onPress={onClearAll}>
        <Text style={styles.clearText}>Clear All</Text>
      </Pressable>
      {chips.map((chip) => (
        <View key={chip.key} style={styles.chip}>
          <Text style={styles.chipText}>{chip.label}</Text>
          <Pressable hitSlop={6} onPress={chip.onRemove}>
            <Ionicons name="close" size={13} color={colors.emeraldText} />
          </Pressable>
        </View>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  row: {
    gap: 7,
    paddingHorizontal: 14,
    paddingTop: 8,
    alignItems: "center",
  },
  clearBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: "#FECACA",
    backgroundColor: "#FEF2F2",
  },
  clearText: {
    fontSize: 11,
    fontWeight: "700",
    color: "#B91C1C",
  },
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.emerald,
    backgroundColor: colors.emeraldSoft,
  },
  chipText: {
    fontSize: 11,
    fontWeight: "700",
    color: colors.emeraldText,
  },
});
