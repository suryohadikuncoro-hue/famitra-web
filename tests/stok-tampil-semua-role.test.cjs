// Uji regresi: SO sudah selesai (31 Des 2026) — jumlah stok di Master Barang
// dan Stok & Batch kembali tampil untuk semua role (Owner, Apoteker, Kasir).
// Tombol edit stok (Ubah stok ✎, Tambah batch, Ubah batch) tetap khusus Owner
// (lihat juga tests/edit-stok-owner.test.cjs).
// Tanpa kredensial, database, browser, atau jaringan.
// Run: node --test tests/stok-tampil-semua-role.test.cjs
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const js = fs.readFileSync(path.join(root, 'public/js_master.js'), 'utf8');

const ROLES_NON_OWNER = ['Apoteker', 'Kasir'];
const SEMUA_ROLE = ['Owner', ...ROLES_NON_OWNER];

/** Ambil source satu fungsi global dengan mencocokkan kurung kurawal penutupnya. */
function sumberFungsi(nama, sumber = js) {
  const awal = sumber.indexOf('function ' + nama + '(');
  assert.notEqual(awal, -1, 'fungsi ' + nama + ' ada di js_master.js');
  let dalam = 0;
  for (let i = sumber.indexOf('{', awal); i < sumber.length; i++) {
    if (sumber[i] === '{') dalam++;
    else if (sumber[i] === '}') {
      dalam--;
      if (dalam === 0) return sumber.slice(awal, i + 1);
    }
  }
  throw new Error('fungsi ' + nama + ' tidak tertutup');
}

function elemenKosong() {
  return {
    innerHTML: '', textContent: '', value: '', checked: false, placeholder: '',
    onclick: null, onchange: null, oninput: null,
    addEventListener: function () {}, closest: function () { return null; }
  };
}

/** Render satu layar utuh (js_master.js dijalankan di vm) untuk role tertentu. */
function renderLayar(role, ekspresiRender) {
  const dom = {};
  const ctx = vm.createContext({
    SESSION: { user: { role: role } },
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
  vm.runInContext(ekspresiRender, ctx);
  return dom.app.innerHTML;
}

test('header Master Barang: kolom Stok tampil untuk semua role', () => {
  for (const role of SEMUA_ROLE) {
    const html = renderLayar(role, 'VIEWS.barang.render(document.getElementById("app"))');
    assert.match(html, /<th>Kode<\/th><th>Nama obat<\/th><th>Kategori<\/th><th class="c">Stok<\/th>/, role + ' melihat kolom Stok');
  }
});

test('header Stok & Batch: kolom Stok dan kontrol berbasis stok tampil untuk semua role; Tambah batch tetap Owner saja', () => {
  for (const role of SEMUA_ROLE) {
    const html = renderLayar(role, 'VIEWS.stok.render(document.getElementById("app"))');
    assert.match(html, /<th class="c">Stok<\/th>/, role + ' melihat kolom Stok');
    assert.match(html, /<option value="stok_asc">Stok paling sedikit<\/option>/, role + ' melihat urutan stok');
    assert.match(html, /<option value="stok_desc">Stok paling banyak<\/option>/, role + ' melihat urutan stok terbanyak');
    assert.match(html, /id="stStatus" class="inp st-filter-select" aria-label="Filter status stok">/, role + ': filter status stok tampil');
    assert.match(html, /<input id="stKosong" type="checkbox" checked/, role + ': centang Sembunyikan stok kosong tampil');
    assert.match(html, /<label class="chip st-filter-check" style="cursor:pointer"><input id="stKritis"/, role + ': Segera kedaluwarsa tampil');
    assert.doesNotMatch(html, /display:none/, role + ': tidak ada kontrol stok yang disembunyikan');
    assert.match(html, /id="stTinjau"/, role + ': filter Perlu ditinjau tetap ada');
    if (role === 'Owner') assert.match(html, /id="stTambah"/, 'Owner melihat tombol Tambah batch');
    else assert.doesNotMatch(html, /id="stTambah"/, role + ' tidak melihat tombol Tambah batch');
  }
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
    SESSION: { user: { role: role } },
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

test('Master Barang: angka stok tampil untuk semua role; tombol Ubah stok (✎) tetap hanya Owner', () => {
  const owner = vmMuatBarang('Owner');
  assert.match(owner.bgBody.innerHTML, /<span class="chip chip-bad">5<\/span>/, 'Owner melihat angka stok di tabel');
  assert.match(owner.bgBody.innerHTML, /data-stok=/, 'Owner melihat tombol Ubah stok di tabel');
  assert.match(owner.bgKartu.innerHTML, /5 strip ✎/, 'Owner melihat angka stok + tombol di kartu');
  assert.equal((owner.bgBody.innerHTML.match(/<td/g) || []).length, 10, 'baris Owner punya 10 sel');

  for (const role of ROLES_NON_OWNER) {
    const non = vmMuatBarang(role);
    assert.match(non.bgBody.innerHTML, /<span class="chip chip-bad">5<\/span>/, role + ' melihat angka stok di tabel');
    assert.equal((non.bgBody.innerHTML.match(/<td/g) || []).length, 10, role + ': baris tetap 10 sel (termasuk sel stok)');
    assert.doesNotMatch(non.bgBody.innerHTML, /data-stok=|✎/, role + ' tidak melihat tombol Ubah stok di tabel');
    assert.match(non.bgKartu.innerHTML, /class="chip chip-warn">5 strip<\/span>/, role + ' melihat angka stok di kartu');
    assert.doesNotMatch(non.bgKartu.innerHTML, /data-stok=|✎/, role + ' tidak melihat tombol Ubah stok di kartu');
    assert.match(non.bgKartu.innerHTML, /Paracetamol/, role + ' tetap melihat kartu barang');
    assert.match(non.bgKartu.innerHTML, /10000/, role + ' tetap melihat harga di kartu');
  }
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
    SESSION: { user: { role: role } },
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

test('Stok & Batch: sel angka stok dirender untuk semua role; tombol edit batch tetap Owner saja', () => {
  const barisDi = function (html) {
    const i = html.indexOf('Ada batch');
    const awal = html.lastIndexOf('<tr>', i);
    return html.slice(awal, html.indexOf('</tr>', i));
  };
  const owner = vmMuatStok('Owner');
  assert.match(owner, /<td data-label="Stok" class="c num">5<\/td>/, 'Owner melihat sel stok');
  assert.equal((barisDi(owner).match(/<td/g) || []).length, 8, 'baris Owner punya 8 sel');
  assert.match(barisDi(owner), /data-batch=/, 'Owner melihat tombol Ubah batch');

  for (const role of ROLES_NON_OWNER) {
    const html = vmMuatStok(role);
    assert.ok(html.includes('Ada batch'), role + ' tetap melihat daftar batch');
    assert.match(html, /<td data-label="Stok" class="c num">5<\/td>/, role + ' melihat sel stok');
    const baris = barisDi(html);
    assert.equal((baris.match(/<td/g) || []).length, 8, role + ': baris 8 sel (termasuk sel stok)');
    assert.match(baris, /data-label="Modal efektif"/, role + ' tetap melihat modal efektif');
    assert.match(baris, /data-label="Margin batch"/, role + ' tetap melihat margin batch');
    assert.doesNotMatch(baris, /data-batch=|data-produk-index=|>Ubah</, role + ' tidak melihat tombol edit batch');
  }
});
