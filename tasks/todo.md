# Todo: Status alat + operasi kapal dari MQTT

## Fase 1 — Status alat
- [x] T1 Pengurai pesan TOS murni (`src/lib/tosMessage.ts`) + tes (12)
- [x] T2 Hub + SSE: `src/lib/hubEvents.ts` (+4 tes), status alat terakhir di hub, snapshot saat tersambung; POST menerima format TOS
- [x] T3 Klien: `useEquipmentStatus` + LiveFeed; lencana ON/STBY/OFF di papan nama alat & label STS, baris status di kartu alat

### Checkpoint 1
- [x] tsc, vitest, eslint bersih; diuji di terminal (login/standby/logout + muat ulang)

## Fase 2 — Operasi kapal
- [x] T4 `useStsLive` (antrean per crane, isi kapal gone/added + prune) + tes (5)
- [x] T5 StsCrane digerakkan antrean (simulasi rencana DIHAPUS); `dermaga/lib/stsMove.ts` (+14 tes)
- [x] T6 Lapangan: stackDisc muncul di blok, unstackLoad diangkat (`src/lib/tosYard.ts`, +4 tes); shifting → SHIFT

### Checkpoint 2
- [x] Probe terminal: discharge / shiftingVessel QC01, unstackLoad → load QC02, stackDisc → 4A; pose crane terukur
- [x] tsc, vitest (348), eslint (0 error)

## Belum / catatan
- Status alat hanya di memori server (hilang saat restart); tidak ada tabelnya di Oracle.
- Pesan gate TOS (receiving, delivery, …) belum dipetakan ke truk (di luar lingkup).
- Broker `/ctos` dev sepi saat diuji: belum dicoba dengan pesan TOS asli.
