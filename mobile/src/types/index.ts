export type UserRole = "AGENT" | "CUSTOMER" | "DEVELOPER" | "ADMIN";

export interface AuthUser {
  id: number;
  name: string;
  email: string;
  username: string | null;
  role: UserRole;
}

export interface AuthPayload {
  token: string;
  user: AuthUser;
}

export interface PaginationMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  hasMore: boolean;
}

export type ListingSortOption =
  | "newest"
  | "price_asc"
  | "price_desc"
  | "area_asc"
  | "area_desc";

export interface ApiResponse<T> {
  success: boolean;
  data?: T;
  pagination?: PaginationMeta;
  error?: string;
  message?: string;
  errors?: Record<string, string[] | undefined>;
}

export interface ListingSummary {
  id: number;
  slug: string;
  title: string;
  price: number | null;
  priceDisplay: string | null;
  currency: string;
  priceOnRequest: boolean;
  addressLine: string;
  city: string;
  state: string | null;
  country: string;
  latitude?: number | null;
  longitude?: number | null;
  bedrooms: number | null;
  bathrooms: number | null;
  areaSqFt: number | null;
  transactionType: string;
  propertyCategory: string;
  propertyType: string;
  imageUrl: string | null;
  tagName: string | null;
}

export interface ListingDetail extends Omit<ListingSummary, "imageUrl"> {
  description: string;
  postalCode: string | null;
  latitude: number | null;
  longitude: number | null;
  reraId: string | null;
  avgPricePerSqFt: string | null;
  possessionStarts: string | null;
  images: Array<{ id: number; url: string }>;
  videos: Array<{ id: number; url: string; title: string | null }>;
  agent: { id: number; name: string; email: string; username?: string | null } | null;
}

export interface VideoItem {
  id: number;
  title: string;
  url: string;
  provider: string;
  videoId: string;
  thumbnailUrl: string | null;
  createdAt: string;
}

export interface BlogImageItem {
  url: string;
  alt?: string;
  caption?: string;
  type?: "cover" | "inline";
  section?: string;
}

export interface BlogSummary {
  id: string;
  slug: string;
  title: string;
  seoTitle: string;
  metaDescription: string;
  excerpt: string | null;
  coverImageUrl: string | null;
  tags: string[];
  readingTimeMinutes: number;
  wordCount: number;
  publishedAt: string;
}

export interface BlogDetail extends BlogSummary {
  content: string;
  images: BlogImageItem[];
  category?: string;
}

export interface ShortlistItem {
  id: number;
  listingId: number;
  notes: string | null;
  createdAt: string;
  listing: {
    id: number;
    title: string;
    price: number | null;
    priceDisplay: string | null;
    priceOnRequest: boolean;
    currency: string;
    city: string;
    addressLine: string;
    imageUrl: string | null;
  };
}

export interface DealVisitSummary {
  id: number;
  date: string;
  timeSlot: string;
  status: string;
  visitType: string;
}

export interface DealSummary {
  id: number;
  stage: string;
  contactName: string;
  contactEmail: string;
  contactPhone: string | null;
  message: string | null;
  offerAmount: number | null;
  messageCount: number;
  updatedAt: string;
  listing: {
    id: number;
    title: string;
    city: string;
    imageUrl: string | null;
  };
  agent: { id: number; name: string; email: string };
  customer: { id: number; name: string; email: string } | null;
  nextVisit?: DealVisitSummary | null;
}

export interface DealMessageItem {
  id: number;
  senderRole: string;
  senderId: number | null;
  senderName: string;
  type: string;
  text: string;
  amount: number | null;
  offerStatus?: string | null;
  createdAt: string;
}

export interface DealDetail extends Omit<DealSummary, "messageCount"> {
  createdAt: string;
  messages: DealMessageItem[];
}

export interface SiteVisitItem {
  id: number;
  dealId: number;
  date: string;
  timeSlot: string;
  visitType: string;
  status: string;
  notes: string | null;
  listing: { id: number; title: string; city: string; addressLine: string };
  agent: { id: number; name: string };
  customer: { id: number; name: string };
}

export interface MyListingSummary {
  id: number;
  slug: string;
  title: string;
  status: "DRAFT" | "ACTIVE" | "UNDER_OFFER" | "SOLD";
  price: number | null;
  priceDisplay: string | null;
  priceOnRequest: boolean;
  currency: string;
  city: string;
  addressLine: string;
  bedrooms: number | null;
  bathrooms: number | null;
  areaSqFt: number | null;
  transactionType: string;
  propertyCategory: string | null;
  propertyType: string | null;
  imageUrl: string | null;
  videoCount: number;
  dealCount: number;
  updatedAt: string;
}

export interface MyListingDetail {
  id: number;
  slug: string;
  title: string;
  description: string;
  status: "DRAFT" | "ACTIVE" | "UNDER_OFFER" | "SOLD";
  price: number | null;
  priceOnRequest: boolean;
  addressLine: string;
  city: string;
  state: string | null;
  country: string;
  latitude?: number | null;
  longitude?: number | null;
  bedrooms: number | null;
  bathrooms: number | null;
  areaSqFt: number | null;
  transactionType: string;
  propertyCategory: string | null;
  propertyType: string | null;
  images: Array<{ id: number; url: string }>;
  videos: Array<{ id: number; url: string; title: string | null }>;
}

export interface FullProfile {
  id: number;
  name: string;
  email: string;
  username: string | null;
  role: UserRole;
  agentProfile: {
    agencyName: string | null;
    licenseNo: string | null;
    phone: string | null;
    bio: string | null;
    whatsappOptIn: boolean;
  } | null;
  developerProfile: {
    companyName: string;
    phone: string | null;
    website: string | null;
  } | null;
  customerProfile: {
    phone: string | null;
  } | null;
}

export interface ReviewItem {
  id: number;
  name: string;
  role?: string | null;
  rating: number;
  comment: string;
  createdAt: string;
}

export interface PortfolioPayload {
  user: {
    id: number;
    name: string;
    username: string | null;
    role: UserRole;
    agencyName: string | null;
    licenseNo: string | null;
    bio: string | null;
    phone: string | null;
    companyName: string | null;
    website: string | null;
  };
  avgRating: number | null;
  reviewCount: number;
  reviews: ReviewItem[];
  listings: Array<{
    id: number;
    title: string;
    price: number | null;
    priceDisplay: string | null;
    priceOnRequest: boolean;
    currency: string;
    city: string;
    addressLine: string;
    bedrooms: number | null;
    areaSqFt: number | null;
    imageUrl: string | null;
  }>;
}
