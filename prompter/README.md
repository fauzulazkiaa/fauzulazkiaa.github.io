# Prompter

Teleprompter web yang menyambungkan beberapa perangkat lewat satu kode ruangan.
Peran: Prompter (Pro untuk 2 perangkat), Kamera, Remote, Studio (desktop).

- Naskah: baris kosong memisah paragraf, `# Judul` memulai adegan, `// catatan` tidak dibaca, `[JEDA]` menghentikan teks.
- Kamera: zoom mulus (kamera gabungan iPhone, iOS 17+), level dari sensor gravitasi, bingkai merah saat merekam, slate di layar, take terkirim otomatis ke Studio lewat WebRTC.
- Studio: monitor dengan LUT (.cube atau bawaan), false color, zebra, focus peaking, histogram, waveform, kontrol kamera jarak jauh sesuai kemampuan HP, cek sebelum rekam, clap untuk sinkron audio.
- `index.html`, `app.css`, `app.js` (hasil build), `config.js` (Firebase), `version.json` (dipakai untuk memuat ulang otomatis)
- `src/` sumber. Build: `esbuild src/main.js --bundle --minify --format=iife --target=es2020,safari15 --define:__APP_VERSION__='"VERSI"' --outfile=app.js` (paket: `firebase`, `qrcode-generator`). Tulis versi yang sama ke `version.json` dan `?v=` di `index.html`.
- `database.rules.json` aturan Realtime Database.
- Ikon dari [Lucide](https://lucide.dev), lisensi ISC: lihat `LICENSE-lucide.txt`. LUT bawaan dibuat dengan rumus di `src/monitor.js`.
