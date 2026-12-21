import { MobileConnectionError } from "../services/api";
import {
  loadVisitChecklistSnapshot,
  saveVisitChecklistSnapshot,
} from "../services/visitDrafts";
import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ActivityIndicator, StyleSheet, Text, TextInput, View } from "react-native";
import type {
  FieldTrackMobileApiClient,
  MobileChecklistItem,
  MobileVisitDetail,
} from "../services/api";
import {
  clearAnswerDraft,
  loadAnswerDraft,
  saveAnswerDraft,
} from "../services/visitDrafts";
import { VisitAction } from "./VisitAction";
import { VisitEvidence } from "./VisitEvidence";
import {
  loadQueuedChecklistAnswers,
  restoreQueuedChecklistAnswers,
  requiredChecklistComplete,
  outboxScope,
  queueVisitOperation,
  syncVisitOperations,
  subscribeToVisitOutbox,
} from "../services/visitOutbox";
import { createThemedStyles } from "../theme";

export function VisitChecklist({
  client,
  visitId,
  userId,
  tripId,
  usingCachedTrip = false,
  onCheckoutReady,
  executionChecklist,
}: {
  client: FieldTrackMobileApiClient;
  visitId: string;
  userId?: string;
  tripId: string;
  usingCachedTrip?: boolean;
  onCheckoutReady?: (visitId: string, ready: boolean) => void;
  executionChecklist?:
    | Pick<MobileChecklistItem, "questionKey" | "label" | "answerType" | "required">[]
    | null;
}) {
  const { styles, theme } = useStyles();
  const [detail, setDetail] = useState<Pick<MobileVisitDetail, "checklistItems"> | null>(
    null
  );
  const [index, setIndex] = useState(0);
  const [answer, setAnswer] = useState<MobileChecklistItem["answerValue"]>(null);
  const [error, setError] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<"pending" | "confirmed" | null>(null);
  const latestSaveId = useRef<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  const scope = userId ? outboxScope(client, userId) : null;
  useEffect(() => {
    let current = true;
    setDetail(null);
    setError(null);
    setIndex(0);
    setSaveState(null);
    latestSaveId.current = null;
    async function load() {
      const queued = scope ? await loadQueuedChecklistAnswers(scope, tripId) : [];
      let localVisitId = visitId;
      let items: MobileChecklistItem[];
      if (visitId.startsWith("local:")) {
        // Sync validates the provisional questions against the server checklist.
        const questions = [
          [
            "shelf_planogram_compliant",
            "Primary shelf display matches current planogram",
            "boolean",
            true,
          ],
          [
            "promo_signage_visible",
            "Promotional price tags and POS signage are visible",
            "boolean",
            true,
          ],
          ["out_of_stock_count", "Number of out-of-stock SKUs observed", "number", false],
        ] as const;
        items = (
          executionChecklist ??
          questions.map(([questionKey, label, answerType, required]) => ({
            questionKey,
            label,
            answerType,
            required,
          }))
        ).map((question) => ({
          id: question.questionKey,
          ...question,
          answerValue: null,
          flagged: false,
          completedAt: null,
          answerText: null,
        }));
      } else {
        const cached =
          usingCachedTrip && scope
            ? await loadVisitChecklistSnapshot(scope, visitId)
            : null;
        if (cached) {
          localVisitId = "local:" + cached.tripStopId;
          items = cached.checklistItems;
        } else
          try {
            const result = await client.getVisit(visitId);
            if (current && scope)
              await saveVisitChecklistSnapshot(scope, result).catch(() => {});
            localVisitId = "local:" + result.visit.tripStopId;
            items = result.checklistItems;
          } catch (cause) {
            if (!scope || !(cause instanceof MobileConnectionError)) throw cause;
            const snapshot = await loadVisitChecklistSnapshot(scope, visitId);
            if (!snapshot) throw cause;
            localVisitId = "local:" + snapshot.tripStopId;
            items = snapshot.checklistItems;
          }
      }
      if (current)
        setDetail({
          checklistItems: restoreQueuedChecklistAnswers(
            items,
            queued,
            visitId,
            localVisitId
          ),
        });
    }
    void load().catch((cause) => {
      if (current)
        setError(cause instanceof Error ? cause.message : "Could not load checklist.");
    });
    return () => {
      current = false;
    };
  }, [attempt, client, scope, tripId, usingCachedTrip, visitId, executionChecklist]);

  useEffect(
    () =>
      subscribeToVisitOutbox((completedTripId, operationId) => {
        if (
          completedTripId === tripId &&
          operationId &&
          operationId === latestSaveId.current
        ) {
          latestSaveId.current = null;
          setSaveState("confirmed");
        }
      }),
    [tripId]
  );

  const checkoutReady = !saving && requiredChecklistComplete(detail?.checklistItems ?? null);
  useLayoutEffect(() => {
    onCheckoutReady?.(visitId, checkoutReady);
  }, [checkoutReady, onCheckoutReady, visitId]);

  const items = detail?.checklistItems ?? [];
  const item = items[index];
  useEffect(() => {
    let current = true;
    setAnswer(item?.answerValue ?? null);
    if (item && scope) {
      void loadAnswerDraft(scope, visitId, item.id)
        .then((draft) => {
          if (current && draft) setAnswer(draft.answer);
        })
        .catch(() => {});
    }
    return () => {
      current = false;
    };
  }, [item, scope, visitId]);
  const completed = items.filter((question) => question.completedAt).length;

  async function save() {
    if (!item) return;
    const text = typeof answer === "string" ? answer.trim() : answer;
    const value =
      item.answerType === "number" && text !== null && text !== "" ? Number(text) : text;
    if (typeof value === "number" && !Number.isFinite(value)) {
      setError("Enter a valid number.");
      return;
    }
    if (item.required && (value === null || value === "")) {
      setError("Answer this required question.");
      return;
    }
    setSaving(true);
    setSaveState(null);
    setError(null);
    try {
      if (scope) {
        await saveAnswerDraft(scope, visitId, item.id, value);
        const operationId = `checklist:${visitId}:${item.id}:${Date.now()}`;
        latestSaveId.current = operationId;
        await queueVisitOperation(scope, operationId, tripId, {
          kind: "checklist",
          params: [visitId, item, value],
        });
        await clearAnswerDraft(scope, visitId, item.id).catch(() => {});
        if (latestSaveId.current === operationId) setSaveState("pending");
        setDetail(
          (current) =>
            current && {
              ...current,
              checklistItems: current.checklistItems.map((question) =>
                question.id === item.id
                  ? {
                      ...question,
                      answerValue: value,
                      completedAt:
                        value !== null && value !== "" ? new Date().toISOString() : null,
                    }
                  : question
              ),
            }
        );
        void syncVisitOperations(scope, client).catch(() => {});
      } else {
        setDetail(await client.saveChecklistAnswer(visitId, item, value));
        setSaveState("confirmed");
      }
      if (index < items.length - 1) setIndex(index + 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save answer.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <View style={styles.card}>
      <Text style={styles.title} accessibilityRole="header">
        Visit checklist{detail ? ` · ${completed}/${items.length}` : ""}
      </Text>
      {saveState && (
        <Text style={styles.supportingText} accessibilityLiveRegion="polite">
          {saveState === "pending"
            ? "Saved on device · pending sync"
            : "Answer confirmed by server"}
        </Text>
      )}
      {error && (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      )}
      {!detail &&
        (error ? (
          <VisitAction
            title="Retry checklist"
            onPress={() => setAttempt((value) => value + 1)}
          />
        ) : (
          <ActivityIndicator
            color={theme.colors.primary}
            accessibilityLabel="Loading checklist"
          />
        ))}
      {detail && !item && (
        <Text style={styles.supportingText}>No checklist questions configured.</Text>
      )}
      {item && (
        <>
          <Text style={styles.question}>
            {index + 1}. {item.label}
            {item.required ? " (required)" : ""}
          </Text>
          {item.answerType === "boolean" ? (
            <View style={styles.actions} accessibilityRole="radiogroup">
              <VisitAction
                title="Yes"
                checked={answer === true}
                disabled={saving}
                onPress={() => setAnswer(true)}
              />
              <VisitAction
                title="No"
                checked={answer === false}
                disabled={saving}
                onPress={() => setAnswer(false)}
              />
            </View>
          ) : (
            <TextInput
              accessibilityLabel={item.label}
              style={styles.input}
              keyboardType={
                item.answerType === "number" ? "numbers-and-punctuation" : "default"
              }
              value={answer === null ? "" : String(answer)}
              maxLength={500}
              editable={!saving}
              onChangeText={setAnswer}
            />
          )}
          <View style={styles.actions}>
            <VisitAction
              title="Previous"
              disabled={saving || index === 0}
              onPress={() => setIndex(index - 1)}
            />
            <VisitAction
              primary
              title={
                saving
                  ? "Saving…"
                  : index < items.length - 1
                    ? "Save and next"
                    : "Save answer"
              }
              disabled={saving}
              onPress={() => void save()}
            />
          </View>
        </>
      )}
      <VisitEvidence client={client} visitId={visitId} tripId={tripId} userId={userId} />
    </View>
  );
}

const useStyles = createThemedStyles((theme) =>
  StyleSheet.create({
    card: {
      padding: theme.space.lg,
      gap: 12,
      backgroundColor: theme.colors.surfaceCard,
      borderColor: theme.colors.borderSubtle,
      borderWidth: 1,
      borderRadius: theme.radii.card,
    },
    title: {
      color: theme.colors.textPrimary,
      fontWeight: "700",
      fontSize: theme.type.section,
    },
    supportingText: { color: theme.colors.textSecondary },
    question: { color: theme.colors.textPrimary, fontSize: 15 },
    error: { color: theme.colors.dangerText },
    input: {
      minHeight: theme.control.target,
      color: theme.colors.textPrimary,
      paddingHorizontal: 8,
      borderWidth: 1,
      borderColor: theme.colors.borderStrong,
      borderRadius: 8,
    },
    actions: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  })
);
