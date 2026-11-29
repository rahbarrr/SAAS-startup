"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";

export function RefreshDashboard() {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  return (
    <button
      type="button"
      className="btn btn-secondary"
      disabled={pending}
      aria-busy={pending}
      onClick={() => startTransition(() => router.refresh())}
    >
      {pending ? "Refreshing dashboard…" : "Refresh dashboard"}
    </button>
  );
}
