# Grabber BMKG (DataOnline Auto Scraper)

Grabber BMKG adalah ekstensi script Tampermonkey/Violentmonkey untuk mengotomasi proses *scraping* (pengunduhan) data cuaca harian di situs [BMKG DataOnline](https://dataonline.bmkg.go.id/data-harian). Script ini difokuskan mempermudah pengunduhan data iklim dalam jumlah besar tanpa harus mengklik antarmuka untuk masing-masing stasiun, mengisi survei, atau memecah rentang tanggal secara berulang.

## 🌟 Fitur Utama

- **UI Panel Kustom:** Antarmuka floating (glassmorphism) yang elegan langsung dari halaman BMKG.
- **Batch Scraping:** Pilih banyak stasiun secara bersamaan dan jalankan pengunduhan secara berurutan.
- **Auto Date Chunking:** Secara otomatis memecah permintaan *(request)* menjadi pecahan "1 Bulan Kalender" (sesuai batasan resmi BMKG yang mengizinkan maks 1 bulan per *request* / maks 2 tahun ke belakang).
- **Auto Survei Filler:** Situs BMKG mewajibkan pengisian form survei. Script ini otomatis mengisinya dengan format dummy/default atau konfigurasi yang bisa Anda atur melalui panel.
- **Auto Download tanpa Prompt:** Memiliki opsi *Silent Download* yang otomatis mendownload file `.xls` menggunakan konversi API ke sistem File lokal / `GM_download` (tanpa prompt 'Save As...').
- **Penamaan File Human-Readable:** Setiap data yang diunduh langsung dinamai secara asik untuk memudahkan *data pipelining*: `BMKG_Stasiun_Meteorologi_Perak_I_Mei_2024.xls`.

## ⚙️ Persyaratan
- Browser (Chrome/Firefox/Edge)
- Ekstensi **Tampermonkey** atau **Violentmonkey**

## 📦 Cara Instalasi

1. Pastikan Anda telah menginstal ekstensi [Tampermonkey](https://www.tampermonkey.net/) di browser.
2. Buat skrip baru *(Add a new script)* di menu Tampermonkey.
3. Hapus kode default-nya, lalu **Copy-Paste** seluruh isi dari file [`bmkg_scraper.user.js`](bmkg_scraper.user.js) ke dalam editor.
4. Save *(Ctrl + S)*.
5. Selesai! Script telah terpasang.

## 🚀 Panduan Penggunaan

1. Buka halaman [BMKG Data Harian API](https://dataonline.bmkg.go.id/data-harian) dan pastikan Anda sudah dalam keadaan **Login**.
2. Anda akan melihat UI melayang bernama **"🌦 BMKG Scraper"** di sisi kanan layar.
3. Klik tombol **↻ Muat Daftar Stasiun** untuk memuat seluruh stasiun BMKG.
4. Pilih stasiun (Anda dapat menekan `Ctrl+Klik` untuk memilih lebih dari satu atau tahan `Shift`).
5. Pilih parameter yang diinginkan.
6. Tentukan rentang tanggal (maks. 2 tahun terakhir).
   - Di tab **Survey Config**, Anda bisa menyesuaikan biodata apa yang ingin di-submit.
7. Aktifkan checkbox mode *Silent Download* bila Anda tidak ingin browser terus memunculkan pop-up saat mengunduh banyak data. (Penting: Pastikan setting "Ask where to save each file" di browser mati!)
8. Klik **Mulai Scraping** dan pantau Logs/Pesan Keberhasilan langsung dari UI. File Excel hasil jadinya akan masuk ke folder Downloads kamu.

----

**Disclaimer**: Tools ini dibuat secara eksperimental semata. Seluruh aturan terkait pemrosesan lalu lintas API dan ketersediaan server bergantung pada pihak BMKG.
