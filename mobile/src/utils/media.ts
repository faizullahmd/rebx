import { API_BASE_URL } from "@/config/env";

export function resolveMediaUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  const trimmed = url.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
    return trimmed;
  }
  if (trimmed.startsWith("/")) {
    return `${API_BASE_URL}${trimmed}`;
  }
  return `${API_BASE_URL}/${trimmed}`;
}

export function formatListingPrice(item: {
  price: number | null;
  priceDisplay?: string | null;
  priceOnRequest?: boolean;
  currency?: string;
}): string {
  if (item.priceOnRequest) return "Price on Request";
  if (item.priceDisplay && item.priceDisplay.trim()) return item.priceDisplay.trim();
  if (item.price === null || !Number.isFinite(item.price)) return "Price on Request";
  const prefix = item.currency === "USD" ? "$" : "₹";
  if (item.currency !== "USD") {
    if (item.price >= 10000000) {
      return `${prefix}${(item.price / 10000000).toFixed(2)} Cr`;
    }
    if (item.price >= 100000) {
      return `${prefix}${(item.price / 100000).toFixed(2)} L`;
    }
  }
  return `${prefix}${item.price.toLocaleString("en-IN")}`;
}
