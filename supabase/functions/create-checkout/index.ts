import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

// Membuat tautan pembayaran Mayar untuk paket Premium Finexy.
// Bila MAYAR_API_KEY terpasang, tautan dibuat dinamis lewat API Mayar.
// Bila belum, dipakai tautan produk statis dari secret MAYAR_LINK_*.
const PLANS: Record<string, { amount: number; label: string; linkEnv: string }> = {
  premium_monthly: { amount: 19000, label: 'Finexy Premium Bulanan', linkEnv: 'MAYAR_LINK_MONTHLY' },
  premium_yearly: { amount: 149000, label: 'Finexy Premium Tahunan', linkEnv: 'MAYAR_LINK_YEARLY' },
  lifetime: { amount: 249000, label: 'Finexy Premium Seumur Hidup', linkEnv: 'MAYAR_LINK_LIFETIME' },
};

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: cors });
  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
  if (!supabaseUrl || !serviceRoleKey || !anonKey) {
    return Response.json({ error: 'Konfigurasi server belum lengkap.' }, { status: 500, headers: cors });
  }
  const authHeader = request.headers.get('Authorization') ?? '';
  const userClient = createClient(supabaseUrl, anonKey, { global: { headers: { Authorization: authHeader } } });
  const { data: userData, error: userError } = await userClient.auth.getUser();
  if (userError || !userData.user) {
    return Response.json({ error: 'Masuk dulu untuk membeli Premium.' }, { status: 401, headers: cors });
  }
  const user = userData.user;

  let planKey = '';
  try { planKey = String((await request.json())?.plan ?? ''); } catch { planKey = ''; }
  const plan = PLANS[planKey];
  if (!plan) return Response.json({ error: 'Paket tidak dikenal.' }, { status: 400, headers: cors });

  const appUrl = Deno.env.get('APP_URL') ?? 'https://finexy-alfinnn.vercel.app';
  const apiKey = Deno.env.get('MAYAR_API_KEY') ?? '';
  const apiBase = Deno.env.get('MAYAR_API_BASE') ?? 'https://api.mayar.id';

  if (apiKey) {
    try {
      const res = await fetch(`${apiBase}/hl/v1/payment/create`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          name: user.user_metadata?.display_name ?? user.email,
          email: user.email,
          amount: plan.amount,
          description: `${plan.label} untuk akun Finexy ${user.email}`,
          redirectUrl: `${appUrl}/harga?status=selesai`,
        }),
      });
      const body = await res.json().catch(() => null);
      const link = body?.data?.link ?? body?.data?.paymentLink ?? body?.link;
      if (res.ok && link) return Response.json({ link, plan: planKey }, { headers: cors });
      console.info(JSON.stringify({ stage: 'mayar_checkout_failed', status: res.status }));
    } catch (error) {
      console.info(JSON.stringify({ stage: 'mayar_checkout_error', error_class: error instanceof Error ? error.name : 'unknown' }));
    }
  }

  const staticLink = Deno.env.get(plan.linkEnv) ?? '';
  if (staticLink) {
    const sep = staticLink.includes('?') ? '&' : '?';
    return Response.json({ link: `${staticLink}${sep}email=${encodeURIComponent(user.email ?? '')}`, plan: planKey }, { headers: cors });
  }
  return Response.json({ error: 'Pembayaran Premium belum aktif. Coba lagi nanti atau hubungi pengembang.' }, { status: 503, headers: cors });
});
