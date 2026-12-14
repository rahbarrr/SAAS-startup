import Link from "next/link";
import { requireActiveWorkspace } from "@/lib/auth/workspace-context";
import { WorkspaceImport } from "./WorkspaceImport";

export default async function WorkspaceSetupPage() {
  const { activeOrg, role } = await requireActiveWorkspace();
  return (
    <div className="mobile-page-stack">
      <header className="page-header">
        <h1 className="page-title">Set up {activeOrg.name}</h1>
      </header>
      <section className="card" aria-labelledby="workspace-steps">
        <h2 className="card-title" id="workspace-steps">
          First trip checklist
        </h2>
        <ol>
          <li>
            Verify the workspace name and plan in <Link href="/settings">Settings</Link>.
          </li>
          <li>
            Invite a manager and field employee. After acceptance, assign the employee to
            the manager in <Link href="/team">Team</Link>.
          </li>
          <li>
            Add at least one <Link href="/stores">store</Link> and confirm its location
            before a GPS check-in.
          </li>
          <li>
            Sign in as the assigned manager and{" "}
            <Link href="/trips/new">create the first assignment</Link>.
          </li>
          <li>
            Have the employee complete the trip, then review it in{" "}
            <Link href="/approvals">Approvals</Link>.
          </li>
        </ol>
      </section>
      {role === "admin" && <WorkspaceImport orgId={activeOrg.id} />}
    </div>
  );
}
