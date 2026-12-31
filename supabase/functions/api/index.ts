// api_batch_fixed_index.ts

var SUPABASE_URL = Deno.env.get("SUPABASE_URL");
var SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || Deno.env.get("SUPABASE_SERVICE_KEY");
var headers = { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, "Content-Type": "application/json" };
// Konteks audit: header ini diteruskan PostgREST ke trigger public.catat_log_audit()
// (migrasi 20261224020000_log_audit_stok.sql) supaya log_audit tahu siapa pelakunya,
// lewat jalur mana, referensinya, dan alasannya. Teks di-base64 agar aman sebagai
// nilai header HTTP (tanpa karakter non-ASCII / baris baru).
var b64 = (teks) => {
  const bytes = new TextEncoder().encode(String(teks == null ? "" : teks));
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
};
var ctxHdr = (s, sumber, ref, alasan) => ({
  "x-famitra-user": b64(s && s.username || ""),
  "x-famitra-sumber": String(sumber || ""),
  "x-famitra-ref": b64(ref || ""),
  "x-famitra-alasan": b64(alasan || "")
});
var json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS", "Content-Type": "application/json" } });
var db = async (table, query = "", init = {}) => fetch(`${SUPABASE_URL}/rest/v1/${table}${query}`, { ...init, headers: { ...headers, ...init.headers || {} } });
var sha256 = async (text) => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)))).map((x) => x.toString(16).padStart(2, "0")).join("");
var today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(/* @__PURE__ */ new Date());
var clock = () => new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Jakarta", hour: "2-digit", minute: "2-digit", hour12: false }).format(/* @__PURE__ */ new Date());
var shift = () => {
  const h = Number(clock().slice(0, 2));
  // Jam operasional 07:00-21:00 (Pagi 07:00-13:59, Sore 14:00-20:59). Batas ini
  // harus sama dengan shiftSekarang_() di public/js_core.js dan v_shift di RPC
  // pos_checkout.
  return h >= 7 && h < 14 ? "Pagi" : h >= 14 && h < 21 ? "Sore" : "Luar Jam";
};
var normWA = (v) => {
  let s = String(v || "").replace(/\D/g, "");
  if (s.startsWith("0")) s = "62" + s.slice(1);
  if (!s.startsWith("62") && s) s = "62" + s;
  return s;
};
var daysUntil = (s) => Math.ceil(((/* @__PURE__ */ new Date(`${s}T00:00:00+07:00`)).getTime() - (/* @__PURE__ */ new Date()).getTime()) / 864e5);
var rangeOf = (f) => {
  const now = /* @__PURE__ */ new Date();
  const d = today();
  const mode = f?.mode || "hari_ini";
  if (mode === "custom" && f?.dari && f?.sampai) return { from: f.dari, to: f.sampai, label: `${f.dari} \u2013 ${f.sampai}` };
  if (mode === "mingguan") {
    const end = /* @__PURE__ */ new Date(`${d}T00:00:00+07:00`);
    const start = new Date(end.getTime() - 6 * 864e5);
    return { from: start.toISOString().slice(0, 10), to: d, label: "7 hari terakhir" };
  }
  if (mode === "bulanan") {
    const y = f?.tahun || d.slice(0, 4), m = f?.bulan || d.slice(5, 7);
    const start = `${y}-${m}-01`;
    // Hitung hari terakhir secara UTC agar tanggal tidak mundur satu hari
    // ketika ISO string dikonversi dari zona waktu Asia/Jakarta.
    const lastDay = new Date(Date.UTC(Number(y), Number(m), 0)).getUTCDate();
    const end = `${y}-${m}-${String(lastDay).padStart(2, "0")}`;
    return { from: start, to: end, label: `Bulan ${m}/${y}` };
  }
  if (mode === "tahunan") return { from: `${f?.tahun || d.slice(0, 4)}-01-01`, to: `${f?.tahun || d.slice(0, 4)}-12-31`, label: `Tahun ${f?.tahun || d.slice(0, 4)}` };
  return { from: d, to: d, label: "Hari ini" };
};
var qsRange = (r, dateField) => `?${dateField}=gte.${r.from}&${dateField}=lte.${r.to}`;
// PostgREST memakai koma sebagai pemisah kondisi di dalam or=(...), sehingga
// nilai pencarian yang mengandung koma membuat SELURUH query ditolak HTTP 400.
// Ini nyata terjadi: kode obat seperti "MOL-0,75" dan nama pelanggan seperti
// "Budi, Siti". Operandnya harus dibungkus tanda kutip ganda, dan metakarakter
// ILIKE di-escape lebih dulu. Logika yang sama sudah dipakai pencarian
// Stok & Batch (lihat `pattern` di stok.list); sekarang dipakai bersama.
var polaCari = (nilai) => {
  const teks = String(nilai == null ? "" : nilai);
  const qLike = teks.replace(/[\\%_*]/g, "\\$&");
  const quoted = qLike.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  const enc = encodeURIComponent(quoted).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `%22%25${enc}%25%22`;
};
// Search mode batch must match the batch code OR its parent product code/name.
// An empty aliased embed lets PostgREST express this cross-resource OR while
// keeping filtering, exact count, ordering, and pagination in the database.
function filterBatchCari(q, pattern, cab) {
  if (!q) return { select: "", filter: "" };
  return {
    select: ",master_search:master_barang()",
    filter: `&master_search.cabang_id=eq.${cab}&master_search.or=(kode_obat.ilike.${pattern},nama_obat.ilike.${pattern})&or=(kode_batch.ilike.${pattern},master_search.not.is.null)`
  };
}
// Baris dari stok_opname diurutkan terbaru lebih dulu. Ambil satu status terakhir
// per barang+batch agar penolakan hari ini mengembalikan item ke antrean hitung.
function opnameTerbaruPerBatch(rows) {
  const terbaru = new Map();
  for (const row of rows || []) {
    const key = `${String(row.kode_obat || "").trim()}|${String(row.kode_batch || "").trim()}`;
    if (!terbaru.has(key)) terbaru.set(key, row);
  }
  return terbaru;
}
// Daftar nilai untuk in.(...) juga memakai koma sebagai pemisah, jadi setiap
// nilai wajib dibungkus tanda kutip ganda. Tanpa itu kode seperti "MOL-0,75"
// terpecah menjadi dua kode yang tidak ada: barang dianggap tidak ditemukan dan
// penjualannya ditolak "Barang ini tidak ditemukan atau nonaktif".
var daftarIn = (arr) => arr.map((nilai) => encodeURIComponent(`"${String(nilai == null ? "" : nilai).replace(/"/g, '\\"')}"`)).join(",");
var PERM = {
  "pos.cariBarang": ["Owner", "Apoteker", "Kasir"],
  "pos.seringDibeli": ["Owner", "Apoteker", "Kasir"],
  "pos.cekTotal": ["Owner", "Apoteker", "Kasir"],
  "pos.cariCustomer": ["Owner", "Apoteker", "Kasir"],
  "pos.suggestCustomer": ["Owner", "Apoteker", "Kasir"],
  "pos.daftarCustomer": ["Owner", "Apoteker", "Kasir"],
  "pos.notaTerakhir": ["Owner", "Apoteker", "Kasir"],
  "pos.simpanTransaksi": ["Owner", "Apoteker", "Kasir"],
  "barang.list": ["Owner", "Apoteker"],
  "barang.simpan": ["Owner", "Apoteker"],
  "barang.hapus": ["Owner", "Apoteker"],
  "barang.aktifkan": ["Owner", "Apoteker"],
  "barang.hapusPermanen": ["Owner", "Apoteker"],
  "stok.list": ["Owner", "Apoteker"],
  // Edit stok langsung (Ubah batch di Stok & Batch, dan Ubah stok di Master
  // Barang) khusus Owner. Stok Opname tetap boleh untuk semua role karena
  // hanya menghitung fisik tanpa melihat stok sistem.
  "stok.simpanBatch": ["Owner"],
  "stok.ubah": ["Owner"],
  // Owner tidak ikut melakukan SO (tidak mengisi stok fisik); hitung fisik
  // dilakukan Apoteker/Kasir dan hasilnya menjadi usulan untuk disetujui Owner.
  // opname.simpan tetap menerima Owner karena jalur Ubah stok di Master Barang
  // (stok.ubah) memakai opname.simpan sebagai pencatatannya.
  "opname.kandidat": ["Apoteker", "Kasir"],
  "opname.list": ["Owner", "Apoteker", "Kasir"],
  "opname.simpan": ["Owner", "Apoteker", "Kasir"],
  // SO dari Kasir/Apoteker berstatus usulan; hanya Owner yang menyetujui/menolak.
  "opname.setujui": ["Owner"],
  "opname.tolak": ["Owner"],
  // Pratinjau selisih terkini untuk popup persetujuan Owner sebelum memutuskan.
  "opname.pratinjau": ["Owner"],
  // Persetujuan massal usulan SO: hanya usulan yang selisihnya tepat 0 yang
  // disetujui otomatis; sisanya tetap menunggu ditinjau manual oleh Owner.
  "opname.pratinjauMassal": ["Owner"],
  "opname.setujuiMassal": ["Owner"],
  // Log audit perubahan stok & master barang (tabel public.log_audit) khusus Owner.
  "log.list": ["Owner"],
  "crm.list": ["Owner", "Apoteker"],
  "crm.simpan": ["Owner", "Apoteker"],
  "refill.list": ["Owner", "Apoteker"],
  "refill.generate": ["Owner", "Apoteker"],
  "notification.pending": ["Owner", "Apoteker"],
  "reward.list": ["Owner", "Apoteker", "Kasir"],
  "refill.simpan": ["Owner", "Apoteker"],
  "refill.status": ["Owner", "Apoteker"],
  "dashboard.ringkasan": ["Owner", "Apoteker", "Kasir"],
  "beli.list": ["Owner", "Apoteker"],
  "beli.simpan": ["Owner", "Apoteker"],
  "beli.supplier": ["Owner", "Apoteker"],
  "beli.simpanSupplier": ["Owner", "Apoteker"],
  "beli.detail": ["Owner", "Apoteker"],
  "beli.batal": ["Owner", "Apoteker"],
  "harga.pengaturan": ["Owner", "Apoteker"],
  "harga.simpanPengaturan": ["Owner"],
  "harga.markupPreview": ["Owner"],
  "harga.markupTerapkan": ["Owner"],
  "loyalty.expire": ["Owner", "Apoteker"],
  "biaya.list": ["Owner", "Kasir"],
  "biaya.simpan": ["Owner", "Kasir"],
  "biaya.hapus": ["Owner"],
  "laporan.labaRugi": ["Owner"],
  "user.list": ["Owner"],
  "user.simpan": ["Owner"],
  "user.hapus": ["Owner"],
  "cabang.list": ["Owner", "Apoteker"],
  "retur.jualList": ["Owner", "Apoteker", "Kasir"],
  "retur.jualSimpan": ["Owner", "Apoteker", "Kasir"],
  "riwayat.notaList": ["Owner", "Apoteker", "Kasir"],
  "riwayat.notaDetail": ["Owner", "Apoteker", "Kasir"],
  "retur.beliList": ["Owner"],
  "retur.beliSimpan": ["Owner"],
  "retur.beliApprove": ["Owner"]
};
var RIWAYAT_NOTA_ROLE = {
  Owner: ["penjualan", "pembelian", "retur_jual", "retur_beli"],
  Apoteker: ["penjualan", "pembelian", "retur_jual"],
  Kasir: ["penjualan", "retur_jual"]
};
var RIWAYAT_NOTA_CFG = {
  penjualan: {
    label: "Penjualan", table: "trx_penjualan", detailTable: "trx_penjualan_detail", key: "no_nota", tanggal: "tanggal",
    order: "timestamp.desc,no_nota.desc",
    searchFields: ["no_nota"], detailSearchFields: ["nama_obat", "kode_obat"],
    listSelect: "no_nota,tanggal,jam,nama_pelanggan,petugas_transaksi,shift,harga_akhir",
    headerSelect: "no_nota,tanggal,jam,nama_pelanggan,petugas_transaksi,shift,subtotal,diskon,harga_akhir",
    detailSelect: "kode_obat,nama_obat,kode_batch,qty,harga_satuan,subtotal",
    row: (x) => ({ No_Dokumen: x.no_nota, No_Asal: "", Tanggal: x.tanggal, Jam: x.jam, Pihak: x.nama_pelanggan || "Umum", Petugas: x.petugas_transaksi || "", Shift: x.shift || "", Total: x.harga_akhir, Status: "" }),
    header: (x) => ({ No_Dokumen: x.no_nota, Tanggal: x.tanggal, Jam: x.jam, Pihak: x.nama_pelanggan || "Umum", Petugas: x.petugas_transaksi || "", Shift: x.shift, Subtotal: x.subtotal, Diskon: x.diskon, Total: x.harga_akhir }),
    item: (x) => ({ Kode_Obat: x.kode_obat, Nama_Obat: x.nama_obat, Kode_Batch: x.kode_batch, Qty: x.qty, Harga_Satuan: x.harga_satuan, Subtotal: x.subtotal })
  },
  pembelian: {
    label: "Pembelian", table: "trx_pembelian", detailTable: "trx_pembelian_detail", key: "no_faktur", tanggal: "tanggal_faktur",
    order: "timestamp.desc,no_faktur.desc",
    searchFields: ["no_faktur", "no_faktur_supplier"], detailSearchFields: ["nama_obat", "kode_obat"],
    listSelect: "no_faktur,no_faktur_supplier,supplier,kategori,tanggal_faktur,jatuh_tempo,total_item,total_tagihan,petugas",
    headerSelect: "no_faktur,no_faktur_supplier,supplier,kategori,tanggal_faktur,jatuh_tempo,total_item,total_tagihan,petugas",
    detailSelect: "kode_obat,nama_obat,kode_batch,expired_date,qty,harga_netto,ppn,diskon,subtotal",
    row: (x) => ({ No_Dokumen: x.no_faktur, No_Asal: x.no_faktur_supplier || "", Tanggal: x.tanggal_faktur, Jam: "", Pihak: x.supplier || "", Petugas: x.petugas || "", Total: x.total_tagihan, Status: x.kategori || "", Jumlah_Item: x.total_item }),
    header: (x) => ({ No_Dokumen: x.no_faktur, No_Asal: x.no_faktur_supplier || "", Tanggal: x.tanggal_faktur, Pihak: x.supplier || "", Petugas: x.petugas || "", Kategori: x.kategori, Jatuh_Tempo: x.jatuh_tempo, Jumlah_Item: x.total_item, Total: x.total_tagihan }),
    item: (x) => ({ Kode_Obat: x.kode_obat, Nama_Obat: x.nama_obat, Kode_Batch: x.kode_batch, Expired_Date: x.expired_date, Qty: x.qty, Harga_Satuan: x.harga_netto, PPN: x.ppn, Diskon: x.diskon, Subtotal: x.subtotal })
  },
  retur_jual: {
    label: "Retur Penjualan", table: "trx_retur_jual", detailTable: "trx_retur_jual_detail", key: "no_retur", tanggal: "tanggal",
    order: "timestamp.desc,no_retur.desc",
    searchFields: ["no_retur", "no_nota_asal"], detailSearchFields: ["nama_obat", "kode_obat"],
    listSelect: "no_retur,no_nota_asal,tanggal,jam,nama_pelanggan,petugas,shift,total_refund,alasan",
    headerSelect: "no_retur,no_nota_asal,tanggal,jam,nama_pelanggan,petugas,shift,total_refund,alasan",
    detailSelect: "kode_obat,nama_obat,kode_batch,qty,harga_satuan,subtotal,kondisi",
    row: (x) => ({ No_Dokumen: x.no_retur, No_Asal: x.no_nota_asal || "", Tanggal: x.tanggal, Jam: x.jam, Pihak: x.nama_pelanggan || "Umum", Petugas: x.petugas || "", Shift: x.shift || "", Total: x.total_refund, Status: "Retur", Keterangan: x.alasan || "" }),
    header: (x) => ({ No_Dokumen: x.no_retur, No_Asal: x.no_nota_asal || "", Tanggal: x.tanggal, Jam: x.jam, Pihak: x.nama_pelanggan || "Umum", Petugas: x.petugas || "", Shift: x.shift, Total: x.total_refund, Alasan: x.alasan || "" }),
    item: (x) => ({ Kode_Obat: x.kode_obat, Nama_Obat: x.nama_obat, Kode_Batch: x.kode_batch, Qty: x.qty, Harga_Satuan: x.harga_satuan, Subtotal: x.subtotal, Kondisi: x.kondisi })
  },
  retur_beli: {
    label: "Retur Pembelian", table: "trx_retur_beli", detailTable: "trx_retur_beli_detail", key: "no_retur", tanggal: "tanggal",
    order: "timestamp.desc,no_retur.desc",
    searchFields: ["no_retur", "no_faktur_asal"], detailSearchFields: ["nama_obat", "kode_obat"],
    listSelect: "no_retur,no_faktur_asal,supplier,tanggal,status,created_by,approved_by,total_refund,alasan",
    headerSelect: "no_retur,no_faktur_asal,supplier,tanggal,status,created_by,approved_by,tanggal_approval,total_refund,alasan",
    detailSelect: "kode_obat,nama_obat,kode_batch,qty,harga_netto,subtotal,kondisi",
    row: (x) => ({ No_Dokumen: x.no_retur, No_Asal: x.no_faktur_asal || "", Tanggal: x.tanggal, Jam: "", Pihak: x.supplier || "", Petugas: x.created_by || "", Total: x.total_refund, Status: x.status || "", Keterangan: x.alasan || "" }),
    header: (x) => ({ No_Dokumen: x.no_retur, No_Asal: x.no_faktur_asal || "", Tanggal: x.tanggal, Pihak: x.supplier || "", Petugas: x.created_by || "", Disetujui_Oleh: x.approved_by || "", Tanggal_Approval: x.tanggal_approval, Status: x.status || "", Total: x.total_refund, Alasan: x.alasan || "" }),
    item: (x) => ({ Kode_Obat: x.kode_obat, Nama_Obat: x.nama_obat, Kode_Batch: x.kode_batch, Qty: x.qty, Harga_Satuan: x.harga_netto, Subtotal: x.subtotal, Kondisi: x.kondisi })
  }
};
// Cabang WAJIB datang dari sesi. Tidak ada lagi fallback "KARLA": kalau cabang
// tidak bisa ditentukan, permintaan GAGAL (bagian 2 dokumen rencana).
var cabangSesi = (s) => {
  const c = s && s.cabang_id ? String(s.cabang_id).trim() : "";
  if (!c) throw new Error("Sesi ini tidak punya cabang. Hubungi Owner untuk melengkapi data akun.");
  return c;
};
async function one(table, query) {
  const r = await db(table, query);
  const x = await r.json();
  return Array.isArray(x) ? x[0] : null;
}
// Umur sesi dihitung ulang dari aktivitas terakhir (setiap panggilan api yang
// sah memperpanjang expires_at). 12 jam menutup jeda operasional apotek
// 07.00-21.00 (mis. tablet kasir menganggur semalam) tanpa membiarkan sesi
// hidup berhari-hari. Sebelumnya 6 jam: sesi mati saat didiamkan semalaman.
var SESI_TTL_MS = 12 * 36e5;
// Periksa sesi. Kembalikan null HANYA kalau sesi memang tidak ada atau sudah
// kedaluwarsa. Gangguan database/PostgREST sesaat harus MELEMPAR error (jadi
// HTTP 500 biasa), BUKAN dianggap "sesi berakhir": sebelumnya `one()` mengubah
// respons error apa pun menjadi null sehingga user yang sedang aktif terlempar
// ke layar login (laporan 29 Des 2026).
async function sesiAktif(token) {
  if (!token) return null;
  const r = await db("app_sessions", `?token=eq.${encodeURIComponent(token)}&expires_at=gt.${encodeURIComponent((/* @__PURE__ */ new Date()).toISOString())}&select=*`);
  if (!r.ok) throw new Error("Gagal memeriksa sesi (HTTP " + r.status + "). Coba lagi sebentar.");
  const x = await r.json();
  if (!Array.isArray(x)) throw new Error("Gagal memeriksa sesi: respons server tidak valid. Coba lagi sebentar.");
  return x[0] || null;
}
async function session(token) {
  const s = await sesiAktif(token);
  if (!s) return null;
  // Perpanjang masa sesi. Kegagalan memperpanjang tidak boleh menggagalkan
  // permintaan yang sesinya sudah terbukti sah.
  try {
    await db("app_sessions", `?token=eq.${encodeURIComponent(token)}`, { method: "PATCH", body: JSON.stringify({ expires_at: new Date(Date.now() + SESI_TTL_MS).toISOString() }) });
  } catch (_) {}
  return s;
}
async function login(username, password, roleDipilih) {
  const u = await one("app_users", `?username=ilike.${encodeURIComponent(username.trim())}&select=*`);
  if (!u || u.password_hash !== await sha256(password)) return { ok: false, error: "Username atau password salah." };
  if (u.aktif !== "YA") return { ok: false, error: "Akun ini dinonaktifkan. Hubungi Owner." };
  if (roleDipilih && u.role !== roleDipilih) return { ok: false, error: `Akun ini terdaftar sebagai ${u.role}, bukan ${roleDipilih}.` };
  // User tanpa cabang GAGAL login dengan pesan jelas (bagian 6 dokumen).
  if (!u.cabang_id || !String(u.cabang_id).trim()) return { ok: false, error: "Akun ini belum punya cabang. Hubungi Owner untuk melengkapi data akun." };
  const token = crypto.randomUUID().replaceAll("-", "") + crypto.randomUUID().replaceAll("-", "");
  const user = { username: u.username, nama: u.nama, role: u.role, cabang_id: String(u.cabang_id).trim(), login_at: (/* @__PURE__ */ new Date()).toISOString(), shift: shift() };
  const r = await db("app_sessions", "", { method: "POST", headers: { ...headers, Prefer: "return=minimal" }, body: JSON.stringify({ token, username: u.username, nama: u.nama, role: u.role, cabang_id: user.cabang_id, shift: user.shift, expires_at: new Date(Date.now() + SESI_TTL_MS).toISOString() }) });
  if (!r.ok) throw new Error(await r.text());
  return { ok: true, data: { token, user } };
}
var menus = {
  Owner: [{ id: "dashboard", label: "Dashboard" }, { id: "pos", label: "Kasir / POS" }, { id: "barang", label: "Master Barang" }, { id: "stok", label: "Stok & Batch" }, { id: "beli", label: "Pembelian" }, { id: "crm", label: "Pelanggan" }, { id: "marketing", label: "Marketing" }, { id: "biaya", label: "Biaya Operasional" }, { id: "opname", label: "Stok Opname" }, { id: "laporan", label: "Laporan Laba Rugi" }, { id: "retur", label: "Retur" }, { id: "log", label: "Log Aktivitas" }, { id: "user", label: "Manajemen User" }],
  Apoteker: [{ id: "dashboard", label: "Dashboard" }, { id: "pos", label: "Kasir / POS" }, { id: "barang", label: "Master Barang" }, { id: "stok", label: "Stok & Batch" }, { id: "beli", label: "Pembelian" }, { id: "crm", label: "Pelanggan" }, { id: "opname", label: "Stok Opname" }, { id: "retur", label: "Retur" }],
  Kasir: [{ id: "dashboard", label: "Dashboard" }, { id: "pos", label: "Kasir / POS" }, { id: "biaya", label: "Biaya Operasional" }, { id: "opname", label: "Stok Opname" }, { id: "retur", label: "Retur" }]
};
function menuSaya(s) {
  const menu = (menus[s.role] || []).slice();
  if (RIWAYAT_NOTA_ROLE[s.role]) menu.push({ id: "riwayat", label: "Riwayat Nota" });
  return { menu, user: { username: s.username, nama: s.nama, role: s.role, cabang_id: cabangSesi(s), login_at: s.login_at, shift: s.shift }, apotek: "Apotek Fa-Mitra", halamanAwal: s.role === "Kasir" ? "pos" : "dashboard" };
}
// Ambil SEMUA baris (PostgREST membatasi jumlah baris per request), 1000 per halaman.
async function semua(table, query) {
  const rows = [];
  for (let offset = 0; ; offset += 1000) {
    const r = await db(table, `${query}&limit=1000&offset=${offset}`);
    if (!r.ok) throw new Error(await r.text());
    const page = await r.json();
    rows.push(...page);
    if (page.length < 1000) return rows;
    if (rows.length > 200000) throw new Error("Data terlalu besar. Gunakan rentang lebih pendek.");
  }
}
// Filter in.(...) dikirim PostgREST lewat URL. Daftar kode obat yang panjang
// (mis. ratusan item SO yang menunggu) membuat URL terlalu panjang dan request
// gagal ("error sending request ... /rest/v1/stok_batch"), jadi kode dipecah
// per POTONG_IN nilai. Dipakai opname.list & opname.pratinjauMassal (Owner).
var POTONG_IN = 40;
async function semuaStokBatchKode(cab, kodeList, kolom) {
  const rows = [];
  for (let i = 0; i < kodeList.length; i += POTONG_IN) {
    const potong = kodeList.slice(i, i + POTONG_IN);
    rows.push(...await semua("stok_batch", `?cabang_id=eq.${cab}&kode_obat=in.(${daftarIn(potong)})&select=${kolom}`));
  }
  return rows;
}
// Sama seperti di atas, untuk master_barang: nama barang bagi kotak pencarian
// Owner di halaman Stok Opname (daftar kode obat bisa ratusan → tetap dipotong).
async function semuaMasterBarangKode(cab, kodeList, kolom) {
  const rows = [];
  for (let i = 0; i < kodeList.length; i += POTONG_IN) {
    const potong = kodeList.slice(i, i + POTONG_IN);
    rows.push(...await semua("master_barang", `?cabang_id=eq.${cab}&kode_obat=in.(${daftarIn(potong)})&select=${kolom}`));
  }
  return rows;
}
/* Kunci gabungan barang + batch untuk mencocokkan detail faktur dengan stok_batch. */
function stokKunciBatchSupplier(kodeObat, kodeBatch) {
  return String(kodeObat || "").trim().toUpperCase() + "\u001f" + String(kodeBatch || "").trim();
}
/* Daftar nilai aman untuk operator PostgREST in.(...). */
function stokSupplierIn(values) {
  return [...new Set((values || []).map((v) => String(v == null ? "" : v).trim()).filter(Boolean))]
    .map((v) => encodeURIComponent(`"${v.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`)).join(",");
}
/* Murni memetakan supplier dari detail faktur aktif. Header faktur dibatasi
 * per cabang oleh pemanggil; hanya status AKTIF yang boleh ditampilkan. */
function stokSupplierDariRiwayat(rows, detailRows, invoiceRows) {
  const invoiceByNo = new Map((invoiceRows || [])
    .filter((h) => String(h.status || "").toUpperCase() === "AKTIF")
    .map((h) => [String(h.no_faktur || ""), h]));
  const rowKeys = new Set((rows || [])
    .filter((r) => r && !r.Belum_Ada_Batch && r.Kode_Batch)
    .map((r) => stokKunciBatchSupplier(r.Kode_Obat, r.Kode_Batch)));
  const suppliersByKey = new Map();
  (detailRows || []).forEach((d) => {
    const key = stokKunciBatchSupplier(d.kode_obat, d.kode_batch);
    if (!rowKeys.has(key)) return;
    const header = invoiceByNo.get(String(d.no_faktur || ""));
    const supplier = String(header && header.supplier || "").trim();
    if (!header || !supplier) return;
    if (!suppliersByKey.has(key)) suppliersByKey.set(key, new Set());
    suppliersByKey.get(key).add(supplier);
  });
  return (rows || []).map((row) => {
    const names = suppliersByKey.get(stokKunciBatchSupplier(row.Kode_Obat, row.Kode_Batch)) || new Set();
    return { ...row, Supplier: [...names].sort((a, b) => a.localeCompare(b, "id")).join(" · ") };
  });
}
/* Margin terendah hanya pasti diketahui bila ketiga tingkat harga punya margin. */
function marginTerendahStok(row) {
  const values = [row.Margin_Umum, row.Margin_Nakes, row.Margin_Mutasi];
  if (values.some((v) => v === null || v === undefined || v === "" || !Number.isFinite(Number(v)))) return null;
  return Math.min(...values.map(Number));
}
/* Mengurutkan seluruh hasil yang sudah difilter; nilai tidak tersedia diletakkan terakhir. */
function urutkanStokMarginTerendah(rows) {
  return (rows || []).slice().sort((a, b) => {
    const am = marginTerendahStok(a), bm = marginTerendahStok(b);
    if (am === null && bm !== null) return 1;
    if (bm === null && am !== null) return -1;
    if (am !== null && bm !== null && am !== bm) return am - bm;
    return String(a.Nama_Obat || "").localeCompare(String(b.Nama_Obat || "")) ||
      String(a.Kode_Batch || "").localeCompare(String(b.Kode_Batch || ""));
  });
}

// Retur penjualan dalam rentang (dihitung pada TANGGAL RETUR) beserta HPP barang
// yang kembali (qty retur x harga_modal batch asal di trx_penjualan_detail).
async function returDalamRentang(cabangId, r0) {
  const cab = encodeURIComponent(cabangId);
  const returs = await semua("trx_retur_jual", `${qsRange(r0, "tanggal")}&cabang_id=eq.${cab}&select=no_retur,no_nota_asal,total_refund,shift&order=no_retur`);
  if (!returs.length) return [];
  const hppPer = {};
  for (let i = 0; i < returs.length; i += 100) {
    const potong = returs.slice(i, i + 100);
    const det = await semua("trx_retur_jual_detail", `?cabang_id=eq.${cab}&no_retur=in.(${potong.map((x) => encodeURIComponent(x.no_retur)).join(",")})&select=no_retur,kode_obat,kode_batch,qty&order=id`);
    const asal = await semua("trx_penjualan_detail", `?cabang_id=eq.${cab}&no_nota=in.(${[...new Set(potong.map((x) => encodeURIComponent(x.no_nota_asal)))].join(",")})&select=no_nota,kode_obat,kode_batch,harga_modal&order=id`);
    for (const d of det) {
      const nota = potong.find((x) => x.no_retur === d.no_retur).no_nota_asal;
      const ref = asal.find((x) => x.no_nota === nota && x.kode_obat === d.kode_obat && x.kode_batch === d.kode_batch);
      hppPer[d.no_retur] = (hppPer[d.no_retur] || 0) + Number(d.qty || 0) * Number(ref ? ref.harga_modal : 0);
    }
  }
  return returs.map((x) => ({ ...x, refund: Number(x.total_refund || 0), hpp: hppPer[x.no_retur] || 0 }));
}
// Jumlah yang sudah diretur untuk 1 nota: total refund + qty per obat|batch.
async function sudahDiretur(cabangId, noNota) {
  const cab = encodeURIComponent(cabangId);
  const rs = await semua("trx_retur_jual", `?cabang_id=eq.${cab}&no_nota_asal=eq.${encodeURIComponent(noNota)}&select=no_retur,total_refund&order=no_retur`);
  const qty = {};
  if (rs.length) {
    const det = await semua("trx_retur_jual_detail", `?cabang_id=eq.${cab}&no_retur=in.(${rs.map((x) => encodeURIComponent(x.no_retur)).join(",")})&select=kode_obat,kode_batch,qty&order=id`);
    for (const d of det) qty[`${d.kode_obat}|${d.kode_batch}`] = (qty[`${d.kode_obat}|${d.kode_batch}`] || 0) + Number(d.qty || 0);
  }
  return { refund: rs.reduce((n, x) => n + Number(x.total_refund || 0), 0), qty };
}
async function stokDashboard(cabangId) {
  // Semua baris (paginasi), bukan maks. 5000, supaya hitungan stok akurat.
  const [barang, batch] = await Promise.all([
    semua("master_barang", `?cabang_id=eq.${encodeURIComponent(cabangId)}&aktif=eq.YA&select=kode_obat,nama_obat,stok_min&order=kode_obat`),
    semua("stok_batch", `?cabang_id=eq.${encodeURIComponent(cabangId)}&select=kode_obat,kode_batch,expired_date,stok_real,harga_modal_batch&order=expired_date,id_batch`)
  ]);
  const nama = Object.fromEntries(barang.map((x) => [x.kode_obat, x.nama_obat]));
  const min = Object.fromEntries(barang.map((x) => [x.kode_obat, Number(x.stok_min || 0)]));
  const total = {};
  batch.forEach((x) => {
    total[x.kode_obat] = (total[x.kode_obat] || 0) + Number(x.stok_real || 0);
  });
  const expiring = batch.filter((x) => Number(x.stok_real || 0) > 0 && daysUntil(x.expired_date) <= 90).map((x) => ({ Kode_Obat: x.kode_obat, Nama_Obat: nama[x.kode_obat] || x.kode_obat, Kode_Batch: x.kode_batch, Expired_Date: x.expired_date, Stok_Real: x.stok_real, Harga_Modal_Batch: x.harga_modal_batch == null ? null : Number(x.harga_modal_batch), sisa_hari: daysUntil(x.expired_date) }));
  const stok_menipis = barang.filter((x) => (total[x.kode_obat] || 0) <= Number(x.stok_min || 0)).map((x) => ({ Kode_Obat: x.kode_obat, Nama_Obat: x.nama_obat, stok: total[x.kode_obat] || 0, minimal: Number(x.stok_min || 0) }));
  // Untuk visual "kesehatan stok" di dashboard: aman / menipis / habis dari produk aktif.
  const stok_habis_total = barang.filter((x) => (total[x.kode_obat] || 0) <= 0).length;
  const modal = Object.fromEntries(batch.map((x) => [`${x.kode_obat}|${x.kode_batch}`, x.harga_modal_batch == null ? null : Number(x.harga_modal_batch)]));
  const expiringWithoutModal = expiring.some((x) => x.Harga_Modal_Batch == null);
  return { produk_aktif_total: barang.length, stok_habis_total, expiring_unit: expiring.reduce((n, x) => n + Number(x.Stok_Real || 0), 0),
    // nilai = unit x harga modal batch (sebelumnya berisi jumlah unit)
    expiring_nilai: expiringWithoutModal ? null : expiring.reduce((n, x) => n + Number(x.Stok_Real || 0) * modal[`${x.Kode_Obat}|${x.Kode_Batch}`], 0), expiring_nilai_tidak_lengkap: expiringWithoutModal, expiring_kritis: expiring.filter((x) => x.sisa_hari <= 30).length, expiring, stok_menipis_total: stok_menipis.length, stok_menipis };
}
async function action(name, data, s) {
  if (name === "pos.cariBarang") {
    const q = String(data.q || "").trim();
    const tipe = data.tipe || "Umum";
    const cab = cabangSesi(s);
    const price = tipe === "Tenaga Kesehatan" ? "harga_khusus" : tipe === "Apotek Lain" ? "harga_jual_mutasi" : "harga_jual_umum";
    const r = await db("master_barang", `?cabang_id=eq.${encodeURIComponent(cab)}&aktif=eq.YA&or=(kode_obat.ilike.${polaCari(q)},nama_obat.ilike.${polaCari(q)},barcode.ilike.${polaCari(q)})&select=*%2Cstok_batch(stok_real%2Ckode_batch%2Cexpired_date%2Ccabang_id)&limit=25`);
    const rows = await r.json();
    return rows.map((b) => {
      const bs = (b.stok_batch || []).filter((x) => x.cabang_id === cab && Number(x.stok_real) > 0).sort((a, z) => String(a.expired_date).localeCompare(String(z.expired_date)));
      const first = bs[0];
      return { Kode_Obat: b.kode_obat, Nama_Obat: b.nama_obat, Satuan: b.satuan, Barcode: b.barcode, harga: Number(b[price] || b.harga_jual_umum || 0), stok: bs.reduce((n, x) => n + Number(x.stok_real || 0), 0), batch_terdekat: first?.kode_batch || "", expired: first?.expired_date || "", sisa_hari: first ? daysUntil(first.expired_date) : null, exact: b.kode_obat.toLowerCase() === q.toLowerCase() || b.barcode === q };
    });
  }
  if (name === "pos.seringDibeli") {
    // Akses cepat "Sering dibeli": 12 produk dengan qty terjual terbanyak di
    // cabang sesi selama N hari terakhir. Hanya agregat produk — tanpa data
    // pelanggan sama sekali. Produk stok 0 tetap dikembalikan (kasir melihat
    // badge "habis"), yang dibuang hanya produk nonaktif/tak ada di master.
    const cab = cabangSesi(s);
    const hari = Math.min(180, Math.max(7, Number(data.hari) || 30));
    const batas = new Date(Date.now() - hari * 864e5).toISOString().slice(0, 10);
    const limit = Math.min(24, Math.max(4, Number(data.limit) || 12));
    // View analitik teragregasi per (cabang, tanggal, kode) → jumlahkan di sini.
    const qtyPerKode = /* @__PURE__ */ new Map();
    const HALAMAN = 1e3;
    for (let i = 0; i < 8; i++) {
      // `order` wajib ada: tanpa urutan tetap, LIMIT/OFFSET bisa melewatkan atau
      // menggandakan baris sehingga jumlah "terjual" per produk jadi keliru dan
      // daftar Sering dibeli tidak akurat. View ini teragregasi per
      // (cabang, tanggal, kode_obat), jadi ketiganya membuat urutan pasti.
      const r = await db("v_analitik_produk", `?cabang_id=eq.${encodeURIComponent(cab)}&tanggal=gte.${batas}&select=kode_obat,qty&order=cabang_id.asc,tanggal.asc,kode_obat.asc&limit=${HALAMAN}&offset=${i * HALAMAN}`);
      if (!r.ok) throw new Error(await r.text());
      const rows = await r.json();
      rows.forEach((x) => {
        const k = String(x.kode_obat || "").toUpperCase();
        if (k) qtyPerKode.set(k, (qtyPerKode.get(k) || 0) + Number(x.qty || 0));
      });
      if (rows.length < HALAMAN) break;
    }
    const urut = [...qtyPerKode.entries()].filter(([, q]) => q > 0).sort((a, b) => b[1] - a[1]).slice(0, limit);
    if (!urut.length) return [];
    const kodeList = urut.map((x) => x[0]);
    const r2 = await db("master_barang", `?cabang_id=eq.${encodeURIComponent(cab)}&aktif=eq.YA&kode_obat=in.(${daftarIn(kodeList)})&select=kode_obat,nama_obat,satuan,stok_batch(stok_real,kode_batch,expired_date,cabang_id)`);
    if (!r2.ok) throw new Error(await r2.text());
    const info = /* @__PURE__ */ new Map((await r2.json()).map((b) => [String(b.kode_obat).toUpperCase(), b]));
    return urut.filter(([k]) => info.has(k)).map(([k, qty]) => {
      const b = info.get(k);
      const bs = (b.stok_batch || []).filter((x) => x.cabang_id === cab && Number(x.stok_real) > 0).sort((a, z) => String(a.expired_date).localeCompare(String(z.expired_date)));
      const first = bs[0];
      return { Kode_Obat: k, Nama_Obat: b.nama_obat, Satuan: b.satuan, terjual: qty, stok: bs.reduce((n, x) => n + Number(x.stok_real || 0), 0), batch_terdekat: first?.kode_batch || "", expired: first?.expired_date || "", sisa_hari: first ? daysUntil(first.expired_date) : null };
    });
  }
  if (name === "pos.cekTotal") {
    // Hitung ulang total secara otoritatif TANPA menulis apa pun. Dipakai kasir
    // sebelum menyimpan: kalau harga master berubah sejak item masuk keranjang,
    // layar dan nota bisa berbeda. pos_checkout tetap menghitung sendiri, jadi
    // ini murni pencegahan agar kasir menyesuaikan uang sebelum uang diterima.
    const items = Array.isArray(data.items) ? data.items : [];
    if (!items.length) throw new Error("Keranjang kosong.");
    const cab = cabangSesi(s);
    const tipe = data.tipe_customer || "Umum";
    const price = tipe === "Tenaga Kesehatan" ? "harga_khusus" : tipe === "Apotek Lain" ? "harga_jual_mutasi" : "harga_jual_umum";
    const kodeList = [...new Set(items.map((x) => String(x.kode || "").toUpperCase()).filter(Boolean))];
    if (!kodeList.length) throw new Error("Keranjang kosong.");
    const r = await db("master_barang", `?cabang_id=eq.${encodeURIComponent(cab)}&kode_obat=in.(${daftarIn(kodeList)})&select=kode_obat,nama_obat,aktif,harga_jual_umum,harga_khusus,harga_jual_mutasi`);
    if (!r.ok) throw new Error(await r.text());
    const map = /* @__PURE__ */ new Map((await r.json()).map((b) => [String(b.kode_obat).toUpperCase(), b]));
    const tidakAda = [];
    const hasil = [];
    let subtotal = 0;
    for (const it of items) {
      const k = String(it.kode || "").toUpperCase();
      const qty = Math.max(0, Number(it.qty) || 0);
      const b = map.get(k);
      if (!b || b.aktif !== "YA" || qty <= 0) {
        if (!tidakAda.includes(k)) tidakAda.push(k);
        continue;
      }
      const harga = Number(b[price] || b.harga_jual_umum || 0);
      subtotal += harga * qty;
      hasil.push({ kode: k, nama: b.nama_obat, qty, harga, subtotal: harga * qty });
    }
    return { tidak_ada: tidakAda, items: hasil, subtotal };
  }
  if (name === "refill.list") {
    const r = await db("refill_programs", `?cabang_id=eq.${encodeURIComponent(cabangSesi(s))}&status=eq.ACTIVE&select=*,master_customer(nama,nomor_wa)&order=next_reminder_date.asc&limit=200`);
    if (!r.ok) throw new Error(await r.text());
    return (await r.json()).map((x) => ({ ID: x.id, Customer_ID: x.customer_id, Nama: x.master_customer?.nama, Nomor_WA: x.master_customer?.nomor_wa, Kode_Obat: x.kode_obat, Cycle_Days: x.cycle_days, Last_Purchase: x.last_purchase_date, Next_Reminder: x.next_reminder_date, Status: x.status }));
  }
  if (name === "refill.simpan") {
    const cabang = cabangSesi(s);
    const p = { cabang_id: cabang, customer_id: data.customer_id, kode_obat: String(data.kode_obat || "").trim(), cycle_days: Math.max(1, Number(data.cycle_days || 30)), last_purchase_date: data.last_purchase_date || today(), next_reminder_date: data.next_reminder_date || data.last_purchase_date || today(), stamp_count: 0, status: "ACTIVE" };
    if (!p.customer_id || !p.kode_obat) throw new Error("Pelanggan dan kode obat wajib diisi.");
    // Pelanggan harus milik cabang sesi (temuan 11); siklus hanya 30/60/90
    // (refill_programs_cycle_days_check) supaya pesannya jelas, bukan check_violation.
    const cust = await one("master_customer", `?id=eq.${encodeURIComponent(p.customer_id)}&cabang_id=eq.${encodeURIComponent(cabang)}&select=id`);
    if (!cust) throw new Error("Pelanggan tersebut bukan milik cabang Anda.");
    if (![30, 60, 90].includes(Number(p.cycle_days))) throw new Error("Siklus hari hanya boleh 30, 60, atau 90.");
    const r = await db("refill_programs", "", { method: "POST", headers: { ...headers, Prefer: "return=minimal" }, body: JSON.stringify(p) });
    if (!r.ok) throw new Error(await r.text());
    return true;
  }
  if (name === "refill.status") {
    const r = await db("refill_programs", `?id=eq.${encodeURIComponent(data.id)}&cabang_id=eq.${encodeURIComponent(cabangSesi(s))}`, { method: "PATCH", headers: { ...headers, Prefer: "return=minimal" }, body: JSON.stringify({ status: data.status === "ACTIVE" ? "PAUSED" : "ACTIVE" }) });
    if (!r.ok) throw new Error(await r.text());
    return true;
  }
  if (name === "refill.generate") {
    const r = await db("rpc/generate_refill_reminders", "", { method: "POST", headers: { ...headers, Prefer: "return=representation" }, body: JSON.stringify({ p_cabang_id: cabangSesi(s) }) });
    if (!r.ok) throw new Error(await r.text());
    return { queued: Number(await r.json()) || 0 };
  }
  if (name === "notification.pending") {
    const r = await db("notification_log", `?cabang_id=eq.${encodeURIComponent(cabangSesi(s))}&status=eq.PENDING&select=*&order=created_at.asc&limit=200`);
    if (!r.ok) throw new Error(await r.text());
    return await r.json();
  }
  if (name === "crm.list") {
    // Auto-expire poin yang lebih tua dari 12 bulan sebelum tampilkan CRM
    await db("rpc/expire_loyalty_points", "", { method: "POST", headers: { ...headers, Prefer: "return=representation" } });
    const q = String(data.q || "").trim();
    const tipe = String(data.tipe || "Semua");
    const parts = [`select=*`, `order=nama.asc`, `limit=500`];
    if (q) parts.push(`or=(nama.ilike.${polaCari(q)},nomor_wa.ilike.${polaCari(q)})`);
    if (tipe && tipe !== "Semua") parts.push(`tipe_customer=eq.${encodeURIComponent(tipe)}`);
    const r = await db("master_customer", `?cabang_id=eq.${encodeURIComponent(cabangSesi(s))}&${parts.join("&")}`);
    if (!r.ok) throw new Error(await r.text());
    const rows = await r.json();
    return rows.map((c) => ({ ID: c.id, Nomor_WA: c.nomor_wa, Nama: c.nama, Tipe_Customer: c.tipe_customer, Alamat: c.alamat, Nomor_Izin: c.nomor_izin, Total_Belanja: c.total_belanja, Jumlah_Transaksi: c.jumlah_transaksi, Tanggal_Terakhir_Beli: c.tanggal_terakhir_beli, Segment_CRM: c.segment_crm, Tier: c.tier, Total_Points: c.total_points, Total_Spend_MTD: c.total_spend_mtd, Consent_Marketing: c.consent_marketing }));
  }
  if (name === "loyalty.expire") {
    const r = await db("rpc/expire_loyalty_points", "", { method: "POST", headers: { ...headers, Prefer: "return=representation" } });
    if (!r.ok) throw new Error(await r.text());
    return { expired: Number(await r.json()) || 0 };
  }
  if (name === "pos.cariCustomer") {
    const wa = normWA(data.wa);
    const c = await one("master_customer", `?cabang_id=eq.${encodeURIComponent(cabangSesi(s))}&nomor_wa=eq.${encodeURIComponent(wa)}&select=*`);
    return c ? { found: true, Nomor_WA: c.nomor_wa, Nama: c.nama, Tipe_Customer: c.tipe_customer, Alamat: c.alamat, Total_Belanja: c.total_belanja, Jumlah_Transaksi: c.jumlah_transaksi, Tanggal_Terakhir_Beli: c.tanggal_terakhir_beli, Segment_CRM: c.segment_crm, Tier: c.tier, Total_Points: c.total_points, Total_Spend_MTD: c.total_spend_mtd, Consent_Marketing: c.consent_marketing } : { found: false, Nomor_WA: wa };
  }
  if (name === "pos.suggestCustomer") {
    const q = String(data.q || "").trim().slice(0, 80);
    if (!q) return [];
    const needle = data.mode === "wa" ? normWA(q) : q;
    const filter = `or=(nama.ilike.${polaCari(needle)},nomor_wa.ilike.${polaCari(needle)})`;
    const r = await db("master_customer", `?cabang_id=eq.${encodeURIComponent(cabangSesi(s))}&${filter}&select=id,nomor_wa,nama,tipe_customer&order=nama.asc&limit=12`);
    if (!r.ok) throw new Error(await r.text());
    return (await r.json()).map((c) => ({ ID: c.id, Nomor_WA: c.nomor_wa, Nama: c.nama, Tipe_Customer: c.tipe_customer }));
  }
  if (name === "pos.daftarCustomer" || name === "crm.simpan") {
    const wa = normWA(data.wa || data.Nomor_WA);
    const payload = { cabang_id: cabangSesi(s), nomor_wa: wa, nama: data.nama || data.Nama, tipe_customer: data.tipe || data.Tipe_Customer || "Umum", alamat: data.alamat || data.Alamat || "", nomor_izin: data.izin || data.Nomor_Izin || "" };
    const r = await db("master_customer", "", { method: "POST", headers: { ...headers, Prefer: "resolution=merge-duplicates,return=minimal" }, body: JSON.stringify(payload) });
    if (!r.ok) throw new Error(await r.text());
    return true;
  }
  if (name === "barang.list") {
    const q = String(data.q || "");
    const cab = encodeURIComponent(cabangSesi(s));
    const filterBarang = `?cabang_id=eq.${cab}&or=(kode_obat.ilike.${polaCari(q)},nama_obat.ilike.${polaCari(q)},kategori.ilike.${polaCari(q)})`;
    // Mode halaman (dipakai halaman Master Barang): 100 barang per halaman + total,
    // stok dijumlah dari SEMUA batch barang di halaman itu. Tanpa `halaman`,
    // perilaku lama dipertahankan (dipakai pencarian barang di Pembelian).
    if (data.halaman !== undefined) {
      const per = Math.min(Math.max(Math.floor(Number(data.per_halaman) || 100), 1), 200);
      const hal = Math.max(1, Math.floor(Number(data.halaman) || 1));
      const r = await db("master_barang", `${filterBarang}&select=*&order=nama_obat,kode_obat&limit=${per}&offset=${(hal - 1) * per}`, { headers: { Prefer: "count=exact" } });
      if (!r.ok) throw new Error(await r.text());
      const total = Number(String(r.headers.get("content-range") || "").split("/")[1]) || 0;
      const rows = await r.json();
      const stok = {};
      if (rows.length) {
        const daftar = rows.map((b) => encodeURIComponent(`"${String(b.kode_obat).replace(/"/g, '\\"')}"`)).join(",");
        for (let offset = 0; ; offset += 1000) {
          const br = await db("stok_batch", `?cabang_id=eq.${cab}&kode_obat=in.(${daftar})&select=kode_obat,stok_real&order=id_batch&limit=1000&offset=${offset}`);
          if (!br.ok) throw new Error(await br.text());
          const page = await br.json();
          page.forEach((x) => { stok[x.kode_obat] = (stok[x.kode_obat] || 0) + Number(x.stok_real || 0); });
          if (page.length < 1000) break;
        }
      }
      return {
        rows: rows.map((b) => ({ ...b, Kode_Obat: b.kode_obat, Nama_Obat: b.nama_obat, Kategori: b.kategori, Satuan: b.satuan, Barcode: b.barcode, Harga_Modal: b.harga_modal, Harga_Jual_Umum: b.harga_jual_umum, Harga_Khusus: b.harga_khusus, Harga_Jual_Mutasi: b.harga_jual_mutasi, PPN: b.ppn, Stok_Min: b.stok_min, Aktif: b.aktif, stok: stok[b.kode_obat] || 0 })),
        total, halaman: hal, per_halaman: per, jumlah_halaman: Math.max(1, Math.ceil(total / per))
      };
    }
    const r = await db("master_barang", `${filterBarang}&select=*&order=nama_obat&limit=100`);
    const rows = await r.json();
    // Stok nyata per barang: dipakai pencarian barang di Pembelian supaya apoteker
    // melihat stok yang ada sebelum menambah barang. Sebelumnya selalu 0.
    const stok = {};
    if (rows.length) {
      const daftar = rows.map((b) => encodeURIComponent(`"${String(b.kode_obat).replace(/"/g, '\\"')}"`)).join(",");
      for (let offset = 0; ; offset += 1000) {
        const br = await db("stok_batch", `?cabang_id=eq.${cab}&kode_obat=in.(${daftar})&select=kode_obat,stok_real&order=id_batch&limit=1000&offset=${offset}`);
        if (!br.ok) throw new Error(await br.text());
        const page = await br.json();
        page.forEach((x) => { stok[x.kode_obat] = (stok[x.kode_obat] || 0) + Number(x.stok_real || 0); });
        if (page.length < 1000) break;
      }
    }
    return rows.map((b) => ({ ...b, Kode_Obat: b.kode_obat, Nama_Obat: b.nama_obat, Kategori: b.kategori, Satuan: b.satuan, Barcode: b.barcode, Harga_Modal: b.harga_modal, Harga_Jual_Umum: b.harga_jual_umum, Harga_Khusus: b.harga_khusus, Harga_Jual_Mutasi: b.harga_jual_mutasi, PPN: b.ppn, Stok_Min: b.stok_min, Aktif: b.aktif, stok: stok[b.kode_obat] || 0 }));
  }
  if (name === "stok.list") {
    const cabang = cabangSesi(s), cab = encodeURIComponent(cabang);
    const q = String(data.q || "").trim().toLocaleLowerCase();
    const exactKode = String(data.kode_obat || "").trim().toUpperCase();
    const tampilkanSemuaBatch = data.semua === true;
    if (tampilkanSemuaBatch && !exactKode) throw new Error("Permintaan semua batch harus menyertakan kode obat yang tepat.");
    const nLimit = Math.floor(Number(data.limit)), limit = Number.isFinite(nLimit) ? Math.max(1, Math.min(200, nLimit)) : 50;
    const nOffset = Math.floor(Number(data.offset)), offset = Number.isFinite(nOffset) ? Math.max(0, Math.min(1000000, nOffset)) : 0;
    // Angka stok hanya untuk Owner. Role lain (Apoteker) tidak dikirimi Stok_Real
    // dan parameter filter/urutan berbasis stok diabaikan.
    const bolehLihatStok = s.role === "Owner";
    const kritis = bolehLihatStok && !!data.kritis;
    const urutan = ["nama", "stok_asc", "stok_desc", "expired_asc", "terbaru", "margin_asc"].includes(data.sort) ? data.sort : "nama";
    const sort = bolehLihatStok || (urutan !== "stok_asc" && urutan !== "stok_desc") ? urutan : "nama";
    const status = bolehLihatStok && ["semua", "tersedia", "habis"].includes(data.status) ? data.status : "semua";
    const cutoffDate = (() => {
      const d = new Date(`${today()}T00:00:00Z`);
      d.setUTCDate(d.getUTCDate() + 90);
      return d.toISOString().slice(0, 10);
    })();
    const batchFields = "id_batch,kode_obat,kode_batch,expired_date,stok_real,harga_modal_batch";
    const margin = (jual, modal) => jual == null || modal == null || Number(jual) <= 0 ? null : (Number(jual) - Number(modal)) / Number(jual) * 100;
    const harga = (m, modal) => ({ Harga_Jual_Umum: m.harga_jual_umum == null ? null : Number(m.harga_jual_umum), Harga_Jual_Nakes: m.harga_khusus == null ? null : Number(m.harga_khusus), Harga_Jual_Mutasi: m.harga_jual_mutasi == null ? null : Number(m.harga_jual_mutasi), Margin_Umum: margin(m.harga_jual_umum, modal), Margin_Nakes: margin(m.harga_khusus, modal), Margin_Mutasi: margin(m.harga_jual_mutasi, modal) });
    const rowBatch = (m, b) => ({ Kode_Obat: m.kode_obat || b.kode_obat, Nama_Obat: m.nama_obat, Aktif: m.aktif, Kode_Batch: b.kode_batch, Expired_Date: b.expired_date, sisa_hari: daysUntil(b.expired_date), Stok_Real: b.stok_real, Harga_Modal_Batch: b.harga_modal_batch, ...harga(m, b.harga_modal_batch), ID_Batch: b.id_batch, Belum_Ada_Batch: false });
    const rowTanpaBatch = (m) => ({ Kode_Obat: m.kode_obat, Nama_Obat: m.nama_obat, Aktif: m.aktif, Kode_Batch: "", Expired_Date: "", sisa_hari: null, Stok_Real: 0, Harga_Modal_Batch: null, ...harga(m, null), ID_Batch: null, Belum_Ada_Batch: true });
    const fromMaster = (m) => {
      const batches = Array.isArray(m.stok_batch) ? m.stok_batch : [];
      return batches.length ? batches.map((b) => rowBatch(m, b)) : kritis ? [] : [rowTanpaBatch(m)];
    };
    const totalFrom = (r) => Number(String(r.headers.get("content-range") || "").split("/")[1]) || 0;
    // Stok_Real dibuang dari hasil untuk role selain Owner (SO buta di Stok & Batch).
    const tanpaStok = (rows) => bolehLihatStok ? rows : (rows || []).map((r) => { const salin = { ...r }; delete salin.Stok_Real; return salin; });
    const rowsDenganSupplier = async (rows) => {
      const punyaBatch = (rows || []).filter((r) => r && !r.Belum_Ada_Batch && r.Kode_Obat && r.Kode_Batch);
      if (!punyaBatch.length) return tanpaStok(stokSupplierDariRiwayat(rows || [], [], []));
      const keys = new Set(punyaBatch.map((r) => stokKunciBatchSupplier(r.Kode_Obat, r.Kode_Batch)));
      const kodeObat = [...new Set(punyaBatch.map((r) => String(r.Kode_Obat).trim()))];
      const kodeBatch = [...new Set(punyaBatch.map((r) => String(r.Kode_Batch).trim()))];
      const detailRows = await semua("trx_pembelian_detail",
        `?cabang_id=eq.${cab}&kode_obat=in.(${stokSupplierIn(kodeObat)})&kode_batch=in.(${stokSupplierIn(kodeBatch)})&select=no_faktur,kode_obat,kode_batch&order=no_faktur.asc`);
      const detailCocok = detailRows.filter((d) => keys.has(stokKunciBatchSupplier(d.kode_obat, d.kode_batch)));
      const invoiceIds = [...new Set(detailCocok.map((d) => String(d.no_faktur || "")).filter(Boolean))];
      const invoiceRows = [];
      for (let i = 0; i < invoiceIds.length; i += 80) {
        const bagian = invoiceIds.slice(i, i + 80);
        invoiceRows.push(...await semua("trx_pembelian",
          `?cabang_id=eq.${cab}&status=eq.AKTIF&no_faktur=in.(${stokSupplierIn(bagian)})&select=no_faktur,supplier,status&order=no_faktur.asc`));
      }
      return tanpaStok(stokSupplierDariRiwayat(rows || [], detailCocok, invoiceRows));
    };
    const pageInfo = async (rows, total, pageCount, unit) => ({
      rows: await rowsDenganSupplier(rows), total, limit, offset, page_count: pageCount,
      pagination_unit: unit, has_more: offset + pageCount < total, next_offset: offset + pageCount
    });
    const criticalMasterFilter = kritis ? `&stok_batch.stok_real=gt.0&stok_batch.expired_date=lte.${cutoffDate}` : "";
    const criticalBatchFilter = kritis ? `&stok_real=gt.0&expired_date=lte.${cutoffDate}` : "";
    const pattern = polaCari(q);
    const batchSearch = q && data.jenis === "batch" ? filterBatchCari(q, pattern, cab) : { select: "", filter: "" };

    // Pemanggil Master Barang hanya perlu seluruh batch untuk satu SKU persis;
    // jangan memindai inventaris seluruh cabang untuk membuka koreksi stok.
    if (tampilkanSemuaBatch) {
      const mr = await db("master_barang", `?cabang_id=eq.${cab}&kode_obat=eq.${encodeURIComponent(exactKode)}&select=kode_obat,nama_obat,aktif,harga_jual_umum,harga_khusus,harga_jual_mutasi&limit=1`);
      if (!mr.ok) throw new Error(await mr.text());
      const master = (await mr.json())[0];
      if (!master) return pageInfo([], 0, 0, "hasil");
      const batches = await semua("stok_batch", `?cabang_id=eq.${cab}&kode_obat=eq.${encodeURIComponent(exactKode)}&select=${batchFields}&order=expired_date.asc,id_batch.asc`);
      let rows = batches.length ? batches.map((b) => rowBatch(master, b)) : [rowTanpaBatch(master)];
      if (q) rows = rows.filter((x) => String(x.Kode_Batch || "").toLocaleLowerCase().includes(q));
      if (kritis) rows = rows.filter((x) => !x.Belum_Ada_Batch && Number(x.Stok_Real) > 0 && x.sisa_hari <= 90);
      return pageInfo(rows, rows.length, rows.length, "hasil");
    }

    // Margin terendah dihitung dan diurutkan sebelum pagination supaya hasilnya global,
    // bukan hanya mengurutkan batch di halaman yang sedang terlihat.
    if (sort === "margin_asc") {
      const sembunyikanKosong = bolehLihatStok && data.sembunyikan_kosong === true;
      const perluDitinjau = data.perlu_ditinjau === true;
      if (status === "habis" && (sembunyikanKosong || kritis)) return pageInfo([], 0, 0, "hasil");

      const hasilBatchSaja = kritis || status !== "semua" || (q && data.jenis === "batch");
      let rows = [];
      if (!hasilBatchSaja) {
        // Pertahankan barang tanpa batch (stok 0, margin tak tersedia) dan letakkan di akhir.
        const searchFilter = q ? `&or=(kode_obat.ilike.${pattern},nama_obat.ilike.${pattern})` : "";
        const masters = await semua("master_barang",
          `?cabang_id=eq.${cab}${searchFilter}&select=kode_obat,nama_obat,aktif,harga_jual_umum,harga_khusus,harga_jual_mutasi,stok_batch(${batchFields})&stok_batch.cabang_id=eq.${cab}&order=nama_obat.asc,kode_obat.asc`);
        rows = masters.flatMap(fromMaster);
      } else {
        const statusFilter = status === "tersedia" ? "&stok_real=gt.0" : status === "habis" ? "&stok_real=eq.0" : "";
        const searchFilter = !q ? "" : data.jenis === "batch"
          ? batchSearch.filter
          : `&master_barang.or=(kode_obat.ilike.${pattern},nama_obat.ilike.${pattern})`;
        const query = `?cabang_id=eq.${cab}${statusFilter}${criticalBatchFilter}&select=${batchFields},master_barang!inner(nama_obat,aktif,harga_jual_umum,harga_khusus,harga_jual_mutasi)${batchSearch.select}&master_barang.cabang_id=eq.${cab}${searchFilter}&order=kode_obat.asc,expired_date.asc,id_batch.asc`;
        const batches = await semua("stok_batch", query);
        rows = batches.map((b) => rowBatch(b.master_barang || {}, b));
      }
      if (sembunyikanKosong) rows = rows.filter((r) => Number(r.Stok_Real || 0) > 0);
      if (perluDitinjau) {
        const sumberAmbang = data.ambang_tinjau && typeof data.ambang_tinjau === "object" ? data.ambang_tinjau : {};
        const ambang = (k) => {
          const v = sumberAmbang[k];
          if (v === null || v === undefined || v === "") return 20;
          const n = Number(v);
          return Number.isFinite(n) ? n : 20;
        };
        rows = rows.filter((r) => [
          ["Margin_Umum", "Umum"], ["Margin_Nakes", "Nakes"], ["Margin_Mutasi", "Mutasi"]
        ].some(([field, tipe]) => {
          const v = r[field];
          return v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) || Number(v) < ambang(tipe);
        }));
      }
      rows = urutkanStokMarginTerendah(rows);
      const total = rows.length;
      const page = rows.slice(offset, offset + limit);
      return pageInfo(page, total, page.length, "hasil");
    }

    // Sort/filter inventaris langsung pada batch agar urutan tidak hanya berlaku
    // pada halaman yang sedang terlihat. Mode ini sengaja memakai unit "hasil":
    // barang tanpa batch tidak memiliki baris batch untuk diurutkan.
    if (!q && (sort !== "nama" || status !== "semua" || data.jenis === "batch")) {
      const statusFilter = status === "tersedia" ? "&stok_real=gt.0" : status === "habis" ? "&stok_real=eq.0" : "";
      const order = sort === "stok_asc" ? "stok_real.asc,expired_date.asc,id_batch.asc" :
        sort === "stok_desc" ? "stok_real.desc,expired_date.asc,id_batch.asc" :
        sort === "terbaru" ? "id_batch.desc" : sort === "nama" ? "kode_obat.asc,expired_date.asc,id_batch.asc" : "expired_date.asc,id_batch.asc";
      const r = await db("stok_batch", `?cabang_id=eq.${cab}${statusFilter}${criticalBatchFilter}&select=${batchFields},master_barang!inner(nama_obat,aktif,harga_jual_umum,harga_khusus,harga_jual_mutasi)&master_barang.cabang_id=eq.${cab}&order=${order}&limit=${limit}&offset=${offset}`, { headers: { Prefer: "count=exact" } });
      if (!r.ok) throw new Error(await r.text());
      const batches = await r.json();
      const rows = batches.map((b) => rowBatch(b.master_barang || {}, b));
      return pageInfo(rows, totalFrom(r), rows.length, "hasil");
    }

    // Tampilan normal: database hanya mengirim halaman barang yang diminta;
    // LEFT embed mempertahankan barang tanpa batch sebagai stok 0.
    if (!q && !kritis) {
      const r = await db("master_barang", `?cabang_id=eq.${cab}&select=kode_obat,nama_obat,aktif,harga_jual_umum,harga_khusus,harga_jual_mutasi,stok_batch(${batchFields})&stok_batch.cabang_id=eq.${cab}&order=nama_obat.asc,kode_obat.asc&limit=${limit}&offset=${offset}`, { headers: { Prefer: "count=exact" } });
      if (!r.ok) throw new Error(await r.text());
      const masters = await r.json();
      const rows = masters.flatMap(fromMaster);
      return pageInfo(rows, totalFrom(r), masters.length, "barang");
    }

    if (q && (sort !== "nama" || status !== "semua")) {
      const statusFilter = status === "tersedia" ? "&stok_real=gt.0" : status === "habis" ? "&stok_real=eq.0" : "";
      const searchFilter = data.jenis === "batch"
        ? batchSearch.filter
        : `&master_barang.or=(kode_obat.ilike.${pattern},nama_obat.ilike.${pattern})`;
      const order = sort === "stok_asc" ? "stok_real.asc,expired_date.asc,id_batch.asc" :
        sort === "stok_desc" ? "stok_real.desc,expired_date.asc,id_batch.asc" :
        sort === "terbaru" ? "id_batch.desc" : "expired_date.asc,id_batch.asc";
      const r = await db("stok_batch", `?cabang_id=eq.${cab}${statusFilter}${criticalBatchFilter}${searchFilter}&select=${batchFields},master_barang!inner(nama_obat,aktif,harga_jual_umum,harga_khusus,harga_jual_mutasi)${batchSearch.select}&master_barang.cabang_id=eq.${cab}&order=${order}&limit=${limit}&offset=${offset}`, { headers: { Prefer: "count=exact" } });
      if (!r.ok) throw new Error(await r.text());
      const batches = await r.json();
      const rows = batches.map((b) => rowBatch(b.master_barang || {}, b));
      return pageInfo(rows, totalFrom(r), rows.length, "hasil");
    }

    // Mode mendesak dipaginasi langsung pada batch yang benar-benar mendesak.
    if (!q && kritis) {
      const r = await db("stok_batch", `?cabang_id=eq.${cab}&stok_real=gt.0&expired_date=lte.${cutoffDate}&select=${batchFields},master_barang!inner(nama_obat,aktif,harga_jual_umum,harga_khusus,harga_jual_mutasi)&master_barang.cabang_id=eq.${cab}&order=expired_date.asc,id_batch.asc&limit=${limit}&offset=${offset}`, { headers: { Prefer: "count=exact" } });
      if (!r.ok) throw new Error(await r.text());
      const batches = await r.json();
      const rows = batches.map((b) => rowBatch(b.master_barang || {}, b));
      return pageInfo(rows, totalFrom(r), rows.length, "hasil");
    }

    // Encoded % values around the term are the only intentional substring wildcards.
    if (data.jenis !== "batch") {
      const masterRelation = `stok_batch${kritis ? "!inner" : ""}(${batchFields})`;
      const r = await db("master_barang", `?cabang_id=eq.${cab}&or=(kode_obat.ilike.${pattern},nama_obat.ilike.${pattern})&select=kode_obat,nama_obat,aktif,harga_jual_umum,harga_khusus,harga_jual_mutasi,${masterRelation}&stok_batch.cabang_id=eq.${cab}${criticalMasterFilter}&order=nama_obat.asc,kode_obat.asc&limit=${limit}&offset=${offset}`, { headers: { Prefer: "count=exact" } });
      if (!r.ok) throw new Error(await r.text());
      const masters = await r.json();
      const rows = masters.flatMap(fromMaster);
      return pageInfo(rows, totalFrom(r), masters.length, "barang");
    }
    const r = await db("stok_batch", `?cabang_id=eq.${cab}${batchSearch.filter}${criticalBatchFilter}&select=${batchFields},master_barang!inner(nama_obat,aktif,harga_jual_umum,harga_khusus,harga_jual_mutasi)${batchSearch.select}&master_barang.cabang_id=eq.${cab}&order=kode_obat.asc,expired_date.asc,id_batch.asc&limit=${limit}&offset=${offset}`, { headers: { Prefer: "count=exact" } });
    if (!r.ok) throw new Error(await r.text());
    const batches = await r.json();
    const rows = batches.map((b) => rowBatch(b.master_barang || {}, b));
    return pageInfo(rows, totalFrom(r), rows.length, "hasil");
  }
  if (name === "stok.simpanBatch") {
    const cabang = String(cabangSesi(s)).trim().toUpperCase(), kodeObat = String(data.Kode_Obat || "").trim().toUpperCase(), kodeBatch = String(data.Kode_Batch || "").trim();
    const expired = String(data.Expired_Date || "").trim();
    const stok = Number(data.Stok_Real), modal = Number(data.Harga_Modal_Batch);
    if (!kodeObat || !kodeBatch || !expired) throw new Error("Kode obat, kode batch, dan tanggal kedaluwarsa wajib diisi.");
    if (!Number.isFinite(stok) || stok < 0 || !Number.isFinite(modal) || modal < 0) throw new Error("Stok dan harga modal harus berupa angka nol atau lebih.");
    const master = await one("master_barang", `?cabang_id=eq.${encodeURIComponent(cabang)}&kode_obat=eq.${encodeURIComponent(kodeObat)}&select=kode_obat,nama_obat,aktif`);
    if (!master) throw new Error("Kode obat tidak ditemukan di Master Barang. Gunakan kode obat yang terdaftar.");
    const cab = await one("master_cabang", `?kode_cabang=eq.${encodeURIComponent(cabang)}&select=kode_cabang`);
    if (!cab) throw new Error("Kode cabang sesi tidak ditemukan.");
    const existing = data.ID_Batch ? await one("stok_batch", `?id_batch=eq.${encodeURIComponent(data.ID_Batch)}&cabang_id=eq.${encodeURIComponent(cabang)}&select=id_batch,kode_obat,kode_batch,stok_real`) : null;
    if (data.ID_Batch && !existing) throw new Error("Batch yang akan diubah tidak ditemukan atau bukan milik cabang ini.");
    const duplicate = await one("stok_batch", `?cabang_id=eq.${encodeURIComponent(cabang)}&kode_obat=eq.${encodeURIComponent(kodeObat)}&kode_batch=eq.${encodeURIComponent(kodeBatch)}&select=id_batch,cabang_id`);
    if (duplicate && duplicate.id_batch !== data.ID_Batch) throw new Error("Kode obat dan kode batch tersebut sudah digunakan.");
    // Perubahan angka stok lewat form batch wajib beralasan; alasannya ikut
    // tercatat di log_audit lewat header x-famitra-alasan.
    const stokLama = existing ? Number(existing.stok_real || 0) : 0;
    const keterangan = String(data.Keterangan || "").trim();
    if (stok !== stokLama && !keterangan) throw new Error("Alasan perubahan stok wajib diisi.");
    const p = { cabang_id: cabang, id_batch: data.ID_Batch || `BT-${Date.now()}-${Math.floor(Math.random() * 900 + 100)}`, kode_obat: kodeObat, kode_batch: kodeBatch, expired_date: expired, stok_real: stok, harga_modal_batch: modal };
    const r = await db("stok_batch", "", { method: "POST", headers: { ...headers, ...ctxHdr(s, "FORM_BATCH", existing ? `Ubah batch ${kodeBatch}` : `Tambah batch ${kodeBatch}`, keterangan), Prefer: "resolution=merge-duplicates,return=minimal" }, body: JSON.stringify(p) });
    if (!r.ok) {
      const detail = await r.text();
      throw new Error(`Gagal menyimpan batch: ${detail}`);
    }
    return true;
  }
  if (name === "barang.simpan") {
    // Harga per cabang (keputusan 2): cabang_id SELALU dari sesi, tidak dari payload.
    const cabang = cabangSesi(s);
    const dasar = { cabang_id: cabang, kode_obat: String(data.Kode_Obat).toUpperCase(), nama_obat: data.Nama_Obat, kategori: data.Kategori || "", golongan: data.Golongan || data.golongan || "Bebas", satuan: data.Satuan || "Pcs", barcode: data.Barcode || null, stok_min: data.Stok_Min || 10, harga_modal: data.Harga_Modal == null || data.Harga_Modal === "" ? null : Number(data.Harga_Modal), harga_jual_umum: data.Harga_Jual_Umum || 0, harga_khusus: data.Harga_Khusus || 0, harga_jual_mutasi: data.Harga_Jual_Mutasi || 0, ppn: data.PPN || 0 };
    const baru = data.mode !== "edit";
    // Catatan penting: saat MENGEDIT, kolom `aktif` sengaja TIDAK ikut dikirim
    // kecuali diminta eksplisit lewat data.Aktif. Sebelumnya selalu ditulis "YA"
    // sehingga setiap penyuntingan menghidupkan kembali barang yang sudah
    // dinonaktifkan — barang nonaktif muncul lagi di pencarian kasir.
    const p = baru ? { ...dasar, aktif: "YA" }
      : (data.Aktif === "YA" || data.Aktif === "TIDAK") ? { ...dasar, aktif: data.Aktif }
      : dasar;
    const r = await db("master_barang", baru ? "" : `?kode_obat=eq.${encodeURIComponent(p.kode_obat)}&cabang_id=eq.${encodeURIComponent(cabang)}`, { method: baru ? "POST" : "PATCH", headers: { ...headers, ...ctxHdr(s, "MASTER_BARANG", p.kode_obat, baru ? "Tambah barang" : "Ubah barang"), Prefer: "return=minimal" }, body: JSON.stringify(p) });
    if (!r.ok) throw new Error(await r.text());
    return true;
  }
  if (name === "barang.hapus") {
    const r = await db("master_barang", `?cabang_id=eq.${encodeURIComponent(cabangSesi(s))}&kode_obat=eq.${encodeURIComponent(data.Kode_Obat)}`, { method: "PATCH", headers: { ...headers, ...ctxHdr(s, "MASTER_BARANG", data.Kode_Obat, "Nonaktifkan barang"), Prefer: "return=minimal" }, body: JSON.stringify({ aktif: "TIDAK", updated_at: (/* @__PURE__ */ new Date()).toISOString() }) });
    if (!r.ok) throw new Error(await r.text());
    return true;
  }
  if (name === "barang.aktifkan") {
    // Kebalikan dari barang.hapus: mengembalikan barang nonaktif ke katalog POS.
    const r = await db("master_barang", `?cabang_id=eq.${encodeURIComponent(cabangSesi(s))}&kode_obat=eq.${encodeURIComponent(data.Kode_Obat)}`, { method: "PATCH", headers: { ...headers, ...ctxHdr(s, "MASTER_BARANG", data.Kode_Obat, "Aktifkan barang"), Prefer: "return=minimal" }, body: JSON.stringify({ aktif: "YA", updated_at: (/* @__PURE__ */ new Date()).toISOString() }) });
    if (!r.ok) throw new Error(await r.text());
    return true;
  }
  if (name === "barang.hapusPermanen") {
    // Menghapus barang dari master. Hanya boleh kalau barang itu benar-benar
    // belum pernah dipakai: tidak ada stok, tidak ada riwayat penjualan,
    // pembelian, retur, paket promo, maupun program refill. Kalau ada riwayat,
    // pakai "Nonaktifkan" supaya catatan lama tetap utuh.
    const cab = cabangSesi(s);
    const kode = String(data.Kode_Obat || "").trim().toUpperCase();
    if (!kode) throw new Error("Kode obat wajib diisi.");
    const master = await one("master_barang", `?cabang_id=eq.${encodeURIComponent(cab)}&kode_obat=eq.${encodeURIComponent(kode)}&select=kode_obat,nama_obat,aktif`);
    if (!master) throw new Error("Barang tidak ditemukan di cabang ini.");

    const batch = await semua("stok_batch", `?cabang_id=eq.${encodeURIComponent(cab)}&kode_obat=eq.${encodeURIComponent(kode)}&select=id_batch,stok_real`);
    const adaStok = batch.filter((b) => Number(b.stok_real || 0) > 0);
    if (adaStok.length) {
      const total = adaStok.reduce((n, b) => n + Number(b.stok_real || 0), 0);
      throw new Error(`Masih ada stok ${total} unit. Kosongkan stoknya (atau pakai Stokopname) sebelum menghapus permanen.`);
    }

    // Tabel yang menyimpan riwayat per barang. Tidak semuanya punya foreign key
    // ke master_barang, jadi diperiksa di sini supaya tidak meninggalkan data
    // menggantung.
    const riwayat = [
      ["trx_penjualan_detail", "penjualan"],
      ["trx_pembelian_detail", "pembelian"],
      ["trx_retur_jual_detail", "retur penjualan"],
      ["trx_retur_beli_detail", "retur pembelian"],
      ["promo_bundle_items", "paket promo"],
      ["refill_programs", "program refill"]
    ];
    const dipakai = [];
    for (const pasangan of riwayat) {
      const tabel = pasangan[0], label = pasangan[1];
      const r = await db(tabel, `?kode_obat=eq.${encodeURIComponent(kode)}&select=kode_obat&limit=1`);
      if (!r.ok) continue; // tabel tidak ada di project ini: lewati
      const rows = await r.json();
      if (Array.isArray(rows) && rows.length) dipakai.push(label);
    }
    if (dipakai.length) {
      throw new Error(`Tidak bisa dihapus permanen: barang ini sudah dipakai di ${dipakai.join(", ")}. Pakai "Nonaktifkan" supaya riwayat lama tetap utuh.`);
    }

    // Batch bersaldo nol ikut dibersihkan supaya foreign key ke master_barang
    // tidak menghalangi penghapusan.
    const hapusBatch = await db("stok_batch", `?cabang_id=eq.${encodeURIComponent(cab)}&kode_obat=eq.${encodeURIComponent(kode)}`, { method: "DELETE", headers: { ...headers, ...ctxHdr(s, "HAPUS_PERMANEN", kode, "Hapus permanen barang"), Prefer: "return=minimal" } });
    if (!hapusBatch.ok) throw new Error(await hapusBatch.text());

    const hapus = await db("master_barang", `?cabang_id=eq.${encodeURIComponent(cab)}&kode_obat=eq.${encodeURIComponent(kode)}`, { method: "DELETE", headers: { ...headers, ...ctxHdr(s, "HAPUS_PERMANEN", kode, "Hapus permanen barang"), Prefer: "return=minimal" } });
    if (!hapus.ok) throw new Error(await hapus.text());
    return { Kode_Obat: kode, Nama_Obat: master.nama_obat };
  }
  if (name === "pos.notaTerakhir") {
    const r = await db("trx_penjualan", `?tanggal=eq.${today()}&cabang_id=eq.${encodeURIComponent(cabangSesi(s))}&select=no_nota,tanggal,jam,nama_pelanggan,harga_akhir&order=timestamp.desc&limit=15`);
    if (!r.ok) throw new Error(await r.text());
    const rows = await r.json();
    return rows.map((x) => ({ No_Nota: x.no_nota, Tanggal: x.tanggal, Jam: x.jam, Nama_Pelanggan: x.nama_pelanggan, Harga_Akhir: x.harga_akhir }));
  }
  if (name === "reward.list") {
    const wa = normWA(data.wa || "");
    const cab = cabangSesi(s);
    const c = wa ? await one("master_customer", `?cabang_id=eq.${encodeURIComponent(cab)}&nomor_wa=eq.${encodeURIComponent(wa)}&select=total_points,tier,tipe_customer`) : null;
    const pts = Number(c?.total_points || 0);
    const tier = c?.tier || "reguler";
    const tipe = c?.tipe_customer || "Umum";
    // Faktor penukaran per tipe (pengaturan PR 3). Nilai bawaan di sini sama
    // dengan aturan lama, dan dipakai juga bila pengaturan belum tersimpan atau
    // migrasinya belum diterapkan - supaya tampilan kasir tidak pernah gagal.
    let set = null;
    try { set = await one("loyalty_settings", `?cabang_id=eq.${encodeURIComponent(cab)}&select=faktor_tipe_tukar&limit=1`); } catch (e) { set = null; }
    const faktorTukar = (set && set.faktor_tipe_tukar) || { "Umum": 1, "Tenaga Kesehatan": 0.5, "Apotek Lain": 0 };
    const faktor = Number(faktorTukar[tipe] == null ? 0 : faktorTukar[tipe]);
    const r = await db("loyalty_rewards", `?cabang_id=eq.${encodeURIComponent(cab)}&is_active=eq.true&select=*&order=points_required.asc&limit=100`);
    if (!r.ok) throw new Error(await r.text());
    return (await r.json()).map((x) => {
      // Jenis reward: discount (memotong harga jual), service (layanan gratis),
      // free_product (merchandise non farmasi). Baris lama tanpa jenis = discount.
      const jenis = x.reward_type || "discount";
      const nilai = Math.max(0, Number(x.reward_value || 0));
      // Potongan harga memakai faktor tipe pelanggan (perilaku lama). Layanan dan
      // produk non farmasi TIDAK boleh dipotong faktor: separuh "cek tensi gratis"
      // tidak bermakna, jadi nilai manfaatnya dicatat penuh.
      const nilaiFaktor = Math.max(0, Math.floor(nilai * faktor));
      return {
        ...x,
        reward_type: jenis,
        eligible: faktor > 0 && pts >= Number(x.points_required || 0) && (x.min_tier === "gold" ? 3 : x.min_tier === "silver" ? 2 : 1) <= (tier === "gold" ? 3 : tier === "silver" ? 2 : 1),
        customer_points: pts,
        tipe_customer: tipe,
        faktor_tipe: faktor,
        // Nilai potongan yang benar-benar akan dipakai kasir: sudah memperhitungkan
        // faktor tipe pelanggan dari pengaturan cabang, bukan dipotong setengah
        // sendiri oleh tampilan kasir. Untuk service/free_product harga jual tidak
        // dikurangi, jadi nilai_berlaku = 0 (kasir tidak boleh memotong harga).
        nilai_berlaku: jenis === "discount" ? nilaiFaktor : 0,
        // Nilai manfaat untuk laporan: untuk discount sama dengan potongannya,
        // untuk service/free_product = nilai penuh reward_value.
        nilai_manfaat: jenis === "discount" ? nilaiFaktor : nilai
      };
    });
  }
  if (name === "pos.simpanTransaksi") {
    const r = await db("rpc/pos_checkout", "", { method: "POST", headers: { ...headers, ...ctxHdr(s, "PENJUALAN", "", "") }, body: JSON.stringify({ p_username: s.username, p_nomor_wa: data.nomor_wa || "", p_nama_pelanggan: data.nama_pelanggan || "Umum", p_tipe_customer: data.tipe_customer || "Umum", p_items: data.items || [], p_cabang_id: cabangSesi(s), p_diskon: data.diskon || 0, p_bayar: data.bayar || 0, p_reward_id: data.reward_id || null }) });
    if (!r.ok) {
      const text = await r.text();
      throw new Error(text || "Checkout gagal.");
    }
    return await r.json();
  }
  if (name === "beli.supplier") {
    // Daftar supplier = yang terdaftar untuk cabang sesi (tabel relasi supplier_cabang).
    const r = await db("supplier_cabang", `?cabang_id=eq.${encodeURIComponent(cabangSesi(s))}&select=kode_supplier,master_supplier(nama_supplier,telepon,alamat)&limit=500`);
    if (!r.ok) throw new Error(await r.text());
    const rows = await r.json();
    return rows
      .map((x) => ({ Kode_Supplier: x.kode_supplier, Nama_Supplier: x.master_supplier && x.master_supplier.nama_supplier, Telepon: x.master_supplier && x.master_supplier.telepon, Alamat: x.master_supplier && x.master_supplier.alamat }))
      .filter((x) => x.Nama_Supplier)
      .sort((a, b) => String(a.Nama_Supplier).localeCompare(String(b.Nama_Supplier)));
  }
  if (name === "beli.simpanSupplier") {
    const cabang = cabangSesi(s);
    const nama = String(data.Nama_Supplier || "").trim();
    if (!nama) throw new Error("Nama supplier wajib diisi.");
    // Cari dulu di master global (keputusan 3 / 10.2 B): satu supplier global boleh
    // dipakai beberapa cabang, dan nama_supplier UNIQUE global — POST langsung ditolak.
    let master = await one("master_supplier", `?nama_supplier=eq.${encodeURIComponent(nama)}&select=kode_supplier,nama_supplier`);
    if (!master) {
      const kode = "SUP-" + Date.now().toString(36).toUpperCase();
      const r = await db("master_supplier", "", { method: "POST", headers: { ...headers, Prefer: "return=representation" }, body: JSON.stringify({ kode_supplier: kode, nama_supplier: nama, telepon: data.Telepon || "", alamat: data.Alamat || "" }) });
      if (!r.ok) throw new Error(await r.text());
      master = (await r.json())[0];
    }
    const rel = await db("supplier_cabang", "", { method: "POST", headers: { ...headers, Prefer: "resolution=merge-duplicates,return=minimal" }, body: JSON.stringify({ cabang_id: cabang, kode_supplier: master.kode_supplier }) });
    if (!rel.ok) throw new Error(await rel.text());
    return { Kode_Supplier: master.kode_supplier, Nama_Supplier: master.nama_supplier };
  }
  if (name === "beli.simpan") {
    // mode "edit" memakai purchase_update (membalik dulu efek faktur lama).
    // No_Faktur tetap berarti nomor faktur PBF; nomor faktur sistem yang sedang
    // diubah dikirim terpisah lewat No_Faktur_Sistem.
    const edit = data.mode === "edit";
    const noSistem = String(data.No_Faktur_Sistem || "").trim();
    if (edit && !noSistem) throw new Error("Nomor faktur yang akan diubah wajib diisi.");
    const rpc = edit ? "purchase_update" : "purchase_save";
    const body = edit
      ? { p_username: s.username, p_no_faktur: noSistem, p_no_faktur_supplier: data.No_Faktur, p_supplier: data.Supplier, p_kategori: data.Kategori, p_tanggal: data.Tanggal_Faktur, p_jatuh_tempo: data.Jatuh_Tempo || null, p_items: data.items || [], p_cabang_id: cabangSesi(s) }
      : { p_username: s.username, p_no_faktur_supplier: data.No_Faktur, p_supplier: data.Supplier, p_kategori: data.Kategori, p_tanggal: data.Tanggal_Faktur, p_jatuh_tempo: data.Jatuh_Tempo || null, p_items: data.items || [], p_cabang_id: cabangSesi(s) };
    const r = await db(`rpc/${rpc}`, "", { method: "POST", headers: { ...headers, ...ctxHdr(s, edit ? "EDIT_FAKTUR" : "PEMBELIAN", edit ? noSistem : data.No_Faktur, "") }, body: JSON.stringify(body) });
    if (!r.ok) {
      const text = await r.text();
      let detail = null;
      try { detail = JSON.parse(text); } catch (_) { /* Keep non-JSON server response below. */ }
      if (detail && detail.code === "23505" && /stok_batch_pkey/.test([detail.message, detail.details, detail.hint].filter(Boolean).join(" "))) {
        throw new Error("ID batch bentrok saat menyimpan pembelian. Tidak ada perubahan yang tersimpan. Silakan coba sekali lagi; jika masih terjadi, hubungi admin.");
      }
      throw new Error(detail && (detail.message || detail.details) || text || "Pembelian gagal.");
    }
    return await r.json();
  }
  if (name === "harga.pengaturan") {
    const cab = cabangSesi(s);
    const r = await db("pengaturan_harga", `?cabang_id=eq.${encodeURIComponent(cab)}&select=cabang_id,mode,markup_umum_persen,markup_nakes_persen,markup_mutasi_persen,pembulatan,updated_by,updated_at&limit=1`);
    if (!r.ok) {
      const text = await r.text();
      if (/PGRST205|relation .* does not exist|pengaturan_harga/i.test(text)) return { tersedia: false, pesan: "Markup harga belum tersedia karena migrasi database belum diterapkan." };
      throw new Error(text);
    }
    const rows = await r.json();
    return { tersedia: true, tersimpan: rows.length > 0, pengaturan: rows[0] || { mode: "persen", markup_umum_persen: null, markup_nakes_persen: null, markup_mutasi_persen: null, pembulatan: 100 } };
  }
  if (name === "harga.simpanPengaturan") {
    const cab = cabangSesi(s);
    const mode = String(data.mode || "persen");
    if (!["persen", "rasio"].includes(mode)) throw new Error("Mode markup tidak valid.");
    const pct = (v, label) => {
      if (v === null || v === undefined || v === "") return null;
      const n = Number(v); if (!Number.isFinite(n) || n < 0 || n > 1000) throw new Error(label + " harus 0 sampai 1000 persen."); return n;
    };
    const pembulatan = Number(data.pembulatan);
    if (![0, 100, 500, 1000].includes(pembulatan)) throw new Error("Pembulatan tidak valid.");
    const payload = { cabang_id: cab, mode, markup_umum_persen: pct(data.markup_umum_persen, "Markup umum"), markup_nakes_persen: pct(data.markup_nakes_persen, "Markup nakes"), markup_mutasi_persen: pct(data.markup_mutasi_persen, "Markup mutasi"), pembulatan, updated_by: s.username };
    const r = await db("pengaturan_harga", `?cabang_id=eq.${encodeURIComponent(cab)}`, { method: "PATCH", headers: { ...headers, Prefer: "return=representation" }, body: JSON.stringify(payload) });
    if (!r.ok) {
      const text = await r.text();
      if (/PGRST205|relation .* does not exist|pengaturan_harga/i.test(text)) throw new Error("Markup harga belum tersedia karena migrasi database belum diterapkan.");
      throw new Error(text);
    }
    const rows = await r.json();
    if (!rows.length) {
      const c = await db("pengaturan_harga", "", { method: "POST", headers: { ...headers, Prefer: "return=representation" }, body: JSON.stringify(payload) });
      if (!c.ok) throw new Error(await c.text());
      return (await c.json())[0];
    }
    return rows[0];
  }
  if (name === "harga.markupPreview") {
    const cab = encodeURIComponent(cabangSesi(s));
    const limit = 100, offset = Math.max(0, Math.floor(Number(data.offset) || 0));
    const q = String(data.q || "").trim().slice(0, 80);
    const filter = q ? `&or=(kode_obat.ilike.${polaCari(q)},nama_obat.ilike.${polaCari(q)})` : "";
    const r = await db("master_barang", `?cabang_id=eq.${cab}&aktif=eq.YA${filter}&select=kode_obat,nama_obat,harga_modal,harga_jual_umum,harga_khusus,harga_jual_mutasi&order=nama_obat.asc,kode_obat.asc&limit=${limit}&offset=${offset}`, { headers: { Prefer: "count=exact" } });
    if (!r.ok) throw new Error(await r.text());
    const total = Number(String(r.headers.get("content-range") || "").split("/")[1]) || 0;
    const rows = await r.json();
    const cfg = data.cfg || {};
    const mode = cfg.mode === "rasio" ? "rasio" : "persen";
    const toPct = (v) => { if (v === null || v === undefined || v === "") return null; const n = Number(v); return mode === "rasio" ? (n - 1) * 100 : n; };
    const round = Number(cfg.pembulatan);
    if (![0,100,500,1000].includes(round)) throw new Error("Pembulatan tidak valid.");
    const price = (m, v) => { const pct = toPct(v); if (m == null || Number(m) <= 0 || pct == null || pct < 0 || pct > 1000) return null; const raw = Math.round(Number(m) * (1 + pct / 100) * 100) / 100; return pct === 0 ? raw : (round > 0 ? Math.ceil(raw / round) * round : raw); };
    const calc = (b, field, key) => ({ tingkat: key, lama: Number(b[field] || 0), baru: price(b.harga_modal, cfg[key]), modal: b.harga_modal, markup_persen: toPct(cfg[key]) });
    return { total, offset, limit, rows: rows.map((b) => ({ kode_obat: b.kode_obat, nama_obat: b.nama_obat, modal: b.harga_modal, harga: [calc(b, "harga_jual_umum", "umum"), calc(b, "harga_khusus", "nakes"), calc(b, "harga_jual_mutasi", "mutasi")] })) };
  }
  if (name === "harga.markupTerapkan") {
    const kode = Array.isArray(data.kode_obat) ? data.kode_obat.map(String).filter(Boolean).slice(0, 200) : [];
    const tingkat = Array.isArray(data.tingkat) ? data.tingkat.filter((x) => ["umum", "nakes", "mutasi"].includes(x)) : [];
    if (!kode.length || !tingkat.length) throw new Error("Pilih minimal satu barang dan satu tingkat harga.");
    const toPct = (v) => v === null || v === undefined || v === "" ? null : (data.mode === "rasio" ? (Number(v) - 1) * 100 : Number(v));
    const u = toPct(data.umum), n = toPct(data.nakes), m = toPct(data.mutasi), round = Number(data.pembulatan);
    for (const [v, label] of [[u,"Markup umum"],[n,"Markup nakes"],[m,"Markup mutasi"]]) if (v !== null && (!Number.isFinite(v) || v < 0 || v > 1000)) throw new Error(label + " harus 0 sampai 1000 persen.");
    if (![0,100,500,1000].includes(round)) throw new Error("Pembulatan tidak valid.");
    const r = await db("rpc/harga_markup_terapkan", "", { method: "POST", headers: { ...headers, ...ctxHdr(s, "MARKUP_HARGA", "", data.sumber || "markup master") }, body: JSON.stringify({ p_username: s.username, p_cabang_id: cabangSesi(s), p_kode_obat: kode, p_tingkat: tingkat, p_markup_umum_persen: u, p_markup_nakes_persen: n, p_markup_mutasi_persen: m, p_pembulatan: round, p_sumber: data.sumber || "markup master" }) });
    if (!r.ok) throw new Error(await r.text());
    return await r.json();
  }
  if (name === "beli.list") {
    const cab = encodeURIComponent(cabangSesi(s));
    const kolom = "no_faktur,no_faktur_supplier,supplier,kategori,tanggal_faktur,jatuh_tempo,total_item,total_tagihan";
    // Kolom status/diedit_at baru ada setelah migrasi pembelian_edit_dan_harga_tambahan.
    // Kalau migrasi belum diterapkan, daftar tetap tampil (semua dianggap AKTIF)
    // supaya halaman Pembelian tidak mati hanya karena urutan deploy.
    let r = await db("trx_pembelian", `?cabang_id=eq.${cab}&select=${kolom},status,diedit_at&order=timestamp.desc&limit=200`);
    if (!r.ok) r = await db("trx_pembelian", `?cabang_id=eq.${cab}&select=${kolom}&order=timestamp.desc&limit=200`);
    if (!r.ok) throw new Error(await r.text());
    const rows = await r.json();
    return rows.map((x) => ({ No_Faktur: x.no_faktur, No_Faktur_Supplier: x.no_faktur_supplier, Supplier: x.supplier, Kategori: x.kategori, Tanggal_Faktur: x.tanggal_faktur, Jatuh_Tempo: x.jatuh_tempo, Total_Item: x.total_item, Total_Tagihan: x.total_tagihan, Status_Faktur: x.status || "AKTIF", Diedit_At: x.diedit_at || null, jatuh_tempo_hari: x.jatuh_tempo ? daysUntil(x.jatuh_tempo) : null }));
  }
  if (name === "beli.detail") {
    // Dipakai form Pembelian saat mengubah faktur: header + rincian item, ditambah
    // stok batch saat ini dan harga master terkini untuk tiap barang.
    const cab = cabangSesi(s);
    const no = String(data.No_Faktur || "").trim();
    if (!no) throw new Error("Nomor faktur wajib diisi.");
    const h = await one("trx_pembelian", `?cabang_id=eq.${encodeURIComponent(cab)}&no_faktur=eq.${encodeURIComponent(no)}&select=no_faktur,no_faktur_supplier,supplier,kategori,tanggal_faktur,jatuh_tempo,total_item,total_tagihan,petugas,status,diedit_oleh,diedit_at`);
    if (!h) throw new Error("Faktur tidak ditemukan di cabang ini.");
    const d = await db("trx_pembelian_detail", `?cabang_id=eq.${encodeURIComponent(cab)}&no_faktur=eq.${encodeURIComponent(no)}&select=kode_obat,nama_obat,kode_batch,expired_date,qty,harga_netto,ppn,diskon,harga_jual_umum_baru,harga_khusus_baru,harga_jual_mutasi_baru,subtotal&order=kode_obat.asc`);
    if (!d.ok) throw new Error(await d.text());
    const items = await d.json();
    const kode = [...new Set(items.map((x) => String(x.kode_obat || "").toUpperCase()).filter(Boolean))];
    const stok = {}, master = {};
    if (kode.length) {
      const daftar = kode.map((k) => encodeURIComponent(`"${k.replace(/"/g, '\\"')}"`)).join(",");
      for (let offset = 0; ; offset += 1000) {
        const br = await db("stok_batch", `?cabang_id=eq.${encodeURIComponent(cab)}&kode_obat=in.(${daftar})&select=kode_obat,kode_batch,stok_real&order=kode_obat.asc,kode_batch.asc&limit=1000&offset=${offset}`);
        if (!br.ok) throw new Error(await br.text());
        const page = await br.json();
        page.forEach((x) => { stok[String(x.kode_obat).toUpperCase() + "|" + String(x.kode_batch || "")] = Number(x.stok_real || 0); });
        if (page.length < 1000) break;
      }
      const mr = await db("master_barang", `?cabang_id=eq.${encodeURIComponent(cab)}&kode_obat=in.(${daftar})&select=kode_obat,harga_jual_umum,harga_khusus,harga_jual_mutasi,aktif`);
      if (mr.ok) (await mr.json()).forEach((x) => { master[String(x.kode_obat).toUpperCase()] = x; });
    }
    return {
      Header: {
        No_Faktur: h.no_faktur, No_Faktur_Supplier: h.no_faktur_supplier || "", Supplier: h.supplier,
        Kategori: h.kategori, Tanggal_Faktur: h.tanggal_faktur, Jatuh_Tempo: h.jatuh_tempo,
        Total_Item: h.total_item, Total_Tagihan: h.total_tagihan, Petugas: h.petugas,
        Status_Faktur: h.status || "AKTIF", Diedit_Oleh: h.diedit_oleh || "", Diedit_At: h.diedit_at || null
      },
      items: items.map((x) => {
        const k = String(x.kode_obat || "").toUpperCase();
        const m = master[k] || {};
        const kunci = k + "|" + String(x.kode_batch || "");
        return {
          Kode_Obat: k, Nama_Obat: x.nama_obat, Kode_Batch: x.kode_batch || "", Expired_Date: x.expired_date,
          Qty: x.qty, Harga_Netto: x.harga_netto, PPN: x.ppn, Diskon: x.diskon,
          Harga_Jual_Umum_Baru: x.harga_jual_umum_baru || 0,
          Harga_Khusus_Baru: x.harga_khusus_baru || 0,
          Harga_Jual_Mutasi_Baru: x.harga_jual_mutasi_baru || 0,
          Stok_Tersedia: Object.prototype.hasOwnProperty.call(stok, kunci) ? stok[kunci] : null,
          Jual_Umum_Kini: m.harga_jual_umum || 0, Jual_Khusus_Kini: m.harga_khusus || 0,
          Jual_Mutasi_Kini: m.harga_jual_mutasi || 0, Aktif: m.aktif || "YA"
        };
      })
    };
  }
  if (name === "beli.batal") {
    const no = String(data.No_Faktur || "").trim();
    const alasan = String(data.Alasan || "").trim();
    if (!no) throw new Error("Nomor faktur wajib diisi.");
    if (!alasan) throw new Error("Alasan pembatalan wajib diisi.");
    const r = await db("rpc/purchase_cancel", "", { method: "POST", headers: { ...headers, ...ctxHdr(s, "BATAL_FAKTUR", no, alasan) }, body: JSON.stringify({ p_username: s.username, p_no_faktur: no, p_alasan: alasan, p_cabang_id: cabangSesi(s) }) });
    if (!r.ok) {
      const text = await r.text();
      let detail = null;
      try { detail = JSON.parse(text); } catch (_) { /* Keep non-JSON server response below. */ }
      throw new Error(detail && (detail.message || detail.details) || text || "Pembatalan faktur gagal.");
    }
    return await r.json();
  }
  if (name === "riwayat.notaList") {
    const jenis = String(data.jenis || "");
    const cfg = RIWAYAT_NOTA_CFG[jenis];
    if (!cfg || !(RIWAYAT_NOTA_ROLE[s.role] || []).includes(jenis)) throw new Error("Akses riwayat nota ini tidak diizinkan.");
    const shiftSupported = jenis === "penjualan" || jenis === "retur_jual";
    let shift = "";
    if (Object.prototype.hasOwnProperty.call(data, "shift")) {
      if (typeof data.shift !== "string") throw new Error("Filter shift tidak valid.");
      shift = data.shift.trim();
      if (data.shift !== "" && !shift) throw new Error("Filter shift tidak valid.");
    }
    if (shift && !shiftSupported) throw new Error("Filter shift hanya tersedia untuk penjualan dan retur penjualan.");
    if (shift && shift !== "Semua" && !["Pagi", "Sore", "Luar Jam"].includes(shift)) throw new Error("Filter shift tidak valid.");
    const tanggal = (value, label) => {
      const d = String(value || "").trim();
      if (!d) return "";
      const ms = Date.parse(`${d}T00:00:00.000Z`);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || !Number.isFinite(ms) || new Date(ms).toISOString().slice(0, 10) !== d) throw new Error(`Tanggal ${label} tidak valid.`);
      return d;
    };
    const dari = tanggal(data.dari, "mulai"), sampai = tanggal(data.sampai, "akhir");
    if (dari && sampai && dari > sampai) throw new Error("Tanggal mulai tidak boleh melewati tanggal akhir.");
    // Pencarian parsial menerima karakter pada nomor/kode obat (termasuk koma,
    // titik, dan persen); polaCari melakukan escaping khusus PostgREST/ILIKE.
    const q = String(data.q || "").trim().replace(/\s+/g, " ").slice(0, 80);
    const nLimit = Math.floor(Number(data.limit)), limit = Number.isFinite(nLimit) ? Math.max(1, Math.min(100, nLimit)) : 50;
    const nOffset = Math.floor(Number(data.offset)), offset = Number.isFinite(nOffset) ? Math.max(0, Math.min(1000000, nOffset)) : 0;
    const cabang = encodeURIComponent(cabangSesi(s));
    let common = `?cabang_id=eq.${cabang}`;
    if (dari) common += `&${cfg.tanggal}=gte.${encodeURIComponent(dari)}`;
    if (sampai) common += `&${cfg.tanggal}=lte.${encodeURIComponent(sampai)}`;
    if (shift && shift !== "Semua") common += `&shift=eq.${encodeURIComponent(shift)}`;
    const select = `${cfg.listSelect},timestamp`;
    let rows;
    if (q) {
      const pattern = polaCari(q);
      const headerFilters = cfg.searchFields.map((field) => `${field}.ilike.${pattern}`);
      const headerQuery = `${common}&select=${select}&${headerFilters.length === 1 ? headerFilters[0] : `or=(${headerFilters.join(",")})`}&order=${cfg.order}`;
      const headerMatches = await semua(cfg.table, headerQuery);
      const detailFilters = cfg.detailSearchFields.map((field) => `${field}.ilike.${pattern}`);
      const detailMatches = await semua(cfg.detailTable, `?cabang_id=eq.${cabang}&or=(${detailFilters.join(",")})&select=${cfg.key}&order=${cfg.key}.asc`);
      const itemKeys = [...new Set(detailMatches.map((x) => x[cfg.key]).filter(Boolean))];
      const found = new Map(headerMatches.map((row) => [row[cfg.key], row]));
      for (let start = 0; start < itemKeys.length; start += 80) {
        const chunk = itemKeys.slice(start, start + 80);
        const related = await db(cfg.table, `${common}&${cfg.key}=in.(${daftarIn(chunk)})&select=${select}&order=${cfg.order}`);
        if (!related.ok) throw new Error(await related.text());
        (await related.json()).forEach((row) => found.set(row[cfg.key], row));
      }
      const sortFields = cfg.order.split(",").map((part) => {
        const [field, direction] = part.split(".");
        return { field, direction };
      });
      rows = [...found.values()].sort((a, b) => {
        for (const sort of sortFields) {
          const comparison = String(a[sort.field] || "").localeCompare(String(b[sort.field] || ""));
          if (comparison) return sort.direction === "desc" ? -comparison : comparison;
        }
        return 0;
      }).slice(offset, offset + limit + 1);
    } else {
      const response = await db(cfg.table, `${common}&select=${select}&order=${cfg.order}&limit=${limit + 1}&offset=${offset}`);
      if (!response.ok) throw new Error(await response.text());
      rows = await response.json();
    }
    return { jenis, rows: rows.slice(0, limit).map(cfg.row), has_more: rows.length > limit, next_offset: offset + Math.min(rows.length, limit) };
  }
  if (name === "riwayat.notaDetail") {
    const jenis = String(data.jenis || ""), cfg = RIWAYAT_NOTA_CFG[jenis];
    if (!cfg || !(RIWAYAT_NOTA_ROLE[s.role] || []).includes(jenis)) throw new Error("Akses riwayat nota ini tidak diizinkan.");
    const noDokumen = String(data.no || "").trim().slice(0, 100);
    if (!noDokumen) throw new Error("Nomor nota wajib diisi.");
    const cabang = encodeURIComponent(cabangSesi(s)), no = encodeURIComponent(noDokumen);
    const hr = await db(cfg.table, `?cabang_id=eq.${cabang}&${cfg.key}=eq.${no}&select=${cfg.headerSelect}&limit=1`);
    if (!hr.ok) throw new Error(await hr.text());
    const header = (await hr.json())[0];
    if (!header) throw new Error("Nota tidak ditemukan pada cabang sesi ini.");
    const dr = await db(cfg.detailTable, `?cabang_id=eq.${cabang}&${cfg.key}=eq.${no}&select=${cfg.detailSelect}&order=id.asc`);
    if (!dr.ok) throw new Error(await dr.text());
    return { jenis, label: cfg.label, header: cfg.header(header), items: (await dr.json()).map(cfg.item) };
  }
  if (name === "biaya.simpan") {
    const p = { cabang_id: cabangSesi(s), id: `BY-${Date.now()}-${Math.floor(Math.random() * 900 + 100)}`, tanggal: data.Tanggal || today(), keterangan: data.Keterangan, nominal: data.Nominal || 0, shift: shift(), petugas: s.username };
    const r = await db("biaya_operasional", "", { method: "POST", headers: { ...headers, Prefer: "return=minimal" }, body: JSON.stringify(p) });
    if (!r.ok) throw new Error(await r.text());
    return true;
  }
  if (name === "biaya.hapus") {
    const r = await db("biaya_operasional", `?id=eq.${encodeURIComponent(data.ID)}&cabang_id=eq.${encodeURIComponent(cabangSesi(s))}`, { method: "DELETE" });
    if (!r.ok) throw new Error(await r.text());
    return true;
  }
  if (name === "biaya.list") {
    const r0 = rangeOf(data.filter || {});
    const r = await db("biaya_operasional", `${qsRange(r0, "tanggal")}&cabang_id=eq.${encodeURIComponent(cabangSesi(s))}&order=timestamp.desc&limit=200`);
    const rows = await r.json();
    const out = rows.map((x) => ({ ID: x.id, Tanggal: x.tanggal, Keterangan: x.keterangan, Nominal: x.nominal, Shift: x.shift, Petugas: x.petugas }));
    return { rentang: { label: r0.label }, total: out.reduce((n, x) => n + Number(x.Nominal || 0), 0), rows: out };
  }
  if (name === "dashboard.ringkasan") {
    const f = data.filter || {};
    const r0 = rangeOf(f);
    const sales = await semua("trx_penjualan", `${qsRange(r0, "tanggal")}&cabang_id=eq.${encodeURIComponent(cabangSesi(s))}&select=no_nota,tanggal,jam,nama_pelanggan,nomor_wa,tipe_customer,petugas_transaksi,shift,subtotal,diskon,harga_akhir,total_hpp&order=timestamp.desc,no_nota`);
    const expenses = await semua("biaya_operasional", `${qsRange(r0, "tanggal")}&cabang_id=eq.${encodeURIComponent(cabangSesi(s))}&select=id,tanggal,keterangan,nominal,shift,petugas&order=timestamp.desc,id`);
    const returs = await returDalamRentang(cabangSesi(s), r0);
    const omzet = sales.reduce((n, x) => n + Number(x.harga_akhir || 0), 0), hpp = sales.reduce((n, x) => n + Number(x.total_hpp || 0), 0), biaya = expenses.reduce((n, x) => n + Number(x.nominal || 0), 0);
    const shiftOk = (x) => !f.shift || f.shift === "Semua" || x.shift === f.shift;
    const ss = sales.filter(shiftOk);
    const ee = expenses.filter(shiftOk);
    const rr = returs.filter(shiftOk);
    // Omzet & HPP bersih retur (retur dihitung pada tanggal retur).
    const omzet2 = ss.reduce((n, x) => n + Number(x.harga_akhir || 0), 0) - rr.reduce((n, x) => n + x.refund, 0), hpp2 = ss.reduce((n, x) => n + Number(x.total_hpp || 0), 0) - rr.reduce((n, x) => n + x.hpp, 0), biaya2 = ee.reduce((n, x) => n + Number(x.nominal || 0), 0);
    const hppKosong = ss.filter((x) => x.total_hpp === null || x.total_hpp === undefined).length;
    const liveSales = ss.slice(0, 10).map((x) => ({ No_Nota: x.no_nota, Nama_Pelanggan: x.nama_pelanggan, Harga_Akhir: x.harga_akhir, Jam: x.jam, Shift: x.shift }));
    const liveExpense = ee.slice(0, 10).map((x) => ({ Keterangan: x.keterangan, Nominal: x.nominal, Tanggal: x.tanggal }));
    // Detail diambil per rentang tanggal (bukan daftar no_nota) supaya URL tidak
    // kepanjangan, lalu disaring ke nota yang lolos filter shift.
    const idSet = new Set(ss.map((x) => x.no_nota));
    const details = (await semua("trx_penjualan_detail", `${qsRange(r0, "tanggal")}&cabang_id=eq.${encodeURIComponent(cabangSesi(s))}&select=no_nota,kode_obat,nama_obat,qty,subtotal&order=id`)).filter((x) => idSet.has(x.no_nota));
    const prod = {};
    details.forEach((x) => {
      const k = x.kode_obat || x.nama_obat || "Tanpa kode";
      prod[k] ||= { Kode_Obat: x.kode_obat, Nama_Obat: x.nama_obat || x.kode_obat, Qty: 0, Omzet: 0 };
      prod[k].Qty += Number(x.qty || 0);
      prod[k].Omzet += Number(x.subtotal || 0);
    });
    const topProduk = Object.values(prod).sort((a, b) => b.Qty - a.Qty || b.Omzet - a.Omzet).slice(0, 5).map((x) => ({ kode: x.Kode_Obat, nama: x.Nama_Obat, qty: x.Qty, omzet: x.Omzet }));
    // Hanya pelanggan teridentifikasi (nomor WA) yang digabung sebagai pelanggan.
    // Nota anonim/Umum tidak boleh dianggap satu pelanggan berulang hanya karena
    // nama defaultnya sama; transaksi tetap masuk KPI nota dan omzet.
    const cust = {};
    ss.filter((x) => String(x.nomor_wa || "").trim()).forEach((x) => {
      const k = String(x.nomor_wa).trim();
      cust[k] ||= { Nomor_WA: k, Nama: x.nama_pelanggan || "Pelanggan", Tipe_Customer: x.tipe_customer || "Umum", Total_Belanja: 0, Jumlah_Transaksi: 0 };
      cust[k].Total_Belanja += Number(x.harga_akhir || 0);
      cust[k].Jumlah_Transaksi++;
    });
    const topPelanggan = Object.values(cust).sort((a, b) => b.Total_Belanja - a.Total_Belanja).slice(0, 5);
    const cr = await db("master_customer", `?cabang_id=eq.${encodeURIComponent(cabangSesi(s))}&select=segment_crm,total_belanja,jumlah_transaksi,tanggal_terakhir_beli&limit=5000`);
    const customers = cr.ok ? await cr.json() : [];
    const segmen = { VIP: 0, "Active Routine": 0, "At-Risk": 0, Baru: 0 };
    customers.forEach((c) => {
      const raw = String(c.segment_crm || "").trim().toLowerCase();
      const key = raw === "vip" ? "VIP" : raw === "active routine" || raw === "rutin" ? "Active Routine" : raw === "at-risk" || raw === "at risk" || raw === "risiko" ? "At-Risk" : "Baru";
      segmen[key]++;
    });
    const trend = {};
    ss.forEach((x) => {
      const d = String(x.tanggal);
      trend[d] ||= { tanggal: d, omzet: 0, nota: 0 };
      trend[d].omzet += Number(x.harga_akhir || 0);
      trend[d].nota++;
    });
    const sparkline = Object.values(trend).sort((a, b) => a.tanggal.localeCompare(b.tanggal)).slice(-7);
    const shiftChart = { Pagi: 0, Sore: 0, "Luar Jam": 0 };
    ss.forEach((x) => {
      const k = x.shift || "Luar Jam";
      shiftChart[k] = (shiftChart[k] || 0) + Number(x.harga_akhir || 0);
    });
    // Laba bersih di dashboard baru terbuka setelah target omset cabang tercapai
    // (berlaku untuk semua role). Halaman Kelola Target Omset (Owner) tidak terpengaruh.
    // Tren omzet harian 60 hari terakhir (tidak ikut filter rentang/shift) untuk
    // grafik "Omzet harian" 7/30 hari + pembanding periode sebelumnya.
    // Omzet bersih retur (retur dihitung pada tanggal retur), hari kosong = 0.
    const [ty, tm, td] = today().split("-").map(Number);
    const hariKe = (mundur) => new Date(Date.UTC(ty, tm - 1, td - mundur)).toISOString().slice(0, 10);
    const r60 = { from: hariKe(59), to: hariKe(0) };
    const jual60 = await semua("trx_penjualan", `${qsRange(r60, "tanggal")}&cabang_id=eq.${encodeURIComponent(cabangSesi(s))}&select=tanggal,harga_akhir&order=no_nota`);
    const retur60 = await semua("trx_retur_jual", `${qsRange(r60, "tanggal")}&cabang_id=eq.${encodeURIComponent(cabangSesi(s))}&select=tanggal,total_refund&order=no_retur`);
    const perHari = {};
    for (let i = 59; i >= 0; i--) perHari[hariKe(i)] = { tanggal: hariKe(i), omzet: 0, nota: 0 };
    jual60.forEach((x) => { const h = perHari[String(x.tanggal)]; if (h) { h.omzet += Number(x.harga_akhir || 0); h.nota++; } });
    retur60.forEach((x) => { const h = perHari[String(x.tanggal)]; if (h) h.omzet -= Number(x.total_refund || 0); });
    const trenHarian = Object.values(perHari);
    // Laba kotor (omzet - HPP) hanya untuk Owner. Role lain tetap menerima
    // payload dashboard, tapi angka labanya tidak pernah dikirim ke browser.
    return { rentang: { label: r0.label }, shift_filter: f.shift || "Semua", tren_harian: trenHarian, kpi: { omzet: omzet2, laba_kotor: s.role === "Owner" ? omzet2 - hpp2 : null, retur_total: rr.reduce((n, x) => n + x.refund, 0), retur_count: rr.length, hpp_kosong: hppKosong, nota: ss.length, rata_nota: ss.length ? omzet2 / ss.length : 0, delta_omzet: null, delta_nota: null, delta_rata: null }, sparkline, ...await stokDashboard(cabangSesi(s)), pj_shift: { role: s.role, petugas: s.nama, shift: shift(), jam: clock(), login_at: s.login_at, di_luar_jam: shift() === "Luar Jam", petugas_jaga: null }, segmen_pelanggan: segmen, live_sales: liveSales, live_expense: liveExpense, shift_chart: shiftChart, top_produk: topProduk, top_pelanggan: topPelanggan, at_risk: [], ai_enabled: false };
  }
  if (name === "laporan.labaRugi") {
    const r0 = rangeOf(data.filter || {});
    const sales = await semua("trx_penjualan", `${qsRange(r0, "tanggal")}&cabang_id=eq.${encodeURIComponent(cabangSesi(s))}&select=no_nota,tipe_customer,harga_akhir,diskon,total_hpp&order=no_nota`);
    const expenses = await semua("biaya_operasional", `${qsRange(r0, "tanggal")}&cabang_id=eq.${encodeURIComponent(cabangSesi(s))}&select=keterangan,nominal&order=id`);
    // Retur dihitung pada tanggal retur: mengurangi omzet (refund) dan HPP (barang kembali).
    const returs = await returDalamRentang(cabangSesi(s), r0);
    const retur = returs.reduce((n, x) => n + x.refund, 0);
    const hppRetur = returs.reduce((n, x) => n + x.hpp, 0);
    const omzet = sales.reduce((n, x) => n + Number(x.harga_akhir || 0) + Number(x.diskon || 0), 0);
    const diskon = sales.reduce((n, x) => n + Number(x.diskon || 0), 0);
    const hpp = sales.reduce((n, x) => n + Number(x.total_hpp || 0), 0) - hppRetur;
    const biaya = expenses.reduce((n, x) => n + Number(x.nominal || 0), 0);
    const tipe = {};
    sales.forEach((x) => {
      const k = x.tipe_customer || "Umum";
      tipe[k] ||= { tipe: k, nota: 0, omzet: 0, laba: 0 };
      tipe[k].nota++;
      tipe[k].omzet += Number(x.harga_akhir || 0);
      tipe[k].laba += Number(x.harga_akhir || 0) - Number(x.total_hpp || 0);
    });
    return { rentang: { label: r0.label }, omzet_kotor: omzet, total_diskon: diskon, total_retur: retur, jumlah_retur: returs.length, total_hpp: hpp, laba_kotor: omzet - diskon - retur - hpp, total_biaya: biaya, laba_bersih: omzet - diskon - retur - hpp - biaya, jumlah_nota: sales.length, rata_nota: sales.length ? omzet / sales.length : 0, margin: omzet - diskon - retur ? (omzet - diskon - retur - hpp) / (omzet - diskon - retur) * 100 : 0, per_tipe: Object.values(tipe), rincian_biaya: expenses.map((x) => ({ keterangan: x.keterangan, nominal: x.nominal })) };
  }
  if (name === "retur.jualList") {
    if (data.mode === "riwayat") {
      const r2 = await db("trx_retur_jual", `?cabang_id=eq.${encodeURIComponent(cabangSesi(s))}&select=*&order=timestamp.desc&limit=200`);
      if (!r2.ok) throw new Error(await r2.text());
      return (await r2.json()).map((x) => ({ No_Retur: x.no_retur, No_Nota_Asal: x.no_nota_asal, Tanggal: x.tanggal, Jam: x.jam, Nama_Pelanggan: x.nama_pelanggan, Petugas: x.petugas, Total_Refund: x.total_refund, Alasan: x.alasan }));
    }
    const cabang = cabangSesi(s);
    const q = String(data.q || "").trim().replace(/\s+/g, " ").slice(0, 80);
    const limit = Math.max(1, Math.min(Math.floor(Number(data.limit) || 60), 365));
    const fields = "no_nota,tanggal,jam,nama_pelanggan,nomor_wa,subtotal,harga_akhir,timestamp";
    let rows;
    if (q) {
      const pattern = polaCari(q);
      const headerQuery = `?cabang_id=eq.${encodeURIComponent(cabang)}&or=(no_nota.ilike.${pattern},nama_pelanggan.ilike.${pattern})&select=${fields}&order=timestamp.desc,no_nota.desc`;
      const headerMatches = await semua("trx_penjualan", headerQuery);
      const detailRows = await semua("trx_penjualan_detail", `?cabang_id=eq.${encodeURIComponent(cabang)}&or=(nama_obat.ilike.${pattern},kode_obat.ilike.${pattern})&select=no_nota&order=no_nota.asc`);
      const itemKeys = [...new Set(detailRows.map((x) => x.no_nota).filter(Boolean))];
      const found = new Map(headerMatches.map((x) => [x.no_nota, x]));
      for (let start = 0; start < itemKeys.length; start += 80) {
        const chunk = itemKeys.slice(start, start + 80);
        const more = await db("trx_penjualan", `?cabang_id=eq.${encodeURIComponent(cabang)}&no_nota=in.(${daftarIn(chunk)})&select=${fields}&order=timestamp.desc,no_nota.desc`);
        if (!more.ok) throw new Error(await more.text());
        (await more.json()).forEach((x) => found.set(x.no_nota, x));
      }
      rows = [...found.values()].sort((a, b) => String(b.timestamp || "").localeCompare(String(a.timestamp || "")) || String(b.no_nota).localeCompare(String(a.no_nota))).slice(0, limit);
    } else {
      const response = await db("trx_penjualan", `?cabang_id=eq.${encodeURIComponent(cabang)}&select=${fields}&order=timestamp.desc,no_nota.desc&limit=${limit}`);
      if (!response.ok) throw new Error(await response.text());
      rows = await response.json();
    }
    const out = [];
    for (const x of rows) {
      const d = await db("trx_penjualan_detail", `?no_nota=eq.${encodeURIComponent(x.no_nota)}&cabang_id=eq.${encodeURIComponent(cabang)}&select=*`);
      if (!d.ok) throw new Error(await d.text());
      const sudah = await sudahDiretur(cabang, x.no_nota);
      const items = (await d.json()).map((i) => ({ Kode_Obat: i.kode_obat, Nama_Obat: i.nama_obat, Kode_Batch: i.kode_batch, Qty: i.qty, Harga_Satuan: i.harga_satuan, Sudah_Retur_Qty: sudah.qty[`${i.kode_obat}|${i.kode_batch}`] || 0 }));
      out.push({ ...x, No_Nota: x.no_nota, Tanggal: x.tanggal, Jam: x.jam, Nama_Pelanggan: x.nama_pelanggan, sudah_retur: sudah.refund, items });
    }
    return out;
  }
  if (name === "retur.jualSimpan") {
    const r = await db("rpc/retur_jual_simpan", "", { method: "POST", headers: { ...headers, ...ctxHdr(s, "RETUR_JUAL", data.No_Nota_Asal, data.Alasan), Prefer: "return=representation" }, body: JSON.stringify({ p_username: s.username, p_cabang_id: cabangSesi(s), p_no_nota: data.No_Nota_Asal, p_alasan: data.Alasan, p_items: (data.items || []).map((i) => ({ kode_obat: i.Kode_Obat, kode_batch: i.Kode_Batch, qty: i.Qty, kondisi: i.Kondisi || "Baik" })) }) });
    if (!r.ok) throw new Error(await r.text());
    const x = await r.json();
    return Array.isArray(x) ? x[0] : x;
  }
  if (name === "retur.beliList") {
    const cabang = cabangSesi(s);
    const toRetur = (rows) => rows.map((x) => ({ No_Retur: x.no_retur, No_Faktur: x.no_faktur_asal, Supplier: x.supplier, Tanggal: x.tanggal, Status: x.status, Created_By: x.created_by, Approved_By: x.approved_by, Tanggal_Approval: x.tanggal_approval, Total_Refund: x.total_refund, Alasan: x.alasan }));
    if (data.history_only) {
      const historyQuery = `?cabang_id=eq.${encodeURIComponent(cabang)}` + (data.status ? `&status=eq.${encodeURIComponent(data.status)}` : "") + "&order=timestamp.desc&limit=200";
      const history = await db("trx_retur_beli", historyQuery);
      if (!history.ok) throw new Error(await history.text());
      return { faktur: [], retur: toRetur(await history.json()) };
    }

    const search = String(data.q || "").trim().replace(/\s+/g, " ").slice(0, 80);
    const fields = "no_faktur,no_faktur_supplier,supplier,tanggal_faktur,total_tagihan,timestamp";
    let purchaseHeaders;
    if (search) {
      const pattern = polaCari(search);
      const headerQuery = `?cabang_id=eq.${encodeURIComponent(cabang)}&status=eq.AKTIF&or=(no_faktur.ilike.${pattern},no_faktur_supplier.ilike.${pattern},supplier.ilike.${pattern})&select=${fields}&order=timestamp.desc,no_faktur.desc`;
      const direct = await semua("trx_pembelian", headerQuery);
      const detailRows = await semua("trx_pembelian_detail", `?cabang_id=eq.${encodeURIComponent(cabang)}&or=(nama_obat.ilike.${pattern},kode_obat.ilike.${pattern})&select=no_faktur&order=no_faktur.asc`);
      const invoiceIds = [...new Set(detailRows.map((x) => x.no_faktur).filter(Boolean))];
      const found = new Map(direct.map((x) => [x.no_faktur, x]));
      for (let start = 0; start < invoiceIds.length; start += 80) {
        const chunk = invoiceIds.slice(start, start + 80);
        const related = await db("trx_pembelian", `?cabang_id=eq.${encodeURIComponent(cabang)}&status=eq.AKTIF&no_faktur=in.(${daftarIn(chunk)})&select=${fields}&order=timestamp.desc,no_faktur.desc`);
        if (!related.ok) throw new Error(await related.text());
        (await related.json()).forEach((x) => found.set(x.no_faktur, x));
      }
      purchaseHeaders = [...found.values()].sort((a, b) => String(b.timestamp || "").localeCompare(String(a.timestamp || "")) || String(b.no_faktur).localeCompare(String(a.no_faktur))).slice(0, 200);
    } else {
      const response = await db("trx_pembelian", `?cabang_id=eq.${encodeURIComponent(cabang)}&status=eq.AKTIF&select=${fields}&order=timestamp.desc,no_faktur.desc&limit=200`);
      if (!response.ok) throw new Error(await response.text());
      purchaseHeaders = await response.json();
    }

    const detailByInvoice = new Map();
    const invoiceIds = purchaseHeaders.map((row) => row.no_faktur);
    for (let start = 0; start < invoiceIds.length; start += 80) {
      const chunk = invoiceIds.slice(start, start + 80);
      const detailRows = await semua("trx_pembelian_detail", `?cabang_id=eq.${encodeURIComponent(cabang)}&no_faktur=in.(${daftarIn(chunk)})&select=*&order=no_faktur.asc,kode_obat.asc,kode_batch.asc`);
      for (const item of detailRows) {
        const current = detailByInvoice.get(item.no_faktur) || [];
        current.push(item);
        detailByInvoice.set(item.no_faktur, current);
      }
    }
    const faktur = purchaseHeaders.map((x) => ({
      No_Faktur: x.no_faktur,
      No_Faktur_Supplier: x.no_faktur_supplier,
      Supplier: x.supplier,
      Tanggal_Faktur: x.tanggal_faktur,
      Total_Tagihan: x.total_tagihan,
      items: (detailByInvoice.get(x.no_faktur) || []).map((i) => ({ Kode_Obat: i.kode_obat, Nama_Obat: i.nama_obat, Kode_Batch: i.kode_batch, Qty: i.qty, Sudah_Retur_Qty: 0, Harga_Netto: i.harga_netto }))
    }));
    const rh = await db("trx_retur_beli", `?cabang_id=eq.${encodeURIComponent(cabang)}&status=in.(PENDING_APPROVAL,APPROVED)&select=no_retur,no_faktur_asal&limit=1000`);
    if (!rh.ok) throw new Error(await rh.text());
    const headersRetur = await rh.json();
    const noRetur = headersRetur.map((x) => encodeURIComponent(x.no_retur));
    const rd = noRetur.length ? await db("trx_retur_beli_detail", `?cabang_id=eq.${encodeURIComponent(cabang)}&no_retur=in.(${noRetur.join(",")})&select=no_retur,kode_obat,kode_batch,qty&limit=5000`) : null;
    if (rd && !rd.ok) throw new Error(await rd.text());
    const sudahRetur = {};
    for (const x of rd ? await rd.json() : []) {
      const h = headersRetur.find((y) => y.no_retur === x.no_retur);
      if (!h) continue;
      const k = `${h.no_faktur_asal}|${x.kode_obat}|${x.kode_batch}`;
      sudahRetur[k] = (sudahRetur[k] || 0) + Number(x.qty || 0);
    }
    for (const invoice of faktur) {
      invoice.sudah_retur = invoice.items.reduce((sum, item) => sum + Number(sudahRetur[`${invoice.No_Faktur}|${item.Kode_Obat}|${item.Kode_Batch}`] || 0) * Number(item.Harga_Netto || 0), 0);
      invoice.items.forEach((item) => { item.Sudah_Retur_Qty = Number(sudahRetur[`${invoice.No_Faktur}|${item.Kode_Obat}|${item.Kode_Batch}`] || 0); });
    }
    if (data.faktur_only) return { faktur, retur: [] };
    const historyQuery = `?cabang_id=eq.${encodeURIComponent(cabang)}` + (data.status ? `&status=eq.${encodeURIComponent(data.status)}` : "") + "&order=timestamp.desc&limit=200";
    const history = await db("trx_retur_beli", historyQuery);
    if (!history.ok) throw new Error(await history.text());
    return { faktur, retur: toRetur(await history.json()) };
  }
  if (name === "retur.beliSimpan") {
    const r = await db("rpc/retur_beli_simpan", "", { method: "POST", headers: { ...headers, ...ctxHdr(s, "RETUR_BELI", data.No_Faktur_Asal, data.Alasan), Prefer: "return=representation" }, body: JSON.stringify({ p_username: s.username, p_cabang_id: cabangSesi(s), p_no_faktur: data.No_Faktur_Asal, p_alasan: data.Alasan, p_items: (data.items || []).map((i) => ({ kode_obat: i.Kode_Obat, kode_batch: i.Kode_Batch, qty: i.Qty, kondisi: i.Kondisi || "Baik" })) }) });
    if (!r.ok) throw new Error(await r.text());
    const x = await r.json();
    return Array.isArray(x) ? x[0] : x;
  }
  if (name === "retur.beliApprove") {
    if (s.role !== "Owner") throw new Error("Hanya Owner yang dapat menyetujui retur beli.");
    if (data.keputusan !== "APPROVE" && data.keputusan !== "SETUJU" && data.keputusan !== "REJECT" && data.keputusan !== "TOLAK") throw new Error("Keputusan approval tidak valid.");
    const r = await db("rpc/retur_beli_approve", "", { method: "POST", headers: { ...headers, ...ctxHdr(s, "RETUR_BELI", data.No_Retur, "Keputusan: " + data.keputusan), Prefer: "return=representation" }, body: JSON.stringify({ p_username: s.username, p_cabang_id: cabangSesi(s), p_no_retur: data.No_Retur, p_keputusan: data.keputusan === "APPROVE" || data.keputusan === "SETUJU" ? "APPROVE" : "REJECT" }) });
    if (!r.ok) throw new Error(await r.text());
    const x = await r.json();
    return Array.isArray(x) ? x[0] : x;
  }
  if (name === "opname.pratinjau") {
    // Owner perlu mengetahui ada/tidaknya selisih SEBELUM menyetujui usulan SO.
    // Stok sistem dibaca ulang dari stok_batch saat ini (bisa berubah selama
    // menunggu), lalu dibandingkan dengan stok fisik yang diusulkan.
    const cabang = cabangSesi(s);
    const id = String(data.ID || "").trim();
    if (!id) throw new Error("ID SO wajib diisi.");
    const so = await one("stok_opname", `?id=eq.${encodeURIComponent(id)}&cabang_id=eq.${encodeURIComponent(cabang)}&select=*`);
    if (!so) throw new Error("Data SO tidak ditemukan pada cabang ini.");
    if ((so.status || "DISETUJUI") !== "MENUNGGU") throw new Error("SO ini sudah diproses (status: " + String(so.status || "-") + ").");
    const b = await one("stok_batch", `?cabang_id=eq.${encodeURIComponent(cabang)}&kode_obat=eq.${encodeURIComponent(so.kode_obat)}&kode_batch=eq.${encodeURIComponent(so.kode_batch)}&select=stok_real`);
    if (!b) throw new Error("Batch stok tidak ditemukan pada cabang aktif.");
    const sistem = Number(b.stok_real || 0), fisik = Number(so.stok_fisik), selisih = fisik - sistem;
    return { ID: id, Kode_Obat: so.kode_obat, Kode_Batch: so.kode_batch, Stok_Sistem: sistem, Stok_Fisik: fisik, Selisih: selisih, Ada_Selisih: selisih !== 0, Keterangan: so.keterangan || "", Petugas: so.petugas || "" };
  }
  if (name === "log.list") {
    // Riwayat perubahan stok & master barang (tabel public.log_audit, diisi
    // trigger database). Hanya Owner (PERM), selalu dibatasi ke cabang sesi.
    const cab = encodeURIComponent(cabangSesi(s));
    const nLimit = Math.floor(Number(data.limit)), limit = Number.isFinite(nLimit) ? Math.max(1, Math.min(200, nLimit)) : 50;
    const nOffset = Math.floor(Number(data.offset)), offset = Number.isFinite(nOffset) ? Math.max(0, Math.min(1000000, nOffset)) : 0;
    let filter = `cabang_id=eq.${cab}`;
    if (data.tabel === "stok_batch" || data.tabel === "master_barang") filter += `&tabel=eq.${data.tabel}`;
    const sumber = String(data.sumber || "").trim();
    if (sumber) filter += `&sumber=eq.${encodeURIComponent(sumber)}`;
    const dari = String(data.dari || "").trim(), sampai = String(data.sampai || "").trim();
    const isoWib = (tgl, jam) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(tgl)) return "";
      const d = /* @__PURE__ */ new Date(`${tgl}T${jam}+07:00`);
      return isNaN(d.getTime()) ? "" : d.toISOString();
    };
    const isoDari = isoWib(dari, "00:00:00"), isoSampai = isoWib(sampai, "23:59:59");
    if (isoDari) filter += `&waktu=gte.${encodeURIComponent(isoDari)}`;
    if (isoSampai) filter += `&waktu=lte.${encodeURIComponent(isoSampai)}`;
    const q = String(data.q || "").trim();
    if (q) {
      const pola = polaCari(q);
      let orQ = `kode_obat.ilike.${pola},kode_batch.ilike.${pola}`;
      const rm = await db("master_barang", `?cabang_id=eq.${cab}&nama_obat=ilike.${pola}&select=kode_obat&limit=200`);
      if (rm.ok) {
        const kodeCocok = [...new Set((await rm.json()).map((m) => String(m.kode_obat || "")).filter(Boolean))];
        if (kodeCocok.length) orQ += `,kode_obat.in.(${daftarIn(kodeCocok)})`;
      }
      filter += `&or=(${orQ})`;
    }
    const r = await db("log_audit", `?${filter}&select=*&order=waktu.desc,id.desc&limit=${limit}&offset=${offset}`, { headers: { Prefer: "count=exact" } });
    if (!r.ok) throw new Error(await r.text());
    const rows = await r.json();
    const total = Number(String(r.headers.get("content-range") || "").split("/")[1]) || rows.length;
    const kodeUnik = [...new Set(rows.map((x) => x.kode_obat).filter(Boolean))];
    const nama = {};
    if (kodeUnik.length) {
      const rn = await db("master_barang", `?cabang_id=eq.${cab}&kode_obat=in.(${daftarIn(kodeUnik)})&select=kode_obat,nama_obat&limit=500`);
      if (rn.ok) for (const m of await rn.json()) nama[m.kode_obat] = m.nama_obat;
    }
    const out = rows.map((x) => ({
      ID: x.id, Waktu: x.waktu, Oleh: x.oleh || "", Sumber: x.sumber, Ref: x.ref || "",
      Tabel: x.tabel, Aksi: x.aksi, Kode_Obat: x.kode_obat || "", Nama_Obat: nama[x.kode_obat] || "",
      Kode_Batch: x.kode_batch || "", ID_Batch: x.id_batch || "", Keterangan: x.keterangan || "",
      Perubahan: x.perubahan || {}
    }));
    return { rows: out, total, limit, offset, page_count: out.length, has_more: offset + out.length < total, next_offset: offset + out.length };
  }
  if (name === "opname.kandidat") {
    // Daftar batch untuk hitung fisik SO. SO bersifat buta untuk SEMUA role:
    // stok sistem, harga modal, dan harga jual sengaja tidak pernah dikirim
    // ke klien supaya hasil hitung tidak bisa disamakan dengan angka sistem.
    const cabang = cabangSesi(s), cab = encodeURIComponent(cabang);
    const q = String(data.q || "").trim().toLocaleLowerCase();
    const nLimit = Math.floor(Number(data.limit)), limit = Number.isFinite(nLimit) ? Math.max(1, Math.min(200, nLimit)) : 50;
    const nOffset = Math.floor(Number(data.offset)), offset = Number.isFinite(nOffset) ? Math.max(0, Math.min(1000000, nOffset)) : 0;
    const order = data.sort === "expired_asc" ? "expired_date.asc,id_batch.asc" : "kode_obat.asc,expired_date.asc,id_batch.asc";
    const batchSearch = q ? filterBatchCari(q, polaCari(q), cab) : { select: "", filter: "" };
    // Semua batch milik barang aktif boleh di-SO, TERMASUK batch dengan kode
    // batch kosong. Banyak stok awal dulu diinput lewat pembelian tanpa kode
    // batch; baris itu tetap perlu bisa dihitung & disesuaikan lewat SO.
    // (opname.simpan mengenali baris lewat ID_Batch, jadi kode kosong aman.)
    const filterKandidat = `cabang_id=eq.${cab}&master_barang.cabang_id=eq.${cab}&master_barang.aktif=eq.YA`;
    const r = await db("stok_batch", `?${filterKandidat}${batchSearch.filter}&select=id_batch,kode_obat,kode_batch,expired_date,master_barang!inner(nama_obat)${batchSearch.select}&order=${order}&limit=${limit}&offset=${offset}`, { headers: { Prefer: "count=exact" } });
    if (!r.ok) throw new Error(await r.text());
    const batches = await r.json();
    const rows = batches.map((b) => ({
      ID_Batch: b.id_batch,
      Kode_Obat: b.kode_obat,
      Nama_Obat: b.master_barang ? b.master_barang.nama_obat : "",
      Kode_Batch: b.kode_batch,
      Expired_Date: b.expired_date,
      Belum_Ada_Batch: false
    }));
    const total = Number(String(r.headers.get("content-range") || "").split("/")[1]) || rows.length;
    // Total seluruh batch kandidat cabang (tanpa filter pencarian) untuk KPI progres.
    let totalSemua = total;
    if (q) {
      const rt = await db("stok_batch", `?${filterKandidat}&select=id_batch,master_barang!inner(nama_obat)&limit=1`, { headers: { Prefer: "count=exact" } });
      if (!rt.ok) throw new Error(await rt.text());
      totalSemua = Number(String(rt.headers.get("content-range") || "").split("/")[1]) || 0;
    }
    // Simpanan hari ini menjadi sumber status/progres setelah draft lokal dihapus.
    // Ambil semua catatan halaman demi halaman (bukan batas 200 riwayat), dan
    // kirim hanya hasil fisik/status — tidak pernah stok sistem atau harga.
    const tanggalSO = today();
    const catatanHariIni = await semua("stok_opname", `?cabang_id=eq.${cab}&tanggal=eq.${tanggalSO}&select=id,kode_obat,kode_batch,stok_fisik,status,diajukan_at&order=diajukan_at.desc,id.desc`);
    const terbaruHariIni = [...opnameTerbaruPerBatch(catatanHariIni).values()].map((x) => ({
      Kode_Obat: x.kode_obat,
      Kode_Batch: x.kode_batch,
      Stok_Fisik: Number(x.stok_fisik || 0),
      Status: x.status || "DISETUJUI"
    }));
    const tersimpanByKey = new Map(terbaruHariIni.map((x) => [`${x.Kode_Obat}|${x.Kode_Batch}`, x]));
    for (const row of rows) {
      const tersimpan = tersimpanByKey.get(`${row.Kode_Obat}|${row.Kode_Batch}`);
      if (!tersimpan) continue;
      row.Status_SO = tersimpan.Status;
      // Nilai fisik hanya diperlukan pada kandidat halaman ini; progres global
      // di bawah cukup memakai kunci+status tanpa mengirim semua angka hitung.
      if (tersimpan.Status !== "DITOLAK") row.Stok_Fisik = tersimpan.Stok_Fisik;
    }
    const progresHariIni = terbaruHariIni.map((x) => ({ Kode_Obat: x.Kode_Obat, Kode_Batch: x.Kode_Batch, Status: x.Status }));
    return { rows, total, total_semua: totalSemua, limit, offset, has_more: offset + rows.length < total, tanggal: tanggalSO, tersimpan_hari_ini: progresHariIni };
  }
  if (name === "opname.list") {
    const cabang = cabangSesi(s), lihatStok = s.role === "Owner";
    const r = await db("stok_opname", `?cabang_id=eq.${encodeURIComponent(cabang)}&select=*&order=tanggal.desc,diajukan_at.desc,id.desc&limit=200`);
    if (!r.ok) throw new Error(await r.text());
    const daftar = await r.json();
    // Owner (penyetuju) harus melihat SEMUA usulan yang menunggu keputusan,
    // juga saat catatan hari itu lebih dari 200 baris (batas riwayat di atas):
    // usulan MENUNGGU yang belum masuk daftar ditambahkan agar tidak ada yang
    // tersembunyi dari antrean persetujuan.
    if (lihatStok) {
      const adaId = new Set(daftar.map((x) => x.id));
      const tungguLengkap = await semua("stok_opname", `?cabang_id=eq.${encodeURIComponent(cabang)}&status=eq.MENUNGGU&select=*&order=diajukan_at.desc,id.desc`);
      for (const x of tungguLengkap) if (!adaId.has(x.id)) daftar.push(x);
    }
    // Hanya Owner (penyetuju) yang melihat stok sistem & selisih; Kasir/Apoteker
    // tetap buta SO. Untuk usulan MENUNGGU, stok sistem diambil LIVE dari
    // stok_batch saat ini (baris usulan menyimpan stok_sistem 0); DISETUJUI
    // memakai angka historis tersimpan; DITOLAK tidak diterapkan (null).
    const stokKini = {};
    if (lihatStok) {
      const kodeTunggu = [...new Set(daftar.filter((x) => (x.status || "DISETUJUI") === "MENUNGGU").map((x) => x.kode_obat).filter(Boolean))];
      if (kodeTunggu.length) {
        const batches = await semuaStokBatchKode(encodeURIComponent(cabang), kodeTunggu, "kode_obat,kode_batch,stok_real");
        for (const b of batches) stokKini[`${b.kode_obat}|${b.kode_batch}`] = Number(b.stok_real || 0);
      }
    }
    const sistemSelisih = (x) => {
      const status = x.status || "DISETUJUI";
      if (status === "DISETUJUI") return { Stok_Sistem: Number(x.stok_sistem || 0), Selisih: Number(x.selisih || 0) };
      if (status !== "MENUNGGU") return { Stok_Sistem: null, Selisih: null };
      const kunci = `${x.kode_obat}|${x.kode_batch}`;
      const sistem = Object.prototype.hasOwnProperty.call(stokKini, kunci) ? stokKini[kunci] : null;
      return { Stok_Sistem: sistem, Selisih: sistem === null ? null : Number(x.stok_fisik || 0) - sistem };
    };
    // Nama barang untuk kotak pencarian Owner (opname.list hanya menyimpan kode).
    const namaBarang = {};
    if (lihatStok) {
      const kodeNama = [...new Set(daftar.map((x) => x.kode_obat).filter(Boolean))];
      const brg = await semuaMasterBarangKode(encodeURIComponent(cabang), kodeNama, "kode_obat,nama_obat");
      for (const m of brg) namaBarang[m.kode_obat] = m.nama_obat || "";
    }
    return daftar.map((x) => ({ ID: x.id, Tanggal: x.tanggal, Kode_Obat: x.kode_obat, Kode_Batch: x.kode_batch, Stok_Fisik: x.stok_fisik, Keterangan: x.keterangan, Petugas: x.petugas, Status: x.status || "DISETUJUI", Diajukan_At: x.diajukan_at || null, Diputuskan_Oleh: x.diputuskan_oleh || null, Diputuskan_At: x.diputuskan_at || null, Alasan_Tolak: x.alasan_tolak || null, ...(lihatStok ? sistemSelisih(x) : {}), ...(lihatStok ? { Nama_Obat: namaBarang[x.kode_obat] || "" } : {}) }));
  }
  // stok.ubah (Ubah stok di Master Barang) khusus Owner dan memakai jalur
  // pencatatan yang sama dengan opname.simpan supaya koreksi tetap masuk riwayat.
  if (name === "stok.ubah") return action("opname.simpan", data, s);
  if (name === "opname.simpan") {
    const cabang = cabangSesi(s);
    const idBatch = String(data.ID_Batch || "").trim();
    let kodeObat = String(data.Kode_Obat || "").trim().toUpperCase();
    let kodeBatch = String(data.Kode_Batch || "").trim();
    const rawFisik = data.Stok_Fisik;
    const fisik = Number(rawFisik);
    // Jalur lama (mis. form Ubah stok Master Barang) mengirim kode obat + kode
    // batch dan tetap mewajibkan keduanya. Jalur form SO mengirim ID_Batch,
    // sehingga batch dengan kode kosong/berspasi pun bisa disesuaikan.
    if (!idBatch && (!kodeObat || !kodeBatch)) throw new Error("Kode obat dan kode batch wajib diisi.");
    if (rawFisik === null || rawFisik === undefined || rawFisik === "" || !Number.isFinite(fisik) || !Number.isInteger(fisik) || fisik < 0) {
      throw new Error("Stok fisik harus berupa bilangan bulat nol atau lebih.");
    }
    let b = null;
    if (idBatch) {
      b = await one("stok_batch", `?id_batch=eq.${encodeURIComponent(idBatch)}&cabang_id=eq.${encodeURIComponent(cabang)}&select=id_batch,kode_obat,kode_batch,stok_real`);
      if (!b) throw new Error("Batch stok tidak ditemukan pada cabang aktif.");
      // Simpan kode persis seperti di stok_batch (boleh kosong / berspasi) agar
      // usulan, pratinjau, persetujuan, dan riwayat merujuk baris yang sama.
      kodeObat = String(b.kode_obat == null ? "" : b.kode_obat);
      kodeBatch = String(b.kode_batch == null ? "" : b.kode_batch);
    } else {
      b = await one("stok_batch", `?cabang_id=eq.${encodeURIComponent(cabang)}&kode_obat=eq.${encodeURIComponent(kodeObat)}&kode_batch=eq.${encodeURIComponent(kodeBatch)}&select=id_batch,kode_obat,kode_batch,stok_real`);
      if (!b) throw new Error("Batch stok tidak ditemukan pada cabang aktif.");
    }
    const sistem = Number(b.stok_real || 0), selisih = fisik - sistem, keterangan = String(data.Keterangan || "").trim();
    const id = `OP-${Date.now()}-${Math.floor(Math.random() * 900 + 100)}`;
    const sekarang = (/* @__PURE__ */ new Date()).toISOString();
    if (s.role !== "Owner") {
      // Usulan SO dari Kasir/Apoteker: BELUM mengubah stok. Owner yang memutuskan
      // lewat opname.setujui (stok baru diubah) atau opname.tolak (stok tetap).
      if (!keterangan) throw new Error("Keterangan SO wajib diisi.");
      const tunggu = await one("stok_opname", `?cabang_id=eq.${encodeURIComponent(cabang)}&kode_obat=eq.${encodeURIComponent(kodeObat)}&kode_batch=eq.${encodeURIComponent(kodeBatch)}&status=eq.MENUNGGU&select=id&limit=1`);
      if (tunggu) throw new Error("Batch ini masih punya usulan SO yang menunggu persetujuan Owner.");
      const r0 = await db("stok_opname", "", { method: "POST", headers: { ...headers, Prefer: "return=minimal" }, body: JSON.stringify({ id, tanggal: today(), cabang_id: cabang, kode_obat: kodeObat, kode_batch: kodeBatch, stok_sistem: 0, stok_fisik: fisik, selisih: 0, keterangan, petugas: s.username, status: "MENUNGGU", diajukan_at: sekarang }) });
      if (!r0.ok) throw new Error(await r0.text());
      return { ID: id };
    }
    if (selisih !== 0 && !keterangan) throw new Error("Alasan wajib diisi bila ada selisih stok.");
    const r = await db("stok_opname", "", { method: "POST", headers: { ...headers, Prefer: "return=minimal" }, body: JSON.stringify({ id, tanggal: today(), cabang_id: cabang, kode_obat: kodeObat, kode_batch: kodeBatch, stok_sistem: sistem, stok_fisik: fisik, selisih, keterangan, petugas: s.username, status: "DISETUJUI", diajukan_at: sekarang, diputuskan_oleh: s.username, diputuskan_at: sekarang }) });
    if (!r.ok) throw new Error(await r.text());
    const u = await db("stok_batch", `?id_batch=eq.${encodeURIComponent(b.id_batch)}&cabang_id=eq.${encodeURIComponent(cabang)}`, { method: "PATCH", body: JSON.stringify({ stok_real: fisik }), headers: { ...headers, ...ctxHdr(s, "STOK_OPNAME", id, keterangan) } });
    if (!u.ok) throw new Error(await u.text());
    // Selisih hanya dihitung & dicatat di server; klien tidak menerimanya
    // supaya stok sistem tidak bisa ditebak balik dari hasil simpan.
    return { ID: id };
  }
  if (name === "opname.setujui") {
    // Owner menyetujui usulan SO: stok sistem dihitung ulang saat persetujuan
    // (stok bisa berubah selama menunggu), lalu stok batch diset ke angka fisik.
    const cabang = cabangSesi(s);
    const id = String(data.ID || "").trim();
    if (!id) throw new Error("ID SO wajib diisi.");
    const so = await one("stok_opname", `?id=eq.${encodeURIComponent(id)}&cabang_id=eq.${encodeURIComponent(cabang)}&select=*`);
    if (!so) throw new Error("Data SO tidak ditemukan pada cabang ini.");
    if (so.status !== "MENUNGGU") throw new Error("SO ini sudah diproses (status: " + String(so.status || "-") + ").");
    const b = await one("stok_batch", `?cabang_id=eq.${encodeURIComponent(cabang)}&kode_obat=eq.${encodeURIComponent(so.kode_obat)}&kode_batch=eq.${encodeURIComponent(so.kode_batch)}&select=stok_real`);
    if (!b) throw new Error("Batch stok tidak ditemukan pada cabang aktif.");
    const sistem = Number(b.stok_real || 0), fisik = Number(so.stok_fisik), selisih = fisik - sistem;
    const u = await db("stok_opname", `?id=eq.${encodeURIComponent(id)}&cabang_id=eq.${encodeURIComponent(cabang)}`, { method: "PATCH", headers: { ...headers, Prefer: "return=minimal" }, body: JSON.stringify({ status: "DISETUJUI", stok_sistem: sistem, selisih, diputuskan_oleh: s.username, diputuskan_at: (/* @__PURE__ */ new Date()).toISOString() }) });
    if (!u.ok) throw new Error(await u.text());
    const p = await db("stok_batch", `?cabang_id=eq.${encodeURIComponent(cabang)}&kode_obat=eq.${encodeURIComponent(so.kode_obat)}&kode_batch=eq.${encodeURIComponent(so.kode_batch)}`, { method: "PATCH", headers: { ...headers, ...ctxHdr(s, "PERSETUJUAN_SO", id, so.keterangan || "") }, body: JSON.stringify({ stok_real: fisik }) });
    if (!p.ok) throw new Error(await p.text());
    return { ID: id, Status: "DISETUJUI" };
  }
  if (name === "opname.tolak") {
    // Owner menolak usulan SO: stok tidak diubah, alasan disimpan untuk riwayat.
    const cabang = cabangSesi(s);
    const id = String(data.ID || "").trim();
    if (!id) throw new Error("ID SO wajib diisi.");
    const so = await one("stok_opname", `?id=eq.${encodeURIComponent(id)}&cabang_id=eq.${encodeURIComponent(cabang)}&select=id,status`);
    if (!so) throw new Error("Data SO tidak ditemukan pada cabang ini.");
    if (so.status !== "MENUNGGU") throw new Error("SO ini sudah diproses (status: " + String(so.status || "-") + ").");
    const u = await db("stok_opname", `?id=eq.${encodeURIComponent(id)}&cabang_id=eq.${encodeURIComponent(cabang)}`, { method: "PATCH", headers: { ...headers, Prefer: "return=minimal" }, body: JSON.stringify({ status: "DITOLAK", alasan_tolak: String(data.Alasan || "").trim() || null, diputuskan_oleh: s.username, diputuskan_at: (/* @__PURE__ */ new Date()).toISOString() }) });
    if (!u.ok) throw new Error(await u.text());
    return { ID: id, Status: "DITOLAK" };
  }
  if (name === "user.list") {
    const r = await db("app_users", `?cabang_id=eq.${encodeURIComponent(cabangSesi(s))}&select=username,nama,role,aktif,cabang_id,created_at&order=nama.asc&limit=200`);
    if (!r.ok) throw new Error(await r.text());
    return (await r.json()).map((x) => ({ Username: x.username, Nama: x.nama, Role: x.role, Aktif: x.aktif, Cabang_ID: x.cabang_id, Dibuat: x.created_at }));
  }
  if (name === "cabang.list") {
    const r = await db("master_cabang", `?select=kode_cabang,nama_cabang&order=kode_cabang.asc&limit=50`);
    if (!r.ok) throw new Error(await r.text());
    return await r.json();
  }
  if (name === "user.simpan") {
    // Owner bisa pilih cabang via form (field Cabang). Untuk role lain, pakai sesi.
    const cabang = s.role === "Owner" && data.Cabang ? String(data.Cabang).trim() : cabangSesi(s);
    const p = { username: String(data.Username || data.username || "").trim(), nama: data.Nama || data.nama, role: data.Role || data.role, aktif: data.Aktif || "YA", cabang_id: cabang };
    if (!p.username || !p.nama || !p.role) throw new Error("Username, nama, dan role wajib diisi.");
    if (!p.cabang_id) throw new Error("Cabang wajib dipilih untuk akun ini.");
    if (data.mode === "edit") {
      const target = await one("app_users", `?username=eq.${encodeURIComponent(p.username)}&select=username,cabang_id`);
      if (!target) throw new Error("User tidak ditemukan.");
      if (String(target.cabang_id || "") !== p.cabang_id) throw new Error("User ini bukan milik cabang yang dipilih.");
    }
    if (data.Password || data.password) p.password_hash = await sha256(data.Password || data.password);
    const r = await db("app_users", data.mode === "edit" ? `?username=eq.${encodeURIComponent(p.username)}` : "", { method: data.mode === "edit" ? "PATCH" : "POST", headers: { ...headers, Prefer: "return=minimal" }, body: JSON.stringify(p) });
    if (!r.ok) throw new Error(await r.text());
    return true;
  }
  if (name === "user.hapus") {
    const r = await db("app_users", `?username=eq.${encodeURIComponent(data.Username)}&cabang_id=eq.${encodeURIComponent(cabangSesi(s))}`, { method: "PATCH", body: JSON.stringify({ aktif: "TIDAK" }) });
    if (!r.ok) throw new Error(await r.text());
    return true;
  }
  if (name === "opname.pratinjauMassal") {
    // Ringkasan usulan MENUNGGU untuk tombol "Setujui semua tanpa selisih".
    // Stok sistem dihitung ULANG live saat ini; usulan dengan selisih tepat 0
    // masuk daftar `siap`, sisanya masuk `berselisih` untuk ditinjau manual.
    const cabang = cabangSesi(s), cab = encodeURIComponent(cabang);
    const tunggu = await semua("stok_opname", `?cabang_id=eq.${cab}&status=eq.MENUNGGU&select=*&order=diajukan_at.asc,id.asc`);
    const stokKini = {};
    const kodeTunggu = [...new Set(tunggu.map((x) => x.kode_obat).filter(Boolean))];
    if (kodeTunggu.length) {
      const batches = await semuaStokBatchKode(cab, kodeTunggu, "kode_obat,kode_batch,stok_real");
      for (const b of batches) stokKini[`${b.kode_obat}|${b.kode_batch}`] = Number(b.stok_real || 0);
    }
    const siap = [], berselisih = [];
    for (const x of tunggu) {
      const kunci = `${x.kode_obat}|${x.kode_batch}`;
      const sistem = Object.prototype.hasOwnProperty.call(stokKini, kunci) ? stokKini[kunci] : null;
      const fisik = Number(x.stok_fisik || 0);
      const selisih = sistem === null ? null : fisik - sistem;
      const info = { ID: x.id, Kode_Obat: x.kode_obat, Kode_Batch: x.kode_batch, Stok_Fisik: fisik, Petugas: x.petugas || "", Keterangan: x.keterangan || "" };
      if (selisih === 0) siap.push(info);
      else berselisih.push({ ...info, Stok_Sistem: sistem, Selisih: selisih });
    }
    return { total_menunggu: tunggu.length, siap, berselisih };
  }
  if (name === "opname.setujuiMassal") {
    // Setujui usulan tanpa selisih secara massal (khusus Owner). Tiap usulan
    // diverifikasi ULANG terhadap stok live: hanya selisih tepat 0 yang
    // disetujui; yang selisihnya bukan 0 (atau batchnya hilang) DILEWATI dan
    // tetap MENUNGGU supaya diputuskan manual oleh Owner.
    const cabang = cabangSesi(s), cab = encodeURIComponent(cabang);
    const ids = Array.isArray(data.IDs) ? data.IDs.map((x) => String(x || "").trim()).filter(Boolean) : [];
    if (!ids.length) throw new Error("Daftar ID usulan wajib diisi.");
    if (ids.length > 50) throw new Error("Maksimal 50 usulan per permintaan.");
    const diputuskanAt = (/* @__PURE__ */ new Date()).toISOString();
    let disetujui = 0;
    const dilewati = [];
    for (const id of ids) {
      const so = await one("stok_opname", `?id=eq.${encodeURIComponent(id)}&cabang_id=eq.${cab}&select=*`);
      if (!so) { dilewati.push({ ID: id, Alasan: "Usulan tidak ditemukan pada cabang ini." }); continue; }
      if (so.status !== "MENUNGGU") { dilewati.push({ ID: id, Alasan: "Usulan sudah diproses (status: " + String(so.status || "-") + ")." }); continue; }
      const b = await one("stok_batch", `?cabang_id=eq.${cab}&kode_obat=eq.${encodeURIComponent(so.kode_obat)}&kode_batch=eq.${encodeURIComponent(so.kode_batch)}&select=id_batch,stok_real`);
      if (!b) { dilewati.push({ ID: id, Alasan: "Batch stok tidak ditemukan pada cabang aktif." }); continue; }
      const sistem = Number(b.stok_real || 0), fisik = Number(so.stok_fisik), selisih = fisik - sistem;
      if (selisih !== 0) { dilewati.push({ ID: id, Alasan: "Ada selisih " + (selisih > 0 ? "+" : "") + selisih + " unit; perlu ditinjau manual." }); continue; }
      const u = await db("stok_opname", `?id=eq.${encodeURIComponent(id)}&cabang_id=eq.${cab}`, { method: "PATCH", headers: { ...headers, Prefer: "return=minimal" }, body: JSON.stringify({ status: "DISETUJUI", stok_sistem: sistem, selisih, diputuskan_oleh: s.username, diputuskan_at: diputuskanAt }) });
      if (!u.ok) throw new Error(await u.text());
      const p = await db("stok_batch", `?id_batch=eq.${encodeURIComponent(b.id_batch)}&cabang_id=eq.${cab}`, { method: "PATCH", headers: { ...headers, ...ctxHdr(s, "PERSETUJUAN_SO", id, so.keterangan || "") }, body: JSON.stringify({ stok_real: fisik }) });
      if (!p.ok) throw new Error(await p.text());
      disetujui++;
    }
    return { diproses: ids.length, disetujui, dilewati };
  }
  throw new Error(`Aksi ${name} belum diimplementasikan pada versi backend ini.`);
}
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return json({ ok: true });
  try {
    const body = await req.json();
    const fn = body.fn;
    const args = body.args || [];
    if (fn === "login") return json(await login(args[0], args[1], args[2]));
    if (fn === "logout") {
      await db("app_sessions", `?token=eq.${encodeURIComponent(args[0] || "")}`, { method: "DELETE" });
      return json({ ok: true });
    }
    if (fn === "pulihkanSesi" || fn === "menuSaya") {
      const s2 = await session(args[0]);
      if (!s2) return json({ ok: false, error: "Sesi berakhir. Silakan login kembali.", code: "NO_SESSION" });
      return json({ ok: true, data: fn === "menuSaya" ? menuSaya(s2) : { token: args[0], user: { username: s2.username, nama: s2.nama, role: s2.role, cabang_id: cabangSesi(s2), login_at: s2.login_at, shift: s2.shift } } });
    }
    if (fn !== "api") return json({ ok: false, error: `Fungsi tidak dikenal: ${fn}` }, 400);
    const [name, data, token] = args;
    const s = await session(token);
    if (!s) return json({ ok: false, error: "Sesi berakhir. Silakan login kembali.", code: "NO_SESSION" });
    if (!PERM[name] || !PERM[name].includes(s.role)) return json({ ok: false, error: `Akses ditolak untuk role ${s.role}.`, code: "DENIED" });
    return json({ ok: true, data: await action(name, data || {}, s) });
  } catch (e) {
    return json({ ok: false, error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
