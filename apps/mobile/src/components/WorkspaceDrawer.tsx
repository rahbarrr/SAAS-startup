import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { NativeIcon, type NativeIconName } from "./NativeIcon";
import type { WorkspaceTab } from "./WorkspaceTabs";
import { useReducedMotion } from "./useReducedMotion";
import { createThemedStyles } from "../theme";
import type { MobileOrganizationMembership } from "../types";
import { canOpenWorkspaceTab } from "../services/workspaceNavigation";

type Role = MobileOrganizationMembership["role"];
export const roleLabels: Record<Role, string> = {
  admin: "Administrator",
  manager: "Manager",
  field_employee: "Field employee",
};

export function WorkspaceDrawer({
  open,
  role,
  selected,
  workspace,
  close,
  select,
}: {
  open: boolean;
  role: Role;
  selected: WorkspaceTab;
  workspace: string;
  close: () => void;
  select: (tab: WorkspaceTab) => void;
}) {
  const { styles, theme } = useStyles();
  const reduced = useReducedMotion();
  const insets = useSafeAreaInsets();
  const sections: { name: string; entries: [WorkspaceTab, string, NativeIconName][] }[] =
    [
      {
        name: "Fieldwork",
        entries: [
          ["Home", role === "field_employee" ? "Today" : "Overview", role === "field_employee" ? "home" : "calendar"],
          ["Trips", "Trips", "trips"],
          ["Check In", "Visits", "visits"],
          ["Activity", "Visit history", "history"],
          ["Stores", "Stores", "store"],
        ],
      },
      {
        name: "Workspace",
        entries: [
          ["Approvals", "Approvals", "approvals"],
          ["Team", "Team", "team"],
          ["Reports", role === "field_employee" ? "My reports" : "Reports", "reports"],
          ["Audit", "Audit log", "history"],
          ["Briefing", "Daily briefing", "overview"],
          ["Notifications", "Notifications", "bell"],
          ["Sync", "Synchronization", "history"],
          ["Profile", "Settings and profile", "settings"],
        ],
      },
    ];
  return (
    <Modal
      visible={open}
      transparent
      animationType={reduced ? "none" : "fade"}
      onRequestClose={close}
    >
      <View style={styles.overlay}>
        <Pressable
          style={StyleSheet.absoluteFill}
          accessibilityRole="button"
          accessibilityLabel="Close menu"
          onPress={close}
        />
        <View style={[styles.drawer, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
          <ScrollView
            accessibilityViewIsModal
            contentContainerStyle={[
              styles.content,
              {
                paddingTop: 12,
                paddingBottom: 16,
                paddingLeft: insets.left + 12,
              },
            ]}
          >
            <View style={styles.brand}>
              <View style={styles.heading}>
                <Text accessibilityRole="header" style={styles.title}>
                  {workspace}
                </Text>
                <Text style={styles.support}>{roleLabels[role]}</Text>
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Close navigation"
                onPress={close}
                style={styles.close}
              >
                <NativeIcon name="back" color={theme.colors.textPrimary} size={20} />
              </Pressable>
            </View>
            {sections.map(({ name, entries }) => (
              <View key={name} style={styles.group}>
                <Text accessibilityRole="header" style={styles.support}>
                  {name}
                </Text>
                {entries
                  .filter(([tab]) => canOpenWorkspaceTab(role, tab))
                  .map(([tab, label, icon]) => (
                    <Pressable
                      key={tab}
                      accessibilityRole="button"
                      accessibilityState={{ selected: selected === tab }}
                      android_ripple={{ color: theme.colors.borderSubtle }}
                      onPress={() => select(tab)}
                      style={[styles.item, selected === tab && styles.active]}
                    >
                      <NativeIcon
                        name={icon}
                        color={
                          selected === tab ? theme.colors.link : theme.colors.textSecondary
                        }
                        size={20}
                      />
                      <Text style={styles.label}>{label}</Text>
                    </Pressable>
                  ))}
              </View>
            ))}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const useStyles = createThemedStyles((theme) =>
  StyleSheet.create({
    overlay: { flex: 1, backgroundColor: "#021D2480" },
    drawer: {
      flex: 1,
      width: "86%",
      maxWidth: 336,
      backgroundColor: theme.colors.shellBg,
    },
    content: { paddingRight: theme.space.md, gap: theme.space.lg },
    brand: { flexDirection: "row", alignItems: "center", paddingLeft: theme.space.sm },
    heading: { flex: 1, gap: theme.space.xs },
    close: {
      minWidth: 48,
      minHeight: 48,
      justifyContent: "center",
      alignItems: "center",
    },
    title: {
      color: theme.colors.textPrimary,
      fontSize: theme.type.section,
      fontWeight: "700",
    },
    support: {
      color: theme.colors.textSecondary,
      fontSize: theme.type.supporting,
      paddingHorizontal: 8,
    },
    group: { gap: theme.space.xs },
    item: {
      minHeight: 48,
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: theme.radii.input,
      overflow: "hidden",
    },
    active: { backgroundColor: theme.colors.primarySoft },
    label: { flex: 1, color: theme.colors.textPrimary, fontSize: 15, fontWeight: "500" },
  })
);
