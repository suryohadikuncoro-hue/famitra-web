// Uji regresi persetujuan massal usulan SO tanpa selisih (permintaan pemilik 31 Des 2026):
// Owner tidak mungkin menyetujui satu per satu usulan yang jumlahnya ratusan.
// - opname.pratinjauMassal (Owner): hitung ulang stok sistem LIVE; pisahkan usulan
//   MENUNGGU menjadi `siap` (selisih tepat 0) dan `berselisih` (selisih ≠ 0 /
//   batch hilang) untuk ditinjau manual.
// - opname.setujuiMassal (Owner): verifikasi ULANG tiap ID; hanya selisih 0 yang
//   disetujui (stok tetap), yang lain dilewati dan tetap MENUNGGU. Maks 50 ID/panggilan.
// - Frontend Owner: tombol "Setujui semua tanpa selisih" + konfirmasi + kirim bertahap.
// - opname.list Owner: semua usulan MENUNGGU ikut dikirim walau riwayat > 200 baris.
// Tanpa kredensial, database, browser, atau jaringan.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const api = fs.readFileSync(path.join(root, 'supabase/functions/api/index.ts'), 'utf8');
const js = fs.readFileSync(path.join(root, 'public/js_master.js'), 'utf8');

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

function sumberFungsi(nama) {
  const awal = js.indexOf('function ' + nama + '(');
  assert.notEqual(awal, -1, 'fungsi ' + nama + ' ada');
  let dalam = 0;
  for (let i = js.indexOf('{', awal); i < js.length; i++) {
    const c = js[i];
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
/* Bagian A: API                                                           */
/* ====================================================================== */

test('PERM: pratinjauMassal & setujuiMassal hanya Owner', () => {
  assert.ok(api.includes('"opname.pratinjauMassal": ["Owner"]'));
  assert.ok(api.includes('"opname.setujuiMassal": ["Owner"]'));
  for (const nama of ['opname.pratinjauMassal', 'opname.setujuiMassal']) {
    const baris = api.split('\n').find((b) => b.includes('"' + nama + '"'));
    assert.ok(baris && !/Kasir|Apoteker/.test(baris), nama + ' tidak diberikan ke role lain');
  }
});

test('opname.pratinjauMassal: baca semua MENUNGGU cabang sesi, stok live, pisahkan selisih 0 vs bukan', () => {
  const h = blokKode(api, 'if (name === "opname.pratinjauMassal") {');
  assert.match(h, /const cabang = cabangSesi\(s\), cab = encodeURIComponent\(cabang\);/);
  assert.match(h, /semua\("stok_opname", `\?cabang_id=eq\.\$\{cab\}&status=eq\.MENUNGGU&select=\*&order=diajukan_at\.asc,id\.asc`\)/);
  assert.match(h, /semuaStokBatchKode\(cab, kodeTunggu, "kode_obat,kode_batch,stok_real"\)/, 'kode obat diambil per potongan POTONG_IN agar URL tidak kepanjangan');
  assert.doesNotMatch(h, /kode_obat=in\.\(\$\{daftarIn\(kodeTunggu\)\}\)/, 'tidak ada satu URL in.(...) untuk semua kode');
  assert.match(h, /const selisih = sistem === null \? null : fisik - sistem;/);
  assert.match(h, /if \(selisih === 0\) siap\.push\(info\);/);
  assert.match(h, /else berselisih\.push\(\{ \.\.\.info, Stok_Sistem: sistem, Selisih: selisih \}\);/);
  assert.match(h, /return \{ total_menunggu: tunggu\.length, siap, berselisih \};/);
});

test('opname.setujuiMassal: verifikasi ulang, hanya selisih 0, PATCH per id_batch + log audit', () => {
  const h = blokKode(api, 'if (name === "opname.setujuiMassal") {');
  assert.match(h, /const ids = Array\.isArray\(data\.IDs\) \? data\.IDs\.map\(\(x\) => String\(x \|\| ""\)\.trim\(\)\)\.filter\(Boolean\) : \[\];/);
  assert.match(h, /if \(!ids\.length\) throw new Error\("Daftar ID usulan wajib diisi\."\);/);
  assert.match(h, /if \(ids\.length > 50\) throw new Error\("Maksimal 50 usulan per permintaan\."\);/);
  assert.match(h, /if \(so\.status !== "MENUNGGU"\) \{ dilewati\.push/);
  assert.match(h, /if \(selisih !== 0\) \{ dilewati\.push\(\{ ID: id, Alasan: "Ada selisih "/);
  assert.match(h, /status: "DISETUJUI", stok_sistem: sistem, selisih, diputuskan_oleh: s\.username, diputuskan_at: diputuskanAt/);
  assert.match(h, /\?id_batch=eq\.\$\{encodeURIComponent\(b\.id_batch\)\}&cabang_id=eq\.\$\{cab\}`[\s\S]*?ctxHdr\(s, "PERSETUJUAN_SO", id, so\.keterangan \|\| ""\)/);
  assert.match(h, /return \{ diproses: ids\.length, disetujui, dilewati \};/);
});

test('opname.list Owner: usulan MENUNGGU di luar 200 riwayat tetap ikut dikirim', () => {
  const a = api.indexOf('if (name === "opname.list")');
  const b = api.indexOf('stok.ubah (Ubah stok di Master Barang)', a);
  const h = api.slice(a, b);
  assert.match(h, /if \(lihatStok\) \{\s*const adaId = new Set\(daftar\.map\(\(x\) => x\.id\)\);/);
  assert.match(h, /semua\("stok_opname", `\?cabang_id=eq\.\$\{encodeURIComponent\(cabang\)\}&status=eq\.MENUNGGU&select=\*&order=diajukan_at\.desc,id\.desc`\)/);
  assert.match(h, /for \(const x of tungguLengkap\) if \(!adaId\.has\(x\.id\)\) daftar\.push\(x\);/);
});

// Mini tiruan PostgREST untuk dua handler massal.
function lingkunganMassal(dataset) {
  const panggilan = [];
  const ambilEq = (query, nama) => {
    const m = new RegExp('[?&]' + nama + '=eq\\.([^&]*)').exec(query);
    return m ? decodeURIComponent(m[1]) : null;
  };
  const ambilIn = (query, nama) => {
    const m = new RegExp('[?&]' + nama + '=in\\.\\(([^)]*)\\)').exec(query);
    if (!m) return null;
    return m[1].split(',').map((x) => decodeURIComponent(x).replace(/^"|"$/g, ''));
  };
  const cocokEq = (r, query, kolom) => kolom.every((k) => ambilEq(query, k) === null || String(r[k] == null ? '' : r[k]) === ambilEq(query, k));
  const ctx = vm.createContext({
    headers: { 'Content-Type': 'application/json' },
    cabangSesi: (s) => s.cabang_id,
    ctxHdr: (s, sumber, ref, alasan) => ({ 'x-famitra-sumber': sumber, 'x-famitra-ref': ref }),
    daftarIn: (arr) => arr.map((v) => encodeURIComponent('"' + String(v).replace(/"/g, '\\"') + '"')).join(','),
    one: async (table, query) => {
      panggilan.push({ jenis: 'one', table, query });
      if (table === 'stok_opname') return (dataset.opname || []).find((r) => cocokEq(r, query, ['id', 'cabang_id'])) || null;
      if (table === 'stok_batch') return (dataset.batches || []).find((r) => cocokEq(r, query, ['cabang_id', 'kode_obat', 'kode_batch'])) || null;
      return null;
    },
    semua: async (table, query) => {
      panggilan.push({ jenis: 'semua', table, query });
      if (table === 'stok_opname') return (dataset.opname || []).filter((r) => cocokEq(r, query, ['cabang_id', 'status']));
      if (table === 'stok_batch') {
        const kode = ambilIn(query, 'kode_obat');
        return (dataset.batches || []).filter((r) => cocokEq(r, query, ['cabang_id']) && (!kode || kode.includes(r.kode_obat)));
      }
      return [];
    },
    db: async (table, query, init) => {
      panggilan.push({ jenis: 'db', table, query, init: init || {} });
      return { ok: true, text: async () => '', json: async () => [] };
    }
  });
  // Helper pengambil stok per potongan kode (POTONG_IN) yang dipakai pratinjauMassal.
  vm.runInContext(/var POTONG_IN = \d+;/.exec(api)[0], ctx);
  vm.runInContext(blokKode(api, 'async function semuaStokBatchKode('), ctx);
  vm.runInContext(
    'async function aksi(name, data, s) {\n' +
    blokKode(api, 'if (name === "opname.pratinjauMassal") {') + '\n' +
    blokKode(api, 'if (name === "opname.setujuiMassal") {') + '\n}', ctx);
  return { ctx, panggilan };
}

const OWNER_KARLA = { role: 'Owner', username: 'owner1', cabang_id: 'KARLA' };
function dataContoh() {
  return {
    opname: [
      { id: 'OP-1', cabang_id: 'KARLA', kode_obat: 'ANT-TAB', kode_batch: '', stok_fisik: 10, stok_sistem: 0, selisih: 0, keterangan: 'SO Des', petugas: 'kasir1', status: 'MENUNGGU', tanggal: '2026-12-31' },
      { id: 'OP-2', cabang_id: 'KARLA', kode_obat: 'BETA', kode_batch: 'B2', stok_fisik: 8, stok_sistem: 0, selisih: 0, keterangan: 'SO Des', petugas: 'kasir1', status: 'MENUNGGU', tanggal: '2026-12-31' },
      { id: 'OP-3', cabang_id: 'KARLA', kode_obat: 'GAMMA', kode_batch: 'B3', stok_fisik: 4, stok_sistem: 0, selisih: 0, keterangan: 'SO Des', petugas: 'kasir2', status: 'MENUNGGU', tanggal: '2026-12-31' },
      { id: 'OP-4', cabang_id: 'KARLA', kode_obat: 'DELTA', kode_batch: 'B4', stok_fisik: 9, stok_sistem: 9, selisih: 0, keterangan: 'SO Des', petugas: 'kasir2', status: 'DISETUJUI', tanggal: '2026-12-31' },
      { id: 'OP-5', cabang_id: 'PULE', kode_obat: 'ANT-TAB', kode_batch: '', stok_fisik: 10, stok_sistem: 0, selisih: 0, keterangan: 'SO Des', petugas: 'kasir3', status: 'MENUNGGU', tanggal: '2026-12-31' }
    ],
    batches: [
      { cabang_id: 'KARLA', id_batch: 'BT-KOSONG', kode_obat: 'ANT-TAB', kode_batch: '', stok_real: 10 },
      { cabang_id: 'KARLA', id_batch: 'BT-B2', kode_obat: 'BETA', kode_batch: 'B2', stok_real: 10 },
      { cabang_id: 'KARLA', id_batch: 'BT-B4', kode_obat: 'DELTA', kode_batch: 'B4', stok_real: 9 },
      { cabang_id: 'PULE', id_batch: 'BT-P', kode_obat: 'ANT-TAB', kode_batch: '', stok_real: 10 }
    ]
  };
}

test('pratinjauMassal: pisahkan yang siap (selisih 0) dari yang berselisih/batch hilang; cabang lain & yang sudah diproses diabaikan', async () => {
  const { ctx } = lingkunganMassal(dataContoh());
  const r = await ctx.aksi('opname.pratinjauMassal', {}, OWNER_KARLA);
  assert.equal(r.total_menunggu, 3);
  assert.equal(r.siap.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(r.siap[0])), { ID: 'OP-1', Kode_Obat: 'ANT-TAB', Kode_Batch: '', Stok_Fisik: 10, Petugas: 'kasir1', Keterangan: 'SO Des' });
  assert.equal(r.berselisih.length, 2);
  const b2 = r.berselisih.find((x) => x.ID === 'OP-2');
  assert.equal(b2.Stok_Sistem, 10);
  assert.equal(b2.Selisih, -2);
  const b3 = r.berselisih.find((x) => x.ID === 'OP-3');
  assert.equal(b3.Stok_Sistem, null, 'batch hilang → sistem & selisih tidak diketahui');
  assert.equal(b3.Selisih, null);
  assert.ok(!r.siap.concat(r.berselisih).some((x) => x.ID === 'OP-4' || x.ID === 'OP-5'));
});

test('setujuiMassal: hanya OP-1 (selisih 0, batch kosong) disetujui; sisanya dilewati dengan alasan jelas', async () => {
  const { ctx, panggilan } = lingkunganMassal(dataContoh());
  const r = await ctx.aksi('opname.setujuiMassal', { IDs: ['OP-1', 'OP-2', 'OP-3', 'OP-4', 'OP-5'] }, OWNER_KARLA);
  assert.equal(r.diproses, 5);
  assert.equal(r.disetujui, 1);
  assert.equal(r.dilewati.length, 4);
  const alasan = Object.fromEntries(r.dilewati.map((x) => [x.ID, x.Alasan]));
  assert.match(alasan['OP-2'], /Ada selisih -2 unit; perlu ditinjau manual\./);
  assert.match(alasan['OP-3'], /Batch stok tidak ditemukan pada cabang aktif\./);
  assert.match(alasan['OP-4'], /Usulan sudah diproses \(status: DISETUJUI\)\./);
  assert.match(alasan['OP-5'], /Usulan tidak ditemukan pada cabang ini\./, 'usulan cabang lain tidak bisa disetujui');

  const patch = panggilan.filter((p) => p.jenis === 'db' && p.init.method === 'PATCH');
  assert.equal(patch.length, 2, 'hanya OP-1 yang ditulis (stok_opname + stok_batch)');
  const po = patch.find((p) => p.table === 'stok_opname');
  assert.equal(po.query, '?id=eq.OP-1&cabang_id=eq.KARLA');
  const bodyO = JSON.parse(po.init.body);
  assert.equal(bodyO.status, 'DISETUJUI');
  assert.equal(bodyO.stok_sistem, 10);
  assert.equal(bodyO.selisih, 0);
  assert.equal(bodyO.diputuskan_oleh, 'owner1');
  assert.match(bodyO.diputuskan_at, /^\d{4}-\d{2}-\d{2}T/);
  const pb = patch.find((p) => p.table === 'stok_batch');
  assert.equal(pb.query, '?id_batch=eq.BT-KOSONG&cabang_id=eq.KARLA');
  assert.equal(JSON.parse(pb.init.body).stok_real, 10);
  assert.equal(pb.init.headers['x-famitra-sumber'], 'PERSETUJUAN_SO', 'log audit PERSETUJUAN_SO berkonteks');
});

test('setujuiMassal: stok dicek ULANG saat persetujuan (stok sudah bergerak → selisih 0 → boleh disetujui)', async () => {
  const data = dataContoh();
  data.batches.find((b) => b.id_batch === 'BT-B2').stok_real = 8; // stok turun jadi sama dengan fisik 8
  const { ctx, panggilan } = lingkunganMassal(data);
  const r = await ctx.aksi('opname.setujuiMassal', { IDs: ['OP-2'] }, OWNER_KARLA);
  assert.equal(r.disetujui, 1);
  assert.equal(r.dilewati.length, 0);
  const patch = panggilan.filter((p) => p.jenis === 'db' && p.init.method === 'PATCH');
  assert.equal(patch.length, 2);
  const pb = patch.find((p) => p.table === 'stok_batch');
  assert.equal(pb.query, '?id_batch=eq.BT-B2&cabang_id=eq.KARLA');
  assert.equal(JSON.parse(pb.init.body).stok_real, 8);
});

test('setujuiMassal: validasi daftar ID (kosong/bukan array/maks 50) sebelum menyentuh data', async () => {
  const { ctx, panggilan } = lingkunganMassal(dataContoh());
  for (const bad of [{}, { IDs: [] }, { IDs: 'OP-1' }, { IDs: ['  '] }]) {
    await assert.rejects(ctx.aksi('opname.setujuiMassal', bad, OWNER_KARLA), /Daftar ID usulan wajib diisi\./);
  }
  await assert.rejects(ctx.aksi('opname.setujuiMassal', { IDs: Array.from({ length: 51 }, (_, i) => 'OP-' + i) }, OWNER_KARLA), /Maksimal 50 usulan per permintaan\./);
  assert.equal(panggilan.filter((p) => p.jenis === 'db').length, 0, 'tidak ada penulisan untuk permintaan tidak valid');
});

/* ====================================================================== */
/* Bagian B: Frontend                                                      */
/* ====================================================================== */

test('layar Owner: tombol "Setujui semua tanpa selisih" ada, terikat, dan mengikuti jumlah usulan menunggu', () => {
  const owner = js.slice(js.indexOf('function renderOpnameOwner('), js.indexOf('function opnameSelisihTeks'));
  assert.match(owner, /<button id="opSetujuiMassal" class="btn btn-primary btn-sm" hidden>Setujui semua tanpa selisih<\/button>/);
  assert.match(owner, /document\.getElementById\('opSetujuiMassal'\)\.onclick = setujuiOpnameMassal;/);
  const approval = sumberFungsi('renderOpnameApproval');
  assert.match(approval, /var btnMassal = document\.getElementById\('opSetujuiMassal'\);/);
  assert.match(approval, /if \(btnMassal\) \{ btnMassal\.hidden = !semuaTunggu\.length;/);

  const dom = { opApprovalCard: { hidden: true }, opApproval: { innerHTML: '', onclick: null }, opApprovalInfo: { textContent: '' }, opSetujuiMassal: { hidden: true, disabled: true, textContent: '' } };
  const ctx = vm.createContext({
    OPNAME_RIWAYAT: [{ ID: 'OP-1', Tanggal: '2026-12-31', Kode_Obat: 'OB1', Kode_Batch: '', Stok_Sistem: 10, Stok_Fisik: 10, Selisih: 0, Keterangan: 'SO', Petugas: 'kasir1', Status: 'MENUNGGU' }],
    document: { getElementById: (id) => dom[id] || null },
    esc: (v) => String(v == null ? '' : v), angka: (n) => String(Number(n) || 0), tglIndo: (s) => String(s || '—')
  });
  vm.runInContext(sumberFungsi('opnameSelisihTeks'), ctx);
  vm.runInContext(sumberFungsi('opnameBatchLabel'), ctx);
  vm.runInContext(sumberFungsi('renderOpnameApproval'), ctx);
  ctx.renderOpnameApproval();
  assert.equal(dom.opSetujuiMassal.hidden, false, 'tampil saat ada usulan menunggu');
  assert.equal(dom.opSetujuiMassal.disabled, false);
  assert.equal(dom.opSetujuiMassal.textContent, 'Setujui semua tanpa selisih');
  assert.match(dom.opApproval.innerHTML, /Tanpa batch/);
  ctx.OPNAME_RIWAYAT = [];
  ctx.renderOpnameApproval();
  assert.equal(dom.opSetujuiMassal.hidden, true, 'sembunyi saat tidak ada usulan menunggu');
});

function lingkunganUi() {
  const state = { modal: null, api: [], toast: [], tutup: 0, muat: 0 };
  const tombol = { disabled: false, textContent: 'Setujui semua tanpa selisih', hidden: false };
  const ctx = vm.createContext({
    document: { getElementById: (id) => (id === 'opSetujuiMassal' ? tombol : null) },
    esc: (v) => String(v == null ? '' : v), angka: (n) => String(n), isFinite,
    modalBuka: (judul, html, aksi) => { state.modal = { judul, html, aksi }; },
    modalTutup: () => { state.tutup++; },
    toast: (p) => { state.toast.push(p); },
    muatRiwayatOpname: () => { state.muat++; },
    api: (nama, data) => { state.api.push({ nama, data: JSON.parse(JSON.stringify(data || {})) }); return ctx.__jawab(nama, data); },
    Number, Math, String, Object, Array, Promise
  });
  for (const nama of ['opnameBatchLabel', 'opnameSelisihTeks', 'setujuiOpnameMassal', 'jalankanSetujuiMassal']) {
    vm.runInContext(sumberFungsi(nama), ctx);
  }
  return { ctx, state, tombol };
}
const tunggu = () => new Promise((r) => setTimeout(r, 10));

test('tombol: pratinjau → konfirmasi → disetujui bertahap per 20 usulan; ringkasan & daftar berselisih tampil', async () => {
  const { ctx, state, tombol } = lingkunganUi();
  const siap = Array.from({ length: 45 }, (_, i) => ({ ID: 'OP-' + i }));
  const berselisih = [
    { ID: 'X1', Kode_Obat: 'BETA', Kode_Batch: 'B2', Selisih: -2 },
    { ID: 'X2', Kode_Obat: 'GAMMA', Kode_Batch: '', Selisih: null }
  ];
  ctx.__jawab = (nama, data) => {
    if (nama === 'opname.pratinjauMassal') return Promise.resolve({ total_menunggu: 47, siap, berselisih });
    return Promise.resolve({ diproses: data.IDs.length, disetujui: data.IDs.length, dilewati: [] });
  };
  ctx.setujuiOpnameMassal();
  await tunggu();
  assert.equal(state.api[0].nama, 'opname.pratinjauMassal');
  assert.equal(tombol.disabled, true, 'tombol terkunci selama proses');
  assert.equal(state.modal.judul, 'Setujui semua tanpa selisih');
  assert.match(state.modal.html, /<strong>45<\/strong> usulan SO tanpa selisih/);
  assert.match(state.modal.html, /2 usulan lain berselisih dan <strong>tidak<\/strong> ikut disetujui/);
  assert.match(state.modal.html, /BETA · B2 — selisih/);
  assert.match(state.modal.html, /GAMMA · Tanpa batch — selisih/);
  assert.match(state.modal.html, /-2<\/strong>/);
  const konfirmasi = state.modal.aksi.find((a) => /^Setujui 45 usulan$/.test(a.label));
  assert.ok(konfirmasi, 'tombol konfirmasi menyebut jumlah');
  konfirmasi.aksi.call(tombol);
  await tunggu();
  const kirim = state.api.filter((c) => c.nama === 'opname.setujuiMassal');
  assert.deepEqual(kirim.map((c) => c.data.IDs.length), [20, 20, 5], 'dikirim bertahap 20/20/5');
  const semuaId = kirim.flatMap((c) => c.data.IDs);
  assert.equal(semuaId.length, 45);
  assert.equal(new Set(semuaId).size, 45);
  assert.equal(state.tutup, 1, 'modal ditutup setelah selesai');
  assert.equal(state.muat, 1, 'riwayat & kartu approval dimuat ulang');
  assert.match(state.toast[state.toast.length - 1], /Selesai: 45 usulan disetujui tanpa selisih\./);
  assert.equal(tombol.textContent, 'Menyetujui… 45/45');
});

test('tombol: tidak ada usulan tanpa selisih → info jumlah yang berselisih, tanpa memanggil setujuiMassal', async () => {
  const { ctx, state, tombol } = lingkunganUi();
  ctx.__jawab = () => Promise.resolve({ total_menunggu: 3, siap: [], berselisih: [{ ID: 'A' }, { ID: 'B' }, { ID: 'C' }] });
  ctx.setujuiOpnameMassal();
  await tunggu();
  assert.equal(state.api.length, 1);
  assert.equal(state.api[0].nama, 'opname.pratinjauMassal');
  assert.match(state.modal.html, /Tidak ada usulan tanpa selisih yang bisa disetujui otomatis\. 3 usulan masih berselisih dan perlu ditinjau manual\./);
  assert.equal(tombol.disabled, false, 'tombol bisa dipakai lagi');
  assert.equal(tombol.textContent, 'Setujui semua tanpa selisih');
});

test('tombol: Batal mengembalikan tombol; usulan yang dilewati server dilaporkan di ringkasan', async () => {
  const { ctx, state, tombol } = lingkunganUi();
  ctx.__jawab = (nama, data) => {
    if (nama === 'opname.pratinjauMassal') return Promise.resolve({ total_menunggu: 2, siap: [{ ID: 'OP-1' }, { ID: 'OP-2' }], berselisih: [] });
    return Promise.resolve({ diproses: data.IDs.length, disetujui: 1, dilewati: [{ ID: 'OP-2', Alasan: 'Ada selisih -2 unit; perlu ditinjau manual.' }] });
  };
  ctx.setujuiOpnameMassal();
  await tunggu();
  assert.match(state.modal.html, /Tidak ada usulan berselisih yang tertinggal\./);
  state.modal.aksi.find((a) => a.label === 'Batal').aksi();
  assert.equal(state.tutup, 1);
  assert.equal(tombol.disabled, false);
  assert.equal(tombol.textContent, 'Setujui semua tanpa selisih');
  assert.equal(state.api.filter((c) => c.nama === 'opname.setujuiMassal').length, 0);

  ctx.setujuiOpnameMassal();
  await tunggu();
  state.modal.aksi.find((a) => /^Setujui 2 usulan$/.test(a.label)).aksi.call(tombol);
  await tunggu();
  assert.match(state.toast[state.toast.length - 1], /Selesai: 1 usulan disetujui tanpa selisih\. 1 dilewati karena selisih berubah \/ sudah diproses/);
});

test('tombol: gagal di tengah proses → pesan jelas berapa yang sudah disetujui, tombol tidak macet', async () => {
  const { ctx, state } = lingkunganUi();
  let panggilanKe = 0;
  ctx.__jawab = (nama, data) => {
    if (nama === 'opname.pratinjauMassal') return Promise.resolve({ total_menunggu: 25, siap: Array.from({ length: 25 }, (_, i) => ({ ID: 'OP-' + i })), berselisih: [] });
    panggilanKe++;
    if (panggilanKe === 2) return Promise.reject(new Error('jaringan putus'));
    return Promise.resolve({ diproses: data.IDs.length, disetujui: data.IDs.length, dilewati: [] });
  };
  ctx.setujuiOpnameMassal();
  await tunggu();
  state.modal.aksi.find((a) => /^Setujui 25 usulan$/.test(a.label)).aksi.call({ disabled: false, textContent: '' });
  await tunggu();
  assert.match(state.toast[state.toast.length - 1], /Gagal: jaringan putus\. 20 usulan sudah disetujui sebelum gagal/);
  assert.equal(state.tutup, 1, 'modal ditutup saat gagal');
  assert.equal(state.muat, 1, 'riwayat dimuat ulang untuk melihat sisa');
});
