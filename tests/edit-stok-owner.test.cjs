// Uji regresi: edit stok langsung (Ubah stok di Master Barang dan Tambah/Ubah
// batch di Stok & Batch) khusus Owner. Stok Opname tetap boleh untuk semua
// role karena hanya menghitung fisik tanpa melihat stok sistem.
// Tanpa kredensial, database, browser, atau jaringan.
// Run: node --test tests/edit-stok-owner.test.cjs
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const js = fs.readFileSync(path.join(root, 'public/js_master.js'), 'utf8');
const api = fs.readFileSync(path.join(root, 'supabase/functions/api/index.ts'), 'utf8');

/** Ambil source satu fungsi global dengan mencocokkan kurung kurawal penutupnya. */
function sumberFungsi(nama) {
  const awal = js.indexOf('function ' + nama + '(');
  assert.notEqual(awal, -1, 'fungsi ' + nama + ' ada di js_master.js');
  let dalam = 0;
  for (let i = js.indexOf('{', awal); i < js.length; i++) {
    if (js[i] === '{') dalam++;
    else if (js[i] === '}') {
      dalam--;
      if (dalam === 0) return js.slice(awal, i + 1);
    }
  }
  throw new Error('fungsi ' + nama + ' tidak tertutup');
}

// ---------------------------------------------------------------- API ------
test('PERM: stok.simpanBatch dan stok.ubah hanya Owner; opname.list/simpan tetap semua role', () => {
  assert.ok(api.includes('"stok.simpanBatch": ["Owner"]'), 'stok.simpanBatch hanya Owner');
  assert.ok(api.includes('"stok.ubah": ["Owner"]'), 'stok.ubah hanya Owner');
  assert.ok(api.includes('"opname.kandidat": ["Apoteker", "Kasir"]'), 'hitung fisik SO oleh Apoteker & Kasir');
  for (const nama of ['opname.list', 'opname.simpan']) {
    assert.ok(api.includes(`"${nama}": ["Owner", "Apoteker", "Kasir"]`), `PERM ${nama} tetap mencakup ketiga role`);
  }
});

test('stok.ubah memakai jalur simpan opname (tercatat di stok_opname) dan hanya membalas ID', () => {
  assert.match(api, /if \(name === "stok\.ubah"\) return action\("opname\.simpan", data, s\);/, 'stok.ubah diteruskan ke jalur opname.simpan');
  const awal = api.indexOf('if (name === "opname.simpan")');
  assert.notEqual(awal, -1, 'handler opname.simpan ada');
  const akhir = api.indexOf('if (name === "user.list")');
  assert.ok(akhir > awal);
  const handler = api.slice(awal, akhir);
  assert.match(handler, /stok_opname/, 'koreksi tercatat di riwayat opname');
  assert.match(handler, /const sistem = Number\(b\.stok_real \|\| 0\), selisih = fisik - sistem/);
  assert.match(handler, /return \{ ID: id \};/);
});

// ----------------------------------------------------------- Frontend ------
test('Ubah stok di Master Barang memanggil stok.ubah, bukan opname.simpan', () => {
  const blok = sumberFungsi('simpanStokBarang');
  assert.match(blok, /api\('stok\.ubah'/);
  assert.doesNotMatch(blok, /api\('opname\.simpan'/);
});

test('hanya Stok Opname yang masih memanggil opname.simpan', () => {
  const panggilan = js.match(/api\('opname\.simpan'/g) || [];
  assert.equal(panggilan.length, 1, 'tepat satu pemanggil opname.simpan');
  const pos = js.indexOf("api('opname.simpan'");
  const awalOpname = js.indexOf('/* --------------------------------------------------- Stok Opname');
  const akhirOpname = js.indexOf('/* --------------------------------------------------- Pelanggan / CRM');
  assert.ok(awalOpname !== -1 && akhirOpname > awalOpname);
  assert.ok(pos > awalOpname && pos < akhirOpname, 'pemanggil opname.simpan ada di blok Stok Opname');
});

test('tombol tambah/edit batch dan ubah stok digantung pada bolehEditStok()', () => {
  assert.match(js, /function bolehEditStok\(\) \{\s+return typeof SESSION !== 'undefined' && !!\(SESSION && SESSION\.user && SESSION\.user\.role === 'Owner'\);/);
  assert.match(js, /\(bolehEditStok\(\) \? '<button id="stTambah" class="btn btn-primary">Tambah batch<\/button>' : ''\)/);
  assert.match(js, /!bolehEditStok\(\) \? '' : \(belumAdaBatch/);
  assert.match(sumberFungsi('formBatch'), /if \(!bolehEditStok\(\)\) \{ toast\('Hanya Owner/);
  assert.match(sumberFungsi('formStokBarang'), /if \(!bolehEditStok\(\)\) \{ toast\('Hanya Owner/);
});

// --------------------------------------------------- Perilaku (VM) --------
function vmBolehEditStok(role) {
  const ctx = vm.createContext({ SESSION: role === undefined ? undefined : { user: { role } } });
  vm.runInContext(sumberFungsi('bolehEditStok'), ctx);
  return ctx.bolehEditStok();
}

test('bolehEditStok hanya benar untuk Owner', () => {
  assert.equal(vmBolehEditStok('Owner'), true);
  for (const role of ['Apoteker', 'Kasir', undefined]) assert.equal(vmBolehEditStok(role), false, 'role ' + role + ' bukan Owner');
});

function vmFormStok(role) {
  const state = { toast: [], modal: 0, api: [] };
  const ctx = vm.createContext({
    SESSION: { user: { role } },
    toast: function (pesan) { state.toast.push(pesan); },
    modalBuka: function () { state.modal++; },
    modalTutup: function () {},
    api: function (nama) { state.api.push(nama); return { then: function () { return { catch: function () {} }; } }; },
    String: String, Number: Number, Math: Math
  });
  vm.runInContext(sumberFungsi('bolehEditStok'), ctx);
  vm.runInContext(sumberFungsi('formStokBarang'), ctx);
  ctx.formStokBarang({ k: 'OB1', n: 'Paracetamol' });
  return state;
}

test('formStokBarang ditolak untuk Apoteker dan Kasir, dibuka untuk Owner', () => {
  for (const role of ['Apoteker', 'Kasir']) {
    const state = vmFormStok(role);
    assert.equal(state.modal, 0, role + ' tidak membuka modal Ubah stok');
    assert.equal(state.api.length, 0, role + ' tidak memanggil API');
    assert.match(state.toast[0] || '', /Hanya Owner/);
  }
  const owner = vmFormStok('Owner');
  assert.equal(owner.modal, 1, 'Owner membuka modal Ubah stok');
  assert.deepEqual(owner.api, ['stok.list']);
});

function vmFormBatch(role) {
  const state = { toast: [], modal: 0, api: [] };
  const ctx = vm.createContext({
    SESSION: { user: { role } },
    esc: function (v) { return String(v == null ? '' : v); },
    modalBuka: function () { state.modal++; },
    modalTutup: function () {},
    toast: function (pesan) { state.toast.push(pesan); },
    val: function () { return ''; },
    numVal: function () { return 0; },
    confirm: function () { return true; },
    api: function (nama) { state.api.push(nama); },
    Number: Number, String: String, Math: Math
  });
  vm.runInContext(sumberFungsi('bolehEditStok'), ctx);
  vm.runInContext(sumberFungsi('formBatch'), ctx);
  ctx.formBatch(null);
  return state;
}

test('formBatch ditolak untuk Apoteker dan Kasir, dibuka untuk Owner', () => {
  for (const role of ['Apoteker', 'Kasir']) {
    const state = vmFormBatch(role);
    assert.equal(state.modal, 0, role + ' tidak membuka modal batch');
    assert.equal(state.api.length, 0);
    assert.match(state.toast[0] || '', /Hanya Owner/);
  }
  assert.equal(vmFormBatch('Owner').modal, 1, 'Owner membuka modal Tambah batch');
});

const FUNGSI_STOK = [
  'bolehEditStok', 'muatStok', 'gambarPagerStok', 'marginStok', 'marginStokChip', 'marginStokCell', 'marginTinjauStok',
  'tipePerluTinjauStok', 'perluTinjauStok', 'ambangTinjauBawaan', 'ambangTinjauStok', 'ambangTinjauSatu',
  'tinjauStokBadge', 'pesanKosongStok'
];
const SUMBER_TIPE_STOK = js.match(/var STOK_TINJAU_TIPE = \[[\s\S]*?\];/)[0];

function vmMuatStok(role) {
  const dom = {
    stBody: { innerHTML: '' }, stPager: { innerHTML: '' }, stHint: { textContent: '' },
    stKritis: { checked: false }, stKosong: { checked: false }, stTinjau: { checked: false },
    stTinjauAmbangUmum: { value: '20' }, stTinjauAmbangNakes: { value: '20' }, stTinjauAmbangMutasi: { value: '20' }
  };
  const rows = [
    { Nama_Obat: 'Ada batch', Kode_Obat: 'OB1', Kode_Batch: 'B1', Expired_Date: '2027-01-01', Stok_Real: 5, Harga_Modal_Batch: 1000, Margin_Umum: 30, Margin_Nakes: 30, Margin_Mutasi: 30 },
    { Nama_Obat: 'Belum ada batch', Kode_Obat: 'OB2', Aktif: 'YA', Belum_Ada_Batch: true, Stok_Real: 0 }
  ];
  const ctx = vm.createContext({
    SESSION: { user: { role } },
    STOK_LIMIT: 50, STOK_OFFSET: 0,
    document: { getElementById: function (id) { return dom[id] || null; } },
    val: function (id) { return id === 'stStatus' ? 'semua' : id === 'stUrut' ? 'nama' : ''; },
    api: function () {
      return { then: function (cb) { cb({ rows: rows, total: rows.length, limit: 50, offset: 0, page_count: rows.length, has_more: false }); return { catch: function () {} }; } };
    },
    esc: function (v) { return String(v == null ? '' : v); },
    angka: function (v) { return String(v); },
    rupiah: function (v) { return String(v); },
    tglIndo: function (v) { return String(v || ''); },
    chipExpired: function () { return ''; },
    tabelKosong: function () { return ''; },
    isFinite: isFinite, Number: Number, String: String, Math: Math
  });
  for (const nama of FUNGSI_STOK) vm.runInContext(sumberFungsi(nama), ctx);
  vm.runInContext(SUMBER_TIPE_STOK, ctx);
  ctx.muatStok(0);
  return dom.stBody.innerHTML;
}

test('baris Stok & Batch: tombol Ubah/Tambah batch hanya tampil untuk Owner', () => {
  const owner = vmMuatStok('Owner');
  assert.match(owner, /data-batch=/, 'Owner melihat tombol Ubah batch');
  assert.match(owner, /data-produk-index=/, 'Owner melihat tombol Tambah batch');
  for (const role of ['Apoteker', 'Kasir']) {
    const html = vmMuatStok(role);
    assert.ok(html.includes('Ada batch'), role + ' tetap melihat daftar stok');
    assert.doesNotMatch(html, /data-batch=|data-produk-index=|Tambah batch|>Ubah</, role + ' tidak melihat tombol edit stok');
  }
});

function vmRenderStok(role) {
  const dom = {};
  const elemenKosong = function () {
    return {
      innerHTML: '', textContent: '', value: '', checked: false, placeholder: '',
      onclick: null, onchange: null, oninput: null,
      addEventListener: function () {}, closest: function () { return null; }
    };
  };
  const ctx = vm.createContext({
    SESSION: role === undefined ? undefined : { user: { role } },
    VIEWS: {},
    document: { getElementById: function (id) { if (!dom[id]) dom[id] = elemenKosong(); return dom[id]; } },
    val: function () { return ''; },
    api: function () { return { then: function () { return { catch: function () {} }; } }; },
    esc: function (v) { return String(v == null ? '' : v); },
    angka: function (v) { return String(v); },
    rupiah: function (v) { return String(v); },
    tglIndo: function (v) { return String(v || ''); },
    chipExpired: function () { return ''; },
    tabelKosong: function () { return ''; },
    clearTimeout: function () {}, setTimeout: function () {},
    isFinite: isFinite, Number: Number, String: String, Math: Math
  });
  vm.runInContext(js, ctx);
  vm.runInContext('VIEWS.stok.render(document.getElementById("app"))', ctx);
  return dom.app.innerHTML;
}

test('layar Stok & Batch: tombol Tambah batch hanya dirender untuk Owner', () => {
  assert.match(vmRenderStok('Owner'), /id="stTambah"/);
  assert.doesNotMatch(vmRenderStok('Apoteker'), /id="stTambah"/);
});

function vmMuatBarang(role) {
  const dom = {
    bgBody: { innerHTML: '', onclick: null },
    bgKartu: { innerHTML: '', onclick: null },
    bgPager: { innerHTML: '', onclick: null }
  };
  const rows = [{
    Kode_Obat: 'OB1', Nama_Obat: 'Paracetamol', Kategori: 'Obat', Aktif: 'YA', stok: 5, Stok_Min: 10, Satuan: 'strip',
    Harga_Modal: 8000, Harga_Jual_Umum: 10000, Harga_Khusus: 9000, Harga_Jual_Mutasi: 9500, PPN: 11
  }];
  const ctx = vm.createContext({
    SESSION: { user: { role } },
    BARANG_HAL: 1,
    document: { getElementById: function (id) { return dom[id] || null; } },
    val: function () { return ''; },
    api: function () {
      return { then: function (cb) { cb({ rows: rows, total: 1, halaman: 1, per_halaman: 100, jumlah_halaman: 1 }); return { catch: function () {} }; } };
    },
    esc: function (v) { return String(v == null ? '' : v); },
    angka: function (v) { return String(v); },
    rupiah: function (v) { return String(v); },
    tabelKosong: function () { return ''; },
    JSON: JSON, Number: Number, String: String, Math: Math
  });
  for (const nama of ['bolehEditStok', 'muatBarang', 'gambarPagerBarang']) vm.runInContext(sumberFungsi(nama), ctx);
  ctx.muatBarang(1);
  return dom;
}

test('Master Barang: tombol Ubah stok (tabel & kartu) hanya tampil untuk Owner', () => {
  const owner = vmMuatBarang('Owner');
  assert.match(owner.bgBody.innerHTML, /data-stok=/, 'Owner melihat tombol Ubah stok di tabel');
  assert.match(owner.bgKartu.innerHTML, /data-stok=/, 'Owner melihat chip Ubah stok di kartu');
  for (const role of ['Apoteker', 'Kasir']) {
    const non = vmMuatBarang(role);
    assert.ok(non.bgBody.innerHTML.includes('Paracetamol'), role + ' tetap melihat daftar barang');
    assert.doesNotMatch(non.bgBody.innerHTML, /data-stok=|✎/, role + ' tidak melihat tombol Ubah stok di tabel');
    assert.doesNotMatch(non.bgKartu.innerHTML, /data-stok=|✎/, role + ' tidak melihat chip Ubah stok di kartu');
  }
});
