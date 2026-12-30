import {
  EMPTY_SEARCH_FILTERS,
  cloneSearchFilters,
  type SearchFiltersState,
} from "@/components/search/searchTypes";

export type RecentLocationItem = {
  type: "city" | "locality";
  city: string;
  locality?: string;
  label: string;
};

type Listener = (filters: SearchFiltersState) => void;

const MAX_RECENT_LOCATIONS = 6;
let currentFilters: SearchFiltersState = cloneSearchFilters(EMPTY_SEARCH_FILTERS);
let appliedVersion = 0;
let recentLocations: RecentLocationItem[] = [];
const listeners = new Set<Listener>();

export function getAppliedSearchFilters(): SearchFiltersState {
  return cloneSearchFilters(currentFilters);
}

export function getAppliedSearchVersion(): number {
  return appliedVersion;
}

export function setAppliedSearchFilters(next: SearchFiltersState) {
  currentFilters = cloneSearchFilters(next);
  appliedVersion += 1;
  const snapshot = cloneSearchFilters(currentFilters);
  for (const listener of listeners) {
    listener(snapshot);
  }
}

export function subscribeSearchFilters(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getRecentLocations(): RecentLocationItem[] {
  return recentLocations.map((item) => ({ ...item }));
}

export function recordRecentLocation(item: RecentLocationItem) {
  const key =
    item.type === "locality"
      ? `loc::${(item.locality ?? "").toLowerCase()}::${item.city.toLowerCase()}`
      : `city::${item.city.toLowerCase()}`;

  recentLocations = [
    item,
    ...recentLocations.filter((r) => {
      const rKey =
        r.type === "locality"
          ? `loc::${(r.locality ?? "").toLowerCase()}::${r.city.toLowerCase()}`
          : `city::${r.city.toLowerCase()}`;
      return rKey !== key;
    }),
  ].slice(0, MAX_RECENT_LOCATIONS);
}
