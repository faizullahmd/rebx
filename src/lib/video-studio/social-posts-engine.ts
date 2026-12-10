import "server-only";
import { createHash } from "node:crypto";
import {
  SOCIAL_POST_LIMITS,
  SOCIAL_TEMPLATE_SUPPORTED_LANGUAGES,
  countXPostCharacters,
  formatFacebookFullPost,
  formatInstagramFullCaption,
  sanitizeHashtag,
  sanitizeSocialText,
  socialPostsSnapshotSchema,
  type ContentCategory,
  type FacebookPostOption,
  type InstagramPostOption,
  type SocialPostsSnapshot,
  type SocialTemplateSupportedLanguage,
  type XPostOption,
  type YouTubePostOption,
} from "./schemas";

/* ---------- Error Class ---------- */

export type SocialPostsEngineErrorCode =
  | "UNSUPPORTED_LANGUAGE"
  | "INSUFFICIENT_SCRIPT"
  | "INVALID_INPUT";

export class SocialPostsEngineError extends Error {
  readonly code: SocialPostsEngineErrorCode;

  constructor(code: SocialPostsEngineErrorCode, message: string) {
    super(message);
    this.name = "SocialPostsEngineError";
    this.code = code;
  }
}

/* ---------- Input Types ---------- */

export interface SocialPostsSceneInput {
  order: number;
  title: string;
  narration: string;
}

export interface FactualPropertyInfo {
  title?: string | null;
  location?: string | null;
  price?: string | null;
  transactionType?: string | null;
  propertyType?: string | null;
  areaSqFt?: number | null;
  beds?: number | null;
  baths?: number | null;
}

export interface SocialPostsEngineInput {
  title: string;
  topic?: string | null;
  category: ContentCategory | string;
  language: string;
  scenes: readonly SocialPostsSceneInput[];
  factualPropertyInfo?: FactualPropertyInfo | null;
  websiteUrl?: string;
  variantIndex?: number;
  /** Optional deterministic timestamp override (ISO string). */
  generatedAtIso?: string;
}

export interface ExtractedScriptInsights {
  cleanTitle: string;
  mainTopic: string;
  category: ContentCategory;
  sourceScriptHash: string;
  sceneTitles: string[];
  sentences: string[];
  keyPoints: string[];
  summary: string;
  shortSummary: string;
  keywords: string[];
  factualLines: string[];
}

/* ---------- Language Registry ---------- */

const SUPPORTED_LANGUAGE_LOOKUP = new Map<string, SocialTemplateSupportedLanguage>(
  SOCIAL_TEMPLATE_SUPPORTED_LANGUAGES.map((lang) => [lang.toLowerCase(), lang]),
);

export function resolveSupportedSocialLanguage(
  language: string | null | undefined,
): SocialTemplateSupportedLanguage | null {
  const clean = (language ?? "").trim().toLowerCase();
  if (!clean) return null;
  return SUPPORTED_LANGUAGE_LOOKUP.get(clean) ?? null;
}

/* ---------- Stop Words & Real Estate Domain Dictionary ---------- */

const STOP_WORDS = new Set([
  "a", "an", "the", "and", "or", "but", "in", "on", "at", "to", "for", "of", "with", "by", "from",
  "up", "about", "into", "over", "after", "is", "are", "was", "were", "be", "been", "being",
  "have", "has", "had", "do", "does", "did", "will", "would", "shall", "should", "can", "could",
  "may", "might", "must", "this", "that", "these", "those", "i", "you", "he", "she", "it", "we",
  "they", "me", "him", "her", "us", "them", "my", "your", "his", "its", "our", "their", "what",
  "which", "who", "whom", "where", "when", "why", "how", "all", "any", "both", "each", "few",
  "more", "most", "other", "some", "such", "no", "nor", "not", "only", "own", "same", "so",
  "than", "too", "very", "just", "also", "then", "now", "here", "there", "if", "while", "before",
  "during", "between", "through", "out", "off", "down", "under", "again", "further", "once",
  "make", "makes", "made", "get", "gets", "got", "know", "knows", "need", "needs", "want",
  "wants", "like", "well", "many", "much", "good", "best", "better", "right", "great", "every",
  "always", "never", "still", "even", "back", "way", "take", "look", "see", "help", "helps",
  "video", "scene", "intro", "outro", "welcome", "today", "let", "lets", "follow", "watch",
  "rebx", "one", "two", "three", "four", "five", "first", "second", "third", "new",
]);

const REAL_ESTATE_DOMAIN_TERMS = new Set([
  "property", "properties", "realestate", "residential", "commercial", "apartment", "apartments",
  "flat", "flats", "villa", "villas", "plot", "plots", "land", "house", "home", "homes",
  "homebuyer", "homebuyers", "buyer", "buyers", "seller", "sellers", "investor", "investors",
  "investment", "investing", "rental", "rent", "lease", "yield", "roi", "returns", "income",
  "emi", "loan", "mortgage", "rera", "registration", "stamp", "duty", "title", "deed",
  "builder", "developer", "project", "possession", "resale", "luxury", "budget", "affordable",
  "location", "connectivity", "metro", "infrastructure", "appreciation", "valuation", "pricing",
  "carpet", "sqft", "bhk", "duplex", "penthouse", "office", "retail", "shop", "warehouse",
  "gated", "community", "amenities", "neighborhood", "locality", "checklist", "inspection",
  "hyderabad", "bengaluru", "bangalore", "mumbai", "pune", "chennai", "delhi", "ncr", "noida",
  "gurgaon", "gurugram", "kolkata", "ahmedabad", "kochi", "jaipur", "india",
]);

const KEYWORD_TO_HASHTAG: Record<string, string> = {
  residential: "#ResidentialProperty",
  commercial: "#CommercialRealEstate",
  investment: "#PropertyInvestment",
  investing: "#PropertyInvestment",
  investor: "#RealEstateInvesting",
  investors: "#RealEstateInvesting",
  rental: "#RentalIncome",
  rent: "#RentalProperty",
  yield: "#RentalYield",
  roi: "#RealEstateROI",
  rera: "#RERA",
  emi: "#HomeLoan",
  loan: "#HomeLoan",
  mortgage: "#HomeLoan",
  apartment: "#Apartments",
  apartments: "#Apartments",
  flat: "#FlatsForSale",
  flats: "#FlatsForSale",
  villa: "#LuxuryVillas",
  villas: "#LuxuryVillas",
  plot: "#OpenPlots",
  plots: "#OpenPlots",
  homebuyer: "#HomeBuyers",
  homebuyers: "#HomeBuyers",
  buyer: "#HomeBuyingTips",
  buyers: "#HomeBuyingTips",
  seller: "#PropertySelling",
  sellers: "#PropertySelling",
  luxury: "#LuxuryRealEstate",
  location: "#PrimeLocation",
  checklist: "#HomeBuyingChecklist",
  registration: "#PropertyRegistration",
  builder: "#RealEstateDevelopers",
  developer: "#RealEstateDevelopers",
  hyderabad: "#HyderabadRealEstate",
  bengaluru: "#BengaluruRealEstate",
  bangalore: "#BengaluruRealEstate",
  mumbai: "#MumbaiRealEstate",
  pune: "#PuneRealEstate",
  chennai: "#ChennaiRealEstate",
  delhi: "#DelhiNCRRealEstate",
  noida: "#NoidaRealEstate",
  gurgaon: "#GurgaonRealEstate",
  gurugram: "#GurgaonRealEstate",
};

const CATEGORY_HASHTAGS: Record<ContentCategory, readonly string[]> = {
  property_showcase: [
    "#REBX",
    "#RealEstateIndia",
    "#PropertyShowcase",
    "#DreamHome",
    "#PropertySearch",
    "#IndianRealEstate",
  ],
  market_update: [
    "#REBX",
    "#RealEstateMarket",
    "#IndianRealEstate",
    "#PropertyTrends",
    "#RealEstateInsights",
    "#PropertyInvestment",
  ],
  buyer_tips: [
    "#REBX",
    "#HomeBuyingTips",
    "#FirstTimeHomeBuyer",
    "#IndianRealEstate",
    "#SmartHomeBuying",
    "#RealEstateGuide",
  ],
  seller_tips: [
    "#REBX",
    "#PropertySelling",
    "#RealEstateTips",
    "#SellYourHome",
    "#IndianRealEstate",
    "#PropertyAdvice",
  ],
  area_guide: [
    "#REBX",
    "#AreaGuide",
    "#NeighborhoodGuide",
    "#IndianRealEstate",
    "#LocationMatters",
    "#CityLiving",
  ],
  explainer: [
    "#REBX",
    "#RealEstateExplained",
    "#PropertyGuide",
    "#IndianRealEstate",
    "#RealEstateEducation",
    "#SmartInvesting",
  ],
  announcement: [
    "#REBX",
    "#RealEstateUpdate",
    "#IndianRealEstate",
    "#PropertyNews",
    "#REBXUpdates",
    "#RealEstateIndia",
  ],
};

const CATEGORY_YT_TAGS: Record<ContentCategory, readonly string[]> = {
  property_showcase: ["REBX", "property showcase", "real estate India", "home tour", "buy property"],
  market_update: ["REBX", "real estate market update", "Indian real estate", "property market trends", "property insights"],
  buyer_tips: ["REBX", "home buying tips", "first time home buyer", "property checklist", "real estate guide"],
  seller_tips: ["REBX", "property selling tips", "sell property faster", "home seller guide", "real estate India"],
  area_guide: ["REBX", "area guide", "neighborhood review", "location guide", "real estate India"],
  explainer: ["REBX", "real estate explained", "property guide India", "real estate basics", "property investment"],
  announcement: ["REBX", "real estate update", "property news India", "REBX platform", "real estate"],
};

/* ---------- Localized Template Pack (English Only) ---------- */

interface LanguageTemplatePack {
  igStyleLabels: [string, string, string];
  fbStyleLabels: [string, string, string];
  ytStyleLabels: [string, string, string];
  xStyleLabels: [string, string, string];
  igHooks: {
    educational: readonly ((topic: string) => string)[];
    question: readonly ((topic: string) => string)[];
    short: readonly ((topic: string) => string)[];
  };
  igKeyTakeawaysHeading: string;
  igPropertyDetailsHeading: string;
  igCtas: {
    educational: readonly ((url: string) => string)[];
    question: readonly ((url: string) => string)[];
    short: readonly ((url: string) => string)[];
  };
  fbHooks: {
    educational: readonly ((topic: string) => string)[];
    discussion: readonly ((topic: string) => string)[];
    highlight: readonly ((topic: string) => string)[];
  };
  fbCtas: {
    educational: readonly ((url: string) => string)[];
    discussion: readonly ((url: string) => string)[];
    highlight: readonly ((url: string) => string)[];
  };
  ytTitles: {
    guide: readonly ((topic: string) => string)[];
    question: readonly ((topic: string) => string)[];
    takeaways: readonly ((topic: string) => string)[];
  };
  ytDescIntros: {
    guide: (topic: string) => string;
    question: (topic: string) => string;
    takeaways: (topic: string) => string;
  };
  ytHighlightsHeading: string;
  ytPropertyHeading: string;
  ytCta: (url: string) => string;
  xTemplates: {
    educational: readonly ((topic: string, insight: string) => string)[];
    question: readonly ((topic: string, insight: string) => string)[];
    attention: readonly ((topic: string, insight: string) => string)[];
  };
}

function cleanDomainForBio(url: string): string {
  return url.trim().replace(/^https?:\/\//i, "").replace(/\/+$/, "") || "rebx.app";
}

const ENGLISH_TEMPLATE_PACK: LanguageTemplatePack = {
  igStyleLabels: ["Educational & Informative", "Question Hook", "Short & Engaging"],
  fbStyleLabels: ["Educational & Informative", "Community & Discussion", "Quick Takeaway"],
  ytStyleLabels: ["Informative Guide", "Question & Curiosity", "Key Takeaways"],
  xStyleLabels: ["Educational", "Question-Based", "Attention-Grabbing"],
  igHooks: {
    educational: [
      (t) => `Understanding ${t}: here is what every property seeker should know. 💡`,
      (t) => `Key insights on ${t} broken down clearly for smart property decisions. 🏡`,
      (t) => `A practical guide to ${t} based on what matters most in real estate. 📌`,
    ],
    question: [
      (t) => `Thinking about ${t}? Here is what you should check first. 🧐`,
      (t) => `Are you overlooking the key details behind ${t}? 🤔`,
      (t) => `Planning your next step around ${t}? Ask yourself this first. ❓`,
    ],
    short: [
      (t) => `${t} — simplified in under a minute. ⏱️`,
      (t) => `Quick real estate takeaway on ${t}. ✨`,
      (t) => `What really matters about ${t}, in brief. 🚀`,
    ],
  },
  igKeyTakeawaysHeading: "Key takeaways from this video:",
  igPropertyDetailsHeading: "Property details:",
  igCtas: {
    educational: [
      (u) => `More at ${cleanDomainForBio(u)} (link in bio)\nGeneral real estate information only, not financial advice.`,
      (u) => `Save this post for your property search!\n\nMore at ${cleanDomainForBio(u)} (link in bio)\nGeneral real estate information only, not financial advice.`,
    ],
    question: [
      (u) => `What is your priority when looking at property? Tell us below!\n\nMore at ${cleanDomainForBio(u)} (link in bio)\nGeneral real estate information only, not financial advice.`,
      (u) => `More at ${cleanDomainForBio(u)} (link in bio)\nGeneral real estate information only, not financial advice.`,
    ],
    short: [
      (u) => `Share this with someone exploring property.\n\nMore at ${cleanDomainForBio(u)} (link in bio)\nGeneral real estate information only, not financial advice.`,
      (u) => `More at ${cleanDomainForBio(u)} (link in bio)\nGeneral real estate information only, not financial advice.`,
    ],
  },
  fbHooks: {
    educational: [
      (t) => `🏡 Understanding ${t}: Here is what every homebuyer and property investor should keep in mind. 💡`,
      (t) => `📌 Making smart real estate moves around ${t}: Key insights broken down clearly. 🏡`,
    ],
    discussion: [
      (t) => `🤔 Thinking about ${t}? What has been your biggest question or priority so far? Let's discuss in the comments below! 👇`,
      (t) => `🧐 When exploring ${t}, what is the first thing you verify? Here are the facts you need to know:`,
    ],
    highlight: [
      (t) => `✨ Quick property takeaway: What really matters when evaluating ${t}. ⏱️`,
      (t) => `🚀 Essential real estate facts on ${t} simplified in under two minutes. 💡`,
    ],
  },
  fbCtas: {
    educational: [
      (u) => `Explore verified properties, pricing trends, and expert insights on REBX: ${u}\n\nSave this post and share it with friends and family planning their next property move!`,
      (u) => `For verified property guidance and neighborhood insights, visit REBX: ${u}\n\nBookmark this post for your property search!`,
    ],
    discussion: [
      (u) => `Drop your thoughts or questions in the comments below! For verified property listings and real estate guides, visit REBX: ${u}`,
      (u) => `What is your experience? Tell us below! Explore verified listings on REBX: ${u}`,
    ],
    highlight: [
      (u) => `Follow REBX for daily verified property guidance and real estate market updates: ${u}\n\nSave this post for your reference!`,
      (u) => `Find more verified listings and practical real estate tips on REBX: ${u}`,
    ],
  },
    ytTitles: {
      guide: [
        (t) => `${t} | Complete REBX Real Estate Guide`,
        (t) => `${t}: Key Points Explained | REBX`,
      ],
      question: [
        (t) => `${t} — What Should You Know Before Deciding?`,
        (t) => `Considering ${t}? Watch This Breakdown First`,
      ],
      takeaways: [
        (t) => `${t} Explained Simply | REBX Insights`,
        (t) => `Essential Insights on ${t} | REBX`,
      ],
    },
    ytDescIntros: {
      guide: (t) => `In this REBX video, we walk through ${t} with practical points straight from the script so you can make informed property decisions.`,
      question: (t) => `Have questions about ${t}? This video breaks down the essential factors clearly without unnecessary jargon.`,
      takeaways: (t) => `A focused breakdown of ${t} covering the main points you should keep in mind before taking your next step in real estate.`,
    },
    ytHighlightsHeading: "Covered in this video:",
    ytPropertyHeading: "Verified property information:",
    ytCta: (u) => `Explore verified listings and real estate insights on REBX: ${u}\nSubscribe to REBX for clear, practical property videos.`,
    xTemplates: {
      educational: [
        (t, i) => `${t}: ${i}`,
        (t, i) => `Real estate takeaway on ${t} — ${i}`,
      ],
      question: [
        (t, i) => `Considering ${t}? ${i}`,
        (t, i) => `Before deciding on ${t}, keep this in mind: ${i}`,
      ],
      attention: [
        (t, i) => `Don't overlook this on ${t}: ${i}`,
        (t, i) => `Quick breakdown of ${t} — ${i}`,
      ],
    },
};

/* ---------- Text Processing & Extraction Helpers ---------- */

function normalizeCategory(raw: string): ContentCategory {
  const clean = (raw || "").trim().toLowerCase() as ContentCategory;
  if (clean in CATEGORY_HASHTAGS) {
    return clean;
  }
  return "explainer";
}

function splitSentences(text: string): string[] {
  const cleaned = sanitizeSocialText(text).replace(/\s+/g, " ");
  if (!cleaned) return [];
  return cleaned
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 6);
}

function truncateAtWordBoundary(text: string, maxChars: number): string {
  const clean = text.replace(/\s+/g, " ").trim();
  const chars = Array.from(clean);
  if (chars.length <= maxChars) return clean;
  if (maxChars <= 3) return chars.slice(0, maxChars).join("");

  const sliced = chars.slice(0, maxChars - 1).join("");
  const lastSpace = sliced.lastIndexOf(" ");
  const cut = lastSpace > Math.floor(maxChars * 0.55) ? sliced.slice(0, lastSpace) : sliced;
  return `${cut.replace(/[,;:\-–—]+$/, "").trim()}…`;
}

function fitXPostToLimit(bodyText: string, tags: readonly string[], url: string): string {
  const cleanUrl = url.trim();
  const suffixTags = tags.map(sanitizeHashtag).filter(Boolean);

  // Try with 2 tags, then 1 tag, then 0 tags if needed to keep post rich and concise
  for (let tagCount = Math.min(2, suffixTags.length); tagCount >= 0; tagCount--) {
    const chosenTags = suffixTags.slice(0, tagCount).join(" ");
    const suffixParts = [chosenTags, cleanUrl].filter(Boolean);
    const suffix = suffixParts.length > 0 ? ` ${suffixParts.join(" ")}` : "";
    const suffixWeight = countXPostCharacters(suffix);
    const availableForBody = SOCIAL_POST_LIMITS.xPostMax - suffixWeight;

    if (availableForBody >= 40) {
      const fittedBody = truncateAtWordBoundary(bodyText, availableForBody);
      const candidate = `${fittedBody}${suffix}`.trim();
      if (countXPostCharacters(candidate) <= SOCIAL_POST_LIMITS.xPostMax) {
        return candidate;
      }
    }
  }

  return truncateAtWordBoundary(bodyText, SOCIAL_POST_LIMITS.xPostMax);
}

function extractKeywordsFromText(
  title: string,
  topic: string,
  sceneTitles: readonly string[],
  narrations: readonly string[],
): string[] {
  const weightedSources: Array<{ text: string; weight: number }> = [
    { text: title, weight: 4 },
    { text: topic, weight: 4 },
    { text: sceneTitles.join(" "), weight: 2 },
    { text: narrations.join(" "), weight: 1 },
  ];

  const scores = new Map<string, { score: number; firstSeen: number; display: string }>();
  let orderCounter = 0;

  for (const src of weightedSources) {
    const tokens = src.text
      .replace(/['’]/g, "")
      .split(/[^\p{L}\p{N}]+/u)
      .map((t) => t.trim())
      .filter(Boolean);

    for (const rawToken of tokens) {
      const lower = rawToken.toLowerCase();
      if (lower.length < 3 || /^\d+$/.test(lower) || STOP_WORDS.has(lower)) {
        continue;
      }
      const domainBoost = REAL_ESTATE_DOMAIN_TERMS.has(lower) ? 5 : 0;
      const existing = scores.get(lower);
      if (existing) {
        existing.score += src.weight + (domainBoost > 0 ? 1 : 0);
      } else {
        scores.set(lower, {
          score: src.weight + domainBoost,
          firstSeen: orderCounter++,
          display: rawToken.length <= 4 && rawToken === rawToken.toUpperCase() ? rawToken : lower,
        });
      }
    }
  }

  return Array.from(scores.entries())
    .sort((a, b) => {
      if (b[1].score !== a[1].score) return b[1].score - a[1].score;
      return a[1].firstSeen - b[1].firstSeen;
    })
    .slice(0, 8)
    .map(([, val]) => val.display);
}

function formatFactualPropertyLines(info?: FactualPropertyInfo | null): string[] {
  if (!info) return [];
  const lines: string[] = [];
  if (info.propertyType?.trim()) {
    const tx = info.transactionType?.trim()
      ? ` (${info.transactionType.replace(/_/g, " ")})`
      : "";
    lines.push(`Type: ${sanitizeSocialText(info.propertyType.replace(/_/g, " "))}${tx}`);
  }
  if (info.location?.trim()) {
    lines.push(`Location: ${sanitizeSocialText(info.location)}`);
  }
  if (info.price?.trim()) {
    lines.push(`Listed Price: ${sanitizeSocialText(info.price)}`);
  }
  const specs: string[] = [];
  if (typeof info.beds === "number" && info.beds > 0) specs.push(`${info.beds} BHK`);
  if (typeof info.baths === "number" && info.baths > 0) specs.push(`${info.baths} Bath`);
  if (typeof info.areaSqFt === "number" && info.areaSqFt > 0) specs.push(`${info.areaSqFt} sq.ft`);
  if (specs.length > 0) {
    lines.push(`Specs: ${specs.join(" · ")}`);
  }
  return lines;
}

function selectRelevantHashtags(
  category: ContentCategory,
  keywords: readonly string[],
  maxCount: number,
  offset = 0,
): string[] {
  const pool: string[] = [];
  const pushUnique = (tag: string) => {
    const clean = sanitizeHashtag(tag);
    if (clean && !pool.some((p) => p.toLowerCase() === clean.toLowerCase())) {
      pool.push(clean);
    }
  };

  // Always include REBX brand tag first
  pushUnique("#REBX");

  // Map extracted topic keywords to real-estate domain hashtags
  for (const kw of keywords) {
    const mapped = KEYWORD_TO_HASHTAG[kw.toLowerCase()];
    if (mapped) {
      pushUnique(mapped);
    }
  }

  // Add category-specific curated real estate hashtags
  const catTags = CATEGORY_HASHTAGS[category] ?? CATEGORY_HASHTAGS.explainer;
  const rotatedCatTags =
    offset > 0 && catTags.length > 1
      ? [...catTags.slice(offset % catTags.length), ...catTags.slice(0, offset % catTags.length)]
      : catTags;
  for (const tag of rotatedCatTags) {
    pushUnique(tag);
  }

  // If still short, turn clean alphanumeric topic keywords into PascalCase hashtags
  for (const kw of keywords) {
    if (pool.length >= maxCount) break;
    if (/^[a-zA-Z]{4,20}$/.test(kw)) {
      const pascal = kw.charAt(0).toUpperCase() + kw.slice(1).toLowerCase();
      pushUnique(`#${pascal}`);
    }
  }

  return pool.slice(0, Math.min(maxCount, SOCIAL_POST_LIMITS.instagramHashtagsMax));
}

function selectYouTubeTags(
  category: ContentCategory,
  keywords: readonly string[],
  mainTopic: string,
  offset = 0,
): string[] {
  const tags: string[] = [];
  const pushUnique = (tag: string) => {
    const clean = sanitizeSocialText(tag).replace(/^#+/, "");
    if (clean.length >= 2 && clean.length <= 50 && !tags.some((t) => t.toLowerCase() === clean.toLowerCase())) {
      tags.push(clean);
    }
  };

  pushUnique("REBX");
  if (mainTopic.length <= 45) {
    pushUnique(mainTopic);
  }
  for (const kw of keywords) {
    pushUnique(kw);
  }
  const catTags = CATEGORY_YT_TAGS[category] ?? CATEGORY_YT_TAGS.explainer;
  const rotated =
    offset > 0 && catTags.length > 1
      ? [...catTags.slice(offset % catTags.length), ...catTags.slice(0, offset % catTags.length)]
      : catTags;
  for (const ct of rotated) {
    pushUnique(ct);
  }

  return tags.slice(0, 12);
}

/* ---------- Script Insights Extractor ---------- */

export function extractScriptInsights(input: SocialPostsEngineInput): ExtractedScriptInsights {
  const cleanTitle = sanitizeSocialText(input.title || "");
  const cleanTopic = sanitizeSocialText(input.topic || "");
  const category = normalizeCategory(input.category);

  const orderedScenes = [...(input.scenes || [])]
    .sort((a, b) => a.order - b.order)
    .map((s) => ({
      order: s.order,
      title: sanitizeSocialText(s.title || ""),
      narration: sanitizeSocialText(s.narration || ""),
    }));

  const sceneTitles = orderedScenes.map((s) => s.title).filter(Boolean);
  const narrations = orderedScenes.map((s) => s.narration).filter(Boolean);

  const allTextForWordCount = [cleanTitle, cleanTopic, ...narrations].join(" ").trim();
  const totalWords = allTextForWordCount
    .split(/\s+/)
    .map((w) => w.trim())
    .filter(Boolean).length;

  const hasNarration = narrations.some((n) => n.split(/\s+/).filter(Boolean).length >= 3);

  if (!cleanTitle || !hasNarration || totalWords < 6) {
    throw new SocialPostsEngineError(
      "INSUFFICIENT_SCRIPT",
      "Cannot generate social posts: the saved video script has missing or insufficient scene narration. Add narration to your scenes and save the project draft first.",
    );
  }

  const mainTopic = cleanTopic.length >= 4 ? cleanTopic : cleanTitle;

  const sentences: string[] = [];
  for (const n of narrations) {
    for (const s of splitSentences(n)) {
      if (!sentences.includes(s)) {
        sentences.push(s);
      }
    }
  }

  // Pick up to 4 representative factual takeaways directly from scene narrations
  const keyPoints: string[] = [];
  for (const scene of orderedScenes) {
    if (keyPoints.length >= 4) break;
    if (!scene.narration) continue;
    const sceneSentences = splitSentences(scene.narration);
    const pick = sceneSentences[0] || truncateAtWordBoundary(scene.narration, 140);
    if (pick && !keyPoints.includes(pick)) {
      keyPoints.push(truncateAtWordBoundary(pick, 150));
    }
  }
  if (keyPoints.length === 0 && sentences.length > 0) {
    keyPoints.push(...sentences.slice(0, 3).map((s) => truncateAtWordBoundary(s, 150)));
  }

  const summary = sentences.slice(0, 3).join(" ");
  const shortSummary = truncateAtWordBoundary(sentences[0] || keyPoints[0] || cleanTitle, 170);
  const keywords = extractKeywordsFromText(cleanTitle, cleanTopic, sceneTitles, narrations);
  const factualLines = formatFactualPropertyLines(input.factualPropertyInfo);

  const hashPayload = JSON.stringify({
    title: cleanTitle,
    topic: cleanTopic,
    category,
    language: input.language.trim(),
    scenes: orderedScenes,
    factualLines,
  });
  const sourceScriptHash = createHash("sha256").update(hashPayload, "utf8").digest("hex").slice(0, 24);

  return {
    cleanTitle,
    mainTopic,
    category,
    sourceScriptHash,
    sceneTitles,
    sentences,
    keyPoints,
    summary: truncateAtWordBoundary(summary || shortSummary, 600),
    shortSummary,
    keywords,
    factualLines,
  };
}

/* ---------- Main Deterministic Template Generator ---------- */

/**
 * Generates deterministic, template-based social media content for Instagram, YouTube, and X
 * from a saved REBX VideoProject and its scenes.
 *
 * - Zero external AI API calls
 * - Zero API key dependency
 * - Deterministic output for the same input + variantIndex
 * - Strictly preserves factual accuracy (no fabricated claims/prices/approvals)
 */
export function generateTemplateSocialPosts(input: SocialPostsEngineInput): SocialPostsSnapshot {
  const supportedLang = resolveSupportedSocialLanguage(input.language);
  if (!supportedLang) {
    const requested = sanitizeSocialText(input.language || "Unknown");
    throw new SocialPostsEngineError(
      "UNSUPPORTED_LANGUAGE",
      `Template-based social post generation is not yet supported for "${requested}". Supported languages: ${SOCIAL_TEMPLATE_SUPPORTED_LANGUAGES.join(", ")}.`,
    );
  }

  const insights = extractScriptInsights(input);
  const pack = ENGLISH_TEMPLATE_PACK;
  const variant = Math.max(0, Math.floor(input.variantIndex ?? 0));
  const websiteUrl =
    input.websiteUrl && /^https?:\/\/[a-zA-Z0-9.-]+/i.test(input.websiteUrl.trim())
      ? input.websiteUrl.trim()
      : "https://rebx.app";

  const pick = <T,>(arr: readonly T[], offset = 0): T => arr[(variant + offset) % arr.length];

  const topicDisplay = truncateAtWordBoundary(insights.mainTopic, 68);
  const primaryInsight = insights.keyPoints[0] || insights.shortSummary;
  const secondaryInsight = insights.keyPoints[1] || insights.sentences[1] || insights.shortSummary;
  const tertiaryInsight = insights.keyPoints[2] || insights.sentences[2] || primaryInsight;

  const propertyBlock =
    insights.factualLines.length > 0
      ? `\n\n${pack.igPropertyDetailsHeading}\n${insights.factualLines.map((l) => `• ${l}`).join("\n")}`
      : "";

  /* ----- 1. Instagram (3 Distinct Captions) ----- */
  const ig1Paragraphs = (
    insights.keyPoints.length >= 2
      ? insights.keyPoints.slice(0, 3)
      : insights.sentences.slice(0, 3)
  ).join("\n\n");

  const ig1: InstagramPostOption = {
    id: "ig_1",
    style: "educational",
    styleLabel: pack.igStyleLabels[0],
    hook: pick(pack.igHooks.educational)(topicDisplay),
    body: `${ig1Paragraphs || primaryInsight}${propertyBlock}`,
    cta: pick(pack.igCtas.educational)(websiteUrl),
    hashtags: selectRelevantHashtags(insights.category, insights.keywords, 8, variant),
    isEdited: false,
  };
  ig1.fullCaption = formatInstagramFullCaption(ig1);

  const ig2: InstagramPostOption = {
    id: "ig_2",
    style: "question_hook",
    styleLabel: pack.igStyleLabels[1],
    hook: pick(pack.igHooks.question)(topicDisplay),
    body: `${primaryInsight}${secondaryInsight !== primaryInsight ? `\n\n${secondaryInsight}` : ""}${propertyBlock}`,
    cta: pick(pack.igCtas.question)(websiteUrl),
    hashtags: selectRelevantHashtags(insights.category, insights.keywords, 7, variant + 1),
    isEdited: false,
  };
  ig2.fullCaption = formatInstagramFullCaption(ig2);

  const ig3: InstagramPostOption = {
    id: "ig_3",
    style: "short_engaging",
    styleLabel: pack.igStyleLabels[2],
    hook: pick(pack.igHooks.short)(topicDisplay),
    body: truncateAtWordBoundary(
      insights.factualLines.length > 0
        ? `${insights.shortSummary} (${insights.factualLines.slice(0, 2).join(" | ")})`
        : insights.shortSummary,
      260,
    ),
    cta: pick(pack.igCtas.short)(websiteUrl),
    hashtags: selectRelevantHashtags(insights.category, insights.keywords, 5, variant + 2),
    isEdited: false,
  };
  ig3.fullCaption = formatInstagramFullCaption(ig3);

  // Ensure all 3 Instagram captions stay within 2,200 characters
  for (const igOpt of [ig1, ig2, ig3]) {
    if (formatInstagramFullCaption(igOpt).length > SOCIAL_POST_LIMITS.instagramCaptionMax) {
      igOpt.body = truncateAtWordBoundary(igOpt.body, 1200);
      igOpt.fullCaption = formatInstagramFullCaption(igOpt);
    }
  }

  /* ----- 2. Facebook (3 Distinct Post Options) ----- */
  const fb1: FacebookPostOption = {
    id: "fb_1",
    style: "educational",
    styleLabel: pack.fbStyleLabels[0],
    hook: pick(pack.fbHooks.educational)(topicDisplay),
    body: `${ig1Paragraphs || primaryInsight}${propertyBlock}`,
    cta: pick(pack.fbCtas.educational)(websiteUrl),
    hashtags: selectRelevantHashtags(insights.category, insights.keywords, 6, variant),
    isEdited: false,
  };
  fb1.fullPost = formatFacebookFullPost(fb1);

  const fb2: FacebookPostOption = {
    id: "fb_2",
    style: "community_discussion",
    styleLabel: pack.fbStyleLabels[1],
    hook: pick(pack.fbHooks.discussion)(topicDisplay),
    body: `${primaryInsight}${secondaryInsight !== primaryInsight ? `\n\n${secondaryInsight}` : ""}${propertyBlock}`,
    cta: pick(pack.fbCtas.discussion)(websiteUrl),
    hashtags: selectRelevantHashtags(insights.category, insights.keywords, 5, variant + 1),
    isEdited: false,
  };
  fb2.fullPost = formatFacebookFullPost(fb2);

  const fb3: FacebookPostOption = {
    id: "fb_3",
    style: "short_highlight",
    styleLabel: pack.fbStyleLabels[2],
    hook: pick(pack.fbHooks.highlight)(topicDisplay),
    body: truncateAtWordBoundary(
      insights.factualLines.length > 0
        ? `${insights.shortSummary} (${insights.factualLines.slice(0, 2).join(" | ")})`
        : insights.shortSummary,
      280,
    ),
    cta: pick(pack.fbCtas.highlight)(websiteUrl),
    hashtags: selectRelevantHashtags(insights.category, insights.keywords, 4, variant + 2),
    isEdited: false,
  };
  fb3.fullPost = formatFacebookFullPost(fb3);

  /* ----- 3. YouTube (3 Distinct Title / Description / Tags Sets) ----- */
  const ytHighlightsList = insights.keyPoints.map((pt, i) => `${i + 1}. ${pt}`).join("\n");
  const ytPropertyBlock =
    insights.factualLines.length > 0
      ? `\n\n${pack.ytPropertyHeading}\n${insights.factualLines.map((l) => `- ${l}`).join("\n")}`
      : "";

  const ytTitleTopic = truncateAtWordBoundary(insights.cleanTitle, 64);

  const yt1: YouTubePostOption = {
    id: "yt_1",
    style: "informative_guide",
    styleLabel: pack.ytStyleLabels[0],
    title: truncateAtWordBoundary(pick(pack.ytTitles.guide)(ytTitleTopic), SOCIAL_POST_LIMITS.youtubeTitleMax),
    description: [
      pack.ytDescIntros.guide(insights.mainTopic),
      "",
      insights.summary,
      "",
      pack.ytHighlightsHeading,
      ytHighlightsList + ytPropertyBlock,
      "",
      pack.ytCta(websiteUrl),
    ].join("\n"),
    tags: selectYouTubeTags(insights.category, insights.keywords, insights.mainTopic, variant),
    isEdited: false,
  };

  const yt2: YouTubePostOption = {
    id: "yt_2",
    style: "question_curiosity",
    styleLabel: pack.ytStyleLabels[1],
    title: truncateAtWordBoundary(pick(pack.ytTitles.question)(ytTitleTopic), SOCIAL_POST_LIMITS.youtubeTitleMax),
    description: [
      pack.ytDescIntros.question(insights.mainTopic),
      "",
      primaryInsight,
      secondaryInsight !== primaryInsight ? secondaryInsight : "",
      ytPropertyBlock.trim(),
      "",
      pack.ytCta(websiteUrl),
    ]
      .filter((line, idx, arr) => !(line === "" && arr[idx - 1] === ""))
      .join("\n"),
    tags: selectYouTubeTags(insights.category, insights.keywords, insights.mainTopic, variant + 1),
    isEdited: false,
  };

  const yt3: YouTubePostOption = {
    id: "yt_3",
    style: "key_takeaways",
    styleLabel: pack.ytStyleLabels[2],
    title: truncateAtWordBoundary(pick(pack.ytTitles.takeaways)(ytTitleTopic), SOCIAL_POST_LIMITS.youtubeTitleMax),
    description: [
      pack.ytDescIntros.takeaways(insights.mainTopic),
      "",
      pack.ytHighlightsHeading,
      insights.keyPoints.slice(0, 3).map((pt) => `• ${pt}`).join("\n") + ytPropertyBlock,
      "",
      pack.ytCta(websiteUrl),
    ].join("\n"),
    tags: selectYouTubeTags(insights.category, insights.keywords, insights.mainTopic, variant + 2),
    isEdited: false,
  };

  /* ----- 3. X / Twitter (3 Distinct Posts <= 280 chars) ----- */
  const xTags1 = selectRelevantHashtags(insights.category, insights.keywords, 2, variant);
  const xTags2 = selectRelevantHashtags(insights.category, insights.keywords, 2, variant + 1);
  const xTags3 = selectRelevantHashtags(insights.category, insights.keywords, 2, variant + 2);

  const xTopicShort = truncateAtWordBoundary(insights.mainTopic, 54);

  const x1: XPostOption = {
    id: "x_1",
    style: "educational",
    styleLabel: pack.xStyleLabels[0],
    post: fitXPostToLimit(
      pick(pack.xTemplates.educational)(xTopicShort, primaryInsight),
      xTags1,
      websiteUrl,
    ),
    isEdited: false,
  };

  const x2: XPostOption = {
    id: "x_2",
    style: "question_based",
    styleLabel: pack.xStyleLabels[1],
    post: fitXPostToLimit(
      pick(pack.xTemplates.question)(xTopicShort, secondaryInsight),
      xTags2,
      websiteUrl,
    ),
    isEdited: false,
  };

  const x3: XPostOption = {
    id: "x_3",
    style: "attention_grabbing",
    styleLabel: pack.xStyleLabels[2],
    post: fitXPostToLimit(
      pick(pack.xTemplates.attention)(xTopicShort, tertiaryInsight),
      xTags3,
      websiteUrl,
    ),
    isEdited: false,
  };

  const snapshotId = `sp_${insights.sourceScriptHash.slice(0, 10)}_v${variant}`;

  const rawSnapshot: SocialPostsSnapshot = {
    id: snapshotId,
    generatedAt: input.generatedAtIso ?? new Date().toISOString(),
    language: supportedLang,
    variantIndex: variant,
    sourceScriptHash: insights.sourceScriptHash,
    extractedTopic: insights.mainTopic,
    extractedKeywords: insights.keywords,
    instagram: [ig1, ig2, ig3],
    facebook: [fb1, fb2, fb3],
    youtube: [yt1, yt2, yt3],
    x: [x1, x2, x3],
    selectedFinal: {
      instagram: null,
      facebook: null,
      youtube: null,
      x: null,
    },
  };

  // Validate against canonical Zod schema before returning
  return socialPostsSnapshotSchema.parse(rawSnapshot);
}
