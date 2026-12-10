import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useSubscription } from '../../lib/billing';

export function PremiumGate({ feature, children }: { feature: string; children: ReactNode }) {
  const sub = useSubscription();
  if (sub.loading) return <div role="status" className="rounded-2xl border border-border bg-white p-6 text-center text-sm text-secondary">Memeriksa paketmu…</div>;
  if (sub.isPremium) return <>{children}</>;
  return (
    <div className="rounded-2xl border border-accent/25 bg-accent/[0.06] p-6 text-center">
      <i className="bi bi-gem text-2xl text-accent" aria-hidden="true" />
      <p className="mt-2 text-sm font-semibold text-primary">{feature} adalah fitur Premium</p>
      <p className="mx-auto mt-1 max-w-md text-xs leading-5 text-secondary">
        Paket Gratis tetap bisa mencatat transaksi, dompet, kategori, dan budget dasar tanpa batas.
        Premium membuka bot Telegram tanpa batas, alarm budget, split, transaksi berulang, impor CSV, backup, dan laporan lengkap.
      </p>
      <Link to="/harga" className="mt-4 inline-flex items-center gap-2 rounded-full bg-accent px-5 py-2.5 text-sm font-semibold text-white hover:bg-accent-hover">
        Lihat Premium Rp19.000 per bulan
      </Link>
    </div>
  );
}

export function PremiumNotice({ feature }: { feature: string }) {
  const sub = useSubscription();
  if (sub.loading || sub.isPremium) return null;
  return (
    <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-accent/25 bg-accent/[0.06] px-4 py-3">
      <p className="text-xs font-medium text-primary">{feature} termasuk fitur Premium.</p>
      <Link to="/harga" className="text-xs font-semibold text-accent hover:text-accent-hover">Upgrade Premium</Link>
    </div>
  );
}

export function PlanBadge() {
  const sub = useSubscription();
  if (sub.loading) return null;
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-semibold ${sub.isPremium ? 'bg-accent/15 text-accent' : 'bg-surface text-secondary border border-border'}`}>
      <i className={`bi ${sub.isPremium ? 'bi-gem' : 'bi-person'}`} aria-hidden="true" />
      {sub.isPremium ? 'Premium' : 'Gratis'}
    </span>
  );
}
