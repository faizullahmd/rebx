import { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Dimensions,
  Image,
  KeyboardAvoidingView,
  Linking,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useLocalSearchParams, useRouter, type Href } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { fetchListingById } from "@/api/listings";
import { createInquiry } from "@/api/deals";
import { fetchListingReviews, submitListingReview } from "@/api/reviews";
import { fetchShortlist, toggleShortlist } from "@/api/shortlist";
import type { ListingDetail, ReviewItem } from "@/types";
import { formatListingPrice, resolveMediaUrl } from "@/utils/media";
import { colors } from "@/theme/colors";

const SCREEN_WIDTH = Dimensions.get("window").width;

export default function ListingDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [listing, setListing] = useState<ListingDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activePhotoIdx, setActivePhotoIdx] = useState(0);
  const [saved, setSaved] = useState(false);
  const [savingShortlist, setSavingShortlist] = useState(false);
  const [showInquiryModal, setShowInquiryModal] = useState(false);
  const [inquiryMsg, setInquiryMsg] = useState("");
  const [sendingInquiry, setSendingInquiry] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [reviews, setReviews] = useState<ReviewItem[]>([]);
  const [ratingInput, setRatingInput] = useState(5);
  const [reviewComment, setReviewComment] = useState("");
  const [submittingReview, setSubmittingReview] = useState(false);
  const [expandDescription, setExpandDescription] = useState(false);

  useEffect(() => {
    if (!id) return;
    void (async () => {
      setLoading(true);
      setError(null);
      try {
        const [data, shortlist, reviewRows] = await Promise.all([
          fetchListingById(id),
          fetchShortlist().catch(() => []),
          fetchListingReviews(id).catch(() => []),
        ]);
        setListing(data);
        setSaved(shortlist.some((s) => s.listingId === data.id));
        setReviews(reviewRows);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to load property.");
      } finally {
        setLoading(false);
      }
    })();
  }, [id]);

  async function handleSubmitReview() {
    if (!listing || submittingReview) return;
    if (reviewComment.trim().length < 5) {
      setFeedback("Please write at least 5 characters for your review.");
      return;
    }
    setSubmittingReview(true);
    setFeedback(null);
    try {
      await submitListingReview(listing.id, {
        rating: ratingInput,
        comment: reviewComment.trim(),
      });
      setReviewComment("");
      setRatingInput(5);
      setFeedback("Thank you! Your review will appear once it has been verified.");
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : "Could not submit review.");
    } finally {
      setSubmittingReview(false);
    }
  }

  async function handleToggleShortlist() {
    if (!listing || savingShortlist) return;
    setSavingShortlist(true);
    setFeedback(null);
    try {
      const res = await toggleShortlist(listing.id);
      setSaved(res.saved);
      setFeedback(res.saved ? "Saved to My Shortlist" : "Removed from Shortlist");
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : "Could not update shortlist.");
    } finally {
      setSavingShortlist(false);
    }
  }

  async function handleSendInquiry() {
    if (!listing || sendingInquiry) return;
    setSendingInquiry(true);
    setFeedback(null);
    try {
      const res = await createInquiry({
        listingId: listing.id,
        message: inquiryMsg.trim() || `Hi, I am interested in ${listing.title}.`,
      });
      setInquiryMsg("");
      setShowInquiryModal(false);
      router.push(`/(app)/deal/${res.id}` as Href);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : "Could not send inquiry.");
    } finally {
      setSendingInquiry(false);
    }
  }

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" color={colors.emerald} />
      </View>
    );
  }

  if (error || !listing) {
    return (
      <View style={styles.center}>
        <Ionicons name="alert-circle-outline" size={38} color="#B91C1C" />
        <Text style={styles.error}>{error || "Property not found."}</Text>
      </View>
    );
  }

  async function handleShareProperty() {
    if (!listing) return;
    const shareUrl = `https://rebx.app/listings/${listing.slug}`;
    try {
      await Share.share({
        title: listing.title,
        message: `${listing.title} (${formatListingPrice(listing)}) — ${listing.city}\n${shareUrl}`,
        url: shareUrl,
      });
    } catch {
      // user cancelled or share unavailable
    }
  }

  async function handleOpenMap(mode: "search" | "directions") {
    if (!listing) return;
    const fullAddress = `${listing.addressLine}, ${listing.city}${listing.state ? `, ${listing.state}` : ""}`;
    const target =
      listing.latitude && listing.longitude
        ? `${listing.latitude},${listing.longitude}`
        : fullAddress;
    const url =
      mode === "directions"
        ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(target)}`
        : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(target)}`;
    await Linking.openURL(url);
  }

  return (
    <View style={styles.root}>
      <ScrollView
        style={styles.container}
        contentContainerStyle={[
          styles.content,
          { paddingBottom: 100 + insets.bottom },
        ]}
        showsVerticalScrollIndicator={false}
      >
        {/* Full-Width Swipeable Photo Carousel */}
        <View style={styles.heroWrap}>
          {listing.images.length > 0 ? (
            <ScrollView
              horizontal
              pagingEnabled
              showsHorizontalScrollIndicator={false}
              onMomentumScrollEnd={(e) => {
                const idx = Math.round(
                  e.nativeEvent.contentOffset.x / SCREEN_WIDTH
                );
                setActivePhotoIdx(idx);
              }}
            >
              {listing.images.map((img) => {
                const uri = resolveMediaUrl(img.url);
                if (!uri) return null;
                return (
                  <Image
                    key={img.id}
                    source={{ uri }}
                    style={styles.heroImage}
                    resizeMode="cover"
                  />
                );
              })}
            </ScrollView>
          ) : (
            <View style={styles.heroFallback}>
              <Ionicons name="home-outline" size={44} color={colors.slate400} />
              <Text style={styles.fallbackText}>No photos uploaded yet</Text>
            </View>
          )}

          {/* Floating Share & Save Buttons on Hero */}
          <View style={styles.heroActions}>
            <Pressable
              style={styles.heroCircleBtn}
              onPress={() => void handleShareProperty()}
            >
              <Ionicons
                name="share-social-outline"
                size={20}
                color={colors.slate900}
              />
            </Pressable>
            <Pressable
              style={styles.heroCircleBtn}
              onPress={() => void handleToggleShortlist()}
              disabled={savingShortlist}
            >
              <Ionicons
                name={saved ? "heart" : "heart-outline"}
                size={22}
                color={saved ? "#E11D48" : colors.slate900}
              />
            </Pressable>
          </View>

          {/* Photo Counter Pill */}
          {listing.images.length > 0 ? (
            <View style={styles.photoCounter}>
              <Ionicons name="images-outline" size={12} color={colors.white} />
              <Text style={styles.photoCounterText}>
                {activePhotoIdx + 1} / {listing.images.length}
              </Text>
            </View>
          ) : null}
        </View>

        <View style={styles.section}>
          <View style={styles.badgeRow}>
            <Text style={styles.badge}>
              {listing.transactionType.replace("_", " ")} ·{" "}
              {listing.propertyType.replace(/_/g, " ")}
            </Text>
            {listing.tagName ? (
              <Text style={styles.tagBadge}>{listing.tagName}</Text>
            ) : null}
          </View>

          <Text style={styles.price}>{formatListingPrice(listing)}</Text>
          <Text style={styles.title}>{listing.title}</Text>

          <Pressable
            style={styles.addressRow}
            onPress={() => void handleOpenMap("search")}
          >
            <Ionicons name="location-outline" size={15} color={colors.emerald} />
            <Text style={styles.address}>
              {listing.addressLine}, {listing.city}
              {listing.state ? `, ${listing.state}` : ""}
            </Text>
            <Ionicons name="open-outline" size={13} color={colors.emerald} />
          </Pressable>

          {feedback ? (
            <View style={styles.feedbackPill}>
              <Ionicons
                name="checkmark-circle"
                size={15}
                color={colors.emeraldText}
              />
              <Text style={styles.feedbackText}>{feedback}</Text>
            </View>
          ) : null}

          {/* Icon Spec Cards */}
          {(listing.bedrooms || listing.bathrooms || listing.areaSqFt) ? (
            <View style={styles.specsGrid}>
              {listing.bedrooms ? (
                <View style={styles.specBox}>
                  <Ionicons name="bed-outline" size={20} color={colors.emerald} />
                  <Text style={styles.specVal}>{listing.bedrooms}</Text>
                  <Text style={styles.specLbl}>Bedrooms</Text>
                </View>
              ) : null}
              {listing.bathrooms ? (
                <View style={styles.specBox}>
                  <Ionicons name="water-outline" size={20} color={colors.emerald} />
                  <Text style={styles.specVal}>{listing.bathrooms}</Text>
                  <Text style={styles.specLbl}>Bathrooms</Text>
                </View>
              ) : null}
              {listing.areaSqFt ? (
                <View style={styles.specBox}>
                  <Ionicons name="resize-outline" size={20} color={colors.emerald} />
                  <Text style={styles.specVal}>
                    {listing.areaSqFt.toLocaleString("en-IN")}
                  </Text>
                  <Text style={styles.specLbl}>Sq Ft</Text>
                </View>
              ) : null}
            </View>
          ) : null}

          {/* Key Metadata Card */}
          {(listing.reraId ||
            listing.possessionStarts ||
            listing.avgPricePerSqFt) ? (
            <View style={styles.metaCard}>
              {listing.reraId ? (
                <View style={styles.metaRow}>
                  <Ionicons
                    name="shield-checkmark-outline"
                    size={16}
                    color={colors.emeraldText}
                  />
                  <Text style={styles.metaLine}>RERA: {listing.reraId}</Text>
                </View>
              ) : null}
              {listing.avgPricePerSqFt ? (
                <View style={styles.metaRow}>
                  <Ionicons
                    name="pricetag-outline"
                    size={16}
                    color={colors.emeraldText}
                  />
                  <Text style={styles.metaLine}>
                    Avg Price: {listing.avgPricePerSqFt}
                  </Text>
                </View>
              ) : null}
              {listing.possessionStarts ? (
                <View style={styles.metaRow}>
                  <Ionicons
                    name="calendar-outline"
                    size={16}
                    color={colors.emeraldText}
                  />
                  <Text style={styles.metaLine}>
                    Possession: {listing.possessionStarts}
                  </Text>
                </View>
              ) : null}
            </View>
          ) : null}

          <Text style={styles.heading}>About This Property</Text>
          <Text
            style={styles.description}
            numberOfLines={expandDescription ? undefined : 4}
          >
            {listing.description}
          </Text>
          {listing.description.length > 180 ? (
            <Pressable
              style={styles.readMoreBtn}
              onPress={() => setExpandDescription((prev) => !prev)}
            >
              <Text style={styles.readMoreText}>
                {expandDescription ? "Show less" : "Read more"}
              </Text>
            </Pressable>
          ) : null}

          {/* Location & Maps Card */}
          <View style={styles.locationCard}>
            <View style={styles.locationCardTop}>
              <View style={styles.locationIconBox}>
                <Ionicons name="location" size={18} color={colors.emeraldText} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.locationCardLabel}>LOCATION</Text>
                <Text style={styles.locationCardAddr}>
                  {listing.addressLine}, {listing.city}
                  {listing.state ? `, ${listing.state}` : ""}
                </Text>
              </View>
            </View>
            <View style={styles.locationBtnRow}>
              <Pressable
                style={styles.openMapBtn}
                onPress={() => void handleOpenMap("search")}
              >
                <Ionicons name="map-outline" size={15} color={colors.white} />
                <Text style={styles.openMapText}>Open in Maps ↗</Text>
              </Pressable>
              <Pressable
                style={styles.directionsBtn}
                onPress={() => void handleOpenMap("directions")}
              >
                <Ionicons name="navigate-outline" size={15} color={colors.charcoal} />
                <Text style={styles.directionsText}>Directions</Text>
              </Pressable>
            </View>
          </View>

          {listing.videos.length > 0 ? (
            <View style={styles.videoWrap}>
              <Text style={styles.heading}>Property Videos</Text>
              {listing.videos.map((v) => (
                <Pressable
                  key={v.id}
                  style={styles.videoBtn}
                  onPress={() => {
                    const uri = resolveMediaUrl(v.url);
                    if (uri) void Linking.openURL(uri);
                  }}
                >
                  <Ionicons name="play-circle" size={20} color="#10B981" />
                  <Text style={styles.videoBtnText}>
                    {v.title || "Watch Walkthrough Video"}
                  </Text>
                  <Ionicons
                    name="open-outline"
                    size={16}
                    color={colors.slate300}
                    style={{ marginLeft: "auto" }}
                  />
                </Pressable>
              ))}
            </View>
          ) : null}

          {listing.agent ? (
            <Pressable
              style={styles.agentCard}
              disabled={!listing.agent.username}
              onPress={() => {
                if (listing.agent?.username) {
                  router.push(
                    `/(app)/portfolio/${listing.agent.username}` as Href
                  );
                }
              }}
            >
              <View style={styles.agentAvatar}>
                <Text style={styles.agentAvatarText}>
                  {listing.agent.name.charAt(0).toUpperCase()}
                </Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.agentLabel}>LISTED BY</Text>
                <Text style={styles.agentName}>{listing.agent.name}</Text>
                <View style={styles.agentEmailRow}>
                  <Ionicons name="mail-outline" size={13} color={colors.slate600} />
                  <Text style={styles.agentEmail}>{listing.agent.email}</Text>
                </View>
              </View>
              {listing.agent.username ? (
                <Ionicons name="chevron-forward" size={18} color={colors.slate400} />
              ) : null}
            </Pressable>
          ) : null}

          {/* Property Reviews */}
          <Text style={styles.heading}>Reviews ({reviews.length})</Text>
          <View style={styles.reviewFormCard}>
            <View style={styles.starsRow}>
              {[1, 2, 3, 4, 5].map((star) => (
                <Pressable key={star} onPress={() => setRatingInput(star)}>
                  <Ionicons
                    name={star <= ratingInput ? "star" : "star-outline"}
                    size={24}
                    color="#F59E0B"
                  />
                </Pressable>
              ))}
            </View>
            <TextInput
              style={styles.reviewInput}
              value={reviewComment}
              onChangeText={setReviewComment}
              placeholder="Share your feedback about this property..."
              placeholderTextColor={colors.slate400}
              multiline
            />
            <Pressable
              style={[styles.reviewBtn, submittingReview && styles.disabled]}
              onPress={() => void handleSubmitReview()}
              disabled={submittingReview}
            >
              <Text style={styles.reviewBtnText}>
                {submittingReview ? "Posting..." : "Post Review"}
              </Text>
            </Pressable>
          </View>

          {reviews.map((r) => (
            <View key={r.id} style={styles.reviewCard}>
              <View style={styles.reviewHeader}>
                <Text style={styles.reviewName}>{r.name}</Text>
                <Text style={styles.reviewStars}>{"★".repeat(r.rating)}</Text>
              </View>
              <Text style={styles.reviewText}>{r.comment}</Text>
            </View>
          ))}
        </View>
      </ScrollView>

      {/* Sticky Bottom Action Bar */}
      <View style={[styles.stickyBar, { paddingBottom: 12 + insets.bottom }]}>
        <Pressable
          style={[styles.stickySaveBtn, saved && styles.stickySaveBtnActive]}
          onPress={() => void handleToggleShortlist()}
          disabled={savingShortlist}
        >
          <Ionicons
            name={saved ? "heart" : "heart-outline"}
            size={21}
            color={saved ? "#E11D48" : colors.slate900}
          />
        </Pressable>

        <Pressable
          style={styles.stickyInquireBtn}
          onPress={() => setShowInquiryModal(true)}
        >
          <Ionicons name="chatbubble-ellipses" size={18} color={colors.white} />
          <Text style={styles.stickyInquireText}>Send Inquiry / Chat</Text>
        </Pressable>
      </View>

      {/* Quick Inquiry Modal */}
      <Modal
        visible={showInquiryModal}
        transparent
        animationType="slide"
        onRequestClose={() => setShowInquiryModal(false)}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === "ios" ? "padding" : undefined}
          style={styles.modalBackdrop}
        >
          <Pressable
            style={styles.modalBackdropTap}
            onPress={() => setShowInquiryModal(false)}
          />
          <View style={[styles.modalSheet, { paddingBottom: 28 + insets.bottom }]}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Send Inquiry</Text>
              <Pressable onPress={() => setShowInquiryModal(false)}>
                <Ionicons name="close" size={22} color={colors.slate600} />
              </Pressable>
            </View>
            <Text style={styles.modalSub} numberOfLines={1}>
              {listing.title}
            </Text>
            <TextInput
              style={styles.inquiryInput}
              value={inquiryMsg}
              onChangeText={setInquiryMsg}
              placeholder={`Hi, I'm interested in ${listing.title}...`}
              placeholderTextColor={colors.slate400}
              multiline
              autoFocus
            />
            <Pressable
              style={[styles.sendBtn, sendingInquiry && styles.disabled]}
              onPress={() => void handleSendInquiry()}
              disabled={sendingInquiry}
            >
              {sendingInquiry ? (
                <ActivityIndicator color={colors.white} />
              ) : (
                <>
                  <Ionicons name="send" size={16} color={colors.white} />
                  <Text style={styles.sendBtnText}>Send &amp; Open Chat</Text>
                </>
              )}
            </Pressable>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: "#F1F5F9" },
  container: { flex: 1 },
  content: { paddingBottom: 100 },
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 24,
    gap: 10,
  },
  error: { color: "#B91C1C", fontSize: 14, textAlign: "center" },
  heroWrap: { position: "relative", backgroundColor: "#E2E8F0" },
  heroImage: { width: SCREEN_WIDTH, height: 270, backgroundColor: "#E2E8F0" },
  heroFallback: {
    width: SCREEN_WIDTH,
    height: 210,
    backgroundColor: "#E2E8F0",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
  },
  fallbackText: { color: colors.slate600, fontSize: 13, fontWeight: "600" },
  heroActions: {
    position: "absolute",
    top: 14,
    right: 14,
    flexDirection: "row",
    gap: 8,
  },
  heroCircleBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: "rgba(255,255,255,0.92)",
    alignItems: "center",
    justifyContent: "center",
    elevation: 4,
    shadowColor: "#0F172A",
    shadowOpacity: 0.15,
    shadowRadius: 6,
  },
  photoCounter: {
    position: "absolute",
    bottom: 12,
    right: 14,
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    backgroundColor: "rgba(15,23,42,0.75)",
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
  },
  photoCounterText: { color: colors.white, fontSize: 11, fontWeight: "700" },
  section: { padding: 16 },
  badgeRow: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginBottom: 8 },
  badge: {
    fontSize: 11,
    fontWeight: "700",
    color: colors.emeraldText,
    backgroundColor: colors.emeraldSoft,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    overflow: "hidden",
  },
  tagBadge: {
    fontSize: 11,
    fontWeight: "700",
    color: "#1E3A8A",
    backgroundColor: "#DBEAFE",
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    overflow: "hidden",
  },
  price: { fontSize: 28, fontWeight: "800", color: colors.slate900 },
  title: { marginTop: 4, fontSize: 20, fontWeight: "700", color: colors.slate900 },
  addressRow: {
    marginTop: 6,
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
  },
  address: { flex: 1, fontSize: 13, color: colors.slate600 },
  feedbackPill: {
    marginTop: 12,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    alignSelf: "flex-start",
    backgroundColor: colors.emeraldSoft,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
  },
  feedbackText: { fontSize: 12, fontWeight: "700", color: colors.emeraldText },
  specsGrid: { flexDirection: "row", gap: 10, marginTop: 18 },
  specBox: {
    flex: 1,
    backgroundColor: colors.white,
    borderRadius: 16,
    paddingVertical: 14,
    paddingHorizontal: 10,
    alignItems: "center",
    gap: 3,
    shadowColor: "#0F172A",
    shadowOpacity: 0.04,
    shadowRadius: 6,
    elevation: 1,
  },
  specVal: { fontSize: 17, fontWeight: "800", color: colors.slate900 },
  specLbl: { fontSize: 11, color: colors.slate600, fontWeight: "500" },
  metaCard: {
    marginTop: 14,
    backgroundColor: colors.white,
    borderRadius: 16,
    padding: 14,
    gap: 8,
    shadowColor: "#0F172A",
    shadowOpacity: 0.04,
    shadowRadius: 6,
    elevation: 1,
  },
  metaRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  metaLine: { fontSize: 13, color: colors.slate900, fontWeight: "600" },
  locationCard: {
    marginTop: 14,
    backgroundColor: colors.white,
    borderRadius: 16,
    padding: 14,
    shadowColor: "#0F172A",
    shadowOpacity: 0.04,
    shadowRadius: 6,
    elevation: 1,
  },
  locationCardTop: { flexDirection: "row", alignItems: "flex-start", gap: 10 },
  locationIconBox: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: colors.emeraldSoft,
    alignItems: "center",
    justifyContent: "center",
  },
  locationCardLabel: {
    fontSize: 10,
    fontWeight: "700",
    color: colors.emeraldText,
    letterSpacing: 0.5,
  },
  locationCardAddr: {
    marginTop: 2,
    fontSize: 13,
    lineHeight: 19,
    color: colors.charcoal,
    fontWeight: "500",
  },
  locationBtnRow: { flexDirection: "row", gap: 8, marginTop: 12 },
  openMapBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    backgroundColor: colors.charcoal,
    borderRadius: 10,
    paddingVertical: 10,
  },
  openMapText: { color: colors.white, fontSize: 12.5, fontWeight: "700" },
  directionsBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    backgroundColor: colors.slate100,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 10,
    paddingVertical: 10,
  },
  directionsText: { color: colors.charcoal, fontSize: 12.5, fontWeight: "700" },
  heading: {
    marginTop: 22,
    marginBottom: 8,
    fontSize: 16,
    fontWeight: "700",
    color: colors.slate900,
  },
  description: { fontSize: 14.5, lineHeight: 23, color: "#475569" },
  readMoreBtn: { alignSelf: "flex-start", marginTop: 6 },
  readMoreText: { fontSize: 13, fontWeight: "700", color: colors.emerald },
  videoWrap: { marginTop: 6 },
  videoBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    backgroundColor: colors.navy,
    borderRadius: 14,
    paddingVertical: 13,
    paddingHorizontal: 14,
    marginBottom: 8,
  },
  videoBtnText: { color: colors.white, fontWeight: "700", fontSize: 13 },
  agentCard: {
    marginTop: 22,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    backgroundColor: colors.white,
    borderRadius: 16,
    padding: 14,
    shadowColor: "#0F172A",
    shadowOpacity: 0.04,
    shadowRadius: 6,
    elevation: 1,
  },
  agentAvatar: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: colors.navy,
    alignItems: "center",
    justifyContent: "center",
  },
  agentAvatarText: { fontSize: 20, fontWeight: "800", color: "#10B981" },
  agentLabel: { fontSize: 10, fontWeight: "700", color: colors.emeraldText },
  agentName: { marginTop: 2, fontSize: 16, fontWeight: "700", color: colors.slate900 },
  agentEmailRow: { marginTop: 2, flexDirection: "row", alignItems: "center", gap: 4 },
  agentEmail: { fontSize: 12, color: colors.slate600 },
  reviewFormCard: {
    backgroundColor: colors.white,
    borderRadius: 16,
    padding: 14,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: colors.border,
  },
  starsRow: { flexDirection: "row", gap: 6, marginBottom: 10 },
  reviewInput: {
    borderWidth: 1,
    borderColor: colors.slate300,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    minHeight: 62,
    fontSize: 13,
    color: colors.charcoal,
    backgroundColor: "#F8FAFC",
    textAlignVertical: "top",
    marginBottom: 10,
  },
  reviewBtn: {
    backgroundColor: colors.charcoal,
    borderRadius: 10,
    paddingVertical: 10,
    alignItems: "center",
  },
  reviewBtnText: { color: colors.white, fontSize: 13, fontWeight: "700" },
  reviewCard: {
    backgroundColor: colors.white,
    borderRadius: 14,
    padding: 12,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: colors.border,
  },
  reviewHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  reviewName: { fontSize: 13, fontWeight: "700", color: colors.charcoal },
  reviewStars: { fontSize: 12, color: "#D97706" },
  reviewText: { marginTop: 4, fontSize: 13, lineHeight: 19, color: "#475569" },
  stickyBar: {
    position: "absolute",
    bottom: 0,
    left: 0,
    right: 0,
    flexDirection: "row",
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: colors.white,
    borderTopWidth: 1,
    borderTopColor: "#E2E8F0",
    elevation: 10,
    shadowColor: "#0F172A",
    shadowOffset: { width: 0, height: -2 },
    shadowOpacity: 0.08,
    shadowRadius: 8,
  },
  stickySaveBtn: {
    width: 50,
    height: 48,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#CBD5E1",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.white,
  },
  stickySaveBtnActive: {
    borderColor: "#FECDD3",
    backgroundColor: "#FFF1F2",
  },
  stickyInquireBtn: {
    flex: 1,
    height: 48,
    flexDirection: "row",
    gap: 8,
    borderRadius: 12,
    backgroundColor: colors.emerald,
    alignItems: "center",
    justifyContent: "center",
  },
  stickyInquireText: { color: colors.white, fontSize: 15, fontWeight: "700" },
  modalBackdrop: {
    flex: 1,
    justifyContent: "flex-end",
    backgroundColor: "rgba(15,23,42,0.5)",
  },
  modalBackdropTap: { flex: 1 },
  modalSheet: {
    backgroundColor: colors.white,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 20,
    paddingBottom: 28,
  },
  modalHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  modalTitle: { fontSize: 19, fontWeight: "800", color: colors.slate900 },
  modalSub: { marginTop: 2, fontSize: 13, color: colors.slate600, marginBottom: 14 },
  inquiryInput: {
    borderWidth: 1,
    borderColor: colors.slate300,
    borderRadius: 14,
    padding: 12,
    minHeight: 96,
    fontSize: 14,
    color: colors.slate900,
    backgroundColor: "#F8FAFC",
    textAlignVertical: "top",
    marginBottom: 14,
  },
  sendBtn: {
    flexDirection: "row",
    gap: 8,
    backgroundColor: colors.emerald,
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: "center",
    justifyContent: "center",
  },
  disabled: { opacity: 0.65 },
  sendBtnText: { color: colors.white, fontSize: 15, fontWeight: "700" },
});
