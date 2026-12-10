import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

type TelegramMessage = { text?: string; from?: { id?: number }; chat?: { id?: number } };
type TelegramCallback = { id?: string; data?: string; from?: { id?: number }; message?: { chat?: { id?: number }; message_id?: number } };
type TelegramUpdate = { update_id?: number; message?: TelegramMessage; callback_query?: TelegramCallback };
type FinanceAction = 'menu' | 'wallets' | 'budgets' | 'transactions' | 'recurring' | 'transfer';
type FinanceSnapshot = { status?: string; wallets?: Array<{ name: string; currency: string; balance: number | string }>; budgets?: Array<{ category: string; currency: string; spent: number | string; limit: number | string; remaining: number | string; progress: number | string; status: string }>; transactions?: Array<{ type: string; amount: number | string; currency: string; category: string; wallet: string; occurred_at: string }> };

function logFailure(stage: string, error: unknown) {
  const safeError = error instanceof Error ? error : new Error('Unknown runtime error');
  console.error(JSON.stringify({ stage, error_name: safeError.name }));
}

function safeDiagnosticText(value: unknown) {
  if (typeof value !== 'string') return undefined;
  const normalized = value.replace(/\s+/g, ' ').trim();
  if (!normalized) return undefined;
  return normalized
    .replace(/[0-9a-f]{8}-[0-9a-f-]{27,}/gi, '[redacted-uuid]')
    .replace(/\b(?:telegram|finexy)?[_ -]?(?:user|chat|update|rule|session|integration)?[_ -]?id\s*[:=]\s*[^\s,;)]*/gi, '[redacted-id]')
    .replace(/\b(?:token|secret|authorization|headers?|payload)\s*[:=][^,;]*/gi, '[redacted]')
    .replace(/\b\d{6,}\b/g, '[redacted-number]')
    .slice(0, 240);
}

function safeDiagnosticCode(value: unknown) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9._-]{1,32}$/.test(value)) return undefined;
  return value;
}

function safeTransferDiagnosticText(value: unknown) {
  if (typeof value !== 'string') return undefined;
  const normalized = value.replace(/\s+/g, ' ').trim();
  if (!normalized) return undefined;
  return normalized
    .replace(/[0-9a-f]{8}-[0-9a-f-]{27,}/gi, '[redacted-uuid]')
    .replace(/\b(?:telegram|finexy)?[_ -]?(?:user|chat|update|rule|session|integration)?[_ -]?id\s*[:=]\s*[^\s,;)]*/gi, '[redacted-id]')
    .replace(/\b(?:token|secret|authorization|headers?|payload)\s*[:=][^,;]*/gi, '[redacted]')
    .replace(/\b(?:amount|balance|wallet|user|chat|session|rule|transfer)\s*[:=]\s*[^\s,;)]*/gi, '[redacted-sensitive]')
    .replace(/\b\d+(?:\.\d+)?\b/g, '[redacted-number]')
    .slice(0, 240);
}

function logTransferSessionFailure(operation: string, error: unknown) {
  const outer = error && typeof error === 'object' ? error as Record<string, unknown> : {};
  const cause = outer.cause && typeof outer.cause === 'object' ? outer.cause as Record<string, unknown> : undefined;
  const source = cause ?? outer;
  const errorName = typeof source.name === 'string'
    ? source.name
    : error instanceof Error ? error.name : 'Error';
  const diagnostic = {
    stage: 'transfer_session',
    operation: safeDiagnosticCode(operation) ?? 'unknown',
    error_name: safeTransferDiagnosticText(errorName) ?? 'Error',
    error_code: safeDiagnosticCode(source.code) ?? 'unknown',
    error_message: safeTransferDiagnosticText(source.message) ?? safeTransferDiagnosticText(error instanceof Error ? error.message : undefined) ?? 'Unknown runtime error',
    error_details: safeTransferDiagnosticText(source.details) ?? 'none',
    error_hint: safeTransferDiagnosticText(source.hint) ?? 'none',
  };
  console.error(JSON.stringify(diagnostic));
}

function logRecurringListFailure(error: unknown) {
  const outer = error && typeof error === 'object' ? error as Record<string, unknown> : {};
  const cause = outer.cause && typeof outer.cause === 'object' ? outer.cause as Record<string, unknown> : undefined;
  const source = cause ?? outer;
  const errorName = typeof source.name === 'string'
    ? source.name
    : error instanceof Error ? error.name : 'Error';
  const diagnostic: Record<string, string> = {
    stage: 'recurring_list_load',
    operation: 'telegram_recurring_session',
    error_name: safeDiagnosticText(errorName) ?? 'Error',
    error_message: safeDiagnosticText(source.message) ?? safeDiagnosticText(error instanceof Error ? error.message : undefined) ?? 'Unknown runtime error',
  };
  const code = safeDiagnosticCode(source.code);
  const details = safeDiagnosticText(source.details);
  const hint = safeDiagnosticText(source.hint);
  if (code) diagnostic.error_code = code;
  if (details) diagnostic.error_details = details;
  if (hint) diagnostic.error_hint = hint;
  console.error(JSON.stringify(diagnostic));
}

function logDiagnostic(stage: string, details: Record<string, string | number | boolean>) {
  console.info(JSON.stringify({ stage, ...details }));
}

function logTiming(stage: string, startedAt: number, details: Record<string, string | number | boolean> = {}) {
  logDiagnostic(stage, { ...details, duration_ms: Math.round(Math.max(0, performance.now() - startedAt)) });
}

function runtimeConfig() {
  const botToken = Deno.env.get('TELEGRAM_BOT_TOKEN');
  const webhookSecret = Deno.env.get('TELEGRAM_WEBHOOK_SECRET');
  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!botToken || !webhookSecret || !supabaseUrl || !serviceRoleKey) throw new Error('Required webhook environment is missing.');
  return { botToken, webhookSecret, supabaseUrl, serviceRoleKey };
}

const TRANSFER_MENU_CALLBACK_DATA = 'finexy:transfer';
const menuMarkup = { inline_keyboard: [
  [{ text: 'Pengeluaran', callback_data: 'finexy:expense' }, { text: 'Pemasukan', callback_data: 'finexy:income' }],
  [{ text: 'Transfer', callback_data: TRANSFER_MENU_CALLBACK_DATA }],
  [{ text: 'Saldo', callback_data: 'finexy:wallets' }, { text: 'Budget', callback_data: 'finexy:budgets' }],
  [{ text: 'Transaksi Terakhir', callback_data: 'finexy:transactions' }],
  [{ text: 'Transaksi Rutin', callback_data: 'finexy:recurring' }],
] };
const backMarkup = { inline_keyboard: [[{ text: 'Kembali', callback_data: 'finexy:menu' }]] };
async function telegramQuota(db: ReturnType<typeof createClient>, telegramUserId: string, telegramChatId: string, consume: boolean) {
  try {
    const { data: integ } = await db.from('user_integrations').select('user_id').eq('provider', 'telegram').eq('external_user_id', telegramUserId).eq('external_chat_id', telegramChatId).eq('status', 'active').is('deleted_at', null).maybeSingle();
    if (!integ?.user_id) return { userId: null as string | null, premium: false, allowed: true, used: 0, limit: 30 };
    if (!consume) {
      const { data: prem } = await db.rpc('is_premium', { p_user: integ.user_id });
      return { userId: integ.user_id as string, premium: Boolean(prem), allowed: true, used: 0, limit: 30 };
    }
    const { data, error } = await db.rpc('consume_telegram_command', { p_user: integ.user_id });
    if (error || !data) return { userId: integ.user_id as string, premium: false, allowed: true, used: 0, limit: 30 };
    return { userId: integ.user_id as string, premium: Boolean(data.premium), allowed: Boolean(data.allowed), used: Number(data.used ?? 0), limit: Number(data.limit ?? 30) };
  } catch {
    return { userId: null as string | null, premium: false, allowed: true, used: 0, limit: 30 };
  }
}

const CALLBACK_ACK_TIMEOUT_MS = 3000;
const RECURRING_OPERATION_TIMEOUT_MS = 5000;
const RECURRING_TELEGRAM_TIMEOUT_MS = 5000;
const TRANSFER_TELEGRAM_TIMEOUT_MS = 5000;

async function telegramApi(botToken: string, method: string, body: Record<string, unknown>, timeoutMs?: number) {
  const timingStage = method === 'answerCallbackQuery' ? 'telegram_answerCallbackQuery' : method === 'sendMessage' ? 'telegram_sendMessage' : method === 'editMessageText' ? 'telegram_editMessageText' : `telegram_${method}`;
  const startedAt = performance.now();
  const controller = timeoutMs ? new AbortController() : undefined;
  const timeoutHandle = timeoutMs ? setTimeout(() => controller?.abort(), timeoutMs) : undefined;
  let response: Response;
  try {
    response = await fetch(`https://api.telegram.org/bot${botToken}/${method}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), ...(controller ? { signal: controller.signal } : {}) });
  } catch (error) {
    logTiming(timingStage, startedAt, { result: controller?.signal.aborted ? 'timeout' : 'network_error' });
    throw error;
  } finally {
    if (timeoutHandle) clearTimeout(timeoutHandle);
  }
  if (!response.ok) {
    logTiming(timingStage, startedAt, { result: 'http_error', http_status: response.status });
    throw new Error(`Telegram ${method} returned HTTP ${response.status}.`);
  }
  logTiming(timingStage, startedAt, { result: 'ok', http_status: response.status });
}

async function reply(botToken: string, chatId: string, text: string, replyMarkup?: object, timeoutMs?: number) {
  await telegramApi(botToken, 'sendMessage', { chat_id: chatId, text, ...(replyMarkup ? { reply_markup: replyMarkup } : {}) }, timeoutMs);
}

async function answerCallback(botToken: string, callbackId: string, timeoutMs = CALLBACK_ACK_TIMEOUT_MS) {
  await telegramApi(botToken, 'answerCallbackQuery', { callback_query_id: callbackId }, timeoutMs);
}

function acknowledgeCallback(botToken: string, callbackId: string | undefined, requestStartedAt: number, timeoutMs = CALLBACK_ACK_TIMEOUT_MS) {
  if (!callbackId) return;
  void answerCallback(botToken, callbackId, timeoutMs)
    .then(() => logTiming('callback_acknowledged', requestStartedAt, { result: 'ok' }))
    .catch((error) => {
      logTiming('callback_acknowledged', requestStartedAt, { result: 'error' });
      logFailure('callback_acknowledgement', error);
    });
}

async function removeCallbackKeyboard(botToken: string, callback: TelegramCallback | undefined, chatId: string) {
  const messageId = callback?.message?.message_id;
  if (!messageId) return;
  try { await telegramApi(botToken, 'editMessageReplyMarkup', { chat_id: chatId, message_id: messageId, reply_markup: { inline_keyboard: [] } }); } catch (error) { logFailure('callback_keyboard_cleanup', error); }
}

async function visibleResponse(botToken: string, chatId: string, text: string, replyMarkup: object | undefined, callback: TelegramCallback | undefined, requestStartedAt: number, flow: string) {
  const messageId = callback?.message?.message_id;
  if (messageId) {
    try {
      await telegramApi(botToken, 'editMessageText', {
        chat_id: chatId,
        message_id: messageId,
        text,
        reply_markup: replyMarkup ?? { inline_keyboard: [] },
      });
      logDiagnostic('telegram_reply', { flow, result: 'editMessageText' });
      logTiming('first_visible_response', requestStartedAt, { flow, transport: 'editMessageText' });
      return;
    } catch (error) {
      logFailure('telegram_edit_message', error);
      await removeCallbackKeyboard(botToken, callback, chatId);
    }
  }
  await reply(botToken, chatId, text, replyMarkup);
  logDiagnostic('telegram_reply', { flow, result: 'sendMessage' });
  logTiming('first_visible_response', requestStartedAt, { flow, transport: 'sendMessage' });
}

function formatMoney(value: number | string, currency: string) {
  const amount = Number(value);
  const digits = currency === 'IDR' ? { minimumFractionDigits: 0, maximumFractionDigits: 2 } : { minimumFractionDigits: 2, maximumFractionDigits: 2 };
  return new Intl.NumberFormat(currency === 'IDR' ? 'id-ID' : 'en-US', { style: 'currency', currency, currencyDisplay: 'narrowSymbol', ...digits }).format(Number.isFinite(amount) ? amount : 0).replace(/\u00a0/g, ' ');
}

function formatWallets(snapshot: FinanceSnapshot) {
  const wallets = snapshot.wallets ?? [];
  if (!wallets.length) return 'Saldo\n\nBelum ada wallet aktif.';
  return `Saldo\n\n${wallets.map((wallet) => `${wallet.name}\n${formatMoney(wallet.balance, wallet.currency)}`).join('\n\n')}`;
}

function formatBudgets(snapshot: FinanceSnapshot) {
  const budgets = snapshot.budgets ?? [];
  if (!budgets.length) return 'Budget bulan ini\n\nBelum ada budget aktif.';
  return `Budget bulan ini\n\n${budgets.map((budget) => {
    const progress = Math.round(Number(budget.progress) * 1000) / 10;
    const status = budget.status === 'over_budget' ? 'Melebihi budget' : budget.status === 'near_limit' ? 'Mendekati limit' : 'Aman';
    return `${budget.category}\n${formatMoney(budget.spent, budget.currency)} / ${formatMoney(budget.limit, budget.currency)} (${progress}%)\nSisa: ${formatMoney(budget.remaining, budget.currency)} - ${status}`;
  }).join('\n\n')}`;
}

function formatTransactions(snapshot: FinanceSnapshot) {
  const transactions = snapshot.transactions ?? [];
  if (!transactions.length) return 'Transaksi terakhir\n\nBelum ada transaksi tersimpan.';
  return `Transaksi terakhir\n\n${transactions.map((transaction) => {
    const type = transaction.type === 'income' ? 'Pemasukan' : transaction.type === 'expense' ? 'Pengeluaran' : 'Transfer';
    const date = new Intl.DateTimeFormat('id-ID', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(transaction.occurred_at));
    return `${type}: ${formatMoney(transaction.amount, transaction.currency)}\n${transaction.category} | ${transaction.wallet}\n${date}`;
  }).join('\n\n')}`;
}

async function financeSnapshot(db: ReturnType<typeof createClient>, telegramUserId: string, telegramChatId: string, action: FinanceAction) {
  const startedAt = performance.now();
  let result = 'ok';
  try {
    const { data, error } = await db.rpc('get_telegram_finance_snapshot', { p_telegram_user_id: telegramUserId, p_telegram_chat_id: telegramChatId, p_action: action });
    if (error) {
      result = 'error';
      throw new Error(`Finance RPC failed: ${error.message}`);
    }
    return (data ?? { status: 'unlinked' }) as FinanceSnapshot;
  } catch (error) {
    result = 'error';
    throw error;
  } finally {
    logTiming('linked_identity_lookup', startedAt, { flow: 'finance', result: result === 'ok' ? 'rpc_boundary' : result });
    logTiming('finance_rpc', startedAt, { result });
  }
}

function callbackAction(data: string | undefined): FinanceAction | 'expense' | 'income' | null {
  if (!data?.startsWith('finexy:')) return null;
  const action = data.slice('finexy:'.length);
  return ['menu', 'wallets', 'budgets', 'transactions', 'recurring', 'transfer', 'expense', 'income'].includes(action) ? action as FinanceAction | 'expense' | 'income' : null;
}

type TransactionSession = { status?: string; step?: string; mode?: string; wallet_name?: string; category_name?: string; amount?: string; currency?: string; note?: string; error?: string; wallets?: Array<{id:string;name:string;currency:string}>; categories?: Array<{id:string;name:string}>; transaction_id?: string };
async function transactionSession(db: ReturnType<typeof createClient>, user: string, chat: string, action: string, value?: string) {
  const startedAt = performance.now();
  let result = 'ok';
  try {
    const { data, error } = await db.rpc('telegram_transaction_session',{p_telegram_user_id:user,p_telegram_chat_id:chat,p_action:action,p_value:value ?? null});
    if(error) {
      result = 'error';
      throw new Error(`Transaction session RPC failed: ${error.message}`);
    }
    return (data ?? {status:'unlinked'}) as TransactionSession;
  } catch (error) {
    result = 'error';
    throw error;
  } finally {
    logTiming('linked_identity_lookup', startedAt, { flow: 'transaction', result: result === 'ok' ? 'rpc_boundary' : result });
    logTiming('session_load', startedAt, { flow: 'transaction', action, result });
  }
}
function transactionError(error: string | undefined) { if (!error) return null; if (/nominal/i.test(error)) return 'Nominal tidak valid. Masukkan angka positif, misalnya 50000.'; if (/wallet/i.test(error)) return 'Wallet tidak tersedia. Pilih wallet lain.'; if (/kategori/i.test(error)) return 'Kategori tidak tersedia. Pilih kategori lain.'; if (/konfirmasi/i.test(error)) return 'Konfirmasi sudah diproses atau sesi tidak lagi aktif.'; return 'Data pencatatan tidak dapat digunakan. Silakan coba lagi.'; }
function txMarkup(session: TransactionSession) { if(session.step==='wallet') return {inline_keyboard:[...(session.wallets??[]).map(w=>[{text:`${w.name} (${w.currency})`,callback_data:`tx:w:${w.id}`}]),[{text:'Cancel',callback_data:'tx:cancel'}]]}; if(session.step==='category') return {inline_keyboard:[...(session.categories??[]).map(c=>[{text:c.name,callback_data:`tx:c:${c.id}`}]),[{text:'Kembali',callback_data:'tx:back'},{text:'Cancel',callback_data:'tx:cancel'}]]}; if(session.step==='amount') return {inline_keyboard:[[{text:'Kembali',callback_data:'tx:back'},{text:'Cancel',callback_data:'tx:cancel'}]]}; if(session.step==='note') return {inline_keyboard:[[{text:'Lewati catatan',callback_data:'tx:skip'}],[{text:'Kembali',callback_data:'tx:back'},{text:'Cancel',callback_data:'tx:cancel'}]]}; if(session.step==='confirm') return {inline_keyboard:[[{text:'Confirm',callback_data:'tx:confirm'},{text:'Cancel',callback_data:'tx:cancel'}],[{text:'Kembali',callback_data:'tx:back'}]]}; return menuMarkup; }
function txText(session: TransactionSession) { const safeError=transactionError(session.error); if(safeError) return safeError; if(session.step==='wallet') return `Pilih wallet untuk ${session.mode==='expense'?'pengeluaran':'pemasukan'}.`; if(session.step==='category') return 'Pilih kategori.'; if(session.step==='amount') return `Masukkan nominal positif dalam ${session.currency}. Contoh: 50000.`; if(session.step==='note') return 'Kirim catatan, atau pilih Lewati catatan.'; if(session.step==='confirm') return `Konfirmasi transaksi\n\nTipe: ${session.mode==='expense'?'Pengeluaran':'Pemasukan'}\nWallet: ${session.wallet_name}\nKategori: ${session.category_name}\nJumlah: ${formatMoney(session.amount??'0',session.currency??'USD')}\nMata uang: ${session.currency}\nCatatan: ${session.note||'-'}`; if(session.step==='completed') return `Transaksi berhasil disimpan.\n\nJumlah: ${formatMoney(session.amount??'0',session.currency??'USD')}\nWallet: ${session.wallet_name}\nKategori: ${session.category_name}`; if(session.step==='canceled') return 'Pencatatan dibatalkan. Pilih Menu untuk tindakan lain.'; return 'Sesi pencatatan sudah berakhir. Pilih Pengeluaran atau Pemasukan untuk mulai lagi.'; }
type TransferSession = { status?: string; step?: string; source_wallet?: string; destination_wallet?: string; amount?: number | string; currency?: string; note?: string | null; error?: string; wallets?: Array<{ ref: string; name: string; currency: string }> };
async function transferSession(db: ReturnType<typeof createClient>, user: string, chat: string, action: string, value?: string) {
  const startedAt = performance.now();
  let result = 'ok';
  try {
    const { data, error } = await db.rpc('telegram_wallet_transfer_session', { p_telegram_user_id: user, p_telegram_chat_id: chat, p_action: action, p_value: value ?? null });
    if (error) {
      result = 'error';
      const wrappedError = new Error(`Wallet transfer session RPC failed: ${error.message}`);
      (wrappedError as Error & { cause?: unknown }).cause = error;
      throw wrappedError;
    }
    const session = (data ?? { status: 'unlinked' }) as TransferSession;
    logDiagnostic('transfer_session', { action, result: session.status === 'linked' ? 'ok' : 'unlinked', step: session.step ?? 'none' });
    return session;
  } catch (error) {
    result = 'error';
    logTransferSessionFailure(action, error);
    throw error;
  } finally {
    logTiming('linked_identity_lookup', startedAt, { flow: 'wallet_transfer', result: result === 'ok' ? 'rpc_boundary' : result });
    logTiming('session_load', startedAt, { flow: 'wallet_transfer', action, result });
  }
}
function transferError(error: string | undefined) {
  if (!error) return null;
  if (/saldo|balance/i.test(error)) return 'Saldo wallet sumber tidak mencukupi untuk transfer ini.';
  if (/mata uang|currency/i.test(error)) return 'Transfer antar mata uang tidak didukung. Pilih wallet dengan mata uang yang sama.';
  if (/berbeda|different/i.test(error)) return 'Wallet sumber dan tujuan harus berbeda.';
  if (/nominal|amount/i.test(error)) return 'Nominal transfer tidak valid. Masukkan angka positif, misalnya 50000.';
  if (/catatan|note/i.test(error)) return 'Catatan maksimal 200 karakter.';
  if (/wallet/i.test(error)) return 'Wallet sumber atau tujuan tidak lagi tersedia.';
  if (/konfirmasi/i.test(error)) return 'Konfirmasi transfer sudah diproses atau sesi tidak lagi aktif.';
  return 'Transfer belum dapat diproses. Periksa kembali data lalu coba lagi.';
}
function transferMarkup(session: TransferSession) {
  if (session.step === 'source') return { inline_keyboard: [...(session.wallets ?? []).map(wallet => [{ text: `${wallet.name} (${wallet.currency})`, callback_data: `tw:s:${wallet.ref}` }]), [{ text: 'Kembali', callback_data: 'finexy:menu' }, { text: 'Batal', callback_data: 'tw:cancel' }]] };
  if (session.step === 'destination') return { inline_keyboard: [...(session.wallets ?? []).map(wallet => [{ text: `${wallet.name} (${wallet.currency})`, callback_data: `tw:d:${wallet.ref}` }]), [{ text: 'Kembali', callback_data: 'tw:back' }, { text: 'Batal', callback_data: 'tw:cancel' }]] };
  if (session.step === 'amount') return { inline_keyboard: [[{ text: 'Kembali', callback_data: 'tw:back' }, { text: 'Batal', callback_data: 'tw:cancel' }]] };
  if (session.step === 'note') return { inline_keyboard: [[{ text: 'Lewati catatan', callback_data: 'tw:skip' }], [{ text: 'Kembali', callback_data: 'tw:back' }, { text: 'Batal', callback_data: 'tw:cancel' }]] };
  if (session.step === 'confirm') return { inline_keyboard: [[{ text: 'Confirm', callback_data: 'tw:confirm' }, { text: 'Batal', callback_data: 'tw:cancel' }], [{ text: 'Kembali', callback_data: 'tw:back' }]] };
  return transferSuccessMarkup();
}
function transferText(session: TransferSession) {
  const safeError = transferError(session.error);
  if (safeError) return safeError;
  if (session.step === 'source') return 'Pilih wallet sumber.';
  if (session.step === 'destination') return `Pilih wallet tujuan untuk ${session.source_wallet} (${session.currency}).`;
  if (session.step === 'amount') return `Masukkan nominal positif dalam ${session.currency}. Contoh: 50000.`;
  if (session.step === 'note') return 'Kirim catatan opsional, atau pilih Lewati catatan.';
  if (session.step === 'confirm') return `Konfirmasi transfer\n\nDari: ${session.source_wallet}\nKe: ${session.destination_wallet}\nJumlah: ${formatMoney(session.amount ?? '0', session.currency ?? 'USD')}\nMata uang: ${session.currency}\nCatatan: ${session.note || '-'}`;
  if (session.step === 'completed') return `Transfer berhasil.\n\nDari: ${session.source_wallet}\nKe: ${session.destination_wallet}\nJumlah: ${formatMoney(session.amount ?? '0', session.currency ?? 'USD')}\nMata uang: ${session.currency}`;
  if (session.step === 'canceled') return 'Transfer dibatalkan. Pilih Menu untuk tindakan lain.';
  return 'Sesi transfer sudah berakhir. Pilih Transfer untuk mulai lagi.';
}
function transferSuccessMarkup() { return { inline_keyboard: [[{ text: 'Transfer Lagi', callback_data: TRANSFER_MENU_CALLBACK_DATA }, { text: 'Saldo', callback_data: 'finexy:wallets' }], [{ text: 'Menu', callback_data: 'finexy:menu' }]] }; }
async function replyTransfer(botToken: string, chatId: string, session: TransferSession, requestStartedAt: number) {
  const transferTextValue = session.status !== 'linked' ? 'Akun Telegram ini belum terhubung ke Finexy.' : transferText(session);
  const transferMarkupValue = session.status !== 'linked' ? undefined : session.step === 'completed' ? transferSuccessMarkup() : transferMarkup(session);
  logDiagnostic('transfer_render', { result: 'started', step: session.step ?? 'none' });
  try {
    await reply(botToken, chatId, transferTextValue, transferMarkupValue, TRANSFER_TELEGRAM_TIMEOUT_MS);
    logDiagnostic('transfer_render', { result: 'sent', step: session.step ?? 'none' });
    logTiming('first_visible_response', requestStartedAt, { flow: 'wallet_transfer', transport: 'sendMessage' });
  } catch (error) {
    logFailure('transfer_render', error);
    throw error;
  }
}
async function replyTransferError(botToken: string, chatId: string, requestStartedAt: number) {
  try {
    await reply(botToken, chatId, 'Transfer sedang tidak tersedia. Silakan tekan Kembali atau coba lagi.', backMarkup, TRANSFER_TELEGRAM_TIMEOUT_MS);
    logDiagnostic('transfer_render', { result: 'error_reply_sent', step: 'error' });
    logTiming('first_visible_response', requestStartedAt, { flow: 'wallet_transfer_error', transport: 'sendMessage' });
  } catch (error) {
    logFailure('transfer_error_reply', error);
  }
}
type RecurringSession = { status?:string; step?:string; mode?:string; ref?:string; type?:string; amount?:number|string; currency?:string; wallet?:string; category?:string; frequency?:string; start_date?:string; local_time?:string; next_due?:string; timezone?:string; active?:boolean; note?:string|null; wallets?:Array<{ref:string;name:string;currency:string}>; categories?:Array<{ref:string;name:string}>; rules?:Array<{ref:string;type:string;amount:number|string;currency:string;wallet:string;category:string;frequency:string;next_due:string;active:boolean}>; error?:string };
async function recurringSession(db: ReturnType<typeof createClient>, user:string, chat:string, action:string, value?:string) {
  const startedAt = performance.now();
  let result = 'ok';
  try {
    logDiagnostic('recurring_session_init', { action, result: 'started' });
    const {data,error}=await db.rpc('telegram_recurring_session',{p_telegram_user_id:user,p_telegram_chat_id:chat,p_action:action,p_value:value??null});
    if(error) {
      result = 'error';
      logDiagnostic('recurring_session_init', { action, result: 'failed' });
      if (action === 'list') logDiagnostic('recurring_list_load', { result: 'failed', rules_count: 0 });
      const wrappedError = new Error(`Recurring RPC failed: ${error.message}`);
      (wrappedError as Error & { cause?: unknown }).cause = error;
      throw wrappedError;
    }
    const session = (data??{status:'unlinked'}) as RecurringSession;
    logDiagnostic('recurring_session_init', { action, result: session.status === 'linked' ? 'linked' : 'unlinked', step: session.step ?? 'none' });
    if (action === 'list') logDiagnostic('recurring_list_load', { result: session.status === 'linked' ? 'loaded' : 'unlinked', rules_count: session.rules?.length ?? 0 });
    if (action === 'time') logDiagnostic('recurring_note', { result: session.step === 'note' ? 'ready' : 'unexpected_step', step: session.step ?? 'none' });
    if (action === 'note' || action === 'skip_note') logDiagnostic('recurring_note', { result: 'advanced', step: session.step ?? 'none' });
    if (action === 'review' || session.step === 'confirm') logDiagnostic('recurring_review', { result: 'ready', step: session.step ?? 'none' });
    return session;
  } catch (error) {
    result = 'error';
    throw error;
  } finally {
    logTiming('linked_identity_lookup', startedAt, { flow: 'recurring', action, result: result === 'ok' ? 'rpc_boundary' : result });
    logTiming('recurring_rpc', startedAt, { action, result });
    logTiming('session_load', startedAt, { flow: 'recurring', action, result });
  }
}
function recurringMarkupSafe(s: RecurringSession) {
  if (s.step === 'note') {
    return { inline_keyboard: [[{ text: 'Lewati catatan', callback_data: 'rr:skip' }], [{ text: 'Kembali', callback_data: 'rr:back' }, { text: 'Batal', callback_data: 'rr:cancel' }]] };
  }
  return recurringMarkup(s);
}
function recurringSessionWithDeadline(db: ReturnType<typeof createClient>, user: string, chat: string, action: string, value?: string) {
  return new Promise<RecurringSession>((resolve, reject) => {
    const timeoutHandle = setTimeout(() => {
      logDiagnostic('recurring_session_init', { action, result: 'timeout' });
      if (action === 'list') logDiagnostic('recurring_list_load', { result: 'timeout', rules_count: 0 });
      reject(new Error('Recurring session timed out.'));
    }, RECURRING_OPERATION_TIMEOUT_MS);
    recurringSession(db, user, chat, action, value).then((session) => {
      clearTimeout(timeoutHandle);
      resolve(session);
    }).catch((error) => {
      clearTimeout(timeoutHandle);
      reject(error);
    });
  });
}
async function replyRecurring(botToken: string, chatId: string, session: RecurringSession, requestStartedAt: number) {
  const markup = recurringMarkupSafe(session);
  if (session.step === 'list') {
    const lastRow = markup.inline_keyboard[markup.inline_keyboard.length - 1];
    if (lastRow?.[0]) lastRow[0].text = 'Kembali';
  }
  logDiagnostic('recurring_render', { result: 'started', step: session.step ?? 'none' });
  if (session.step === 'note') logDiagnostic('recurring_note', { result: 'render_started', step: session.step });
  if (session.step === 'confirm') logDiagnostic('recurring_review', { result: 'render_started', step: session.step });
  logDiagnostic('telegram_reply', { flow: 'recurring', result: 'started', step: session.step ?? 'none', rules_count: session.rules?.length ?? 0 });
  try {
    await reply(botToken, chatId, recurringText(session), markup, RECURRING_TELEGRAM_TIMEOUT_MS);
    logDiagnostic('recurring_render', { result: 'sent', step: session.step ?? 'none' });
    logDiagnostic('telegram_reply', { flow: 'recurring', result: 'sent', step: session.step ?? 'none', rules_count: session.rules?.length ?? 0 });
    logTiming('first_visible_response', requestStartedAt, { flow: 'recurring', transport: 'sendMessage' });
  } catch (error) {
    logFailure('recurring_render', error);
    throw error;
  }
}
async function replyRecurringError(botToken: string, chatId: string, requestStartedAt: number) {
  logDiagnostic('telegram_reply', { flow: 'recurring_error', result: 'started' });
  try {
    await reply(botToken, chatId, 'Transaksi Rutin sedang tidak tersedia. Silakan tekan Kembali atau coba lagi.', backMarkup, RECURRING_TELEGRAM_TIMEOUT_MS);
    logDiagnostic('telegram_reply', { flow: 'recurring_error', result: 'sent' });
    logTiming('first_visible_response', requestStartedAt, { flow: 'recurring_error', transport: 'sendMessage' });
  } catch (error) {
    logFailure('recurring_error_reply', error);
  }
}
function recurringMarkup(s:RecurringSession){if(s.step==='list')return{inline_keyboard:[[{text:'Buat Pengeluaran Rutin',callback_data:'rr:new:expense'},{text:'Buat Pemasukan Rutin',callback_data:'rr:new:income'}],...(s.rules??[]).map(r=>[{text:`${r.type==='expense'?'Pengeluaran':'Pemasukan'} ${formatMoney(r.amount,r.currency)} Ã‚· ${r.active?'Aktif':'Jeda'}`,callback_data:`rr:d:${r.ref}`}]),[{text:'Menu',callback_data:'finexy:menu'}]]};if(s.step==='detail')return{inline_keyboard:[[{text:s.active?'Pause':'Resume',callback_data:`rr:t:${s.ref}`},{text:'Edit',callback_data:`rr:e:${s.ref}`}],[{text:'Archive',callback_data:`rr:a:${s.ref}`}],[{text:'Kembali',callback_data:'finexy:recurring'}]]};if(s.step==='archive_confirm')return{inline_keyboard:[[{text:'Archive',callback_data:`rr:x:${s.ref}`},{text:'Batal',callback_data:'finexy:recurring'}]]};if(s.step==='wallet')return{inline_keyboard:[...(s.wallets??[]).map(w=>[{text:`${w.name} (${w.currency})`,callback_data:`rr:w:${w.ref}`}]),[{text:'Kembali',callback_data:'rr:back'},{text:'Batal',callback_data:'rr:cancel'}]]};if(s.step==='category')return{inline_keyboard:[...(s.categories??[]).map(c=>[{text:c.name,callback_data:`rr:c:${c.ref}`}]),[{text:'Kembali',callback_data:'rr:back'},{text:'Batal',callback_data:'rr:cancel'}]]};if(s.step==='frequency')return{inline_keyboard:[[{text:'Mingguan',callback_data:'rr:f:weekly'},{text:'Bulanan',callback_data:'rr:f:monthly'}],[{text:'Kembali',callback_data:'rr:back'},{text:'Batal',callback_data:'rr:cancel'}]]};if(s.step==='schedule_day'){if(s.frequency==='weekly')return{inline_keyboard:[['Sen','Sel','Rab','Kam','Jum','Sab','Min'].map((d,i)=>({text:d,callback_data:'rr:y:'+String(i+1)})),[{text:'Kembali',callback_data:'rr:back'},{text:'Batal',callback_data:'rr:cancel'}]]};return{inline_keyboard:[Array.from({length:31},(_,i)=>({text:String(i+1),callback_data:'rr:m:'+String(i+1)})),[{text:'Kembali',callback_data:'rr:back'},{text:'Batal',callback_data:'rr:cancel'}]]};}if(s.step==='schedule_time'||s.step==='amount'||s.step==='note')return{inline_keyboard:[...(s.step==='note'?[{text:'Lewati catatan',callback_data:'rr:skip'}]:[]),[{text:'Kembali',callback_data:'rr:back'},{text:'Batal',callback_data:'rr:cancel'}]]};if(s.step==='edit_field')return{inline_keyboard:[['wallet','category','amount'].map(x=>({text:x==='wallet'?'Wallet':x==='category'?'Kategori':'Jumlah',callback_data:`rr:field:${x}`})),[{text:'Frekuensi',callback_data:'rr:field:frequency'},{text:'Jadwal',callback_data:'rr:field:schedule'}],[{text:'Catatan',callback_data:'rr:field:note'},{text:'Review',callback_data:'rr:review'}],[{text:'Batal',callback_data:'rr:cancel'}]]};if(s.step==='confirm')return{inline_keyboard:[[{text:'Confirm',callback_data:'rr:confirm'},{text:'Batal',callback_data:'rr:cancel'}],[{text:'Kembali',callback_data:'rr:back'}]]};return backMarkup;}
function recurringText(s:RecurringSession){if(s.status!=='linked')return'Akun Telegram ini belum terhubung ke Finexy.';if(s.step==='list')return(s.rules??[]).length?`Transaksi Rutin\n\n${(s.rules??[]).map(r=>`${r.type==='expense'?'Pengeluaran':'Pemasukan'}: ${formatMoney(r.amount,r.currency)}\n${r.wallet} | ${r.category}\n${r.frequency} Ã‚· ${new Date(r.next_due).toLocaleString('id-ID',{timeZone:'UTC'})} Ã‚· ${r.active?'Aktif':'Jeda'}`).join('\n\n')}`:'Transaksi Rutin\n\nBelum ada jadwal rutin.';if(s.step==='detail')return`${s.type==='expense'?'Pengeluaran':'Pemasukan'} rutin\n\nJumlah: ${formatMoney(s.amount??0,s.currency??'USD')}\nWallet: ${s.wallet}\nKategori: ${s.category}\nFrekuensi: ${s.frequency}\nBerikutnya: ${s.next_due}\nZona waktu: ${s.timezone}\nStatus: ${s.active?'Aktif':'Jeda'}${s.note?`\nCatatan: ${s.note}`:''}`;if(s.step==='wallet')return'Pilih wallet aktif.';if(s.step==='category')return'Pilih kategori yang sesuai.';if(s.step==='amount')return`Masukkan nominal positif dalam ${s.currency??'mata uang wallet'} (maksimal 4 desimal).`;if(s.step==='frequency')return'Pilih frekuensi.';if(s.step==='schedule_day')return s.frequency==='weekly'?'Pilih hari dalam minggu.':'Pilih tanggal 1 sampai 31.';if(s.step==='schedule_time')return'Kirim waktu lokal dengan format HH:MM.';if(s.step==='note')return'Kirim catatan, atau pilih Lewati catatan.';if(s.step==='edit_field')return'Pilih field yang ingin diubah, atau Review.';if(s.step==='confirm')return`Konfirmasi ${s.mode==='edit'?'perubahan':'jadwal rutin'}\n\nTipe: ${s.type==='expense'?'Pengeluaran':'Pemasukan'}\nWallet: ${s.wallet}\nKategori: ${s.category}\nJumlah: ${formatMoney(s.amount??0,s.currency??'USD')}\nFrekuensi: ${s.frequency}\nJadwal: ${s.start_date} ${s.local_time}\nZona waktu: ${s.timezone}\nCatatan: ${s.note||'-'}`;if(s.step==='completed')return`${s.mode==='edit'?'Perubahan':'Jadwal'} berhasil disimpan.`;if(s.step==='archive_confirm')return'Archive jadwal rutin ini? Transaksi yang sudah dibuat tidak akan dihapus.';if(s.step==='archived')return'Jadwal rutin diarsipkan.';return s.error??'Sesi rutin sudah berakhir.';}function isMenuCommand(text: string) { return /^\/(?:start|menu)(?:@\w+)?\s*$/.test(text); }
function successMarkup(mode: string | undefined) { return {inline_keyboard:[[{text:'Tambah Lagi',callback_data:mode==='expense'?'finexy:expense':'finexy:income'},{text:'Menu',callback_data:'finexy:menu'}]]}; }
Deno.serve(async (request) => {
  const requestStartedAt = performance.now();
  logTiming('request_start', requestStartedAt, { method: request.method });
  logTiming('webhook_received', requestStartedAt, { method: request.method });
  let responseStatus = 500;
  const finishResponse = (body: string, status = 200) => {
    responseStatus = status;
    return new Response(body, { status });
  };
  let stage = 'configuration';
  try {
    const { botToken, webhookSecret, supabaseUrl, serviceRoleKey } = runtimeConfig();
    stage = 'webhook_secret';
    if (request.headers.get('x-telegram-bot-api-secret-token') !== webhookSecret) return finishResponse('forbidden', 403);

    stage = 'update_parse';
    let update: TelegramUpdate;
    try { update = await request.json(); } catch { return finishResponse('bad request', 400); }
    const callback = update.callback_query;
    const message = update.message;
    const fromId = callback?.from?.id ?? message?.from?.id;
    const chatId = callback?.message?.chat?.id ?? message?.chat?.id;
    if (!fromId || !chatId || !Number.isInteger(update.update_id)) return finishResponse('ok');

    const text = (message?.text ?? '').trim();
    const telegramUserId = String(fromId);
    const telegramChatId = String(chatId);
    const updateId = String(update.update_id);
    const db = createClient(supabaseUrl, serviceRoleKey);
    const callbackData = callback?.data;
    const isRecurringMenuCallback = callbackData === 'finexy:recurring';
    const isRecurringCallback = isRecurringMenuCallback || Boolean(callbackData?.startsWith('rr:'));
    const isTransferMenuCallback = callbackData === TRANSFER_MENU_CALLBACK_DATA;
    const isTransferCallback = isTransferMenuCallback || Boolean(callbackData?.startsWith('tw:'));
    if (isRecurringMenuCallback) logDiagnostic('recurring_menu_callback', { result: 'received', callback_route: 'finexy:recurring' });
    if (isRecurringCallback) logDiagnostic('recurring_callback', { result: 'received' });
    if (isTransferMenuCallback) logDiagnostic('wallet_transfer_menu_callback', { result: 'received' });
    if (isTransferCallback) logDiagnostic('wallet_transfer_callback', { result: 'received' });
    if (isTransferCallback) logDiagnostic('transfer_callback', { result: 'received', route: isTransferMenuCallback ? 'menu' : 'session' });

    // Start acknowledgement before database work so inline buttons never appear stuck.
    // It is intentionally non-blocking: a Telegram API failure must not delay the action.
    acknowledgeCallback(botToken, callback?.id, requestStartedAt, isRecurringCallback ? RECURRING_TELEGRAM_TIMEOUT_MS : CALLBACK_ACK_TIMEOUT_MS);

    const linkMatch = /^\/(?:start|link)(?:@\w+)?\s+([A-Fa-f0-9]{12})\s*$/i.exec(text);

    if (linkMatch) {
      stage = 'link_rpc';
      const { data: result, error } = await db.rpc('consume_telegram_link_code', { p_telegram_user_id: telegramUserId, p_telegram_chat_id: telegramChatId, p_code: linkMatch[1].toUpperCase(), p_update_id: updateId });
      if (error) throw new Error(`Link RPC failed: ${error.message}`);
      if (result === 'duplicate') return finishResponse('ok');
      stage = 'link_reply';
      const linkText = result === 'linked'
        ? 'Akun Finexy berhasil terhubung. Ketik /menu untuk mulai.'
        : result === 'already_linked' || result === 'account_already_linked'
          ? 'Akun Telegram ini sudah terhubung. Ketik /menu untuk membuka Finexy.'
          : 'Kode link tidak valid, kedaluwarsa, atau sudah digunakan.';
      await visibleResponse(botToken, telegramChatId, linkText, undefined, undefined, requestStartedAt, 'link');
      return finishResponse('ok');
    }

    stage = 'update_claim';
    const updateClaimStartedAt = performance.now();
    const claimResponse = await db.rpc('claim_telegram_update', { p_telegram_user_id: telegramUserId, p_update_id: updateId, p_event_type: callback ? 'menu_callback' : isMenuCommand(text) ? 'menu_command' : 'command' });
    const { data: claim, error } = claimResponse;
    logTiming('update_claim', updateClaimStartedAt, { result: error ? 'error' : claim === 'claimed' ? 'claimed' : claim === 'duplicate' ? 'duplicate' : claim === 'unlinked' ? 'unlinked' : 'other' });
    if (error) throw new Error(`Update claim RPC failed: ${error.message}`);
    if (claim === 'duplicate') {
      if (isRecurringMenuCallback) {
        logDiagnostic('recurring_menu_callback', { result: 'duplicate_retry', callback_route: 'finexy:recurring' });
        try {
          const retrySession = await recurringSessionWithDeadline(db, telegramUserId, telegramChatId, 'list');
          await replyRecurring(botToken, telegramChatId, retrySession, requestStartedAt);
        } catch (error) {
          stage = 'recurring_replay';
          logFailure(stage, error);
          await replyRecurringError(botToken, telegramChatId, requestStartedAt);
        }
        return finishResponse('ok');
      }
      if (callback?.data === 'tx:confirm') {
        stage = 'telegram_reply';
        await visibleResponse(botToken, telegramChatId, 'Konfirmasi sudah diproses. Periksa Transaksi Terakhir untuk hasilnya.', backMarkup, callback, requestStartedAt, 'transaction_duplicate');
      } else if (callback?.data === 'tw:confirm') {
        stage = 'transfer_render';
        try {
          await reply(botToken, telegramChatId, 'Konfirmasi transfer sudah diproses. Tekan Saldo untuk melihat hasilnya.', transferSuccessMarkup(), TRANSFER_TELEGRAM_TIMEOUT_MS);
          logDiagnostic('transfer_render', { result: 'duplicate_sent', step: 'completed' });
        } catch (error) {
          logFailure(stage, error);
        }
      }
      else if (callback) await removeCallbackKeyboard(botToken, callback, telegramChatId);
      return finishResponse('ok');
    }

    const requested = callback ? callbackAction(callback.data) : isMenuCommand(text) ? 'menu' : null;
    const quota = await telegramQuota(db, telegramUserId, telegramChatId, claim === 'claimed' && requested !== 'menu');
    if (quota.userId && (isRecurringCallback || requested === 'recurring') && !quota.premium) {
      await visibleResponse(botToken, telegramChatId, 'Transaksi berulang adalah fitur Premium. Upgrade untuk membuka semua fitur: https://finexy-alfinnn.vercel.app/harga', backMarkup, callback, requestStartedAt, 'premium_recurring');
      return finishResponse('ok');
    }
    if (quota.userId && claim === 'claimed' && requested !== 'menu' && !quota.allowed) {
      await visibleResponse(botToken, telegramChatId, `Batas gratis bot Telegram bulan ini sudah tercapai (${quota.used}/${quota.limit} perintah). Catatan dari web tetap gratis tanpa batas. Upgrade Premium untuk bot tanpa batas: https://finexy-alfinnn.vercel.app/harga`, backMarkup, callback, requestStartedAt, 'premium_quota');
      return finishResponse('ok');
    }

    if (isRecurringMenuCallback) logDiagnostic('recurring_menu_callback', { result: requested === 'recurring' ? 'matched' : 'unmatched', callback_route: requested ?? 'none' });
    const txData = callbackData;
    let session: TransactionSession | null = null; let recurring: RecurringSession | null = null; let transfer: TransferSession | null = null;
    if (claim === 'claimed') {
      if (isTransferMenuCallback) {
        stage = 'transfer_session';
        try {
          transfer = await transferSession(db, telegramUserId, telegramChatId, 'start');
        } catch {
          await replyTransferError(botToken, telegramChatId, requestStartedAt);
          return finishResponse('ok');
        }
      } else if (requested === 'recurring') {
        try {
          recurring = await recurringSessionWithDeadline(db, telegramUserId, telegramChatId, 'list');
        } catch (error) {
          stage = 'recurring_list_load';
          logRecurringListFailure(error);
          await replyRecurringError(botToken, telegramChatId, requestStartedAt);
          return finishResponse('ok');
        }
      } else if (txData?.startsWith('rr:')) {
        try {
          const [,kind,ref] = txData.split(':');
          const map:any={d:'detail',t:'toggle',a:'archive_request',x:'archive_confirm',e:'edit',new:ref==='expense'?'start_expense':'start_income',w:'wallet',c:'category',f:'frequency',y:'weekday',m:'monthday',field:'edit_field',review:'review',confirm:'confirm',cancel:'cancel',back:'back',skip:'skip_note'};
          const action=map[kind]??'state';
          recurring=await recurringSession(db,telegramUserId,telegramChatId,action,kind==='new'?null:ref);
        } catch (error) {
          stage = 'recurring_session';
          logFailure(stage, error);
          await replyRecurringError(botToken, telegramChatId, requestStartedAt);
          return finishResponse('ok');
        }
      } else if (requested === 'menu') { await transactionSession(db, telegramUserId, telegramChatId, 'cancel'); await transferSession(db, telegramUserId, telegramChatId, 'cancel'); } else if (requested === 'transfer') transfer = await transferSession(db, telegramUserId, telegramChatId, 'start'); else if (requested === 'expense' || requested === 'income') session = await transactionSession(db, telegramUserId, telegramChatId, requested === 'expense' ? 'start_expense' : 'start_income');
      else if (txData?.startsWith('tx:w:')) session = await transactionSession(db, telegramUserId, telegramChatId, 'wallet', txData.slice(5));
      else if (txData?.startsWith('tx:c:')) session = await transactionSession(db, telegramUserId, telegramChatId, 'category', txData.slice(5));
      else if (txData === 'tx:skip') session = await transactionSession(db, telegramUserId, telegramChatId, 'skip_note');
      else if (txData === 'tx:confirm') { stage = 'confirm_callback'; console.info(JSON.stringify({ stage })); try { stage = 'session_load'; console.info(JSON.stringify({ stage })); stage = 'transaction_create'; console.info(JSON.stringify({ stage })); session = await transactionSession(db, telegramUserId, telegramChatId, 'confirm'); stage = session.step === 'completed' ? 'session_complete' : 'transaction_result'; console.info(JSON.stringify({ stage, result: session.step === 'completed' ? 'completed' : 'not_completed' })); } catch (confirmError) { logFailure(stage, confirmError); stage = 'telegram_reply'; await visibleResponse(botToken, telegramChatId, 'Transaksi belum dapat disimpan. Periksa data lalu coba Confirm lagi.', undefined, callback, requestStartedAt, 'transaction_error'); return finishResponse('ok'); } }
      else if (txData === 'tx:cancel') session = await transactionSession(db, telegramUserId, telegramChatId, 'cancel');
      else if (txData === 'tx:back') session = await transactionSession(db, telegramUserId, telegramChatId, 'back');
      else if (isTransferCallback) {
        stage = 'transfer_session';
        try {
          if (txData?.startsWith('tw:s:')) transfer = await transferSession(db, telegramUserId, telegramChatId, 'source', txData.slice(5));
          else if (txData?.startsWith('tw:d:')) transfer = await transferSession(db, telegramUserId, telegramChatId, 'destination', txData.slice(5));
          else if (txData === 'tw:skip') transfer = await transferSession(db, telegramUserId, telegramChatId, 'skip_note');
          else if (txData === 'tw:confirm') {
            stage = 'transfer_confirm_callback';
            transfer = await transferSession(db, telegramUserId, telegramChatId, 'confirm');
            stage = transfer.step === 'completed' ? 'transfer_session_complete' : 'transfer_result';
          } else if (txData === 'tw:cancel') transfer = await transferSession(db, telegramUserId, telegramChatId, 'cancel');
          else if (txData === 'tw:back') transfer = await transferSession(db, telegramUserId, telegramChatId, 'back');
        } catch {
          await replyTransferError(botToken, telegramChatId, requestStartedAt);
          return finishResponse('ok');
        }
      }
      else if (!callback && !requested && text) { const transferState = await transferSession(db, telegramUserId, telegramChatId, 'state'); if (transferState.status === 'linked' && ['amount','note'].includes(transferState.step??'')) transfer = await transferSession(db, telegramUserId, telegramChatId, transferState.step!, text); else { const rs = await recurringSession(db, telegramUserId, telegramChatId, 'state'); if (rs.status === 'linked' && ['amount','schedule_time','note'].includes(rs.step??'')) recurring = await recurringSession(db, telegramUserId, telegramChatId, rs.step === 'schedule_time' ? 'time' : rs.step!, text); else { const state = await transactionSession(db, telegramUserId, telegramChatId, 'state'); if (state.step === 'amount' || state.step === 'note') session = await transactionSession(db, telegramUserId, telegramChatId, state.step, text); else if (state.status !== 'linked') session = state; } } }
    }
    if (recurring) {
      logTiming('business_data_ready', requestStartedAt, { flow: 'recurring', result: recurring.status === 'linked' ? 'linked' : 'unlinked' });
      try {
        await replyRecurring(botToken, telegramChatId, recurring, requestStartedAt);
      } catch (error) {
        stage = 'recurring_render';
        logFailure(stage, error);
        await replyRecurringError(botToken, telegramChatId, requestStartedAt);
      }
      return finishResponse('ok');
    }
    if (transfer) {
      logTiming('business_data_ready', requestStartedAt, { flow: 'wallet_transfer', result: transfer.status === 'linked' ? 'linked' : 'unlinked' });
      try {
        await replyTransfer(botToken, telegramChatId, transfer, requestStartedAt);
      } catch (error) {
        stage = 'transfer_render';
        logFailure(stage, error);
        await replyTransferError(botToken, telegramChatId, requestStartedAt);
      }
      return finishResponse('ok');
    }
    if (session) {
      const sessionText = session.status !== 'linked' ? 'Akun Telegram ini belum terhubung ke Finexy.' : txText(session);
      const sessionMarkup = session.status !== 'linked' ? undefined : session.step === 'completed' ? successMarkup(session.mode) : txMarkup(session);
      if (session.step === 'completed') { stage = 'telegram_reply'; console.info(JSON.stringify({ stage, result: 'success' })); }
      logTiming('business_data_ready', requestStartedAt, { flow: 'transaction', result: session.status === 'linked' ? 'linked' : 'unlinked' });
      await visibleResponse(botToken, telegramChatId, sessionText, sessionMarkup, callback, requestStartedAt, 'transaction');
      return finishResponse('ok');
    }
    if (!requested || claim !== 'claimed') {
      logTiming('business_data_ready', requestStartedAt, { flow: 'unrecognized', result: 'ready' });
      const isBareStart = /^\/start(?:@\w+)?\s*$/i.test(text);
      const replyText = (claim !== 'claimed' && isBareStart)
        ? 'Halo! Untuk menghubungkan Telegram ke Finexy, buka Finexy → Settings → Telegram → Connect Telegram.'
        : 'Pesan belum dikenali. Ketik /menu untuk membuka menu Finexy.';
      await visibleResponse(botToken, telegramChatId, replyText, undefined, callback, requestStartedAt, isBareStart ? 'onboarding' : 'unrecognized');
      return finishResponse('ok');
    }

    stage = 'finance_authorization';
    const action: FinanceAction = requested === 'expense' || requested === 'income' ? 'menu' : requested;
    const snapshot = await financeSnapshot(db, telegramUserId, telegramChatId, action);
    logTiming('business_data_ready', requestStartedAt, { flow: 'finance', result: snapshot.status === 'linked' ? 'linked' : 'unlinked' });
    if (snapshot.status !== 'linked') {
      await visibleResponse(botToken, telegramChatId, 'Akun Telegram ini belum terhubung ke Finexy.', undefined, callback, requestStartedAt, 'finance_unlinked');
      return finishResponse('ok');
    }
    stage = 'finance_reply';
    const financeText = requested === 'menu'
      ? 'Menu Finexy'
      : requested === 'wallets'
        ? formatWallets(snapshot)
        : requested === 'budgets'
          ? formatBudgets(snapshot)
          : requested === 'transactions'
            ? formatTransactions(snapshot)
            : 'Pencatatan transaksi akan tersedia pada fase berikutnya.';
    const financeMarkup = requested === 'menu' ? menuMarkup : backMarkup;
    await visibleResponse(botToken, telegramChatId, financeText, financeMarkup, callback, requestStartedAt, `finance_${requested}`);
    return finishResponse('ok');
  } catch (error) {
    logFailure(stage, error);
    return finishResponse('internal error', 500);
  } finally {
    logDiagnostic('webhook_response', { http_status: responseStatus, stage });
    logTiming('request_total_duration', requestStartedAt, { stage });
  }
});
