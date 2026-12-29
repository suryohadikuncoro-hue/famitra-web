// Uji regresi logout tak terduga (laporan pemilik 29 Des 2026):
// 1. Backend: gangguan database/PostgREST saat memeriksa sesi TIDAK boleh
//    dianggap "sesi berakhir" (NO_SESSION). Hanya sesi yang benar-benar tidak
//    ada/kedaluwarsa yang mengembalikan null; error dilempar (HTTP 500 biasa).
// 2. Umur sesi diperpanjang dari 6 jam menjadi 12 jam sejak aktivitas terakhir
//    supaya jeda operasional (tablet menganggur semalaman) tidak memaksa login.
// 3. Frontend: NO_SESSION hanya menghapus token yang memang ditolak; token baru
//    hasil login di tab lain tidak ikut terhapus, tab yang sudah memakai token
//    lebih baru tidak dikeluarkan, dan logout disinkronkan antar-tab.
// Tanpa kredensial, database, browser, atau jaringan.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const baca = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const apiTs = baca('supabase/functions/api/index.ts');
const promoJs = baca('supabase/functions/promo/index.ts');
const coreJs = baca('public/js_core.js');
const lotteryJs = baca('public/js_marketing_lottery.js');

/** Ambil sumber satu fungsi (termasuk kurung kurawal penutupnya), melewati
 *  string dan komentar supaya kurung di dalamnya tidak dihitung. */
function sumberFungsi(teks, nama) {
  const re = new RegExp('(?:async\\s+)?function\\s+' + nama + '\\s*\\(');
  const m = re.exec(teks);
  assert.ok(m, 'fungsi ' + nama + ' ditemukan');
  let dalam = 0;
  for (let i = teks.indexOf('{', m.index + m[0].length); i < teks.length; i++) {
    const c = teks[i], n = teks[i + 1];
    if (c === '/' && n === '/') { const nl = teks.indexOf('\n', i); i = nl < 0 ? teks.length : nl; continue; }
    if (c === '/' && n === '*') { const e = teks.indexOf('*/', i); i = e < 0 ? teks.length : e + 2; continue; }
    if (c === "'" || c === '"' || c === '`') {
      let j = i + 1;
      while (j < teks.length && teks[j] !== c) { if (teks[j] === '\\') j++; j++; }
      i = j; continue;
    }
    if (c === '{') dalam++;
    else if (c === '}') { dalam--; if (dalam === 0) return teks.slice(m.index, i + 1); }
  }
  throw new Error('kurung kurawal tidak berimbang pada fungsi ' + nama);
}

async function tangkapError(janji) {
  try { await janji; } catch (e) { return e; }
  assert.fail('seharusnya melempar error');
}

/* ====================================================================== */
/* Bagian A: backend api (sesiAktif / session / TTL)                       */
/* ====================================================================== */

function lingkunganSesiApi(jawabGet, opsi = {}) {
  const panggilan = [];
  const ctx = vm.createContext({
    db: async (table, query, init) => {
      panggilan.push({ table, query, init });
      if (init && init.method === 'PATCH') {
        if (opsi.gagalPatch) throw new Error('jaringan putus');
        return { ok: true, json: async () => null };
      }
      return jawabGet();
    }
  });
  const ttl = /var SESI_TTL_MS = ([^;]+);/.exec(apiTs);
  assert.ok(ttl, 'konstanta SESI_TTL_MS ada di api/index.ts');
  vm.runInContext('var SESI_TTL_MS = ' + ttl[1] + ';', ctx);
  vm.runInContext(sumberFungsi(apiTs, 'sesiAktif'), ctx);
  vm.runInContext(sumberFungsi(apiTs, 'session'), ctx);
  return { ctx, panggilan };
}

test('api: SESI_TTL_MS = 12 jam dan dipakai untuk login maupun perpanjangan', () => {
  assert.match(apiTs, /var SESI_TTL_MS = 12 \* 36e5;/);
  assert.equal((apiTs.match(/expires_at: new Date\(Date\.now\(\) \+ SESI_TTL_MS\)/g) || []).length, 2,
    'perpanjangan (PATCH) dan login (POST) sama-sama memakai SESI_TTL_MS');
  assert.doesNotMatch(apiTs, /6 \* 36e5/, 'tidak ada lagi umur sesi 6 jam yang tersisa');
});

test('api: query sesi gagal (HTTP bukan 2xx) melempar error, bukan mengembalikan null', async () => {
  const { ctx } = lingkunganSesiApi(() => ({ ok: false, status: 503, json: async () => ({ code: 'PGRST002', message: 'schema cache' }) }));
  const e = await tangkapError(ctx.sesiAktif('T1'));
  assert.match(e.message, /Gagal memeriksa sesi \(HTTP 503\)/);
});

test('api: respons sesi yang bukan array (objek error) melempar error, bukan null', async () => {
  const { ctx } = lingkunganSesiApi(() => ({ ok: true, json: async () => ({ code: '57014', message: 'statement timeout' }) }));
  const e = await tangkapError(ctx.sesiAktif('T1'));
  assert.match(e.message, /respons server tidak valid/);
});

test('api: sesi tidak ada/kedaluwarsa (array kosong) tetap null tanpa error', async () => {
  const { ctx, panggilan } = lingkunganSesiApi(() => ({ ok: true, json: async () => [] }));
  assert.equal(await ctx.sesiAktif('T1'), null);
  assert.equal(await ctx.session('T1'), null);
  assert.equal(panggilan.filter((p) => p.init && p.init.method === 'PATCH').length, 0, 'tidak memperpanjang sesi yang sudah mati');
});

test('api: sesi sah diperpanjang 12 jam dari sekarang', async () => {
  const baris = { token: 'T1', username: 'kasir1', role: 'Kasir', cabang_id: 'KARLA' };
  const { ctx, panggilan } = lingkunganSesiApi(() => ({ ok: true, json: async () => [baris] }));
  const sebelum = Date.now();
  const hasil = await ctx.session('T1');
  assert.equal(hasil, baris);
  const patch = panggilan.find((p) => p.init && p.init.method === 'PATCH');
  assert.ok(patch, 'PATCH perpanjangan dipanggil');
  assert.match(patch.query, /token=eq\.T1/);
  const sisa = new Date(JSON.parse(patch.init.body).expires_at).getTime() - sebelum;
  assert.ok(sisa > 12 * 36e5 - 60000 && sisa < 12 * 36e5 + 60000, 'expires_at ≈ sekarang + 12 jam');
});

test('api: gagal memperpanjang sesi tidak menggagalkan permintaan yang sesinya sah', async () => {
  const baris = { token: 'T1', username: 'kasir1', role: 'Kasir', cabang_id: 'KARLA' };
  const { ctx } = lingkunganSesiApi(() => ({ ok: true, json: async () => [baris] }), { gagalPatch: true });
  assert.equal(await ctx.session('T1'), baris);
});

test('api: tanpa token langsung null tanpa memanggil database', async () => {
  let dipanggil = false;
  const { ctx } = lingkunganSesiApi(() => { dipanggil = true; return { ok: true, json: async () => [] }; });
  assert.equal(await ctx.session(null), null);
  assert.equal(dipanggil, false);
});

/* ====================================================================== */
/* Bagian B: backend promo                                                 */
/* ====================================================================== */

function lingkunganSesiPromo(jawabGet) {
  const ctx = vm.createContext({ db: async () => jawabGet() });
  const sumber = sumberFungsi(promoJs, 'session')
    .replace(/\(\s*token\s*:\s*string\s*\|\s*null\s*\)/, '(token)');   // buang anotasi tipe TS
  vm.runInContext(sumber, ctx);
  return ctx;
}

test('promo: query sesi gagal melempar error, bukan dianggap sesi berakhir', async () => {
  const ctx = lingkunganSesiPromo(() => ({ ok: false, status: 500, json: async () => ({ message: 'db down' }) }));
  const e = await tangkapError(ctx.session('T1'));
  assert.match(e.message, /Gagal memeriksa sesi \(HTTP 500\)/);
});

test('promo: respons bukan array melempar error; array kosong tetap null; baris sah dikembalikan', async () => {
  let jawab = () => ({ ok: true, json: async () => ({ message: 'bukan array' }) });
  const ctx = lingkunganSesiPromo(() => jawab());
  assert.match((await tangkapError(ctx.session('T1'))).message, /respons server tidak valid/);
  jawab = () => ({ ok: true, json: async () => [] });
  assert.equal(await ctx.session('T1'), null);
  jawab = () => ({ ok: true, json: async () => [{ token: 'T1', role: 'Owner' }] });
  assert.deepEqual(await ctx.session('T1'), { token: 'T1', role: 'Owner' });
  assert.equal(await ctx.session(null), null);
});

test('promo: handler tetap membalas NO_SESSION hanya saat session() null', () => {
  assert.match(promoJs, /const s = await session\(token\); if \(!s\) return json\(\{ ok: false, error: "Sesi berakhir\. Silakan login kembali\.", code: "NO_SESSION" \}\);/);
});

/* ====================================================================== */
/* Bagian C: frontend js_core.js (paksaLogin, api, promoApi, sinkron tab) */
/* ====================================================================== */

function lingkunganCore() {
  const dom = {
    appScreen: { hidden: false },
    aidock: { hidden: true },
    loginScreen: { style: { display: 'none' } },
    loginError: { textContent: '', hidden: true }
  };
  const simpanan = {};
  const pendengar = {};
  const ctx = vm.createContext({
    document: { getElementById: (id) => dom[id] || null },
    window: { addEventListener: (ev, fn) => { (pendengar[ev] = pendengar[ev] || []).push(fn); } },
    localStorage: {
      getItem: (k) => (Object.prototype.hasOwnProperty.call(simpanan, k) ? simpanan[k] : null),
      setItem: (k, v) => { simpanan[k] = String(v); },
      removeItem: (k) => { delete simpanan[k]; }
    },
    SUPABASE_PROMO_URL: 'https://contoh.test/promo',
    SESSION: null,
    call: () => Promise.resolve(null),
    fetch: () => Promise.reject(new Error('fetch tidak diharapkan'))
  });
  for (const nama of ['api', 'promoApi', 'simpanSesi', 'paksaLogin', 'tampilkanErrorLogin', 'sinkronSesiAntarTab_']) {
    vm.runInContext(sumberFungsi(coreJs, nama), ctx);
  }
  return { ctx, dom, simpanan, pendengar };
}

test('js_core: listener storage terdaftar untuk sinkronisasi antar-tab', () => {
  assert.match(coreJs, /window\.addEventListener\('storage', sinkronSesiAntarTab_\);/);
  const { ctx } = lingkunganCore();
  assert.equal(typeof ctx.sinkronSesiAntarTab_, 'function');
});

test('api(): NO_SESSION untuk token tersimpan sendiri → logout + pesan + token dihapus', async () => {
  const { ctx, dom, simpanan } = lingkunganCore();
  ctx.SESSION = { token: 'T1' };
  simpanan.famitra_token = 'T1';
  ctx.call = () => Promise.resolve({ ok: false, error: 'Sesi berakhir. Silakan login kembali.', code: 'NO_SESSION' });
  const e = await tangkapError(ctx.api('dashboard.ringkasan', {}));
  assert.match(e.message, /Sesi berakhir/);
  assert.equal(ctx.SESSION, null);
  assert.equal(simpanan.famitra_token, undefined, 'token yang ditolak dihapus');
  assert.equal(dom.appScreen.hidden, true);
  assert.equal(dom.aidock.hidden, true);
  assert.equal(dom.loginScreen.style.display, '');
  assert.equal(dom.loginError.textContent, 'Sesi berakhir. Masuk kembali untuk melanjutkan.');
  assert.equal(dom.loginError.hidden, false);
});

test('api(): token baru hasil login di tab lain TIDAK ikut terhapus', async () => {
  const { ctx, dom, simpanan } = lingkunganCore();
  ctx.SESSION = { token: 'T1-lama' };       // tab ini masih memakai token lama
  simpanan.famitra_token = 'T2-baru';       // tab lain sudah login ulang
  ctx.call = () => Promise.resolve({ ok: false, error: 'Sesi berakhir. Silakan login kembali.', code: 'NO_SESSION' });
  await tangkapError(ctx.api('stok.list', {}));
  assert.equal(ctx.SESSION, null, 'tab ini kembali ke layar login');
  assert.equal(simpanan.famitra_token, 'T2-baru', 'token baru tab lain tetap utuh');
  assert.equal(dom.loginScreen.style.display, '');
});

test('api(): NO_SESSION untuk token lama diabaikan bila tab sudah memakai token lebih baru', async () => {
  const { ctx, dom, simpanan } = lingkunganCore();
  let selesaikan;
  ctx.SESSION = { token: 'T1' };
  simpanan.famitra_token = 'T1';
  ctx.call = () => new Promise((res) => { selesaikan = res; });
  const janji = ctx.api('stok.list', {});
  // Sebelum jawaban tiba, sesi di tab ini sudah diperbarui ke token baru.
  ctx.SESSION = { token: 'T2' };
  simpanan.famitra_token = 'T2';
  selesaikan({ ok: false, error: 'Sesi berakhir. Silakan login kembali.', code: 'NO_SESSION' });
  await tangkapError(janji);
  assert.equal(ctx.SESSION.token, 'T2', 'sesi baru di tab ini tidak dikeluarkan');
  assert.equal(simpanan.famitra_token, 'T2');
  assert.equal(dom.loginScreen.style.display, 'none', 'tetap di aplikasi');
  assert.equal(dom.appScreen.hidden, false);
});

test('api(): error biasa (bukan NO_SESSION) tidak mengeluarkan user', async () => {
  const { ctx, dom, simpanan } = lingkunganCore();
  ctx.SESSION = { token: 'T1' };
  simpanan.famitra_token = 'T1';
  ctx.call = () => Promise.resolve({ ok: false, error: 'Akses ditolak untuk role Kasir.', code: 'DENIED' });
  const e = await tangkapError(ctx.api('user.list', {}));
  assert.match(e.message, /Akses ditolak/);
  assert.equal(ctx.SESSION.token, 'T1');
  assert.equal(simpanan.famitra_token, 'T1');
  assert.equal(dom.loginScreen.style.display, 'none');
});

test('api(): token yang dikirim adalah token saat permintaan dibuat', async () => {
  const { ctx } = lingkunganCore();
  const terkirim = [];
  ctx.SESSION = { token: 'T1' };
  ctx.call = (fn, args) => { terkirim.push({ fn, args }); return Promise.resolve({ ok: true, data: 7 }); };
  assert.equal(await ctx.api('stok.list', { a: 1 }), 7);
  assert.equal(terkirim[0].fn, 'api');
  assert.equal(terkirim[0].args[0], 'stok.list');
  assert.equal(terkirim[0].args[1].a, 1);
  assert.equal(terkirim[0].args[2], 'T1');
});

test('api(): permintaan tanpa sesi (token null) tidak menghapus token tersimpan tab lain', async () => {
  const { ctx, simpanan, dom } = lingkunganCore();
  ctx.SESSION = null;
  simpanan.famitra_token = 'T2-baru';
  ctx.call = () => Promise.resolve({ ok: false, error: 'Sesi berakhir.', code: 'NO_SESSION' });
  await tangkapError(ctx.api('x', {}));
  assert.equal(simpanan.famitra_token, 'T2-baru');
  assert.equal(ctx.SESSION, null);
  assert.equal(dom.loginScreen.style.display, '');
});

test('promoApi(): NO_SESSION memakai penjagaan token yang sama', async () => {
  const { ctx, simpanan } = lingkunganCore();
  const body = [];
  ctx.SESSION = { token: 'T1' };
  simpanan.famitra_token = 'T2-baru';
  ctx.fetch = (url, init) => { body.push(JSON.parse(init.body)); return Promise.resolve({ json: () => Promise.resolve({ ok: false, code: 'NO_SESSION', error: 'Sesi berakhir.' }) }); };
  await tangkapError(ctx.promoApi('promo.aktif', {}));
  assert.equal(body[0].args[2], 'T1', 'token yang dikirim token sesi tab ini');
  assert.equal(ctx.SESSION, null);
  assert.equal(simpanan.famitra_token, 'T2-baru', 'token baru tab lain tidak terhapus');
});

test('paksaLogin tanpa opsi (tombol Keluar) selalu menghapus token tersimpan', () => {
  const { ctx, dom, simpanan } = lingkunganCore();
  ctx.SESSION = { token: 'T1' };
  simpanan.famitra_token = 'T2';
  ctx.paksaLogin('');
  assert.equal(ctx.SESSION, null);
  assert.equal(simpanan.famitra_token, undefined);
  assert.equal(dom.loginScreen.style.display, '');
  assert.equal(dom.loginError.textContent, '', 'keluar sengaja tanpa pesan error');
});

test('sinkronSesiAntarTab_: token dihapus tab lain → tab ini ikut ke login; token baru diabaikan', () => {
  const { ctx, dom, simpanan } = lingkunganCore();
  ctx.SESSION = { token: 'T1' };
  simpanan.famitra_token = 'T2-baru';   // sudah ada login ulang di tab lain
  // Tab lain menulis token baru → tab ini tidak boleh terganggu.
  ctx.sinkronSesiAntarTab_({ key: 'famitra_token', oldValue: null, newValue: 'T2-baru' });
  assert.equal(ctx.SESSION.token, 'T1');
  assert.equal(dom.loginScreen.style.display, 'none');
  // Tab lain menghapus token T1 (Keluar / sesi berakhir) → tab ini ikut ke login,
  // tetapi token baru T2 tidak ikut dihapus karena bukan token yang ditolak.
  delete simpanan.famitra_token;
  simpanan.famitra_token = 'T2-baru';
  ctx.sinkronSesiAntarTab_({ key: 'famitra_token', oldValue: 'T1', newValue: null });
  assert.equal(ctx.SESSION, null);
  assert.equal(simpanan.famitra_token, 'T2-baru');
  assert.equal(dom.loginScreen.style.display, '');
  // Kunci localStorage lain diabaikan.
  ctx.SESSION = { token: 'T9' };
  ctx.sinkronSesiAntarTab_({ key: 'famitra_opname_draft_KARLA_kasir', oldValue: 'x', newValue: null });
  assert.equal(ctx.SESSION.token, 'T9');
});

test('sinkronSesiAntarTab_: tab yang sudah di layar login tidak diapa-apakan', () => {
  const { ctx, dom } = lingkunganCore();
  ctx.SESSION = null;
  dom.loginScreen.style.display = '';
  dom.loginError.textContent = 'pesan lama';
  ctx.sinkronSesiAntarTab_({ key: 'famitra_token', oldValue: 'T1', newValue: null });
  assert.equal(ctx.SESSION, null);
  assert.equal(dom.loginScreen.style.display, '', 'tetap di layar login');
  assert.equal(dom.loginError.textContent, 'pesan lama', 'pesan login tidak ditimpa');
});

/* ====================================================================== */
/* Bagian D: modul lain yang memanggil paksaLogin                          */
/* ====================================================================== */

test('lottery & masukAplikasi meneruskan token yang ditolak ke paksaLogin', () => {
  assert.match(lotteryJs, /paksaLogin\("Sesi berakhir\. Silakan login ulang\.", \{ token: token \}\);/);
  assert.match(coreJs, /function masukAplikasi\(\) \{\s*var token = SESSION\.token;/);
  assert.match(coreJs, /if \(!res\.ok\) \{ paksaLogin\(res\.error, \{ token: token \}\); return; \}/);
  // Tidak ada lagi pemanggilan paksaLogin dari jawaban server tanpa token.
  const panggilan = coreJs.match(/paksaLogin\([^\n]*/g) || [];
  for (const baris of panggilan) {
    if (/^paksaLogin\(pesan, opsi\)/.test(baris)) continue;            // definisi
    if (/^paksaLogin\(''/i.test(baris)) continue;                      // tombol Keluar: sengaja tanpa opsi
    assert.match(baris, /\{ token:/, 'pemanggilan NO_SESSION menyertakan token: ' + baris);
  }
});
