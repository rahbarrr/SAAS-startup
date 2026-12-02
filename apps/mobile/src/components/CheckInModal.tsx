import React from "react";
import {
  ActivityIndicator,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { MobileTripStop } from "../types";
import { createThemedStyles } from "../theme";

export interface CheckInModalProps {
  visible: boolean;
  stop: MobileTripStop | null;
  currentCoords: {
    latitude: number | null;
    longitude: number | null;
    accuracyMeters: number | null;
  } | null;
  distanceMeters: number | null;
  isSubmitting: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  onRetryGps: () => void;
}

export function CheckInModal({
  visible,
  stop,
  currentCoords,
  distanceMeters,
  isSubmitting,
  onConfirm,
  onCancel,
  onRetryGps,
}: CheckInModalProps): React.JSX.Element | null {
  const { styles } = useStyles();
  const insets = useSafeAreaInsets();
  if (!visible || !stop) return null;

  const accuracy = currentCoords?.accuracyMeters;
  const isAccuracyPoor = accuracy !== null && accuracy !== undefined && accuracy > 50;
  const isReading = currentCoords === null;
  const hasCoords = currentCoords?.latitude != null && currentCoords?.longitude != null;

  const confirmDisabled =
    isSubmitting || !hasCoords || accuracy == null || isAccuracyPoor;

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={() => {
        if (!isSubmitting) onCancel();
      }}
    >
      <View
        style={[
          styles.overlay,
          {
            paddingTop: Math.max(16, insets.top),
            paddingBottom: Math.max(16, insets.bottom),
            paddingLeft: Math.max(16, insets.left),
            paddingRight: Math.max(16, insets.right),
          },
        ]}
      >
        <ScrollView
          style={styles.modalCard}
          contentContainerStyle={styles.modalContent}
          accessibilityViewIsModal
        >
          <Text style={styles.title} accessibilityRole="header">
            Confirm check-in
          </Text>
          <Text style={styles.storeName}>{stop.storeName}</Text>
          <Text style={styles.storeAddress}>
            {stop.addressLine1}
            {stop.city ? `, ${stop.city}` : ""}
          </Text>

          <View style={styles.statusBox}>
            <View style={styles.row}>
              <Text style={styles.label}>Distance to Store:</Text>
              <Text style={styles.value}>
                {distanceMeters !== null
                  ? `${distanceMeters} meters`
                  : isReading
                    ? "Locating…"
                    : "Unavailable"}
              </Text>
            </View>

            <View style={styles.row}>
              <Text style={styles.label}>GPS Accuracy:</Text>
              <Text
                style={[
                  styles.value,
                  accuracy != null &&
                    (isAccuracyPoor ? styles.warningText : styles.successText),
                ]}
              >
                {accuracy !== null && accuracy !== undefined
                  ? `±${Math.round(accuracy)}m`
                  : isReading
                    ? "Locating…"
                    : "Unavailable"}
              </Text>
            </View>

            <Text style={styles.label}>
              Check in from inside the store’s configured geofence using a fresh GPS
              reading.
            </Text>
          </View>

          {isAccuracyPoor && (
            <View style={styles.alertBanner}>
              <Text style={styles.alertText}>
                Notice: GPS accuracy is ±{Math.round(accuracy ?? 0)}m (threshold is 50m).
                Consider retrying outdoors.
              </Text>
            </View>
          )}

          {!isReading && !hasCoords && (
            <View style={styles.alertBanner}>
              <Text style={styles.alertText}>
                Device location is unavailable. Enable precise location and try Fresh GPS.
              </Text>
            </View>
          )}

          <View style={styles.buttonRow}>
            <TouchableOpacity
              accessibilityRole="button"
              style={styles.retryBtn}
              onPress={onRetryGps}
              disabled={isSubmitting}
            >
              <Text style={styles.retryBtnText}>↻ Fresh GPS</Text>
            </TouchableOpacity>

            <TouchableOpacity
              accessibilityRole="button"
              style={styles.cancelBtn}
              onPress={onCancel}
              disabled={isSubmitting}
            >
              <Text style={styles.cancelBtnText}>Cancel</Text>
            </TouchableOpacity>

            <TouchableOpacity
              accessibilityRole="button"
              style={[styles.confirmBtn, confirmDisabled && styles.btnDisabled]}
              onPress={onConfirm}
              accessibilityState={{ disabled: confirmDisabled }}
              disabled={confirmDisabled}
            >
              {isSubmitting ? (
                <ActivityIndicator color="#ffffff" size="small" />
              ) : (
                <Text style={styles.confirmBtnText}>Confirm Check-in</Text>
              )}
            </TouchableOpacity>
          </View>
        </ScrollView>
      </View>
    </Modal>
  );
}

const useStyles = createThemedStyles((theme) =>
  StyleSheet.create({
    overlay: {
      flex: 1,
      backgroundColor: "rgba(17, 24, 39, 0.72)",
      justifyContent: "center",
      alignItems: "center",
      padding: 20,
    },
    modalCard: {
      width: "100%",
      maxWidth: 420,
      backgroundColor: theme.colors.surfaceCard,
      borderRadius: 24,
      flexGrow: 0,
      maxHeight: "100%",
      borderWidth: 1,
      borderColor: theme.colors.borderSubtle,
      shadowColor: "#10291F",
      shadowOffset: { width: 0, height: 8 },
      shadowOpacity: 0.18,
      shadowRadius: 16,
      elevation: 8,
    },
    modalContent: { padding: 20 },
    title: {
      fontSize: 19,
      fontWeight: "600",
      color: theme.colors.textPrimary,
      marginBottom: 4,
    },
    storeName: {
      fontSize: 16,
      fontWeight: "600",
      color: theme.colors.link,
    },
    storeAddress: {
      fontSize: 13,
      color: theme.colors.textSecondary,
      marginBottom: 16,
    },
    statusBox: {
      backgroundColor: theme.colors.canvasBg,
      borderRadius: 16,
      padding: 14,
      borderWidth: 1,
      borderColor: theme.colors.borderSubtle,
      marginBottom: 14,
    },
    row: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 8,
      justifyContent: "space-between",
      paddingVertical: 4,
    },
    label: {
      fontSize: 13,
      color: theme.colors.textSecondary,
    },
    value: {
      fontSize: 13,
      fontWeight: "600",
      color: theme.colors.textPrimary,
    },
    successText: {
      color: theme.colors.emeraldText,
    },
    warningText: {
      color: theme.colors.warningText,
    },
    alertBanner: {
      backgroundColor: theme.colors.warningSoft,
      borderLeftWidth: 4,
      borderLeftColor: theme.colors.warningAmber,
      padding: 10,
      borderRadius: 10,
      marginBottom: 12,
    },
    alertText: {
      fontSize: 12,
      color: theme.colors.warningText,
      lineHeight: 16,
    },
    buttonRow: {
      flexDirection: "row",
      flexWrap: "wrap",
      justifyContent: "flex-end",
      alignItems: "center",
      gap: 8,
      marginTop: 8,
    },
    retryBtn: {
      minHeight: 48,
      justifyContent: "center",
      paddingVertical: 10,
      paddingHorizontal: 14,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: theme.colors.borderStrong,
    },
    retryBtnText: {
      fontSize: 13,
      fontWeight: "600",
      color: theme.colors.textPrimary,
    },
    cancelBtn: {
      minHeight: 48,
      justifyContent: "center",
      paddingVertical: 10,
      paddingHorizontal: 12,
    },
    cancelBtnText: {
      fontSize: 13,
      fontWeight: "600",
      color: theme.colors.textSecondary,
    },
    confirmBtn: {
      backgroundColor: theme.colors.primary,
      minHeight: 48,
      justifyContent: "center",
      paddingVertical: 10,
      paddingHorizontal: 18,
      borderRadius: 999,
      minWidth: 130,
      alignItems: "center",
    },
    btnDisabled: {
      opacity: 0.6,
    },
    confirmBtnText: {
      fontSize: 13,
      fontWeight: "600",
      color: theme.colors.onPrimary,
    },
  })
);
