/**
 * Urutan gambar dermaga — cara memperlihatkan laut tanpa menyentuh Ground.tsx.
 *
 * Tanah lapangan adalah bidang 6000×6000 di y = -0,4 yang menutupi segalanya
 * di bawahnya, padahal muka air ada di y = -3,2. Daripada melubangi tanah itu
 * (mengubah kode lapangan), urutan gambarnya yang diatur:
 *
 *   1. SUNKEN (-2): semua yang ada di bawah tanah — air, muka dinding dermaga,
 *      fender, lambung kapal — digambar LEBIH DULU, warna + kedalaman.
 *   2. LID (-1): "tutup" tak terlihat sedikit di atas tanah, di atas laut, hanya menulis
 *      kedalaman (LID_Y). Ia gagal di tempat yang sudah tertutup sesuatu di depannya
 *      (lambung yang menjulang), dan menang atas semua yang di bawahnya.
 *   3. Tanah lapangan (0) lalu digambar: di atas laut ia berada di BELAKANG
 *      tutup, jadi gagal uji kedalaman — air tetap terlihat. Objek lapangan
 *      lain (blok, alat) tidak terpengaruh karena mereka di atas tanah.
 *
 * Syaratnya: semua yang SUNKEN harus material opak (yang transparan selalu
 * digambar setelah semua yang opak, jadi akan kalah oleh tutup).
 */
export const SUNKEN = -2;
export const LID = -1;
// DI ATAS aspal dasar lapangan (y = 0) — aspal itu melebar mengikuti tata
// letak + 60 m, dan begitu jalan editor sampai ke dermaga ia menutupi laut di
// bawah kapal. Celah 30 cm juga cukup untuk presisi kedalaman di kejauhan
// (celah 2 cm dulu memunculkan garis-garis tanah di atas laut). Di atas laut
// pada ketinggian ini tidak ada apa pun selain kapal (SUNKEN) dan boom crane.
export const LID_Y = 0.3;
/** Puncak tanggul batu: rata dengan aspal/tanah. */
export const SHORE_Y = 0;
