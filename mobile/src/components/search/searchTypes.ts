import type { ListingQueryParams, LocalitySelection } from "@/api/listings";
import type { ListingSortOption } from "@/types";

export type SearchPurpose = "ALL" | "BUY" | "RENT" | "COMMERCIAL";

export interface SearchFiltersState {
  purpose: SearchPurpose;
  locations: string[];
  localities: LocalitySelection[];
  minPrice: string;
  maxPrice: string;
  propertyTypes: string[];
  bedroomsList: string[];
  bathrooms: string;
  minArea: string;
  maxArea: string;
  furnishings: string[];
  availabilities: string[];
  facings: string[];
  parkingSpots: string;
  propertyAgeRanges: string[];
  tag: string;
  sort: ListingSortOption;
}

export const EMPTY_SEARCH_FILTERS: SearchFiltersState = {
  purpose: "ALL",
  locations: [],
  localities: [],
  minPrice: "",
  maxPrice: "",
  propertyTypes: [],
  bedroomsList: [],
  bathrooms: "",
  minArea: "",
  maxArea: "",
  furnishings: [],
  availabilities: [],
  facings: [],
  parkingSpots: "",
  propertyAgeRanges: [],
  tag: "",
  sort: "newest",
};

export const PURPOSE_LABELS: Record<SearchPurpose, string> = {
  ALL: "All",
  BUY: "Buy",
  RENT: "Rent / PG",
  COMMERCIAL: "Commercial",
};

export const RESIDENTIAL_BUY_TYPES: Array<{ value: string; label: string }> = [
  { value: "APARTMENT", label: "Apartment" },
  { value: "INDEPENDENT_HOUSE", label: "Independent House" },
  { value: "VILLA", label: "Villa" },
  { value: "BUILDER_FLOOR", label: "Builder Floor" },
  { value: "PENTHOUSE", label: "Penthouse" },
  { value: "RESIDENTIAL_PLOT", label: "Plot / Land" },
];

export const RESIDENTIAL_RENT_TYPES: Array<{ value: string; label: string }> = [
  { value: "APARTMENT", label: "Apartment" },
  { value: "INDEPENDENT_HOUSE", label: "Independent House" },
  { value: "VILLA", label: "Villa" },
  { value: "STUDIO", label: "Studio" },
];

export const COMMERCIAL_TYPES: Array<{ value: string; label: string }> = [
  { value: "OFFICE", label: "Office" },
  { value: "SHOP", label: "Shop" },
  { value: "SHOWROOM", label: "Showroom" },
  { value: "WAREHOUSE", label: "Warehouse" },
  { value: "COMMERCIAL_PLOT", label: "Commercial Plot" },
  { value: "FACTORY", label: "Factory" },
  { value: "INDUSTRIAL_BUILDING", label: "Industrial Building" },
  { value: "INDUSTRIAL_LAND", label: "Industrial Land" },
];

export const PROPERTY_TYPE_LABEL_MAP: Record<string, string> = Object.fromEntries(
  [...RESIDENTIAL_BUY_TYPES, ...RESIDENTIAL_RENT_TYPES, ...COMMERCIAL_TYPES].map((t) => [
    t.value,
    t.label,
  ])
);

export const BHK_OPTIONS: Array<{ value: string; label: string }> = [
  { value: "0", label: "1 RK" },
  { value: "1", label: "1 BHK" },
  { value: "2", label: "2 BHK" },
  { value: "3", label: "3 BHK" },
  { value: "4", label: "4 BHK" },
  { value: "4+", label: "4+ BHK" },
];

export const PROPERTY_AGE_OPTIONS: Array<{ value: string; label: string }> = [
  { value: "new", label: "New Construction" },
  { value: "0-5", label: "0–5 yrs" },
  { value: "5-10", label: "5–10 yrs" },
  { value: "10-15", label: "10–15 yrs" },
  { value: "15+", label: "Above 15 yrs" },
];

export const FURNISHING_OPTIONS: Array<{ value: string; label: string }> = [
  { value: "UNFURNISHED", label: "Unfurnished" },
  { value: "SEMI_FURNISHED", label: "Semi-furnished" },
  { value: "FURNISHED", label: "Furnished" },
];

export const AVAILABILITY_OPTIONS: Array<{ value: string; label: string }> = [
  { value: "READY_TO_MOVE", label: "Ready to Move" },
  { value: "UNDER_CONSTRUCTION", label: "Under Construction" },
];

export const FACING_OPTIONS: Array<{ value: string; label: string }> = [
  { value: "NORTH", label: "North" },
  { value: "SOUTH", label: "South" },
  { value: "EAST", label: "East" },
  { value: "WEST", label: "West" },
  { value: "NORTH_EAST", label: "North-East" },
  { value: "NORTH_WEST", label: "North-West" },
  { value: "SOUTH_EAST", label: "South-East" },
  { value: "SOUTH_WEST", label: "South-West" },
];

export function formatINRCompact(raw: string | number): string {
  const num = typeof raw === "number" ? raw : Number(String(raw).replace(/[^0-9.]/g, ""));
  if (!Number.isFinite(num) || num <= 0) return "";
  if (num >= 10000000) {
    const cr = num / 10000000;
    return `₹${Number.isInteger(cr) ? cr : cr.toFixed(2).replace(/\.?0+$/, "")} Cr`;
  }
  if (num >= 100000) {
    const lk = num / 100000;
    return `₹${Number.isInteger(lk) ? lk : lk.toFixed(2).replace(/\.?0+$/, "")} L`;
  }
  if (num >= 1000) {
    return `₹${Math.round(num / 1000)}K`;
  }
  return `₹${Math.round(num).toLocaleString("en-IN")}`;
}

export function formatBudgetSummary(minPrice: string, maxPrice: string): string {
  const min = formatINRCompact(minPrice);
  const max = formatINRCompact(maxPrice);
  if (min && max) return `${min} – ${max}`;
  if (min) return `${min}+`;
  if (max) return `Up to ${max}`;
  return "";
}

export function getBudgetValidationError(minPrice: string, maxPrice: string): string | null {
  const minRaw = minPrice.trim();
  const maxRaw = maxPrice.trim();
  if (minRaw && (!Number.isFinite(Number(minRaw)) || Number(minRaw) < 0)) {
    return "Minimum budget must be a valid non-negative amount.";
  }
  if (maxRaw && (!Number.isFinite(Number(maxRaw)) || Number(maxRaw) < 0)) {
    return "Maximum budget must be a valid non-negative amount.";
  }
  if (minRaw && maxRaw && Number(minRaw) > Number(maxRaw)) {
    return "Minimum budget cannot be greater than maximum budget.";
  }
  return null;
}

export function getAreaValidationError(minArea: string, maxArea: string): string | null {
  const minRaw = minArea.trim();
  const maxRaw = maxArea.trim();
  if (minRaw && (!Number.isFinite(Number(minRaw)) || Number(minRaw) < 0)) {
    return "Minimum area must be a valid number.";
  }
  if (maxRaw && (!Number.isFinite(Number(maxRaw)) || Number(maxRaw) < 0)) {
    return "Maximum area must be a valid number.";
  }
  if (minRaw && maxRaw && Number(minRaw) > Number(maxRaw)) {
    return "Minimum area cannot be greater than maximum area.";
  }
  return null;
}

export function filtersToQueryParams(
  filters: SearchFiltersState,
  extra?: { q?: string; page?: number; limit?: number }
): ListingQueryParams {
  const params: ListingQueryParams = {
    sort: filters.sort,
  };

  if (extra?.q?.trim()) params.q = extra.q.trim();
  if (extra?.page !== undefined) params.page = extra.page;
  if (extra?.limit !== undefined) params.limit = extra.limit;

  if (filters.purpose === "BUY") {
    params.transactionType = "FOR_SALE";
  } else if (filters.purpose === "RENT") {
    params.transactionType = "FOR_RENT";
  } else if (filters.purpose === "COMMERCIAL") {
    params.propertyCategory = "COMMERCIAL";
  }

  if (filters.locations.length > 0) {
    params.cities = filters.locations;
  }
  if (filters.localities.length > 0) {
    params.localities = filters.localities;
  }
  if (filters.minPrice.trim()) params.minPrice = filters.minPrice.trim();
  if (filters.maxPrice.trim()) params.maxPrice = filters.maxPrice.trim();
  if (filters.propertyTypes.length > 0) {
    params.propertyTypes = filters.propertyTypes;
  }
  if (filters.bedroomsList.length > 0) {
    params.bedroomsList = filters.bedroomsList;
  }
  if (filters.bathrooms.trim()) params.bathrooms = filters.bathrooms.trim();
  if (filters.minArea.trim()) params.minArea = filters.minArea.trim();
  if (filters.maxArea.trim()) params.maxArea = filters.maxArea.trim();
  if (filters.furnishings.length > 0) params.furnishings = filters.furnishings;
  if (filters.availabilities.length > 0) {
    params.availabilities = filters.availabilities;
  }
  if (filters.facings.length > 0) params.facings = filters.facings;
  if (filters.parkingSpots.trim()) params.parkingSpots = filters.parkingSpots.trim();
  if (filters.propertyAgeRanges.length > 0) {
    params.propertyAgeRanges = filters.propertyAgeRanges;
  }
  if (filters.tag.trim()) params.tag = filters.tag.trim();

  return params;
}

export function countActiveFilters(filters: SearchFiltersState): number {
  let count = 0;
  if (filters.purpose !== "ALL") count += 1;
  count += filters.locations.length;
  count += filters.localities.length;
  if (filters.minPrice.trim() || filters.maxPrice.trim()) count += 1;
  count += filters.propertyTypes.length;
  count += filters.bedroomsList.length;
  if (filters.bathrooms.trim()) count += 1;
  if (filters.minArea.trim() || filters.maxArea.trim()) count += 1;
  count += filters.furnishings.length;
  count += filters.availabilities.length;
  count += filters.facings.length;
  if (filters.parkingSpots.trim()) count += 1;
  count += filters.propertyAgeRanges.length;
  if (filters.tag.trim()) count += 1;
  return count;
}

export function cloneSearchFilters(filters: SearchFiltersState): SearchFiltersState {
  return {
    ...filters,
    locations: [...filters.locations],
    localities: filters.localities.map((l) => ({ ...l })),
    propertyTypes: [...filters.propertyTypes],
    bedroomsList: [...filters.bedroomsList],
    furnishings: [...filters.furnishings],
    availabilities: [...filters.availabilities],
    facings: [...filters.facings],
    propertyAgeRanges: [...filters.propertyAgeRanges],
  };
}

export function formatLocalityLabel(loc: LocalitySelection): string {
  return loc.city ? `${loc.locality}, ${loc.city}` : loc.locality;
}
