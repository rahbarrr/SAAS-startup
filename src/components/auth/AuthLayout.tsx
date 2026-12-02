import Link from "next/link";
import type { ReactNode } from "react";
import { Route } from "lucide-react";
import { ThemeToggle } from "@/components/theme";

export function AuthLayout({ children }: { children: ReactNode }): ReactNode {
  return (
    <div className="workspace-auth">
      <header>
        <Link href="/" className="workspace-wordmark">
          <Route aria-hidden="true" />
          FieldTrack
        </Link>
        <ThemeToggle />
      </header>
      <main className="workspace-auth-form">{children}</main>
    </div>
  );
}
