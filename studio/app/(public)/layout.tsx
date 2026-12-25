import Link from "next/link";

import { APP_NAME } from "@/lib/brand";
import { company, LEGAL_LINKS } from "@/lib/legal";
import { Icon } from "../(app)/components/icons";

export default function PublicLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="site">
      <header className="site-head">
        <Link href="/welcome" className="site-brand"><span className="brand-tile"><Icon name="zap" size={18} strokeWidth={2} /></span><b>{APP_NAME}</b></Link>
        <nav aria-label="Website">
          <Link href="/pricing">Pricing</Link>
          <Link href="/login">Sign in</Link>
          <Link className="btn btn-primary btn-sm" href="/signup">Start free</Link>
        </nav>
      </header>
      <main>{children}</main>
      <footer className="site-foot">
        <span>{company().name}</span>
        <nav aria-label="Legal">{LEGAL_LINKS.map(([id, label]) => <Link key={id} href={`/legal/${id}`}>{label}</Link>)}</nav>
      </footer>
    </div>
  );
}
