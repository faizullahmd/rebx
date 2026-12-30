import { useCallback, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Image,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import {
  useFocusEffect,
  useLocalSearchParams,
  useRouter,
  type Href,
} from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  fetchDealDetail,
  respondToOffer,
  sendDealMessage,
  sendDealOffer,
  updateDealStage,
} from "@/api/deals";
import { useAuth } from "@/auth/AuthContext";
import type { DealDetail } from "@/types";
import { resolveMediaUrl } from "@/utils/media";
import { colors } from "@/theme/colors";

const DEAL_STAGES = [
  "NEW",
  "CONTACTED",
  "VIEWING_SCHEDULED",
  "OFFER_MADE",
  "NEGOTIATION",
  "UNDER_CONTRACT",
  "CLOSED_WON",
  "CLOSED_LOST",
];

function formatMsgTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString("en-IN", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });
}

function formatMsgDay(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export default function DealDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { user } = useAuth();
  const insets = useSafeAreaInsets();
  const [deal, setDeal] = useState<DealDetail | null>(null);
  const [text, setText] = useState("");
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [updatingStage, setUpdatingStage] = useState(false);
  const [showOfferModal, setShowOfferModal] = useState(false);
  const [offerAmount, setOfferAmount] = useState("");
  const [offerNote, setOfferNote] = useState("");
  const [sendingOffer, setSendingOffer] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    setError(null);
    try {
      const data = await fetchDealDetail(id);
      setDeal(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load deal.");
    } finally {
      setLoading(false);
    }
  }, [id]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load])
  );

  const canUpdateStage =
    Boolean(deal) &&
    (user?.role === "ADMIN" || deal?.agent.id === user?.id);

  // Closing a deal has lasting effects (listing marked sold, booking created), so confirm first.
  function requestStageChange(nextStage: string) {
    if (!deal || nextStage === deal.stage || updatingStage) return;
    if (nextStage !== "CLOSED_WON" && nextStage !== "CLOSED_LOST") {
      void handleStageChange(nextStage);
      return;
    }
    Alert.alert(
      nextStage === "CLOSED_WON" ? "Close as won?" : "Close as lost?",
      nextStage === "CLOSED_WON"
        ? "The listing will be marked sold and a booking created."
        : "This closes the deal.",
      [
        { text: "Cancel", style: "cancel" },
        { text: "Close deal", onPress: () => void handleStageChange(nextStage) },
      ]
    );
  }

  async function handleStageChange(nextStage: string) {
    if (!deal || nextStage === deal.stage || updatingStage) return;
    setUpdatingStage(true);
    setError(null);
    try {
      const res = await updateDealStage(deal.id, nextStage);
      setDeal((prev) =>
        prev
          ? {
              ...prev,
              stage: res.stage,
              messages: [...prev.messages, res.eventMessage],
            }
          : prev
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update stage.");
    } finally {
      setUpdatingStage(false);
    }
  }

  async function handleSend() {
    if (!deal || !text.trim() || sending) return;
    setSending(true);
    try {
      const msg = await sendDealMessage(deal.id, text.trim());
      setDeal((prev) =>
        prev ? { ...prev, messages: [...prev.messages, msg] } : prev
      );
      setText("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to send message.");
    } finally {
      setSending(false);
    }
  }

  async function handleSendOffer() {
    if (!deal || sendingOffer) return;
    const numeric = Number(offerAmount.replace(/,/g, "").trim());
    if (!Number.isFinite(numeric) || numeric <= 0) {
      setError("Please enter a valid offer amount.");
      return;
    }
    setSendingOffer(true);
    setError(null);
    try {
      const msg = await sendDealOffer(deal.id, numeric, offerNote.trim() || undefined);
      setDeal((prev) =>
        prev
          ? {
              ...prev,
              stage: msg.senderRole === "CUSTOMER" ? "OFFER_MADE" : "NEGOTIATION",
              offerAmount: numeric,
              // The server marks any earlier pending offer as countered.
              messages: [
                ...prev.messages.map((m) =>
                  m.offerStatus === "PENDING" ? { ...m, offerStatus: "COUNTERED" } : m
                ),
                msg,
              ],
            }
          : prev
      );
      setOfferAmount("");
      setOfferNote("");
      setShowOfferModal(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to send offer.");
    } finally {
      setSendingOffer(false);
    }
  }

  async function handleOfferDecision(
    messageId: number,
    decision: "ACCEPTED" | "REJECTED"
  ) {
    if (!deal) return;
    setError(null);
    try {
      const res = await respondToOffer(deal.id, messageId, decision);
      setDeal((prev) =>
        prev
          ? {
              ...prev,
              stage: res.nextStage,
              messages: prev.messages.map((m) =>
                m.id === messageId ? { ...m, offerStatus: res.offerStatus } : m
              ),
            }
          : prev
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not respond to offer.");
    }
  }

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" color={colors.emerald} />
      </View>
    );
  }

  if (error && !deal) {
    return (
      <View style={styles.center}>
        <Ionicons name="alert-circle-outline" size={38} color="#B91C1C" />
        <Text style={styles.error}>{error}</Text>
      </View>
    );
  }

  if (!deal) return null;

  const thumb = resolveMediaUrl(deal.listing.imageUrl);
  let lastDay = "";

  return (
    <KeyboardAvoidingView
      style={styles.flex}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
      keyboardVerticalOffset={90}
    >
      <ScrollView style={styles.container} contentContainerStyle={styles.content}>
        {error ? (
          <View style={styles.errorBanner}>
            <Text style={styles.errorBannerText}>{error}</Text>
          </View>
        ) : null}

        {/* Property Header Card */}
        <View style={styles.headerCard}>
          <View style={styles.headerTop}>
            {thumb ? (
              <Image source={{ uri: thumb }} style={styles.thumb} resizeMode="cover" />
            ) : (
              <View style={styles.thumbFallback}>
                <Ionicons name="home-outline" size={22} color={colors.slate400} />
              </View>
            )}
            <View style={{ flex: 1 }}>
              <Text style={styles.stage}>{deal.stage.replace(/_/g, " ")}</Text>
              <Text style={styles.title} numberOfLines={2}>
                {deal.listing.title}
              </Text>
              <Text style={styles.meta}>
                {deal.listing.city} · Agent: {deal.agent.name}
              </Text>
            </View>
          </View>

          {/* Agent Stage Pipeline Selector */}
          {canUpdateStage ? (
            <View style={styles.pipelineWrap}>
              <Text style={styles.pipelineLabel}>Update Stage</Text>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.pipelineRow}
              >
                {DEAL_STAGES.map((st) => {
                  const active = deal.stage === st;
                  return (
                    <Pressable
                      key={st}
                      disabled={updatingStage}
                      onPress={() => requestStageChange(st)}
                      style={[
                        styles.stageChip,
                        active && styles.stageChipActive,
                      ]}
                    >
                      <Text
                        style={[
                          styles.stageChipText,
                          active && styles.stageChipTextActive,
                        ]}
                      >
                        {st.replace(/_/g, " ")}
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>
            </View>
          ) : null}

          {deal.nextVisit ? (
            <View style={styles.visitInfoBox}>
              <Ionicons name="calendar" size={14} color="#6D28D9" />
              <Text style={styles.visitInfoText}>
                Visit ({deal.nextVisit.status}): {deal.nextVisit.date} at{" "}
                {deal.nextVisit.timeSlot}
              </Text>
            </View>
          ) : null}

          <Pressable
            style={styles.visitBtn}
            onPress={() =>
              router.push(`/(app)/site-visits?dealId=${deal.id}` as Href)
            }
          >
            <Ionicons name="calendar-outline" size={15} color={colors.white} />
            <Text style={styles.visitBtnText}>
              {deal.nextVisit ? "View Scheduled Visit" : "Schedule Site Visit"}
            </Text>
          </Pressable>
        </View>

        <Text style={styles.sectionTitle}>
          Messages ({deal.messages.length})
        </Text>

        {deal.messages.length === 0 ? (
          <View style={styles.emptyBox}>
            <Ionicons
              name="chatbubble-ellipses-outline"
              size={28}
              color={colors.slate400}
            />
            <Text style={styles.emptyMsg}>
              No messages yet. Say hello or send an offer.
            </Text>
          </View>
        ) : (
          deal.messages.map((m) => {
            const isMine = m.senderId === user?.id;
            const dayLabel = formatMsgDay(m.createdAt);
            const showDay = dayLabel && dayLabel !== lastDay;
            lastDay = dayLabel;

            if (m.type === "EVENT") {
              return (
                <View key={m.id}>
                  {showDay ? (
                    <View style={styles.dayPill}>
                      <Text style={styles.dayPillText}>{dayLabel}</Text>
                    </View>
                  ) : null}
                  <View style={styles.eventPill}>
                    <Text style={styles.eventPillText}>{m.text}</Text>
                  </View>
                </View>
              );
            }

            if (m.type === "OFFER") {
              const isPending = m.offerStatus === "PENDING";
              const canRespond = isPending && !isMine;
              return (
                <View key={m.id}>
                  {showDay ? (
                    <View style={styles.dayPill}>
                      <Text style={styles.dayPillText}>{dayLabel}</Text>
                    </View>
                  ) : null}
                  <View style={styles.offerCard}>
                    <View style={styles.offerTop}>
                      <Text style={styles.offerLabel}>FORMAL OFFER</Text>
                      <Text
                        style={[
                          styles.offerStatus,
                          m.offerStatus === "ACCEPTED" && styles.offerAccepted,
                          m.offerStatus === "REJECTED" && styles.offerRejected,
                        ]}
                      >
                        {m.offerStatus || "PENDING"}
                      </Text>
                    </View>
                    <Text style={styles.offerAmount}>
                      ₹{(m.amount ?? 0).toLocaleString("en-IN")}
                    </Text>
                    {m.text ? <Text style={styles.offerText}>{m.text}</Text> : null}
                    <Text style={styles.offerMeta}>
                      From {m.senderName} · {formatMsgTime(m.createdAt)}
                    </Text>

                    {canRespond ? (
                      <View style={styles.offerActions}>
                        <Pressable
                          style={styles.acceptBtn}
                          onPress={() => void handleOfferDecision(m.id, "ACCEPTED")}
                        >
                          <Text style={styles.acceptText}>Accept</Text>
                        </Pressable>
                        <Pressable
                          style={styles.rejectBtn}
                          onPress={() => void handleOfferDecision(m.id, "REJECTED")}
                        >
                          <Text style={styles.rejectText}>Reject</Text>
                        </Pressable>
                      </View>
                    ) : null}
                  </View>
                </View>
              );
            }

            return (
              <View key={m.id}>
                {showDay ? (
                  <View style={styles.dayPill}>
                    <Text style={styles.dayPillText}>{dayLabel}</Text>
                  </View>
                ) : null}
                <View
                  style={[
                    styles.bubble,
                    isMine ? styles.bubbleMine : styles.bubbleOther,
                  ]}
                >
                  <Text
                    style={[
                      styles.bubbleSender,
                      isMine && styles.bubbleSenderMine,
                    ]}
                  >
                    {m.senderName} · {m.senderRole}
                  </Text>
                  <Text
                    style={[styles.bubbleText, isMine && styles.bubbleTextMine]}
                  >
                    {m.text}
                  </Text>
                  <Text
                    style={[styles.bubbleTime, isMine && styles.bubbleTimeMine]}
                  >
                    {formatMsgTime(m.createdAt)}
                  </Text>
                </View>
              </View>
            );
          })
        )}
      </ScrollView>

      {/* Modern Composer with Offer Button */}
      <View style={[styles.composer, { paddingBottom: 10 + insets.bottom }]}>
        <Pressable
          style={styles.offerBtn}
          onPress={() => setShowOfferModal(true)}
        >
          <Text style={styles.offerBtnText}>₹</Text>
        </Pressable>
        <TextInput
          style={styles.input}
          value={text}
          onChangeText={setText}
          placeholder="Type a message..."
          placeholderTextColor={colors.slate400}
          multiline
        />
        <Pressable
          style={[
            styles.sendBtn,
            (sending || !text.trim()) && styles.disabled,
          ]}
          onPress={() => void handleSend()}
          disabled={sending || !text.trim()}
        >
          <Ionicons name="send" size={18} color={colors.white} />
        </Pressable>
      </View>

      {/* Send Offer Modal */}
      <Modal
        visible={showOfferModal}
        transparent
        animationType="slide"
        onRequestClose={() => setShowOfferModal(false)}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === "ios" ? "padding" : undefined}
          style={styles.modalBackdrop}
        >
          <Pressable
            style={styles.modalTap}
            onPress={() => setShowOfferModal(false)}
          />
          <View style={[styles.modalSheet, { paddingBottom: 28 + insets.bottom }]}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Send Formal Offer</Text>
              <Pressable onPress={() => setShowOfferModal(false)}>
                <Ionicons name="close" size={22} color={colors.slate600} />
              </Pressable>
            </View>
            <Text style={styles.modalLabel}>Offer Amount (INR)</Text>
            <TextInput
              style={styles.modalInput}
              value={offerAmount}
              onChangeText={setOfferAmount}
              keyboardType="numeric"
              placeholder="e.g. 12000000"
              placeholderTextColor={colors.slate400}
            />
            <Text style={styles.modalLabel}>Note (optional)</Text>
            <TextInput
              style={styles.modalInput}
              value={offerNote}
              onChangeText={setOfferNote}
              placeholder="Terms, timeline, or comments..."
              placeholderTextColor={colors.slate400}
            />
            <Pressable
              style={[styles.modalSubmit, sendingOffer && styles.disabled]}
              onPress={() => void handleSendOffer()}
              disabled={sendingOffer}
            >
              <Text style={styles.modalSubmitText}>
                {sendingOffer ? "Sending..." : "Send Offer"}
              </Text>
            </Pressable>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.surface },
  container: { flex: 1 },
  content: { padding: 14, paddingBottom: 24 },
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 24,
    gap: 8,
  },
  error: { color: "#B91C1C" },
  errorBanner: {
    backgroundColor: "#FEF2F2",
    borderColor: "#FECACA",
    borderWidth: 1,
    borderRadius: 10,
    padding: 10,
    marginBottom: 10,
  },
  errorBannerText: { color: "#B91C1C", fontSize: 12 },
  headerCard: {
    backgroundColor: colors.white,
    borderRadius: 18,
    padding: 14,
    borderWidth: 1,
    borderColor: colors.border,
    shadowColor: "#0F172A",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 8,
    elevation: 2,
    marginBottom: 16,
  },
  headerTop: { flexDirection: "row", gap: 12, alignItems: "center" },
  thumb: { width: 60, height: 60, borderRadius: 14, backgroundColor: "#E2E8F0" },
  thumbFallback: {
    width: 60,
    height: 60,
    borderRadius: 14,
    backgroundColor: colors.slate100,
    alignItems: "center",
    justifyContent: "center",
  },
  stage: {
    alignSelf: "flex-start",
    fontSize: 10,
    fontWeight: "700",
    color: colors.emeraldText,
    backgroundColor: colors.emeraldSoft,
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 999,
    overflow: "hidden",
  },
  title: { marginTop: 4, fontSize: 16, fontWeight: "700", color: colors.charcoal },
  meta: { marginTop: 2, fontSize: 12, color: colors.slate600 },
  pipelineWrap: { marginTop: 12, borderTopWidth: 1, borderTopColor: "#F1F5F9", paddingTop: 10 },
  pipelineLabel: { fontSize: 11, fontWeight: "700", color: colors.slate600, marginBottom: 6 },
  pipelineRow: { gap: 6 },
  stageChip: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5,
    backgroundColor: "#F8FAFC",
  },
  stageChipActive: { backgroundColor: colors.charcoal, borderColor: colors.charcoal },
  stageChipText: { fontSize: 10, fontWeight: "700", color: colors.slate600 },
  stageChipTextActive: { color: colors.white },
  visitInfoBox: {
    marginTop: 12,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: "#F3E8FF",
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  visitInfoText: { fontSize: 12, fontWeight: "700", color: "#6D28D9" },
  visitBtn: {
    marginTop: 10,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 7,
    backgroundColor: colors.charcoal,
    paddingVertical: 10,
    borderRadius: 12,
  },
  visitBtnText: { color: colors.white, fontSize: 13, fontWeight: "700" },
  sectionTitle: { fontSize: 13, fontWeight: "700", color: colors.slate600, marginBottom: 10 },
  emptyBox: { alignItems: "center", padding: 20, gap: 6 },
  emptyMsg: { fontSize: 13, color: colors.slate600, textAlign: "center" },
  dayPill: {
    alignSelf: "center",
    backgroundColor: "#E2E8F0",
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: 999,
    marginVertical: 8,
  },
  dayPillText: { fontSize: 10, fontWeight: "700", color: colors.slate600 },
  eventPill: {
    alignSelf: "center",
    backgroundColor: "#F1F5F9",
    borderWidth: 1,
    borderColor: "#E2E8F0",
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 999,
    marginBottom: 8,
  },
  eventPillText: { fontSize: 11, fontWeight: "600", color: colors.slate600 },
  offerCard: {
    backgroundColor: colors.white,
    borderRadius: 16,
    padding: 14,
    borderWidth: 1.5,
    borderColor: "#A7F3D0",
    marginBottom: 10,
  },
  offerTop: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  offerLabel: { fontSize: 10, fontWeight: "800", color: colors.emeraldText },
  offerStatus: {
    fontSize: 10,
    fontWeight: "700",
    color: "#92400E",
    backgroundColor: "#FEF3C7",
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
    overflow: "hidden",
  },
  offerAccepted: { color: "#047857", backgroundColor: "#ECFDF5" },
  offerRejected: { color: "#991B1B", backgroundColor: "#FEE2E2" },
  offerAmount: { marginTop: 4, fontSize: 22, fontWeight: "800", color: colors.charcoal },
  offerText: { marginTop: 3, fontSize: 13, color: "#475569" },
  offerMeta: { marginTop: 5, fontSize: 11, color: colors.slate400 },
  offerActions: { flexDirection: "row", gap: 8, marginTop: 10 },
  acceptBtn: {
    flex: 1,
    backgroundColor: colors.emerald,
    borderRadius: 10,
    paddingVertical: 9,
    alignItems: "center",
  },
  acceptText: { color: colors.white, fontWeight: "700", fontSize: 13 },
  rejectBtn: {
    flex: 1,
    backgroundColor: "#FEF2F2",
    borderRadius: 10,
    paddingVertical: 9,
    alignItems: "center",
  },
  rejectText: { color: "#B91C1C", fontWeight: "700", fontSize: 13 },
  bubble: {
    maxWidth: "82%",
    borderRadius: 16,
    paddingHorizontal: 13,
    paddingVertical: 9,
    marginBottom: 8,
  },
  bubbleMine: {
    alignSelf: "flex-end",
    backgroundColor: colors.emerald,
    borderBottomRightRadius: 4,
  },
  bubbleOther: {
    alignSelf: "flex-start",
    backgroundColor: colors.white,
    borderWidth: 1,
    borderColor: colors.border,
    borderBottomLeftRadius: 4,
  },
  bubbleSender: { fontSize: 10, fontWeight: "700", color: colors.slate600, marginBottom: 2 },
  bubbleSenderMine: { color: "#D1FAE5" },
  bubbleText: { fontSize: 14.5, lineHeight: 20, color: colors.charcoal },
  bubbleTextMine: { color: colors.white },
  bubbleTime: { marginTop: 4, fontSize: 10, color: colors.slate400, alignSelf: "flex-end" },
  bubbleTimeMine: { color: "#A7F3D0" },
  composer: {
    flexDirection: "row",
    alignItems: "flex-end",
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    backgroundColor: colors.white,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  offerBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: colors.emeraldSoft,
    borderWidth: 1,
    borderColor: "#A7F3D0",
    alignItems: "center",
    justifyContent: "center",
  },
  offerBtnText: { fontSize: 17, fontWeight: "800", color: colors.emeraldText },
  input: {
    flex: 1,
    backgroundColor: colors.slate100,
    borderRadius: 22,
    paddingHorizontal: 16,
    paddingVertical: 10,
    maxHeight: 100,
    fontSize: 14,
    color: colors.charcoal,
  },
  sendBtn: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: colors.emerald,
    alignItems: "center",
    justifyContent: "center",
  },
  disabled: { opacity: 0.45 },
  modalBackdrop: {
    flex: 1,
    justifyContent: "flex-end",
    backgroundColor: "rgba(15,23,42,0.5)",
  },
  modalTap: { flex: 1 },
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
    marginBottom: 12,
  },
  modalTitle: { fontSize: 18, fontWeight: "800", color: colors.charcoal },
  modalLabel: { fontSize: 12, fontWeight: "700", color: colors.slate600, marginBottom: 6 },
  modalInput: {
    borderWidth: 1,
    borderColor: colors.slate300,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    color: colors.charcoal,
    backgroundColor: "#F8FAFC",
    marginBottom: 12,
  },
  modalSubmit: {
    marginTop: 4,
    backgroundColor: colors.emerald,
    borderRadius: 12,
    paddingVertical: 13,
    alignItems: "center",
  },
  modalSubmitText: { color: colors.white, fontSize: 15, fontWeight: "700" },
});
