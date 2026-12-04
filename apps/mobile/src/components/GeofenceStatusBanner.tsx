import React from "react";
import { StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { NativeIcon } from "./NativeIcon";
import type { GeofenceConsentState } from "../types";
import { createThemedStyles } from "../theme";

export interface GeofenceStatusBannerProps {
  isMonitoring: boolean;
  monitoredRegionsCount: number;
  consentState: GeofenceConsentState;
  onOpenSettings: () => void;
  onRevokeConsent: () => void;
}

export function GeofenceStatusBanner({
  isMonitoring,
  monitoredRegionsCount,
  consentState,
  onOpenSettings,
  onRevokeConsent,
}: GeofenceStatusBannerProps): React.JSX.Element {
  const { styles, theme } = useStyles();
  const missingPermission =
    consentState.consented &&
    (!consentState.foregroundGranted || !consentState.backgroundGranted);
  const label = isMonitoring
    ? `Nearby reminders · ${monitoredRegionsCount} stops`
    : missingPermission
      ? "Location permissions needed"
      : consentState.consented
        ? "Nearby reminders paused"
        : "Nearby reminders off";
  return (
    <View
      style={[
        styles.banner,
        isMonitoring && styles.active,
        missingPermission && styles.warning,
      ]}
    >
      <NativeIcon name="settings" color={theme.colors.textSecondary} size={18} />
      <Text style={styles.title}>{label}</Text>
      <TouchableOpacity
        accessibilityRole="button"
        style={styles.action}
        accessibilityLabel={
          isMonitoring ? "Revoke nearby reminders" : "Manage nearby reminders"
        }
        onPress={isMonitoring ? onRevokeConsent : onOpenSettings}
      >
        <Text style={styles.actionText}>{isMonitoring ? "Revoke" : "Manage"}</Text>
      </TouchableOpacity>
    </View>
  );
}

const useStyles = createThemedStyles((theme) =>
  StyleSheet.create({
    banner: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      paddingLeft: 10,
      marginVertical: 6,
      backgroundColor: theme.colors.surfaceCard,
      borderRadius: theme.radii.card,
      borderWidth: 1,
      borderColor: theme.colors.borderSubtle,
    },
    active: { backgroundColor: theme.colors.emeraldSoft },
    warning: { backgroundColor: theme.colors.warningSoft },
    title: {
      flex: 1,
      minWidth: 0,
      color: theme.colors.textPrimary,
      fontWeight: "600",
      fontSize: 13,
    },
    action: {
      minHeight: theme.control.target,
      justifyContent: "center",
      paddingHorizontal: 11,
    },
    actionText: { color: theme.colors.link, fontWeight: "700", fontSize: 13 },
  })
);
