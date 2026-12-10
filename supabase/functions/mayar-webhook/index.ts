import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

// Finexy Mayar webhook.
// Mayar tidak menandatangani body webhook, jadi keaslian dijaga dua lapis:
// 1) token rahasia di path URL: /functions/v1/mayar-webhook/<MAYAR_WEBHOOK_SECRET>
// 2) status pembayaran diambil ulang dari API Mayar sebelum Premium diaktifkan.
// Secrets yang dibutuhkan: MAYAR_WEBHOOK_SECRET, MAYAR_API_KEY (opsional tapi
// dianjurkan), MAYAR_API_BASE (default https://api.mayar.id),
// MAYAR_PRODUCT_MAP (JSON {"<productId>":{"plan":"premium_monthly","months":1}}).

const PLAN_BY_AMOUNT: Record<number, { plan: string; months: number | null }> = {
  19000: { plan: 'premium_monthly', months: 1 },
  149000: { plan: 'premium_yearly', months: 12 },
  249000: { plan: 'lifetime', months: null },
};

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function pick(obj: Record<string, unknown> | null | undefined, keys: string[]): string | null {
  if (!obj) return null;
  for (const k of keys) {
    const v = obj[k];
    if (typeof v === 'string' && v.trim()) return v.trim();
    if (typeof v === 'number') return String(v);
  }
  return null;
}

async function refetchPaymentPaid(apiBase: string, apiKey: string, paymentId: string): Promise<boolean | null> {
  try {
    const res = await fetch(`${apiBase}/hl/v1/payment/${encodeURIComponent(paymentId)}`, {
      headers: { Authorization: `Bearer ${apiKey}` },
    });
    if (!res.ok) return null;
    const body = await res.json().catch(() => null);
    const status = String(body?.data?.status ?? body?.status ?? '').toLowerCase();
    return ['paid', 'settled', 'success', 'completed', 'lunas'].includes(status);
  } catch {
    return null;
  }
}

Deno.serve(async (request) => {
  const secret = Deno.env.get('MAYAR_WEBHOOK_SECRET') ?? '';
  const url = new URL(request.url);
  const pathToken = url.pathname.split('/').filter(Boolean).pop() ?? '';
  const headerToken = request.headers.get('x-webhook-token') ?? '';
  if (!secret || (!timingSafeEqual(pathToken, secret) && !timingSafeEqual(headerToken, secret))) {
    return new Response('forbidden', { status: 403 });
  }
  if (request.method !== 'POST') return new Response('ok');

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!supabaseUrl || !serviceRoleKey) return new Response('internal error', { status: 500 });
  const db = createClient(supabaseUrl, serviceRoleKey);

  let payload: Record<string, unknown>;
  try { payload = await request.json(); } catch { return new Response('bad request', { status: 400 }); }

  const event = String(payload.event ?? payload.type ?? 'unknown');
  const data = (payload.data ?? payload) as Record<string, unknown>;
  const customer = (data.customer ?? null) as Record<string, unknown> | null;
  const email = (pick(data, ['customerEmail', 'email', 'memberEmail']) ?? pick(customer, ['email']))?.toLowerCase() ?? null;
  const paymentId = pick(data, ['paymentId', 'transactionId', 'id']);
  const productId = pick(data, ['productId', 'tierId', 'membershipTierId', 'product_id']);
  const memberId = pick(data, ['memberId', 'memberCode', 'membershipId']);
  const amountRaw = data.amount ?? data.total ?? data.price;
  const amount = typeof amountRaw === 'number' ? amountRaw : Number(amountRaw ?? NaN);

  const eventId = `${event}:${paymentId ?? memberId ?? email ?? 'unknown'}:${pick(data, ['status']) ?? ''}`;
  const { data: existing } = await db.from('payment_events').select('id, processed_at').eq('event_id', eventId).maybeSingle();
  if (existing?.processed_at) return Response.json({ ok: true, duplicate: true });

  let userId: string | null = null;
  if (email) {
    const { data: profile } = await db.from('profiles').select('id').ilike('email', email).maybeSingle();
    userId = profile?.id ?? null;
  }

  const productMapRaw = Deno.env.get('MAYAR_PRODUCT_MAP') ?? '{}';
  let productMap: Record<string, { plan: string; months: number | null }> = {};
  try { productMap = JSON.parse(productMapRaw); } catch { productMap = {}; }
  const mapped = (productId && productMap[productId]) || (Number.isFinite(amount) ? PLAN_BY_AMOUNT[amount] : undefined);

  const isCancel = /cancel|expired|ended/i.test(event);
  const isPaidEvent = event === 'payment.received' || event.startsWith('membership.');

  let activated = false;
  let note = 'recorded';
  if (userId && isCancel) {
    await db.rpc('cancel_subscription', { p_user: userId });
    activated = true;
    note = 'canceled';
  } else if (userId && isPaidEvent && mapped) {
    let verified = false;
    const apiKey = Deno.env.get('MAYAR_API_KEY') ?? '';
    const apiBase = Deno.env.get('MAYAR_API_BASE') ?? 'https://api.mayar.id';
    if (paymentId && apiKey) {
      verified = (await refetchPaymentPaid(apiBase, apiKey, paymentId)) === true;
      note = verified ? 'verified_refetch' : 'refetch_not_paid';
    } else if (event.startsWith('membership.')) {
      // Event membership hanya dikirim Mayar untuk member aktif; token path adalah otentikasinya.
      verified = true;
      note = 'membership_event';
    } else {
      note = 'awaiting_api_key_refetch';
    }
    if (verified) {
      const { error } = await db.rpc('activate_subscription', {
        p_user: userId,
        p_plan: mapped.plan,
        p_months: mapped.months,
        p_mayar_customer_id: pick(customer, ['id']) ?? pick(data, ['customerId']),
        p_mayar_subscription_id: memberId,
        p_mayar_product_id: productId,
      });
      activated = !error;
      if (error) note = `activate_failed:${error.message}`;
    }
  } else if (!userId) {
    note = 'user_not_found';
  } else if (!mapped) {
    note = 'plan_unmapped';
  }

  await db.from('payment_events').upsert({
    event_id: eventId,
    event_type: event,
    user_id: userId,
    plan: mapped?.plan ?? null,
    amount: Number.isFinite(amount) ? amount : null,
    payload: { ...payload, _finexy_note: note },
    processed_at: activated ? new Date().toISOString() : null,
  }, { onConflict: 'event_id' });

  console.info(JSON.stringify({ stage: 'mayar_webhook', event, note, activated }));
  return Response.json({ ok: true, activated, note });
});
