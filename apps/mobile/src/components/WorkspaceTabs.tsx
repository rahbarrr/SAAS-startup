import React from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { NativeIcon, type NativeIconName } from "./NativeIcon";
import { createThemedStyles } from "../theme";

const tabs = ["Home", "Trips", "Check In", "Activity", "Profile"] as const;
export type WorkspaceTab = (typeof tabs)[number];

const icons: Record<WorkspaceTab, NativeIconName> = {
  Home: "home",
  Trips: "trips",
  "Check In": "visits",
  Activity: "history",
  Profile: "profile",
};

export function WorkspaceTabs({
  selected,
  role,
  onSelect,
}: {
  selected: WorkspaceTab;
  role?: string;
  onSelect: (tab: WorkspaceTab) => void;
}) {
  const { styles, theme } = useStyles();
  return (
    <View style={styles.bar} accessibilityRole="tablist">
      {tabs.map((tab) => (
        <Pressable
          key={tab}
          accessibilityRole="tab"
          accessibilityState={{ selected: selected === tab }}
          onPress={() => onSelect(tab)}
          style={({ pressed }) => [
            styles.tab,
            selected === tab && styles.selected,
            pressed && styles.pressed,
          ]}
        >
          <NativeIcon
            name={tab === "Home" && role !== "field_employee" ? "overview" : icons[tab]}
            color={selected === tab ? theme.colors.link : theme.colors.textMuted}
            size={20}
          />
          <Text style={[styles.label, selected === tab && styles.selectedLabel]}>
            {tab === "Home"
              ? role === "field_employee"
                ? "Today"
                : "Overview"
              : tab === "Check In"
                ? "Visits"
                : tab === "Activity"
                  ? "History"
                  : tab}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}

const useStyles = createThemedStyles((theme) =>
  StyleSheet.create({
    bar: {
      flexDirection: "row",
      gap: 2,
      padding: 4,
      alignSelf: "center",
      width: "100%",
      maxWidth: 720,
      backgroundColor: theme.colors.shellBg,
      borderTopWidth: 1,
      borderColor: theme.colors.borderSubtle,
    },
    tab: {
      flex: 1,
      minHeight: 50,
      gap: 2,
      justifyContent: "center",
      alignItems: "center",
      borderRadius: 10,
    },
    selectedLabel: { color: theme.colors.link },
    selected: { backgroundColor: theme.colors.primarySoft },
    pressed: { opacity: 0.7 },
    label: {
      color: theme.colors.textSecondary,
      fontWeight: "600",
      fontSize: 11,
      textAlign: "center",
    },
  })
);
