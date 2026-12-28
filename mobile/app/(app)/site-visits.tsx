import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useLocalSearchParams } from "expo-router";
import {
  fetchSiteVisits,
  scheduleSiteVisit,
  updateSiteVisitStatus,
} from "@/api/siteVisits";
import { useAuth } from "@/auth/AuthContext";
import CalendarDatePicker from "@/components/CalendarDatePicker";
import type { SiteVisitItem } from "@/types";
import { colors } from "@/theme/colors";

// Must match SITE_VISIT_TIME_SLOTS in the web app (src/lib/validation/site-visit.ts);
// the server rejects anything else, and slot clashes are detected by exact text.
const SLOTS = [
  "09:00 AM - 10:00 AM",
  "10:00 AM - 11:00 AM",
  "11:00 AM - 12:00 PM",
  "12:00 PM - 01:00 PM",
  "02:00 PM - 03:00 PM",
  "03:00 PM - 04:00 PM",
  "04:00 PM - 05:00 PM",
  "05:00 PM - 06:00 PM",
];

function getTodayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export default function SiteVisitsScreen() {
  const { dealId } = useLocalSearchParams<{ dealId?: string }>();
  const { user } = useAuth();
  const targetDealId = dealId ? Number(dealId) : null;

  const [visits, setVisits] = useState<SiteVisitItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [date, setDate] = useState(() => {
    const tomorrow = new Date(Date.now() + 86_400_000);
    const y = tomorrow.getFullYear();
    const m = String(tomorrow.getMonth() + 1).padStart(2, "0");
    const d = String(tomorrow.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  });
  const [timeSlot, setTimeSlot] = useState(SLOTS[0]);
  const [notes, setNotes] = useState("");
  const [showCalendar, setShowCalendar] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [justScheduled, setJustScheduled] = useState(false);
  const [banner, setBanner] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setError(null);
    try {
      const data = await fetchSiteVisits();
      setVisits(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load site visits.");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const todayStr = useMemo(() => getTodayIso(), []);

  const upcomingVisits = useMemo(
    () =>
      visits
        .filter((v) => v.date >= todayStr && v.status !== "CANCELLED")
        .sort(
          (a, b) =>
            a.date.localeCompare(b.date) || a.timeSlot.localeCompare(b.timeSlot)
        ),
    [visits, todayStr]
  );

  const pastVisits = useMemo(
    () =>
      visits
        .filter((v) => v.date < todayStr || v.status === "CANCELLED")
        .sort((a, b) => b.date.localeCompare(a.date)),
    [visits, todayStr]
  );

  const activeVisitForDeal = useMemo(() => {
    if (!targetDealId) return null;
    return (
      visits.find(
        (v) =>
          v.dealId === targetDealId &&
          (v.status === "PENDING" || v.status === "CONFIRMED")
      ) ?? null
    );
  }, [visits, targetDealId]);

  async function handleSchedule() {
    if (!targetDealId || submitting) return;
    setSubmitting(true);
    setError(null);
    setBanner(null);
    try {
      await scheduleSiteVisit({
        dealId: targetDealId,
        date: date.trim(),
        timeSlot,
        visitType: "IN_PERSON",
        notes: notes.trim() || undefined,
      });
      setJustScheduled(true);
      setBanner(`Site visit requested for ${date} at ${timeSlot}!`);
      setNotes("");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not schedule visit.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleStatusAction(
    visitId: number,
    nextStatus: "CONFIRMED" | "CANCELLED"
  ) {
    setError(null);
    setBanner(null);
    try {
      await updateSiteVisitStatus(visitId, nextStatus);
      setBanner(`Site visit ${nextStatus.toLowerCase()}.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update visit.");
    }
  }

  function renderVisitCard(v: SiteVisitItem, isPast = false) {
    const isCancelled = v.status === "CANCELLED";
    const isPending = v.status === "PENDING";
    const isConfirmed = v.status === "CONFIRMED";
    const canConfirm =
      isPending && (user?.role === "ADMIN" || v.agent.id === user?.id);
    const canCancel =
      !isPast &&
      (isPending || isConfirmed) &&
      (user?.role === "ADMIN" ||
        v.agent.id === user?.id ||
        v.customer.id === user?.id);

    return (
      <View
        key={v.id}
        style={[styles.card, isPast && styles.cardPast]}
      >
        <View style={styles.cardTopRow}>
          <Text
            style={[
              styles.status,
              isCancelled && styles.statusCancelled,
              isPending && styles.statusPending,
            ]}
          >
            {v.status}
          </Text>
          <Text style={styles.dealRef}>Deal #{v.dealId}</Text>
        </View>
        <Text style={styles.title}>{v.listing.title}</Text>
        <Text style={styles.meta}>
          {v.date} · {v.timeSlot} · {v.visitType.replace("_", " ")}
        </Text>
        <Text style={styles.meta}>
          Agent: {v.agent.name} · {v.listing.city}
        </Text>
        {v.notes ? <Text style={styles.notes}>{v.notes}</Text> : null}
        {(canConfirm || canCancel) ? (
          <View style={styles.actionRow}>
            {canConfirm ? (
              <Pressable
                style={styles.confirmBtn}
                onPress={() => void handleStatusAction(v.id, "CONFIRMED")}
              >
                <Text style={styles.confirmBtnText}>Confirm</Text>
              </Pressable>
            ) : null}
            {canCancel ? (
              <Pressable
                style={styles.cancelBtn}
                onPress={() => void handleStatusAction(v.id, "CANCELLED")}
              >
                <Text style={styles.cancelBtnText}>Cancel</Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}
      </View>
    );
  }

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.content}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => void load(true)}
          tintColor={colors.emerald}
        />
      }
    >
      {error ? (
        <View style={styles.errorBox}>
          <Text style={styles.errorText}>{error}</Text>
        </View>
      ) : null}

      {banner ? (
        <View style={styles.okBox}>
          <Text style={styles.okText}>{banner}</Text>
        </View>
      ) : null}

      {targetDealId && !loading ? (
        activeVisitForDeal || justScheduled ? (
          <View style={styles.scheduledNotice}>
            <Text style={styles.scheduledTitle}>
              Site Visit Already Scheduled
            </Text>
            {activeVisitForDeal ? (
              <Text style={styles.scheduledSub}>
                Deal #{targetDealId} has a {activeVisitForDeal.status} visit on{" "}
                {activeVisitForDeal.date} at {activeVisitForDeal.timeSlot}.
              </Text>
            ) : (
              <Text style={styles.scheduledSub}>
                Your request for Deal #{targetDealId} has been saved and added
                to your deal chat.
              </Text>
            )}
          </View>
        ) : (
          <View style={styles.formCard}>
            <Text style={styles.formTitle}>
              Schedule Site Visit (Deal #{targetDealId})
            </Text>
            <Text style={styles.label}>Date (YYYY-MM-DD)</Text>
            <Pressable
              style={styles.dateField}
              onPress={() => setShowCalendar(true)}
            >
              <Text style={styles.dateFieldText}>{date}</Text>
              <Text style={styles.calendarIcon}>📅</Text>
            </Pressable>

            <Modal
              visible={showCalendar}
              transparent
              animationType="fade"
              onRequestClose={() => setShowCalendar(false)}
            >
              <Pressable
                style={styles.modalBackdrop}
                onPress={() => setShowCalendar(false)}
              >
                <Pressable
                  style={styles.modalCard}
                  onPress={(e) => e.stopPropagation()}
                >
                  <View style={styles.modalHeader}>
                    <Text style={styles.modalTitle}>Select Visit Date</Text>
                    <Pressable onPress={() => setShowCalendar(false)}>
                      <Text style={styles.modalClose}>Close</Text>
                    </Pressable>
                  </View>
                  <CalendarDatePicker
                    value={date}
                    onChange={(selectedIso) => {
                      setDate(selectedIso);
                      setShowCalendar(false);
                    }}
                  />
                </Pressable>
              </Pressable>
            </Modal>

            <Text style={styles.label}>Preferred Time Slot</Text>
            <View style={styles.slotsRow}>
              {SLOTS.map((slot) => {
                const active = slot === timeSlot;
                return (
                  <Pressable
                    key={slot}
                    style={[styles.slotChip, active && styles.slotChipActive]}
                    onPress={() => setTimeSlot(slot)}
                  >
                    <Text style={[styles.slotText, active && styles.slotTextActive]}>
                      {slot}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <Text style={styles.label}>Notes (optional)</Text>
            <TextInput
              style={styles.input}
              value={notes}
              onChangeText={setNotes}
              placeholder="Any specific questions or requests..."
              placeholderTextColor={colors.slate400}
            />

            <Pressable
              style={[styles.submitBtn, submitting && styles.disabled]}
              onPress={() => void handleSchedule()}
              disabled={submitting}
            >
              <Text style={styles.submitText}>
                {submitting ? "Scheduling..." : "Request Site Visit"}
              </Text>
            </Pressable>
          </View>
        )
      ) : null}

      {loading ? (
        <ActivityIndicator size="large" color={colors.emerald} />
      ) : (
        <>
          <Text style={styles.sectionTitle}>
            Upcoming Visits ({upcomingVisits.length})
          </Text>
          {upcomingVisits.length === 0 ? (
            <Text style={styles.empty}>No upcoming site visits.</Text>
          ) : (
            upcomingVisits.map((v) => renderVisitCard(v, false))
          )}

          {pastVisits.length > 0 ? (
            <>
              <Text style={[styles.sectionTitle, styles.pastHeading]}>
                Past &amp; Cancelled ({pastVisits.length})
              </Text>
              {pastVisits.map((v) => renderVisitCard(v, true))}
            </>
          ) : null}
        </>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#F8FAFC" },
  content: { padding: 14, paddingBottom: 32 },
  errorBox: {
    backgroundColor: "#FEF2F2",
    borderColor: "#FECACA",
    borderWidth: 1,
    borderRadius: 10,
    padding: 10,
    marginBottom: 12,
  },
  errorText: { color: "#B91C1C", fontSize: 13 },
  okBox: {
    backgroundColor: colors.emeraldSoft,
    borderColor: "#A7F3D0",
    borderWidth: 1,
    borderRadius: 10,
    padding: 10,
    marginBottom: 12,
  },
  okText: { color: colors.emeraldText, fontSize: 13, fontWeight: "600" },
  scheduledNotice: {
    backgroundColor: colors.emeraldSoft,
    borderColor: "#A7F3D0",
    borderWidth: 1,
    borderRadius: 14,
    padding: 15,
    marginBottom: 18,
  },
  scheduledTitle: { fontSize: 15, fontWeight: "700", color: colors.emeraldText },
  scheduledSub: { marginTop: 4, fontSize: 13, color: "#065F46", lineHeight: 19 },
  formCard: {
    backgroundColor: colors.white,
    borderRadius: 16,
    padding: 15,
    borderWidth: 1,
    borderColor: "#E2E8F0",
    marginBottom: 18,
  },
  formTitle: { fontSize: 16, fontWeight: "700", color: colors.slate900, marginBottom: 12 },
  label: { fontSize: 12, fontWeight: "600", color: colors.slate600, marginBottom: 6 },
  dateField: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderWidth: 1,
    borderColor: colors.slate300,
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 11,
    backgroundColor: "#F8FAFC",
    marginBottom: 12,
  },
  dateFieldText: {
    fontSize: 15,
    fontWeight: "600",
    color: colors.slate900,
  },
  calendarIcon: {
    fontSize: 18,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(15, 23, 42, 0.55)",
    justifyContent: "center",
    padding: 20,
  },
  modalCard: {
    backgroundColor: colors.white,
    borderRadius: 18,
    padding: 16,
  },
  modalHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 10,
  },
  modalTitle: {
    fontSize: 16,
    fontWeight: "700",
    color: colors.slate900,
  },
  modalClose: {
    fontSize: 13,
    fontWeight: "700",
    color: colors.emerald,
  },
  input: {
    borderWidth: 1,
    borderColor: colors.slate300,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    color: colors.slate900,
    backgroundColor: "#F8FAFC",
    marginBottom: 12,
  },
  slotsRow: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginBottom: 12 },
  slotChip: {
    borderWidth: 1,
    borderColor: colors.slate300,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
    backgroundColor: "#F8FAFC",
  },
  slotChipActive: { backgroundColor: colors.emeraldSoft, borderColor: colors.emerald },
  slotText: { fontSize: 12, fontWeight: "600", color: colors.slate600 },
  slotTextActive: { color: colors.emeraldText },
  submitBtn: {
    backgroundColor: colors.emerald,
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: "center",
  },
  disabled: { opacity: 0.6 },
  submitText: { color: colors.white, fontWeight: "700", fontSize: 14 },
  sectionTitle: { fontSize: 15, fontWeight: "700", color: colors.slate900, marginBottom: 10 },
  pastHeading: { marginTop: 14, color: colors.slate600 },
  empty: { color: colors.slate600, fontSize: 13, marginBottom: 12 },
  card: {
    backgroundColor: colors.white,
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: "#E2E8F0",
    marginBottom: 10,
  },
  cardPast: { opacity: 0.72 },
  cardTopRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  status: {
    fontSize: 10,
    fontWeight: "700",
    color: colors.emeraldText,
    backgroundColor: colors.emeraldSoft,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    overflow: "hidden",
  },
  statusPending: { color: "#92400E", backgroundColor: "#FEF3C7" },
  statusCancelled: { color: "#991B1B", backgroundColor: "#FEE2E2" },
  dealRef: { fontSize: 11, color: colors.slate400, fontWeight: "600" },
  title: { marginTop: 6, fontSize: 15, fontWeight: "700", color: colors.slate900 },
  meta: { marginTop: 2, fontSize: 12, color: colors.slate600 },
  notes: { marginTop: 6, fontSize: 12, color: "#475569", fontStyle: "italic" },
  actionRow: { flexDirection: "row", gap: 8, marginTop: 10 },
  confirmBtn: {
    flex: 1,
    backgroundColor: colors.emerald,
    borderRadius: 9,
    paddingVertical: 8,
    alignItems: "center",
  },
  confirmBtnText: { color: colors.white, fontSize: 12, fontWeight: "700" },
  cancelBtn: {
    flex: 1,
    backgroundColor: "#FEF2F2",
    borderRadius: 9,
    paddingVertical: 8,
    alignItems: "center",
  },
  cancelBtnText: { color: "#B91C1C", fontSize: 12, fontWeight: "700" },
});
