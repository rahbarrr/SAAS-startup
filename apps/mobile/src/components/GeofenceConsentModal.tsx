import React, { useState } from "react";
import {
  Alert,
  Modal,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ConsentManager } from "../services/consent";
import type { GeofenceConsentState } from "../types";
import { createThemedStyles } from "../theme";

export interface GeofenceConsentModalProps {
  visible: boolean;
  onClose: () => void;
  onConsentUpdated: (state: GeofenceConsentState) => void;
}

export function GeofenceConsentModal({
  visible,
  onClose,
  onConsentUpdated,
}: GeofenceConsentModalProps): React.JSX.Element {
  const { styles, theme } = useStyles();
  const insets = useSafeAreaInsets();
  const [consentGiven, setConsentGiven] = useState(false);
  const [isRequesting, setIsRequesting] = useState(false);
  const [fgStatus, setFgStatus] = useState<boolean>(false);
  const [bgStatus, setBgStatus] = useState<boolean>(false);

  const handleToggleConsent = async (value: boolean) => {
    setConsentGiven(value);
    if (!value) {
      const revoked = await ConsentManager.revokeConsent();
      setFgStatus(false);
      setBgStatus(false);
      onConsentUpdated(revoked);
    }
  };

  const handleRequestPermissionsSequence = async () => {
    setIsRequesting(true);
    try {
      // Step 1: Grant explicit consent
      await ConsentManager.grantConsent();

      // Step 2: Request foreground permission
      const fgGranted = await ConsentManager.requestForegroundPermission();
      setFgStatus(fgGranted);

      if (!fgGranted) {
        Alert.alert(
          "Foreground Permission Required",
          "FieldTrack requires foreground location access to determine when you arrive at planned stores."
        );
        setIsRequesting(false);
        return;
      }

      // Step 3: Request background permission
      const bgGranted = await ConsentManager.requestBackgroundPermission();
      setBgStatus(bgGranted);

      if (!bgGranted) {
        Alert.alert(
          "Background Permission Optional",
          "You can still check in manually with foreground permissions."
        );
      }

      const updatedState = await ConsentManager.getConsentState();
      onConsentUpdated(updatedState);
      onClose();
    } catch (error) {
      Alert.alert(
        "Permission Error",
        error instanceof Error ? error.message : "Failed to update permissions"
      );
    } finally {
      setIsRequesting(false);
    }
  };

  return (
    <Modal
      visible={visible}
      animationType="slide"
      transparent
      onRequestClose={() => {
        if (!isRequesting) onClose();
      }}
    >
      <View
        style={[
          styles.modalOverlay,
          {
            paddingTop: Math.max(16, insets.top),
            paddingBottom: Math.max(16, insets.bottom),
            paddingLeft: Math.max(16, insets.left),
            paddingRight: Math.max(16, insets.right),
          },
        ]}
      >
        <View style={styles.modalContainer} accessibilityViewIsModal>
          <ScrollView contentContainerStyle={styles.scrollContent}>
            <Text style={styles.title}>Nearby Store Prompts</Text>

            <View style={styles.infoBox}>
              <Text style={styles.infoTitle}>Privacy & Transparency Policy</Text>
              <Text style={styles.infoText}>
                FieldTrack uses native geofencing exclusively to detect arrival and
                departure at the planned store stops of your authorized, active work
                trips.
              </Text>
              <Text style={styles.bulletPoint}>
                • Only active trip stops (max 20) are monitored within a 150m radius.
              </Text>
              <Text style={styles.bulletPoint}>
                • Check-in always requires your confirmation.
              </Text>
              <Text style={styles.bulletPoint}>
                • You can revoke consent at any time and switch to manual check-in.
              </Text>
            </View>

            <View style={styles.consentRow}>
              <Text style={styles.consentLabel}>
                I consent to location access for active trips
              </Text>
              <Switch
                accessibilityLabel="Allow location access for active trips"
                value={consentGiven}
                onValueChange={handleToggleConsent}
                trackColor={{ false: "#cbd5e1", true: theme.colors.primary }}
              />
            </View>

            {consentGiven && (
              <View style={styles.permissionSection}>
                <Text style={styles.permissionSectionTitle}>
                  Operating System Permissions
                </Text>
                <Text style={styles.permissionStatusText}>
                  Foreground Access: {fgStatus ? "Granted" : "Not Granted"}
                </Text>
                <Text style={styles.permissionStatusText}>
                  Background Access: {bgStatus ? "Granted" : "Not Granted"}
                </Text>

                <TouchableOpacity
                  style={[styles.primaryButton, isRequesting && styles.disabledButton]}
                  onPress={handleRequestPermissionsSequence}
                  disabled={isRequesting}
                >
                  <Text style={styles.buttonText}>
                    {isRequesting
                      ? "Requesting Permissions…"
                      : "Grant Location Permissions"}
                  </Text>
                </TouchableOpacity>
              </View>
            )}

            <TouchableOpacity
              style={styles.closeButton}
              accessibilityRole="button"
              onPress={onClose}
              disabled={isRequesting}
            >
              <Text style={styles.closeButtonText}>Close & Return to Trip</Text>
            </TouchableOpacity>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const useStyles = createThemedStyles((theme) =>
  StyleSheet.create({
    modalOverlay: {
      flex: 1,
      backgroundColor: "rgba(17, 24, 39, 0.72)",
      justifyContent: "center",
      padding: 16,
    },
    modalContainer: {
      backgroundColor: theme.colors.surfaceCard,
      borderRadius: 24,
      borderWidth: 1,
      borderColor: theme.colors.borderSubtle,
      maxHeight: "85%",
      overflow: "hidden",
    },
    scrollContent: {
      padding: 22,
    },
    title: {
      fontSize: 20,
      fontWeight: "600",
      color: theme.colors.textPrimary,
      marginBottom: 12,
    },
    infoBox: {
      backgroundColor: theme.colors.canvasBg,
      borderColor: theme.colors.borderSubtle,
      borderWidth: 1,
      borderRadius: 16,
      padding: 14,
      marginBottom: 16,
    },
    infoTitle: {
      fontSize: 14,
      fontWeight: "600",
      color: theme.colors.textPrimary,
      marginBottom: 6,
    },
    infoText: {
      fontSize: 13,
      color: theme.colors.textSecondary,
      lineHeight: 18,
      marginBottom: 8,
    },
    bulletPoint: {
      fontSize: 12,
      color: theme.colors.textPrimary,
      lineHeight: 16,
      marginLeft: 4,
      marginBottom: 4,
    },
    consentRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingVertical: 12,
      borderTopWidth: 1,
      borderTopColor: theme.colors.borderSubtle,
    },
    consentLabel: {
      fontSize: 14,
      fontWeight: "600",
      color: theme.colors.textPrimary,
      flex: 1,
      marginRight: 12,
    },
    permissionSection: {
      marginTop: 12,
      padding: 14,
      backgroundColor: theme.colors.primarySoft,
      borderRadius: 16,
      borderColor: theme.colors.borderStrong,
      borderWidth: 1,
    },
    permissionSectionTitle: {
      fontSize: 13,
      fontWeight: "600",
      color: theme.colors.link,
      marginBottom: 6,
    },
    permissionStatusText: {
      fontSize: 12,
      color: theme.colors.textPrimary,
      marginBottom: 4,
    },
    primaryButton: {
      backgroundColor: theme.colors.primary,
      paddingVertical: 11,
      borderRadius: 999,
      alignItems: "center",
      marginTop: 8,
    },
    disabledButton: {
      opacity: 0.6,
    },
    buttonText: {
      color: theme.colors.onPrimary,
      fontWeight: "600",
      fontSize: 14,
    },
    closeButton: {
      marginTop: 16,
      paddingVertical: 10,
      alignItems: "center",
    },
    closeButtonText: {
      color: theme.colors.textMuted,
      fontSize: 14,
      fontWeight: "600",
    },
  })
);
