import { Link } from 'react-router-dom';
import { useAuth } from '../context/useAuth';

function LegalShell({ title, updated, children }: { title: string; updated: string; children: React.ReactNode }) {
  const { user } = useAuth();
  return (
    <main className="min-h-screen bg-canvas px-4 py-10 text-primary sm:px-6">
      <div className="mx-auto max-w-3xl">
        <Link to={user ? '/overview' : '/login'} className="text-xs font-semibold text-accent hover:text-accent-hover">← Kembali ke Finexy</Link>
        <h1 className="mt-4 text-3xl font-bold tracking-tight">{title}</h1>
        <p className="mt-2 text-xs text-secondary">Terakhir diperbarui: {updated}</p>
        <div className="mt-6 space-y-5 rounded-3xl border border-border bg-white p-6 text-sm leading-6 text-secondary sm:p-8">{children}</div>
        <p className="mt-6 flex gap-4 text-xs font-semibold">
          <Link to="/harga" className="text-accent hover:text-accent-hover">Harga</Link>
          <Link to="/privasi" className="text-accent hover:text-accent-hover">Kebijakan Privasi</Link>
          <Link to="/syarat" className="text-accent hover:text-accent-hover">Syarat Layanan</Link>
        </p>
      </div>
    </main>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <h2 className="text-base font-bold text-primary">{title}</h2>
      <div className="mt-2 space-y-2">{children}</div>
    </section>
  );
}

export function PrivacyPage() {
  return (
    <LegalShell title="Kebijakan Privasi Finexy" updated="10 Desember 2026">
      <Section title="Data yang kami simpan">
        <p>Finexy menyimpan data yang kamu masukkan sendiri, alamat email akun, profil, dompet, kategori, budget, dan transaksi keuanganmu. Bila kamu menghubungkan Telegram, kami menyimpan identitas Telegram yang terhubung ke akunmu dan catatan pemakaian bot untuk menjalankan batas paket.</p>
      </Section>
      <Section title="Bagaimana data dilindungi">
        <p>Data disimpan di Supabase PostgreSQL dengan Row Level Security, sehingga tiap pengguna hanya dapat mengakses datanya sendiri. Finexy tidak meminta akses ke rekening bankmu dan tidak pernah meminta kata sandi bankmu.</p>
      </Section>
      <Section title="Pembayaran">
        <p>Pembayaran Premium diproses oleh Mayar. Finexy menerima status pembayaran dan identitas paket yang dibeli untuk mengaktifkan Premium, dan tidak menyimpan nomor kartu atau kredensial pembayaranmu.</p>
      </Section>
      <Section title="Notifikasi">
        <p>Notifikasi Telegram dan web push hanya dikirim sesuai preferensi yang kamu aktifkan di pengaturan. Kamu dapat memutus hubungan Telegram kapan saja dari halaman Settings.</p>
      </Section>
      <Section title="Hakmu atas data">
        <p>Data keuanganmu adalah milikmu. Kamu dapat mengekspor transaksi dan membuat backup dari dalam aplikasi sesuai paketmu. Untuk menghapus akun dan datanya, hubungi pengembang lewat email akun yang terdaftar.</p>
      </Section>
      <Section title="Perubahan kebijakan">
        <p>Perubahan penting pada kebijakan ini diumumkan di halaman ini dengan tanggal pembaruan terbaru.</p>
      </Section>
    </LegalShell>
  );
}

export function TermsPage() {
  return (
    <LegalShell title="Syarat Layanan Finexy" updated="10 Desember 2026">
      <Section title="Layanan">
        <p>Finexy adalah aplikasi pencatatan keuangan pribadi. Finexy bukan bank, bukan layanan pembayaran, dan bukan penasihat keuangan. Keputusan keuangan tetap tanggung jawabmu.</p>
      </Section>
      <Section title="Akun">
        <p>Kamu bertanggung jawab menjaga kerahasiaan kata sandi akunmu dan kebenaran data yang kamu masukkan. Satu akun dipakai oleh satu orang.</p>
      </Section>
      <Section title="Paket Gratis dan Premium">
        <p>Paket Gratis mencakup pencatatan transaksi, dompet, kategori, budget dasar, bot Telegram sampai 30 perintah per bulan, dan laporan dasar. Premium seharga Rp19.000 per bulan, Rp149.000 per tahun, atau Rp249.000 sekali bayar seumur hidup membuka bot Telegram tanpa batas, notifikasi dan alarm budget, split transaksi, transaksi berulang, impor CSV, backup dan restore, serta laporan lengkap.</p>
      </Section>
      <Section title="Pembayaran dan pembatalan">
        <p>Pembayaran diproses Mayar. Premium aktif sesudah pembayaran terkonfirmasi. Perpanjangan mengikuti penagihan otomatis Mayar selama langganan belum dibatalkan. Pembatalan menghentikan perpanjangan berikutnya dan Premium tetap aktif sampai akhir masa yang sudah dibayar. Paket seumur hidup berlaku untuk akun pembeli dan tidak dapat dipindahkan.</p>
      </Section>
      <Section title="Batasan fitur">
        <p>Transfer dompet hanya mata uang yang sama. Kurs mata uang asing berupa cache on demand dan laporan historis tidak dikonversi. Impor hanya CSV generik tanpa Open Banking, PDF, atau OCR. Telegram belum mendukung split.</p>
      </Section>
      <Section title="Ketersediaan">
        <p>Kami berupaya menjaga layanan tetap berjalan, tetapi tidak menjamin layanan bebas gangguan setiap saat. Backup berkala tetap kami anjurkan untuk pengguna Premium.</p>
      </Section>
    </LegalShell>
  );
}
