# Container Yard 3D

Visualisasi 3D lapangan penumpukan peti kemas untuk web. Dibangun sebagai jawaban
atas masalah yang biasa muncul saat merender container yard dengan three.js:
**FPS patah-patah begitu jumlah kontainer masuk ribuan.**

Intinya bukan mesin render yang salah, melainkan cara memberi perintah ke GPU.
Proyek ini menempuh jalur yang benar sejak awal dan menampilkan angkanya di layar
supaya bisa dibuktikan sendiri.

## Menjalankan

```bash
npm install
npm run dev          # http://localhost:3000
```

Perintah lain: `npm run build`, `npm start`, `npm run lint`.

Isi lapangan dibaca dari database depot (Oracle 19c) lewat
[/api/yard](src/app/api/yard/route.ts). Kredensialnya di `.env.local`
(sudah masuk `.gitignore`):

```
DEPOT_DB_USER=...
DEPOT_DB_PASS=...
DEPOT_DB_CONNECT_STRING=host:port/service
DEPOT_DB_LOGGING=true
```

Driver `oracledb` berjalan di mode **thin** — tidak perlu Oracle Instant
Client. Lapangan bangkitan lama tetap ada di
[src/lib/yard.ts](src/lib/yard.ts) dan bisa dipanggil lewat
`/api/yard?source=demo&fill=0.68`, atau dari tombol **Demo** di panel kiri;
itu yang dipakai untuk menguji renderer pada belasan ribu kontainer, jumlah
yang tidak ada di database mana pun di sini.

## Depo atau terminal (`SITE_TYPE`)

Satu kode untuk depo dan terminal; yang membedakan hanya `.env` server:

```env
SITE_TYPE=depot          # bawaan bila kosong; terminal = SITE_TYPE=terminal
DB_USER=...              # atau DEPOT_DB_USER (nama lama tetap dibaca)
DB_PASS=...
DB_CONNECT_STRING=...
DB_WRITE=false           # saklar penulisan editor, default mati
```

Route API tidak memanggil query depo langsung, tapi `getSite()` dari
`src/lib/site/`. Fungsi baca di `depot.ts` / `depotKpi.ts` memilih SQL menurut
`SITE_TYPE`; SQL terminal (`site/terminalSql.ts`) mengembalikan **alias kolom
yang sama**, jadi pemetaan, penyusun blok, aturan 40ft, kunci slot, livery,
dan tata letak dipakai bersama tanpa disalin. Keluaran depo diverifikasi
identik sebelum/sesudah lapisan ini.

`SITE_TYPE` sengaja tidak memakai `NEXT_PUBLIC_` (itu dibakar saat build):
klien mengetahui jenis lokasi dan fiturnya dari `meta.site` di `/api/yard`
(`capabilities.berth`, `capabilities.jobOrders`).

### Terminal

| Kebutuhan | Depo | Terminal |
|---|---|---|
| Blok | `CORE_YARD_BLOCK` | `CORE_YARD_BLOCK` (tanpa `ROT_DEG` → sudut 0) |
| Slot & penempat | `YARD_ROWTIER` | `YARD_ROWTIER` |
| Data kontainer | `CONTAINER` | `ITEM_ACTIVE` (FCL/MTY → F/M, TNK → tank, `IS_REEFER`) |
| Gate in/out | `GATE_HIST` | `GATE_OPERATION` (`JOB_TYPE` E → masuk/R, I → keluar/D; `UNDO_TIME` diabaikan) |
| Realisasi alat | `PRODUCTION_OPERATOR_NEW` | `PRODUCTION_OPERATOR_NEW` |
| Rencana alat | — | `CORE_ASSIGNED_PLAN_CTR` (`RTG_CODE`) |
| Tata letak & livery | `YARD_LAYOUT` (`DEPOT`), `YARD_LIVERY[_MAP]` | tabel yang sama di skema terminal (`YARD_LAYOUT` baris `TERMINAL`) |

- Blok terminal tersusun dalam grid (beberapa kolom berbagi Y); skala peta
  dihitung per pasangan blok (`pairScale`). `DEPOT_MAP_SCALE` tidak berlaku
  di terminal (pakai `MAP_SCALE`).
- **Editor di terminal hanya menulis `YARD_LAYOUT`.** Membuat/mengubah ukuran/
  menggeser blok dan mengunci slot ditolak: tabel blok terminal milik TOS
  terminal dan strukturnya berbeda.
- `PRODUCTION_OPERATOR_NEW` hanya berindeks `(VES_ID, CONTAINER_KEY,
  KODE_ALAT, …)`; pencarian alat terminal selalu menyertakan `VES_ID` +
  `CONTAINER_KEY` (tanpa itu >5 menit, dengan itu ±45 ms). `GATE_OPERATION`
  tidak berindeks; baris gate dipotong dulu baru alatnya dicari.

Dev berdampingan: `npm run dev:terminal` menjalankan mode terminal di port
3001 dengan `.env.terminal.local` (diabaikan git; isi `SITE_TYPE=terminal`,
`DB_USER`, `DB_PASS`, `DB_CONNECT_STRING`, `DB_WRITE`) dan folder build
`.next-terminal`. Tabel tata letak/livery di skema lain dibuat dengan
`node scripts/create-layout-table.mjs --env .env.terminal.local` (begitu pula
`create-livery-tables.mjs`, `seed-livery-logos.mjs`).

### Rencana vs realisasi alat

Klik papan nama alat (RTG02, RS01, …) di lapangan membuka panel **Plan vs
done** (`/api/yard/equipment?code=`). Terminal: rencana aktif dari
`CORE_ASSIGNED_PLAN_CTR` per `RTG_CODE`, realisasi = rencana yang sudah punya
baris `PRODUCTION_OPERATOR_NEW` oleh alat yang sama untuk kontainer yang sama
(`ITEM_KEY` = `CONTAINER_KEY`). Depo tidak punya tabel rencana: panel
menampilkan gerakan hari ini saja. Kode alat di tata letak harus sama dengan
`RTG_CODE` di TOS supaya rencananya muncul.

## Dermaga (`DERMAGA_ENABLED`)

Dermaga, kapal yang sedang bertambat, dan crane STS digambar di sisi -Z
lapangan. Saklarnya `DERMAGA_ENABLED=true` di `.env`; bawaannya mati, dan
saat mati tidak ada yang digambar maupun di-poll. Contoh `.env` terminal:
`DERMAGA_ENABLED=true` di `.env.terminal.local`, sedangkan `.env` depo tetap
`false`.

Kodenya modul terpisah agar depo dan terminal tidak tersenggol:

| Bagian | Berkas |
|---|---|
| Data (server) | `src/dermaga/server/read.ts`, route `src/app/api/dermaga/route.ts` |
| Geometri (murni, diuji) | `src/dermaga/lib/layout.ts`, `tests/dermagaLayout.test.ts` |
| 3D | `src/dermaga/three/` (Sea, Quay, Vessel, StsCrane, Dermaga) |
| Panel | `src/dermaga/hud/DermagaPanel.tsx` |

Kode lapangan hanya disentuh di dua baris: `<Dermaga />` di `YardScene.tsx`
dan `<DermagaPanel />` di `Hud.tsx`.

**Data (skema terminal):**
- **Dermaga:** `BERTH` (rentang meter).
- **Crane STS:** `BERTH_CRANE_WA` (jangkauan tiap crane).
- **Kapal tambat:** `VESSEL_VOYAGE` yang sudah sandar dan belum berangkat, digabung dengan `VESSEL_MASTER` untuk LOA, beam, dan draft.
- **Profil bay:** `PROFILE_BAY`.
- **Kontainer di kapal:** `ITEM`, DISC + status 01 (bongkaran) dan LOAD + status 56 (muatan). Rencana bongkar-muat dari `ITEM_ACTIVE`.

Di depo tabel-tabel ini tidak ada. Bila saklarnya dinyalakan di sana, dermaga
digambar tanpa kapal.

**Interaksi:**
- **Klik kapal** atau papan nama birunya → dashboard kapal (popup). Klik TUTUP PALKA hanya membuka/menutup palka itu, tidak membuka dashboard; pesannya tampil sebagai notifikasi kecil. Isi dashboard:
  - kepala dari `VESSEL_VOYAGE` (master kapal & voyage): ID, voyage, agen, bendera, layanan, status;
  - jadwal ETA → tiba → sandar → mulai/selesai kerja → ETD (estimasi vs aktual), jadwal closing, rute pelabuhan, booking ekspor/impor;
  - grafik muatan per palka (dek/palka × bongkar/muat) dan status palka;
  - bongkar dan muat (rencana vs selesai);
  - posisi tambat, sisi sandar, LOA, beam (`est.` = diperkirakan dari profil bay bila `BEAM` kosong), draft, waktu sandar, dan ETD.
- **Klik crane** atau papan nama `QCxx STS` → rencana vs realisasi crane (`/api/dermaga?crane=QC01`):
  - rencana: `CORE_ASSIGNED_PLAN_CTR` dengan `CC_CODE` = crane;
  - realisasi: `PRODUCTION_OPERATOR_NEW` oleh crane yang sama (`VES_ID` + `CONTAINER_KEY`).
  - Crane memakai aset `public/models/sts_crane.glb` (sama dengan aset STS di editor). Rel aset berjarak 30,6 m, pas dengan rel dermaga. Troli dipisah dari rangkanya saat aset dimuat, supaya bisa berjalan di sepanjang boom.
  - Selama crane dipilih, troli dan spreader menjalankan siklus bongkar (kapal → lajur truk).

**Kapal:**

- Memakai aset `public/models/container_ship.glb` (Sketchfab, 21 MB, 188 ribu segitiga) tanpa node `Containers` bawaannya.
- Aset dirancang dengan satu kontainer 40ft per sel ruang muat (16 sel, dibatasi sekat merah). Supaya panjang kapal = LOA tanpa membuat sel lebih sempit dari 40ft, beberapa sel di badan sejajar dilipat (`lib/shipFit.ts`, diuji). Tiap pasangan bay (01/02/03, 05/06/07, …) mengisi satu sel dari haluan, jadi kontainer tidak menembus sekat. Sel paling haluan dan paling buritan tidak dipakai, karena lambungnya menyempit dan alas haluannya lebih tinggi; alas tiap sel ikut hasil ukur. Jumlah sel yang dibutuhkan dihitung dari bay kontainer dek yang ada. Lebar = beam, tinggi mengikuti lebar. Sarat dibatasi 30% tinggi lambung, karena DRAFT di master adalah sarat maksimum.
- Tulisan "MRC" bawaan tekstur lambung diganti nama kapal dari data (tekstur kanvas per kapal).
- Aset hanya dimuat saat dermaga aktif. Teksturnya diunggah satu per frame, dan shader dikompilasi sebelum kapal tampil.
- Kalau berkasnya gagal dimuat, hanya kapal yang tidak digambar (`AssetBoundary`); lapangan tetap jalan.
- Kontainer di kapal dari tabel `ITEM` (indeks `(VES_ID, CTR_INTERN_STATUS)`): bongkaran = `DISC_LOAD_TRANS_SHIFT` DISC dengan status 01, muatan = LOAD dengan status 56. Baris lain (mis. STAY) tidak digambar. Kontainer dek digambar di slot bay-row-tier aslinya dengan model realistis yang sama dengan lapangan (`DeckContainers`). Model itu memakai pembuat model, antrean bertahap `modelWarmup`, dan cache livery yang sama, ditambah nomor kontainer asli di badan. Jika kamera lebih dari ±400 m, atau model belum siap, yang digambar adalah kotak berwarna livery; kotak itu juga yang menerima klik. Kontainer palka tertutup tutup palka. Angka rencana/realisasi bongkar-muat tetap dari `ITEM_ACTIVE`.
- Kotak cari HUD ikut mencari kontainer di kapal bila nomornya tidak ada di lapangan, lewat `src/lib/searchProviders.ts`; modul dermaga mendaftarkan pencarinya sendiri, jadi kode lapangan tidak mengimpor dermaga. Kamera terbang ke kontainernya, lalu kontainer itu diberi rangka kuning; kontainer palka menunjuk ke kapalnya.
- **Palka:** tertutup secara bawaan. Palka terbuka OTOMATIS bila peristiwa terakhirnya di `HATCH_MOVES` adalah OPEN (`VES_ID`, `BAY_NO`, `OPEN_CLOSE`, `MOVE_TS`). Tempat tutupnya mengikuti `LAND_SHIP_CRANE`: L di dermaga, S di atas tutup palka sebelahnya di kapal. Palka juga bisa dibuka atau ditutup dengan mengklik tutupnya. Beberapa palka boleh terbuka sekaligus; membuka palka lain tidak menutup yang sudah terbuka. Palka tidak bisa dibuka selama dek bay itu masih berisi kontainer; panel kapal menjelaskan alasannya. Saat terbuka, tutup palka diangkat lalu diletakkan di dermaga dengan arah yang sama seperti di kapal, ±3 m di belakang rel darat, di luar jalur crane. Panjangnya searah dermaga lebih pendek dari jarak antar palka, jadi tutup tidak saling menimpa walau semua palka dibuka. Saat ditutup, animasinya mundur: tutup kembali ke palka, baru isinya disembunyikan. Selain itu dinding palka tampak, dan kontainer palka dari `ITEM` tampil dengan model realistis. Logikanya di `lib/hatch.ts` (diuji). Tutup palka dan air di dalam palka dibuang lewat lubang shader (`three/holes.ts`), jadi beberapa palka bisa terbuka sekaligus tanpa kompilasi ulang.
- Klik kontainer di kapal membuka panel detail yang sama dengan kontainer lapangan (`InspectView`). Lokasinya diambil dari `ITEM.YARD_BLOCK/SLOT/ROW/TIER`, dengan aturan slot yang sama seperti lapangan; slot genap 40ft dipetakan ke slot ganjil pertamanya. Bongkaran yang belum turun ke lapangan tampil `—`.

**Jalan, gate, dan siklus truk bongkar-muat:**

- **Jalan dan gate adalah aset editor.** Saat editor terbuka, tombol `Generate terminal roads` membuat ubin jalan (straight/corner/tee/cross) dan satu gate ke tata letak: gate di sisi darat → jalan atas → jalan tegak di kiri-kanan tiap kolom blok (simpang T dengan lorong blok di badan jalan) → jalan bawah → penghubung ke kedua ujung dermaga. Ubinnya bisa digeser, diubah, atau dihapus seperti ubin lain, dan Undo menghapusnya. Editor menyimpan otomatis ke `YARD_LAYOUT` (LayoutSync), jadi tombol meminta konfirmasi dulu. Generatornya ada di `lib/roadTiles.ts` (diuji).
- **Rute truk** dihitung dari graf jalan editor (`buildRoadGraph`), jadi perubahan jalan di editor langsung dipakai. Tanpa jalan dan gate di tata letak, truk dermaga tidak muncul.
- **Dermaga satu arah, dari ujung ke ujung:** truk masuk di ujung barat, melaju di lajur bawah crane ke timur, lalu keluar di ujung timur.
- **Truk internal (ITV)** menjalankan pekerjaan crane yang belum selesai (`CORE_ASSIGNED_PLAN_CTR` aktif tanpa `PRODUCTION_OPERATOR_NEW`, digabung `ITEM`):
  - bongkar: kapal → STS → truk → blok → RTG;
  - muat: blok (`ITEM.YARD_BLOCK/SLOT`) → RTG → truk → dermaga → STS.
- **Truk luar** (gate ↔ blok) masih **simulasi**, sampai MQTT terminal tersambung.
- **Antrean** (`lib/portCycle.ts`, diuji):
  - ada jarak iring 21 m;
  - truk antre di belakang truk yang sedang dilayani;
  - satu truk per titik henti RTG/STS, yang lain menunggu di jalan lorong;
  - truk masuk bergiliran;
  - truk tidak putar balik di tempat: kalau tujuannya di belakang, truk maju ke simpang berikutnya lalu memutar lewat jalan.

**Cara laut terlihat tanpa mengubah `Ground.tsx`:** lewat urutan render (lihat
`src/dermaga/three/order.ts`).
1. Air, lambung, dan dinding dermaga digambar lebih dulu.
2. Setelah itu sebuah "tutup" tak terlihat di atas laut menulis kedalaman.
3. Tanah lapangan di atas laut lalu kalah uji kedalaman.

## Membaca database depot

Tiga tabel. `CORE_YARD_BLOCK` adalah daftar blok resmi — ukuran, nama, dan
posisinya di peta lapangan. `YARD_ROWTIER` menyimpan slot mana ditempati
kontainer mana. `CONTAINER` menyimpan detailnya, disambung lewat `CTR_KEY`.

Bentuk lapangannya beda-beda per lingkungan — dev tiga blok dengan 211
kontainer, demo empat blok (A 19x5, B 20x6, C 16x5, D 24x6 posisi, tujuh tier)
dengan 709 kontainer. Jadi tidak ada satu pun ukuran yang boleh jadi konstanta:
alas, marka lorong, nomor slot dan row, tiang lampu, dan bentang portal RTG
semuanya diturunkan dari `slots`/`rows` tiap blok. Ganti `DEPOT_DB_CONNECT_STRING`
saja sudah cukup untuk pindah lingkungan.

**Penomoran slotnya ganjil, tapi posisinya berurutan.** `YARD_SLOT` berisi
1, 3, 5, …, 2n−1 — nol baris bernomor genap. Itu konvensi bay ISO: nomor genap
disediakan untuk posisi 40ft yang membentang di antara dua yang ganjil. Jadi
`bay = (slot−1)/2`, dan jumlah posisinya persis `CORE_YARD_BLOCK.YARD_SLOT`.

**Satu kontainer 40ft punya DUA baris di `YARD_ROWTIER`**, satu per slot yang
ditempatinya. Terukur: 478 kontainer berbaris tunggal (20ft) dan 231 berbaris
ganda (40ft) — 478 + 231x2 = 940 baris untuk 709 kontainer. Tanpa dedup, tiap
40ft digambar dua kali di dua tempat; kuerinya memakai `ROW_NUMBER()` dan
mengambil baris ber-slot terkecil, karena itu pangkal bentangannya.

Kedua fakta itu awalnya salah saya baca, dan salahnya kelihatan di layar:
petak marka jadi dua kali terlalu besar, dan di antara tiap slot bernomor
muncul petak tanpa nomor dan tanpa kontainer. Penomoran dan ukuran petak
sekarang dipisah — `slotStep` di `YardBlock` hanya mengatur angka yang
ditulis (2 untuk depot, 1 untuk demo), sementara petaknya selalu satu posisi
selebar 20ft.

**Posisi blok** diambil dari kolom `X`/`Y` `CORE_YARD_BLOCK`. Satuannya tidak
tertulis di mana pun dan nilainya terlalu renggang untuk meter — di dev, jarak
A ke B 156 satuan sementara blok A cuma 14,5 m lebarnya, yang berarti lorong
140 meter. Kemungkinan besar itu koordinat peta 2D di layar TOS-nya.

Yang dipakai karena itu adalah **susunan relatifnya**, dengan skala diturunkan
dari datanya sendiri: angka terkecil yang membuat lorong tersempit selebar
`YARD.gapZ`. Di lingkungan demo hasilnya lorong 26,8 / 27,2 / 26,0 m —
**nyaris seragam**, padahal skalanya cuma satu angka untuk keempat blok. Itu
petunjuk kuat bahwa lorong aslinya memang seragam dan skala turunan (0,2631
m/satuan) mendekati satuan sebenarnya. Kalau X/Y ternyata punya satuan pasti,
yang perlu diubah cuma fungsi `layout()` di `depot.ts`.

Beberapa kolom tidak berisi apa yang namanya janjikan, dan pemetaannya
menyesuaikan itu — semuanya diperiksa dulu, bukan diasumsikan:

| yang dibutuhkan | diambil dari | kenapa |
|---|---|---|
| shipping line | `AGENT` | `CTR_OPR` kosong seluruhnya; `AGENT` terisi 100% |
| berat | `TARE` | `GROSS` kosong seluruhnya; `TARE` pun sering kosong (118 dari 778 di demo), jadi berat 0 = **tidak diketahui**, ditampilkan "—" |
| reefer | `CTR_TYPE` RE/RF/RH/RT, cadangan digit ke-3 `ISO_CODE` | `IS_REEFER` kosong di semua lingkungan. Digit ISO saja cuma menangkap 27 dari 238 reefer di produksi — sisanya ber-ISO gaya lain (`40HC`) tapi `CTR_TYPE`-nya jelas RH/RF |
| tank | `CTR_TYPE = 'TK'` | 4 unit di lapangan |
| rusak | `IS_DAMAGE = 'Y'` | — |

Yang perlu diketahui: **86 dari 211** kontainer itu `HIST_YN = 'Y'`. Slot-nya
masih tercatat terisi, jadi semuanya ikut digambar — tapi kalau di sistem kamu
`HIST_YN = 'Y'` berarti kontainernya sudah keluar, tambahkan filternya di
`CONTAINER_SQL`. Dan tiga slot terisi menyebut `CONTAINER_KEY` yang barisnya
sudah tidak ada; join-nya inner, jadi ketiganya tidak digambar.

Ukuran 45ft (2 unit) digambar sebagai 40ft — selisih 0,9 m, jauh lebih kecil
daripada menaruhnya di slot yang salah. Kolom `TRUCK_LANE` (`'L'` untuk
ketiga blok) belum dipakai: lajur layanan masih selalu digambar di sisi +Z,
karena arti "L" terhadap blok berorientasi `HORZ_VERT = 'H'` belum jelas.
→ [depot.ts](src/lib/depot.ts)

## Angka yang terukur

Preset kepadatan **Normal**, seluruh lapangan terlihat dari jauh (semua blok
pada LOD jauh):

| | |
|---|---|
| Kontainer di lapangan | **12.480** (30 blok, 19.128 TEU) |
| Komposisi | 11.937 GP box · **543 tank** (4,4%) |
| Draw call kontainer | **90** — 30 blok x 3 kelompok (GP 20ft, GP 40ft, tank) |
| Draw call marka lajur | **1** — 30 lorong, satu tekstur di-instance |
| Triangle | ±4,0 juta |
| Draw call saat filter aktif | **tidak berubah** — filter hanya menulis ulang warna |

Preset **Stress** menaikkan isi ke 18.888 kontainer (29.355 TEU) tanpa menambah
draw call sama sekali.

Begitu kamera turun mendekat, empat blok terdekat naik ke model GLB penuh. Tiap
blok detail menukar 3 draw call dengan 9 (GP 2 + GP 2 + tank 5, sudah digabung
per material); blok terpadat pada preset Normal jadi 6,0 juta triangle, empat
blok 23,8 juta. Anggaran empat blok itulah yang menahan biayanya — bukan ambang
jaraknya; lihat keputusan nomor 2.

Sebagai pembanding, pendekatan naif — satu `mesh` per kontainer dari model
`.glb` — menghasilkan **12.480 draw call**, dan dengan aset GLB yang dipakai di
sini (8.379 triangle per GP, 78.630 per tank) berarti **±143 juta triangle**
untuk satu frame.

> Catatan jujur: hitungan kontainer, TEU, komposisi, dan draw call di atas
> diturunkan langsung dari payload `/api/yard` dan jumlah kelompok mesh, jadi
> pasti. FPS harus diperiksa di mesin dan GPU kamu sendiri — panel kanan atas
> membaca `renderer.info` secara langsung.

## Enam keputusan yang membuatnya lancar

**1. `InstancedMesh`, dipecah per blok.**
Satu geometry + satu material + N matriks = satu draw call, mau 100 atau 100.000
kontainer. Dipecah per blok (bukan satu mesh raksasa) supaya blok di luar layar
ikut kena frustum culling. 30 blok x 2 ukuran = 60 draw call untuk seluruh
lapangan.
→ [YardContainers.tsx](src/components/three/YardContainers.tsx)

**2. Dua level detail, dengan anggaran blok — bukan sekadar ambang jarak.**
Dari ketinggian lapangan kontainer tidak bisa dibedakan dari kotak, jadi blok
yang jauh memakai geometri prosedural: `BoxGeometry` bersegmen rendah yang
vertex dindingnya digeser jadi corrugated (324 triangle), dan untuk tank sebuah
barel silinder di dalam rangka ISO (200 triangle). Blok terdekat memakai aset
GLB penuh — 8.379 triangle per GP, 78.630 per tank.

Ambang jarak saja tidak cukup, dan ini pelajaran yang mahal: blok panjangnya
256 m sementara barisnya cuma berjarak 43 m, jadi kamera setinggi 30 m di
tengah lapangan punya hampir seluruh 30 blok dalam radius 240 m — tepat 143
juta triangle yang mau dihindari. Yang mengunci biayanya adalah anggaran
**empat blok terdekat**, apa pun posisi kameranya, plus histeresis satu
peringkat supaya blok yang jaraknya nyaris sama tidak berkedip saat diorbit.

Anggaran itu harus disetel ulang tiap kali aset GP diganti, dan itu bagian yang
paling gampang terlupa: sempat dipakai aset GP 32.456 triangle, yang memaksa
angkanya turun ke dua blok.

Pertukarannya hanya membalik flag `visible` pada dua group yang matriks
instance-nya sama-sama sudah ditulis — bukan mengganti `geometry`, yang akan
memaksa `InstancedMesh` dibuat ulang dan seluruh buffer di-upload lagi persis
saat kamera sedang bergerak. Base color GLB-nya diubah jadi peta detail abu-abu
saat load supaya karat dan panelnya tetap terlihat sementara hue-nya tetap
ditentukan mode pewarnaan lewat `instanceColor`; normalisasinya dilakukan di
ruang linear, karena di ruang sRGB map yang tampak terang ternyata cuma 0,55
linear dan LOD dekat akan berkedip lebih gelap saat bertukar. Seluruhnya bisa
dimatikan lewat toggle "Model kontainer detail".
→ [geometry.ts](src/lib/geometry.ts),
[containerModel.ts](src/lib/containerModel.ts),
[lodRegistry.ts](src/components/three/lodRegistry.ts)

**2b. Aset berat diolah sekali, di luar browser.**
Tidak ada aset kontainer siap pakai yang cukup ringan untuk 12.000 instance,
jadi keduanya diolah lebih dulu oleh dua skrip di [scripts/](scripts/).

**Reefer — dipakai apa adanya.** Asetnya 3,6 KB dan cuma 144 triangle, jadi
tidak perlu diolah sama sekali. Yang perlu ditangani justru apa yang TIDAK ada
di dalamnya: tanpa material, tanpa UV, dan **tanpa atribut normal** — glTF
mewajibkan klien menghitung normal datar sendiri, dan GLTFLoader menanganinya
dengan menyalakan `flatShading` di material. Flag itu harus ikut disalin ke
material yang dibangun ulang; tanpa itu permukaannya hitam. Sumbunya juga
Z-up, beda dari dua aset lain yang memanjang pada Z, jadi rotasi orientasi
sekarang bagian dari spec tiap aset, bukan satu konstanta bersama.

Varian 40ft-nya tidak boleh dibuat dengan skala biasa: unit pendingin reefer
ukurannya sama di 20ft maupun 40ft, jadi meregangkan seluruh geometri akan
melebarkannya dua kali lipat. `rigidEnd` di spec menandai bagian ujung yang
digeser utuh; hanya badannya yang meregang (2,112x, bukan 2,012x).

**Truk — kepala GLB, chassis prosedural.** Asetnya cuma traktor Volvo FH16
tanpa chassis sama sekali: 783.090 triangle dan 33 MB. Dugaan pertama saya
salah — bukan interior kabin yang jadi beban, melainkan bodi luar (92% ada di
empat material: `plastick__dark`, `truck_paint_cab`, `cromiun`,
`plastick_gray`). Yang menahan penyederhanaan adalah vertex terpecah,
V/T = 0,95; setelah posisi yang sama digabung V/T jadi 0,54 dan sisanya
lancar. Kedua teksturnya dibuang karena cuma menutupi 8% triangle dan justru
itu yang menghalangi weld. **33 MB -> 0,72 MB, 33.418 triangle.**

Chassis-nya dibangun prosedural (456 triangle) pada KOORDINAT YANG SAMA dengan
traktor setelah diorientasi, jadi keduanya dipasang sebagai dua instanced mesh
dengan matriks identik dan selalu menyatu — tidak ada offset yang perlu
disimpan di mana pun. Angkanya diukur dari asetnya, bukan dikira-kira: rangka
traktor datar setinggi 1,11 m dari X -0,86 sampai +0,91, dan itu dudukan fifth
wheel. Dek chassis di 1,45 m menyisakan 8 cm di atas rangka, kontainer 40ft-nya
berjarak 0,20 m dari kabin, dan total rig 15,4 m.
→ [geometry.ts](src/lib/geometry.ts), [Equipment.tsx](src/components/three/Equipment.tsx)

**Tank — buang mesh kecilnya.** Aslinya 289.084 triangle, sebagian besar baut
dan gagang katup belasan sentimeter: satu mesh saja 22.842 triangle di dalam
kotak 11x14x7 cm, sementara barel tank yang sebenarnya (2,3 x 2,3 x 5,8 m)
cuma 6.160. Membuang tiap mesh berdiagonal di bawah 1 m menyisakan 78.630
triangle dengan siluet utuh. File-nya sekaligus dipadatkan per accessor —
aslinya 103 accessor menumpang tiga bufferView raksasa, jadi membuang mesh
saja tidak mengurangi satu byte pun — plus indeks diturunkan ke 16-bit.
9,74 MB -> 2,27 MB.

**GP — buang yang tidak pernah dibaca.** Aset GP-nya sendiri sudah ringan
(8.379 triangle), jadi geometrinya tidak disentuh sama sekali. Yang dibuang
cuma muatan mati: tekstur metallicRoughness dan occlusion (2,2 MB) yang tidak
pernah dibaca `MeshPhongMaterial`, plus atribut TANGENT dan dua set UV
cadangan yang toh dihapus lagi oleh renderer saat load. 7,9 MB -> 5,0 MB
dengan geometri dan UV persis sama.

`--weld=false` di situ WAJIB, dan ini jebakan yang mahal. Weld menggabungkan
vertex berposisi sama — padahal jahitan UV ada justru karena satu posisi punya
dua koordinat tekstur, dan weld cuma menyimpan salah satunya. Untuk aset ini
weld memampatkan 9.812 vertex jadi 5.994 tanpa mengubah jumlah triangle sedikit
pun, jadi tidak ada satu angka pun di ringkasan skrip yang terlihat aneh —
tapi teksturnya sudah robek di setiap jahitan.

```bash
node scripts/prune-glb.mjs tank_container.glb public/models/tank_container.glb   --min-diagonal=1.0 --length=6.06

node scripts/decimate-glb.mjs shipping_container.glb public/models/shipping_container.glb   --triangles=0 --weld=false --textures=baseColor,normal   --attributes=POSITION,NORMAL,TEXCOORD_0
```
→ [prune-glb.mjs](scripts/prune-glb.mjs),
[decimate-glb.mjs](scripts/decimate-glb.mjs),
[lib/glb.mjs](scripts/lib/glb.mjs)

**3. Buffer matriks dan buffer warna dipisah.**
Posisi kontainer ditulis **sekali** lalu ditandai `StaticDrawUsage`. Ganti mode
pewarnaan, filter, atau seleksi hanya menyentuh `instanceColor` — buffer yang
jauh lebih kecil. Karena itu memfilter 12.000 kontainer terasa instan.
→ [instances.ts](src/lib/instances.ts)

**4. `frameloop="demand"`.**
Ini aplikasi operasional, bukan game: layar diam sebagian besar waktu. Frame
hanya dirender saat ada yang berubah. Karena itu panel FPS menampilkan `idle`
ketika kamera tidak digerakkan — itu perilaku yang benar, bukan bug.
→ [YardScene.tsx](src/components/YardScene.tsx)

**5. Picking manual, hanya saat klik.**
Begitu sebuah objek punya event handler R3F, R3F ikut me-raycast objek itu pada
**setiap** `pointermove` untuk mengurus hover — dan `InstancedMesh.raycast`
menguji seluruh instance satu per satu. Menggerakkan mouse saja sudah cukup
membuat patah. Jadi raycast dilakukan sendiri, sekali, pada `pointerup`.
→ [Picking.tsx](src/components/three/Picking.tsx),
[pickRegistry.ts](src/components/three/pickRegistry.ts)

**6. Label dibatasi keras.**
Membuat label untuk semua kontainer adalah cara tercepat membunuh halaman ini —
20.000 elemen DOM jauh lebih berat daripada 20.000 kotak di GPU. Nomor kontainer
hanya muncul saat kamera dalam radius 85 m, maksimal 24 buah. Nomor blok memakai
trik lain: semua teks dilukis ke satu atlas canvas dan seluruh quad-nya digabung
jadi satu geometry — 1 draw call untuk 30 label.
→ [NearbyLabels.tsx](src/components/three/NearbyLabels.tsx),
[BlockLabels.tsx](src/components/three/BlockLabels.tsx)

Tambahan kecil yang ikut menentukan: `dpr` dibatasi `[1, 1.5]`, hanya dua lampu
(tiang lampu di lapangan murni geometri, bukan light), bayangan mati secara
default, dan seluruh alat berat (RTG, truk, tiang) digabung jadi satu geometry
lalu di-instance — 1 draw call per jenis, bukan ratusan. RTG-nya 632 triangle
per unit dan butuh dua draw call, bukan satu: spreader oranye harus jadi mesh
sendiri karena satu `InstancedMesh` cuma bisa punya satu material.

## Isi proyek

```
src/
  app/
    api/yard/route.ts     sumber data — titik sambung ke TOS
    page.tsx              scene + HUD
  components/
    YardScene.tsx         Canvas R3F, setelan renderer
    SceneLoader.tsx       dynamic import (WebGL tidak boleh SSR)
    three/
      YardContainers.tsx  <- inti: InstancedMesh per blok
      Ground.tsx          aspal + marka slot (instanced)
      Equipment.tsx       RTG + spreader, truk, tiang lampu (merged + instanced)
      BlockLabels.tsx     atlas teks: kode blok + nomor slot & row, 1 draw call
      NearbyLabels.tsx    LOD label nomor kontainer
      lodRegistry.ts      anggaran + pergantian LOD per blok
      Picking.tsx         raycast manual saat klik
      Selection.tsx       kotak sorot + tiang penanda
      CameraRig.tsx       OrbitControls + animasi terbang ke kontainer
      PerfProbe.tsx       pembaca renderer.info
    hud/                  panel statistik, filter, pencarian, detail
  lib/
    constants.ts          dimensi lapangan (semua dalam meter)
    yard.ts               rumus tata letak blok/bay/row/tier + generator
    geometry.ts           geometri kontainer (LOD jauh), RTG, truk, tekstur marka
    containerModel.ts     pembaca aset GLB kontainer & tank (LOD dekat)
    depot.ts              koneksi Oracle + pemetaan ke YardData
    instances.ts          penulis buffer matriks & warna
    iso6346.ts            check digit nomor kontainer
    palette.ts            warna per line / status / ukuran / tier
  store/useYard.ts        state global (zustand)
scripts/
  lib/glb.mjs             baca/tulis GLB, dipakai kedua skrip di bawah
  prune-glb.mjs           buang mesh kecil dari GLB
  decimate-glb.mjs        sederhanakan mesh + kecilkan tekstur
public/models/
  shipping_container.glb  aset GP hasil olahan, 5,0 MB, dimuat lazy
  reefer_container.glb    aset reefer, 0,3 MB
  truck_tractor.glb       kepala traktor hasil olahan, 0,7 MB
  tank_container.glb      aset tank hasil olahan, 2,3 MB
```

Kedua skrip dijalankan manual saat aset diganti, bukan bagian dari `npm run
build` — hasilnya di-commit apa adanya.

## Tata letak lapangan

Semua ukuran dalam meter, 1 unit three.js = 1 meter. Rumus posisi ada di satu
tempat saja — `containerPosition()` di [yard.ts](src/lib/yard.ts) — dipakai
bersama oleh renderer, penanda seleksi, dan kamera.

- 30 blok (3 kolom x 10 baris), lapangan 816 x 408 m
- Per blok: 40 slot TEU x 6 row x 5 tier
- Lorong 26 m antar baris blok berisi lajur layanan truk di bawah kantilever
  RTG, dua rel RTG, dan jalan dua arah — semuanya satu tekstur yang di-repeat
- Nomor slot dicat di lajur layanan sisi +Z blok — pita selebar 4,2 m, sisi
  yang dilihat sopir truk saat mengantre. Penomorannya ganjil 1, 3, 5, …
  mengikuti konvensi ISO sekaligus `YARD_SLOT` di database
- Portal RTG bersih dari tanah sampai girder: apa pun yang membentang di atas
  blok pada ketinggian sedang akan menembus tumpukan tier 5 (puncaknya 13,07 m),
  dan spreader digantung di 14,6 m supaya tetap bebas di bay mana pun
- Kontainer 20ft menempati 1 slot, 40ft menempati 2 slot berurutan
- ISO tank hanya ada dalam 20ft dan tidak ditumpuk lebih dari 3 tinggi
- Satu tumpukan selalu berisi kontainer berukuran sama, seperti di lapangan asli
- Nomor kontainer memakai check digit ISO 6346 yang valid

Ubah `YARD` di [constants.ts](src/lib/constants.ts) untuk menyesuaikan bentuk
lapangan dengan terminal yang sebenarnya.

### Mengunci slot

Di editor ("Sunting lapangan"), kontainer disembunyikan dan tiap blok digambar
sebagai kisi sel slot × row × tier — yang terlihat wadahnya, bukan isinya. Sel
abu-abu berarti sudah berisi kontainer. Tombol **Kunci slot** (di palet bawah
atau panel kanan) lalu mengubah klik pada sel menjadi kunci:

- klik sel bebas → slot itu dikunci **dari tier tersebut sampai tier teratas**
  (tumpukan tidak bisa melompati lubang, jadi mengunci slot 1 tier 1 berarti
  seluruh kolom slot 1 tertutup);
- klik sel merah → seluruh kolomnya dibuka lagi;
- "buka semua" di panel membuka satu blok sekaligus.

Di lapangan **database**, mengunci = **menghapus baris YARD_ROWTIER** sel itu
sampai tier teratas, dan membuka = **menyisipkannya kembali** (SITE_ID, STATUS,
PCH disalin dari baris tetangga; ID baru dari `SEQ_ID`). Menu stack/unstack
TOS memilih tempat dari tabel itu, jadi slot yang barisnya hilang tidak bisa
ditumpuki — tanpa perubahan apa pun di TOS. Hanya baris kosong yang dihapus:
kunci ditolak kalau di tier itu atau di atasnya masih ada kontainer, termasuk
40ft dari slot sebelahnya. Sebaliknya, aplikasi ini membaca kunci dari baris
yang hilang, jadi baris yang dihapus lewat jalur lain juga tampil terkunci.
Endpointnya `POST /api/yard/slots`, lewat saklar `DEPOT_DB_WRITE`. Di lapangan
**demo**, yang tidak punya tabel, kunci disimpan di YARD_LAYOUT.

Animasi truk ikut menghormatinya: bongkar (receiving) yang tujuannya slot
terkunci ditolak sebelum truk berangkat, dengan alasannya di panel lalu lintas.

Slot terkunci dikeluarkan dari kapasitas: okupansi
di bar atas, papan kapasitas tiap blok (🔒 n), dan "sisa box" ikut turun. Di
luar editor sel terkunci tetap tampak sebagai kotak merah redup. Logikanya di
[slots.ts](src/lib/slots.ts) dan diuji di `tests/slots.test.ts`.

### Mengubah ukuran blok

Mengetik slot/row/tier di panel properti hanya mengubah tampilan. Begitu
angkanya berbeda dari database, dua tombol muncul di bawahnya:

- **Geser yang terdampak** — blok tumbuh dari sudut asalnya (+slot ke ujung,
  +row ke sisi), jadi semua jalan, alat, dan blok lain yang pusatnya berada di
  luar tepi lama pada arah itu didorong sejauh pertumbuhannya. Yang bergeser
  tetap saling tersambung karena bergeser bersama; jalan sejajar yang
  melintasi tepi lama disambung dengan ubin lurus sepanjang celahnya. Tidak
  dilakukan otomatis — labelnya menyebut berapa jalan/alat/blok yang akan
  pindah — karena blok lain yang bergeser posisinya tersimpan ke
  CORE_YARD_BLOCK. Logikanya di [shift.ts](src/lib/shift.ts).
- **Simpan ukuran ke database** — CORE_YARD_BLOCK diperbarui, baris
  YARD_ROWTIER di luar ukuran baru dihapus (hanya yang kosong; mengecilkan
  ditolak kalau ada kontainer di luar ukuran baru), dan baris untuk daerah
  baru disisipkan. Slot yang sedang dikunci tidak ikut terbuka. Endpointnya
  `POST /api/yard/block/resize`.

Urutan yang disarankan: ubah angka → geser terdampak → simpan ukuran.

### Pemeriksaan tata letak

Bagian **Pemeriksaan** di panel editor mendaftar yang perlu dibetulkan: blok
bertindihan, ubin jalan tertimpa blok, alat di dalam blok, gate yang tidak
menempel jalan, belum ada gate masuk/keluar, dan blok yang tidak tersambung
jalan ke gate. Klik satu baris untuk menerbangkan kamera ke lokasinya. Aturannya
di [validate.ts](src/lib/validate.ts), diuji di `tests/validate.test.ts`.

### Jalan berdiri sendiri

Blok yang dibuat sekarang **tidak lagi membawa jalan**: yang ikut hanya lajur
layanan dan rel RTG (8,2 m pertama dari tepi blok). Jalan dua arah adalah ubin
terpisah yang ditaruh atau disambung sendiri — ubin yang ditaruh di samping
blok seperti itu otomatis menjepret ke garis lorongnya. Truk bisa berhenti di
bay yang dilalui ubin jalan; bagian lorong tanpa ubin tidak terjangkau, dan
panel Pemeriksaan melaporkannya.

Blok lama tetap membawa jalannya supaya tata letak yang ada tidak berubah. Di
properti blok, **Ganti dengan ubin jalan** melepasnya: jalannya diganti ubin
lurus di garis yang sama, potongan terakhir dipendekkan, sehingga sambungan
yang sudah ada tetap utuh (`ownRoad` di tata letak, lihat
[roadGraph.ts](src/lib/roadGraph.ts) dan `tests/standaloneRoad.test.ts`).

### Sambung jalan otomatis

Tombol **Sambung jalan** di palet editor: klik titik awal, lalu titik akhir
(aspal kosong atau jalan yang sudah ada). Jalurnya dicari dengan A* di kisi
ubin 24 m — belok diberi biaya supaya lurus dan rapi, petak yang aspalnya akan
menimpa blok dilewati, dan jalan lama murah dilalui sehingga jalan baru lebih
suka bergabung daripada sejajar. Bentuk tiap ubin diturunkan dari tetangganya
(lurus, belokan, pertigaan, perempatan); ubin lama yang dilalui ditingkatkan,
tidak ditimpa. Satu kali sambung = satu langkah Batalkan
([connect.ts](src/lib/connect.ts), `tests/connect.test.ts`).

## Kontainer realistis (Maersk)

Saat kamera dekat, kontainer GP memakai duplikat realistis berlivery Maersk
yang dibangun di browser ([realisticContainer.ts](src/lib/realisticContainer.ts)).
Aset GLB lama tidak diubah dan tetap bisa dipilih.

- **Halus**: tikungan gelombang dinding dibulatkan dan normalnya halus, panel
  diberi penyok tipis, dan rangkanya dari balok bersudut tumpul.
- **Pintu**: panel tekan horizontal, karet hitam keliling, 4 batang kunci
  dengan cam keeper, gagang, kotak segel, dan engsel blade.
- **Livery**: badan abu-abu, logo bintang dalam kotak teal, dan MAERSK hitam.
  Ada juga kode MSKU dengan check digit ISO 6346, tabel berat, stiker bahaya,
  dan plat CSC.
- **Ukuran**: dua tingkat detail (`Quality`). Di lapangan (InstancedMesh)
  sekitar 3.400 segitiga untuk 20ft dan 3.800 untuk 40ft, berindeks; di jendela
  detail 5.300 dengan tikungan gelombang dibulatkan, penyok halus, dan normal
  map kulit jeruk. Tanpa unduhan berkas.
- **Marka dicampur ke cat** di shader, bukan lapisan kedua, jadi tidak ada garis
  putih atau takik di lipatan gelombang. Logo dan tulisan diperkecil otomatis
  supaya selalu muat, termasuk di kontainer 20ft.

### Kinerja di GPU terintegrasi

Diukur di Intel Iris Plus, 743 kontainer detail, kamera berputar 40 m dari
blok: semula 82–90 ms per frame (10–12 fps), kini ±25 ms — setara aset GLB
lama (±23 ms). Yang terbukti dari pengukuran (resolusi seperempat tidak
mengubah waktu frame, jadi biayanya per segitiga, bukan per piksel):

- Geometri dilas menjadi berindeks (`mergeVertices`), balok rangka 108 → 44
  segitiga, dan tingkat `yard` tanpa pembulatan gelombang/penyok/normal map.
  Jumlah segitiga per frame turun 5,2 juta → 2,4 juta.
- Loop nomor kontainer di shader hanya dijalankan di dalam dua kotak pembatas
  zona nomor; zonanya dibakar sebagai konstanta GLSL (satu program per atlas).
- Anisotropi tekstur 4 (bukan 8/16), normal map (1 sampel) menggantikan bump
  map (3 sampel) di jendela detail.

Zoom tepat setelah refresh (diukur 3 dtk setelah lapangan tampil): semula
long task terpanjang 1,6–2,5 dtk dan TBT 6–7,5 dtk, kini ≤76 ms dan TBT
0–50 ms. Yang dibetulkan:

- Shader level dekat dikompilasi di latar belakang (`compileAsync`) saat
  modelnya selesai dibangun. Blok baru naik ke level detail setelah shadernya
  siap; sebelumnya kompilasi terjadi saat level dekat pertama kali tampak.
- `checkShaderErrors` dimatikan: di Chrome Windows (ANGLE/D3D11)
  `getProgramInfoLog` memblokir ±1–2 dtk saat program pertama dipakai.
  Tambahkan `?shaderdebug` di URL untuk menyalakannya lagi saat menyunting
  shader.
- `ContainerStack` di-memo, jadi satu model livery yang selesai dibangun tidak
  lagi merender ulang seluruh lapangan.
- Kualitas adaptif tidak mengubah dpr selama model atau shader masih
  disiapkan (`isWarming`). Mengubah ukuran kanvas di masa itu memblokir
  0,3–4,3 dtk.

Macet di sisi GPU (main thread bebas, jadi tidak terlihat sebagai long task —
ukur dengan jeda antar-frame sambil menggerakkan satu elemen tiap frame). Saat
zoom pertama, jeda frame terpanjang semula 6,7–13 dtk (±25 dtk total), kini
≤0,22 dtk:

- Tekstur atlas livery diunggah pada setengah resolusi kanvasnya
  (`MARKS_TEX_SCALE`): semula ±100 atlas 4–5 juta piksel naik bersamaan, 525
  juta piksel dalam satu zoom. Nomor kontainer tetap tajam (digambar shader).
- Tekstur level dekat diunggah satu per satu di waktu tenang (`idleTask`,
  `warmTextures`) sebelum blok boleh naik ke detail.
- Pembangunan model dan unggahan itu ditunda selama ada input kamera
  (scroll/drag), dan pemberitahuan render ulang digabung tiap 400 ms.
- Kenaikan ke level dekat dicicil 16 kelompok per frame (`PROMOTE_PER_FRAME`).

Logo tampil setelah refresh: semula bertahap ±17 dtk sejak data siap (satu
model per giliran idle, giliran idle jarang datang saat lapangan merender —
68 model berisi ±1,9 dtk kerja saja). Kini model dibangun dalam giliran ±32 ms,
blok terdekat ke kamera lebih dulu (`blockPriority`), tekstur diunggah satu
per frame; sebagian besar logo tampil ±2–5 dtk sejak data siap. Selama kamera
digerakkan seluruh rantai pemanasan berhenti (model, render ulang, mulainya
kompilasi shader, unggah tekstur, kenaikan blok ke detail — `inputActive`,
`whenQuiet`). Dicoba lalu dibatalkan: batas tunggu kompilasi 1,5 dtk dan 3
tekstur per frame — keduanya memunculkan kembali jeda GPU 1,6–4,2 dtk saat zoom.

Saat pewarnaan nyala, cat badan mengikuti line/status dan marka tetap
terbaca. Matikan **Kontainer realistis** di Opsi tampilan untuk kembali ke
aset lama.

### Nomor kontainer asli di badan

Kontainer GP dan reefer realistis menampilkan nomor aslinya dari data. Nomor
ditulis di dinding samping, di pintu, dan di muka mesin reefer, misalnya
KKLU 239097 [8], beserta kode ISO-nya.

- **Per instance**: nomor dan kode ISO dikodekan ke dua atribut instance.
  Shader cat menggambar hurufnya dari satu atlas huruf, jadi ribuan nomor
  berbeda tetap satu draw call ([containerCode.ts](src/lib/containerCode.ts)).
- **Kode ISO**: diambil dari isoCode data bila valid. Kalau tidak, ditebak
  dari ukuran dan status reefer, misalnya 22G1, 42G1, 22R1, atau 45R1.
- **Nomor kotor dirapikan**: huruf kecil dijadikan kapital, spasi dan tanda
  baca dibuang, dan nomor yang terlalu pendek diberi spasi.

### Master livery per pemilik kontainer (SOP)

Skrip: [scripts/sql/yard_livery.sql](scripts/sql/yard_livery.sql). Skrip ini
membuat `YARD_LIVERY` (tampilan) dan `YARD_LIVERY_MAP` (aturan pencocokan),
plus data awal untuk aset yang sudah ada.

Aplikasi membaca master lewat `/api/yard/livery` saat halaman dimuat. Kalau
tabel tidak terbaca, misalnya di sumber demo, aplikasi memakai set bawaan
yang isinya sama dengan data awal ([livery.ts](src/lib/livery.ts)).

- **Lapangan**: kontainer realistis dikelompokkan per livery. Tiap livery
  punya cat badan, teks merek, warna tulisan, dan logo sendiri, dan nomor
  kontainer ditulis dengan warna tulisan livery itu.
- **Logo berkas** dari `public/liveries/` digambar setelah termuat. Formatnya
  PNG, WebP, atau SVG yang punya width/height. Pinggiran transparan dipangkas
  otomatis.
- **Logo yang sudah memuat tulisan merek** (Maersk, Meratus, ONE): kosongkan
  `BRAND_TEXT`, supaya logo mendapat ruang selebar dinding dan tulisannya
  tidak dobel.
- **Papan latar otomatis**: bila kontras logo dan cat badan di bawah 2,
  misalnya ONE magenta di badan magenta, logo diberi papan putih atau gelap.
- **Latar logo dihapus otomatis** untuk berkas tanpa transparansi, misalnya
  JPG atau PNG berlatar putih. Isian putih di dalam logo tetap utuh.
- **Daftar merek bawaan** ada di [livery-seed.json](src/lib/livery-seed.json):
  merek, warna badan, warna tulisan, berkas logo, skala, dan prefix. Berkas
  ini dibaca dua tempat. `node scripts/seed-livery-logos.mjs` mengisi master
  Oracle dari sini, dan aman dijalankan ulang. Set cadangan di aplikasi juga
  dibangun dari sini, jadi keduanya tidak bisa berbeda.
- **Isi saat ini**: Maersk, Meratus, MSC, ONE, CMA CGM, COSCO, Evergreen,
  Hapag-Lloyd, HMM, Wan Hai, KMTC, OOCL, PIL, RCL, Yang Ming, SPIL, Tanto,
  Temas, Samudera (SIKU), Triton, SITC (SITU), dan Textainer (AMFU, TEMU,
  TEXU, TGHU, XINU). Temas belum punya prefix.
- **Temas** (`TEMAS_GP`): badan merah marun, bendera berkibar merah-putih-biru
  berlambang + "TEMAS LINE" putih miring + alamat web (`temas-line`).
- **Textainer** (`TEX_GP` untuk GP & open top, `TEX_REEFER` badan putih):
  "t e x" huruf kecil serif bersusun tegak dekat ujung kiri (`tex-vertical`),
  dan "tex" mendatar di daun pintu kiri atas (`DOOR_LOGO`).
- **Eagletainer** (`EAGLE_TANK`, ISO tank, prefix EOLU): tabung putih, rangka
  biru terang (`TANK_FRAME` — warna rangka per livery tank), "EAGLETAINER" biru
  tebal di tengah tabung, dan atap tank CIMC (`TANK_TOP: 'cimc'`): dua jalur
  pijakan aluminium bertekstur, grating di kedua ujung lajur tengah, dua kotak
  manhole cekung bertutup bundar berbaut, dan palang rangka melintang.
- **E-Way Alliance** (`EWAY_TANK`, ISO tank, prefix EIAU): model yang sama
  dengan Eagletainer (atap CIMC), tabung krem `#EEEADC`, rangka biru sedikit
  lebih gelap `#2560B8`, logo "iTM" di tengah tabung — bola dari pita biru
  melengkung (terang ke gelap, terbuka ke kanan) + huruf "iTM" biru tua
  (`TANK_BRAND: 'itm'`, `drawItmLogo`). Terdaftar di master depo dan terminal.
- **Raffles Lease** (`RAFFLES_TANK`, ISO tank, prefix RLTU): tabung putih,
  rangka kuning `#F2C318`, logo lingkaran merah "rL" + "RAFFLES" putih di
  badan kiri atas dan di tengah kepala tank kedua ujung (`TANK_BRAND:
  'raffles'`, `drawRafflesLogo`). Terdaftar di master depo dan terminal.
  Sejak ini kepala tank -X memakai marka yang sama dengan +X (dicerminkan),
  jadi semua tank bernomor & bermerek di kedua ujung.
- **Falcon Lease** (`FALCON_TANK`, ISO tank, prefix FLNU): tabung abu terang,
  rangka biru tua `#1F2B57`, burung falcon (badan biru tua, sayap oranye) +
  "falcon" biru tua + "lease" oranye + "A Sasser Family Company" di badan kiri
  (blok teks kiri bawah dihilangkan), logo kecil di tengah-bawah kedua kepala
  (`TANK_BRAND: 'falcon'`, `drawFalconLogo`). Terdaftar di master depo dan terminal.
- **Hamburg Süd** (`HAMBURGSUD_GP`, prefix SUDU): badan merah-oranye
  `#C9472B`, "HAMBURG" + bendera berkibar putih bermotif diagonal + "SÜD"
  putih humanis direnggangkan mendatar di tengah dinding (`hamburg-sud`),
  bendera yang sama di daun pintu kiri atas (`DOOR_FLAG: 'hsd'`). Terdaftar di
  master depo dan terminal.
- **Menambah merek tanpa menimpa master**: `node scripts/seed-livery-codes.mjs
  KODE…` hanya menulis livery yang disebut beserta aturan prefixnya. Untuk
  database lain tambahkan `--env <berkas>`, mis. `--env .env.terminal.local`.
- **SITC** (`SITC_GP`): badan biru, "SITC" putih tebal miring bergaris tepi
  biru tua di tengah (`sitc-center`).
- **Samudera** (`SAMUDERA_GP`, juga reefer): badan kuning, bendera merah-putih
  berhuruf S hitam + "SAMUDERA" serif hitam (`samudera-flag`), digambar di kode
  karena penghapus latar putih ikut menghapus garis putih bendera di berkasnya.
- **Triton** (lessor, `TRITON_GP`): badan cokelat karat, "TRITON" putih slab
  serif bersusun tegak dekat ujung kiri — digambar di kode (`triton-vertical`),
  tanpa berkas logo. Prefix TCKU, TCNU, TTNU (jenis GP). TTNU dulu dinonaktifkan
  karena salah dipetakan ke Tanto. `node scripts/seed-livery-codes.mjs TRITON_GP`
  menambahkan Triton saja ke master tanpa menimpa livery lain.
- **Open top** (kode ISO berkelompok U — 22U1, 42U1, … — atau jenis OT,
  `isOpenTop`): model GP yang sama dengan livery mereknya, tapi atap bajanya
  diganti terpal PVC biru di atas busur melintang, rok terpal menutupi rel atas
  di keempat sisi, dan deretan mata ayam logam. Berlaku di lapangan, jendela
  detail, dan kontainer yang sedang diangkat alat.
- **Pewarnaan mati**: kontainer di kejauhan memakai warna badan livery-nya,
  jadi warnanya tidak berganti saat kamera mendekat.
- **Perubahan master** terbaca setelah halaman dimuat ulang.

Kunci pencocokan adalah prefix nomor kontainer, yaitu kode pemilik ISO 6346.
Agen hanya cadangan, karena agen bukan pemilik kontainer. Urutan pencarian:
prefix dan jenis, prefix ANY, agen dan jenis, agen ANY, lalu DEFAULT.

**Pemasangan, sekali per lingkungan:**

1. DBA menjalankan skrip di **dev** dulu, lalu cek kedua tabel dan data awal.
2. Setelah disetujui, jalankan di **produksi** dengan skema yang sama.

**Menambah merek baru:**

1. Jalankan query 4b di skrip untuk melihat prefix yang belum punya aturan,
   urut dari yang paling banyak.
2. Status **NOMOR SALAH** artinya nomor kontainernya salah input. Perbaiki di
   data depot dan jangan didaftarkan di master.
3. Pastikan pemilik prefix dari registri BIC (bic-code.org), bukan dari kode
   agen.
4. Siapkan logo resmi: PNG latar transparan, sisi panjang ±1024 px. Simpan di
   `public/liveries/` dengan nama huruf kecil, misalnya `one.png`.
5. Isi `YARD_LIVERY`: kode, merek, model, warna badan, warna tulisan, teks
   merek, berkas logo, dan nama admin di `CRT_BY`.
6. Isi `YARD_LIVERY_MAP` dengan satu baris per prefix. Pakai jenis `ANY`
   kecuali reefer merek itu berbeda tampilan. Prioritas 10.
7. `COMMIT`, muat ulang aplikasi, lalu cek satu kontainer berprefix itu dari
   dekat.

**Perubahan dan penghapusan:**

- **Ubah warna atau logo** dengan `UPDATE` baris `YARD_LIVERY`, sambil
  mengisi `UPD_TS`/`UPD_BY`.
- **Jangan `DELETE`.** Isi `ACTIVE_FLAG = 'N'` (query 4d), supaya riwayat
  siapa mengubah apa tetap ada.
- **Prefix pindah pemilik** (merger, misalnya Hamburg Süd ke Maersk):
  nonaktifkan aturan lama, lalu tambah aturan baru.
- **Cadangan DEFAULT** wajib ada untuk GP dan REEFER. Jangan pernah
  menonaktifkan keduanya.

**Peran:** admin depot mengisi master. DBA menjalankan skrip dan memegang hak
tulis tabel. Developer menambah model 3D baru bila `MODEL_CODE` baru
dibutuhkan.

### Reefer realistis

Reefer ikut sakelar **Kontainer realistis**
([realisticReefer.ts](src/lib/realisticReefer.ts)). Aset reefer GLB lama
tidak diubah.

- **Badan**: putih berpanel rata dengan alur sambungan vertikal, dan logo
  burung di dinding samping.
- **Pintu**: rata, dengan gagang rendah, kode NARU, kode 22R1/42R1, dan tabel
  berat. Pintu dan rangka memakai kode yang sama dengan GP.
- **Muka mesin**: flens berbaut, rangka V terbalik, dan pelat akses berlogo.
  Ceruknya berisi kipas kondensor bergril, kontroler berlayar, kompresor,
  kotak listrik, serta pipa dan kabel.
- **Ukuran**: sekitar 5.100 segitiga untuk 20ft dan 5.300 untuk 40ft.

Saat pewarnaan mati, reefer berwarna putih, termasuk di level jauh.

### ISO tank realistis (Seaco)

Duplikat BARU di samping aset `tank_container.glb`, yang tidak diubah. Model
ini dipakai tank yang di master mendapat livery bermodel `TANK`. Tank lain
tetap memakai aset GLB lama.

- **Bentuk** (`src/lib/realisticTank.ts`): rangka balok navy dengan diagonal
  di kedua ujung dan cincin sadel, tabung putih berkepala cembung, pita
  insulasi, walkway, manlid, tangga, kotak dokumen, katup bawah, dan pipa uap
  di samping.
- **Marka**:
  - samping: seaco merah, www.seacoglobal.com, nomor dan kode ISO asli tiap
    tank, stiker CAUTION, blok teks panduan, rambu dilarang forklift
  - ujung +X: NT tank, nomor dan kode ISO, tabel MGW/TARE, segitiga bahaya
    listrik
- **Ukuran**: sekitar 4.100 segitiga di lapangan dan 7.200 di jendela detail.
  Aset GLB lama berisi 78.600.
- **Master**: livery `SEACO_TANK` (`model_code = 'TANK'`). Aturan prefix
  SEGU, SCZU, dan GESU memakai `ctr_kind = 'TANK'`. Prefix yang sama dengan
  jenis `GP` tetap mengarah ke `SEACO_GP`. Di `livery-seed.json`, isian
  `model` dan `kind` boleh dikosongkan; nilai bawaannya GP.

### RTG detail (kuning)

RTG prosedural BARU (`src/lib/rtgDetail.ts`) di samping RTG prosedural biru
dan aset GLB, yang tidak diubah. Tersedia di **Sunting lapangan → Alat → "RTG
detail (kuning)"**, dengan jenis alat `rtgDetail`.

- **Bentuk** mengikuti gambar acuan:
  - portal kuning dengan 4 kaki meruncing, balok sill, dan kepala portal
  - dua girder dengan walkway, railing, dan lampu sorot
  - knee brace dan pipa pengikat
  - tangga zig-zag dengan bordes, plus tangga kandang di kaki depan
  - 8 roda karet dalam 4 bogie dengan bumper bergaris kuning-hitam, dan genset
    abu-abu di kedua sisi
  - trolley dengan drum hoist bergalur, motor, dan gearbox
  - kabin operator berkaca, 8 tali, dan spreader 20ft dengan twistlock,
    flipper, dan sangkar
  - tanpa kontainer
- **Bentang** dibangun ULANG per lebar blok (rel di ±(lebar/2 + 3,8 m)), bukan
  diregangkan. Sekitar 11.100 segitiga.
- **Bekerja** seperti RTG lain di `RtgWorks`: portal berjalan, trolley dan
  kabin bergeser, spreader naik-turun, dan kabel ikut memanjang. Saat diam,
  spreader menggantung pada tinggi jelajah, jadi tidak melompat saat mulai.

### RTG detail 2 (festoon)

RTG kuning terang kedua (`src/lib/rtgDetail2.ts`), mengikuti gambar acuan
kedua. RTG detail pertama tidak diubah. Tersedia di **Sunting lapangan → Alat
→ "RTG detail 2 (festoon)"**, dengan jenis alat `rtgDetail2`.

- **Bagian bawah**: 4 roda sebaris per sisi, masing-masing dengan garpu U
  terbalik, drum pivot, dan rangka pelindung bergaris. Ada silinder kemudi abu
  dan balok sill boks besar.
- **Rumah mesin**: rumah putih di platform grating berbraket balok-I di kedua
  sisi. Satu sisi punya silencer dan pipa knalpot yang naik di kaki.
- **Tangga**: tangga zig-zag 4 tingkat dengan bordes, plus tangga kandang dari
  tanah.
- **Girder**: walkway grating, lampu sorot menyala di bawahnya, dan rel
  festoon di tiang Π dengan 5 penjepit merah dan kabel menjuntai.
- **Trolley dan kabin**: dek abu berrailing, rumah drum, dudukan puli kuning,
  dan lemari listrik. Kabin berkaca miring tergantung di rangka navy.
- **Spreader**: badan kuning dengan 4 dudukan puli, kepala kerucut, blok navy,
  lengan teleskopik navy, dan kaki flipper.
- **Ukuran dan animasi**: sekitar 21.900 segitiga. Tinggi dan pembagian
  frame/trolley/spreader sama dengan RTG detail pertama, jadi animasi
  `RtgWorks` berlaku apa adanya.

### Gudang (bangunan di lapangan)

Bangunan prosedural (`src/lib/warehouse.ts`, spesifikasi di
`src/lib/warehouseSpec.ts`) dengan jenis alat `warehouse`. Tersedia di
**Sunting lapangan → Warehouse**, dengan empat ukuran siap pakai:

| Kartu | Ukuran | Atap |
|---|---|---|
| Gudang kecil | 30 × 18 m, tinggi 7 m | pelana, tanpa kantor & kanopi |
| Gudang sedang | 60 × 30 m, tinggi 9 m | pelana |
| Gudang besar | 96 × 42 m, tinggi 12 m | gergaji, hijau |
| Gudang CFS | 72 × 36 m, tinggi 10 m | datar + parapet, merah |

- **Bentuk**: dinding seng gelombang di atas plint beton, pintu gulung,
  platform dock bergaris, kanopi, kantor di ujung, jendela lajur atas, talang,
  dan papan nama di dinding belakang. Lampu sorot, jendela, dan genangan
  cahaya menyala saat mode malam.
- **Pengaturan per gudang**: setelah ditaruh, panel properti mengatur panjang
  (12–160 m), lebar (10–80 m), tinggi (4–18 m), atap, warna, dock, kanopi,
  kantor, dan teks papan nama. Nilainya tersimpan di
  `LayoutEquipment.building` dalam tata letak, jadi tidak perlu tabel baru.
- **Kotak pilih editor dan pemeriksaan tata letak** memakai ukuran gudang itu
  sendiri (`equipmentFootprint`). Gudang yang menimpa blok diberi peringatan.

### Reach stacker (RS)

Alat prosedural (`src/lib/reachStacker.ts`, jenis `reachStacker`) di
**Sunting lapangan → Alat → "Reach stacker"**. Kartu truk bermuatan dan truk
kosong dihapus dari tab Alat. Truk tetap muncul lewat lalu lintas gate.

- **Bentuk** mengikuti gambar acuan:
  - sasis kuning, gardan depan roda ganda, roda belakang tunggal di bawah
    bobot penyeimbang
  - kabin berkaca di tengah dengan pelindung atap, dek berpelat garis, pagar,
    tangga, dan knalpot
  - menara pivot belakang, boom teleskopik (luar kuning, dalam hitam), dan
    dua silinder angkat
  - spreader abu tua: kepala rotator, rangka melintang, balok ujung bergaris
    kuning-hitam, dan twistlock
  - sekitar 3.200 segitiga
- **Kode alat** (mis. RS01) tertulis di boom. Isiannya di panel properti,
  sama dengan `KODE_ALAT` di PRODUCTION_OPERATOR_NEW dan ALAT_OPERATOR.
- **Siap dianimasikan**: `setPose(sudut, panjang)` menggerakkan boom dan
  boom dalam. Spreader selalu datar dan silinder angkat ikut merentang.
  `spreaderBottom()` memberi posisi alas twistlock untuk pose itu.
- **Stack/unstack truk gate menurut data**: tiap perjalanan gate membawa
  `KODE_ALAT` dari PRODUCTION_OPERATOR_NEW (kegiatan STACK untuk R, USTACK
  untuk D, di antara gate in dan gate out). Kode RS…/SL…/FL…/EH…/ES…/TL…
  dikerjakan alat bergerak; kode lain atau kosong tetap RTG blok.
  - Alat dipilih (`pickMobileUnit` di `src/lib/rsPlan.ts`): kode yang sama
    (RS1 = RS01, ditunggu bila sibuk) → alat sejenis yang bebas → alat bergerak
    mana pun yang bebas. Jadi bila data menyebut RS02 atau SL01 tapi tata letak
    hanya punya RS01, RS01 yang jalan.
  - RS mendekati truk dari luar lajur layanan dan tumpukan dari sisi seberang
    blok, memutari ujung blok di antaranya. Truk boleh berangkat begitu
    kontainer diletakkan, selagi RS pulang.
  - Belum ada model side loader/forklift: beri kode SL01 dsb. pada reach
    stacker di editor bila ingin alat itu tampil dengan namanya.
  - Kontainer di row dalam yang di luar jangkauan boom tetap ditaruh di
    slotnya saat dilepas (boom sudah terentang penuh).

### Blok reefer

Tab **Sunting lapangan → Block**: kartu **Reefer block** membuka dialog blok
baru seperti biasa (menulis CORE_YARD_BLOCK + YARD_ROWTIER), lalu blok itu
ditandai `reefer` di tata letak. Blok yang sudah ada bisa dijadikan blok reefer
lewat sakelar **Reefer block** di panel properti. Penanda ini hanya di
YARD_LAYOUT; tabel blok TOS tidak berubah.

- Rak listrik (`src/lib/reeferRack.ts`, digambar `ReeferRacks`) berdiri di sisi
  panjang SEBERANG lajur truk, di luar tapak blok: tiang baja tiap dua bay,
  platform kisi di tiap tingkat tier ke-2 ke atas, pagar kuning, kotak
  stopkontak oranye per bay per tier menghadap tumpukan, tangga zig-zag dan
  lemari panel listrik di ujung +x.
- Rak setinggi tier blok dan ikut berubah saat ukuran blok disunting.
- Sisi rak sama dengan sisi yang didekati RS untuk truk gate; RS tetap jalan
  (tidak ada uji tabrakan dengan rak).

### Parkir alat

Tab **Sunting lapangan → Parkir** (`src/lib/parkingSpec.ts`, `src/lib/parking.ts`,
jenis `parking`). Tiga preset: RS 4 lajur, RS 2 baris berhadapan, truk 6 lajur.

- Area parkir hanya **pelat lajur**: aspal bergaris, tepi kuning, nomor lajur,
  ganjal roda, papan nama "P". **Alatnya tidak ikut** — RS, truk, dan alat lain
  ditaruh sendiri dari tab **Alat** (dengan kodenya masing-masing) lalu
  digeser ke lajur.
- **Lajur untuk**: RS (7,5 × 17 m) atau truk (4 × 18 m).
- **Lajur per baris** 1–30 dan **1 atau 2 baris** (punggung bertemu). Tapak dan
  kotak pilih ikut membesar.
- Isian tersimpan di tata letak (`LayoutEquipment.parking`), tanpa tabel baru.

## Animasi

- **RTG**: portal berjalan di rel ke bay, trolley dan empat kabel hoist
  mengikuti spreader, lampu suar berkedip selama portal berjalan, twistlock
  merah saat terbuka dan hijau saat mengunci. Setelah selesai RTG tetap di bay
  terakhirnya, tidak kembali ke tempat asal.
- **Relokasi** (`SHIFT`): RTG memindah kontainer antarslot di blok yang sama,
  portal ikut berjalan kalau bay-nya berbeda. Datang lewat HiveMQ / POST
  `/api/yard/events` dengan `{"event":"shift","ctrNo":…,"block":…,"slot":…,"row":…,"tier":…}`,
  atau tombol **Contoh relokasi**.
- **Reach stacker** (tombol **Jalankan RS**, `src/lib/rsPlan.ts` +
  `RsWorks.tsx`): RS bebas berikutnya (yang ditaruh dari tab Alat) keluar dari
  tempatnya — **maju atau mundur menurut letak jalan ke blok**: kalau blok ada
  di depan moncong ia maju lalu berbelok ke lorong, kalau di belakang buritan ia
  mundur sambil mengayun buritan sehingga moncongnya sejajar lorong — lalu
  menyusuri **lorong dalam lapangan** ke blok terdekat — sisi blok dipilih yang
  cukup lega di depannya (jarak kerja + buritan ±13 m sampai jalan atau blok
  lain), garis antre di tengah lorong yang bebas, dan rute menghindari blok
  serta tidak menyusuri ubin jalan (jalan hanya dilintasi) — menghadap tumpukan,
  menurunkan boom, menjepit kontainer, mundur, membawanya rendah ke tumpukan
  tujuan, menaruhnya, lalu kembali ke tempat semula lewat ujung lajur yang lebih dekat: dari depan
  ia melewati mulut lajur lalu mundur masuk, dari belakang ia berbelok lalu maju
  masuk — selalu berakhir dengan arah moncong semula. RS hanya
  menjangkau **baris tepi** blok, tier ≤ 4, tujuan ≥ 3 bay; satu blok satu RS.
  Kontainer hilang dari tumpukan saat dijepit dan muncul di tujuan saat dilepas,
  sama seperti RTG. Hanya tampilan: tidak menulis ke database.
- **Gate**: palang terangkat saat truk mendekat, truk berhenti ±2,5 detik di
  plat timbangan saat masuk dan keluar, dan mengantre di belakang truk lain.
- **Truk**: tikungan dibulatkan menjadi busur, kecepatan turun menjelang
  tikungan dengan percepatan/pengereman, lampu sein berkedip sebelum belok,
  lampu rem saat melambat.
- **Langit**: **Ikuti jam** — matahari terbit di timur pukul 06.00, senja
  jingga, malam dengan lampu tiang menyala ([sky.ts](src/lib/sky.ts)).
  **Cuaca**: langsung dari Open-Meteo (hanya koordinat `DEPOT_LAT`/`DEPOT_LON`
  yang dikirim, disinggahkan 10 menit), atau hujan/kabut paksa untuk demo.
- **Kamera**: terbang melengkung di atas lapangan, durasi menyesuaikan jarak;
  **Ikuti alat** mengikuti RTG atau RS yang bekerja dan mendekat sampai ±70 m.
- **Nama alat** (opsi tampilan, aktif bawaan): label di atas tiap RTG, RS, STS,
  ITV, dan truk — kode alat dari panel properti (`Kode alat`), atau urut per
  jenis bila kosong (RTG01, STS01, …).
  Label RTG dan RS ikut bergerak saat alatnya bekerja ([equipmentNames.ts](src/lib/equipmentNames.ts)).

## Putar ulang hari dan layar monitor

- **Putar ulang hari** (panel Lalu lintas gate): pilih tanggal — daftar hanya
  berisi hari yang punya gate in — dan kecepatan (60× = satu jam jadi satu
  menit). Kejadian diputar sesuai urutan jam aslinya; jeda kosong lebih dari 20
  menit dipadatkan. Jam rekaman di bawahnya menunjukkan jam ASLI kejadian
  ([dayReplay.ts](src/lib/dayReplay.ts), `GET /api/yard/trips?day=YYYY-MM-DD`).
- **Layar monitor (kiosk)**: untuk TV ruang kontrol. Panel kendali hilang,
  tampil jam besar, KPI, dan okupansi tiap blok; kamera berkeliling dan tiap 25
  detik terbang ke blok berikutnya. Buka dari opsi tampilan atau langsung
  dengan `/?kiosk=1` (sekalian menyalakan Ikuti jam; `&sky=0` untuk tidak).
  Esc keluar.

## Cara pakai

- Drag = orbit, scroll = zoom, klik kanan drag = geser
- Klik kontainer untuk melihat detailnya
- Ketik nomor kontainer di kotak pencarian, tekan Enter — kamera terbang ke sana
- Kiri atas: **Pantau | Sunting** (membuka editor). Tengah atas: pil angka
  Kontainer · TEU · Okupansi · Tampil. Kanan atas, satu kartu: kotak cari
  (Enter), chip kinerja (rincian GPU di tooltip), **Ctrl K**, tombol bulan
  (Malam), dan menu **⋯** (muat ulang data, kiosk, mode tur, denah 2D, ikuti
  jam, pintasan).
- **Ctrl K — palet perintah**: semua menu dok, mode pewarnaan, saklar tampilan,
  lalu lintas (putar ulang, Jalankan RS, ikuti alat), dan nomor kontainer
  (ketik ≥ 2 huruf, Enter = terbang & tandai). **?** = daftar pintasan.
- **Dok menu di tengah bawah** (kaca): Warna · Filter · Gate · Tampilan ·
  Indikator. Menekan menu membuka panelnya di kiri (animasi muncul dari arah
  dok, ±380 ms; tutup ±220 ms); menekan lagi, ✕, atau **Esc** menutup. Pintasan
  **1–5**. Titik di tombol: filter aktif (biru), lalu lintas / alat berjalan
  (hijau berdenyut), malam / cuaca / tur menyala.
- Saat panel kiri terbuka, gambar kamera digeser setengah lebar panel
  (`camera.setViewOffset`, `three/PanelViewOffset.tsx`) supaya lapangan tidak
  tertutup — orbit, klik, dan "ikuti alat" tidak berubah.
- Kaca HUD memakai blur 14 px dan otomatis jadi latar padat (tanpa blur) saat
  kualitas adaptif menurunkan resolusi di bawah 1, saat render jatuh ke
  perangkat lunak, atau bila sistem meminta transparansi dikurangi
  (`lib/dock.ts` `glassSolid`). Di editor dok disembunyikan.
- Kolom kanan: Indikator menggulir sendiri, peta mini selalu terlihat di
  dasarnya. Peringatan cacat data (kontainer bertindihan, nomor ganda) tampil
  di Indikator bila ada.

## Aliran langsung: gate in → ditangani → gate out

Truk gate dianimasikan dari KEJADIAN, bukan dari posisi yang dilacak: masuk
lewat gerbang, menunggu di dalam gerbang sampai slotnya diketahui, menepi di
lajur layanan bay tujuannya, dilayani RTG (portal berjalan, spreader turun,
kontainer berpindah), lalu keluar lewat gerbang. Tumpukan ditambal setempat
pada saat spreader mengangkat/melepas kontainer — tanpa memuat ulang lapangan.

Jaringan jalannya dibangun ulang dari tata letak setiap kali tata letak berubah
([src/lib/roadGraph.ts](src/lib/roadGraph.ts)); tambah jalan atau blok baru,
truk berikutnya langsung memakainya.

Tiga sumber kejadian masuk lewat SATU pintu (`useTraffic.ingest`):

| sumber | cara |
|---|---|
| HiveMQ | server berlangganan `MQTT_TOPIC` di `MQTT_URL` (lihat `.env.example`); kredensial tetap di server |
| HTTP | `POST /api/yard/events` — satu objek atau daftar; header `x-events-secret` kalau `EVENTS_SECRET` diisi |
| pemutar ulang | tombol **Putar ulang** di HUD memutar `GATE_HIST` terakhir sebagai aliran tiruan |

Peramban menerima semuanya lewat SSE `GET /api/yard/events`, dan saat tersambung
menarik dulu perjalanan yang sudah gate in tapi belum gate out (`/api/yard/trips?open=1`).

Bentuk pesan yang diterima ([src/lib/liveEvents.ts](src/lib/liveEvents.ts)) —
satu baris `GATE_HIST` apa adanya sudah cukup; jenis kejadiannya diturunkan
dari kolom waktu yang terisi paling akhir:

```json
{ "JOB_NO": "26003277", "CTR_NO": "PASK3928749", "TRUCK_NO": "BK0394KK",
  "RECEIV_DELIV": "R", "GATI_NO": 1, "GATI_DT": "2026-10-08T22:47:00Z",
  "STACK_ON_YARD": null, "GATO_DT": null }
```

atau bentuk ringkas `{ "event": "GATE_IN" | "HANDLED" | "GATE_OUT", "ctrNo", "truckNo", "jobNo", "flow": "R"|"D", "gateNo" }`.
Kalau pesan tidak membawa posisi, peramban bertanya `GET /api/yard/container?no=…`
saat kejadian "ditangani" datang.

Uji cepat tanpa broker:

```bash
curl -X POST localhost:3000/api/yard/events -H "Content-Type: application/json" \
  -d '{"event":"GATE_IN","jobNo":"UJI1","ctrNo":"RCLU1231243","truckNo":"B 1 UJI","flow":"D","gateNo":1}'
```

Panel kanan HUD menampilkan status koneksi, kartu truk yang diklik (dengan
kamera pengikut dan jejak rute), indikator KPI (`GET /api/yard/kpi`), dan
minimap. Uji otomatis untuk graf jalan, penjepret jalan, dan penormal pesan:
`npm test`.

## Menyambung ke data TOS

Ganti isi handler di [src/app/api/yard/route.ts](src/app/api/yard/route.ts).
Selama bentuk `YardData` tetap sama, tidak ada komponen 3D yang perlu diubah:

```ts
const rows = await query(`
  SELECT container_no, iso_size, status, line_code,
         block_code, bay_no, row_no, tier_no, gross_weight, vessel, in_date
    FROM yard_inventory
   WHERE terminal = :terminal AND status <> 'GATE_OUT'
`, { terminal });

return NextResponse.json(toYardData(rows));
```

Untuk Oracle, tambahkan `oracledb` lalu daftarkan di `next.config.mjs`:
`serverExternalPackages: ['oracledb']` — polanya sama seperti proyek `Dermaga_3D`.

## Yang perlu diperhatikan sebelum dipakai produksi

- **Ukuran payload.** 19.000 kontainer sebagai JSON sekitar 3 MB (±600 KB setelah
  gzip). Kalau jaringan terminal terasa lambat, kirim kolumnar (array paralel per
  field) atau `ArrayBuffer`, bukan array of object. Ini bottleneck jaringan, bukan
  bottleneck render — jangan salah obat.
- **Bayangan.** Satu shadow map untuk lapangan seluas 816 x 408 m menghasilkan
  bayangan kasar dan mahal, jadi default-nya mati. Kalau memang dibutuhkan, pakai
  cascaded shadow map atau batasi shadow camera ke area sekitar kamera.
- **Pembaruan realtime.** Struktur saat ini menulis matriks sekali. Untuk yard
  yang berubah live, jangan tulis ulang seluruh buffer — perbarui hanya instance
  yang berpindah lalu set `instanceMatrix.needsUpdate`. Pemecahan per blok yang
  sudah ada membuat upload ulang terbatas pada blok yang berubah saja.
- Data lapangan masih dibangkitkan, belum data asli.
