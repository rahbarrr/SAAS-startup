import * as DocumentPicker from "expo-document-picker";
import * as ImagePicker from "expo-image-picker";
import { manipulateAsync, SaveFormat } from "expo-image-manipulator";
import { randomUUID } from "expo-crypto";
import { File } from "expo-file-system";
import { fetch as expoFetch } from "expo/fetch";
import React, { useEffect, useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { copyPendingEvidence, removePendingEvidence } from "../services/pendingEvidence";
import {
  outboxScope,
  queueVisitOperation,
  syncVisitOperations,
  subscribeToVisitOutbox,
} from "../services/visitOutbox";
import { VisitAction } from "./VisitAction";
import { createThemedStyles } from "../theme";
import type { FieldTrackMobileApiClient } from "../services/api";

export function VisitEvidence({
  client,
  visitId,
  tripId,
  userId,
  unplannedStopId,
}: {
  client: FieldTrackMobileApiClient;
  visitId: string;
  tripId: string;
  userId?: string;
  unplannedStopId?: string;
}) {
  const { styles } = useStyles();
  const [selection, setSelection] = useState<DocumentPicker.DocumentPickerAsset | null>(
    null
  );
  const [storagePath, setStoragePath] = useState<string | null>(null);
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const latestUploadId = useRef<string | null>(null);

  useEffect(
    () =>
      subscribeToVisitOutbox((completedTripId, operationId) => {
        if (
          completedTripId === tripId &&
          operationId &&
          operationId === latestUploadId.current
        ) {
          latestUploadId.current = null;
          setStatus("Evidence confirmed by server.");
        }
      }),
    [tripId]
  );

  useEffect(() => {
    if (!selection) return;
    return () => {
      try {
        new File(selection.uri).delete();
      } catch {
        // The temporary copy may already have been removed.
      }
    };
  }, [selection]);

  async function pick() {
    setBusy(true);
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: "application/pdf",
        copyToCacheDirectory: true,
      });
      if (result.canceled) return;
      setSelection(result.assets[0] ?? null);
      setStoragePath(null);
      setStatus("");
    } catch {
      setStatus("Could not open the document picker.");
    } finally {
      setBusy(false);
    }
  }

  async function pickPhoto(camera: boolean) {
    setBusy(true);
    try {
      if (camera && !(await ImagePicker.requestCameraPermissionsAsync()).granted)
        throw new Error(
          "Camera access is required to take a visit photo. You can also choose a photo."
        );
      const options: ImagePicker.ImagePickerOptions = {
        mediaTypes: ["images"],
        quality: 1,
      };
      const result = camera
        ? await ImagePicker.launchCameraAsync(options)
        : await ImagePicker.launchImageLibraryAsync(options);
      if (result.canceled) return;
      const photo = result.assets[0];
      if (!photo) return;
      const resize = photo.width >= photo.height ? { width: 1920 } : { height: 1920 };
      const image = await manipulateAsync(
        photo.uri,
        Math.max(photo.width, photo.height) > 1920 ? [{ resize }] : [],
        { format: SaveFormat.JPEG, compress: 0.75 }
      );
      setSelection({
        lastModified: Date.now(),
        uri: image.uri,
        name: `visit-${Date.now()}.jpg`,
        mimeType: "image/jpeg",
        size: new File(image.uri).size,
      });
      setStoragePath(null);
      setStatus("");
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Could not open the photo.");
    } finally {
      setBusy(false);
    }
  }

  async function upload() {
    if (!selection) return;
    setBusy(true);
    setStatus("Saving evidence…");
    try {
      const file = new File(selection.uri);
      const size = file.size;
      const fileType =
        selection.mimeType === "image/jpeg" ? "image/jpeg" : "application/pdf";
      if (size <= 0 || size > 26_214_400)
        throw new Error("Select a non-empty file up to 25 MiB.");
      if (userId) {
        const scope = outboxScope(client, userId);
        const id = unplannedStopId
          ? randomUUID()
          : `pdf-${Date.now()}-${Math.random().toString(36).slice(2)}`;
        copyPendingEvidence(selection.uri, id);
        latestUploadId.current = id;
        try {
          await queueVisitOperation(scope, id, tripId, {
            kind: "evidence",
            fileType,
            visitId,
            unplannedStopId,
            filename: selection.name,
            fileSize: size,
          });
        } catch (error) {
          removePendingEvidence(id);
          throw error;
        }
        setSelection(null);
        if (latestUploadId.current === id)
          setStatus("Evidence saved on device · upload pending");
        void syncVisitOperations(scope, client).catch(() => {});
        return;
      }
      let path = storagePath;
      if (!path) {
        const ticket = await client.requestEvidenceUpload(
          visitId,
          size,
          selection.name,
          fileType
        );
        const result = await expoFetch(ticket.signedUploadUrl, {
          method: "PUT",
          headers: { "Content-Type": fileType },
          body: file,
        });
        if (!result.ok) throw new Error(`Upload failed (${result.status}).`);
        path = ticket.storagePath;
        setStoragePath(path);
      }
      await client.confirmEvidenceUpload(visitId, {
        fileType,
        storagePath: path,
        fileSize: size,
        caption: selection.name,
        idempotencyKey: path.split("/").at(-1) ?? visitId,
      });
      setStatus("Evidence uploaded.");
      setSelection(null);
      setStoragePath(null);
    } catch (cause) {
      setStatus(cause instanceof Error ? cause.message : "Upload failed. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={styles.section}>
      <Text accessibilityRole="header" style={styles.title}>
        Visit evidence
      </Text>
      <View style={styles.actions}>
        <VisitAction
          title="Take visit photo"
          disabled={busy}
          onPress={() => void pickPhoto(true)}
        />
        <VisitAction
          title="Choose photo"
          disabled={busy}
          onPress={() => void pickPhoto(false)}
        />
        <VisitAction title="Choose PDF" disabled={busy} onPress={() => void pick()} />
      </View>
      {selection && (
        <Text style={styles.supportingText}>
          {selection.name}
          {selection.size ? ` · ${Math.ceil(selection.size / 1024)} KB` : ""}
        </Text>
      )}
      {selection && (
        <VisitAction
          primary
          title="Save evidence"
          disabled={busy}
          onPress={() => void upload()}
        />
      )}
      {!!status && (
        <Text style={styles.supportingText} accessibilityLiveRegion="polite">
          {status}
        </Text>
      )}
    </View>
  );
}

const useStyles = createThemedStyles((theme) =>
  StyleSheet.create({
    section: {
      borderTopWidth: 1,
      borderColor: theme.colors.borderSubtle,
      paddingTop: 12,
      gap: 8,
    },
    actions: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
    title: { color: theme.colors.textPrimary, fontWeight: "700", fontSize: 16 },
    supportingText: { color: theme.colors.textSecondary },
  })
);
