# Finexy Premium dan Mayar, panduan aktivasi

Dokumen ini untuk pengembang. Semua kode sudah terpasang, tinggal kredensial dan produk Mayar.

## Harga terkunci

- Gratis: catat transaksi, dompet, kategori, budget dasar, bot Telegram 30 perintah per bulan, laporan bulan berjalan.
- Premium Bulanan Rp19.000 per bulan.
- Premium Tahunan Rp149.000 per tahun.
- Premium Seumur Hidup Rp249.000 sekali bayar.

## Cara pembayaran bekerja

1. Pengguna membuka halaman Harga di aplikasi lalu memilih paket.
2. Aplikasi memanggil Edge Function `create-checkout`. Bila `MAYAR_API_KEY` terpasang, fungsi membuat tautan pembayaran dinamis lewat `POST https://api.mayar.id/hl/v1/payment/create` dengan nama, email, nominal paket, dan alamat kembali ke halaman Harga. Bila API key belum ada, fungsi memakai tautan produk statis dari secret `MAYAR_LINK_MONTHLY`, `MAYAR_LINK_YEARLY`, `MAYAR_LINK_LIFETIME`.
3. Pengguna membayar di halaman Mayar.
4. Mayar mengirim webhook ke Edge Function `mayar-webhook`. Token rahasia diperiksa dari segmen terakhir URL atau header `x-webhook-token` terhadap secret `MAYAR_WEBHOOK_SECRET`.
5. Untuk event pembayaran, fungsi mengambil ulang status pembayaran ke `GET https://api.mayar.id/hl/v1/payment/{id}` memakai `MAYAR_API_KEY` sebelum mengaktifkan Premium. Event membership diaktifkan dari pemetaan produk `MAYAR_PRODUCT_MAP`.
6. Pengguna dicocokkan dari email pelanggan ke tabel `profiles`, lalu `activate_subscription` menambah masa aktif. Pembelian berulang memperpanjang dari akhir masa aktif yang masih berjalan. Paket seumur hidup tidak kedaluwarsa.
7. Event batal atau kedaluwarsa memanggil `cancel_subscription`. Akses Premium tetap berlaku sampai akhir masa yang sudah dibayar.
8. Setiap event dicatat di `payment_events` dengan kunci unik, jadi webhook ganda tidak mengaktifkan dua kali.

## Gerbang fitur

Migrasi `202612100001_premium_subscriptions.sql` membuat tabel `subscriptions`, `payment_events`, `telegram_usage`, fungsi `is_premium`, `my_subscription`, `activate_subscription`, `cancel_subscription`, `consume_telegram_command`, dan memasang penjaga Premium pada RPC split, transaksi berulang, antrean notifikasi Telegram, alarm budget, impor CSV, serta backup dan restore. Semua profil yang sudah ada sebelum migrasi diberi paket seumur hidup supaya pengguna lama tidak terputus.

## Langkah aktivasi oleh pemilik

Jalankan dari folder proyek Finexy di laptop.

1. Masuk Supabase CLI sekali saja.

```powershell
npx supabase login
```

2. Pasang migrasi dan Edge Function.

```powershell
npx supabase db push
npx supabase functions deploy mayar-webhook create-checkout telegram-webhook
```

3. Buat secret webhook yang panjang dan acak, lalu pasang secret Supabase.

```powershell
npx supabase secrets set MAYAR_WEBHOOK_SECRET=<token-acak-panjang> APP_URL=https://finexy-alfinnn.vercel.app
```

4. Di dashboard Mayar, buka Integration lalu API Key, salin API key, lalu pasang.

```powershell
npx supabase secrets set MAYAR_API_KEY=<api-key-mayar>
```

5. Daftarkan webhook Mayar ke alamat berikut. Ganti token dengan nilai `MAYAR_WEBHOOK_SECRET`.

```text
https://evdhuhboxqzutylwzwcj.supabase.co/functions/v1/mayar-webhook/<token-acak-panjang>
```

6. Buat tiga produk membership di dashboard Mayar pada akun usaha yang sama.

- Finexy Premium Bulanan, Rp19.000, durasi 1 bulan.
- Finexy Premium Tahunan, Rp149.000, durasi 12 bulan.
- Finexy Premium Seumur Hidup, Rp249.000, sekali bayar.

7. Catat ID produk tiap paket dari dashboard Mayar, lalu pasang pemetaannya.

```powershell
npx supabase secrets set MAYAR_PRODUCT_MAP={"<id-bulanan>":"premium_monthly","<id-tahunan>":"premium_yearly","<id-seumur-hidup>":"lifetime"}
```

8. Bila ingin memakai tautan produk statis sebagai cadangan, pasang juga `MAYAR_LINK_MONTHLY`, `MAYAR_LINK_YEARLY`, dan `MAYAR_LINK_LIFETIME`.

9. Di Vercel, buka proyek Finexy, Settings, Deployment Protection, lalu matikan Vercel Authentication untuk Production supaya alamat publik bisa dibuka pengguna luar.

10. Uji satu pembayaran kecil dari akun uji, periksa tabel `payment_events` dan `subscriptions`, lalu pastikan halaman Harga menampilkan paket Premium.

## Catatan keamanan

Mayar tidak menyediakan tanda tangan HMAC untuk webhook, jadi fungsi selalu memeriksa token rahasia dan mengambil ulang status pembayaran sebelum aktivasi. Jangan pernah membagikan `MAYAR_API_KEY` atau `MAYAR_WEBHOOK_SECRET` di chat atau repo.
