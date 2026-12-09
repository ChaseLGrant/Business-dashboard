import "./globals.css";
import type { Metadata, Viewport } from "next";
import { Suspense } from "react";
import { cookies } from "next/headers";
import Link from "next/link";
import { Nav, SubmitOnChange } from "./client";
import { SESSION_COOKIE, verifySession } from "@/lib/auth";
import { getBusiness, getBusinesses } from "@/lib/context";
import { switchBusiness, logout } from "./actions";

export const metadata: Metadata = { title: "The Athlete Market — Growth", robots: { index: false, follow: false } };
export const viewport: Viewport = { width: "device-width", initialScale: 1 };

async function Header() {
  const c = await cookies();
  const uid = await verifySession(c.get(SESSION_COOKIE)?.value);
  if (!uid) return null;
  const [biz, list] = await Promise.all([getBusiness(), getBusinesses()]);
  return (
    <>
      <header className="top">
        <div className="top-inner">
          <Link href="/" className="brand">The Athlete Market</Link>
          <Suspense><Nav /></Suspense>
          {list.length > 1 && (
            <form action={switchBusiness}>
              <SubmitOnChange>
                <select name="business" defaultValue={biz.id} aria-label="Data set">
                  {list.map((b) => <option key={b.id} value={b.id}>{b.isDemo ? "DEMO · " : "LIVE · "}{b.name}</option>)}
                </select>
              </SubmitOnChange>
            </form>
          )}
          <form action={logout}><button className="ghost small">Sign out</button></form>
        </div>
      </header>
      {biz.isDemo && <div className="demo-banner">DEMO DATA — labeled synthetic records, isolated from your live data. Switch to LIVE in the top-right menu.</div>}
    </>
  );
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <Header />
        <main>{children}</main>
      </body>
    </html>
  );
}
