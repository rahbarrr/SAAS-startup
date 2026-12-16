import { DateTimePickerAndroid } from "@react-native-community/datetimepicker";
import { useState } from "react";
import { Platform, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { formatTimestamp } from "../services/formatting";
import {
  travelModes,
  type RouteFields,
  type Schedule,
  type StopSchedule,
} from "../services/tripForm";
import { createThemedStyles } from "../theme";
import { NativeIcon } from "./NativeIcon";

export function DateAction({
  label,
  value,
  disabled,
  select,
}: {
  label: string;
  value: string;
  disabled: boolean;
  select: (date: Date) => void;
}) {
  const { styles, theme } = useStyles();
  if (Platform.OS !== "android") return null;
  const date = new Date(value + "T12:00:00");
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      style={styles.icon}
      disabled={disabled}
      android_ripple={{ color: theme.colors.primarySoft }}
      onPress={() =>
        DateTimePickerAndroid.open({
          value: Number.isFinite(date.getTime()) ? date : new Date(),
          mode: "date",
          onValueChange: (_, chosen) => select(chosen),
        })
      }
    >
      <NativeIcon name="calendar" color={theme.colors.link} size={20} />
    </Pressable>
  );
}

export function RouteEditor({
  value,
  disabled,
  change,
}: {
  value: RouteFields;
  disabled: boolean;
  change: (value: RouteFields) => void;
}) {
  const { styles, theme } = useStyles();
  const [details, setDetails] = useState(Boolean(value.latitude || value.longitude));
  const road = value.travelMode === "bus" || value.travelMode === "car";
  function input(
    key: Exclude<keyof RouteFields, "travelMode">,
    label: string,
    maxLength: number
  ) {
    const coordinate = key === "latitude" || key === "longitude";
    return (
      <View style={styles.field}>
        <Text style={styles.label}>{label}</Text>
        <TextInput
          style={styles.input}
          editable={!disabled}
          accessibilityLabel={label}
          autoCapitalize={coordinate ? "none" : "words"}
          maxLength={maxLength}
          value={value[key]}
          onChangeText={(text) => change({ ...value, [key]: text })}
        />
      </View>
    );
  }
  return (
    <>
      <View style={styles.wrap}>
        {input("startLocation", "Starting location", 200)}
        {input("destinationCity", "Destination city", 120)}
      </View>
      <View>
        <Text style={styles.label}>Travel mode</Text>
        <View style={styles.wrap} accessibilityRole="radiogroup">
          {travelModes.map((mode) => (
            <Pressable
              key={mode}
              accessibilityRole="radio"
              accessibilityState={{ checked: value.travelMode === mode }}
              disabled={disabled}
              onPress={() =>
                change({ ...value, travelMode: value.travelMode === mode ? null : mode })
              }
              android_ripple={{ color: theme.colors.primarySoft }}
              style={[styles.mode, value.travelMode === mode && styles.chosen]}
            >
              <Text style={styles.link}>
                {mode.charAt(0).toUpperCase() + mode.slice(1)}
              </Text>
            </Pressable>
          ))}
        </View>
        {road && (
          <Pressable
            style={styles.action}
            accessibilityRole="button"
            accessibilityState={{ expanded: details }}
            onPress={() => setDetails(!details)}
          >
            <Text style={styles.link}>Departure coordinates (optional)</Text>
          </Pressable>
        )}
        {road && details && (
          <View style={styles.wrap}>
            {input("latitude", "Origin latitude", 24)}
            {input("longitude", "Origin longitude", 24)}
          </View>
        )}
      </View>
    </>
  );
}

export function StopEditor({
  ids,
  schedule,
  startDate,
  disabled,
  reorder,
  update,
}: {
  ids: string[];
  schedule: Schedule;
  startDate: string;
  disabled: boolean;
  reorder: (ids: string[]) => void;
  update: (id: string, stop: StopSchedule) => void;
}) {
  const { styles, theme } = useStyles();
  const [expanded, setExpanded] = useState<string>();
  return (
    <View>
      {ids.map((id, index) => {
        const stop = schedule[id] ?? {};
        const name = stop.name || "Stop " + (index + 1);
        const summary = [
          stop.plannedAt ? formatTimestamp(stop.plannedAt) : "Unscheduled",
          stop.minutes && stop.minutes + " min",
        ]
          .filter(Boolean)
          .join(" · ");
        function move(offset: number) {
          const next = ids.slice();
          next.splice(index, 1);
          next.splice(index + offset, 0, id);
          reorder(next);
        }
        function pickTime() {
          const initial = new Date(stop.plannedAt || startDate + "T09:00:00");
          DateTimePickerAndroid.open({
            mode: "date",
            value: Number.isFinite(initial.getTime()) ? initial : new Date(),
            onValueChange: (_, day) =>
              DateTimePickerAndroid.open({
                mode: "time",
                value: day,
                onValueChange: (_, time) => {
                  day.setHours(time.getHours(), time.getMinutes(), 0, 0);
                  update(id, { ...stop, plannedAt: day.toISOString() });
                },
              }),
          });
        }
        return (
          <View key={id} style={styles.stop}>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ expanded: expanded === id }}
              onPress={() => setExpanded(expanded === id ? undefined : id)}
              disabled={disabled}
              android_ripple={{ color: theme.colors.primarySoft }}
              style={styles.row}
            >
              <Text style={styles.link}>{index + 1}</Text>
              <View style={{ flex: 1 }}>
                <Text style={styles.label}>{name}</Text>
                <Text style={styles.detail}>{summary}</Text>
              </View>
              <NativeIcon name="calendar" color={theme.colors.link} size={18} />
            </Pressable>
            {expanded === id && (
              <>
                <View style={styles.wrap}>
                  {Platform.OS === "android" && (
                    <Pressable
                      style={styles.action}
                      disabled={disabled}
                      accessibilityRole="button"
                      onPress={pickTime}
                    >
                      <Text style={styles.link}>Set visit time</Text>
                    </Pressable>
                  )}
                  {stop.plannedAt && (
                    <Pressable
                      style={styles.action}
                      accessibilityRole="button"
                      disabled={disabled}
                      onPress={() => update(id, { ...stop, plannedAt: null })}
                    >
                      <Text style={styles.link}>Clear time</Text>
                    </Pressable>
                  )}
                  {index > 0 && (
                    <Pressable
                      style={styles.action}
                      accessibilityRole="button"
                      disabled={disabled}
                      onPress={() => move(-1)}
                    >
                      <Text style={styles.link}>Move up</Text>
                    </Pressable>
                  )}
                  {index < ids.length - 1 && (
                    <Pressable
                      style={styles.action}
                      accessibilityRole="button"
                      disabled={disabled}
                      onPress={() => move(1)}
                    >
                      <Text style={styles.link}>Move down</Text>
                    </Pressable>
                  )}
                </View>
                <View style={styles.row}>
                  <Text style={[styles.label, { flex: 1 }]}>
                    Visit duration (minutes)
                  </Text>
                  <TextInput
                    style={[styles.input, { minWidth: 88 }]}
                    keyboardType="number-pad"
                    accessibilityLabel={"Visit duration in minutes for " + name}
                    maxLength={4}
                    editable={!disabled}
                    value={stop.minutes ?? ""}
                    onChangeText={(minutes) => update(id, { ...stop, minutes })}
                  />
                </View>
              </>
            )}
          </View>
        );
      })}
    </View>
  );
}

const useStyles = createThemedStyles((theme) =>
  StyleSheet.create({
    wrap: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
    field: { flexGrow: 1, flexBasis: 148, gap: 4, justifyContent: "flex-end" },
    row: {
      flexDirection: "row",
      alignItems: "center",
      minHeight: 56,
      paddingVertical: 6,
      gap: 12,
    },
    stop: {
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: theme.colors.borderSubtle,
    },
    input: {
      minHeight: 48,
      backgroundColor: theme.colors.surfaceCard,
      color: theme.colors.textPrimary,
      borderBottomWidth: 1,
      borderColor: theme.colors.borderStrong,
      padding: 8,
      fontSize: 16,
    },
    label: { fontWeight: "600", color: theme.colors.textPrimary },
    detail: { color: theme.colors.textSecondary, fontSize: theme.type.supporting },
    mode: {
      minHeight: 48,
      minWidth: 48,
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: 8,
      borderRadius: 8,
    },
    chosen: {
      backgroundColor: theme.colors.primarySoft,
      borderColor: theme.colors.link,
      borderWidth: 1,
    },
    link: { fontWeight: "600", color: theme.colors.link },
    action: { minHeight: 48, justifyContent: "center", paddingHorizontal: 6 },
    icon: { minWidth: 48, minHeight: 48, alignItems: "center", justifyContent: "center" },
  })
);
