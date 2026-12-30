import { Pressable, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { colors } from "@/theme/colors";
import type { SearchPurpose } from "./searchTypes";

const OPTIONS: Array<{
  key: Exclude<SearchPurpose, "ALL">;
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
}> = [
  { key: "BUY", label: "Buy", icon: "home-outline" },
  { key: "RENT", label: "Rent / PG", icon: "key-outline" },
  { key: "COMMERCIAL", label: "Commercial", icon: "business-outline" },
];

export default function SearchPurposeSelector({
  value,
  onChange,
}: {
  value: SearchPurpose;
  onChange: (next: SearchPurpose) => void;
}) {
  return (
    <View style={styles.wrap}>
      {OPTIONS.map((opt) => {
        const active = value === opt.key;
        return (
          <Pressable
            key={opt.key}
            style={[styles.tab, active && styles.tabActive]}
            onPress={() => onChange(opt.key)}
          >
            <Ionicons
              name={opt.icon}
              size={16}
              color={active ? colors.white : colors.slate600}
            />
            <Text style={[styles.tabText, active && styles.tabTextActive]}>
              {opt.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    flexDirection: "row",
    gap: 8,
    backgroundColor: colors.slate100,
    padding: 4,
    borderRadius: 14,
  },
  tab: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingVertical: 10,
    borderRadius: 10,
  },
  tabActive: {
    backgroundColor: colors.emerald,
    shadowColor: colors.emerald,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.2,
    shadowRadius: 4,
    elevation: 2,
  },
  tabText: {
    fontSize: 13,
    fontWeight: "700",
    color: colors.slate600,
  },
  tabTextActive: {
    color: colors.white,
  },
});
