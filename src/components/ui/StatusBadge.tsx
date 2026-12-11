import type { ReactNode } from "react";
import {
  Check,
  Clock,
  RotateCcw,
  X,
  Play,
  Shield,
  Sparkles,
  WifiOff,
  FileText,
} from "lucide-react";

export type SyncState = "synced" | "pending_sync" | "offline" | "sync_error";
export type ApprovalState =
  | "assigned"
  | "submitted_for_review"
  | "corrections_requested"
  | "cancelled"
  | "closed"
  | "draft"
  | "submitted"
  | "approved"
  | "changes_requested"
  | "rejected"
  | "in_progress"
  | "completed"
  | "reviewed";
export type ProvenanceState = "human_verified" | "generated_draft";
export type OrgRoleState = "admin" | "manager" | "field_employee";
export type MembershipStatusState = "invited" | "active" | "deactivated";

export type StatusTone = "success" | "warning" | "danger" | "info" | "neutral";

export interface StatusDescriptor {
  label: string;
  symbol: string;
  tone: StatusTone;
  ariaLabel: string;
}

const SYNC_DESCRIPTORS: Readonly<Record<SyncState, StatusDescriptor>> = {
  synced: {
    label: "Synced",
    symbol: "✓",
    tone: "success",
    ariaLabel: "Sync status: All field records synced",
  },
  pending_sync: {
    label: "Pending Sync",
    symbol: "↻",
    tone: "warning",
    ariaLabel: "Sync status: Changes queued to sync",
  },
  offline: {
    label: "Offline Mode",
    symbol: "—",
    tone: "neutral",
    ariaLabel: "Sync status: Device offline, saving locally",
  },
  sync_error: {
    label: "Sync Attention Needed",
    symbol: "!",
    tone: "danger",
    ariaLabel: "Sync status: Sync failed, action required",
  },
};

const APPROVAL_DESCRIPTORS: Readonly<Record<ApprovalState, StatusDescriptor>> = {
  submitted_for_review: {
    label: "Submitted for review",
    tone: "warning",
    symbol: "•",
    ariaLabel: "Trip status: Submitted for review",
  },
  corrections_requested: {
    label: "Corrections requested",
    tone: "warning",
    symbol: "↺",
    ariaLabel: "Trip status: Corrections requested",
  },
  cancelled: {
    label: "Cancelled",
    tone: "danger",
    symbol: "✕",
    ariaLabel: "Trip status: Cancelled",
  },
  closed: {
    label: "Closed",
    tone: "success",
    symbol: "✓",
    ariaLabel: "Trip status: Closed",
  },
  assigned: {
    label: "Assigned",
    symbol: "•",
    tone: "info",
    ariaLabel: "Trip status: Assigned",
  },
  draft: {
    label: "Draft",
    symbol: "•",
    tone: "neutral",
    ariaLabel: "Approval status: Draft",
  },
  submitted: {
    label: "Pending Approval",
    symbol: "•",
    tone: "warning",
    ariaLabel: "Approval status: Pending manager approval",
  },
  approved: {
    label: "Approved",
    symbol: "✓",
    tone: "success",
    ariaLabel: "Approval status: Approved by manager",
  },
  changes_requested: {
    label: "Changes Requested",
    symbol: "↺",
    tone: "warning",
    ariaLabel: "Approval status: Changes requested by manager",
  },
  rejected: {
    label: "Rejected",
    symbol: "✕",
    tone: "danger",
    ariaLabel: "Approval status: Rejected by manager",
  },
  in_progress: {
    label: "In Field",
    symbol: "▶",
    tone: "info",
    ariaLabel: "Trip status: Currently in progress",
  },
  completed: {
    label: "Completed",
    symbol: "✓",
    tone: "success",
    ariaLabel: "Trip status: Completed",
  },
  reviewed: {
    label: "Reviewed",
    symbol: "✓",
    tone: "success",
    ariaLabel: "Execution status: Reviewed by manager",
  },
};

const PROVENANCE_DESCRIPTORS: Readonly<Record<ProvenanceState, StatusDescriptor>> = {
  human_verified: {
    label: "Human Verified",
    symbol: "✓",
    tone: "success",
    ariaLabel: "Record provenance: Verified by human reviewer",
  },
  generated_draft: {
    label: "Generated Draft — Review Required",
    symbol: "•",
    tone: "info",
    ariaLabel:
      "Record provenance: Automatically generated summary, requires human verification",
  },
};

const ORG_ROLE_DESCRIPTORS: Readonly<Record<OrgRoleState, StatusDescriptor>> = {
  admin: {
    label: "Admin",
    symbol: "•",
    tone: "info",
    ariaLabel: "Role: Organization Admin",
  },
  manager: {
    label: "Manager",
    symbol: "•",
    tone: "success",
    ariaLabel: "Role: Operations Manager",
  },
  field_employee: {
    label: "Field Employee",
    symbol: "•",
    tone: "neutral",
    ariaLabel: "Role: Field Employee",
  },
};

const MEMBERSHIP_STATUS_DESCRIPTORS: Readonly<
  Record<MembershipStatusState, StatusDescriptor>
> = {
  active: {
    label: "Active",
    symbol: "✓",
    tone: "success",
    ariaLabel: "Membership status: Active",
  },
  invited: {
    label: "Invited",
    symbol: "•",
    tone: "warning",
    ariaLabel: "Membership status: Invited",
  },
  deactivated: {
    label: "Deactivated",
    symbol: "✕",
    tone: "danger",
    ariaLabel: "Membership status: Deactivated",
  },
};

export function getSyncStatusDescriptor(state: SyncState): StatusDescriptor {
  return SYNC_DESCRIPTORS[state];
}

export function getApprovalStatusDescriptor(state: ApprovalState): StatusDescriptor {
  return APPROVAL_DESCRIPTORS[state];
}

export function getProvenanceStatusDescriptor(state: ProvenanceState): StatusDescriptor {
  return PROVENANCE_DESCRIPTORS[state];
}

export function getOrgRoleDescriptor(role: OrgRoleState): StatusDescriptor {
  return ORG_ROLE_DESCRIPTORS[role] ?? ORG_ROLE_DESCRIPTORS.field_employee;
}

export function getMembershipStatusDescriptor(
  status: MembershipStatusState
): StatusDescriptor {
  return MEMBERSHIP_STATUS_DESCRIPTORS[status] ?? MEMBERSHIP_STATUS_DESCRIPTORS.active;
}

function renderDescriptorIcon(descriptor: StatusDescriptor): ReactNode {
  switch (descriptor.tone) {
    case "success":
      return <Check size={11} strokeWidth={2.5} className="shrink-0" />;
    case "warning":
      if (
        descriptor.label.toLowerCase().includes("pending") ||
        descriptor.label.toLowerCase().includes("invited")
      ) {
        return <Clock size={11} strokeWidth={2.5} className="shrink-0" />;
      }
      return <RotateCcw size={11} strokeWidth={2.5} className="shrink-0" />;
    case "danger":
      return <X size={11} strokeWidth={2.5} className="shrink-0" />;
    case "info":
      if (
        descriptor.label.toLowerCase().includes("field") ||
        descriptor.label.toLowerCase().includes("progress")
      ) {
        return <Play size={10} strokeWidth={2.5} className="shrink-0 fill-current" />;
      }
      if (descriptor.label.toLowerCase().includes("admin")) {
        return <Shield size={11} strokeWidth={2.5} className="shrink-0" />;
      }
      return <Sparkles size={11} strokeWidth={2.5} className="shrink-0" />;
    default:
      if (descriptor.label.toLowerCase().includes("offline")) {
        return <WifiOff size={11} strokeWidth={2.5} className="shrink-0" />;
      }
      return <FileText size={11} strokeWidth={2.5} className="shrink-0" />;
  }
}

export function StatusBadge({
  descriptor,
  liveRegion = false,
}: {
  descriptor: StatusDescriptor;
  liveRegion?: boolean;
}): ReactNode {
  return (
    <span
      className={`status-badge status-badge--${descriptor.tone}`}
      aria-label={descriptor.ariaLabel}
      role={liveRegion ? "status" : undefined}
      aria-live={liveRegion ? "polite" : undefined}
    >
      <span
        aria-hidden="true"
        className="inline-flex items-center justify-center shrink-0"
      >
        {renderDescriptorIcon(descriptor)}
      </span>
      <span>{descriptor.label}</span>
    </span>
  );
}
