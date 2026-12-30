import { Pressable, StyleSheet, Text, View } from "react-native";
import { colors } from "@/theme/colors";
import {
  COMMERCIAL_TYPES,
  RESIDENTIAL_BUY_TYPES,
  RESIDENTIAL_RENT_TYPES,
  type SearchPurpose,
} from "./searchTypes";

export default function PropertyTypeSelector({
  purpose,
  selected,
  onChange,
}: {
  purpose: SearchPurpose;
  selected: string[];
  onChange: (next: string[]) => void;
}) {
  const options =
    purpose === "COMMERCIAL"
      ? COMMERCIAL_TYPES
      : purpose === "RENT"
      ? RESIDENTIAL_RENT_TYPES
      : RESIDENTIAL_BUY_TYPES;

  function toggleType(val: string) {
    if (selected.includes(val)) {
      onChange(selected.filter((x) => x !== val));
    } else {
      onChange([...selected, val]);
    }
  }

  return (
    <View style={styles.card}>
      <Text style={styles.title}>Property Type</Text>
      <Text style={styles.subtitle}>
        {purpose === "COMMERCIAL"
          ? "Select one or more commercial or industrial categories"
          : "Select one or more property types"}
      </Text>

      <View style={styles.wrap}>
        {options.map((opt) => {
          const active = selected.includes(opt.value);
          return (
            <Pressable
              key={opt.value}
              style={[styles.chip, active && styles.chipActive]}
              onPress={() => toggleType(opt.value)}
            >
              <Text style={[styles.chipText, active && styles.chipTextActive]}>
                {opt.label}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {purpose === "RENT" ? (
        <Text style={styles.note}>
          Note: PG-specific filters (sharing type, food, gender preference, deposit, tenant preference) are planned for a future phase.
        </Text>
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
  title: { fontSize: 15, fontWeight: "700", color: colors.charcoal },
  subtitle: { marginTop: 2, fontSize: 12, color: colors.slate600, marginBottom: 10 },
  wrap: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: {
    borderWidth: 1,
    borderColor: colors.slate300,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 8,
    backgroundColor: colors.white,
  },
  chipActive: {
    borderColor: colors.emerald,
    backgroundColor: colors.emeraldSoft,
  },
  chipText: { fontSize: 12, fontWeight: "600", color: colors.slate600 },
  chipTextActive: { color: colors.emeraldText },
  note: {
    marginTop: 10,
    fontSize: 11,
    color: colors.slate600,
    lineHeight: 16,
  },
});
