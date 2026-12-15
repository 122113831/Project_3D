/**
 * SQL khusus TERMINAL (SITE_TYPE=terminal).
 *
 * Setiap kueri mengembalikan NAMA KOLOM (alias) yang sama dengan kueri depo di
 * depot.ts / depotKpi.ts, jadi seluruh pemetaan sesudahnya — toContainer,
 * penyusun blok, aturan tumpang-tindih 40ft, kunci slot — dipakai bersama
 * tanpa disalin.
 *
 * Tabel terminal (skema dev BICTSIMPB):
 *   CORE_YARD_BLOCK         daftar blok (tanpa ROT_DEG → sudut 0)
 *   YARD_ROWTIER            slot & kontainer penempatnya (sama dengan depo)
 *   ITEM_ACTIVE             data kontainer, pengganti CONTAINER
 *   GATE_OPERATION          gate in/out, pengganti GATE_HIST
 *   PRODUCTION_OPERATOR_NEW realisasi kerja alat (KODE_ALAT)
 *   CORE_ASSIGNED_PLAN_CTR  rencana kerja per alat (RTG_CODE)
 *
 * Perbedaan nilai yang diterjemahkan di sini:
 *   CTR_STATUS  FCL/LCL → 'F' (isi), MTY → 'M' (kosong)  — depo memakai 'F'
 *   CTR_TYPE    TNK → 'TK' (tank); IS_REEFER='Y' → 'RF' (reefer)
 *   JOB_TYPE    E (ekspor, truk membawa masuk) → 'R'; I (impor, truk mengambil) → 'D'
 *
 * Indeks: PRODUCTION_OPERATOR_NEW hanya berindeks (VES_ID, CONTAINER_KEY,
 * KODE_ALAT, …). Pencarian alat WAJIB menyertakan VES_ID + CONTAINER_KEY —
 * tanpa VES_ID, satu pencarian memindai 9 juta baris (terukur >5 menit untuk
 * 20 perjalanan; dengan VES_ID 45 ms untuk seluruh rencana RTG).
 */

export const TERMINAL_BLOCK_SQL = `
  SELECT TRIM(yard_block)                         AS yard_block,
         TRIM(NVL(yard_block_name, yard_block))   AS block_name,
         TO_NUMBER(TRIM(yard_slot))               AS slots,
         TO_NUMBER(TRIM(yard_row))                AS rows_,
         TO_NUMBER(TRIM(yard_tier))               AS tiers,
         x                                        AS map_x,
         y                                        AS map_y,
         0                                        AS rot_deg,
         TRIM(NVL(truck_lane, 'L'))              AS truck_lane,
         TRIM(NVL(slot_start, 'L'))              AS slot_start
    FROM core_yard_block
   WHERE NVL(phys_virtual, 'P') = 'P'
   ORDER BY y, x`;

/**
 * Kolom data kontainer dari ITEM_ACTIVE / ITEM (alias `i`) dengan nama kolom
 * CONTAINER depo. Dipakai lapangan sekarang dan putar ulang (HISTORY), supaya
 * terjemahan nilainya satu.
 */
const ITEM_COLUMNS = `
         i.ctr_size                          AS ctr_size,
         CASE WHEN UPPER(TRIM(i.is_reefer)) = 'Y' THEN 'RF'
              WHEN UPPER(TRIM(i.ctr_type)) IN ('TNK', 'TK', 'TANK') THEN 'TK'
              ELSE TRIM(i.ctr_type) END      AS ctr_type,
         CASE WHEN UPPER(TRIM(i.ctr_status)) IN ('FCL', 'LCL', 'F', 'FULL') THEN 'F' ELSE 'M' END AS ctr_status,
         TRIM(NVL(i.ctr_opr, i.agent))       AS agent,
         i.iso_code                          AS iso_code,
         CASE WHEN UPPER(TRIM(i.is_damage)) = 'Y' THEN 'Y' ELSE 'N' END AS is_damage,
         CASE WHEN UPPER(TRIM(i.dangerous_yn)) = 'Y' THEN 'Y' ELSE 'N' END AS dg,
         TRIM(i.imo_code)                    AS imo_cd,
         i.gross                             AS gross,
         TO_CHAR(i.tare)                     AS tare,
         TRIM(i.ves_name)                    AS vessel_name,
         NVL(i.stack_date, NVL(i.disc_date, i.truck_in_date)) AS receiv_date`;

export const TERMINAL_CONTAINER_SQL = `
  SELECT * FROM (
  SELECT TRIM(y.yard_block)                  AS yard_block,
         TO_NUMBER(TRIM(y.yard_slot))        AS yard_slot,
         TO_NUMBER(TRIM(y.yard_row))         AS yard_row,
         TO_NUMBER(TRIM(y.yard_tier))        AS yard_tier,
         TRIM(NVL(i.container_no, y.container_number)) AS ctr_no,${ITEM_COLUMNS},
         ROW_NUMBER() OVER (
           PARTITION BY y.container_key
           ORDER BY TO_NUMBER(TRIM(y.yard_slot))
         ) AS rn,
         COUNT(*) OVER (PARTITION BY y.container_key) AS slot_rows
    FROM yard_rowtier y
    JOIN item_active i ON i.container_key = y.container_key
  ) WHERE rn = 1
    ORDER BY yard_block, yard_slot, yard_row, yard_tier`;

/**
 * GATE_OPERATION dengan nama kolom GATE_HIST. Operasi yang dibatalkan
 * (UNDO_TIME terisi) tidak dihitung.
 */
export const TERMINAL_GATE_SOURCE = `(
  SELECT TRIM(job_no)                        AS job_no,
         TRIM(container_no)                  AS ctr_no,
         TRIM(NVL(truck_id, truk_no))        AS truck_no,
         CASE WHEN UPPER(TRIM(job_type)) = 'I' THEN 'D' ELSE 'R' END AS receiv_deliv,
         CASE WHEN REGEXP_LIKE(TRIM(gate_no), '^[0-9]+$') THEN TO_NUMBER(TRIM(gate_no)) END AS gati_no,
         CASE WHEN REGEXP_LIKE(TRIM(gate_out_no), '^[0-9]+$') THEN TO_NUMBER(TRIM(gate_out_no)) END AS gato_no,
         gate_in_time                        AS gati_dt,
         stack_on_yard                       AS stack_on_yard,
         stack_on_trk                        AS stack_on_trk,
         gate_out_time                       AS gato_dt,
         container_key                       AS ctr_key,
         ves_id                              AS ves_id
    FROM gate_operation
   WHERE undo_time IS NULL)`;

/**
 * Data kontainer untuk putar ulang: ITEM (semua kontainer, termasuk yang sudah
 * keluar — ITEM_ACTIVE hanya yang masih ada), kunci CONTAINER_KEY (ITEM_PK_NEW).
 */
export const TERMINAL_CTR_ATTR_SOURCE = `(SELECT i.container_key AS ctr_key,${ITEM_COLUMNS} FROM item i)`;

/** Alat yang menangani perjalanan gate `g` — lewat indeks VES_ID + CONTAINER_KEY. */
export const TERMINAL_EQUIPMENT_SQL = `(SELECT TRIM(MAX(p.kode_alat) KEEP (DENSE_RANK LAST ORDER BY p.update_time))
                 FROM production_operator_new p
                WHERE p.ves_id = g.ves_id
                  AND p.container_key = g.ctr_key
                  AND p.update_time >= g.gati_dt - 1/24
                  AND p.update_time <= NVL(g.gato_dt, g.gati_dt + 3)) AS kode_alat`;

/** Umur kontainer yang masih di lapangan (KPI), dari ITEM_ACTIVE.STACK_DATE. */
export const terminalAgeSql = (alertDays: number) => `
  SELECT AVG(SYSDATE - i.stack_date) AS d,
         SUM(CASE WHEN SYSDATE - i.stack_date > ${alertDays} THEN 1 ELSE 0 END) AS late
    FROM item_active i
   WHERE i.stack_date IS NOT NULL
     AND i.container_key IN (SELECT DISTINCT container_key FROM yard_rowtier WHERE container_key IS NOT NULL)`;


/*
 * Detail satu alat (popup klik alat). Semua di skema terminal, dibaca saja.
 *
 * Rencana: baris aktif CORE_ASSIGNED_PLAN_CTR yang menyebut alat itu di salah
 * satu kolom alatnya —
 *   CC_CODE  crane dermaga (QC01, CC01, …)
 *   RTG_CODE alat lapangan (RTG21, RS01, TT02, …)
 *   TRK_CODE truk (HT05, ITV69, …)
 * Selesai = sudah ada baris PRODUCTION_OPERATOR_NEW oleh alat yang sama untuk
 * kontainer yang sama (ITEM_KEY = CONTAINER_KEY; indeks VES_ID +
 * CONTAINER_KEY + KODE_ALAT). PLAN_CODE diberi arti dari MASTER_INTERN_STATUS
 * (55 UNSTACK LOAD, 56 LOADED, …); kode yang tidak ada di master (mis. 57)
 * tanpa arti.
 */
export const TERMINAL_EQUIPMENT_PLAN_SQL = `
  SELECT TRIM(a.ctr_no)                      AS ctr_no,
         CASE WHEN TRIM(a.cc_code) = :code THEN 'CC'
              WHEN TRIM(a.rtg_code) = :code THEN 'RTG' ELSE 'TRK' END AS role,
         TRIM(a.v_bay)                       AS v_bay,
         TRIM(a.v_row)                       AS v_row,
         TRIM(a.v_tier)                      AS v_tier,
         TRIM(a.plan_code)                   AS plan_code,
         (SELECT MAX(TRIM(ms.description)) FROM master_intern_status ms
           WHERE TRIM(ms.code) = TRIM(a.plan_code)) AS plan_label,
         TRIM(a.y_block)                     AS y_block,
         TRIM(a.y_slot)                      AS y_slot,
         TRIM(a.y_row)                       AS y_row,
         TRIM(a.y_tier)                      AS y_tier,
         TRIM(a.ves_id)                      AS ves_id,
         a.ctr_size                          AS ctr_size,
         (SELECT MAX(TRIM(i.disc_load_trans_shift)) FROM item i WHERE i.container_key = a.item_key) AS mv,
         a.job_seq                           AS job_seq,
         (SELECT MAX(p.update_time) FROM production_operator_new p
           WHERE p.ves_id = a.ves_id AND p.container_key = a.item_key AND TRIM(p.kode_alat) = :code) AS done_at
    FROM core_assigned_plan_ctr a
   WHERE a.active_yn = 'Y'
     AND :code IN (TRIM(a.cc_code), TRIM(a.rtg_code), TRIM(a.trk_code))
   ORDER BY a.job_seq NULLS LAST, a.ctr_no`;

/**
 * Realisasi alat per aktivitas (LOAD, DISC, UNST, MOVE, TRUCK, …): jumlah
 * gerakan PRODUCTION_OPERATOR_NEW hari ini, 7 hari, seluruhnya, dan terakhir.
 * KODE_ALAT bertipe CHAR(6): dibandingkan dengan RPAD supaya tidak TRIM tiap
 * baris (tabel ±9 juta baris; tetap pindai penuh, ±1 detik).
 */
export const TERMINAL_EQUIPMENT_ACTIVITY_SQL = `
  SELECT TRIM(activity)                                                    AS activity,
         SUM(CASE WHEN update_time >= TRUNC(SYSDATE) THEN 1 ELSE 0 END)     AS today,
         SUM(CASE WHEN update_time >= TRUNC(SYSDATE) - 6 THEN 1 ELSE 0 END) AS week,
         COUNT(*)                                                          AS total,
         MAX(update_time)                                                  AS last_
    FROM production_operator_new
   WHERE kode_alat = RPAD(:code, 6) AND LENGTH(:code) <= 6
   GROUP BY TRIM(activity)
   ORDER BY COUNT(*) DESC`;

/** Kapal tempat alat ditugaskan (CORE_ASSIGNED_EQ) + nama kapalnya. */
export const TERMINAL_EQUIPMENT_VESSELS_SQL = `
  SELECT TRIM(e.ves_id) AS ves_id, TRIM(e.type_alat) AS type_alat,
         (SELECT MAX(TRIM(v.ves_name)) FROM vessel_voyage v WHERE v.ves_id = e.ves_id) AS ves_name,
         (SELECT MAX(CASE WHEN v.berthing_date IS NOT NULL AND v.departure_date IS NULL THEN 1 ELSE 0 END)
            FROM vessel_voyage v WHERE v.ves_id = e.ves_id) AS at_berth
    FROM core_assigned_eq e
   WHERE TRIM(e.a_o_code) = :code
   ORDER BY e.ves_id`;

/** Area kerja alat di lapangan yang aktif (CORE_ASSIGNED_RTG_AREA): blok + slot dari–sampai. */
export const TERMINAL_EQUIPMENT_AREAS_SQL = `
  SELECT TRIM(yard_block) AS yard_block, TRIM(yard_slot) AS slot_from, TRIM(yard_slot1) AS slot_to
    FROM core_assigned_rtg_area
   WHERE TRIM(a_o_code) = :code AND active_yn = 'Y'
   ORDER BY yard_block`;

/** Pasangan crane ↔ truk (CORE_ASSIGNED_CC_HT). */
export const TERMINAL_EQUIPMENT_PARTNERS_SQL = `
  SELECT TRIM(cc_code) AS cc_code, TRIM(trk_code) AS trk_code
    FROM core_assigned_cc_ht
   WHERE TRIM(cc_code) = :code OR TRIM(trk_code) = :code`;

/** Antrian kerja crane per bay yang aktif (CORE_ASSIGNED_EQ_WQ). */
export const TERMINAL_EQUIPMENT_QUEUE_SQL = `
  SELECT TRIM(ves_id) AS ves_id, TRIM(bay1) AS bay1, TRIM(bay2) AS bay2, TRIM(joinslot) AS joinslot,
         TRIM(disc_load) AS disc_load, TRIM(on_under_deck) AS deck,
         count_wq, done_wq, left_wq, work_seq
    FROM core_assigned_eq_wq
   WHERE TRIM(a_o_code) = :code AND active_yn = 'Y'
   ORDER BY ves_id, work_seq NULLS LAST`;

/**
 * Gerakan terakhir alat ini (dimuat saat tab "Moves" dibuka): 30 baris
 * PRODUCTION_OPERATOR_NEW terbaru + nomor kontainer (ITEM) + arti status.
 */
export const TERMINAL_EQUIPMENT_RECENT_SQL = `
  SELECT x.*,
         (SELECT MAX(TRIM(i.container_no)) FROM item i WHERE i.container_key = x.ck) AS ctr_no,
         (SELECT MAX(TRIM(ms.description)) FROM master_intern_status ms WHERE TRIM(ms.code) = x.st) AS st_label
    FROM (SELECT TRIM(p.ves_id) AS ves_id, p.container_key AS ck, TRIM(p.activity) AS activity,
                 TRIM(p.ctr_intern_status) AS st, TRIM(p.operator) AS operator, p.update_time AS at_
            FROM production_operator_new p
           WHERE p.kode_alat = RPAD(:code, 6) AND LENGTH(:code) <= 6
           ORDER BY p.update_time DESC
           FETCH FIRST 30 ROWS ONLY) x`;
