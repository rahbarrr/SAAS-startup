import {
  clearOperationsReports,
  operationsReportKey,
  readWorkspaceSnapshot,
  saveWorkspaceSnapshot,
  type DirectoryScope,
} from "../services/storeDirectoryCache";
import { MobileRequestError } from "../services/api";
import { memo, useEffect, useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import type { FieldTrackMobileApiClient, MobileOperationsReport } from "../services/api";
import { formatTripDates } from "../services/formatting";
import { createThemedStyles } from "../theme";
import { VisitAction } from "./VisitAction";
import { StatusDonut } from "./RouteProgress";
import { ReportTrend } from "./ReportTrend";
import { ActionSheet } from "./ActionSheet";
import { NativeIcon } from "./NativeIcon";

const ranges = [
  { value: "7d", label: "7 days" },
  { value: "30d", label: "30 days" },
  { value: "quarter", label: "This quarter" },
] as const;
type Range = (typeof ranges)[number]["value"];

export const OperationsReport = memo(function OperationsReport({
  client,
  revision,
  cacheScope,
  admin,
}: {
  client: FieldTrackMobileApiClient;
  revision: number;
  cacheScope: DirectoryScope | null;
  admin: boolean;
}) {
  const { styles, theme } = useStyles();
  const [range, setRange] = useState<Range>("30d");
  const [territory, setTerritory] = useState("");
  const [choosing, setChoosing] = useState(false);
  const resource = operationsReportKey(admin, range, territory);
  const [retry, setRetry] = useState(0);
  const [result, setResult] = useState<{
    resource: string;
    report: MobileOperationsReport | null;
    stale?: boolean;
    failed?: boolean;
  } | null>(null);
  const [selectedWeek, setSelectedWeek] = useState<string | null>(null);
  const [selectedStatus, setSelectedStatus] = useState<string | null>(null);

  useEffect(() => {
    const request = new AbortController();
    const { signal } = request;
    void (async () => {
      const saved =
        cacheScope &&
        (await readWorkspaceSnapshot<MobileOperationsReport>(cacheScope, resource).catch(
          () => null
        ));
      if (signal.aborted) return;
      if (saved) setResult({ resource, report: saved, stale: true });
      try {
        const report = await client.getOperationsReport(range, territory, signal);
        if (signal.aborted) return;
        setResult({ resource, report });
        if (cacheScope)
          void saveWorkspaceSnapshot(cacheScope, resource, report).catch(() => {});
      } catch (cause) {
        if (signal.aborted) return;
        const forbidden =
          cause instanceof MobileRequestError && [401, 403, 404].includes(cause.status);
        if (forbidden && cacheScope)
          void clearOperationsReports(cacheScope).catch(() => {});
        setResult({
          resource,
          report: forbidden ? null : saved,
          stale: !!saved && !forbidden,
          failed: true,
        });
      }
    })();
    return () => request.abort();
  }, [cacheScope, client, range, resource, retry, revision, territory]);

  const report = result?.resource === resource ? result.report : null;
  const loading = result?.resource !== resource;
  const regions = report?.territorySummary ?? [];
  // Match the reporting service's case-insensitive substring filter on visit rows.
  const visibleRegions = territory
    ? regions.filter((row) =>
        row.territory.toLowerCase().includes(territory.toLowerCase())
      )
    : regions;
  const { weeks, max, trend, series, total } = useMemo(() => {
    const weeks = report?.weeklyVisitsTrend ?? [];
    const colors = [
      theme.colors.primary,
      theme.colors.emeraldText,
      theme.colors.warningText,
      theme.colors.textSecondary,
      theme.colors.dangerText,
      theme.colors.borderStrong,
      theme.colors.obsidianHero,
    ];
    const series = (report?.tripsByStatus ?? [])
      .filter(({ count }) => count > 0)
      .map((status, index) => ({
        ...status,
        color: colors[index % colors.length] ?? theme.colors.primary,
      }));
    return {
      weeks,
      max: Math.max(1, ...weeks.map(({ target }) => target)),
      trend: weeks.map(({ visits, target }) => (target ? visits / target : 0)),
      series,
      total: series.reduce((count, status) => count + status.count, 0),
    };
  }, [report, theme]);

  return (
    <View style={styles.section}>
      <Text accessibilityRole="header" style={styles.heading}>
        Visit performance
      </Text>
      {report && result?.stale && (
        <Text accessibilityLiveRegion="polite" style={styles.support}>
          {result.failed
            ? "Could not refresh. Showing last saved report."
            : "Refreshing saved report…"}
        </Text>
      )}
      <View accessibilityRole="radiogroup" style={styles.filters}>
        {ranges.map(({ label, value }) => (
          <VisitAction
            key={value}
            title={label}
            checked={range === value}
            onPress={() => {
              if (range === value) return;
              setSelectedWeek(null);
              setSelectedStatus(null);
              setResult(null);
              setRange(value);
            }}
          />
        ))}
      </View>
      <Pressable
        style={styles.regionFilter}
        accessibilityRole="button"
        accessibilityLabel={territory || "All territories"}
        accessibilityHint="Filter visits by territory"
        accessibilityState={{
          expanded: choosing,
          disabled: !territory && !regions.length,
        }}
        disabled={!territory && !regions.length}
        onPress={() => setChoosing(true)}
        android_ripple={{ color: theme.colors.primarySoft }}
      >
        <Text style={styles.filterLabel}>{territory || "All territories"}</Text>
        <NativeIcon name="next" color={theme.colors.link} size={18} />
      </Pressable>
      {choosing && (
        <ActionSheet visible onClose={() => setChoosing(false)}>
          <View style={styles.section}>
            <Text accessibilityRole="header" style={styles.heading}>
              Filter by territory
            </Text>
            <View accessibilityRole="radiogroup">
              {[
                "",
                ...regions
                  .map((row) => row.territory)
                  .filter((name) => name && name !== "all"),
              ].map((name) => (
                <Pressable
                  key={name}
                  accessibilityRole="radio"
                  accessibilityLabel={name || "All territories"}
                  accessibilityState={{ checked: name === territory }}
                  android_ripple={{ color: theme.colors.primarySoft }}
                  style={styles.regionFilter}
                  onPress={() => {
                    setChoosing(false);
                    if (territory === name) return;
                    setSelectedWeek(null);
                    setSelectedStatus(null);
                    setTerritory(name);
                  }}
                >
                  <Text style={styles.filterLabel}>{name || "All territories"}</Text>
                  {name === territory && (
                    <NativeIcon name="check" color={theme.colors.link} />
                  )}
                </Pressable>
              ))}
            </View>
            <VisitAction title="Cancel" onPress={() => setChoosing(false)} />
          </View>
        </ActionSheet>
      )}
      {loading ? (
        <View
          accessible
          accessibilityLabel="Loading visit report"
          accessibilityState={{ busy: true }}
          style={styles.section}
        >
          <View style={[styles.skeleton, { width: "65%" }]} />
          <View style={[styles.skeleton, { height: 74 }]} />
          <View style={styles.card}>
            <View style={[styles.skeleton, { width: "70%" }]} />
            {[78, 100, 62].map((width) => (
              <View key={width} style={[styles.skeleton, { width: `${width}%` }]} />
            ))}
          </View>
        </View>
      ) : report ? (
        <>
          <Text style={styles.support}>
            Trips starting{" "}
            {formatTripDates(
              report.timeWindow.startDateFrom,
              report.timeWindow.startDateTo
            )}{" "}
            · UTC
          </Text>
          <View style={styles.card}>
            <View style={styles.facts}>
              <View style={styles.fact}>
                <Text style={styles.number}>{report.kpis.overdueVisitsCount}</Text>
                <Text style={styles.support}>Overdue visits</Text>
              </View>
              {admin && !territory && (
                <View style={styles.fact}>
                  <Text style={styles.number}>{report.kpis.activeStoresCount}</Text>
                  <Text style={styles.support}>Active stores</Text>
                </View>
              )}
            </View>
          </View>
          <View style={styles.card}>
            <Text style={styles.title} accessibilityRole="header">
              Weekly visit completion
            </Text>
            {weeks.length === 0 ? (
              <Text style={styles.support}>No scheduled visits in this period.</Text>
            ) : (
              <>
                <Text style={styles.support}>
                  Completed out of planned, grouped by trip start week.
                </Text>
                {weeks.length > 1 && (
                  <>
                    <Text style={styles.support}>Completion rate by week</Text>
                    <ReportTrend values={trend} />
                  </>
                )}
                {weeks.map(({ week, visits, target }) => {
                  const selected = selectedWeek === week;
                  const label = formatTripDates(week, week);
                  return (
                    <Pressable
                      key={week}
                      accessibilityRole="button"
                      accessibilityLabel={`Week of ${label}, ${visits} of ${target} visits complete`}
                      accessibilityState={{ expanded: selected }}
                      android_ripple={{ color: theme.colors.primarySoft }}
                      onPress={() => setSelectedWeek(selected ? null : week)}
                      style={[styles.chartRow, selected && styles.selected]}
                    >
                      <View style={styles.rowLabels}>
                        <Text style={styles.support}>{label}</Text>
                        <Text style={styles.count}>
                          {visits} / {target}
                        </Text>
                      </View>
                      <View style={[styles.bar, { width: `${(target / max) * 100}%` }]}>
                        <View
                          style={[
                            styles.complete,
                            { width: target ? `${(visits / target) * 100}%` : "0%" },
                          ]}
                        />
                      </View>
                      {selected && (
                        <Text style={styles.support} accessibilityLiveRegion="polite">
                          {target - visits} not completed
                        </Text>
                      )}
                    </Pressable>
                  );
                })}
              </>
            )}
          </View>
          <View style={styles.section}>
            <Text style={styles.title} accessibilityRole="header">
              Regional coverage
            </Text>
            {visibleRegions.length === 0 && (
              <Text style={styles.support}>No regional data for this selection.</Text>
            )}
            {visibleRegions.map((row) => (
              <View key={row.territory} accessible style={styles.regionRow}>
                <Text style={styles.filterLabel}>{row.territory}</Text>
                <Text style={styles.count}>
                  {row.completedVisits} of {row.scheduledVisits} visits completed
                </Text>
                <Text style={styles.support}>
                  {row.visitedStores} of {row.storeCount} stores visited
                  {row.storeCount ? ` · ${row.coveragePercentage}% coverage` : ""}
                </Text>
              </View>
            ))}
          </View>
          {/* Trip totals on the server cover all territories. */}
          {!territory && (
            <View style={styles.card}>
              <View style={styles.statusHeading}>
                <View style={styles.fact}>
                  <Text style={styles.title} accessibilityRole="header">
                    Trips by status
                  </Text>
                  {total > 0 && (
                    <Text style={styles.support}>
                      {total} {total === 1 ? "trip" : "trips"}
                    </Text>
                  )}
                </View>
                {total > 0 && <StatusDonut segments={series} />}
              </View>
              {total === 0 && (
                <Text style={styles.support}>No trips in this period.</Text>
              )}
              {series.map(({ status, label, count, color }) => {
                const selected = selectedStatus === status;
                const percentage = Math.round((count * 100) / total);
                return (
                  <Pressable
                    key={status}
                    accessibilityRole="button"
                    accessibilityLabel={`${label}, ${count} of ${total} trips`}
                    accessibilityState={{ expanded: selected }}
                    onPress={() => setSelectedStatus(selected ? null : status)}
                    android_ripple={{ color: theme.colors.primarySoft }}
                    style={[styles.chartRow, selected && styles.selected]}
                  >
                    <View style={styles.rowLabels}>
                      <Text style={styles.support}>{label}</Text>
                      <Text style={styles.count}>{count}</Text>
                    </View>
                    <View style={styles.bar}>
                      <View
                        style={[
                          styles.complete,
                          { width: `${(count * 100) / total}%`, backgroundColor: color },
                        ]}
                      />
                    </View>
                    {selected && (
                      <Text accessibilityLiveRegion="polite" style={styles.support}>
                        {percentage}% of trips in this period
                      </Text>
                    )}
                  </Pressable>
                );
              })}
            </View>
          )}
          {result?.failed && (
            <VisitAction
              title="Retry report"
              onPress={() => setRetry((value) => value + 1)}
            />
          )}
        </>
      ) : (
        <>
          <Text accessibilityRole="alert" style={styles.support}>
            Could not load this report.
          </Text>
          <VisitAction
            title="Retry report"
            onPress={() => {
              setResult(null);
              setRetry((value) => value + 1);
            }}
          />
        </>
      )}
    </View>
  );
});

const useStyles = createThemedStyles((theme) =>
  StyleSheet.create({
    section: { gap: theme.space.md },
    filters: { flexDirection: "row", flexWrap: "wrap", gap: theme.space.sm },
    regionFilter: {
      minHeight: theme.control.target,
      paddingVertical: 8,
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: theme.colors.borderStrong,
    },
    regionRow: {
      gap: 4,
      paddingVertical: 8,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: theme.colors.borderSubtle,
    },
    filterLabel: {
      flexShrink: 1,
      flexGrow: 1,
      color: theme.colors.textPrimary,
      fontWeight: "600",
      fontSize: 15,
    },
    skeleton: { height: 18, borderRadius: 4, backgroundColor: theme.colors.borderSubtle },
    heading: {
      fontSize: theme.type.section,
      color: theme.colors.textPrimary,
      fontWeight: "600",
    },
    title: {
      fontSize: theme.type.card,
      color: theme.colors.textPrimary,
      fontWeight: "600",
    },
    support: {
      fontSize: theme.type.supporting,
      color: theme.colors.textSecondary,
      flexShrink: 1,
    },
    count: {
      fontSize: theme.type.supporting,
      fontVariant: ["tabular-nums"],
      color: theme.colors.textPrimary,
    },
    facts: { flexDirection: "row", flexWrap: "wrap", gap: theme.space.xl },
    fact: { flexShrink: 1 },
    statusHeading: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "center",
      gap: theme.space.md,
    },
    number: {
      fontSize: theme.type.metric,
      fontVariant: ["tabular-nums"],
      fontWeight: "600",
      color: theme.colors.textPrimary,
    },
    card: {
      backgroundColor: theme.colors.surfaceCard,
      borderColor: theme.colors.borderSubtle,
      borderWidth: 1,
      borderRadius: theme.radii.card,
      padding: theme.space.lg,
      gap: theme.space.sm,
    },
    chartRow: {
      minHeight: theme.control.target,
      padding: theme.space.sm,
      borderRadius: theme.radii.input,
      overflow: "hidden",
      gap: theme.space.xs,
    },
    rowLabels: {
      flexDirection: "row",
      justifyContent: "space-between",
      gap: theme.space.sm,
    },
    selected: { backgroundColor: theme.colors.primarySoft },
    bar: {
      height: 8,
      borderRadius: 4,
      backgroundColor: theme.colors.borderSubtle,
      overflow: "hidden",
    },
    complete: { height: "100%", backgroundColor: theme.colors.primary },
  })
);
