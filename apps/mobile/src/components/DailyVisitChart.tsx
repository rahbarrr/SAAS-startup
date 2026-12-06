import { useState } from "react";
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { createThemedStyles } from "../theme";

const weekday = new Intl.DateTimeFormat(undefined, { weekday: "short", timeZone: "UTC" });

export function DailyVisitChart({ days }: { days: { date: string; count: number }[] }) {
  const { styles, theme } = useStyles();
  const [selection, setSelection] = useState<string | null>(null);
  const { width, fontScale } = useWindowDimensions();
  const selected = days.find((day) => day.date === selection) ?? days.at(-1);
  if (!selected) return null;
  const maximum = Math.max(1, ...days.map((day) => day.count));
  const asList = width / fontScale < 360;
  return (
    <View style={styles.section}>
      <View style={styles.headingRow}>
        <Text style={styles.heading} accessibilityRole="header">
          Completed visits
        </Text>
        <Text style={styles.caption}>Daily total · UTC</Text>
      </View>
      <View style={asList ? styles.list : styles.chart}>
        {days.map((day) => {
          const active = day.date === selected.date;
          const label = weekday.format(new Date(day.date + "T00:00:00Z"));
          return (
            <Pressable
              key={day.date}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              accessibilityLabel={day.date + ", " + day.count + " completed visits"}
              onPress={() => setSelection(day.date)}
              style={asList ? styles.listRow : styles.column}
            >
              <Text style={styles.value}>{day.count}</Text>
              {!asList && (
                <View
                  style={[
                    styles.bar,
                    {
                      height: Math.max(2, Math.round((day.count / maximum) * 62)),
                      backgroundColor: active
                        ? theme.colors.primary
                        : theme.colors.borderStrong,
                    },
                  ]}
                />
              )}
              <Text style={styles.caption}>{label}</Text>
            </Pressable>
          );
        })}
      </View>
      <Text style={styles.caption} accessibilityLiveRegion="polite">
        {selected.date} · {selected.count} completed visits
      </Text>
    </View>
  );
}
const useStyles = createThemedStyles((theme) =>
  StyleSheet.create({
    section: { gap: 9, paddingVertical: 10 },
    headingRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      flexWrap: "wrap",
      gap: 6,
    },
    heading: { color: theme.colors.textPrimary, fontSize: 17, fontWeight: "700" },
    caption: { color: theme.colors.textSecondary, fontSize: 12 },
    value: { color: theme.colors.textPrimary, fontSize: 13, fontWeight: "700" },
    chart: {
      flexDirection: "row",
      alignItems: "stretch",
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderColor: theme.colors.borderStrong,
    },
    column: {
      flex: 1,
      minHeight: 105,
      alignItems: "center",
      justifyContent: "flex-end",
      paddingVertical: 4,
      gap: 3,
    },
    list: { gap: 2 },
    listRow: {
      minHeight: 48,
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderColor: theme.colors.borderSubtle,
    },
    bar: { width: "66%", maxWidth: 40, borderTopLeftRadius: 3, borderTopRightRadius: 3 },
  })
);
