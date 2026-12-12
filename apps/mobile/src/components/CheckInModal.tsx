import React, { useState } from "react";
import { StyleSheet, Text, TextInput, View } from "react-native";
import { ActionSheet } from "./ActionSheet";
import { VisitAction } from "./VisitAction";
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
  onRecordUnverified?: (reason: string) => void;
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
  onRecordUnverified,
}: CheckInModalProps): React.JSX.Element | null {
  const { styles } = useStyles();
  const [recordingUnverified, setRecordingUnverified] = useState(false);
  const [reason, setReason] = useState("");
  if (!visible || !stop) return null;

  const accuracy = currentCoords?.accuracyMeters;
  const isAccuracyPoor = accuracy !== null && accuracy !== undefined && accuracy > 50;
  const isReading = currentCoords === null;
  const hasCoords = currentCoords?.latitude != null && currentCoords?.longitude != null;

  const confirmDisabled =
    isSubmitting || !hasCoords || accuracy == null || isAccuracyPoor;

  return (
    <ActionSheet
      visible={visible}
      onClose={() => {
        if (!isSubmitting) onCancel();
      }}
    >
      <Text style={styles.title} accessibilityRole="header">
        Confirm check-in
      </Text>
      <Text style={styles.storeName}>{stop.storeName}</Text>
      <Text style={styles.storeAddress}>
        {stop.addressLine1}
        {stop.city ? `, ${stop.city}` : ""}
      </Text>

      {recordingUnverified ? (
        <>
          <Text style={styles.label}>
            Explain why GPS couldn’t verify this visit. Your manager will review it.
          </Text>
          <TextInput
            accessibilityLabel="Reason for unverified visit"
            style={styles.reasonInput}
            value={reason}
            onChangeText={setReason}
            editable={!isSubmitting}
            maxLength={1000}
            multiline
          />
          <VisitAction
            title="Back to GPS check-in"
            disabled={isSubmitting}
            onPress={() => setRecordingUnverified(false)}
          />
          <VisitAction
            title={isSubmitting ? "Saving visit…" : "Save for manager review"}
            disabled={isSubmitting || reason.trim().length < 3}
            onPress={() => onRecordUnverified?.(reason.trim())}
            primary
            full
          />
        </>
      ) : (
        <>
          <View style={styles.statusBox} accessibilityLiveRegion="polite">
            <View style={styles.row}>
              <Text style={styles.label}>Distance to store</Text>
              <Text style={styles.value}>
                {distanceMeters !== null
                  ? `${distanceMeters} meters`
                  : isReading
                    ? "Locating…"
                    : "Unavailable"}
              </Text>
            </View>

            <View style={styles.row}>
              <Text style={styles.label}>GPS accuracy</Text>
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
                The GPS reading must be accurate to within 50 m. Move outdoors and try
                again.
              </Text>
            </View>
          )}

          {!isReading && !hasCoords && (
            <View style={styles.alertBanner}>
              <Text style={styles.alertText}>
                Device location is unavailable. Enable precise location and retry.
              </Text>
            </View>
          )}

          <View style={styles.buttonRow}>
            <VisitAction
              title="Retry GPS"
              disabled={isReading || isSubmitting}
              onPress={onRetryGps}
            />
            <VisitAction title="Cancel" disabled={isSubmitting} onPress={onCancel} />
          </View>
          <VisitAction
            title={isSubmitting ? "Submitting check-in…" : "Confirm check-in"}
            onPress={onConfirm}
            disabled={confirmDisabled}
            primary
            full
          />
          {onRecordUnverified && (
            <VisitAction
              title="Record an unverified visit"
              disabled={isSubmitting}
              onPress={() => setRecordingUnverified(true)}
            />
          )}
        </>
      )}
    </ActionSheet>
  );
}

const useStyles = createThemedStyles((theme) =>
  StyleSheet.create({
    title: {
      fontSize: theme.type.screen,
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
      fontSize: theme.type.supporting,
      color: theme.colors.textSecondary,
      marginBottom: 16,
    },
    reasonInput: {
      color: theme.colors.textPrimary,
      borderColor: theme.colors.borderSubtle,
      borderWidth: 1,
      borderRadius: 10,
      minHeight: 80,
      padding: 10,
      marginVertical: theme.space.md,
      textAlignVertical: "top",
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
      fontSize: theme.type.supporting,
      color: theme.colors.textSecondary,
    },
    value: {
      fontSize: theme.type.supporting,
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
      fontSize: theme.type.supporting,
      color: theme.colors.warningText,
    },
    buttonRow: {
      flexDirection: "row",
      flexWrap: "wrap",
      justifyContent: "flex-end",
      alignItems: "center",
      gap: 8,
      marginBottom: theme.space.md,
    },
  })
);
