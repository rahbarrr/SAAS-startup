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
import { MOBILE_THEME } from "../theme";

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
  const insets = useSafeAreaInsets();
  if (!visible || !stop) return null;

  const accuracy = currentCoords?.accuracyMeters;
  const isAccuracyPoor = accuracy !== null && accuracy !== undefined && accuracy > 50;
  const isOutside = distanceMeters !== null && distanceMeters > 150;
  const isReading = currentCoords === null;
  const hasCoords = currentCoords?.latitude != null && currentCoords?.longitude != null;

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
              <Text
                style={[
                  styles.value,
                  distanceMeters !== null &&
                    (isOutside ? styles.warningText : styles.successText),
                ]}
              >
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

            <View style={styles.row}>
              <Text style={styles.label}>Allowed Radius:</Text>
              <Text style={styles.value}>150 meters</Text>
            </View>
          </View>

          {isOutside && (
            <View style={styles.alertBanner}>
              <Text style={styles.alertText}>
                Notice: You are currently outside the 150m store geofence. Check-in will
                be flagged for manager review.
              </Text>
            </View>
          )}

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
                Device location is unavailable. Retry GPS or submit for review if your
                organization permits it.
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
              style={[styles.confirmBtn, isSubmitting && styles.btnDisabled]}
              onPress={onConfirm}
              disabled={isSubmitting}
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

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: "rgba(16, 41, 31, 0.72)",
    justifyContent: "center",
    alignItems: "center",
    padding: 20,
  },
  modalCard: {
    width: "100%",
    maxWidth: 420,
    backgroundColor: MOBILE_THEME.colors.surfaceCard,
    borderRadius: 24,
    flexGrow: 0,
    maxHeight: "100%",
    borderWidth: 1,
    borderColor: MOBILE_THEME.colors.borderSubtle,
    shadowColor: "#10291F",
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.18,
    shadowRadius: 16,
    elevation: 8,
  },
  modalContent: { padding: 20 },
  title: {
    fontSize: 19,
    fontWeight: "800",
    color: MOBILE_THEME.colors.textPrimary,
    marginBottom: 4,
  },
  storeName: {
    fontSize: 16,
    fontWeight: "700",
    color: MOBILE_THEME.colors.electricBlue,
  },
  storeAddress: {
    fontSize: 13,
    color: MOBILE_THEME.colors.textSecondary,
    marginBottom: 16,
  },
  statusBox: {
    backgroundColor: MOBILE_THEME.colors.canvasBg,
    borderRadius: 16,
    padding: 14,
    borderWidth: 1,
    borderColor: MOBILE_THEME.colors.borderSubtle,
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
    color: MOBILE_THEME.colors.textSecondary,
  },
  value: {
    fontSize: 13,
    fontWeight: "700",
    color: MOBILE_THEME.colors.textPrimary,
  },
  successText: {
    color: MOBILE_THEME.colors.emeraldText,
  },
  warningText: {
    color: MOBILE_THEME.colors.warningText,
  },
  alertBanner: {
    backgroundColor: MOBILE_THEME.colors.warningSoft,
    borderLeftWidth: 4,
    borderLeftColor: MOBILE_THEME.colors.warningAmber,
    padding: 10,
    borderRadius: 10,
    marginBottom: 12,
  },
  alertText: {
    fontSize: 12,
    color: MOBILE_THEME.colors.warningText,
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
    borderColor: MOBILE_THEME.colors.borderStrong,
  },
  retryBtnText: {
    fontSize: 13,
    fontWeight: "700",
    color: MOBILE_THEME.colors.textPrimary,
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
    color: MOBILE_THEME.colors.textSecondary,
  },
  confirmBtn: {
    backgroundColor: MOBILE_THEME.colors.electricBlue,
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
    fontWeight: "700",
    color: "#ffffff",
  },
});
