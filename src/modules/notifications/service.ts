import "server-only";
import { formatUtcTimestamp } from "@/lib/ux/formatting-and-resilience";
import { AppError } from "@/lib/http/envelope";
import { resolveTenantContext } from "@/modules/tenancy/authorization";
import type { AuthenticatedUser } from "@/modules/tenancy/domain";
import type { TenancyRepository } from "@/modules/tenancy/repository";
import {
  deriveInAppNotificationsFromCommittedEvents,
  type InAppNotification,
  type InAppNotificationsOverview,
  type NotificationReadReceipt,
} from "./domain";
import type { NotificationsRepository } from "./repository";
import { listNotificationsQuerySchema, markNotificationReadInputSchema } from "./schemas";

export async function listInAppNotificationsForOrg(params: {
  user: AuthenticatedUser | null;
  candidateOrgId: unknown;
  rawQuery: unknown;
  tenancyRepository: TenancyRepository;
  notificationsRepository: NotificationsRepository;
}): Promise<InAppNotificationsOverview> {
  const context = await resolveTenantContext({
    user: params.user,
    candidateOrgId: params.candidateOrgId,
    repository: params.tenancyRepository,
  });

  const query = listNotificationsQuerySchema.parse(params.rawQuery ?? {});
  const dataset =
    await params.notificationsRepository.loadOrgCommittedNotificationDataset({
      orgId: context.orgId,
      userId: context.user.id,
    });

  const overview = deriveInAppNotificationsFromCommittedEvents({
    orgId: context.orgId,
    recipientUserId: context.user.id,
    recipientRole: context.role,
    trips: dataset.trips,
    auditEvents: dataset.auditEvents,
    readReceipts: dataset.readReceipts,
    onlyUnread: query.onlyUnread,
  });

  const followUps: InAppNotification[] = (dataset.followUpNotices ?? []).map(
    (notice) => ({
      id: `notif:${notice.id}`,
      auditEventId: notice.id,
      orgId: context.orgId,
      tripId: null,
      tripTitle: "",
      tripTitleTruncated: "",
      tripDateRangeUtcLabel: "",
      tripStatus: null,
      actorUserId: null,
      recipientUserId: context.user.id,
      eventType: "follow_up_assigned",
      category: "workflow_event",
      title: "Follow-up assigned",
      message: "Open your assigned follow-up to see what needs attention.",
      actionHref: `/trips#follow-up-${notice.follow_up_id}`,
      createdAt: notice.created_at,
      createdAtUtcLabel: formatUtcTimestamp(notice.created_at),
      isRead: notice.read_at !== null,
      readAt: notice.read_at,
      deliveryChannel: overview.deliveryChannel,
      externalProvidersConfigured: overview.externalProvidersConfigured,
      externalDeliveryDisclaimer: overview.externalDeliveryDisclaimer,
    })
  );
  const items = [
    ...overview.items,
    ...followUps.filter((item) => !query.onlyUnread || !item.isRead),
  ].sort(
    (a, b) =>
      Date.parse(b.createdAt) - Date.parse(a.createdAt) || a.id.localeCompare(b.id)
  );
  return {
    ...overview,
    items: items.slice(0, query.limit),
    unreadCount: overview.unreadCount + followUps.filter((item) => !item.isRead).length,
    totalCount: overview.totalCount + followUps.length,
  };
}

export async function markInAppNotificationReadForOrg(params: {
  user: AuthenticatedUser | null;
  candidateOrgId: unknown;
  rawInput: unknown;
  tenancyRepository: TenancyRepository;
  notificationsRepository: NotificationsRepository;
}): Promise<NotificationReadReceipt> {
  const context = await resolveTenantContext({
    user: params.user,
    candidateOrgId: params.candidateOrgId,
    repository: params.tenancyRepository,
  });

  const input = markNotificationReadInputSchema.parse(params.rawInput ?? {});
  const dataset =
    await params.notificationsRepository.loadOrgCommittedNotificationDataset({
      orgId: context.orgId,
      userId: context.user.id,
    });

  const overview = deriveInAppNotificationsFromCommittedEvents({
    orgId: context.orgId,
    recipientUserId: context.user.id,
    recipientRole: context.role,
    trips: dataset.trips,
    auditEvents: dataset.auditEvents,
    readReceipts: dataset.readReceipts,
  });

  if (input.action === "mark_all_read") {
    const unreadEventIds = overview.items
      .filter((item) => !item.isRead)
      .map((item) => item.auditEventId);

    await params.notificationsRepository.markFollowUpNoticesRead?.(
      context.orgId,
      context.user.id,
      (dataset.followUpNotices ?? [])
        .filter((item) => !item.read_at)
        .map((item) => item.id)
    );
    const nowIso = new Date().toISOString();
    if (unreadEventIds.length > 0) {
      await params.notificationsRepository.markAllNotificationsReadForOrg({
        orgId: context.orgId,
        userId: context.user.id,
        auditEventIds: unreadEventIds,
      });
    }

    return {
      orgId: context.orgId,
      auditEventId: "00000000-0000-0000-0000-000000000000",
      userId: context.user.id,
      readAt: nowIso,
    };
  }

  const followUp = dataset.followUpNotices?.find(
    (item) => item.id === input.auditEventId
  );
  if (followUp && params.notificationsRepository.markFollowUpNoticesRead) {
    if (!followUp.read_at) {
      await params.notificationsRepository.markFollowUpNoticesRead(
        context.orgId,
        context.user.id,
        [followUp.id]
      );
    }
    return {
      orgId: context.orgId,
      userId: context.user.id,
      auditEventId: followUp.id,
      readAt: followUp.read_at ?? new Date().toISOString(),
    };
  }

  const targetNotification = overview.items.find(
    (item) => item.auditEventId === input.auditEventId
  );

  if (!targetNotification) {
    throw new AppError(
      "FORBIDDEN_RESOURCE_ACCESS",
      "You do not have permission to access this notification",
      403
    );
  }

  return params.notificationsRepository.markNotificationReadIdempotent({
    orgId: context.orgId,
    userId: context.user.id,
    auditEventId: input.auditEventId,
  });
}
