import { Pressable, StyleSheet, Text, View } from "react-native";
import { colors } from "@/theme/colors";
import { BHK_OPTIONS } from "./searchTypes";

export default function BhkSelector({
  selected,
  onChange,
}: {
  selected: string[];
  onChange: (next: string[]) => void;
}) {
  function toggleBhk(val: string) {
    if (selected.includes(val)) {
      onChange(selected.filter((x) => x !== val));
    } else {
      onChange([...selected, val]);
    }
  }

  return (
    <View style={styles.card}>
      <Text style={styles.title}>Bedrooms (BHK)</Text>
      <Text style={styles.subtitle}>Choose one or more bedroom options</Text>

      <View style={styles.wrap}>
        {BHK_OPTIONS.map((opt) => {
          const active = selected.includes(opt.value);
          return (
            <Pressable
              key={opt.value}
              style={[styles.chip, active && styles.chipActive]}
              onPress={() => toggleBhk(opt.value)}
            >
              <Text style={[styles.chipText, active && styles.chipTextActive]}>
                {opt.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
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
    paddingHorizontal: 13,
    paddingVertical: 8,
    backgroundColor: colors.white,
  },
  chipActive: {
    borderColor: colors.emerald,
    backgroundColor: colors.emeraldSoft,
  },
  chipText: { fontSize: 12, fontWeight: "600", color: colors.slate600 },
  chipTextActive: { color: colors.emeraldText },
});
