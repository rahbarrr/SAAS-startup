import React from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { MOBILE_THEME as theme } from "../theme";

const tabs = ["Home", "Trips", "Check In", "Activity", "Profile"] as const;
export type WorkspaceTab = (typeof tabs)[number];

export function WorkspaceTabs({
  selected,
  onSelect,
}: {
  selected: WorkspaceTab;
  onSelect: (tab: WorkspaceTab) => void;
}) {
  return (
    <View style={styles.bar} accessibilityRole="tablist">
      {tabs.map((tab) => (
        <Pressable
          key={tab}
          accessibilityRole="tab"
          accessibilityState={{ selected: selected === tab }}
          onPress={() => onSelect(tab)}
          style={[styles.tab, selected === tab && styles.selected]}
        >
          <Text style={styles.label}>{tab}</Text>
        </Pressable>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: "row",
    gap: 2,
    padding: 8,
    backgroundColor: theme.colors.shellBg,
    borderTopWidth: 1,
    borderColor: theme.colors.borderSubtle,
  },
  tab: {
    flex: 1,
    minHeight: 48,
    justifyContent: "center",
    alignItems: "center",
    borderRadius: 10,
  },
  selected: { backgroundColor: theme.colors.forest100 },
  label: { color: theme.colors.forest950, fontWeight: "700", textAlign: "center" },
});
