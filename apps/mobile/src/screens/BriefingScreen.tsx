import { useEffect, useMemo, useRef, useState } from "react";
import { FlatList, StyleSheet, Text, View } from "react-native";
import NetInfo from "@react-native-community/netinfo";
import { WorkspaceHeader } from "../components/WorkspaceHeader";
import { VisitAction } from "../components/VisitAction";
import { FieldTrackMobileApiClient, MobileRequestError } from "../services/api";
import { formatTimestamp } from "../services/formatting";
import {
  readWorkspaceSnapshot,
  saveWorkspaceSnapshot,
  type DirectoryScope,
} from "../services/storeDirectoryCache";
import { createThemedStyles } from "../theme";
import type { MobileAuthSession } from "../types";

type Briefing = Awaited<ReturnType<FieldTrackMobileApiClient["getDailyBriefing"]>>;
type Decision = "accepted" | "dismissed";
const resource = "admin:daily-briefing";

export function BriefingScreen({
  session,
  scope,
  onBack,
}: {
  session: MobileAuthSession;
  scope: DirectoryScope;
  onBack: () => void;
}) {
  const { styles } = useStyles();
  const client = useMemo(
    () =>
      new FieldTrackMobileApiClient({
        authToken: session.accessToken,
        baseUrl: session.baseUrl,
        orgId: session.activeOrgId ?? "",
      }),
    [session.accessToken, session.activeOrgId, session.baseUrl]
  );
  const [report, setReport] = useState<Briefing>();
  const [loading, setLoading] = useState(true);
  const [stale, setStale] = useState(true);
  const [error, setError] = useState("");
  const [revision, refresh] = useState(0);
  const [writing, setWriting] = useState("");
  const [decisions, setDecisions] = useState<Record<string, Decision>>({});
  const sending = useRef(false);
  function retry() {
    if (!sending.current) refresh((previous) => previous + 1);
  }
  useEffect(() => {
    let offline = false;
    return NetInfo.addEventListener(({ isConnected }) => {
      if (offline && isConnected) retry();
      offline = isConnected === false;
    });
  }, []);
  useEffect(() => {
    const request = new AbortController();
    const signal = request.signal;
    setError("");
    setLoading(true);
    setStale(true);
    void (async () => {
      try {
        const cached = await readWorkspaceSnapshot<Briefing>(scope, resource).catch(
          () => null
        );
        if (signal.aborted) return;
        if (cached && cached.orgId === session.activeOrgId) setReport(cached);
        const next = await client.getDailyBriefing(signal);
        if (signal.aborted) return;
        setReport(next);
        setStale(false);
        void saveWorkspaceSnapshot(scope, resource, next).catch(() => {});
      } catch (cause) {
        if (signal.aborted) return;
        if (
          cause instanceof MobileRequestError &&
          [401, 403, 404].includes(cause.status)
        ) {
          setReport(undefined);
          void saveWorkspaceSnapshot(scope, resource, null).catch(() => {});
        }
        setError("Could not refresh the briefing. Check your connection and access.");
      } finally {
        if (!signal.aborted) setLoading(false);
      }
    })();
    return () => request.abort();
  }, [scope, client, revision, session.activeOrgId]);

  async function decide(id: string, status: Decision) {
    const key = `${report?.briefingDate}:${id}`;
    if (!report || stale || loading || sending.current || decisions[key]) return;
    sending.current = true;
    setWriting(id);
    setError("");
    try {
      await client.reviewBriefingAction(id, status);
      setDecisions((previous) => ({ ...previous, [key]: status }));
    } catch (cause) {
      if (cause instanceof MobileRequestError && [401, 403].includes(cause.status)) {
        setReport(undefined);
        setStale(true);
        await saveWorkspaceSnapshot(scope, resource, null).catch(() => {});
      }
      setError(
        "The decision could not be confirmed. Check the audit log before retrying."
      );
    } finally {
      setWriting("");
      sending.current = false;
    }
  }
  return (
    <FlatList
      contentContainerStyle={styles.page}
      refreshing={loading && !!report}
      onRefresh={retry}
      data={report?.recommendedActions ?? []}
      keyExtractor={(item) => item.id}
      ListHeaderComponent={
        <View style={styles.section}>
          <WorkspaceHeader
            title="Daily briefing"
            context="Operations"
            onBack={onBack}
            backLabel="Back to overview"
          />
          {!!error && (
            <View>
              <Text accessibilityRole="alert" style={styles.error}>
                {error}
              </Text>
              <VisitAction title="Retry" onPress={retry} />
            </View>
          )}
          {loading && !report && (
            <View
              accessible
              accessibilityLabel="Loading briefing"
              accessibilityState={{ busy: true }}
              style={styles.section}
            >
              <View style={styles.skeleton} />
              <View style={styles.skeleton} />
              <View style={styles.skeleton} />
            </View>
          )}
          {report && (
            <>
              <Text accessibilityLiveRegion="polite" style={styles.meta}>
                {stale ? "Saved briefing" : "Updated"} ·{" "}
                {formatTimestamp(report.retrievedAt)}
              </Text>
              <Text accessibilityRole="header" style={styles.title}>
                {report.summaryHeadline}
              </Text>
              <Text style={styles.text}>{report.executiveSummary}</Text>
              {!report.dataCompleteness.hasSufficientData && (
                <Text style={styles.meta}>{report.dataCompleteness.explanation}</Text>
              )}
              {(
                [
                  ["Trips today", report.metrics.tripsScheduledToday],
                  ["Visits today", report.metrics.visitsScheduledToday],
                  ["Completed visits", report.metrics.completedVisitsCount],
                  ["Overdue", report.metrics.overdueVisitsCount],
                  ["Pending approvals", report.metrics.pendingApprovalsCount],
                  ["Missing evidence", report.metrics.missingEvidenceCount],
                  ["Unfinished checklists", report.metrics.unfinishedChecklistsCount],
                ] as const
              ).map(([label, count]) => (
                <View style={styles.row} key={label}>
                  <Text style={[styles.text, styles.label]}>{label}</Text>
                  <Text style={styles.strong}>{count}</Text>
                </View>
              ))}
              {!!report.criticalExceptions.length && (
                <Text accessibilityRole="header" style={styles.title}>
                  Needs attention
                </Text>
              )}
              {report.criticalExceptions.map((item) => (
                <View style={styles.item} key={item.id}>
                  <Text style={styles.strong}>{item.title}</Text>
                  <Text style={styles.meta}>
                    {item.severity} · {item.detail}
                  </Text>
                </View>
              ))}
              <Text accessibilityRole="header" style={styles.title}>
                Suggested follow-ups
              </Text>
              <Text style={styles.meta}>
                Accepting a suggestion records your decision. It does not change
                assignments or send messages.
              </Text>
            </>
          )}
        </View>
      }
      ListEmptyComponent={
        report ? (
          <Text style={styles.text}>No suggested follow-ups today.</Text>
        ) : undefined
      }
      renderItem={({ item }) => {
        const status = decisions[`${report?.briefingDate}:${item.id}`] ?? item.status;
        return (
          <View style={styles.item}>
            <Text style={styles.strong}>{item.title}</Text>
            <Text style={styles.text}>{item.rationale}</Text>
            {status !== "pending" ? (
              <Text accessibilityLiveRegion="polite" style={styles.meta}>
                {status === "accepted" ? "Accepted" : "Dismissed"}
              </Text>
            ) : (
              !stale && (
                <View style={styles.actions}>
                  <VisitAction
                    title={writing === item.id ? "Saving…" : "Accept"}
                    disabled={!!writing}
                    onPress={() => void decide(item.id, "accepted")}
                  />
                  <VisitAction
                    title="Dismiss"
                    disabled={!!writing}
                    onPress={() => void decide(item.id, "dismissed")}
                  />
                </View>
              )
            )}
          </View>
        );
      }}
      ListFooterComponent={
        report ? (
          <View style={styles.section}>
            {report.workloadImbalances.length > 0 && (
              <Text accessibilityRole="header" style={styles.title}>
                Workload
              </Text>
            )}
            {report.workloadImbalances.map((person) => (
              <View key={person.repUserId} style={styles.item}>
                <Text style={styles.strong}>
                  {person.repName} · {person.status}
                </Text>
                <Text style={styles.meta}>
                  {person.completedVisitsCount} completed ·{" "}
                  {person.outstandingAssignments} outstanding
                </Text>
                <Text style={styles.text}>{person.note}</Text>
              </View>
            ))}
            <Text style={styles.meta}>
              {report.modelUsed} · {report.aiDisclaimer}
            </Text>
          </View>
        ) : undefined
      }
    />
  );
}
const useStyles = createThemedStyles((theme) =>
  StyleSheet.create({
    page: { width: "100%", maxWidth: 720, alignSelf: "center", padding: 16, gap: 8 },
    section: { gap: 8 },
    item: {
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderColor: theme.colors.borderSubtle,
      gap: 6,
      paddingVertical: 8,
    },
    row: {
      flexDirection: "row",
      gap: 12,
      alignItems: "center",
      paddingVertical: 4,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderColor: theme.colors.borderSubtle,
    },
    label: { flex: 1 },
    title: {
      fontSize: theme.type.section,
      color: theme.colors.textPrimary,
      fontWeight: "700",
      marginTop: 6,
    },
    strong: {
      fontSize: theme.type.body,
      color: theme.colors.textPrimary,
      fontWeight: "600",
    },
    text: { fontSize: theme.type.body, color: theme.colors.textPrimary },
    meta: { fontSize: theme.type.supporting, color: theme.colors.textSecondary },
    error: { color: theme.colors.dangerText },
    actions: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
    skeleton: { height: 48, borderRadius: 6, backgroundColor: theme.colors.primarySoft },
  })
);
