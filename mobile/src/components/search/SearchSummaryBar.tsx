import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { colors } from "@/theme/colors";

export default function SearchSummaryBar({
  matchingCount,
  loadingCount,
  disabled,
  onClearAll,
  onApply,
}: {
  matchingCount: number | null;
  loadingCount: boolean;
  disabled?: boolean;
  onClearAll: () => void;
  onApply: () => void;
}) {
  const insets = useSafeAreaInsets();

  const ctaLabel =
    matchingCount === null
      ? "View Properties"
      : `View ${matchingCount} Propert${matchingCount === 1 ? "y" : "ies"}`;

  return (
    <View style={[styles.bar, { paddingBottom: 12 + insets.bottom }]}>
      <Pressable style={styles.clearBtn} onPress={onClearAll}>
        <Text style={styles.clearText}>Clear All</Text>
      </Pressable>
      <Pressable
        style={[styles.applyBtn, disabled && styles.disabled]}
        onPress={onApply}
        disabled={disabled}
      >
        {loadingCount ? (
          <ActivityIndicator size="small" color={colors.white} />
        ) : (
          <Text style={styles.applyText}>{ctaLabel}</Text>
        )}
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: "row",
    gap: 10,
    paddingHorizontal: 16,
    paddingTop: 12,
    backgroundColor: colors.white,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    elevation: 10,
    shadowColor: "#0F172A",
    shadowOffset: { width: 0, height: -2 },
    shadowOpacity: 0.08,
    shadowRadius: 8,
  },
  clearBtn: {
    paddingHorizontal: 18,
    height: 48,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.slate300,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.white,
  },
  clearText: {
    fontSize: 14,
    fontWeight: "700",
    color: colors.charcoal,
  },
  applyBtn: {
    flex: 1,
    height: 48,
    borderRadius: 12,
    backgroundColor: colors.emerald,
    alignItems: "center",
    justifyContent: "center",
  },
  applyText: {
    fontSize: 15,
    fontWeight: "700",
    color: colors.white,
  },
  disabled: {
    opacity: 0.55,
  },
});
