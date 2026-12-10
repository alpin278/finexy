import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { FREE_FEATURES, PLAN_PRICES, PREMIUM_FEATURES, formatRupiah, planLabel, startCheckout, useSubscription } from '../lib/billing';
import { useAuth } from '../context/useAuth';

type PaidPlan = keyof typeof PLAN_PRICES;

export function PricingPage() {
  const { user } = useAuth();
  const sub = useSubscription();
  const [params] = useSearchParams();
  const [busy, setBusy] = useState<PaidPlan | null>(null);
  const [error, setError] = useState('');
  const paid = params.get('status') === 'selesai';

  const buy = async (plan: PaidPlan) => {
    setError('');
    if (!user) { window.location.assign(`/signup?next=/harga`); return; }
    setBusy(plan);
    const result = await startCheckout(plan);
    setBusy(null);
    if (result.link) { window.location.assign(result.link); return; }
    setError(result.error ?? 'Pembayaran Premium belum aktif.');
  };

  const card = (plan: PaidPlan, highlight: boolean, note: string) => (
    <article key={plan} className={`rounded-3xl border p-6 ${highlight ? 'border-accent bg-accent/[0.06] shadow-[0_12px_32px_-12px_rgba(0,0,0,0.18)]' : 'border-border bg-white'}`}>
      <p className="text-xs font-bold uppercase tracking-[0.14em] text-accent">{PLAN_PRICES[plan].label}</p>
      <p className="mt-3 text-3xl font-bold tracking-tight text-primary">{formatRupiah(PLAN_PRICES[plan].amount)}<span className="text-sm font-medium text-secondary"> {PLAN_PRICES[plan].period}</span></p>
      <p className="mt-2 text-xs leading-5 text-secondary">{note}</p>
      <button type="button" disabled={busy !== null || sub.plan === plan || sub.plan === 'lifetime'} onClick={() => void buy(plan)}
        className="mt-5 w-full rounded-full bg-accent px-5 py-3 text-sm font-semibold text-white hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-50">
        {sub.plan === plan || sub.plan === 'lifetime' ? 'Paketmu saat ini' : busy === plan ? 'Membuka pembayaran…' : user ? 'Beli Premium' : 'Daftar lalu beli'}
      </button>
    </article>
  );

  return (
    <main className="min-h-screen bg-canvas px-4 py-10 text-primary sm:px-6">
      <div className="mx-auto max-w-5xl">
        <header className="text-center">
          <Link to={user ? '/overview' : '/login'} className="text-xs font-semibold text-accent hover:text-accent-hover">← Kembali ke Finexy</Link>
          <h1 className="mt-4 text-3xl font-bold tracking-tight sm:text-4xl">Catat keuangan semudah chat</h1>
          <p className="mx-auto mt-3 max-w-2xl text-sm leading-6 text-secondary">
            Mulai gratis untuk pencatatan dasar. Premium membuka bot Telegram tanpa batas, notifikasi dan alarm budget,
            split transaksi, transaksi berulang, impor CSV, backup, dan laporan lengkap.
          </p>
          {user && !sub.loading && (
            <p className="mt-4 text-sm font-medium text-primary">
              Paketmu saat ini: <span className="font-bold">{planLabel(sub.plan)}</span>
              {sub.currentPeriodEnd ? `, aktif sampai ${new Date(sub.currentPeriodEnd).toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' })}` : ''}
            </p>
          )}
          {paid && <p role="status" className="mx-auto mt-4 max-w-xl rounded-2xl border border-success/25 bg-success/10 px-4 py-3 text-sm font-medium text-primary">Terima kasih. Bila pembayaranmu sudah terkonfirmasi, Premium aktif otomatis. Muat ulang halaman ini untuk melihat paket terbarumu.</p>}
          {error && <p role="alert" className="mx-auto mt-4 max-w-xl rounded-2xl border border-danger/25 bg-danger/10 px-4 py-3 text-sm font-medium text-danger">{error}</p>}
        </header>

        <section className="mt-10 grid gap-4 md:grid-cols-2">
          <article className="rounded-3xl border border-border bg-white p-6">
            <p className="text-xs font-bold uppercase tracking-[0.14em] text-secondary">Gratis</p>
            <p className="mt-3 text-3xl font-bold tracking-tight">Rp0<span className="text-sm font-medium text-secondary"> selamanya</span></p>
            <ul className="mt-5 space-y-2.5 text-sm text-secondary">
              {FREE_FEATURES.map((f) => <li key={f} className="flex gap-2"><i className="bi bi-check2 text-success" aria-hidden="true" />{f}</li>)}
            </ul>
            {!user && <Link to="/signup" className="mt-6 inline-block rounded-full border border-border px-5 py-2.5 text-sm font-semibold text-primary hover:border-accent/40">Mulai gratis</Link>}
          </article>
          <article className="rounded-3xl border border-border bg-white p-6">
            <p className="text-xs font-bold uppercase tracking-[0.14em] text-accent">Premium membuka</p>
            <ul className="mt-5 space-y-2.5 text-sm text-secondary">
              {PREMIUM_FEATURES.map((f) => <li key={f} className="flex gap-2"><i className="bi bi-gem text-accent" aria-hidden="true" />{f}</li>)}
            </ul>
          </article>
        </section>

        <section className="mt-4 grid gap-4 md:grid-cols-3">
          {card('premium_monthly', false, 'Fleksibel, berhenti kapan saja. Perpanjangan otomatis selama belum dibatalkan.')}
          {card('premium_yearly', true, 'Setara sekitar Rp12.417 per bulan. Pilihan paling hemat untuk pemakaian rutin.')}
          {card('lifetime', false, 'Sekali bayar untuk akunmu, tanpa perpanjangan. Penarik awal untuk pengguna pertama.')}
        </section>

        <section className="mt-10 rounded-3xl border border-border bg-white p-6 text-sm leading-6 text-secondary">
          <h2 className="text-base font-bold text-primary">Syarat langganan dan pembatalan</h2>
          <p className="mt-2">Premium aktif sesudah pembayaran terkonfirmasi dan berlaku selama masa langganan yang dipilih. Perpanjangan mengikuti penagihan otomatis Mayar selama langganan belum dibatalkan. Pembatalan menghentikan perpanjangan berikutnya, dan Premium tetap aktif sampai akhir masa yang sudah dibayar. Paket seumur hidup berlaku sekali bayar untuk akun pembeli dan tidak dapat dipindahkan ke akun lain. Harga dapat berubah untuk pembelian baru, perubahan tidak mengubah masa Premium yang sudah dibayar.</p>
          <h2 className="mt-6 text-base font-bold text-primary">Batasan yang perlu kamu tahu</h2>
          <p className="mt-2">Transfer dompet hanya untuk mata uang yang sama. Kurs mata uang asing berupa cache on demand dan laporan historis tidak dikonversi. Impor hanya CSV generik, tanpa Open Banking, PDF, atau OCR. Telegram mendukung pemasukan, pengeluaran, dan transfer tertentu, belum mendukung split.</p>
          <p className="mt-6 flex flex-wrap gap-4 text-xs font-semibold">
            <Link to="/privasi" className="text-accent hover:text-accent-hover">Kebijakan Privasi</Link>
            <Link to="/syarat" className="text-accent hover:text-accent-hover">Syarat Layanan</Link>
          </p>
        </section>
      </div>
    </main>
  );
}

export default PricingPage;
