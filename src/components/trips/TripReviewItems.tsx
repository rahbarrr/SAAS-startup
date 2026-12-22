"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent, type ReactNode } from "react";

type FollowUp = {
  id: string;
  description: string;
  due_date: string;
  owner_user_id: string;
  resolved_at: string | null;
};
type Expense = {
  id: string;
  visit_id: string;
  receipt_id: string;
  replacement_path: string | null;
  amount_minor: number;
  currency: string;
  category: string;
  status: string;
  revision: string;
  history: { action: string; at: string; note?: string | null }[];
};
type Receipt = { id: string; visit_id: string; caption: string };
type Choice = { id: string; label: string };

interface Props {
  orgId: string;
  tripId: string;
  isEmployee: boolean;
  isManager: boolean;
  canCreate: boolean;
  followUps: FollowUp[];
  expenses: Expense[];
  visits: Choice[];
  receipts: Receipt[];
  team: Choice[];
}

export function TripReviewItems({
  orgId,
  tripId,
  isEmployee,
  isManager,
  canCreate,
  followUps,
  expenses,
  visits,
  receipts,
  team,
}: Props) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ message: string; error: boolean }>();
  const [visitId, setVisitId] = useState(visits[0]?.id ?? "");

  const endpoint = `/api/orgs/${orgId}/trips/${tripId}/review-items`;

  async function request(payload: Record<string, unknown>) {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error?.message ?? "Could not save.");
    return result.data;
  }

  function submit(
    build: (
      fields: FormData
    ) => Record<string, unknown> | Promise<Record<string, unknown>>
  ) {
    return async (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      if (busy) return;
      const form = event.currentTarget;
      setBusy(true);
      setFeedback(undefined);
      try {
        await request(await build(new FormData(form)));
        setFeedback({ message: "Saved.", error: false });
        router.refresh();
      } catch (error) {
        setFeedback({
          message: error instanceof Error ? error.message : "Could not save.",
          error: true,
        });
      } finally {
        setBusy(false);
      }
    };
  }

  function expenseForm(targetVisit: string, expense?: Expense) {
    const available = receipts.filter((receipt) => receipt.visit_id === targetVisit);
    if (!available.length && !expense)
      return (
        <p>
          Upload and sync the receipt in{" "}
          <a href={`/visits/${targetVisit}`}>visit evidence</a> first.
        </p>
      );
    return (
      <ReviewForm
        busy={busy}
        button={expense ? "Resubmit expense" : "Submit expense"}
        onSubmit={submit(async (fields) => {
          const file = fields.get("replacement");
          let replacementId: string | undefined;
          if (expense && file instanceof File && file.size > 0) {
            if (
              file.size > 26_214_400 ||
              !["image/jpeg", "image/png", "image/webp", "application/pdf"].includes(
                file.type
              )
            )
              throw new Error("Choose a JPEG, PNG, WebP, or PDF receipt up to 25 MiB.");
            replacementId = crypto.randomUUID();
            const ticket = await request({
              action: "replacement_ticket",
              id: expense.id,
              replacementId,
            });
            const uploaded = await fetch(ticket.signedUploadUrl, {
              method: "PUT",
              headers: { "Content-Type": file.type },
              body: file,
            });
            if (!uploaded.ok) throw new Error("Could not upload replacement receipt.");
          }
          return {
            ...(expense
              ? {
                  action: "resubmit_expense",
                  id: expense.id,
                  expectedRevision: expense.revision,
                }
              : { action: "submit_expense", visitId: targetVisit }),
            amountMinor: Math.round(Number(fields.get("amount")) * 100),
            currency: fields.get("currency"),
            category: fields.get("category"),
            receiptId: replacementId ? undefined : fields.get("receiptId") || undefined,
            replacementId,
          };
        })}
      >
        <label>
          Amount{" "}
          <input
            name="amount"
            type="number"
            min="0.01"
            max="1000000"
            step="0.01"
            required
            defaultValue={expense ? (expense.amount_minor / 100).toFixed(2) : undefined}
          />
        </label>
        <label>
          Currency{" "}
          <select name="currency" defaultValue={expense?.currency ?? "INR"}>
            {["INR", "USD", "EUR", "GBP"].map((item) => (
              <option key={item}>{item}</option>
            ))}
          </select>
        </label>
        <label>
          Category{" "}
          <select name="category" defaultValue={expense?.category ?? "transport"}>
            {["transport", "food", "lodging", "other"].map((item) => (
              <option key={item}>{item}</option>
            ))}
          </select>
        </label>
        <label>
          Receipt{" "}
          <select
            name="receiptId"
            required={!expense}
            defaultValue={expense ? "" : undefined}
          >
            {expense && <option value="">Keep current receipt</option>}
            {available.map((item) => (
              <option key={item.id} value={item.id}>
                {item.caption || item.id}
              </option>
            ))}
          </select>
        </label>
        {expense && (
          <label>
            Upload replacement receipt{" "}
            <input
              name="replacement"
              type="file"
              accept="image/jpeg,image/png,image/webp,application/pdf"
            />
          </label>
        )}
      </ReviewForm>
    );
  }

  return (
    <section className="card" aria-labelledby="trip-review-items-heading">
      <h2 id="trip-review-items-heading" className="card-title">
        Follow-ups and expenses
      </h2>
      {feedback && <p role={feedback.error ? "alert" : "status"}>{feedback.message}</p>}
      {isEmployee && canCreate && visits.length > 0 && (
        <>
          <label>
            Visit{" "}
            <select value={visitId} onChange={(event) => setVisitId(event.target.value)}>
              {visits.map((visit) => (
                <option key={visit.id} value={visit.id}>
                  {visit.label}
                </option>
              ))}
            </select>
          </label>
          {visitId && (
            <>
              <ReviewForm
                busy={busy}
                button="Add follow-up"
                onSubmit={submit((fields) => ({
                  action: "create_follow_up",
                  visitId,
                  description: fields.get("description"),
                  dueDate: fields.get("dueDate"),
                }))}
              >
                <label>
                  Follow-up{" "}
                  <input name="description" required minLength={3} maxLength={1000} />
                </label>
                <label>
                  Due date <input name="dueDate" type="date" required />
                </label>
              </ReviewForm>
              <div key={visitId}>{expenseForm(visitId)}</div>
            </>
          )}
        </>
      )}
      <h3>Follow-ups</h3>
      {followUps.length ? (
        <ul>
          {followUps.map((item) => (
            <li key={item.id}>
              <strong>{item.description}</strong>
              <p>
                Due {item.due_date} · {item.resolved_at ? "Resolved" : "Open"}
                {" · "}
                {team.find((member) => member.id === item.owner_user_id)?.label ??
                  (item.owner_user_id === team[0]?.id
                    ? team[0]?.label
                    : "Assigned employee")}
              </p>
              {isManager && !item.resolved_at && (
                <>
                  <ReviewForm
                    busy={busy}
                    button="Resolve"
                    onSubmit={submit(() => ({
                      action: "resolve_follow_up",
                      id: item.id,
                    }))}
                  />
                  {team.length > 0 && (
                    <ReviewForm
                      busy={busy}
                      button="Reassign"
                      onSubmit={submit((fields) => ({
                        action: "reassign_follow_up",
                        id: item.id,
                        ownerId: fields.get("ownerId"),
                      }))}
                    >
                      <label>
                        Owner{" "}
                        <select name="ownerId" defaultValue={item.owner_user_id} required>
                          {team.map((member) => (
                            <option key={member.id} value={member.id}>
                              {member.label}
                            </option>
                          ))}
                        </select>
                      </label>
                    </ReviewForm>
                  )}
                </>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p>No follow-ups yet.</p>
      )}
      <h3>Expenses</h3>
      {expenses.length ? (
        <ul>
          {expenses.map((item) => (
            <li key={item.id}>
              <strong>
                {new Intl.NumberFormat(undefined, {
                  style: "currency",
                  currency: item.currency,
                }).format(item.amount_minor / 100)}
              </strong>
              <p>
                {item.category} · {item.status.replaceAll("_", " ")}
              </p>
              <a
                href={
                  item.replacement_path
                    ? `${endpoint}?expenseId=${item.id}`
                    : `/api/orgs/${orgId}/visits/${item.visit_id}/evidence?evidenceId=${item.receipt_id}&download=true`
                }
              >
                Download receipt
              </a>
              {item.history.length > 0 && (
                <details open={item.status === "correction_requested"}>
                  <summary>Expense decision history</summary>
                  <ol>
                    {item.history.map((entry, index) => (
                      <li key={`${entry.at}-${index}`}>
                        {entry.action === "approve_expense"
                          ? "Approved"
                          : entry.action === "request_expense_correction"
                            ? "Correction requested"
                            : entry.action === "resubmit_expense"
                              ? "Resubmitted"
                              : entry.action}
                        {" · "}
                        <time dateTime={entry.at}>
                          {entry.at.slice(0, 16).replace("T", " ")} UTC
                        </time>
                        {entry.note && <p>{entry.note}</p>}
                      </li>
                    ))}
                  </ol>
                </details>
              )}
              {isManager && item.status === "pending" && (
                <>
                  <ReviewForm
                    busy={busy}
                    button="Approve expense"
                    onSubmit={submit(() => ({
                      action: "approve_expense",
                      id: item.id,
                      expectedRevision: item.revision,
                    }))}
                  />
                  <ReviewForm
                    busy={busy}
                    button="Request correction"
                    onSubmit={submit((fields) => ({
                      action: "request_expense_correction",
                      id: item.id,
                      expectedRevision: item.revision,
                      note: fields.get("note"),
                    }))}
                  >
                    <label>
                      Correction reason{" "}
                      <input name="note" required minLength={3} maxLength={1000} />
                    </label>
                  </ReviewForm>
                </>
              )}
              {isEmployee &&
                item.status === "correction_requested" &&
                expenseForm(item.visit_id, item)}
            </li>
          ))}
        </ul>
      ) : (
        <p>No expenses yet.</p>
      )}
    </section>
  );
}

function ReviewForm({
  busy,
  button,
  onSubmit,
  children,
}: {
  busy: boolean;
  button: string;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  children?: ReactNode;
}) {
  return (
    <form onSubmit={onSubmit} style={{ marginBlock: "0.75rem" }}>
      <fieldset
        disabled={busy}
        style={{
          display: "flex",
          flexWrap: "wrap",
          gap: "0.75rem",
          alignItems: "end",
          border: 0,
          padding: 0,
        }}
      >
        {children}
        <button type="submit" className="btn btn-secondary">
          {button}
        </button>
      </fieldset>
    </form>
  );
}
