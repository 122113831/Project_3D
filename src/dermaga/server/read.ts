import oracledb from 'oracledb';
import { borrowConnection } from '@/lib/depot';
import { siteInfo } from '@/lib/site/config';
import { estimateBeam } from '../lib/layout';
import type { BayProfile, CraneJob, CraneWork, DermagaData, HatchRecord, OnboardBox, Vessel } from '../lib/types';

/**
 * Pembaca data dermaga (server). Modul terpisah: hanya dipakai route
 * /api/dermaga. Koneksi database dipinjam dari pool bersama (depot.ts), jadi
 * mengikuti DB_* / SITE_TYPE yang sama — tanpa mengubah kode depo/terminal.
 *
 * Tabel (skema terminal): BERTH, BERTH_CRANE_WA, VESSEL_VOYAGE, VESSEL_MASTER,
 * PROFILE_BAY, ITEM (kontainer di kapal), ITEM_ACTIVE (rencana bongkar/muat),
 * HATCH_MOVES (buka/tutup palka),
 * CORE_ASSIGNED_PLAN_CTR, PRODUCTION_OPERATOR_NEW.
 * Di depo tabel-tabel ini tidak ada: dermaga digambar tanpa kapal.
 *
 * Saklar: DERMAGA_ENABLED=true di .env. Bawaan mati.
 */
/**
 * Dermaga aktif hanya bila DERMAGA_ENABLED=true DAN situsnya punya dermaga
 * (CAPABILITIES[SITE_TYPE].berth — terminal ya, depo tidak). Depo tidak pernah
 * menggambar laut/dermaga walau saklarnya tertinggal menyala di .env.
 */
export const dermagaEnabled = (env: NodeJS.ProcessEnv = process.env) => {
  if ((env.DERMAGA_ENABLED ?? '').trim().toLowerCase() !== 'true') return false;
  try {
    return siteInfo(env).capabilities.berth;
  } catch {
    return false; // SITE_TYPE tidak dikenal
  }
};

type Row = Record<string, unknown>;
const str = (v: unknown) => (v === null || v === undefined ? '' : String(v).trim());
const num = (v: unknown) => (v === null || v === undefined || v === '' ? NaN : Number(v));
const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : null);

/** Status intern yang berarti kontainer SUDAH di kapal (muat) / SUDAH dibongkar. */
const LOADED = ['55', '56', '57', '58'];
const DISCHARGED = ['03', '04', '05'];
/** Status ITEM yang berarti kontainer ada DI ATAS kapal: 56 muatan, 01 bongkaran. */
const ONBOARD = ['56', '01'];

/**
 * Lokasi lapangan dari ITEM.YARD_BLOCK/SLOT/ROW/TIER, dalam bentuk yang sama
 * dengan kontainer lapangan (toContainer di depot.ts): slot ganjil 1, 3, 5 →
 * indeks 0, 1, 2. Kontainer 40ft tercatat di ITEM pada slot GENAP (posisi 40ft
 * di antara dua slot ganjil), jadi dipetakan ke slot ganjil pertamanya — sama
 * dengan baris pertamanya di YARD_ROWTIER. Tanpa lokasi (bongkaran yang belum
 * turun): blok '—' dan indeks -1 (panel menampilkan '—').
 */
function yardPos(it: Row) {
  const block = str(it.YB);
  const slot = num(it.YS), row = num(it.YR), tier = num(it.YT);
  if (!block || !Number.isFinite(slot) || !Number.isFinite(row)) return { block: '—', bay: -1, row: -1, tier: 0 };
  const odd = slot % 2 === 0 ? slot - 1 : slot;
  return { block, bay: Math.max(0, (odd - 1) / 2), row: Math.max(0, row - 1), tier: Number.isFinite(tier) ? Math.max(1, tier) : 0 };
}

/** Tanggal (YYYY-MM-DD) dibaca pada zona waktu server, seperti isoDate di depot.ts. */
const localDate = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export async function readDermaga(): Promise<DermagaData> {
  if (!dermagaEnabled()) return { enabled: false, source: 'none', berths: [], cranes: [], vessels: [] };
  const c = await borrowConnection();
  const q = async (sql: string, binds: oracledb.BindParameters = {}) =>
    ((await c.execute<Row>(sql, binds, { outFormat: oracledb.OUT_FORMAT_OBJECT })).rows ?? []) as Row[];
  try {
    let berthRows: Row[];
    try {
      berthRows = await q(`SELECT TRIM(berth_no) AS no, from_length AS fr, to_length AS tt FROM berth ORDER BY from_length`);
    } catch (e) {
      // Depo / skema tanpa tabel dermaga: tetap digambar, tanpa kapal.
      return { enabled: true, source: 'none', berths: [], cranes: [], vessels: [], note: e instanceof Error ? e.message : String(e) };
    }
    const berths = berthRows.map((r) => ({ no: str(r.NO), from: num(r.FR), to: num(r.TT) })).filter((b) => b.to > b.from);
    const cranes = (await q(`SELECT TRIM(a_o_code) AS code, from_length AS fr, to_length AS tt FROM berth_crane_wa ORDER BY a_o_code`))
      .map((r) => ({ code: str(r.CODE), from: num(r.FR), to: num(r.TT) }))
      .filter((x) => x.code);

    // Kapal yang sedang bertambat: sudah sandar, belum berangkat.
    const vv = await q(
      `SELECT v.ves_id, v.ves_code, TRIM(v.ves_name) AS ves_name, TRIM(v.voy_in) AS voy_in, TRIM(v.voy_out) AS voy_out,
              TRIM(v.berth_no) AS berth_no, v.berth_fr_metre AS fr, v.berth_to_metre AS tt, v.ves_length AS len,
              TRIM(v.btoa_side) AS side, v.berthing_date, v.etd_date, TRIM(v.agent) AS agent,
              m.l_o_a, m.beam, m.draft,
              TRIM(v.liner) AS liner, TRIM(v.vessel_service) AS service, TRIM(v.reg_flag) AS flag, TRIM(v.stat) AS stat,
              TRIM(v.ship_type) AS ship_type, TRIM(v.feeder_direct) AS feeder_direct, TRIM(v.ocean_interisland) AS ocean_inter,
              TRIM(v.last_port) AS last_port, TRIM(v.next_port) AS next_port, TRIM(v.origin_port) AS origin_port, TRIM(v.dest_port) AS dest_port,
              v.eta_date, v.arrival_date, v.est_berthing_date, v.est_start_work_date, v.act_start_work_date, v.est_end_work_date,
              v.clossing_date, v.doc_clossing_date, v.clossing_rfr, v.clossing_mty, v.open_stack_date,
              v.export_booking, v.export_counter, v.import_booking, v.import_counter
         FROM vessel_voyage v
         LEFT JOIN vessel_master m ON m.ves_code = v.ves_code
        WHERE v.berthing_date IS NOT NULL AND v.departure_date IS NULL
          AND v.berth_fr_metre IS NOT NULL AND v.berth_to_metre > v.berth_fr_metre
        ORDER BY v.berth_fr_metre`,
    );

    const vessels: Vessel[] = [];
    for (const r of vv) {
      const id = str(r.VES_ID);
      const code = str(r.VES_CODE);
      const bays: BayProfile[] = (
        await q(
          `SELECT bay1, max_row, max_row_under, start_row, tier, tier_under, min_tier, max_tier, max_tier_under
             FROM profile_bay WHERE ves_code = :code`,
          { code },
        )
      )
        .map((b) => {
          const bay = num(b.BAY1);
          const center = str(b.START_ROW) === '0' ? 1 : 0;
          const deckTop = num(b.MAX_TIER) || num(b.TIER);
          const deckBot = num(b.MIN_TIER) || 82;
          const holdTop = num(b.MAX_TIER_UNDER) || num(b.TIER_UNDER);
          return {
            bay,
            rowsDeck: (num(b.MAX_ROW) || 0) + center,
            rowsHold: (num(b.MAX_ROW_UNDER) || 0) + center,
            tiersDeck: Number.isFinite(deckTop) ? Math.max(0, (deckTop - deckBot) / 2 + 1) : 0,
            tiersHold: Number.isFinite(holdTop) ? Math.max(0, (holdTop - 2) / 2 + 1) : 0,
          };
        })
        .filter((b) => Number.isFinite(b.bay) && b.bay > 0 && b.bay % 2 === 1)
        .sort((a, b) => a.bay - b.bay);

      // Rencana & realisasi bongkar/muat di pelabuhan ini (ITEM_ACTIVE).
      const progress = await q(
        `SELECT TRIM(disc_load_trans_shift) AS mv, TRIM(ctr_intern_status) AS st FROM item_active WHERE ves_id = :id`,
        { id },
      );
      let dPlan = 0, dDone = 0, lPlan = 0, lDone = 0;
      for (const it of progress) {
        const mv = str(it.MV);
        const st = str(it.ST);
        if (mv === 'DISC') { dPlan++; if (DISCHARGED.includes(st)) dDone++; }
        if (mv === 'LOAD') { lPlan++; if (LOADED.includes(st)) lDone++; }
      }

      // Kontainer yang SEDANG di atas kapal: tabel ITEM, CTR_INTERN_STATUS
      // 56 = muatan (sudah dimuat), 01 = bongkaran (belum dibongkar).
      // Predikat tanpa TRIM supaya indeks ITEM_INDX2 (VES_ID, CTR_INTERN_STATUS)
      // terpakai — tabelnya ±2 juta baris.
      const items = await q(
        `SELECT TRIM(container_no) AS no, bay_slot, bay_row, bay_tier, ctr_size, TRIM(disc_load_trans_shift) AS mv,
                TRIM(ctr_intern_status) AS st, TRIM(NVL(ctr_opr, agent)) AS line, TRIM(ctr_status) AS cs,
                TRIM(ctr_type) AS ct, is_reefer, dangerous_yn, is_damage, TRIM(imo_code) AS imo, TRIM(iso_code) AS iso,
                gross, tare, TRIM(yard_block) AS yb, TRIM(yard_slot) AS ys, TRIM(yard_row) AS yr, TRIM(yard_tier) AS yt,
                NVL(stack_date, NVL(disc_date, truck_in_date)) AS in_date
           FROM item WHERE ves_id = :id AND ctr_intern_status IN (${ONBOARD.map((s) => `'${s}'`).join(', ')})`,
        { id },
      );
      const vesselName = str(r.VES_NAME) || id;
      const onboard: OnboardBox[] = [];
      let noPos = 0;
      for (const it of items) {
        const mv = str(it.MV);
        const st = str(it.ST);
        // Di atas kapal menurut MASTER_INTERN_STATUS: 01 ON VESSEL (bongkaran
        // DISC, atau STAY = tetap di kapal / transit) dan 56 LOADED (muatan).
        // Status lain bukan di kapal: 03 di lapangan, 11 sudah keluar gate,
        // 49/51 belum dimuat, 55 di truk menuju kapal.
        const move =
          st === '01' ? (mv === 'DISC' ? 'DISC' : 'STAY') : st === '56' && mv === 'LOAD' ? 'LOAD' : null;
        if (!move) continue;
        const bay = num(it.BAY_SLOT), row = num(it.BAY_ROW), tier = num(it.BAY_TIER);
        if (!Number.isFinite(bay) || !Number.isFinite(row) || !Number.isFinite(tier)) { noPos++; continue; }
        const ct = str(it.CT).toUpperCase();
        const iso = str(it.ISO).toUpperCase();
        const reefer = str(it.IS_REEFER).toUpperCase() === 'Y' || iso.charAt(2) === 'R';
        const danger = str(it.DANGEROUS_YN).toUpperCase() === 'Y' || str(it.IMO) !== '';
        const damaged = str(it.IS_DAMAGE).toUpperCase() === 'Y';
        const filled = ['FCL', 'LCL', 'F', 'FULL'].includes(str(it.CS).toUpperCase());
        const status = danger ? 'dangerous' : damaged ? 'damaged' : reefer ? 'reefer' : filled ? 'full' : 'empty';
        const size = num(it.CTR_SIZE) >= 40 ? 40 : 20;
        const type = ['TNK', 'TK', 'TANK'].includes(ct) ? 'tank' : 'gp';
        const line = str(it.LINE) || 'LAIN';
        onboard.push({
          no: str(it.NO),
          bay, row, tier, size, move, line, status, type,
          high: /HQ|HC/.test(ct),
          ctr: {
            no: str(it.NO) || '(no number)',
            size, type, status, line,
            ...yardPos(it),
            // Lokasi di kapal: ITEM.BAY_SLOT / BAY_ROW / BAY_TIER apa adanya.
            shipPos: {
              vessel: vesselName,
              bay: String(bay).padStart(2, '0'),
              row: String(row).padStart(2, '0'),
              tier: String(tier).padStart(2, '0'),
              hold: tier < 80,
            },
            weightKg: num(it.GROSS) > 0 ? Math.round(num(it.GROSS)) : num(it.TARE) > 0 ? Math.round(num(it.TARE)) : 0,
            vessel: vesselName,
            inDate: it.IN_DATE instanceof Date ? localDate(it.IN_DATE) : '—',
            filled, damaged, reefer, dangerous: danger,
            typeCode: reefer && !ct ? 'RF' : type === 'tank' ? 'TK' : ct,
            isoCode: iso,
          },
        });
      }

      const loa = num(r.L_O_A) > 0 ? num(r.L_O_A) : num(r.LEN) > 0 ? num(r.LEN) : num(r.TT) - num(r.FR);
      const beamDb = num(r.BEAM);
      vessels.push({
        id, code,
        name: vesselName,
        voyIn: str(r.VOY_IN), voyOut: str(r.VOY_OUT),
        berth: str(r.BERTH_NO),
        from: num(r.FR), to: num(r.TT),
        loa,
        beam: beamDb > 0 ? beamDb : estimateBeam(loa, bays),
        beamEstimated: !(beamDb > 0),
        draft: num(r.DRAFT) > 0 ? num(r.DRAFT) : null,
        side: str(r.SIDE).toUpperCase().startsWith('P') ? 'P' : 'S',
        berthedAt: iso(r.BERTHING_DATE),
        etd: iso(r.ETD_DATE),
        agent: str(r.AGENT) || null,
        master: {
          liner: str(r.LINER) || null,
          service: str(r.SERVICE) || null,
          flag: str(r.FLAG).replace(/[^A-Za-z .()-].*$/, '').trim() || null,
          status: str(r.STAT) || null,
          shipType: str(r.SHIP_TYPE) || null,
          feederDirect: str(r.FEEDER_DIRECT) === 'F' ? 'Feeder' : str(r.FEEDER_DIRECT) === 'D' ? 'Direct' : null,
          oceanInter: str(r.OCEAN_INTER) === 'O' ? 'Ocean' : str(r.OCEAN_INTER) === 'I' ? 'Inter-island' : null,
          lastPort: str(r.LAST_PORT) || null,
          nextPort: str(r.NEXT_PORT) || null,
          originPort: str(r.ORIGIN_PORT) || null,
          destPort: str(r.DEST_PORT) || null,
          eta: iso(r.ETA_DATE),
          arrival: iso(r.ARRIVAL_DATE),
          estBerthing: iso(r.EST_BERTHING_DATE),
          estStartWork: iso(r.EST_START_WORK_DATE),
          actStartWork: iso(r.ACT_START_WORK_DATE),
          estEndWork: iso(r.EST_END_WORK_DATE),
          closingCargo: iso(r.CLOSSING_DATE),
          closingDoc: iso(r.DOC_CLOSSING_DATE),
          closingReefer: iso(r.CLOSSING_RFR),
          closingEmpty: iso(r.CLOSSING_MTY),
          openStack: iso(r.OPEN_STACK_DATE),
          exportBooking: Number.isFinite(num(r.EXPORT_BOOKING)) ? num(r.EXPORT_BOOKING) : null,
          exportCounter: Number.isFinite(num(r.EXPORT_COUNTER)) ? num(r.EXPORT_COUNTER) : null,
          importBooking: Number.isFinite(num(r.IMPORT_BOOKING)) ? num(r.IMPORT_BOOKING) : null,
          importCounter: Number.isFinite(num(r.IMPORT_COUNTER)) ? num(r.IMPORT_COUNTER) : null,
        },
        bays,
        onboard,
        onboardNoPos: noPos,
        hatches: [],
        jobs: [],
        discharge: { planned: dPlan, done: dDone },
        load: { planned: lPlan, done: lDone },
      });
    }
    await attachHatchMoves(q, vessels);
    await attachCraneJobs(q, vessels);
    await attachCraneAssign(q, vessels);
    return { enabled: true, source: 'db', berths, cranes, vessels };
  } finally {
    await c.close();
  }
}

/**
 * Crane yang ditugaskan per kapal: CORE_ASSIGNED_EQ (VES_ID, A_O_CODE,
 * TYPE_ALAT = 'CC'). Tabel tidak terbaca → `cranes` dibiarkan kosong
 * (undefined) dan penempatan crane memakai cara lama.
 */
async function attachCraneAssign(
  q: (sql: string, binds?: oracledb.BindParameters) => Promise<Row[]>,
  vessels: Vessel[],
) {
  if (!vessels.length) return;
  const binds: Record<string, string> = {};
  vessels.forEach((v, i) => (binds['v' + i] = v.id));
  let rows: Row[];
  try {
    rows = await q(
      `SELECT TRIM(ves_id) AS ves, TRIM(a_o_code) AS code
         FROM core_assigned_eq
        WHERE TRIM(type_alat) = 'CC' AND TRIM(ves_id) IN (${Object.keys(binds).map((k) => ':' + k).join(', ')})
        ORDER BY a_o_code`,
      binds,
    );
  } catch (e) {
    console.warn('[dermaga] penugasan crane tidak terbaca:', e instanceof Error ? e.message : e);
    return;
  }
  for (const v of vessels) v.cranes = rows.filter((r) => str(r.VES) === v.id).map((r) => str(r.CODE));
}

/**
 * Status palka per kapal dari HATCH_MOVES: peristiwa terakhir (MOVE_TS, lalu
 * UPDATE_TIME) per bay. OPEN_CLOSE = OPEN / CLOSE; 'BTH' (buka sekaligus tutup
 * dalam satu gerakan) berakhir tertutup. Indeks (VES_ID, UPDATE_TIME,
 * OPEN_CLOSE) — satu kueri untuk semua kapal tambat. Tabel tidak ada → kosong.
 */
async function attachHatchMoves(
  q: (sql: string, binds?: oracledb.BindParameters) => Promise<Row[]>,
  vessels: Vessel[],
) {
  if (!vessels.length) return;
  const binds: Record<string, string> = {};
  vessels.forEach((v, i) => (binds['v' + i] = v.id));
  let rows: Row[];
  try {
    rows = await q(
      `SELECT TRIM(ves_id) AS ves, TRIM(bay_no) AS bay, TRIM(open_close) AS oc, TRIM(land_ship_crane) AS place,
              TRIM(kode_alat) AS crane, total_box AS panels, NVL(move_ts, update_time) AS at
         FROM hatch_moves
        WHERE ves_id IN (${Object.keys(binds).map((k) => ':' + k).join(', ')}) AND bay_no IS NOT NULL
        ORDER BY NVL(move_ts, update_time), update_time, id_key`,
      binds,
    );
  } catch (e) {
    console.warn('[dermaga] HATCH_MOVES tidak terbaca:', e instanceof Error ? e.message : e);
    return;
  }
  const latest = new Map<string, HatchRecord & { ves: string }>();
  for (const r of rows) {
    const bay = num(r.BAY);
    if (!Number.isFinite(bay) || bay <= 0) continue;
    const oc = str(r.OC).toUpperCase();
    const place = str(r.PLACE).toUpperCase();
    latest.set(`${str(r.VES)}|${bay}`, {
      ves: str(r.VES),
      bay,
      state: oc === 'OPEN' ? 'OPEN' : 'CLOSE',
      place: place === 'L' || place === 'S' ? place : null,
      crane: str(r.CRANE) || null,
      at: iso(r.AT),
      panels: Number.isFinite(num(r.PANELS)) ? num(r.PANELS) : null,
    });
  }
  for (const v of vessels) {
    v.hatches = [...latest.values()]
      .filter((h) => h.ves === v.id)
      .map((h) => ({ bay: h.bay, state: h.state, place: h.place, crane: h.crane, at: h.at, panels: h.panels }));
  }
}

/**
 * Pekerjaan crane yang belum selesai per kapal tambat (paling banyak
 * MAX_JOBS per kapal): rencana aktif tanpa realisasi oleh crane yang sama
 * (PRODUCTION_OPERATOR_NEW, indeks VES_ID + CONTAINER_KEY), digabung ITEM
 * lewat CONTAINER_KEY untuk arah (DISC/LOAD) dan blok/slot lapangan.
 */
const MAX_JOBS = 80;
async function attachCraneJobs(
  q: (sql: string, binds?: oracledb.BindParameters) => Promise<Row[]>,
  vessels: Vessel[],
) {
  if (!vessels.length) return;
  const binds: Record<string, string> = {};
  vessels.forEach((v, i) => (binds['v' + i] = v.id));
  let rows: Row[];
  try {
    rows = await q(
      `SELECT TRIM(a.ves_id) AS ves, TRIM(a.cc_code) AS cc, TRIM(a.v_bay) AS bay, TRIM(i.container_no) AS no,
              TRIM(i.disc_load_trans_shift) AS mv, TRIM(i.yard_block) AS yb,
              TRIM(i.bay_slot) AS bs, TRIM(i.bay_row) AS br, TRIM(i.bay_tier) AS bt, TRIM(i.yard_slot) AS ys, i.ctr_size AS sz,
              TRIM(NVL(i.ctr_opr, i.agent)) AS line, TRIM(a.ctr_no) AS plan_no
         FROM core_assigned_plan_ctr a
         LEFT JOIN item i ON i.container_key = a.item_key
        WHERE a.active_yn = 'Y' AND a.ves_id IN (${Object.keys(binds).map((k) => ':' + k).join(', ')})
          AND TRIM(a.cc_code) IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM production_operator_new p
                           WHERE p.ves_id = a.ves_id AND p.container_key = a.item_key AND p.kode_alat = a.cc_code)
        ORDER BY a.job_seq NULLS LAST, a.ctr_no`,
      binds,
    );
  } catch (e) {
    console.warn('[dermaga] pekerjaan crane tidak terbaca:', e instanceof Error ? e.message : e);
    return;
  }
  for (const v of vessels) {
    const list: CraneJob[] = [];
    for (const r of rows) {
      if (str(r.VES) !== v.id || list.length >= MAX_JOBS) continue;
      const mv = str(r.MV).toUpperCase();
      list.push({
        cc: str(r.CC),
        no: str(r.NO) || str(r.PLAN_NO),
        // Lokasi di kapal dari ITEM.BAY_SLOT/BAY_ROW/BAY_TIER; V_BAY rencana sebagai cadangan.
        bay: Number.isFinite(num(r.BS)) ? num(r.BS) : Number.isFinite(num(r.BAY)) ? num(r.BAY) : null,
        row: Number.isFinite(num(r.BR)) ? num(r.BR) : null,
        tier: Number.isFinite(num(r.BT)) ? num(r.BT) : null,
        move: mv === 'LOAD' ? 'LOAD' : 'DISC',
        block: str(r.YB) || null,
        slot: Number.isFinite(num(r.YS)) ? num(r.YS) : null,
        size: num(r.SZ) >= 40 ? 40 : 20,
        line: str(r.LINE) || 'LAIN',
      });
    }
    v.jobs = list;
  }
}

/**
 * Rencana vs realisasi crane STS: rencana aktif CORE_ASSIGNED_PLAN_CTR dengan
 * CC_CODE = crane; realisasi = baris PRODUCTION_OPERATOR_NEW oleh crane yang
 * sama untuk kontainer yang sama (indeks VES_ID + CONTAINER_KEY).
 */
export async function readCraneWork(code: string): Promise<CraneWork> {
  const c = await borrowConnection();
  try {
    const r = await c.execute<Row>(
      `SELECT TRIM(a.ctr_no) AS ctr_no, TRIM(a.ves_id) AS ves_id, TRIM(a.v_bay) AS bay, TRIM(a.plan_code) AS plan_code,
              (SELECT MAX(p.update_time) FROM production_operator_new p
                WHERE p.ves_id = a.ves_id AND p.container_key = a.item_key AND p.kode_alat = a.cc_code) AS done_at
         FROM core_assigned_plan_ctr a
        WHERE a.active_yn = 'Y' AND TRIM(a.cc_code) = :code
        ORDER BY a.job_seq NULLS LAST, a.ctr_no`,
      { code },
      { outFormat: oracledb.OUT_FORMAT_OBJECT },
    );
    const items = (r.rows ?? []).map((x) => ({
      ctrNo: str(x.CTR_NO),
      vesId: str(x.VES_ID) || null,
      bay: str(x.BAY) || null,
      planCode: str(x.PLAN_CODE) || null,
      doneAt: iso(x.DONE_AT),
    }));
    return { code, total: items.length, done: items.filter((i) => i.doneAt).length, items };
  } finally {
    await c.close();
  }
}
