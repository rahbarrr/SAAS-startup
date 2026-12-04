import { memo } from "react";
import { Pressable, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { NativeIcon, type NativeIconName } from "./NativeIcon";
import { createThemedStyles } from "../theme";
import type { MobileOrganizationMembership } from "../types";

export type WorkspaceTab =
  "Home" | "Trips" | "Check In" | "Activity" | "Profile" | "Approvals";

type Destination = { screen: WorkspaceTab; label: string; icon: NativeIconName };
const trips: Destination = { screen: "Trips", label: "Trips", icon: "trips" };
const visits: Destination = { screen: "Check In", label: "Visits", icon: "visits" };
const more: Destination = { screen: "Profile", label: "More", icon: "settings" };

export const WorkspaceTabs = memo(function WorkspaceTabs({
  selected,
  role,
  rail,
  onSelect,
}: {
  selected: WorkspaceTab;
  role: MobileOrganizationMembership["role"] | undefined;
  rail: boolean;
  onSelect: (tab: WorkspaceTab) => void;
}) {
  const { styles, theme } = useStyles();
  const { width, fontScale } = useWindowDimensions();
  const manages = role === "manager" || role === "admin";
  const destinations: Destination[] = manages
    ? [
        { screen: "Home", label: "Overview", icon: "overview" },
        { screen: "Approvals", label: "Approvals", icon: "check" },
        trips,
        visits,
        more,
      ]
    : [{ screen: "Home", label: "Today", icon: "home" }, trips, visits, more];

  return (
    <View style={[styles.bar, rail && styles.rail]} accessibilityRole="tablist">
      {destinations.map(({ screen, label, icon }) => {
        const active =
          screen === selected || (screen === "Profile" && selected === "Activity");
        return (
          <Pressable
            key={screen}
            accessibilityRole="tab"
            accessibilityLabel={label}
            accessibilityState={{ selected: active }}
            onPress={() => onSelect(screen)}
            android_ripple={{ color: theme.colors.primarySoft }}
            style={({ pressed }) => [
              styles.tab,
              rail && styles.railTab,
              pressed && styles.pressed,
            ]}
          >
            <View style={[styles.indicator, active && styles.selected]}>
              <NativeIcon
                name={icon}
                color={active ? theme.colors.link : theme.colors.textMuted}
                size={20}
              />
            </View>
            {(rail || width / fontScale >= 260) && (
              <Text style={[styles.label, active && styles.selectedLabel]}>{label}</Text>
            )}
          </Pressable>
        );
      })}
    </View>
  );
});

const useStyles = createThemedStyles((theme) =>
  StyleSheet.create({
    bar: {
      flexDirection: "row",
      padding: theme.space.xs,
      width: "100%",
      backgroundColor: theme.colors.shellBg,
      borderTopWidth: 1,
      borderColor: theme.colors.borderSubtle,
    },
    rail: {
      flexDirection: "column",
      width: 116,
      paddingVertical: theme.space.lg,
      borderTopWidth: 0,
      borderRightWidth: 1,
      gap: theme.space.sm,
    },
    tab: {
      flex: 1,
      minHeight: 64,
      minWidth: theme.control.target,
      gap: theme.space.xs,
      justifyContent: "center",
      alignItems: "center",
      paddingVertical: theme.space.xs,
      borderRadius: theme.radii.input,
      overflow: "hidden",
    },
    railTab: { flex: 0 },
    indicator: {
      width: 44,
      height: 28,
      borderRadius: 14,
      justifyContent: "center",
      alignItems: "center",
    },
    selected: { backgroundColor: theme.colors.primarySoft },
    pressed: { opacity: 0.8 },
    label: {
      color: theme.colors.textSecondary,
      fontWeight: "600",
      fontSize: 12,
      textAlign: "center",
    },
    selectedLabel: { color: theme.colors.link },
  })
);
