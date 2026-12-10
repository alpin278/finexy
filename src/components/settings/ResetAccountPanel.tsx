import { useState } from 'react';
import { Button, Modal } from '../ui';
import { supabase } from '../../lib/supabase';

export function ResetAccountPanel() {
  const [open, setOpen] = useState(false);
  const [confirmText, setConfirmText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);

  const reset = async () => {
    setBusy(true);
    setError('');
    const { error: rpcError } = await (supabase as unknown as { rpc: (fn: string) => Promise<{ error: unknown }> }).rpc('reset_my_data');
    setBusy(false);
    if (rpcError) {
      setError('Reset gagal. Coba lagi sebentar lagi.');
      return;
    }
    setDone(true);
    window.setTimeout(() => window.location.assign('/overview'), 1200);
  };

  return (
    <div className="rounded-2xl border border-danger/30 bg-danger/[0.04] p-4">
      <p className="text-sm font-bold text-primary">Reset data akun</p>
      <p className="mt-1 text-xs leading-5 text-secondary">
        Menghapus semua transaksi, dompet, budget, kategori, transaksi berulang, dan pengaturan akunmu, lalu memulai dari awal seperti akun baru. Akunmu, paket Premium, dan sambungan Telegram tetap dipertahankan. Tindakan ini tidak bisa dibatalkan, buat backup dulu bila ragu.
      </p>
      <Button type="button" variant="destructive" className="mt-3" onClick={() => setOpen(true)}>
        Reset data akun
      </Button>
      <Modal isOpen={open} onClose={() => setOpen(false)} title="Reset data akun?" maxWidth="sm">
        {done ? (
          <p className="text-sm font-medium text-primary">Data akunmu sudah direset. Mengalihkan ke halaman utama...</p>
        ) : (
          <div>
            <p className="text-sm leading-6 text-secondary">
              Semua data keuangan akunmu akan dihapus permanen dan akunmu mulai dari awal. Ketik <span className="font-bold text-primary">RESET</span> untuk melanjutkan.
            </p>
            <input
              value={confirmText}
              onChange={(event) => setConfirmText(event.target.value)}
              placeholder="RESET"
              className="mt-3 h-10 w-full rounded-[12px] border border-border bg-card px-3 text-sm text-primary outline-none focus:border-danger/50"
              autoComplete="off"
            />
            {error && <p role="alert" className="mt-2 text-sm font-medium text-danger">{error}</p>}
            <div className="mt-4 flex gap-2">
              <Button type="button" variant="destructive" disabled={confirmText !== 'RESET' || busy} onClick={() => void reset()}>
                {busy ? 'Mereset...' : 'Ya, reset data saya'}
              </Button>
              <Button type="button" variant="ghost" onClick={() => setOpen(false)}>Batal</Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
