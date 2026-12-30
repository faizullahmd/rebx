import { useEffect, useRef, useState } from "react";
import {
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useRouter } from "expo-router";
import { fetchListingsPage } from "@/api/listings";
import SearchPurposeSelector from "@/components/search/SearchPurposeSelector";
import LocationSelector from "@/components/search/LocationSelector";
import BudgetSelector from "@/components/search/BudgetSelector";
import PropertyTypeSelector from "@/components/search/PropertyTypeSelector";
import BhkSelector from "@/components/search/BhkSelector";
import AdvancedFiltersSection from "@/components/search/AdvancedFiltersSection";
import SearchSummaryBar from "@/components/search/SearchSummaryBar";
import {
  EMPTY_SEARCH_FILTERS,
  PURPOSE_LABELS,
  cloneSearchFilters,
  filtersToQueryParams,
  formatBudgetSummary,
  formatLocalityLabel,
  getAreaValidationError,
  getBudgetValidationError,
  type SearchFiltersState,
  type SearchPurpose,
} from "@/components/search/searchTypes";
import {
  getAppliedSearchFilters,
  setAppliedSearchFilters,
} from "@/state/searchFilterStore";
import { colors } from "@/theme/colors";

export default function GuidedSearchScreen() {
  const router = useRouter();
  const [draft, setDraft] = useState<SearchFiltersState>(() =>
    getAppliedSearchFilters()
  );
  const [matchingCount, setMatchingCount] = useState<number | null>(null);
  const [loadingCount, setLoadingCount] = useState(false);
  const countReqIdRef = useRef(0);

  const budgetError = getBudgetValidationError(draft.minPrice, draft.maxPrice);
  const areaError = getAreaValidationError(draft.minArea, draft.maxArea);
  const hasValidationError = Boolean(budgetError || areaError);

  useEffect(() => {
    if (hasValidationError) {
      setMatchingCount(null);
      setLoadingCount(false);
      return;
    }

    const controller = new AbortController();
    const reqId = ++countReqIdRef.current;

    const timer = setTimeout(() => {
      setLoadingCount(true);
      const params = filtersToQueryParams(draft, { page: 1, limit: 1 });
      fetchListingsPage(params, { signal: controller.signal })
        .then((res) => {
          if (reqId === countReqIdRef.current) {
            setMatchingCount(res.pagination.total);
          }
        })
        .catch(() => {
          if (reqId === countReqIdRef.current && !controller.signal.aborted) {
            setMatchingCount(null);
          }
        })
        .finally(() => {
          if (reqId === countReqIdRef.current) {
            setLoadingCount(false);
          }
        });
    }, 300);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [draft, hasValidationError]);

  function handlePurposeChange(nextPurpose: SearchPurpose) {
    setDraft((prev) => ({
      ...prev,
      purpose: nextPurpose,
      // Reset purpose-specific selections so incompatible types/budgets don't linger
      propertyTypes: [],
      bedroomsList: nextPurpose === "COMMERCIAL" ? [] : prev.bedroomsList,
      bathrooms: nextPurpose === "COMMERCIAL" ? "" : prev.bathrooms,
      facings: nextPurpose === "COMMERCIAL" ? [] : prev.facings,
    }));
  }

  function handleClearAll() {
    setDraft(cloneSearchFilters(EMPTY_SEARCH_FILTERS));
  }

  function handleApply() {
    if (hasValidationError) return;
    setAppliedSearchFilters(draft);
    router.back();
  }

  const summaryParts: string[] = [];
  if (draft.purpose !== "ALL") summaryParts.push(PURPOSE_LABELS[draft.purpose]);
  if (draft.locations.length > 0) summaryParts.push(draft.locations.join(", "));
  if (draft.localities.length > 0) {
    summaryParts.push(draft.localities.map(formatLocalityLabel).join(", "));
  }
  const budgetLabel = formatBudgetSummary(draft.minPrice, draft.maxPrice);
  if (budgetLabel) summaryParts.push(budgetLabel);
  if (draft.bedroomsList.length > 0) {
    summaryParts.push(
      draft.bedroomsList.map((b) => (b === "0" ? "1 RK" : `${b} BHK`)).join(", ")
    );
  }
  if (draft.propertyTypes.length > 0) {
    summaryParts.push(`${draft.propertyTypes.length} type${draft.propertyTypes.length === 1 ? "" : "s"}`);
  }

  return (
    <KeyboardAvoidingView
      style={styles.root}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <SearchPurposeSelector
          value={draft.purpose}
          onChange={handlePurposeChange}
        />

        <LocationSelector
          selectedCities={draft.locations}
          selectedLocalities={draft.localities}
          onChange={({ locations, localities }) =>
            setDraft((prev) => ({ ...prev, locations, localities }))
          }
        />

        <BudgetSelector
          purpose={draft.purpose}
          minPrice={draft.minPrice}
          maxPrice={draft.maxPrice}
          onChange={({ minPrice, maxPrice }) =>
            setDraft((prev) => ({ ...prev, minPrice, maxPrice }))
          }
        />

        <PropertyTypeSelector
          purpose={draft.purpose}
          selected={draft.propertyTypes}
          onChange={(propertyTypes) =>
            setDraft((prev) => ({ ...prev, propertyTypes }))
          }
        />

        {draft.purpose !== "COMMERCIAL" ? (
          <BhkSelector
            selected={draft.bedroomsList}
            onChange={(bedroomsList) =>
              setDraft((prev) => ({ ...prev, bedroomsList }))
            }
          />
        ) : null}

        <AdvancedFiltersSection
          filters={draft}
          onPatch={(patch) => setDraft((prev) => ({ ...prev, ...patch }))}
        />

        {summaryParts.length > 0 ? (
          <View style={styles.summaryCard}>
            <Text style={styles.summaryHeading}>Search Summary</Text>
            <Text style={styles.summaryText}>{summaryParts.join(" · ")}</Text>
          </View>
        ) : null}
      </ScrollView>

      <SearchSummaryBar
        matchingCount={matchingCount}
        loadingCount={loadingCount}
        disabled={hasValidationError}
        onClearAll={handleClearAll}
        onApply={handleApply}
      />
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.surface,
  },
  scroll: {
    flex: 1,
  },
  content: {
    padding: 14,
    gap: 12,
    paddingBottom: 24,
  },
  summaryCard: {
    backgroundColor: colors.emeraldSoft,
    borderWidth: 1,
    borderColor: "#A7F3D0",
    borderRadius: 14,
    padding: 12,
  },
  summaryHeading: {
    fontSize: 12,
    fontWeight: "700",
    color: colors.emeraldText,
    marginBottom: 2,
  },
  summaryText: {
    fontSize: 13,
    fontWeight: "600",
    color: colors.charcoal,
  },
});
