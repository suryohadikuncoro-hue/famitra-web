// Uji regresi Stok Opname untuk batch berkode kosong (laporan pemilik 31 Des 2026):
// Banyak stok awal dulu diinput lewat pembelian tanpa kode batch (kode_batch = '').
// Sebelumnya baris itu tidak muncul di halaman SO sehingga tidak bisa disesuaikan.
// Perbaikan:
// - opname.kandidat tidak lagi menyaring kode_batch kosong (semua batch barang aktif).
// - opname.simpan mengenali baris lewat ID_Batch sehingga kode batch kosong /
//   berspasi tetap cocok persis; jalur lama tanpa ID_Batch tidak berubah.
// - Frontend menampilkan baris batch kosong dengan label "Tanpa batch", ikut
//   dihitung/disimpan (mengirim ID_Batch), dan form Ubah stok Owner juga
//   mengirim ID_Batch.
// Tanpa kredensial, database, browser, atau jaringan.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const api = fs.readFileSync(path.join(root, 'supabase/functions/api/index.ts'), 'utf8');
const js = fs.readFileSync(path.join(root, 'public/js_master.js'), 'utf8');
const bagianOpname = js.slice(
  js.indexOf('/* --------------------------------------------------- Stok Opname'),
  js.indexOf('/* --------------------------------------------------- Pelanggan / CRM')
);

/** Ambil blok `if (...) { ... }` berimbang mulai dari penanda, melewati string
 *  dan komentar supaya kurung di dalamnya tidak ikut dihitung. */
function blokKode(teks, penanda) {
  const awal = teks.indexOf(penanda);
  assert.notEqual(awal, -1, 'penanda ada: ' + penanda);
  let dalam = 0;
  for (let i = teks.indexOf('{', awal); i < teks.length; i++) {
    const c = teks[i], n = teks[i + 1];
    if (c === '/' && n === '/') { const nl = teks.indexOf('\n', i); i = nl < 0 ? teks.length : nl; continue; }
    if (c === '/' && n === '*') { const e = teks.indexOf('*/', i); i = e < 0 ? teks.length : e + 2; continue; }
    if (c === "'" || c === '"' || c === '`') {
      let j = i + 1;
      while (j < teks.length && teks[j] !== c) { if (teks[j] === '\\') j++; j++; }
      i = j; continue;
    }
    if (c === '{') dalam++;
    else if (c === '}') { dalam--; if (dalam === 0) return teks.slice(awal, i + 1); }
  }
  throw new Error('kurung kurawal tidak berimbang: ' + penanda);
}

/** Ambil sumber satu fungsi JS (bukan TS) dari js_master.js. */
function sumberFungsi(nama) {
  const awal = js.indexOf('function ' + nama + '(');
  assert.notEqual(awal, -1, 'fungsi ' + nama + ' ada');
  let dalam = 0;
  for (let i = js.indexOf('{', awal); i < js.length; i++) {
    const c = js[i], n = js[i + 1];
    if (c === "'" || c === '"') {
      let j = i + 1;
      while (j < js.length && js[j] !== c) { if (js[j] === '\\') j++; j++; }
      i = j; continue;
    }
    if (c === '{') dalam++;
    else if (c === '}') { dalam--; if (dalam === 0) return js.slice(awal, i + 1); }
  }
  throw new Error('fungsi ' + nama + ' tidak tertutup');
}

/* ====================================================================== */
/* Bagian A: API — opname.kandidat & opname.simpan                         */
/* ====================================================================== */

test('opname.kandidat: batch kode kosong tidak disaring keluar; barang nonaktif tetap tidak ikut', () => {
  const h = blokKode(api, 'if (name === "opname.kandidat") {');
  assert.doesNotMatch(h, /kode_batch=neq\.|kode_batch=not\.is\.null/, 'tidak ada filter yang membuang batch kosong');
  assert.match(h, /const filterKandidat = `cabang_id=eq\.\$\{cab\}&master_barang\.cabang_id=eq\.\$\{cab\}&master_barang\.aktif=eq\.YA`;/);
  assert.match(h, /select=id_batch,kode_obat,kode_batch,expired_date,master_barang!inner\(nama_obat\)/, 'ID_Batch tetap dikirim untuk mengenali baris');
  assert.match(h, /Kode_Batch: b\.kode_batch,/, 'kode batch kosong dikirim apa adanya');
  assert.match(h, /Belum_Ada_Batch: false/);
});

test('opname.setujui & opname.pratinjau tetap cocok dengan kode batch kosong (eq. → string kosong)', () => {
  for (const [awal, akhir] of [
    ['if (name === "opname.pratinjau") {', 'if (name === "log.list") {'],
    ['if (name === "opname.setujui") {', 'if (name === "opname.tolak") {']
  ]) {
    const a = api.indexOf(awal), b = api.indexOf(akhir, a + 1);
    assert.ok(a !== -1 && b > a, 'blok ' + awal + ' ada');
    const h = api.slice(a, b);
    assert.match(h, /kode_batch=eq\.\$\{encodeURIComponent\(so\.kode_batch\)\}/, 'memakai kode batch tersimpan (termasuk "kosong")');
    assert.doesNotMatch(h, /if \(!so\.kode_batch\)|!String\(so\.kode_batch/, 'tidak menolak kode batch kosong');
  }
});

test('opname.simpan: memakai ID_Batch, kode batch diambil persis dari stok_batch, PATCH per id_batch', () => {
  const h = blokKode(api, 'if (name === "opname.simpan") {');
  assert.match(h, /const idBatch = String\(data\.ID_Batch \|\| ""\)\.trim\(\);/);
  assert.match(h, /if \(!idBatch && \(!kodeObat \|\| !kodeBatch\)\) throw new Error\("Kode obat dan kode batch wajib diisi\."\);/);
  assert.match(h, /\?id_batch=eq\.\$\{encodeURIComponent\(idBatch\)\}&cabang_id=eq\.\$\{encodeURIComponent\(cabang\)\}&select=id_batch,kode_obat,kode_batch,stok_real/);
  assert.match(h, /kodeBatch = String\(b\.kode_batch == null \? "" : b\.kode_batch\);/, 'tidak di-trim: kode kosong/berspasi disimpan persis');
  assert.match(h, /const u = await db\("stok_batch", `\?id_batch=eq\.\$\{encodeURIComponent\(b\.id_batch\)\}&cabang_id=eq\.\$\{encodeURIComponent\(cabang\)\}`/, 'update stok per id_batch');
  assert.match(h, /method: "PATCH", body: JSON\.stringify\(\{ stok_real: fisik \}\)/, 'body PATCH dan log audit tetap sama');
});

// Mini tiruan PostgREST untuk handler opname.simpan: cocokkan parameter eq. pada
// query string, termasuk nilai kosong (`kode_batch=eq.&...`).
function lingkunganSimpan(dataset) {
  const panggilan = [];
  const ctx = vm.createContext({
    headers: { 'Content-Type': 'application/json' },
    cabangSesi: (s) => s.cabang_id,
    today: () => '2026-12-31',
    ctxHdr: (s, sumber) => ({ 'x-famitra-sumber': sumber }),
    one: async (table, query) => {
      panggilan.push({ jenis: 'one', table, query });
      const ambil = (nama) => {
        const m = new RegExp('[?&]' + nama + '=eq\\.([^&]*)').exec(query);
        return m ? decodeURIComponent(m[1]) : null;
      };
      const cocok = (r, kunci) => kunci.every((k) => ambil(k) === null || String(r[k] == null ? '' : r[k]) === ambil(k));
      if (table === 'stok_batch') return (dataset.batches || []).find((r) => cocok(r, ['cabang_id', 'id_batch', 'kode_obat', 'kode_batch'])) || null;
      if (table === 'stok_opname' && /[?&]status=eq\.MENUNGGU/.test(query)) return (dataset.pending || []).find((r) => cocok(r, ['cabang_id', 'kode_obat', 'kode_batch'])) || null;
      return null;
    },
    db: async (table, query, init) => {
      panggilan.push({ jenis: 'db', table, query, init: init || {} });
      return { ok: true, text: async () => '', json: async () => [] };
    }
  });
  vm.runInContext('async function simpan(name, data, s) {\n' + blokKode(api, 'if (name === "opname.simpan") {') + '\n}', ctx);
  return { ctx, panggilan };
}

const OWNER = { role: 'Owner', username: 'owner1', cabang_id: 'KARLA' };
const KASIR = { role: 'Kasir', username: 'kasir1', cabang_id: 'KARLA' };
const KOSONG = { cabang_id: 'KARLA', id_batch: 'BT-KOSONG', kode_obat: 'ANT-TAB', kode_batch: '', stok_real: 10 };

async function tangkap(p) { try { await p; } catch (e) { return e; } assert.fail('seharusnya gagal'); }
const postDari = (panggilan) => panggilan.filter((p) => p.jenis === 'db' && p.init.method === 'POST').map((p) => JSON.parse(p.init.body));
const patchDari = (panggilan) => panggilan.filter((p) => p.jenis === 'db' && p.init.method === 'PATCH');

test('simpan SO Kasir: batch kode kosong lewat ID_Batch → usulan MENUNGGU, stok tidak diubah', async () => {
  const { ctx, panggilan } = lingkunganSimpan({ batches: [KOSONG] });
  const hasil = await ctx.simpan('opname.simpan', { ID_Batch: 'BT-KOSONG', Kode_Obat: 'ANT-TAB', Kode_Batch: '', Stok_Fisik: 12, Keterangan: 'SO Desember' }, KASIR);
  assert.match(hasil.ID, /^OP-/);
  const post = postDari(panggilan);
  assert.equal(post.length, 1, 'satu catatan stok_opname ditulis');
  assert.equal(post[0].kode_obat, 'ANT-TAB');
  assert.equal(post[0].kode_batch, '', 'kode batch kosong disimpan apa adanya');
  assert.equal(post[0].stok_fisik, 12);
  assert.equal(post[0].status, 'MENUNGGU');
  assert.equal(patchDari(panggilan).length, 0, 'Kasir tidak mengubah stok_batch');
});

test('simpan SO Owner: batch kode kosong → DISETUJUI, stok_batch di-PATCH per id_batch', async () => {
  const { ctx, panggilan } = lingkunganSimpan({ batches: [KOSONG] });
  await ctx.simpan('opname.simpan', { ID_Batch: 'BT-KOSONG', Stok_Fisik: 7, Keterangan: 'koreksi stok awal' }, OWNER);
  const post = postDari(panggilan);
  assert.equal(post[0].status, 'DISETUJUI');
  assert.equal(post[0].kode_batch, '');
  assert.equal(post[0].stok_sistem, 10);
  assert.equal(post[0].selisih, -3);
  const patch = patchDari(panggilan);
  assert.equal(patch.length, 1);
  assert.equal(patch[0].table, 'stok_batch');
  assert.equal(patch[0].query, '?id_batch=eq.BT-KOSONG&cabang_id=eq.KARLA');
  assert.equal(JSON.parse(patch[0].init.body).stok_real, 7);
  assert.equal(patch[0].init.headers['x-famitra-sumber'], 'STOK_OPNAME', 'log audit tetap berkonteks');
});

test('simpan SO: kode batch berspasi (mis. " 8528") disimpan persis walau klien mengirim versi ter-trim', async () => {
  const batch = { cabang_id: 'KARLA', id_batch: 'BT-SPASI', kode_obat: 'XYZ', kode_batch: ' 8528', stok_real: 9 };
  const { ctx, panggilan } = lingkunganSimpan({ batches: [batch] });
  await ctx.simpan('opname.simpan', { ID_Batch: 'BT-SPASI', Kode_Obat: 'XYZ', Kode_Batch: '8528', Stok_Fisik: 9, Keterangan: 'Cocokkan fisik' }, OWNER);
  const post = postDari(panggilan);
  assert.equal(post[0].kode_batch, ' 8528', 'kode tersimpan dipakai, bukan versi trim dari klien');
  assert.equal(post[0].selisih, 0);
  assert.equal(patchDari(panggilan)[0].query, '?id_batch=eq.BT-SPASI&cabang_id=eq.KARLA');
});

test('simpan SO: usulan ganda untuk batch kosong yang sama ditolak', async () => {
  const { ctx } = lingkunganSimpan({ batches: [KOSONG], pending: [{ cabang_id: 'KARLA', kode_obat: 'ANT-TAB', kode_batch: '' }] });
  const e = await tangkap(ctx.simpan('opname.simpan', { ID_Batch: 'BT-KOSONG', Stok_Fisik: 12, Keterangan: 'SO' }, KASIR));
  assert.match(e.message, /masih punya usulan SO yang menunggu persetujuan Owner/);
});

test('simpan SO: ID_Batch cabang lain ditolak', async () => {
  const { ctx } = lingkunganSimpan({ batches: [Object.assign({}, KOSONG, { cabang_id: 'PULE' })] });
  const e = await tangkap(ctx.simpan('opname.simpan', { ID_Batch: 'BT-KOSONG', Stok_Fisik: 12, Keterangan: 'SO' }, KASIR));
  assert.match(e.message, /Batch stok tidak ditemukan pada cabang aktif/);
});

test('simpan SO: jalur lama tanpa ID_Batch tetap mewajibkan kode batch & tetap jalan bila terisi', async () => {
  const b1 = { cabang_id: 'KARLA', id_batch: 'BT-B1', kode_obat: 'OB1', kode_batch: 'B1', stok_real: 5 };
  const { ctx, panggilan } = lingkunganSimpan({ batches: [b1, KOSONG] });
  const e = await tangkap(ctx.simpan('opname.simpan', { Kode_Obat: 'ANT-TAB', Kode_Batch: '', Stok_Fisik: 12, Keterangan: 'SO' }, OWNER));
  assert.match(e.message, /Kode obat dan kode batch wajib diisi/);
  await ctx.simpan('opname.simpan', { Kode_Obat: 'OB1', Kode_Batch: 'B1', Stok_Fisik: 6, Keterangan: 'koreksi' }, OWNER);
  const post = postDari(panggilan);
  assert.equal(post[0].kode_batch, 'B1');
  assert.equal(patchDari(panggilan)[0].query, '?id_batch=eq.BT-B1&cabang_id=eq.KARLA');
});

test('simpan SO: selisih wajib beralasan; validasi stok fisik tetap sama', async () => {
  const { ctx } = lingkunganSimpan({ batches: [KOSONG] });
  let e = await tangkap(ctx.simpan('opname.simpan', { ID_Batch: 'BT-KOSONG', Stok_Fisik: 7, Keterangan: '  ' }, OWNER));
  assert.match(e.message, /Alasan wajib diisi bila ada selisih stok/);
  for (const fisik of ['', -1, 1.5, null]) {
    e = await tangkap(ctx.simpan('opname.simpan', { ID_Batch: 'BT-KOSONG', Stok_Fisik: fisik, Keterangan: 'x' }, OWNER));
    assert.match(e.message, /Stok fisik harus berupa bilangan bulat nol atau lebih/);
  }
  // Tanpa selisih (fisik = sistem) tidak wajib alasan.
  const ok = await ctx.simpan('opname.simpan', { ID_Batch: 'BT-KOSONG', Stok_Fisik: 10, Keterangan: '' }, OWNER);
  assert.match(ok.ID, /^OP-/);
});

/* ====================================================================== */
/* Bagian B: Frontend — label, daftar SO, simpan, Ubah stok Owner          */
/* ====================================================================== */

test('opnameBatchLabel: kode kosong/spasi saja jadi "Tanpa batch"; kode terisi apa adanya', () => {
  const ctx = vm.createContext({});
  vm.runInContext(sumberFungsi('opnameBatchLabel'), ctx);
  for (const kosong of ['', '   ', null, undefined]) assert.equal(ctx.opnameBatchLabel(kosong), 'Tanpa batch');
  assert.equal(ctx.opnameBatchLabel('B1'), 'B1');
  assert.equal(ctx.opnameBatchLabel(' 8528'), ' 8528');
  assert.equal(ctx.opnameBatchLabel(0), '0');
});

test('muatOpnameKerja tidak membuang baris ber-kode batch kosong; tampil "Tanpa batch"', () => {
  const f = sumberFungsi('muatOpnameKerja');
  assert.doesNotMatch(f, /String\(r\.Kode_Batch \|\| ''\)\.trim\(\)/, 'tidak ada lagi syarat kode batch terisi');
  assert.match(f, /if \(!r\.Belum_Ada_Batch\) \{/);
  assert.match(bagianOpname, /<strong>' \+ esc\(opnameBatchLabel\(r\.Kode_Batch\)\) \+ '<\/strong>/, 'kolom batch memakai label');
});

test('layar SO memakai label batch di input, riwayat, persetujuan, dan popup', () => {
  for (const nama of ['opnameInput', 'renderOpnameRows', 'simpanHasilOpname', 'renderOpnameApproval', 'setujuiOpname', 'tolakOpname', 'tampilkanRiwayatOpname']) {
    assert.match(sumberFungsi(nama), /opnameBatchLabel\(/, nama + ' memakai opnameBatchLabel');
  }
});

// Mini DOM secukupnya (pola sama dengan so-filter.test.cjs) untuk muatOpnameKerja.
function lingkunganDaftar() {
  const dom = {
    opKpi: { innerHTML: '' }, opSaveHint: { textContent: '' }, opEmpty: { hidden: false, textContent: '' },
    opProgress: { innerHTML: '' }, opPager: { innerHTML: '', onclick: null },
    opCari: { value: '' }, opSort: { value: 'nama' }, opFilter: { value: 'belum', onchange: null }
  };
  const body = { _h: '', inputs: [], querySelectorAll(sel) { return sel === '.op-qty' ? this.inputs.slice() : []; } };
  function buatInput(idx) {
    const status = { innerHTML: '' };
    const tr = { querySelector: () => status, parentNode: { removeChild() {} } };
    const inp = { dataset: { opIndex: String(idx) }, value: '', oninput: null, onchange: null, closest: () => tr, _status: status };
    return inp;
  }
  Object.defineProperty(body, 'innerHTML', {
    set(v) {
      this._h = v; const arr = []; const re = /<input[^>]*>/g; let m;
      while ((m = re.exec(v))) {
        const idx = m[0].match(/data-op-index="(\d+)"/); if (!idx) continue;
        const inp = buatInput(Number(idx[1]));
        const nilai = m[0].match(/value="([^"]*)"/); inp.value = nilai ? nilai[1] : '';
        arr.push(inp);
      }
      this.inputs = arr;
    },
    get() { return this._h; }
  });
  dom.opBody = body;
  const simpanan = {};
  const ctx = vm.createContext({
    document: { getElementById: (id) => dom[id] || null },
    val: (id) => (dom[id] ? String(dom[id].value == null ? '' : dom[id].value).trim() : ''),
    esc: (v) => String(v == null ? '' : v),
    angka: (n) => String(n), tglIndo: (s) => String(s || '—'),
    localStorage: {
      getItem: (k) => (Object.prototype.hasOwnProperty.call(simpanan, k) ? simpanan[k] : null),
      setItem: (k, v) => { simpanan[k] = String(v); }, removeItem: (k) => { delete simpanan[k]; }
    },
    api: () => Promise.resolve({ rows: [], total: 0, total_semua: 0 }),
    OPNAME_ROWS: [], OPNAME_FILTER: 'belum', OPNAME_DRAFT: {}, OPNAME_TOTAL: 0, OPNAME_TOTAL_SEMUA: 0,
    OPNAME_TERSIMPAN_HARI_INI: {}, OPNAME_TANGGAL: '2026-12-31', OPNAME_PAGE: 0, OPNAME_LIMIT: 50, OPNAME_REQ: 0,
    setTimeout, clearTimeout, Number, Math, String, Object, Promise, isFinite
  });
  const fungsi = ['opnameKey', 'opnameBatchLabel', 'opnameIsCounted', 'opnameIsValid', 'opnameDraftRows', 'opnameTanggalHariIni',
    'opnameJumlahTerhitung', 'opnameDraftKey', 'opnameDraftLegacyKey', 'opnameMuatDraft', 'opnameSimpanDraft',
    'opnameBarisCocokFilter', 'opnameInfoTotal', 'gambarProgresOpname', 'opnameVisibleRows', 'opnameBadge', 'opnameInput',
    'renderOpnameKpi', 'renderOpnameRows', 'gambarPagerOpname', 'muatOpnameKerja'];
  for (const nama of fungsi) vm.runInContext(sumberFungsi(nama), ctx);
  return { ctx, dom, body, simpanan };
}

test('daftar SO: batch kosong ikut tampil, bisa diisi, dicari "tanpa", dan dipulihkan dari hasil tersimpan', async () => {
  const { ctx, body, dom, simpanan } = lingkunganDaftar();
  ctx.api = (nama) => Promise.resolve(nama === 'opname.kandidat' ? {
    tanggal: '2026-12-31', total: 2, total_semua: 2,
    rows: [
      { ID_Batch: 'BT-KOSONG', Kode_Obat: 'ANT-TAB', Nama_Obat: 'Antimo Tablet', Kode_Batch: '', Expired_Date: '2031-04-30', Belum_Ada_Batch: false, Status_SO: 'MENUNGGU', Stok_Fisik: 12 },
      { ID_Batch: 'BT-2', Kode_Obat: 'BETA', Nama_Obat: 'Beta', Kode_Batch: 'B2', Expired_Date: '2027-01-01', Belum_Ada_Batch: false }
    ],
    tersimpan_hari_ini: [
      { Kode_Obat: 'ANT-TAB', Kode_Batch: '', Status: 'MENUNGGU' }
    ]
  } : []);
  ctx.muatOpnameKerja(0);
  await new Promise((r) => setImmediate(r));

  assert.equal(ctx.OPNAME_ROWS.length, 2, 'baris batch kosong tidak dibuang');
  assert.equal(ctx.OPNAME_ROWS[0].ID_Batch, 'BT-KOSONG');
  assert.equal(ctx.OPNAME_ROWS[0]._so_status, 'MENUNGGU', 'status tersimpan hari ini terbaca untuk kunci kode kosong');
  assert.equal(ctx.OPNAME_ROWS[0]._fisik, '12', 'fisik tersimpan dipulihkan');
  // Filter bawaan "Belum dihitung": baris tersimpan (batch kosong) tidak tampil, Beta tampil.
  assert.equal(body.inputs.length, 1, 'filter Belum dihitung hanya menyisakan baris Beta');
  // Tampilkan semua: baris batch kosong muncul dengan labelnya dan terkunci.
  ctx.OPNAME_FILTER = 'semua';
  ctx.renderOpnameRows();
  assert.match(body.innerHTML, /Tanpa batch/);
  assert.match(body.innerHTML, /ED 2031-04-30/);
  assert.match(body.innerHTML, /menunggu persetujuan/);
  assert.match(body.innerHTML, /data-op-index="0"[^>]*readonly/, 'hasil tersimpan terkunci');
  assert.match(body._h, /aria-label="Stok fisik Antimo Tablet batch Tanpa batch"/);
  const idxBeta = ctx.OPNAME_ROWS.findIndex((r) => r.Kode_Obat === 'BETA');
  const inpBeta = body.inputs.find((x) => Number(x.dataset.opIndex) === idxBeta);
  assert.ok(inpBeta, 'input baris Beta ada');
  inpBeta.value = '3';
  inpBeta.oninput.call(inpBeta);
  assert.equal(ctx.OPNAME_DRAFT['BETA|B2']._fisik, '3');
  assert.equal(ctx.OPNAME_DRAFT['BETA|B2'].ID_Batch, 'BT-2');

  // Cari "tanpa" → hanya baris ber-kode batch kosong yang cocok.
  dom.opCari.value = 'tanpa';
  const terlihat = ctx.opnameVisibleRows();
  assert.equal(terlihat.length, 1);
  assert.equal(terlihat[0].Kode_Obat, 'ANT-TAB');
  assert.ok(simpanan);
});

test('simpan SO dari draft batch kosong: ringkasan "Tanpa batch" dan payload menyertakan ID_Batch', async () => {
  const state = { modal: null, api: [], toast: [], tutup: 0, muat: 0, riwayat: 0 };
  const ctx = vm.createContext({
    OPNAME_DRAFT: { 'ANT-TAB|': { ID_Batch: 'BT-KOSONG', Kode_Obat: 'ANT-TAB', Kode_Batch: '', Nama_Obat: 'Antimo Tablet', _fisik: '5' } },
    OPNAME_TERSIMPAN_HARI_INI: {},
    esc: (v) => String(v == null ? '' : v), angka: (n) => String(n),
    modalBuka: (judul, html, aksi) => { state.modal = { judul, html, aksi }; },
    modalTutup: () => { state.tutup++; }, toast: (p) => { state.toast.push(p); },
    val: (id) => (id === 'opAlasan' ? 'SO Desember 2026' : ''),
    api: (nama, data) => { state.api.push({ nama, data }); return Promise.resolve(true); },
    document: { getElementById: () => ({ focus() {} }) },
    muatOpnameKerja: () => { state.muat++; }, muatRiwayatOpname: () => { state.riwayat++; },
    Promise, Number, Math, String, Object
  });
  for (const nama of ['opnameKey', 'opnameBatchLabel', 'opnameIsCounted', 'opnameIsValid', 'opnameDraftRows', 'simpanHasilOpname']) {
    vm.runInContext(sumberFungsi(nama), ctx);
  }
  ctx.simpanHasilOpname();
  assert.match(state.modal.html, /Antimo Tablet · Tanpa batch — 5 unit/);
  const tombol = state.modal.aksi.find((a) => a.label === 'Simpan hasil SO');
  tombol.aksi.call({ disabled: false, textContent: '' });
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));
  assert.equal(state.api.length, 1);
  assert.equal(state.api[0].nama, 'opname.simpan');
  assert.deepEqual(JSON.parse(JSON.stringify(state.api[0].data)), {
    Kode_Obat: 'ANT-TAB', Kode_Batch: '', Stok_Fisik: 5, Keterangan: 'SO Desember 2026', ID_Batch: 'BT-KOSONG'
  });
  assert.deepEqual(Object.keys(ctx.OPNAME_DRAFT), [], 'draft tersimpan & dihapus');
  assert.equal(ctx.OPNAME_TERSIMPAN_HARI_INI['ANT-TAB|'].Status, 'MENUNGGU');
});

test('draft lama tanpa ID_Batch tetap dikirim tanpa field ID_Batch (kompatibel)', async () => {
  const state = { api: [], modal: null };
  const ctx = vm.createContext({
    OPNAME_DRAFT: { 'A|B1': { Kode_Obat: 'A', Kode_Batch: 'B1', Nama_Obat: 'Alfa', _fisik: '4' } },
    OPNAME_TERSIMPAN_HARI_INI: {},
    esc: (v) => String(v == null ? '' : v), angka: (n) => String(n),
    modalBuka: (j, h, a) => { state.modal = { judul: j, html: h, aksi: a }; },
    modalTutup: () => {}, toast: () => {}, val: () => 'SO',
    api: (nama, data) => { state.api.push(data); return Promise.resolve(true); },
    document: { getElementById: () => ({ focus() {} }) },
    muatOpnameKerja: () => {}, muatRiwayatOpname: () => {},
    Promise, Number, Math, String, Object
  });
  for (const nama of ['opnameKey', 'opnameBatchLabel', 'opnameIsCounted', 'opnameIsValid', 'opnameDraftRows', 'simpanHasilOpname']) {
    vm.runInContext(sumberFungsi(nama), ctx);
  }
  ctx.simpanHasilOpname();
  state.modal.aksi.find((a) => a.label === 'Simpan hasil SO').aksi.call({ disabled: false, textContent: '' });
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(JSON.parse(JSON.stringify(state.api[0])), { Kode_Obat: 'A', Kode_Batch: 'B1', Stok_Fisik: 4, Keterangan: 'SO' });
});

test('Ubah stok Owner di Master Barang: baris batch kosong ikut terkirim dengan ID_Batch', async () => {
  const form = sumberFungsi('formStokBarang');
  assert.match(form, /data-id-batch="' \+ esc\(s\.ID_Batch \|\| ''\) \+ '"/);
  assert.match(form, /esc\(opnameBatchLabel\(s\.Kode_Batch\)\)/);
  const simpan = sumberFungsi('simpanStokBarang');
  assert.match(simpan, /ID_Batch: u\.id \|\| '', Kode_Obat: kode, Kode_Batch: u\.batch, Stok_Fisik: u\.fisik/);

  const panggilan = [];
  const inputs = [
    { value: '12', dataset: { sistem: '10', batch: '', idBatch: 'BT-KOSONG' }, focus() {} },
    { value: '5', dataset: { sistem: '5', batch: 'B2', idBatch: 'BT-2' }, focus() {} }
  ];
  const ctx = vm.createContext({
    document: { querySelectorAll: () => inputs, getElementById: () => ({ focus() {} }) },
    val: (id) => (id === 'stkAlasan' ? 'hitung ulang' : ''),
    toast: () => {}, modalTutup: () => {}, muatBarang: () => {},
    api: (nama, data) => { panggilan.push({ nama, data }); return Promise.resolve(true); },
    isFinite, Number, Math, Promise, Object
  });
  vm.runInContext(simpan, ctx);
  ctx.simpanStokBarang('ANT-TAB', { disabled: false, textContent: 'Simpan stok' });
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));
  assert.equal(panggilan.length, 1, 'hanya batch yang berubah dikirim');
  assert.equal(panggilan[0].nama, 'stok.ubah');
  assert.deepEqual(JSON.parse(JSON.stringify(panggilan[0].data)), {
    ID_Batch: 'BT-KOSONG', Kode_Obat: 'ANT-TAB', Kode_Batch: '', Stok_Fisik: 12,
    Keterangan: 'Ubah stok dari Master Barang: hitung ulang'
  });
});
