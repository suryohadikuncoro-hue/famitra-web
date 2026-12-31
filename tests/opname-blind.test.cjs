// Uji regresi SO buta untuk Apoteker/Kasir: stok sistem, selisih, dan harga
// tidak boleh tampil di layar hitung SO maupun dikirim Edge Function ke mereka.
// Keputusan pemilik 25 Des 2026: Owner tidak ikut hitung fisik; Owner hanya
// meninjau usulan (stok sistem, stok fisik, selisih) sebelum menyetujui.
// Tanpa kredensial, database, browser, atau jaringan.
// Run: node --test tests/opname-blind.test.cjs
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const js = fs.readFileSync(path.join(root, 'public/js_master.js'), 'utf8');
const api = fs.readFileSync(path.join(root, 'supabase/functions/api/index.ts'), 'utf8');

const awalOpname = js.indexOf('/* --------------------------------------------------- Stok Opname');
const akhirOpname = js.indexOf('/* --------------------------------------------------- Pelanggan / CRM');
assert.ok(awalOpname !== -1 && akhirOpname > awalOpname, 'blok Stok Opname ditemukan di js_master.js');
const bagianOpname = js.slice(awalOpname, akhirOpname);

const awalKandidat = api.indexOf('if (name === "opname.kandidat")');
const akhirKandidat = api.indexOf('if (name === "opname.list")');
const handlerKandidat = api.slice(awalKandidat, akhirKandidat);
const awalList = api.indexOf('if (name === "opname.list")');
const akhirList = api.indexOf('if (name === "opname.simpan")');
const handlerList = api.slice(awalList, akhirList);
const awalSimpan = api.indexOf('if (name === "opname.simpan")');
const akhirSimpan = api.indexOf('if (name === "user.list")');
const handlerSimpan = api.slice(awalSimpan, akhirSimpan);

function sumberFungsi(nama, sumber = js) {
  const start = sumber.indexOf('function ' + nama + '(');
  assert.notEqual(start, -1, 'fungsi ' + nama + ' ada di sumber');
  const end = sumber.indexOf('\n}', start);
  assert.notEqual(end, -1, 'fungsi ' + nama + ' punya penutup');
  return sumber.slice(start, end + 2);
}

// ---------------------------------------------------------------- API ------
test('hitung fisik SO untuk Apoteker & Kasir; list/simpan tiga role; keputusan Owner saja', () => {
  assert.ok(api.includes('"opname.kandidat": ["Apoteker", "Kasir"]'), 'Owner tidak ikut melakukan SO');
  for (const nama of ['opname.list', 'opname.simpan']) {
    assert.ok(api.includes(`"${nama}": ["Owner", "Apoteker", "Kasir"]`), `PERM ${nama} mencakup ketiga role`);
  }
  for (const nama of ['opname.pratinjau', 'opname.setujui', 'opname.tolak']) {
    assert.ok(api.includes(`"${nama}": ["Owner"]`), `PERM ${nama} hanya Owner`);
  }
  const barisKasir = api.split('\n').find((b) => b.includes('Kasir: [{ id: "dashboard"'));
  assert.ok(barisKasir, 'menu Kasir ditemukan');
  assert.match(barisKasir, /\{ id: "opname", label: "Stok Opname" \}/, 'Kasir mendapat menu Stok Opname');
});

test('opname.kandidat tidak pernah meminta atau mengirim stok sistem, harga, atau margin', () => {
  assert.notEqual(awalKandidat, -1, 'handler opname.kandidat ada');
  const select = handlerKandidat.match(/select=([^`]+)`/);
  assert.ok(select, 'query opname.kandidat punya daftar select');
  assert.doesNotMatch(select[1], /stok_real|harga|margin/i, 'kolom stok/harga tidak di-select');
  const blokRows = handlerKandidat.slice(handlerKandidat.indexOf('const rows = batches.map'), handlerKandidat.indexOf('const total ='));
  assert.match(blokRows, /ID_Batch: b\.id_batch/);
  assert.match(blokRows, /Kode_Obat: b\.kode_obat/);
  assert.match(blokRows, /Nama_Obat: b\.master_barang \? b\.master_barang\.nama_obat : ""/);
  assert.match(blokRows, /Kode_Batch: b\.kode_batch/);
  assert.match(blokRows, /Expired_Date: b\.expired_date/);
  assert.doesNotMatch(blokRows, /Stok_Real|Harga|Margin/i, 'baris balasan tanpa stok/harga/margin');
  assert.match(handlerKandidat, /cabangSesi\(s\)/, 'selalu dibatasi cabang sesi');
});

test('opname.list: stok sistem & selisih hanya ditambahkan untuk Owner; Kasir/Apoteker tetap buta', () => {
  assert.notEqual(awalList, -1, 'handler opname.list ada');
  assert.match(handlerList, /const cabang = cabangSesi\(s\), lihatStok = s\.role === "Owner";/);
  assert.match(handlerList, /if \(lihatStok\) \{/);
  // Daftar kode obat dipotong per POTONG_IN (lihat semuaStokBatchKode) supaya URL
  // filter in.(...) tidak melebihi batas panjang URL saat usulan menunggu banyak.
  assert.match(handlerList, /semuaStokBatchKode\(encodeURIComponent\(cabang\), kodeTunggu, "kode_obat,kode_batch,stok_real"\)/);
  assert.match(handlerList, /if \(status === "DISETUJUI"\) return \{ Stok_Sistem: Number\(x\.stok_sistem \|\| 0\), Selisih: Number\(x\.selisih \|\| 0\) \};/);
  assert.match(handlerList, /if \(status !== "MENUNGGU"\) return \{ Stok_Sistem: null, Selisih: null \};/);
  assert.match(handlerList, /Selisih: sistem === null \? null : Number\(x\.stok_fisik \|\| 0\) - sistem/);
  const map = handlerList.slice(handlerList.indexOf('.map((x) => ('));
  assert.match(map, /Stok_Fisik: x\.stok_fisik/);
  assert.match(map, /\.\.\.\(lihatStok \? sistemSelisih\(x\) : \{\}\)/);
  assert.doesNotMatch(map, /Harga|Modal/, 'harga tetap tidak pernah dikirim');
});

test('opname.simpan hanya membalas ID; selisih tetap dihitung & dicatat server', () => {
  assert.notEqual(awalSimpan, -1, 'handler opname.simpan ada');
  assert.match(handlerSimpan, /const sistem = Number\(b\.stok_real \|\| 0\), selisih = fisik - sistem/);
  assert.match(handlerSimpan, /return \{ ID: id \};/);
  assert.doesNotMatch(handlerSimpan, /return \{[^}]*Selisih/, 'respons tidak memuat selisih');
});

// ----------------------------------------------------------- Frontend ------
test('tampilan hitung SO Kasir/Apoteker tetap buta: 4 kolom tanpa stok sistem/selisih, tanpa input Owner', () => {
  const mulai = bagianOpname.indexOf('if (bolehEditStok()) { renderOpnameOwner(el); return; }');
  assert.notEqual(mulai, -1, 'render SO memisahkan layar Owner');
  const hitung = bagianOpname.slice(mulai);
  const renderNonOwner = hitung.slice(hitung.indexOf('el.innerHTML ='), hitung.indexOf("document.getElementById('opMuat').onclick = function () { muatOpnameKerja(); }"));
  assert.match(renderNonOwner, /<th>Obat \/ kode<\/th><th>Batch & ED<\/th><th class="c">Stok fisik<\/th><th>Status<\/th>/);
  assert.doesNotMatch(renderNonOwner, /<th[^>]*>(Stok sistem|Selisih)<\/th>|Stok_Real|Stok_Sistem|data-label="Stok sistem"|data-label="Selisih"/);
  assert.match(bagianOpname, /<option value="sudah">Sudah dihitung<\/option>/);
  assert.match(bagianOpname, /<span>Sudah dihitung<\/span>/);
});

test('tampilan SO Owner: hanya persetujuan + riwayat dengan stok sistem & selisih, tanpa input stok fisik', () => {
  const owner = bagianOpname.slice(bagianOpname.indexOf('function renderOpnameOwner('), bagianOpname.indexOf('function opnameSelisihTeks'));
  assert.match(owner, /PERSETUJUAN STOK OPNAME/);
  assert.match(owner, /Owner tidak mengisi stok fisik/);
  assert.match(owner, /<th class="c">Stok sistem<\/th><th class="c">Stok fisik<\/th><th class="c">Selisih<\/th>/);
  assert.match(owner, /<th class="c">Stok sistem<\/th><th class="c">Fisik<\/th><th class="c">Selisih<\/th>/);
  assert.match(owner, /muatRiwayatOpname\(\)/);
  assert.doesNotMatch(owner, /op-qty|opSimpan|Simpan hasil SO|opname\.kandidat|opname\.simpan|opnameMuatDraft|opBody/);
});

test('riwayat SO Owner menampilkan stok sistem & selisih; riwayat non-Owner tetap 7 kolom tanpa keduanya', () => {
  assert.match(bagianOpname, /<th>Tanggal<\/th><th>Obat<\/th><th>Batch<\/th><th class="c">Stok sistem<\/th><th class="c">Fisik<\/th><th class="c">Selisih<\/th><th>Keterangan<\/th><th>Petugas<\/th><th>Status<\/th>/);
  const awalNonOwner = bagianOpname.indexOf("'<div class=\"card op-history\">");
  const nonOwner = bagianOpname.slice(awalNonOwner, bagianOpname.indexOf("document.getElementById('opMuat').onclick = function () { muatOpnameKerja(); }"));
  assert.match(nonOwner, /<th>Tanggal<\/th><th>Obat<\/th><th>Batch<\/th><th class="c">Fisik<\/th><th>Keterangan<\/th><th>Petugas<\/th><th>Status<\/th>/);
  assert.doesNotMatch(nonOwner, /Stok sistem|Selisih/);
  const rif = bagianOpname.slice(bagianOpname.indexOf('function muatRiwayatOpname('));
  assert.match(rif, /var owner = bolehEditStok\(\), kolom = owner \? 9 : 7;/);
  assert.match(rif, /owner \? '<td class="c num">' \+ \(r\.Stok_Sistem == null \? '—' : angka\(r\.Stok_Sistem\)\) \+ '<\/td>' : ''/);
  assert.match(rif, /owner \? '<td class="c num">' \+ opnameSelisihTeks\(r\.Selisih\) \+ '<\/td>' : ''/);
});

test('muatOpnameKerja memanggil opname.kandidat, bukan stok.list', () => {
  const state = { api: [] };
  const context = vm.createContext({
    document: { getElementById: () => ({ innerHTML: '' }) },
    val: () => '',
    api: (nama, data) => {
      state.api.push({ nama, data });
      return { then: () => ({ catch: () => {} }) };
    },
    OPNAME_LIMIT: 50, OPNAME_REQ: 0, OPNAME_PAGE: 0, OPNAME_ROWS: [], OPNAME_DRAFT: {}, OPNAME_TOTAL: 0,
    esc: (v) => String(v), Number, Math
  });
  vm.runInContext(sumberFungsi('muatOpnameKerja'), context);
  context.muatOpnameKerja(0);
  assert.equal(state.api.length, 1);
  assert.equal(state.api[0].nama, 'opname.kandidat');
  assert.deepEqual(Object.keys(state.api[0].data).sort(), ['limit', 'offset', 'q', 'sort']);
  assert.equal(bagianOpname.includes("api('stok.list'"), false, 'SO tidak lagi memakai stok.list');
});

// --------------------------------------------------- Perilaku (VM) --------
function konteksOpname(tambahan) {
  const context = vm.createContext(Object.assign({
    val: (id) => ({ opCari: '', opSort: 'nama' }[id] || ''),
    esc: (v) => String(v == null ? '' : v),
    angka: (n) => String(n),
    Number, Math, String, Object, Promise,
    OPNAME_ROWS: [], OPNAME_FILTER: 'belum', OPNAME_DRAFT: {}, OPNAME_TERSIMPAN_HARI_INI: {}, OPNAME_TOTAL: 0
  }, tambahan || {}));
  for (const nama of ['opnameKey', 'opnameBatchLabel', 'opnameIsCounted', 'opnameIsValid', 'opnameDraftRows', 'opnameBarisCocokFilter', 'opnameVisibleRows', 'opnameBadge', 'simpanHasilOpname']) {
    vm.runInContext(sumberFungsi(nama), context);
  }
  return context;
}

test('filter Belum dihitung / Sudah dihitung / Semua item bekerja tanpa selisih', () => {
  const ctx = konteksOpname();
  ctx.OPNAME_ROWS = [
    { Kode_Obat: 'A', Nama_Obat: 'Alfa', Kode_Batch: 'B1', Expired_Date: '2027-01-01' },
    { Kode_Obat: 'B', Nama_Obat: 'Beta', Kode_Batch: 'B2', Expired_Date: '2026-06-01', _fisik: '5' }
  ];
  ctx.OPNAME_FILTER = 'belum';
  assert.deepEqual(Array.from(ctx.opnameVisibleRows(), (r) => r.Kode_Obat), ['A']);
  ctx.OPNAME_FILTER = 'sudah';
  assert.deepEqual(Array.from(ctx.opnameVisibleRows(), (r) => r.Kode_Obat), ['B']);
  ctx.OPNAME_FILTER = 'semua';
  assert.deepEqual(Array.from(ctx.opnameVisibleRows(), (r) => r.Kode_Obat), ['A', 'B']);
});

test('status hanya Belum dihitung / Sudah dihitung', () => {
  const ctx = konteksOpname();
  assert.match(ctx.opnameBadge({}), /Belum dihitung/);
  const sudah = ctx.opnameBadge({ _fisik: '3' });
  assert.match(sudah, /Sudah dihitung/);
  assert.doesNotMatch(sudah, /selisih|Sesuai/i);
});

test('simpan mengirim SEMUA item yang dihitung (bukan hanya yang selisih) beserta keterangan', async () => {
  const state = { modal: null, api: [], toast: [], tutup: 0, muat: 0 };
  const context = konteksOpname({
    OPNAME_DRAFT: {
      'A|B1': { Kode_Obat: 'A', Kode_Batch: 'B1', Nama_Obat: 'Alfa', _fisik: '10' },
      'B|B2': { Kode_Obat: 'B', Kode_Batch: 'B2', Nama_Obat: 'Beta', _fisik: '0' }
    },
    modalBuka: (judul, html, aksi) => { state.modal = { judul, html, aksi }; },
    modalTutup: () => { state.tutup++; },
    toast: (pesan) => { state.toast.push(pesan); },
    val: (id) => (id === 'opAlasan' ? 'SO Desember 2026' : ''),
    api: (nama, data) => { state.api.push({ nama, data }); return Promise.resolve(true); },
    document: { getElementById: () => ({ focus() {} }) },
    muatOpnameKerja: () => { state.muat++; },
    muatRiwayatOpname: () => {}
  });
  context.simpanHasilOpname();
  assert.ok(state.modal, 'modal tinjau terbuka');
  assert.equal(state.modal.judul, 'Tinjau hasil SO');
  assert.match(state.modal.html, /Alfa · B1 — 10 unit/);
  assert.match(state.modal.html, /Beta · B2 — 0 unit/);
  assert.doesNotMatch(state.modal.html, /\(\+|−|-?\d+\)/, 'tidak ada angka selisih di tinjauan');
  const tombol = state.modal.aksi.find((a) => a.label === 'Simpan hasil SO');
  assert.ok(tombol, 'tombol simpan hasil SO tersedia');
  const self = { disabled: false, textContent: '' };
  tombol.aksi.call(self);
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));
  assert.equal(state.api.length, 2, 'kedua item terhitung dikirim ke server');
  assert.deepEqual(state.api.map((c) => c.nama), ['opname.simpan', 'opname.simpan']);
  assert.deepEqual(JSON.parse(JSON.stringify(state.api[0].data)), { Kode_Obat: 'A', Kode_Batch: 'B1', Stok_Fisik: 10, Keterangan: 'SO Desember 2026' });
  assert.deepEqual(JSON.parse(JSON.stringify(state.api[1].data)), { Kode_Obat: 'B', Kode_Batch: 'B2', Stok_Fisik: 0, Keterangan: 'SO Desember 2026' });
  assert.equal(state.muat, 1);
});

test('simpan ditolak bila belum ada stok fisik yang diisi', () => {
  const state = { modal: 0, toast: [] };
  const context = konteksOpname({
    OPNAME_DRAFT: {},
    modalBuka: () => { state.modal++; },
    toast: (pesan) => { state.toast.push(pesan); }
  });
  context.simpanHasilOpname();
  assert.equal(state.modal, 0);
  assert.match(state.toast[0], /Belum ada stok fisik/);
});
