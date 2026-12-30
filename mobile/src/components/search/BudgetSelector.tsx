import { useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { colors } from "@/theme/colors";
import {
  formatBudgetSummary,
  formatINRCompact,
  getBudgetValidationError,
  type SearchPurpose,
} from "./searchTypes";

interface BudgetPreset {
  label: string;
  min: string;
  max: string;
}

const BUY_PRESETS: BudgetPreset[] = [
  { label: "Under ₹25 L", min: "", max: "2500000" },
  { label: "₹25–50 L", min: "2500000", max: "5000000" },
  { label: "₹50–75 L", min: "5000000", max: "7500000" },
  { label: "₹75 L–₹1 Cr", min: "7500000", max: "10000000" },
  { label: "₹1–2 Cr", min: "10000000", max: "20000000" },
  { label: "₹2–5 Cr", min: "20000000", max: "50000000" },
  { label: "Above ₹5 Cr", min: "50000000", max: "" },
];

const RENT_PRESETS: BudgetPreset[] = [
  { label: "Under ₹10K", min: "", max: "10000" },
  { label: "₹10K–₹15K", min: "10000", max: "15000" },
  { label: "₹15K–₹25K", min: "15000", max: "25000" },
  { label: "₹25K–₹40K", min: "25000", max: "40000" },
  { label: "₹40K–₹60K", min: "40000", max: "60000" },
  { label: "₹60K–₹1 L", min: "60000", max: "100000" },
  { label: "Above ₹1 L", min: "100000", max: "" },
];

const COMMERCIAL_SALE_PRESETS: BudgetPreset[] = [
  { label: "Under ₹50 L", min: "", max: "5000000" },
  { label: "₹50 L–₹1 Cr", min: "5000000", max: "10000000" },
  { label: "₹1–2 Cr", min: "10000000", max: "20000000" },
  { label: "₹2–5 Cr", min: "20000000", max: "50000000" },
  { label: "Above ₹5 Cr", min: "50000000", max: "" },
];

export default function BudgetSelector({
  purpose,
  minPrice,
  maxPrice,
  onChange,
}: {
  purpose: SearchPurpose;
  minPrice: string;
  maxPrice: string;
  onChange: (next: { minPrice: string; maxPrice: string }) => void;
}) {
  const [commercialMode, setCommercialMode] = useState<"SALE" | "RENT">("SALE");

  const isMonthlyRent =
    purpose === "RENT" || (purpose === "COMMERCIAL" && commercialMode === "RENT");

  const presets =
    purpose === "RENT"
      ? RENT_PRESETS
      : purpose === "COMMERCIAL"
      ? commercialMode === "RENT"
        ? RENT_PRESETS
        : COMMERCIAL_SALE_PRESETS
      : BUY_PRESETS;

  const summary = formatBudgetSummary(minPrice, maxPrice);
  const error = getBudgetValidationError(minPrice, maxPrice);

  return (
    <View style={styles.card}>
      <View style={styles.headerRow}>
        <Text style={styles.title}>
          {isMonthlyRent ? "Monthly Rent" : "Budget"}
        </Text>
        <View style={styles.headerRight}>
          {summary ? <Text style={styles.summaryPill}>{summary}</Text> : null}
          {minPrice || maxPrice ? (
            <Pressable
              hitSlop={6}
              onPress={() => onChange({ minPrice: "", maxPrice: "" })}
            >
              <Text style={styles.clearLink}>Clear</Text>
            </Pressable>
          ) : null}
        </View>
      </View>

      {purpose === "COMMERCIAL" ? (
        <View style={styles.modeRow}>
          <Pressable
            style={[styles.modeBtn, commercialMode === "SALE" && styles.modeBtnActive]}
            onPress={() => {
              setCommercialMode("SALE");
              onChange({ minPrice: "", maxPrice: "" });
            }}
          >
            <Text
              style={[
                styles.modeText,
                commercialMode === "SALE" && styles.modeTextActive,
              ]}
            >
              Purchase Budget
            </Text>
          </Pressable>
          <Pressable
            style={[styles.modeBtn, commercialMode === "RENT" && styles.modeBtnActive]}
            onPress={() => {
              setCommercialMode("RENT");
              onChange({ minPrice: "", maxPrice: "" });
            }}
          >
            <Text
              style={[
                styles.modeText,
                commercialMode === "RENT" && styles.modeTextActive,
              ]}
            >
              Monthly Lease/Rent
            </Text>
          </Pressable>
        </View>
      ) : null}

      <View style={styles.presetRow}>
        {presets.map((preset) => {
          const active = minPrice === preset.min && maxPrice === preset.max;
          return (
            <Pressable
              key={preset.label}
              style={[styles.chip, active && styles.chipActive]}
              onPress={() =>
                onChange(
                  active
                    ? { minPrice: "", maxPrice: "" }
                    : { minPrice: preset.min, maxPrice: preset.max }
                )
              }
            >
              <Text style={[styles.chipText, active && styles.chipTextActive]}>
                {preset.label}
              </Text>
            </Pressable>
          );
        })}
      </View>

      <View style={styles.inputRow}>
        <View style={styles.col}>
          <Text style={styles.label}>
            Min (₹){minPrice ? ` · ${formatINRCompact(minPrice)}` : ""}
          </Text>
          <View style={styles.inputBox}>
            <TextInput
              style={styles.input}
              value={minPrice}
              onChangeText={(val) =>
                onChange({ minPrice: val.replace(/[^0-9]/g, ""), maxPrice })
              }
              keyboardType="numeric"
              placeholder="Any"
              placeholderTextColor={colors.slate400}
            />
            {minPrice ? (
              <Pressable hitSlop={6} onPress={() => onChange({ minPrice: "", maxPrice })}>
                <Ionicons name="close-circle" size={16} color={colors.slate400} />
              </Pressable>
            ) : null}
          </View>
        </View>
        <View style={styles.col}>
          <Text style={styles.label}>
            Max (₹){maxPrice ? ` · ${formatINRCompact(maxPrice)}` : ""}
          </Text>
          <View style={styles.inputBox}>
            <TextInput
              style={styles.input}
              value={maxPrice}
              onChangeText={(val) =>
                onChange({ minPrice, maxPrice: val.replace(/[^0-9]/g, "") })
              }
              keyboardType="numeric"
              placeholder="Any"
              placeholderTextColor={colors.slate400}
            />
            {maxPrice ? (
              <Pressable hitSlop={6} onPress={() => onChange({ minPrice, maxPrice: "" })}>
                <Ionicons name="close-circle" size={16} color={colors.slate400} />
              </Pressable>
            ) : null}
          </View>
        </View>
      </View>

      {error ? <Text style={styles.error}>{error}</Text> : null}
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
    marginBottom: 10,
  },
  headerRight: { flexDirection: "row", alignItems: "center", gap: 8 },
  title: { fontSize: 15, fontWeight: "700", color: colors.charcoal },
  summaryPill: {
    fontSize: 11,
    fontWeight: "700",
    color: colors.emeraldText,
    backgroundColor: colors.emeraldSoft,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
  },
  clearLink: { fontSize: 12, fontWeight: "700", color: "#B91C1C" },
  modeRow: {
    flexDirection: "row",
    gap: 8,
    marginBottom: 10,
  },
  modeBtn: {
    flex: 1,
    borderWidth: 1,
    borderColor: colors.slate300,
    borderRadius: 10,
    paddingVertical: 7,
    alignItems: "center",
    backgroundColor: "#F8FAFC",
  },
  modeBtnActive: {
    borderColor: colors.charcoal,
    backgroundColor: colors.charcoal,
  },
  modeText: { fontSize: 12, fontWeight: "600", color: colors.slate600 },
  modeTextActive: { color: colors.white },
  presetRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    marginBottom: 12,
  },
  chip: {
    borderWidth: 1,
    borderColor: colors.slate300,
    borderRadius: 999,
    paddingHorizontal: 11,
    paddingVertical: 7,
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
  label: {
    fontSize: 11,
    fontWeight: "600",
    color: colors.slate600,
    marginBottom: 4,
  },
  inputBox: {
    flexDirection: "row",
    alignItems: "center",
    borderWidth: 1,
    borderColor: colors.slate300,
    borderRadius: 10,
    paddingHorizontal: 10,
    backgroundColor: "#F8FAFC",
  },
  input: {
    flex: 1,
    paddingVertical: 9,
    fontSize: 14,
    color: colors.charcoal,
  },
  error: {
    marginTop: 8,
    fontSize: 12,
    fontWeight: "600",
    color: "#B91C1C",
  },
});
