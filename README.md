# NotaBangun

Aplikasi web kasir material, kalkulator kebutuhan luas, Surat Jalan pengiriman bertahap, dan buku bon mandor untuk Toko Bangunan UMKM (`TB Sinar Karya`).

Dibangun menggunakan React 19, TypeScript, Tailwind CSS v4, dan API Node.js 22 dengan dukungan dua adapter penyimpanan: SQLite terisolasi bawaan Node (`node:sqlite`) untuk penggunaan lokal/offline dan MongoDB 7 (`mongodb` driver + `docker-compose.yml`) untuk skala produksi.

## Masalah Lapangan yang Diselesaikan

1. **Pengiriman bertahap tanpa selisih muatan.** Pesanan proyek sering dikirim dalam beberapa trip pikap. Sistem memisahkan `stockPhysical` dan `stockReserved`, mencatat trip demi trip pada Surat Jalan (`SJ-...`), serta mencegah pengiriman melebihi sisa item yang belum terkirim.
2. **Stok walk-in tidak menabrak pesanan proyek.** Barang yang sudah dipesan proyek masuk ke `stockReserved`, sehingga pembeli langsung di kasir hanya dapat mengambil dari `stockAvailable = stockPhysical - stockReserved`.
3. **Kontrol plafon bon mandor.** Transaksi `BON_MANDOR` memeriksa `outstandingDebtIdr + unpaid <= creditLimitIdr` di dalam transaksi atomik.
4. **Konversi luas dan harga grosir otomatis.** Pelanggan atau kasir dapat menghitung kebutuhan `m²` keramik atau cat (termasuk cadangan potong 10%), membulatkan ke atas menjadi satuan jual (`dus`, `sak`, `kaleng`), dan mengaktifkan harga grosir saat jumlah mencapai batas minimum.
5. **Retur sisa proyek dan pelacakan publik.** Pengembalian material utuh (`isReturnable = true`) menambah stok fisik serta memotong tagihan/piutang secara proporsional. Pemilik rumah dapat memantau progres kiriman lewat `/lacak` dengan kode nota dan 4 digit terakhir nomor HP.

## Desain Sistem dan Arsitektur

Berkas desain FigCraft tersedia di [docs/design/design.figcraft](docs/design/design.figcraft).

| Arsitektur & ERD 3 Level | Design System | Alur UX & Mockup Layar |
| :---: | :---: | :---: |
| ![Arsitektur dan ERD](docs/design/01-arsitektur-erd.png) | ![Design System](docs/design/02-design-system.png) | ![Alur UX dan Mockup Layar](docs/design/03-screens.png) |

## Menjalankan Secara Lokal (Mode SQLite Terisolasi)

Prasyarat: Node.js 22+.

```bash
npm run build
npm start
```

Server menyajikan frontend produksi (`dist/`) dan API sekaligus di `http://127.0.0.1:3001`, menyimpan basis data lokal di `data/notabangun.db`.

Untuk mode pengembangan dengan hot-reload Vite (`http://127.0.0.1:5173` mem-proxy `/api` ke port `3001`), jalankan dua terminal:

```bash
npm run server
npm run dev
```

Kredensial bawaan sandbox lokal (dapat diubah dari panel Admin setelah masuk, atau melalui variabel lingkungan `INITIAL_STAFF_PIN` dan `INITIAL_ADMIN_PIN` sebelum inisialisasi pertama):
- `STAFF` (Kasir, Surat Jalan, Bon Mandor): `1234`
- `ADMIN` (Restock, Opname, Plafon Mandor, Ubah PIN): `2468`

## Menjalankan dengan MongoDB 7 (Docker)

Salin `.env.example` menjadi `.env`, isi `MONGODB_URI` dan `SESSION_SECRET`:

```env
PORT=3001
SESSION_SECRET=isi-string-acak-minimal-32-karakter
MONGODB_URI=mongodb://127.0.0.1:27017/notabangun?replicaSet=rs0
```

Nyalakan MongoDB 7 replica set lalu jalankan server:

```bash
docker compose up -d
npm run build
npm start
```

## Verifikasi dan Pengujian

```bash
npm test
npm run typecheck
npm run build
```

Hasil pengujian otomatis di sandbox lokal: 6 berkas uji (`21/21` tes Vitest) lulus covering logika konversi/grosir/plafon/retur, keamanan PBKDF2/HMAC/rate-limit, integrasi HTTP + SQLite transaksi atomik, edge case data kotor, dan render komponen React.
