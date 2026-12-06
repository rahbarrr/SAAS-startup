import { useState } from "react";
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { createThemedStyles } from "../theme";

const plotHeight = 64;
const captionLineHeight = 16;
const captionGap = 3;

const weekday = new Intl.DateTimeFormat(undefined, { weekday: "short", timeZone: "UTC" });

export function DailyVisitChart({ days }: { days: { date: string; count: number }[] }) {
  const { styles, theme } = useStyles();
  const [selection, setSelection] = useState<string | null>(null);
  const { width, fontScale } = useWindowDimensions();
  const selected = days.find((day) => day.date === selection) ?? days.at(-1);
  if (!selected) return null;
  const midpoint = Math.max(1, Math.ceil(Math.max(...days.map((day) => day.count)) / 2));
  const maximum = midpoint * 2;
  const captionHeight = Math.ceil(captionLineHeight * fontScale);
  const baseline = captionHeight + captionGap;
  const axisWidth = Math.ceil(String(maximum).length * 8 * fontScale) + 10;
  const asList = width / fontScale < 400 || width - 32 - axisWidth < days.length * 48;
  return (
    <View style={styles.section}>
      <View style={styles.headingRow}>
        <Text style={styles.heading} accessibilityRole="header">
          Completed visits
        </Text>
        <Text style={styles.caption}>Daily total · UTC</Text>
      </View>
      <View style={asList ? styles.list : [styles.chart, { paddingLeft: axisWidth }]}>
        {!asList && (
          <View
            pointerEvents="none"
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            style={StyleSheet.absoluteFill}
          >
            {[maximum, midpoint, 0].map((tick) => {
              const bottom = baseline + (tick / maximum) * plotHeight;
              return (
                <View key={tick} style={[styles.tick, { bottom, left: axisWidth }]}>
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.caption,
                      styles.tickLabel,
                      { width: axisWidth - 5, bottom: -captionHeight / 2 },
                    ]}
                  >
                    {tick}
                  </Text>
                </View>
              );
            })}
          </View>
        )}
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
                      height: Math.round((day.count / maximum) * plotHeight),
                      backgroundColor: active
                        ? theme.colors.primary
                        : theme.colors.borderStrong,
                    },
                  ]}
                />
              )}
              <Text style={[styles.caption, !asList && { height: captionHeight }]}>
                {label}
              </Text>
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
    caption: {
      color: theme.colors.textSecondary,
      fontSize: 12,
      lineHeight: captionLineHeight,
    },
    value: { color: theme.colors.textPrimary, fontSize: 13, fontWeight: "700" },
    chart: {
      flexDirection: "row",
      alignItems: "stretch",
    },
    tick: {
      position: "absolute",
      right: 0,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderColor: theme.colors.borderStrong,
    },
    tickLabel: {
      position: "absolute",
      right: "100%",
      marginRight: 5,
      textAlign: "right",
    },
    column: {
      flex: 1,
      minHeight: 105,
      alignItems: "center",
      justifyContent: "flex-end",
      gap: captionGap,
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
