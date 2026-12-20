# Prompter

Teleprompter web yang menyambungkan beberapa perangkat lewat satu kode ruangan.
Peran: Prompter, Remote, Kamera (rekam di browser), Studio (Mac/laptop).

- `index.html`, `app.css`, `app.js` (hasil build), `config.js` (konfigurasi Firebase)
- `src/` sumber. Build: `esbuild src/main.js --bundle --minify --format=iife --target=es2020,safari15 --outfile=app.js` (butuh paket `firebase` dan `qrcode-generator`).
- `database.rules.json` aturan Realtime Database untuk ditempel di Firebase Console.
