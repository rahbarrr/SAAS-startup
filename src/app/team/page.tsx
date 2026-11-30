import Link from "next/link";
import type { ReactNode } from "react";
import {
  TeamDirectoryClient,
  type TeamMemberDisplay,
} from "@/components/team/TeamDirectoryClient";
import { PermissionDeniedState } from "@/components/ui/PermissionDeniedState";
import { ErrorState } from "@/components/ui/States";
import { requireActiveWorkspace } from "@/lib/auth/workspace-context";
import { hasAnyPermission, hasPermission } from "@/modules/tenancy/authorization";
import { ORG_ROLES, type OrganizationMembership } from "@/modules/tenancy/domain";
import { listMembersForOrg } from "@/modules/tenancy/service";

export default async function TeamPage({
  searchParams,
}: {
  searchParams: Promise<{
    cursor?: string | string[];
    search?: string | string[];
    role?: string | string[];
  }>;
}): Promise<ReactNode> {
  const context = await requireActiveWorkspace();
  const { user, activeOrgId, activeOrg, role, tenancyRepository } = context;

  if (!hasAnyPermission(role, ["team.view.organization", "team.view.assigned"])) {
    return (
      <PermissionDeniedState
        title="Team Directory Restricted to Managers & Administrators"
        message="Employees are not permitted to view other employees' private information or organization directory records."
        currentRole={role}
        requiredPermission="team.view.assigned"
      />
    );
  }

  const isAdmin = hasPermission(role, "team.view.organization");
  const params = await searchParams;
  const cursor = typeof params.cursor === "string" ? params.cursor : undefined;
  const search =
    typeof params.search === "string" ? params.search.trim().slice(0, 200) : "";
  const roleFilter = ORG_ROLES.find((value) => value === params.role);
  const directoryParams = new URLSearchParams();
  if (search) directoryParams.set("search", search);
  if (roleFilter) directoryParams.set("role", roleFilter);
  const directoryUrl = (after?: string) => {
    const query = new URLSearchParams(directoryParams);
    if (after) query.set("cursor", after);
    return query.size ? `/team?${query}` : "/team";
  };
  let nextCursor: string | null = null;
  let members: TeamMemberDisplay[] = [];
  let assignmentCandidates: Pick<TeamMemberDisplay, "userId" | "name" | "role">[] = [];
  let errorMessage: string | null = null;

  try {
    const membersRequest = listMembersForOrg({
      user,
      candidateOrgId: activeOrgId,
      rawQuery: { limit: 100, cursor, search, role: roleFilter },
      repository: tenancyRepository,
      scopeToAssignedTeam: !isAdmin,
    });

    const candidateRequests = isAdmin
      ? (["admin", "manager"] as const).map((candidateRole) =>
          listMembersForOrg({
            user,
            candidateOrgId: activeOrgId,
            rawQuery: { limit: 100, role: candidateRole, status: "active" },
            repository: tenancyRepository,
          })
        )
      : [];
    const [membersResult, ...candidatePages] = await Promise.all([
      membersRequest,
      ...candidateRequests,
    ]);
    const candidates = candidatePages.flatMap((page) => page.items);
    const candidateIds = candidates.map((member) => member.userId);

    nextCursor = membersResult.pagination.nextCursor;
    const userIds = [
      ...new Set([
        ...candidateIds,
        ...membersResult.items.flatMap((member) =>
          member.managerUserId ? [member.userId, member.managerUserId] : [member.userId]
        ),
      ]),
    ];
    const profiles = tenancyRepository.getProfilesByUserIds
      ? await tenancyRepository.getProfilesByUserIds(userIds)
      : {};

    assignmentCandidates = candidates.map(({ userId, role: candidateRole }) => ({
      userId,
      role: candidateRole,
      name: profiles[userId]?.fullName || `User (${userId.slice(0, 8)})`,
    }));

    members = membersResult.items.map((m: OrganizationMembership) => {
      const prof = profiles[m.userId];
      const name = prof?.fullName || `User (${m.userId.slice(0, 8)})`;
      const email = prof?.email || "—";
      const managerProf = m.managerUserId ? profiles[m.managerUserId] : null;

      const title =
        m.role === "admin"
          ? "Workspace Administrator"
          : m.role === "manager"
            ? "Operations Manager"
            : "Field Merchandising Representative";

      return {
        id: m.id,
        userId: m.userId,
        name,
        email,
        role: m.role,
        status: m.status,
        managerUserId: m.managerUserId,
        managerName: managerProf?.fullName,
        title,
        createdAt: m.createdAt,
      };
    });
  } catch (err) {
    errorMessage =
      err instanceof Error
        ? err.message
        : "Unable to load team members for the active organization.";
  }

  if (errorMessage) {
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: "1.5rem" }}>
        <section aria-labelledby="team-heading">
          <h1 id="team-heading" style={{ margin: "0 0 0.5rem", fontSize: "1.5rem" }}>
            Organization Team &amp; Memberships
          </h1>
        </section>
        <ErrorState title="Failed to load team directory" message={errorMessage} />
        {cursor && (
          <Link href={directoryUrl()} className="btn btn-secondary">
            Return to first page
          </Link>
        )}
      </div>
    );
  }

  return (
    <>
      <TeamDirectoryClient
        key={JSON.stringify([activeOrgId, cursor, search, roleFilter])}
        search={search}
        roleFilter={roleFilter}
        assignmentCandidates={assignmentCandidates}
        activeOrgId={activeOrgId}
        activeOrgName={activeOrg.name}
        isAdmin={isAdmin}
        currentUserId={user.id}
        initialMembers={members}
      />
      {(cursor || nextCursor) && (
        <nav aria-label="Team directory pages" className="quick-actions">
          {cursor && (
            <Link href={directoryUrl()} className="btn btn-secondary">
              First page
            </Link>
          )}
          {nextCursor && (
            <Link href={directoryUrl(nextCursor)} className="btn btn-secondary">
              Next page
            </Link>
          )}
        </nav>
      )}
    </>
  );
}
