import { useEffect, useState } from 'react';
import { supabase } from './supabase';
import { useAuth } from '../context/useAuth';

export type PlanKey = 'free' | 'premium_monthly' | 'premium_yearly' | 'lifetime';

export interface SubscriptionState {
  plan: PlanKey;
  status: string;
  isPremium: boolean;
  currentPeriodEnd: string | null;
  telegramUsedThisMonth: number;
  telegramFreeLimit: number;
  loading: boolean;
}

export const TELEGRAM_FREE_LIMIT = 30;

export const PLAN_PRICES = {
  premium_monthly: { amount: 19000, label: 'Premium Bulanan', period: 'per bulan' },
  premium_yearly: { amount: 149000, label: 'Premium Tahunan', period: 'per tahun' },
  lifetime: { amount: 249000, label: 'Premium Seumur Hidup', period: 'sekali bayar' },
} as const;

export const FREE_FEATURES = [
  'Catat pemasukan dan pengeluaran tanpa batas dari web',
  'Dompet, kategori, dan budget dasar',
  'Bot Telegram sampai 30 perintah per bulan',
  'Laporan dasar bulan berjalan',
];

export const PREMIUM_FEATURES = [
  'Semua fitur Gratis',
  'Bot Telegram tanpa batas',
  'Notifikasi dan alarm budget lewat Telegram',
  'Split transaksi ke beberapa kategori',
  'Transaksi berulang terjadwal',
  'Impor CSV mutasi',
  'Backup dan restore data',
  'Laporan lengkap semua periode dan rentang khusus',
];

// Akun pendiri tetap Premium selama tabel langganan belum terpasang di database.
// Sesudah migrasi berjalan, baris lifetime di tabel subscriptions yang berlaku.
const FOUNDER_EMAILS = ['alfinfebrian155@gmail.com', 'apinbian@gmail.com'];

const FREE_STATE: SubscriptionState = {
  plan: 'free', status: 'active', isPremium: false,
  currentPeriodEnd: null, telegramUsedThisMonth: 0,
  telegramFreeLimit: TELEGRAM_FREE_LIMIT, loading: false,
};

export async function loadMySubscription(email?: string | null): Promise<SubscriptionState> {
  try {
    const { data, error } = await supabase.rpc('my_subscription');
    if (error || !data) throw error ?? new Error('no data');
    const row = data as Record<string, unknown>;
    return {
      plan: (row.plan as PlanKey) ?? 'free',
      status: String(row.status ?? 'active'),
      isPremium: Boolean(row.is_premium),
      currentPeriodEnd: (row.current_period_end as string | null) ?? null,
      telegramUsedThisMonth: Number(row.telegram_used_this_month ?? 0),
      telegramFreeLimit: Number(row.telegram_free_limit ?? TELEGRAM_FREE_LIMIT),
      loading: false,
    };
  } catch {
    if (email && FOUNDER_EMAILS.includes(email.toLowerCase())) {
      return { ...FREE_STATE, plan: 'lifetime', isPremium: true };
    }
    return FREE_STATE;
  }
}

export function useSubscription(): SubscriptionState {
  const { user } = useAuth();
  const [loaded, setLoaded] = useState<SubscriptionState | null>(null);
  useEffect(() => {
    let cancelled = false;
    if (!user) return;
    void loadMySubscription(user.email).then((next) => { if (!cancelled) setLoaded(next); });
    return () => { cancelled = true; };
  }, [user]);
  if (!user) return FREE_STATE;
  return loaded ?? { ...FREE_STATE, loading: true };
}

export async function startCheckout(plan: keyof typeof PLAN_PRICES): Promise<{ link?: string; error?: string }> {
  const { data, error } = await supabase.functions.invoke('create-checkout', { body: { plan } });
  if (error) {
    const fallback = import.meta.env[`VITE_MAYAR_LINK_${plan === 'premium_monthly' ? 'MONTHLY' : plan === 'premium_yearly' ? 'YEARLY' : 'LIFETIME'}`] as string | undefined;
    if (fallback) return { link: fallback };
    return { error: 'Pembayaran Premium belum aktif. Coba lagi nanti atau hubungi pengembang.' };
  }
  const link = (data as { link?: string; error?: string } | null)?.link;
  if (link) return { link };
  return { error: (data as { error?: string } | null)?.error ?? 'Pembayaran Premium belum aktif.' };
}

export function formatRupiah(amount: number): string {
  return new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', minimumFractionDigits: 0 }).format(amount);
}

export function planLabel(plan: PlanKey): string {
  if (plan === 'premium_monthly') return 'Premium Bulanan';
  if (plan === 'premium_yearly') return 'Premium Tahunan';
  if (plan === 'lifetime') return 'Premium Seumur Hidup';
  return 'Gratis';
}
