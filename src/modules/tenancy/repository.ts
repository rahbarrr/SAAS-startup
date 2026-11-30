import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  AppError,
  type CursorPaginationMeta,
  decodeCursor,
  encodeCursor,
  throwIfBillingEntitlementError,
} from "@/lib/http/envelope";
import { logger } from "@/lib/observability/logger";
import type {
  DbOrganizationInvitationRow,
  DbOrganizationMemberRow,
  DbOrganizationRow,
} from "@/types/database";
import type {
  AuthenticatedUser,
  MemberProfile,
  MembershipStatus,
  Organization,
  OrganizationInvitation,
  OrganizationMembership,
  OrgRole,
  UserOrganizationSummary,
} from "./domain";
import type {
  AddOrgMemberInput,
  CreateOrganizationInput,
  ListOrgMembersQuery,
  UpdateOrgMemberInput,
} from "./schemas";

export interface PaginatedMembersResult {
  items: OrganizationMembership[];
  pagination: CursorPaginationMeta;
}

export interface CreateInvitationRecordInput {
  orgId: string;
  invitedBy: string;
  invitedEmail: string;
  role: OrgRole;
  tokenHash: string;
  expiresAt: string;
  tokenCiphertext?: string | null;
}

export interface TenancyRepository {
  getMembershipByUserAndOrg(
    userId: string,
    orgId: string
  ): Promise<OrganizationMembership | null>;
  listUserOrganizations(userId: string): Promise<UserOrganizationSummary[]>;
  createOrganizationWithOwner(
    userId: string,
    input: CreateOrganizationInput
  ): Promise<Organization>;
  listOrgMembers(
    orgId: string,
    query: ListOrgMembersQuery,
    assignedToUserId?: string
  ): Promise<PaginatedMembersResult>;
  addOrgMember(orgId: string, input: AddOrgMemberInput): Promise<OrganizationMembership>;
  updateOrgMember?(
    orgId: string,
    input: UpdateOrgMemberInput,
    actorUserId?: string
  ): Promise<OrganizationMembership>;
  createOrgInvitation(
    input: CreateInvitationRecordInput
  ): Promise<OrganizationInvitation>;
  acceptOrgInvitationByTokenHash(params: {
    user: AuthenticatedUser;
    tokenHash: string;
    nowIso?: string;
  }): Promise<OrganizationMembership>;
  getProfilesByUserIds?(userIds: string[]): Promise<Record<string, MemberProfile>>;
  isEmailActiveMemberOfOrg?(orgId: string, email: string): Promise<boolean>;
}

function mapOrganizationRow(row: DbOrganizationRow): Organization {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    status: row.status,
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    industry: row.industry,
    companySize: row.company_size,
    country: row.country,
    website: row.website,
    phone: row.phone,
  };
}

function mapMembershipRow(row: DbOrganizationMemberRow): OrganizationMembership {
  return {
    id: row.id,
    orgId: row.organization_id,
    userId: row.user_id,
    role: row.role,
    status: row.status,
    managerUserId: row.manager_user_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapInvitationRow(row: DbOrganizationInvitationRow): OrganizationInvitation {
  return {
    id: row.id,
    orgId: row.organization_id,
    invitedEmail: row.invited_email,
    role: row.role,
    tokenHash: row.token_hash,
    invitedBy: row.invited_by,
    status: row.status,
    expiresAt: row.expires_at,
    acceptedAt: row.accepted_at,
    acceptedBy: row.accepted_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export class SupabaseTenancyRepository implements TenancyRepository {
  constructor(private readonly supabase: SupabaseClient) {}

  private throwIfOnboardingSchemaError(error: {
    code?: string | null;
    message?: string | null;
  }): void {
    const errorCode = error.code ?? "";
    const msg = error.message ?? "";
    if (
      !["PGRST202", "PGRST204", "42703", "42P01", "42883"].includes(errorCode) &&
      !msg.includes("does not exist") &&
      !msg.includes("schema cache")
    ) {
      return;
    }

    logger.error("Onboarding database schema is unavailable", {
      errorCode,
      errorMessage: msg,
    });
    throw new AppError(
      "INTERNAL_ERROR",
      "Workspace setup is temporarily unavailable because the onboarding database migration is not applied.",
      503
    );
  }

  private async tryRecordAuditEvent(params: {
    orgId: string;
    actorUserId: string | null;
    actorRole: OrgRole | null;
    actionType: string;
    entityType: string;
    entityId: string;
    metadata?: Record<string, unknown>;
  }): Promise<void> {
    try {
      await this.supabase.from("organization_audit_events").insert({
        organization_id: params.orgId,
        actor_user_id: params.actorUserId,
        actor_role: params.actorRole,
        action_type: params.actionType,
        entity_type: params.entityType,
        entity_id: params.entityId,
        changes: {},
        metadata: params.metadata ?? {},
      });
    } catch {
      // Best-effort audit recording
    }
  }

  async getMembershipByUserAndOrg(
    userId: string,
    orgId: string
  ): Promise<OrganizationMembership | null> {
    const { data, error } = await this.supabase
      .from("organization_members")
      .select(
        "id, organization_id, user_id, role, status, manager_user_id, created_at, updated_at"
      )
      .eq("user_id", userId)
      .eq("organization_id", orgId)
      .maybeSingle<DbOrganizationMemberRow>();

    if (error) {
      throw new AppError("INTERNAL_ERROR", "Failed to load organization membership", 500);
    }

    return data ? mapMembershipRow(data) : null;
  }

  async listUserOrganizations(userId: string): Promise<UserOrganizationSummary[]> {
    const selectWithCompanyProfile = `
      id,
      organization_id,
      user_id,
      role,
      status,
      manager_user_id,
      created_at,
      updated_at,
      organizations!inner (
        id,
        name,
        slug,
        status,
        created_by,
        industry,
        company_size,
        country,
        website,
        phone,
        created_at,
        updated_at
      )
    `;

    const selectBase = `
      id,
      organization_id,
      user_id,
      role,
      status,
      manager_user_id,
      created_at,
      updated_at,
      organizations!inner (
        id,
        name,
        slug,
        status,
        created_by,
        created_at,
        updated_at
      )
    `;

    let rows: Record<string, unknown>[] | null = null;
    let queryError: {
      code?: string | null;
      message?: string | null;
      details?: string | null;
      hint?: string | null;
    } | null = null;

    const initial = await this.supabase
      .from("organization_members")
      .select(selectWithCompanyProfile)
      .eq("user_id", userId)
      .eq("status", "active")
      .order("created_at", { ascending: false });

    if (initial.error) {
      const code = initial.error.code ?? "";
      const msg = initial.error.message ?? "";
      if (code === "42703" || code === "PGRST204" || msg.includes("does not exist")) {
        logger.warn("Querying organizations with base schema fallback", {
          userId,
          errorCode: code,
          errorMessage: msg,
        });
        const fallback = await this.supabase
          .from("organization_members")
          .select(selectBase)
          .eq("user_id", userId)
          .eq("status", "active")
          .order("created_at", { ascending: false });

        if (fallback.error) {
          queryError = fallback.error;
        } else {
          rows = (fallback.data as unknown as Record<string, unknown>[]) ?? null;
        }
      } else {
        queryError = initial.error;
      }
    } else {
      rows = (initial.data as unknown as Record<string, unknown>[]) ?? null;
    }

    if (queryError) {
      const err = queryError;
      logger.error("Failed to list user organizations from Supabase", {
        userId,
        errorCode: err.code,
        errorMessage: err.message,
        details: err.details,
      });

      this.throwIfOnboardingSchemaError(err);

      if (err.code === "42501" || err.message?.includes("permission denied")) {
        throw new AppError(
          "FORBIDDEN_ORG_ACCESS",
          "You do not have permission to view organizations for this account.",
          403
        );
      }

      if (err.code === "PGRST301" || err.message?.includes("JWT")) {
        throw new AppError(
          "UNAUTHENTICATED",
          "Your session has expired. Please sign in again.",
          401
        );
      }

      throw new AppError(
        "INTERNAL_ERROR",
        "Failed to load user organizations. Please refresh the page.",
        500
      );
    }

    return (rows ?? []).map((row) => {
      const orgData = Array.isArray(row.organizations)
        ? row.organizations[0]
        : row.organizations;
      if (!orgData) {
        throw new AppError("INTERNAL_ERROR", "Missing joined organization record", 500);
      }

      return {
        organization: mapOrganizationRow(orgData as DbOrganizationRow),
        membership: mapMembershipRow({
          id: row.id as string,
          organization_id: row.organization_id as string,
          user_id: row.user_id as string,
          role: row.role as OrgRole,
          status: row.status as MembershipStatus,
          manager_user_id: (row.manager_user_id as string | null) ?? null,
          created_at: row.created_at as string,
          updated_at: row.updated_at as string,
        }),
      };
    });
  }

  async createOrganizationWithOwner(
    userId: string,
    input: CreateOrganizationInput
  ): Promise<Organization> {
    const { data, error } = await this.supabase
      .rpc("create_organization_with_company_profile", {
        p_name: input.name,
        p_slug: input.slug,
        p_industry: input.industry,
        p_company_size: input.companySize,
        p_country: input.country,
        p_website: input.website || null,
        p_phone: input.phone || null,
      })
      .single<DbOrganizationRow>();

    if (error) {
      const msg = error.message ?? "";
      logger.error("Database error creating organization", {
        userId,
        errorCode: error.code,
        errorMessage: msg,
      });
      this.throwIfOnboardingSchemaError(error);
      if (msg.includes("Organization subscription is inactive or expired")) {
        throw new AppError("BILLING_SUBSCRIPTION_INACTIVE", msg, 402);
      }
      if (msg.includes("Workspace seat limit reached")) {
        throw new AppError("BILLING_SEAT_LIMIT_EXCEEDED", msg, 402);
      }
      if (msg.includes("Organization creation limit reached")) {
        throw new AppError(
          "FORBIDDEN_INSUFFICIENT_ROLE",
          "This account has reached the workspace creation limit.",
          403
        );
      }
      if (msg.includes("already belongs to an active organization")) {
        throw new AppError(
          "CONFLICT",
          "Your account already belongs to an active organization. Open that workspace instead.",
          409
        );
      }
      if (error.code === "22023") {
        throw new AppError(
          "VALIDATION_ERROR",
          msg || "Please check the company information and try again.",
          400
        );
      }
      if (
        error.code === "23505" ||
        msg.includes("unique") ||
        msg.includes("already taken")
      ) {
        throw new AppError(
          "CONFLICT",
          `Organization slug '${input.slug}' is already taken`,
          409
        );
      }
      throw new AppError(
        "INTERNAL_ERROR",
        "Failed to create organization. Please try again.",
        500
      );
    }

    const organization = mapOrganizationRow(data);
    await this.tryRecordAuditEvent({
      orgId: organization.id,
      actorUserId: userId,
      actorRole: "admin",
      actionType: "org.created",
      entityType: "organization",
      entityId: organization.id,
      metadata: {
        name: organization.name,
        slug: organization.slug,
        industry: organization.industry,
        companySize: organization.companySize,
        country: organization.country,
      },
    });

    return organization;
  }

  async listOrgMembers(
    orgId: string,
    query: ListOrgMembersQuery,
    assignedToUserId?: string
  ): Promise<PaginatedMembersResult> {
    const pageSize = query.limit;
    const search = query.search;
    const isUserId =
      search && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(search);
    const searchProfile = search && !isUserId;
    const columns =
      "id, organization_id, user_id, role, status, manager_user_id, created_at, updated_at";
    let builder = this.supabase
      .from("organization_members")
      .select(searchProfile ? `${columns},member_profile:profiles!inner(id)` : columns)
      .eq("organization_id", orgId)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(pageSize + 1);

    if (assignedToUserId) {
      builder = builder.or(
        `manager_user_id.eq.${assignedToUserId},user_id.eq.${assignedToUserId}`
      );
    }
    if (query.role) {
      builder = builder.eq("role", query.role);
    }
    if (query.status) {
      builder = builder.eq("status", query.status);
    }
    if (isUserId) {
      builder = builder.eq("user_id", search);
    } else if (searchProfile) {
      // Quote PostgREST delimiters and escape LIKE wildcards. PostgREST aliases * to %.
      const pattern = JSON.stringify("%" + search.replace(/[\\%_*]/g, "\\$&") + "%");
      builder = builder.or(`full_name.ilike.${pattern},email.ilike.${pattern}`, {
        referencedTable: "member_profile",
      });
    }
    if (query.cursor) {
      const decoded = decodeCursor(query.cursor);
      builder = builder.or(
        `created_at.lt.${decoded.createdAt},and(created_at.eq.${decoded.createdAt},id.lt.${decoded.id})`
      );
    }

    const { data, error } = await builder.returns<DbOrganizationMemberRow[]>();
    if (error) {
      throw new AppError("INTERNAL_ERROR", "Failed to list organization members", 500);
    }

    const rows = data ?? [];
    const hasMore = rows.length > pageSize;
    const pageRows = hasMore ? rows.slice(0, pageSize) : rows;
    const items = pageRows.map(mapMembershipRow);
    const lastItem = items[items.length - 1];

    return {
      items,
      pagination: {
        hasMore,
        limit: pageSize,
        nextCursor:
          hasMore && lastItem
            ? encodeCursor({ createdAt: lastItem.createdAt, id: lastItem.id })
            : null,
      },
    };
  }

  async addOrgMember(
    orgId: string,
    input: AddOrgMemberInput
  ): Promise<OrganizationMembership> {
    const { data, error } = await this.supabase
      .from("organization_members")
      .insert({
        organization_id: orgId,
        user_id: input.userId,
        role: input.role,
        status: input.status,
        manager_user_id: input.managerUserId ?? null,
      })
      .select(
        "id, organization_id, user_id, role, status, manager_user_id, created_at, updated_at"
      )
      .single<DbOrganizationMemberRow>();

    if (error) {
      const msg = error.message ?? "";
      if (msg.includes("Organization subscription is inactive or expired")) {
        throw new AppError("BILLING_SUBSCRIPTION_INACTIVE", msg, 402);
      }
      if (msg.includes("Workspace seat limit reached")) {
        throw new AppError("BILLING_SEAT_LIMIT_EXCEEDED", msg, 402);
      }
      if (error.code === "23505") {
        throw new AppError(
          "CONFLICT",
          "User is already a member of this organization",
          409
        );
      }
      throw new AppError("INTERNAL_ERROR", "Failed to add organization member", 500);
    }

    const membership = mapMembershipRow(data);
    await this.tryRecordAuditEvent({
      orgId,
      actorUserId: null,
      actorRole: "admin",
      actionType: "member.added",
      entityType: "member",
      entityId: membership.id,
      metadata: {
        userId: membership.userId,
        role: membership.role,
        status: membership.status,
      },
    });
    return membership;
  }

  async updateOrgMember(
    orgId: string,
    input: UpdateOrgMemberInput,
    actorUserId?: string
  ): Promise<OrganizationMembership> {
    const updatePatch: Record<string, unknown> = {
      updated_at: new Date().toISOString(),
    };
    if (input.role !== undefined) {
      updatePatch.role = input.role;
    }
    if (input.status !== undefined) {
      updatePatch.status = input.status;
    }
    if (input.managerUserId !== undefined) {
      updatePatch.manager_user_id = input.managerUserId;
    }

    const { data, error } = await this.supabase
      .from("organization_members")
      .update(updatePatch)
      .eq("organization_id", orgId)
      .eq("user_id", input.userId)
      .select(
        "id, organization_id, user_id, role, status, manager_user_id, created_at, updated_at"
      )
      .maybeSingle<DbOrganizationMemberRow>();

    if (error) {
      const msg = error.message ?? "";
      if (error.code === "42501" || msg.includes("cannot modify their own role")) {
        throw new AppError(
          "FORBIDDEN_INSUFFICIENT_ROLE",
          "You are not permitted to modify this member's role or status.",
          403
        );
      }
      throw new AppError("INTERNAL_ERROR", "Failed to update organization member", 500);
    }

    if (!data) {
      throw new AppError("NOT_FOUND", "Member was not found in this organization", 404);
    }

    const membership = mapMembershipRow(data);
    await this.tryRecordAuditEvent({
      orgId,
      actorUserId: actorUserId ?? null,
      actorRole: "admin",
      actionType: input.role !== undefined ? "member.role_changed" : "member.updated",
      entityType: "member",
      entityId: membership.id,
      metadata: {
        userId: membership.userId,
        role: membership.role,
        status: membership.status,
        managerUserId: membership.managerUserId,
      },
    });
    return membership;
  }

  async isEmailActiveMemberOfOrg(orgId: string, email: string): Promise<boolean> {
    const normalizedEmail = email.toLowerCase().trim();
    const { data: profile } = await this.supabase
      .from("profiles")
      .select("id")
      .eq("email", normalizedEmail)
      .maybeSingle<{ id: string }>();

    if (!profile?.id) {
      return false;
    }

    const { data: membership } = await this.supabase
      .from("organization_members")
      .select("id")
      .eq("organization_id", orgId)
      .eq("user_id", profile.id)
      .eq("status", "active")
      .maybeSingle<{ id: string }>();

    return Boolean(membership?.id);
  }

  async createOrgInvitation(
    input: CreateInvitationRecordInput
  ): Promise<OrganizationInvitation> {
    const normalizedEmail = input.invitedEmail.toLowerCase().trim();
    const { data, error } = await this.supabase
      .rpc("create_organization_invitation", {
        p_organization_id: input.orgId,
        p_invited_email: normalizedEmail,
        p_role: input.role,
        p_token_hash: input.tokenHash,
        p_expires_at: input.expiresAt,
        p_token_ciphertext: input.tokenCiphertext ?? null,
      })
      .single<DbOrganizationInvitationRow>();

    if (error) {
      logger.error("Database error creating organization invitation", {
        orgId: input.orgId,
        errorCode: error.code,
        errorMessage: error.message,
      });

      const msg = error.message ?? "";
      if (msg.includes("Organization subscription is inactive or expired")) {
        throw new AppError("BILLING_SUBSCRIPTION_INACTIVE", msg, 402);
      }
      if (msg.includes("Workspace seat limit reached")) {
        throw new AppError("BILLING_SEAT_LIMIT_EXCEEDED", msg, 402);
      }
      if (error.code === "23505") {
        throw new AppError(
          "CONFLICT",
          "An active invitation already exists for this email address.",
          409
        );
      }
      if (error.code === "22023") {
        throw new AppError(
          "VALIDATION_ERROR",
          "The invitation details are invalid or expired.",
          400
        );
      }
      if (error.code === "42501") {
        throw new AppError(
          "FORBIDDEN_INSUFFICIENT_ROLE",
          "You do not have permission to invite members to this organization.",
          403
        );
      }
      throw new AppError(
        "INTERNAL_ERROR",
        "Failed to create organization invitation",
        500
      );
    }

    const invitation = mapInvitationRow(data);
    await this.tryRecordAuditEvent({
      orgId: input.orgId,
      actorUserId: input.invitedBy,
      actorRole: "admin",
      actionType: "member.invited",
      entityType: "invitation",
      entityId: invitation.id,
      metadata: {
        invitedEmail: invitation.invitedEmail,
        role: invitation.role,
      },
    });
    return invitation;
  }

  async claimInvitationEmailDelivery(params: {
    orgId: string;
    invitationId: string;
  }): Promise<{
    invitationId: string;
    organizationId: string;
    recipientEmail: string;
    organizationName: string;
    role: OrgRole;
    expiresAt: string;
    tokenCiphertext: string;
    attempts: number;
  } | null> {
    const { data, error } = await this.supabase
      .rpc("claim_organization_invitation_email", {
        p_organization_id: params.orgId,
        p_invitation_id: params.invitationId,
      })
      .maybeSingle<{
        invitation_id: string;
        organization_id: string;
        recipient_email: string;
        organization_name: string;
        role: OrgRole;
        expires_at: string;
        token_ciphertext: string;
        attempts: number;
      }>();

    if (error) {
      throw new AppError(
        "INTERNAL_ERROR",
        "Unable to prepare invitation email retry",
        500
      );
    }
    if (!data) return null;
    return {
      invitationId: data.invitation_id,
      organizationId: data.organization_id,
      recipientEmail: data.recipient_email,
      organizationName: data.organization_name,
      role: data.role,
      expiresAt: data.expires_at,
      tokenCiphertext: data.token_ciphertext,
      attempts: data.attempts,
    };
  }

  async recordInvitationEmailDelivery(params: {
    orgId: string;
    invitationId: string;
    delivered: boolean;
    messageId: string | null;
    error: string | null;
  }): Promise<void> {
    const { error } = await this.supabase.rpc("record_organization_invitation_email", {
      p_organization_id: params.orgId,
      p_invitation_id: params.invitationId,
      p_delivered: params.delivered,
      p_message_id: params.messageId,
      p_error: params.error,
    });
    if (error) {
      logger.warn("Could not record invitation email delivery state", {
        orgId: params.orgId,
        invitationId: params.invitationId,
        errorCode: error.code,
      });
    }
  }

  async acceptOrgInvitationByTokenHash(params: {
    user: AuthenticatedUser;
    tokenHash: string;
  }): Promise<OrganizationMembership> {
    const { data, error } = await this.supabase
      .rpc("accept_organization_invitation", {
        p_token_hash: params.tokenHash,
      })
      .single<DbOrganizationMemberRow>();

    if (error) {
      throwIfBillingEntitlementError(error);
      const msg = error.message.toLowerCase();
      if (msg.includes("expired") && !msg.includes("invalid")) {
        throw new AppError(
          "INVITATION_EXPIRED",
          "This invitation has expired. Please request a new invitation from your organization administrator.",
          400
        );
      }
      if (msg.includes("email does not match")) {
        throw new AppError(
          "INVITATION_EMAIL_MISMATCH",
          "This invitation was issued for a different email address.",
          403
        );
      }
      if (msg.includes("already been used") || msg.includes("invalid")) {
        throw new AppError(
          "INVITATION_INVALID",
          "This invitation link is invalid or has already been used.",
          400
        );
      }
      throw new AppError(
        "INVITATION_INVALID",
        "Unable to accept invitation. Please verify the link or contact your administrator.",
        400
      );
    }

    const membership = mapMembershipRow(data);
    await this.tryRecordAuditEvent({
      orgId: membership.orgId,
      actorUserId: params.user.id,
      actorRole: membership.role,
      actionType: "invitation.accepted",
      entityType: "member",
      entityId: membership.id,
      metadata: {
        userId: params.user.id,
        email: params.user.email,
        role: membership.role,
      },
    });
    return membership;
  }

  async getProfilesByUserIds(userIds: string[]): Promise<Record<string, MemberProfile>> {
    if (userIds.length === 0) return {};
    const { data, error } = await this.supabase
      .from("profiles")
      .select("id, email, full_name")
      .in("id", userIds);

    if (error || !data) {
      return {};
    }

    const result: Record<string, MemberProfile> = {};
    for (const row of data as { id: string; email: string; full_name: string }[]) {
      result[row.id] = {
        id: row.id,
        email: row.email,
        fullName: row.full_name,
      };
    }
    return result;
  }
}
