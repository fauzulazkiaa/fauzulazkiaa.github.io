// Konfigurasi Firebase untuk sinkron antar-HP.
// Isi dengan nilai dari Firebase Console > Project settings > Your apps > Web app.
// Nilai ini kunci publik untuk browser, aman berada di situs. Keamanan diatur lewat database.rules.json.
// Selama masih null, aplikasi berjalan di mode uji (hanya antar-tab di satu perangkat).
window.PROMPTER_FIREBASE = null;
/* Contoh:
window.PROMPTER_FIREBASE = {
  apiKey: "AIza...",
  authDomain: "nama-proyek.firebaseapp.com",
  databaseURL: "https://nama-proyek-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "nama-proyek",
  appId: "1:123:web:abc"
};
*/
