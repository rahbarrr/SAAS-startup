import React from "react";
import { StyleSheet, Text, TouchableOpacity, View } from "react-native";
import type { LiveTrackingState } from "../types";
import { createThemedStyles } from "../theme";

export interface LiveTrackingBarProps {
  trackingState: LiveTrackingState;
  onToggleTracking: () => void;
  isLoading?: boolean;
}

export function LiveTrackingBar({
  trackingState,
  onToggleTracking,
  isLoading,
}: LiveTrackingBarProps): React.JSX.Element {
  const { styles } = useStyles();
  const isTracking = trackingState.isTracking;

  return (
    <View style={[styles.bar, isTracking ? styles.barActive : styles.barInactive]}>
      <View style={styles.left}>
        <View style={[styles.dot, isTracking ? styles.dotPulse : styles.dotInactive]} />
        <View>
          <Text style={styles.statusTitle}>
            {isTracking ? "Live GPS Location Sharing Active" : "Location Sharing Paused"}
          </Text>
          <Text style={styles.statusSubtitle}>
            {isTracking
              ? `Sync: ${trackingState.syncStatus} • Acc: ${
                  trackingState.accuracyMeters
                    ? `±${Math.round(trackingState.accuracyMeters)}m`
                    : "n/a"
                }`
              : "Starts when authorized trip tracking is active"}
          </Text>
        </View>
      </View>

      <TouchableOpacity
        style={[
          styles.button,
          isTracking ? styles.buttonStop : styles.buttonStart,
          isLoading && styles.buttonDisabled,
        ]}
        onPress={onToggleTracking}
        disabled={isLoading}
      >
        <Text
          style={[
            styles.buttonText,
            isTracking ? styles.buttonStopText : styles.buttonStartText,
          ]}
        >
          {isLoading ? "..." : isTracking ? "Stop" : "Start Tracking"}
        </Text>
      </TouchableOpacity>
    </View>
  );
}

const useStyles = createThemedStyles((theme) =>
  StyleSheet.create({
    bar: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 14,
      paddingVertical: 12,
      borderRadius: 16,
      marginBottom: 10,
      borderWidth: 1,
    },
    barActive: {
      backgroundColor: theme.colors.primarySoft,
      borderColor: theme.colors.borderStrong,
    },
    barInactive: {
      backgroundColor: theme.colors.surfaceCard,
      borderColor: theme.colors.borderSubtle,
    },
    left: {
      flexDirection: "row",
      alignItems: "center",
      flex: 1,
      marginRight: 10,
    },
    dot: {
      width: 10,
      height: 10,
      borderRadius: 5,
      marginRight: 10,
    },
    dotPulse: {
      backgroundColor: theme.colors.emeraldLive,
    },
    dotInactive: {
      backgroundColor: theme.colors.periwinkle,
    },
    statusTitle: {
      fontSize: 13,
      fontWeight: "600",
      color: theme.colors.textPrimary,
    },
    statusSubtitle: {
      fontSize: 13,
      color: theme.colors.textSecondary,
      marginTop: 2,
    },
    button: {
      paddingVertical: 7,
      paddingHorizontal: 14,
      borderRadius: 999,
      borderWidth: 1,
    },
    buttonStart: {
      backgroundColor: theme.colors.primary,
      borderColor: theme.colors.primary,
    },
    buttonStartText: {
      color: theme.colors.onPrimary,
      fontWeight: "600",
      fontSize: 13,
    },
    buttonStop: {
      backgroundColor: theme.colors.surfaceCard,
      borderColor: theme.colors.dangerText,
    },
    buttonStopText: {
      color: theme.colors.dangerText,
      fontWeight: "600",
      fontSize: 13,
    },
    buttonDisabled: {
      opacity: 0.5,
    },
    buttonText: {
      fontSize: 13,
      fontWeight: "600",
    },
  })
);
