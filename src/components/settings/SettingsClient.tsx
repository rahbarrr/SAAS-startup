"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  Bell,
  Building2,
  CreditCard,
  MapPin,
  ShieldCheck,
  UserRound,
} from "lucide-react";
import { useCurrentRole } from "@/components/ui/RoleContext";
import { useToast } from "@/components/ui/Toast";
import { ThemeSettingsCards } from "@/components/theme";
import type { OrganizationBillingSummary, PlanTier } from "@/modules/billing/domain";
import type { OrgRole } from "@/modules/tenancy/domain";

type SettingsTab =
  "company" | "preferences" | "notifications" | "workspace" | "security" | "billing";

export interface SettingsClientProps {
  activeOrg: {
    id: string;
    name: string;
    slug: string;
    status: string;
  };
  userEmail: string;
  userRole: OrgRole;
}

export function SettingsClient({ activeOrg, userEmail, userRole }: SettingsClientProps) {
  const { currentRole, profile } = useCurrentRole();
  const { showToast } = useToast();
  const canManageOrgSettings = userRole === "admin" && currentRole === "admin";
  const [activeTab, setActiveTab] = useState<SettingsTab>(
    canManageOrgSettings ? "company" : "preferences"
  );

  // Billing states
  const [billingSummary, setBillingSummary] = useState<OrganizationBillingSummary | null>(
    null
  );
  const [billingLoading, setBillingLoading] = useState(false);
  const [billingError, setBillingError] = useState(false);
  const [billingActionLoading, setBillingActionLoading] = useState<string | null>(null);
  const [seatInput, setSeatInput] = useState<number>(15);

  const loadBillingSummary = useCallback(async () => {
    setBillingLoading(true);
    setBillingError(false);
    try {
      const response = await fetch(`/api/orgs/${activeOrg.id}/billing`);
      const body = await response.json();
      if (response.ok && body?.data) {
        const data = body.data as OrganizationBillingSummary;
        setBillingSummary(data);
        setSeatInput(Math.max(data.subscription.seatCount, 5));
      } else {
        setBillingError(true);
      }
    } catch {
      setBillingError(true);
    } finally {
      setBillingLoading(false);
    }
  }, [activeOrg.id]);

  useEffect(() => {
    if (
      !canManageOrgSettings &&
      activeTab !== "preferences" &&
      activeTab !== "notifications"
    ) {
      setActiveTab("preferences");
    }
  }, [canManageOrgSettings, activeTab]);

  useEffect(() => {
    if (canManageOrgSettings && activeTab === "billing") void loadBillingSummary();
  }, [canManageOrgSettings, activeTab, loadBillingSummary]);

  const handleCheckoutUpgrade = async (planTier: "pro" | "enterprise") => {
    setBillingActionLoading(`checkout-${planTier}`);
    try {
      const response = await fetch(`/api/orgs/${activeOrg.id}/billing`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "checkout",
          planTier,
          seatCount: Math.max(seatInput, planTier === "enterprise" ? 50 : 15),
        }),
      });
      const body = await response.json();
      if (!response.ok) {
        showToast(
          body?.error?.message ?? "Unable to start Stripe Checkout session.",
          "error"
        );
        return;
      }
      if (body?.data?.checkoutUrl) {
        window.location.assign(body.data.checkoutUrl);
      }
    } catch {
      showToast("Network error starting Stripe Checkout session.", "error");
    } finally {
      setBillingActionLoading(null);
    }
  };

  const handleOpenBillingPortal = async () => {
    setBillingActionLoading("portal");
    try {
      const response = await fetch(`/api/orgs/${activeOrg.id}/billing`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "portal" }),
      });
      const body = await response.json();
      if (!response.ok) {
        showToast(
          body?.error?.message ?? "Unable to open Stripe Billing Portal.",
          "error"
        );
        return;
      }
      if (body?.data?.portalUrl) {
        window.location.assign(body.data.portalUrl);
      }
    } catch {
      showToast("Network error opening Stripe Billing Portal.", "error");
    } finally {
      setBillingActionLoading(null);
    }
  };

  const handleUpdateSeats = async (nextPlanTier?: PlanTier) => {
    setBillingActionLoading("seats");
    try {
      const response = await fetch(`/api/orgs/${activeOrg.id}/billing`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "update_seats",
          seatCount: seatInput,
          ...(nextPlanTier ? { planTier: nextPlanTier } : {}),
        }),
      });
      const body = await response.json();
      if (!response.ok) {
        showToast(
          body?.error?.message ?? "Failed to update workspace seat allocation.",
          "error"
        );
        return;
      }
      showToast("Workspace seat allocation updated.", "success");
      await loadBillingSummary();
    } catch {
      showToast("Network error updating workspace seat allocation.", "error");
    } finally {
      setBillingActionLoading(null);
    }
  };

  const tabs = [
    ...(canManageOrgSettings
      ? [{ id: "company" as const, label: "Company", icon: Building2 }]
      : []),
    { id: "preferences" as const, label: "Profile and appearance", icon: UserRound },
    { id: "notifications" as const, label: "Notifications", icon: Bell },
    ...(canManageOrgSettings
      ? [
          { id: "workspace" as const, label: "Workflow and privacy", icon: MapPin },
          { id: "security" as const, label: "Security", icon: ShieldCheck },
          { id: "billing" as const, label: "Subscription & Billing", icon: CreditCard },
        ]
      : []),
  ];

  return (
    <div className="settings-layout">
      <nav className="card settings-nav-sidebar" aria-label="Settings sections">
        {tabs.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => setActiveTab(id)}
            aria-current={activeTab === id ? "page" : undefined}
          >
            <Icon size={16} aria-hidden="true" />
            {label}
          </button>
        ))}
      </nav>

      <div className="card settings-content">
        {canManageOrgSettings && activeTab === "company" && (
          <section aria-labelledby="company-settings-title">
            <h2 className="card-title" id="company-settings-title">
              Company
            </h2>
            <dl className="settings-facts">
              <div>
                <dt>Workspace name</dt>
                <dd>{activeOrg.name}</dd>
              </div>
              <div>
                <dt>Workspace slug</dt>
                <dd>{activeOrg.slug}</dd>
              </div>
              <div>
                <dt>Status</dt>
                <dd>{activeOrg.status}</dd>
              </div>
            </dl>
            <p className="card-meta">Company details are read-only here.</p>
          </section>
        )}
        {activeTab === "preferences" && (
          <section aria-labelledby="profile-settings-title">
            <h2 className="card-title" id="profile-settings-title">
              Profile and appearance
            </h2>
            <dl className="settings-facts">
              <div>
                <dt>Name</dt>
                <dd>{profile.userName}</dd>
              </div>
              <div>
                <dt>Email</dt>
                <dd>{userEmail}</dd>
              </div>
              <div>
                <dt>Workspace role</dt>
                <dd>{userRole === "field_employee" ? "Employee" : userRole}</dd>
              </div>
            </dl>
            <h3 className="card-title">Color theme</h3>
            <ThemeSettingsCards />
          </section>
        )}
        {activeTab === "notifications" && (
          <section aria-labelledby="notifications-settings-title">
            <h2 className="card-title" id="notifications-settings-title">
              Notifications
            </h2>
            <p className="card-meta">
              Read trip and visit updates in your inbox. Email scheduling and delivery
              preferences cannot be edited here.
            </p>
            <Link href="/notifications" className="btn btn-secondary">
              Open notification inbox
            </Link>
          </section>
        )}
        {canManageOrgSettings && activeTab === "workspace" && (
          <section aria-labelledby="workflow-settings-title">
            <h2 className="card-title" id="workflow-settings-title">
              Workflow and privacy
            </h2>
            <dl className="settings-facts">
              <div>
                <dt>Trip decisions</dt>
                <dd>A trip owner cannot approve their own request.</dd>
              </div>
              <div>
                <dt>Visit verification</dt>
                <dd>
                  The mobile app uses location permissions to check store arrivals during
                  authorized trips.
                </dd>
              </div>
            </dl>
            <Link href="/stores" className="btn btn-secondary">
              Manage stores and territories
            </Link>
          </section>
        )}
        {canManageOrgSettings && activeTab === "security" && (
          <section aria-labelledby="security-settings-title">
            <h2 className="card-title" id="security-settings-title">
              Security
            </h2>
            <dl className="settings-facts">
              <div>
                <dt>Workspace access</dt>
                <dd>Access is scoped to organization membership and role.</dd>
              </div>
              <div>
                <dt>Visit evidence</dt>
                <dd>Evidence is private and uses time-limited links.</dd>
              </div>
            </dl>
            <Link href="/audit" className="btn btn-secondary">
              View audit activity
            </Link>
          </section>
        )}

        {/* Tab 6: Subscription & Billing */}
        {canManageOrgSettings && activeTab === "billing" && (
          <div>
            <div
              style={{
                marginBottom: "1.5rem",
                display: "flex",
                justifyContent: "space-between",
                alignItems: "flex-start",
              }}
            >
              <div>
                <h2
                  style={{
                    fontSize: "1.25rem",
                    fontFamily: "var(--font-heading)",
                    color: "var(--brand-dark)",
                    margin: "0 0 0.25rem",
                  }}
                >
                  Subscription &amp; Workspace Allocation
                </h2>
                <p
                  style={{
                    fontSize: "0.8125rem",
                    color: "var(--text-secondary)",
                    margin: 0,
                  }}
                >
                  Manage your workspace subscription tier, seat quotas, and Stripe billing
                  portal.
                </p>
              </div>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={loadBillingSummary}
                disabled={billingLoading}
              >
                {billingLoading ? "Refreshing…" : "Refresh Status"}
              </button>
            </div>

            <section
              className="settings-billing-summary"
              aria-label="Current subscription"
              aria-busy={billingLoading}
            >
              {billingError && (
                <p role="alert" className="card-meta">
                  Could not refresh billing status.{" "}
                  {billingSummary
                    ? "The last loaded subscription is shown below."
                    : "Use Refresh status to try again."}
                </p>
              )}
              {billingSummary ? (
                <>
                  <p className="card-meta">Current plan</p>
                  <h3 className="card-title">
                    {billingSummary.subscription.planTier} ·{" "}
                    {billingSummary.subscription.seatCount} seats
                  </h3>
                  <p className="card-meta">
                    {billingSummary.subscription.status} · {billingSummary.access.message}
                  </p>
                </>
              ) : (
                !billingError && (
                  <p className="card-meta" role="status">
                    Loading subscription
                  </p>
                )
              )}
            </section>

            {billingSummary && (
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 12rem), 1fr))",
                  gap: "1rem",
                  marginBottom: "1.5rem",
                }}
              >
                <div className="card" style={{ padding: "1rem" }}>
                  <span className="card-meta">Team Seats Used</span>
                  <div
                    style={{
                      fontSize: "1.25rem",
                      fontWeight: 700,
                      marginTop: "0.25rem",
                    }}
                  >
                    {billingSummary.usage.activeAndInvitedMembers} /{" "}
                    {billingSummary.subscription.seatCount}
                  </div>
                  <span className="card-meta">
                    Plan max: {billingSummary.subscription.entitlements.max_members}
                  </span>
                </div>
                <div className="card" style={{ padding: "1rem" }}>
                  <span className="card-meta">Active Stores</span>
                  <div
                    style={{
                      fontSize: "1.25rem",
                      fontWeight: 700,
                      marginTop: "0.25rem",
                    }}
                  >
                    {billingSummary.usage.activeStores} /{" "}
                    {billingSummary.subscription.entitlements.max_stores}
                  </div>
                  <span className="card-meta">Store Master Quota</span>
                </div>
                <div className="card" style={{ padding: "1rem" }}>
                  <span className="card-meta">Monthly Store Visits</span>
                  <div
                    style={{
                      fontSize: "1.25rem",
                      fontWeight: 700,
                      marginTop: "0.25rem",
                    }}
                  >
                    {billingSummary.usage.monthlyVisits} /{" "}
                    {billingSummary.subscription.entitlements.max_monthly_visits}
                  </div>
                  <span className="card-meta">
                    AI Draft Quota:{" "}
                    {billingSummary.subscription.entitlements.ai_daily_draft_quota}
                    /day
                  </span>
                </div>
              </div>
            )}

            {userRole === "admin" ? (
              <div className="card" style={{ padding: "1.25rem" }}>
                <strong style={{ fontSize: "0.95rem" }}>
                  Seat Allocation &amp; Plan Upgrade
                </strong>
                <p className="card-meta" style={{ margin: "0.25rem 0 0.75rem" }}>
                  Configure workspace seat limits or launch Stripe Checkout / Billing
                  Portal.
                </p>
                <div
                  style={{
                    display: "flex",
                    gap: "0.75rem",
                    alignItems: "center",
                    flexWrap: "wrap",
                  }}
                >
                  <label
                    htmlFor="billing-seat-input"
                    style={{ fontSize: "0.8125rem", fontWeight: 600 }}
                  >
                    Seats:
                  </label>
                  <input
                    id="billing-seat-input"
                    type="number"
                    min={1}
                    max={1000}
                    className="form-input"
                    style={{ width: "100px" }}
                    value={seatInput}
                    onChange={(e) =>
                      setSeatInput(Math.max(1, Number(e.target.value) || 1))
                    }
                  />
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => handleUpdateSeats()}
                    disabled={billingActionLoading !== null}
                  >
                    {billingActionLoading === "seats" ? "Saving…" : "Update Seat Limit"}
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => handleCheckoutUpgrade("pro")}
                    disabled={billingActionLoading !== null}
                  >
                    {billingActionLoading === "checkout-pro"
                      ? "Redirecting…"
                      : "Upgrade to Pro ($149/mo)"}
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => handleCheckoutUpgrade("enterprise")}
                    disabled={billingActionLoading !== null}
                  >
                    {billingActionLoading === "checkout-enterprise"
                      ? "Redirecting…"
                      : "Upgrade to Enterprise ($499/mo)"}
                  </button>
                  {billingSummary?.portalAvailable && (
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={handleOpenBillingPortal}
                      disabled={billingActionLoading !== null}
                    >
                      {billingActionLoading === "portal"
                        ? "Opening…"
                        : "Open Stripe Billing Portal"}
                    </button>
                  )}
                </div>
                {billingSummary && !billingSummary.stripeConfigured && (
                  <p
                    className="card-meta"
                    style={{ marginTop: "0.75rem", color: "#b45309" }}
                  >
                    Stripe Checkout keys (<code>STRIPE_SECRET_KEY</code>,{" "}
                    <code>STRIPE_PRICE_ID_PRO_MONTHLY</code>) are not yet configured in
                    this environment. Local seat and tier entitlements remain manageable.
                  </p>
                )}
              </div>
            ) : (
              <div
                className="card"
                style={{ padding: "1.25rem", background: "var(--bg-subtle)" }}
              >
                <strong style={{ fontSize: "0.875rem" }}>
                  Plan &amp; Capacity Inquiries
                </strong>
                <p className="card-meta" style={{ margin: "0.25rem 0 0" }}>
                  To modify your workspace seat quota, add territory accounts, or adjust
                  billing parameters, please contact your organization administrator or
                  FieldTrack enterprise support.
                </p>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
