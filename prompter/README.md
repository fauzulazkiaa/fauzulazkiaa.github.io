# Prompter

Teleprompter web yang menyambungkan beberapa perangkat lewat satu kode ruangan.
Peran: Prompter (Pro untuk 2 perangkat), Kamera, Remote, Studio (desktop).

- `index.html`, `app.css`, `app.js` (hasil build), `config.js` (Firebase), `version.json` (dipakai untuk memuat ulang otomatis)
- `src/` sumber. Build: `esbuild src/main.js --bundle --minify --format=iife --target=es2020,safari15 --define:__APP_VERSION__='"VERSI"' --outfile=app.js` (paket: `firebase`, `qrcode-generator`). Tulis versi yang sama ke `version.json` dan `?v=` di `index.html`.
- `database.rules.json` aturan Realtime Database.
- Ikon dari [Lucide](https://lucide.dev), lisensi ISC: lihat `LICENSE-lucide.txt`.
