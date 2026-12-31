// Uji regresi kotak pencarian barang di layar Stok Opname milik Owner
// (permintaan pemilik 31 Des 2026): usulan menunggu bisa ratusan baris
// (PUCUK >1.300, PULE >1.000), Owner butuh mencari barang dengan cepat.
// - Backend opname.list (Owner): menambahkan Nama_Obat per baris (dicari per
//   potongan POTONG_IN — tidak ada in.(...) raksasa) supaya pencarian nama jalan;
//   Kasir/Apoteker tidak menerima kolom tambahan itu.
// - Frontend Owner: kotak "Cari barang" + tombol "Cari" menyaring kartu
//   "Menunggu persetujuan Owner" DAN tabel riwayat (nama/kode obat, kode batch +
//   label "Tanpa batch", keterangan, petugas). Tombol persetujuan massal tetap
//   memproses SEMUA usulan cabang (tidak terpengaruh pencarian).
// Tanpa kredensial, database, browser, atau jaringan.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const api = fs.readFileSync(path.join(root, 'supabase/functions/api/index.ts'), 'utf8');
const js = fs.readFileSync(path.join(root, 'public/js_master.js'), 'utf8');
const css = fs.readFileSync(path.join(root, 'public/style.css'), 'utf8');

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
/* Bagian A: backend — Nama_Obat untuk pencarian Owner                     */
/* ====================================================================== */

test('API: semuaMasterBarangKode memotong kode per POTONG_IN; opname.list memberi Nama_Obat hanya untuk Owner', () => {
  const helper = blokKode(api, 'async function semuaMasterBarangKode(');
  assert.match(helper, /for \(let i = 0; i < kodeList\.length; i \+= POTONG_IN\)/);
  assert.match(helper, /semua\("master_barang", `\?cabang_id=eq\.\$\{cab\}&kode_obat=in\.\(\$\{daftarIn\(potong\)\}\)&select=\$\{kolom\}`\)/);
  const h = blokKode(api, 'if (name === "opname.list") {');
  assert.match(h, /const brg = await semuaMasterBarangKode\(encodeURIComponent\(cabang\), kodeNama, "kode_obat,nama_obat"\);/);
  assert.match(h, /\.\.\.\(lihatStok \? \{ Nama_Obat: namaBarang\[x\.kode_obat\] \|\| "" \} : \{\}\)/, 'Nama_Obat hanya ditambahkan lewat cabang Owner');
  assert.match(h, /if \(lihatStok\) \{\s*const kodeNama = \[\.\.\.new Set\(daftar\.map\(\(x\) => x\.kode_obat\)\.filter\(Boolean\)\)\];/, 'nama dicari hanya untuk Owner');
});

function nilaiIn(query, kolom) {
  const m = new RegExp('[?&]' + kolom + '=in\\.\\(([^)]*)\\)').exec(query);
  if (!m) return null;
  return m[1].split(',').map((x) => decodeURIComponent(x).replace(/^"|"$/g, ''));
}

function lingkunganList(dataset) {
  const panggilan = [];
  const ctx = vm.createContext({
    cabangSesi: (s) => s.cabang_id,
    db: async (table, query) => {
      panggilan.push({ jenis: 'db', table, query });
      return { ok: true, json: async () => dataset.history };
    },
    semua: async (table, query) => {
      panggilan.push({ jenis: 'semua', table, query });
      if (table === 'stok_opname') return dataset.pending;
      if (table === 'stok_batch') {
        const daftar = nilaiIn(query, 'kode_obat');
        return dataset.batches.filter((b) => daftar.includes(b.kode_obat));
      }
      if (table === 'master_barang') {
        const daftar = nilaiIn(query, 'kode_obat');
        return daftar.map((k) => ({ kode_obat: k, nama_obat: dataset.nama[k] || '' }));
      }
      return [];
    }
  });
  vm.runInContext(/var POTONG_IN = \d+;/.exec(api)[0], ctx);
  vm.runInContext(api.match(/^var daftarIn = .*$/m)[0], ctx);
  vm.runInContext(blokKode(api, 'async function semuaStokBatchKode('), ctx);
  vm.runInContext(blokKode(api, 'async function semuaMasterBarangKode('), ctx);
  vm.runInContext('async function aksi(name, data, s) {\n' + blokKode(api, 'if (name === "opname.list") {') + '\n}', ctx);
  return { ctx, panggilan };
}

function dataContoh() {
  const history = Array.from({ length: 5 }, (_, i) => ({
    id: 'H' + i, tanggal: '2026-12-31', kode_obat: 'OBAT' + i, kode_batch: 'B1', stok_fisik: 2,
    stok_sistem: 2, selisih: 0, keterangan: 'SO', petugas: 'kasir', status: 'DISETUJUI',
    diajukan_at: '2026-12-31T01:00:00Z', diputuskan_oleh: 'owner', diputuskan_at: '2026-12-31T02:00:00Z', alasan_tolak: null
  }));
  const pending = Array.from({ length: 45 }, (_, i) => ({
    id: 'P' + i, tanggal: '2026-12-31', kode_obat: 'K' + String(i).padStart(2, '0'), kode_batch: '', stok_fisik: 3,
    stok_sistem: 0, selisih: 0, keterangan: 'SO', petugas: 'kasir', status: 'MENUNGGU',
    diajukan_at: '2026-12-31T03:00:00Z', diputuskan_oleh: null, diputuskan_at: null, alasan_tolak: null
  }));
  const batches = pending.map((p) => ({ cabang_id: 'PULE', kode_obat: p.kode_obat, kode_batch: '', id_batch: 'BT' + p.id, stok_real: 3 }));
  const nama = {};
  for (const p of pending) nama[p.kode_obat] = 'Nama ' + p.kode_obat;
  for (const h of history) nama[h.kode_obat] = 'Nama ' + h.kode_obat;
  return { history, pending, batches, nama };
}

test('opname.list Owner: Nama_Obat terisi untuk riwayat & usulan menunggu; kode dipotong ≤ 40 per request', async () => {
  const { ctx, panggilan } = lingkunganList(dataContoh());
  const hasil = await ctx.aksi('opname.list', {}, { role: 'Owner', username: 'ownerpule', cabang_id: 'PULE' });
  assert.equal(hasil.length, 50, '5 riwayat + 45 usulan menunggu');
  assert.ok(hasil.every((x) => typeof x.Nama_Obat === 'string' && x.Nama_Obat.startsWith('Nama ')), 'semua baris punya Nama_Obat');
  assert.equal(hasil.find((x) => x.ID === 'P0').Nama_Obat, 'Nama K00');
  assert.equal(hasil.find((x) => x.ID === 'H0').Nama_Obat, 'Nama OBAT0');
  // 50 kode unik → 2 potongan (40 + 10) untuk stok_batch dan 2 untuk master_barang.
  const ambilNama = panggilan.filter((p) => p.jenis === 'semua' && p.table === 'master_barang');
  assert.equal(ambilNama.length, 2);
  for (const p of ambilNama) assert.ok(nilaiIn(p.query, 'kode_obat').length <= 40);
  assert.match(ambilNama[0].query, /select=kode_obat,nama_obat$/);
});

test('opname.list Kasir/Apoteker: tanpa Nama_Obat & tanpa panggilan master_barang', async () => {
  for (const role of ['Kasir', 'Apoteker']) {
    const { ctx, panggilan } = lingkunganList(dataContoh());
    const hasil = await ctx.aksi('opname.list', {}, { role, username: 'kasir1', cabang_id: 'PULE' });
    assert.equal(hasil.length, 5, role + ' hanya menerima riwayat 200');
    assert.ok(hasil.every((x) => !('Nama_Obat' in x) && !('Stok_Sistem' in x) && !('Selisih' in x)));
    assert.equal(panggilan.filter((p) => p.jenis === 'semua').length, 0, role + ' tidak memanggil semua()');
  }
});

/* ====================================================================== */
/* Bagian B: frontend — kotak pencarian Owner                              */
/* ====================================================================== */

test('layar Owner: ada kotak "Cari barang" + tombol "Cari" yang terikat ke penyaringan', () => {
  const owner = js.slice(js.indexOf('function renderOpnameOwner('), js.indexOf('function opnameSelisihTeks'));
  assert.match(owner, /<input id="opCariOwner" class="inp" type="search" placeholder="Nama obat, kode obat, kode batch, keterangan, atau petugas">/);
  assert.match(owner, /<button id="opCariOwnerBtn" class="btn" type="button">Cari<\/button>/);
  assert.match(owner, /OPNAME_CARI_OWNER = '';/);
  assert.match(owner, /inCariOwner\.oninput = terapkanCariOwner;/);
  assert.match(owner, /document\.getElementById\('opCariOwnerBtn'\)\.onclick = function \(\) \{ terapkanCariOwner\(\); inCariOwner\.focus\(\); \};/);
  assert.match(owner, /OPNAME_CARI_OWNER = String\(inCariOwner\.value \|\| ''\)\.trim\(\)\.toLocaleLowerCase\(\);/);
  assert.match(css, /\.op-cari-baris\{display:flex;/, 'gaya kotak cari Owner ada');
});

test('renderOpnameOwner: mengetik & menekan tombol Cari menyaring kedua tabel; kata kunci di-reset saat layar dibuka', () => {
  const elems = {};
  const state = { approval: 0, history: 0, muat: 0 };
  const ctx = vm.createContext({
    document: { getElementById: (id) => (elems[id] = elems[id] || { value: '', hidden: false, onclick: null, oninput: null, focus() { this.fokus = true; } }) },
    OPNAME_CARI_OWNER: 'sisa-pencarian-lama',
    renderOpnameApproval: () => { state.approval++; },
    tampilkanRiwayatOpname: () => { state.history++; },
    muatRiwayatOpname: () => { state.muat++; },
    setujuiOpnameMassal: () => {}
  });
  vm.runInContext(sumberFungsi('renderOpnameOwner'), ctx);
  const el = { innerHTML: '' };
  ctx.renderOpnameOwner(el);
  assert.match(el.innerHTML, /id="opCariOwner"/);
  assert.match(el.innerHTML, /id="opCariOwnerBtn"[^>]*>Cari</);
  assert.equal(ctx.OPNAME_CARI_OWNER, '', 'kata kunci lama di-reset saat layar dibuka');
  assert.equal(state.muat, 1, 'data langsung dimuat');
  elems.opCariOwner.value = '  Antimo Tablet ';
  elems.opCariOwner.oninput();
  assert.equal(ctx.OPNAME_CARI_OWNER, 'antimo tablet');
  assert.equal(state.approval, 1);
  assert.equal(state.history, 1);
  elems.opCariOwnerBtn.onclick();
  assert.equal(state.approval, 2, 'tombol Cari menjalankan penyaringan yang sama');
  assert.equal(state.history, 2);
  assert.equal(elems.opCariOwner.fokus, true, 'fokus kembali ke kotak isian');
  elems.opCariOwner.value = '   ';
  elems.opCariOwner.oninput();
  assert.equal(ctx.OPNAME_CARI_OWNER, '', 'spasi saja = tanpa filter');
});

test('opnameCocokCari: cocok nama, kode, kode batch, label "Tanpa batch", keterangan, petugas (tanpa peduli huruf besar)', () => {
  const ctx = vm.createContext({});
  vm.runInContext(sumberFungsi('opnameBatchLabel'), ctx);
  vm.runInContext(sumberFungsi('opnameCocokCari'), ctx);
  const r = { Nama_Obat: 'Antimo Tablet', Kode_Obat: 'ANT-TAB', Kode_Batch: '', Keterangan: 'SO Desember', Petugas: 'putri' };
  for (const q of ['antimo', 'tablet', 'ant-tab', 'tanpa', 'desember', 'putri']) assert.equal(ctx.opnameCocokCari(r, q), true, 'cocok: ' + q);
  for (const q of ['paracetamol', 'b2', 'kasir']) assert.equal(ctx.opnameCocokCari(r, q), false, 'tidak cocok: ' + q);
  assert.equal(ctx.opnameCocokCari(r, ''), true);
  const beda = { Nama_Obat: 'Paracetamol', Kode_Obat: 'PARA', Kode_Batch: 'B2', Keterangan: '', Petugas: '' };
  assert.equal(ctx.opnameCocokCari(beda, 'b2'), true);
  assert.equal(ctx.opnameCocokCari({}, 'apa pun'), false, 'baris kosong tidak error');
});

function lingkunganUi() {
  const dom = {
    opApprovalCard: { hidden: true }, opApproval: { innerHTML: '', onclick: null }, opApprovalInfo: { textContent: '' },
    opSetujuiMassal: { hidden: true, disabled: false, textContent: '' }, opHistory: { innerHTML: '' }
  };
  const ctx = vm.createContext({
    OPNAME_CARI_OWNER: '',
    OPNAME_RIWAYAT: [
      { ID: 'OP-1', Tanggal: '2026-12-31', Kode_Obat: 'ANT-TAB', Nama_Obat: 'Antimo Tablet', Kode_Batch: '', Stok_Sistem: 10, Stok_Fisik: 10, Selisih: 0, Keterangan: 'SO Des', Petugas: 'kasir1', Status: 'MENUNGGU' },
      { ID: 'OP-2', Tanggal: '2026-12-31', Kode_Obat: 'PARA', Nama_Obat: 'Paracetamol 500mg', Kode_Batch: 'B2', Stok_Sistem: 50, Stok_Fisik: 48, Selisih: -2, Keterangan: 'SO Des', Petugas: 'putri', Status: 'MENUNGGU' },
      { ID: 'OP-3', Tanggal: '2026-12-30', Kode_Obat: 'AMOX', Nama_Obat: 'Amoxicillin', Kode_Batch: 'A1', Stok_Sistem: 20, Stok_Fisik: 20, Selisih: 0, Keterangan: 'SO kemarin', Petugas: 'devisa', Status: 'DISETUJUI', Diputuskan_Oleh: 'owner1' }
    ],
    document: { getElementById: (id) => dom[id] || null },
    esc: (v) => String(v == null ? '' : v),
    angka: (n) => (Number(n) || 0).toString(),
    tglIndo: (s) => String(s || '—'),
    tabelKosong: (pesan, kolom) => '<tr><td colspan="' + kolom + '" class="empty">' + pesan + '</td></tr>',
    bolehEditStok: () => true,
    opnameStatusBadge: () => '<span class="chip">status</span>'
  });
  for (const nama of ['opnameBatchLabel', 'opnameCocokCari', 'opnameSelisihTeks', 'renderOpnameApproval', 'tampilkanRiwayatOpname']) {
    vm.runInContext(sumberFungsi(nama), ctx);
  }
  return { ctx, dom };
}

test('pencarian Owner: tanpa kata kunci semua tampil; nama obat ditampilkan di tabel', () => {
  const { ctx, dom } = lingkunganUi();
  ctx.renderOpnameApproval();
  ctx.tampilkanRiwayatOpname();
  assert.equal(dom.opApprovalInfo.textContent, '2 usulan SO menunggu keputusan Owner.');
  assert.match(dom.opApproval.innerHTML, /Antimo Tablet/);
  assert.match(dom.opApproval.innerHTML, /Paracetamol 500mg/);
  assert.match(dom.opApproval.innerHTML, /<div class="sub">ANT-TAB<\/div>/, 'kode obat tetap tampil di bawah nama');
  assert.match(dom.opApproval.innerHTML, /Tanpa batch/);
  assert.equal(dom.opSetujuiMassal.hidden, false);
  const riwayat = dom.opHistory.innerHTML;
  for (const nama of ['Antimo Tablet', 'Paracetamol 500mg', 'Amoxicillin']) assert.match(riwayat, new RegExp(nama));
});

test('pencarian Owner: "antimo", kode "para", label "tanpa", dan petugas menyaring kartu approval + riwayat', () => {
  const { ctx, dom } = lingkunganUi();
  const cari = (q) => { ctx.OPNAME_CARI_OWNER = q; ctx.renderOpnameApproval(); ctx.tampilkanRiwayatOpname(); };

  cari('antimo');
  assert.equal(dom.opApprovalInfo.textContent, '1 dari 2 usulan SO cocok dengan pencarian.');
  assert.match(dom.opApproval.innerHTML, /Antimo Tablet/);
  assert.doesNotMatch(dom.opApproval.innerHTML, /Paracetamol/);
  assert.match(dom.opHistory.innerHTML, /Antimo Tablet/);
  assert.doesNotMatch(dom.opHistory.innerHTML, /Paracetamol|Amoxicillin/);

  cari('para');
  assert.match(dom.opApproval.innerHTML, /Paracetamol 500mg/);
  assert.doesNotMatch(dom.opApproval.innerHTML, /Antimo/);
  assert.match(dom.opHistory.innerHTML, /Paracetamol 500mg/);
  assert.doesNotMatch(dom.opHistory.innerHTML, /Antimo|Amoxicillin/);

  cari('tanpa');
  assert.match(dom.opApproval.innerHTML, /Antimo Tablet/);
  assert.doesNotMatch(dom.opApproval.innerHTML, /Paracetamol/);
  assert.match(dom.opHistory.innerHTML, /Antimo Tablet/);
  assert.doesNotMatch(dom.opHistory.innerHTML, /Paracetamol|Amoxicillin/);

  cari('putri');
  assert.match(dom.opApproval.innerHTML, /Paracetamol 500mg/);
  assert.doesNotMatch(dom.opApproval.innerHTML, /Antimo/);

  cari('kemarin');
  assert.match(dom.opHistory.innerHTML, /Amoxicillin/, 'riwayat disetujui juga bisa dicari lewat keterangan');
  assert.match(dom.opApproval.innerHTML, /Tidak ada usulan menunggu yang cocok dengan pencarian\./);
  assert.equal(dom.opSetujuiMassal.hidden, false, 'tombol massal tetap tampil: massal memproses SEMUA usulan, bukan hasil pencarian');
  assert.equal(dom.opApproval.onclick, null, 'tidak ada baris yang bisa diklik saat kosong');
});

test('pencarian Owner: tidak ada hasil di riwayat → pesan kosong khusus pencarian; non-Owner tetap 7 kolom', () => {
  const { ctx, dom } = lingkunganUi();
  ctx.OPNAME_CARI_OWNER = 'zzz';
  ctx.renderOpnameApproval();
  ctx.tampilkanRiwayatOpname();
  assert.match(dom.opApproval.innerHTML, /Tidak ada usulan menunggu yang cocok dengan pencarian\./);
  assert.match(dom.opHistory.innerHTML, /Tidak ada riwayat yang cocok dengan pencarian\./);
  assert.equal(dom.opApprovalInfo.textContent, '0 dari 2 usulan SO cocok dengan pencarian.');

  // Tanpa riwayat sama sekali → pesan lama.
  ctx.OPNAME_CARI_OWNER = '';
  ctx.OPNAME_RIWAYAT = [];
  ctx.renderOpnameApproval();
  ctx.tampilkanRiwayatOpname();
  assert.match(dom.opApproval.innerHTML, /Tidak ada usulan SO yang menunggu persetujuan\./);
  assert.equal(dom.opSetujuiMassal.hidden, true);
  assert.match(dom.opHistory.innerHTML, /Belum ada riwayat hitung fisik\./);

  // Non-Owner (Kasir/Apoteker): kolom tetap 7 (tanpa stok sistem & selisih) dan pencarian tetap jalan.
  ctx.OPNAME_CARI_OWNER = 'para';
  ctx.bolehEditStok = () => false;
  ctx.OPNAME_RIWAYAT = [{ ID: 'X', Tanggal: '2026-12-31', Kode_Obat: 'PARA', Nama_Obat: 'Paracetamol 500mg', Kode_Batch: 'B2', Stok_Fisik: 48, Keterangan: 'SO', Petugas: 'putri', Status: 'DISETUJUI' }];
  ctx.tampilkanRiwayatOpname();
  const baris = dom.opHistory.innerHTML;
  assert.match(baris, /Paracetamol 500mg/);
  assert.equal((baris.match(/<td/g) || []).length, 7, 'non-Owner tetap 7 kolom');
  assert.doesNotMatch(baris, /Stok sistem|Selisih/);
});
