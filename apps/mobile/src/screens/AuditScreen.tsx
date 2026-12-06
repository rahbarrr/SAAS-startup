import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppState, FlatList, StyleSheet, Text, View } from "react-native";
import NetInfo from "@react-native-community/netinfo";
import { VisitAction } from "../components/VisitAction";
import { WorkspaceHeader } from "../components/WorkspaceHeader";
import {
  FieldTrackMobileApiClient,
  MobileConnectionError,
  MobileRequestError,
  type MobileAuditEvent,
} from "../services/api";
import { formatTimestamp } from "../services/formatting";
import {
  readWorkspaceSnapshot,
  saveWorkspaceSnapshot,
  type DirectoryScope,
} from "../services/storeDirectoryCache";
import { createThemedStyles } from "../theme";
import type { MobileAuthSession } from "../types";

const resource = "audit-summary";
type Page = Awaited<ReturnType<FieldTrackMobileApiClient["listAuditPage"]>>;

export function AuditScreen({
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
        orgId: session.activeOrgId ?? "",
        baseUrl: session.baseUrl,
        authToken: session.accessToken,
      }),
    [session.activeOrgId, session.baseUrl, session.accessToken]
  );
  const [result, setResult] = useState<Page | null>(null);
  const [busy, setBusy] = useState(true);
  const [stale, setStale] = useState(false);
  const [error, setError] = useState<string>();
  const [revision, setRevision] = useState(0);
  const pending = useRef<AbortController | null>(null);

  useEffect(() => {
    let wasOnline: boolean | null = null;
    const unsubscribe = NetInfo.addEventListener(({ isConnected }) => {
      if (wasOnline === false && isConnected) setRevision((value) => value + 1);
      wasOnline = isConnected;
    });
    const listener = AppState.addEventListener("change", (state) => {
      if (state === "active") setRevision((value) => value + 1);
    });
    return () => {
      unsubscribe();
      listener.remove();
    };
  }, []);

  const load = useCallback(
    async (request: AbortController, cursor?: string) => {
      setBusy(true);
      setError(undefined);
      try {
        const next = await client.listAuditPage(cursor, request.signal);
        if (request.signal.aborted) return;
        setResult((previous) =>
          cursor && previous
            ? {
                ...next,
                items: [
                  ...previous.items,
                  ...next.items.filter(
                    ({ id }) => !previous.items.some((item) => item.id === id)
                  ),
                ],
              }
            : next
        );
        setStale(false);
        if (!cursor)
          void saveWorkspaceSnapshot(scope, resource, {
            items: next.items,
            nextCursor: null,
          }).catch(() => {});
      } catch (cause) {
        if (request.signal.aborted) return;
        if (cause instanceof MobileRequestError && [401, 403].includes(cause.status)) {
          setResult(null);
          setStale(false);
          void saveWorkspaceSnapshot(scope, resource, null).catch(() => {});
        }
        setError(
          cause instanceof MobileConnectionError
            ? "The workspace is offline. Reconnect to refresh the audit log."
            : cause instanceof Error
              ? cause.message
              : "Could not load the audit log."
        );
      } finally {
        if (!request.signal.aborted) {
          setBusy(false);
          if (pending.current === request) pending.current = null;
        }
      }
    },
    [client, scope]
  );

  useEffect(() => {
    pending.current?.abort();
    const request = new AbortController();
    pending.current = request;
    void readWorkspaceSnapshot<Page>(scope, resource)
      .catch(() => null)
      .then((saved) => {
        if (request.signal.aborted) return;
        if (saved) {
          setResult((previous) => previous ?? saved);
          setStale(true);
        }
        void load(request);
      });
    return () => {
      pending.current?.abort();
      pending.current = null;
    };
  }, [load, revision, scope]);

  return (
    <FlatList<MobileAuditEvent>
      data={result?.items}
      keyExtractor={({ id }) => id}
      contentContainerStyle={styles.page}
      refreshing={busy && !!result}
      onRefresh={() => setRevision((value) => value + 1)}
      ListHeaderComponent={
        <View style={styles.header}>
          <WorkspaceHeader
            title="Audit log"
            onBack={onBack}
            backLabel="Back to settings"
          />
          {stale && <Text style={styles.support}>Showing saved audit summaries</Text>}
          {error && (
            <>
              <Text style={styles.error} accessibilityRole="alert">
                {error}
              </Text>
              <VisitAction
                title="Retry"
                onPress={() => setRevision((value) => value + 1)}
              />
            </>
          )}
          {busy && !result && (
            <View
              accessible
              accessibilityLabel="Loading audit events"
              accessibilityState={{ busy: true }}
            >
              {[0, 1, 2].map((id) => (
                <View key={id} style={styles.skeleton} />
              ))}
            </View>
          )}
          {!busy && !error && !result?.items.length && (
            <Text style={styles.support}>No audit events yet.</Text>
          )}
        </View>
      }
      renderItem={({ item }) => (
        <View style={styles.row}>
          <Text style={styles.title}>{item.actionType.replaceAll(/[._]/g, " ")}</Text>
          <Text style={styles.support}>
            {[
              item.entityType.replaceAll("_", " "),
              item.actorRole?.replaceAll("_", " "),
              formatTimestamp(item.createdAt),
            ]
              .filter(Boolean)
              .join(" · ")}
          </Text>
        </View>
      )}
      ListFooterComponent={
        result?.nextCursor && !error ? (
          <VisitAction
            title="Load more events"
            disabled={busy}
            onPress={() => {
              if (pending.current || !result.nextCursor) return;
              const request = new AbortController();
              pending.current = request;
              void load(request, result.nextCursor);
            }}
          />
        ) : undefined
      }
    />
  );
}

const useStyles = createThemedStyles((theme) =>
  StyleSheet.create({
    page: {
      paddingHorizontal: 16,
      paddingBottom: 24,
      width: "100%",
      maxWidth: 760,
      alignSelf: "center",
    },
    header: { gap: 8, paddingBottom: 8 },
    row: {
      paddingVertical: 12,
      gap: 4,
      minHeight: 56,
      borderBottomColor: theme.colors.borderSubtle,
      borderBottomWidth: StyleSheet.hairlineWidth,
    },
    title: {
      color: theme.colors.textPrimary,
      fontSize: 16,
      fontWeight: "600",
      textTransform: "capitalize",
    },
    support: { color: theme.colors.textSecondary, fontSize: 14 },
    error: { color: theme.colors.dangerText, fontSize: 14 },
    skeleton: {
      height: 42,
      backgroundColor: theme.colors.primarySoft,
      marginBottom: 8,
      borderRadius: theme.radii.input,
    },
  })
);
