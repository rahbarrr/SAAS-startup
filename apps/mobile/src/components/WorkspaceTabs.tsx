import { memo } from "react";
import {
  Platform,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { NativeIcon, type NativeIconName } from "./NativeIcon";
import { useReducedMotion } from "./useReducedMotion";
import { createThemedStyles } from "../theme";
import type { MobileOrganizationMembership } from "../types";

export type WorkspaceTab =
  | "Home"
  | "Trips"
  | "Check In"
  | "Activity"
  | "Sync"
  | "Profile"
  | "Approvals"
  | "Stores"
  | "Team"
  | "Audit"
  | "Briefing"
  | "Workspace settings"
  | "Reports"
  | "Notifications";

type Destination = { screen: WorkspaceTab; label: string; icon: NativeIconName };
const trips: Destination = { screen: "Trips", label: "Trips", icon: "trips" };
const visits: Destination = { screen: "Check In", label: "Visits", icon: "visits" };
const team: Destination = { screen: "Team", label: "Team", icon: "team" };
const overview: Destination = { screen: "Home", label: "Overview", icon: "calendar" };
const workspaceDestinations: Record<
  MobileOrganizationMembership["role"],
  readonly Destination[]
> = {
  field_employee: [
    { screen: "Home", label: "Today", icon: "home" },
    trips,
    { ...visits, screen: "Activity" },
    { screen: "Stores", label: "Stores", icon: "store" },
  ],
  manager: [
    overview,
    { screen: "Approvals", label: "Approvals", icon: "approvals" },
    trips,
    team,
  ],
  admin: [
    overview,
    { screen: "Reports", label: "Reports", icon: "reports" },
    team,
    { screen: "Profile", label: "Settings", icon: "settings" },
  ],
};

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
  const { styles } = useStyles();
  const reducedMotion = useReducedMotion();
  const { width, fontScale } = useWindowDimensions();
  const compactLabels = !rail && width / fontScale < 245;

  const destinations = workspaceDestinations[role ?? "field_employee"];

  return (
    <View style={[styles.bar, rail && styles.rail]} accessibilityRole="tablist">
      {destinations.map((item) => (
        <TabButton
          key={item.screen}
          item={item}
          active={
            item.screen === selected ||
            (item.screen === "Activity" && selected === "Check In")
          }
          onSelect={onSelect}
          rail={rail}
          compactLabels={compactLabels}
          ripple={Platform.OS === "android" && !reducedMotion}
        />
      ))}
    </View>
  );
});

const TabButton = memo(function TabButton({
  item: { screen, label, icon },
  active,
  onSelect,
  rail,
  compactLabels,
  ripple,
}: {
  item: Destination;
  active: boolean;
  onSelect: (tab: WorkspaceTab) => void;
  rail: boolean;
  compactLabels: boolean;
  ripple: boolean;
}) {
  const { styles, theme } = useStyles();
  const visibleLabel =
    compactLabels && label === "Approvals"
      ? "Review"
      : compactLabels && label === "Overview"
        ? "Home"
        : label;
  const tabStyle = [styles.tab, rail && styles.railTab];
  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityLabel={label}
      accessibilityState={{ selected: active }}
      onPress={() => onSelect(screen)}
      android_ripple={
        ripple ? { color: theme.colors.primary + "30", borderless: false } : undefined
      }
      style={
        ripple
          ? tabStyle
          : ({ pressed }) => [
              tabStyle,
              // On Android the selected indicator replaces the temporary press highlight.
              pressed && (Platform.OS !== "android" || !active) && styles.pressed,
            ]
      }
    >
      <View style={[styles.indicator, active && styles.selected]}>
        <NativeIcon
          name={icon}
          color={active ? theme.colors.link : theme.colors.textMuted}
          size={20}
        />
      </View>
      <Text
        adjustsFontSizeToFit={compactLabels}
        minimumFontScale={compactLabels ? 0.8 : undefined}
        numberOfLines={rail ? undefined : 1}
        style={[
          styles.label,
          !rail && styles.bottomLabel,
          active && styles.selectedLabel,
        ]}
      >
        {visibleLabel}
      </Text>
    </Pressable>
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
      borderWidth: 2,
      borderColor: "transparent",
      justifyContent: "center",
      alignItems: "center",
    },
    selected: {
      backgroundColor: theme.colors.primarySoft,
      borderColor: theme.colors.link,
    },
    pressed: { backgroundColor: theme.colors.primarySoft },
    label: {
      color: theme.colors.textSecondary,
      fontWeight: "600",
      fontSize: 12,
      textAlign: "center",
    },
    bottomLabel: { width: "100%" },
    selectedLabel: { color: theme.colors.link },
  })
);
