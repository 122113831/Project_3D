# Rencana: Status alat + operasi kapal dari MQTT (TOS)

## Ringkasan
Pesan TOS (format tos-3d: `act` + `data1`) yang masuk lewat MQTT (`/ctos` terminal)
atau `POST /api/yard/events` dipakai untuk:
1. **Status alat** — `login`, `logout`, `startStandby`, `stopStandby` → status tiap
   alat (aktif / standby / logout, operator, sejak kapan) tampil di papan nama alat,
   label STS, dan kartu alat.
2. **Operasi kapal** — `discharge`, `load`, `shiftingVessel` → STS crane yang disebut
   `ccCode` mengangkat kontainer itu (kapal ↔ lajur truk), isi kapal ikut berubah;
   sisi lapangan `stackDisc` / `unstackLoad` / `shifting` → kontainer muncul / hilang /
   dipindah RTG di blok.

## Format pesan (acuan: tos-3d server/tos-message-parser.js, test-mqtt-sender.js)
```json
{ "statusCode": "00", "act": "discharge", "data1": {
  "itemNo": "ABCD1234567", "itemKey": 10400001, "vesId": "VES-001",
  "vBay": "010", "vRow": "02", "vTier": "82",
  "yBlock": "4A", "ySlot": "05", "yRow": "03", "yTier": "01",
  "prevYBlock": "", "prevYSlot": "", "prevYRow": "", "prevYTier": "",
  "ccCode": "STS01", "rtgCode": "RTG01", "trkCode": "TRK01", "tallyId": "OP001" } }
```
Nilai berspasi (CHAR) → di-trim. Alat login/standby: kode = rtgCode || trkCode || ccCode.

## Keputusan arsitektur
- Pengurai MURNI baru `src/lib/tosMessage.ts` (diuji), terpisah dari `normalizeEvent`
  (gate) — pesan gate lama tetap jalan apa adanya.
- Hub server (`eventHub.ts`) membedakan jenis pesan; status alat terakhir disimpan
  di hub (memori server) dan dikirim sebagai snapshot ke peramban yang baru tersambung.
  Tidak ada tabel status di Oracle (HHT_LOGIN_LOG berhenti 2024-04-17, per HHT bukan
  per alat, tanpa standby) → status hanya dari pesan. Hilang saat server restart (MVP).
- SSE `/api/yard/events` menambah event `equipment` dan `vessel`; event `trip` tetap.
- Dermaga tetap modul terpisah: store antrean gerakan kapal ada di `src/dermaga/`.
- Hanya baca database. Tidak ada kolom/tabel baru.

## Tugas
Lihat `tasks/todo.md`.

## Risiko
| Risiko | Dampak | Mitigasi |
|---|---|---|
| Format pesan asli berbeda dari contoh tos-3d | Tinggi | Pengurai toleran (data1/data, trim, alias); uji dengan pesan asli begitu broker ramai; log pesan tak dikenal di status hub |
| Broker dev sepi → sulit uji | Sedang | Uji lewat POST /api/yard/events + probe headless |
| STS simulasi vs pesan langsung bertabrakan | Sedang | Lihat Pertanyaan 1 |
| Kode alat di pesan tidak cocok dengan kode di tata letak (RTG21 vs RTG 21) | Sedang | Normalisasi kode (huruf besar, tanpa spasi) |

## Keputusan pengguna (2026-12-14)
1. Simulasi STS dari rencana (CORE_ASSIGNED_PLAN_CTR) DIHAPUS: STS hanya bergerak saat ada pesan MQTT; tanpa pesan crane diam.
2. Bongkar → lapangan tanpa truk ITV: kontainer muncul di slot blok saat `stackDisc`; `unstackLoad` mengangkatnya dari blok.
