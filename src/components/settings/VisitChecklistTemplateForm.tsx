"use client";

import { useState, type FormEvent } from "react";

export interface VisitChecklistTemplateItem {
  label: string;
  answerType: "boolean" | "number" | "text";
  required: boolean;
}

type DraftItem = VisitChecklistTemplateItem & { id: number };

export function VisitChecklistTemplateForm({
  orgId,
  initialItems,
  initialRevision,
}: {
  orgId: string;
  initialItems: VisitChecklistTemplateItem[];
  initialRevision: string | null;
}) {
  const [items, setItems] = useState<DraftItem[]>(() =>
    initialItems.map((item, id) => ({ ...item, id }))
  );
  const [nextId, setNextId] = useState(initialItems.length);
  const [revision, setRevision] = useState(initialRevision);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ message: string; error: boolean }>();

  function update(id: number, change: Partial<VisitChecklistTemplateItem>) {
    setItems((current) =>
      current.map((item) => (item.id === id ? { ...item, ...change } : item))
    );
  }

  async function publish(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setFeedback(undefined);
    try {
      const result = await fetch(`/api/orgs/${orgId}/visit-checklist-template`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          expectedRevision: revision,
          items: items.map(({ label, answerType, required }) => ({
            label,
            answerType,
            required,
          })),
        }),
      });
      const response = await result.json();
      if (!result.ok || !response.data?.revision)
        throw new Error(response.error?.message ?? "Could not publish checklist.");
      setRevision(response.data.revision);
      setFeedback({ message: "Checklist published for future visits.", error: false });
    } catch (error) {
      setFeedback({
        message: error instanceof Error ? error.message : "Could not publish checklist.",
        error: true,
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="card" aria-labelledby="visit-checklist-template">
      <h2 id="visit-checklist-template" className="card-title">
        Team visit checklist
      </h2>
      <p className="card-meta">
        Published changes take effect when your team starts a new visit on a
        manager-assigned trip.
      </p>
      <form onSubmit={publish}>
        {items.map((item, index) => (
          <fieldset key={item.id} disabled={saving}>
            <legend>Question {index + 1}</legend>
            <label>
              Question
              <input
                value={item.label}
                maxLength={240}
                required
                onChange={(event) => update(item.id, { label: event.target.value })}
              />
            </label>
            <label>
              Answer type
              <select
                value={item.answerType}
                onChange={(event) =>
                  update(item.id, {
                    answerType: event.target
                      .value as VisitChecklistTemplateItem["answerType"],
                  })
                }
              >
                <option value="boolean">Yes or no</option>
                <option value="number">Number</option>
                <option value="text">Text</option>
              </select>
            </label>
            <label>
              <input
                type="checkbox"
                checked={item.required}
                onChange={(event) => update(item.id, { required: event.target.checked })}
              />
              Required
            </label>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={items.length === 1}
              onClick={() =>
                setItems((current) => current.filter(({ id }) => id !== item.id))
              }
            >
              Remove question
            </button>
          </fieldset>
        ))}
        <button
          type="button"
          className="btn btn-secondary"
          disabled={saving || items.length >= 30}
          onClick={() => {
            setItems((current) => [
              ...current,
              { id: nextId, label: "", answerType: "text", required: false },
            ]);
            setNextId((id) => id + 1);
          }}
        >
          Add question
        </button>
        <button type="submit" className="btn btn-primary" disabled={saving}>
          {saving ? "Publishing…" : "Publish checklist"}
        </button>
        {feedback && <p role={feedback.error ? "alert" : "status"}>{feedback.message}</p>}
      </form>
    </section>
  );
}
