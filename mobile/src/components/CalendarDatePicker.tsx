import { useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { colors } from "@/theme/colors";

const WEEKDAYS = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];
const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

function toIsoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export default function CalendarDatePicker({
  value,
  onChange,
}: {
  value: string;
  onChange: (isoDate: string) => void;
}) {
  const todayStr = useMemo(() => toIsoDate(new Date()), []);
  const tomorrowStr = useMemo(
    () => toIsoDate(new Date(Date.now() + 86_400_000)),
    []
  );

  const initialYear = Number(value.slice(0, 4)) || new Date().getFullYear();
  const initialMonth = (Number(value.slice(5, 7)) || new Date().getMonth() + 1) - 1;

  const [viewYear, setViewYear] = useState(initialYear);
  const [viewMonth, setViewMonth] = useState(initialMonth);

  const cells = useMemo(() => {
    const firstDayOfMonth = new Date(viewYear, viewMonth, 1).getDay();
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
    const list: Array<{ day: number | null; iso: string | null }> = [];
    for (let i = 0; i < firstDayOfMonth; i++) {
      list.push({ day: null, iso: null });
    }
    for (let day = 1; day <= daysInMonth; day++) {
      const iso = `${viewYear}-${String(viewMonth + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
      list.push({ day, iso });
    }
    return list;
  }, [viewYear, viewMonth]);

  function prevMonth() {
    if (viewMonth === 0) {
      setViewYear((y) => y - 1);
      setViewMonth(11);
    } else {
      setViewMonth((m) => m - 1);
    }
  }

  function nextMonth() {
    if (viewMonth === 11) {
      setViewYear((y) => y + 1);
      setViewMonth(0);
    } else {
      setViewMonth((m) => m + 1);
    }
  }

  function selectQuick(iso: string) {
    setViewYear(Number(iso.slice(0, 4)));
    setViewMonth(Number(iso.slice(5, 7)) - 1);
    onChange(iso);
  }

  return (
    <View style={styles.wrap}>
      <View style={styles.quickRow}>
        <Pressable
          style={[styles.quickBtn, value === todayStr && styles.quickBtnActive]}
          onPress={() => selectQuick(todayStr)}
        >
          <Text style={[styles.quickText, value === todayStr && styles.quickTextActive]}>
            Today
          </Text>
        </Pressable>
        <Pressable
          style={[styles.quickBtn, value === tomorrowStr && styles.quickBtnActive]}
          onPress={() => selectQuick(tomorrowStr)}
        >
          <Text style={[styles.quickText, value === tomorrowStr && styles.quickTextActive]}>
            Tomorrow
          </Text>
        </Pressable>
        <View style={styles.selectedPill}>
          <Text style={styles.selectedPillText}>Selected: {value}</Text>
        </View>
      </View>

      <View style={styles.monthHeader}>
        <Pressable style={styles.navBtn} onPress={prevMonth}>
          <Text style={styles.navText}>‹</Text>
        </Pressable>
        <Text style={styles.monthLabel}>
          {MONTHS[viewMonth]} {viewYear}
        </Text>
        <Pressable style={styles.navBtn} onPress={nextMonth}>
          <Text style={styles.navText}>›</Text>
        </Pressable>
      </View>

      <View style={styles.weekRow}>
        {WEEKDAYS.map((wd) => (
          <Text key={wd} style={styles.weekDay}>
            {wd}
          </Text>
        ))}
      </View>

      <View style={styles.grid}>
        {cells.map((cell, idx) => {
          if (!cell.day || !cell.iso) {
            return <View key={`empty-${idx}`} style={styles.dayCell} />;
          }
          const isPast = cell.iso < todayStr;
          const isSelected = cell.iso === value;
          const isToday = cell.iso === todayStr;

          return (
            <Pressable
              key={cell.iso}
              disabled={isPast}
              onPress={() => onChange(cell.iso!)}
              style={[
                styles.dayCell,
                isToday && !isSelected && styles.dayToday,
                isSelected && styles.daySelected,
              ]}
            >
              <Text
                style={[
                  styles.dayText,
                  isPast && styles.dayPastText,
                  isToday && !isSelected && styles.dayTodayText,
                  isSelected && styles.daySelectedText,
                ]}
              >
                {cell.day}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    borderWidth: 1,
    borderColor: "#E2E8F0",
    borderRadius: 12,
    padding: 10,
    backgroundColor: "#F8FAFC",
    marginBottom: 12,
  },
  quickRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginBottom: 10,
    flexWrap: "wrap",
  },
  quickBtn: {
    borderWidth: 1,
    borderColor: colors.slate300,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 5,
    backgroundColor: colors.white,
  },
  quickBtnActive: {
    backgroundColor: colors.emeraldSoft,
    borderColor: colors.emerald,
  },
  quickText: { fontSize: 11, fontWeight: "600", color: colors.slate600 },
  quickTextActive: { color: colors.emeraldText },
  selectedPill: {
    marginLeft: "auto",
    backgroundColor: colors.navy,
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  selectedPillText: { fontSize: 10, fontWeight: "700", color: colors.white },
  monthHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 8,
  },
  navBtn: {
    width: 30,
    height: 30,
    borderRadius: 8,
    backgroundColor: colors.white,
    borderWidth: 1,
    borderColor: "#E2E8F0",
    alignItems: "center",
    justifyContent: "center",
  },
  navText: { fontSize: 18, fontWeight: "700", color: colors.slate900 },
  monthLabel: { fontSize: 14, fontWeight: "700", color: colors.slate900 },
  weekRow: { flexDirection: "row", marginBottom: 4 },
  weekDay: {
    width: "14.28%",
    textAlign: "center",
    fontSize: 11,
    fontWeight: "600",
    color: colors.slate400,
  },
  grid: { flexDirection: "row", flexWrap: "wrap" },
  dayCell: {
    width: "14.28%",
    height: 34,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 8,
  },
  dayToday: {
    borderWidth: 1,
    borderColor: colors.emerald,
  },
  daySelected: {
    backgroundColor: colors.emerald,
  },
  dayText: { fontSize: 13, fontWeight: "600", color: colors.slate900 },
  dayPastText: { color: "#CBD5E1" },
  dayTodayText: { color: colors.emeraldText },
  daySelectedText: { color: colors.white, fontWeight: "800" },
});
