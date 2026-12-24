-- Log audit perubahan stok dan master barang (keputusan pemilik 24 Des 2026).
--
-- Latar belakang (lihat laporan audit stok 24 Des 2026):
--   Perubahan stok lewat form "Tambah/Ubah batch" (stok.simpanBatch) dan
--   perubahan harga/barang lewat "Master Barang" (barang.simpan) tidak punya
--   jejak siapa, kapan, dan berapa nilainya sebelum/sesudahnya. activity_log
--   kosong dan stok_batch tidak punya trigger.
--
-- Isi migrasi (HANYA MENAMBAH; tidak mengubah/menghapus data yang ada):
--   1. Tabel public.log_audit (append-only) berisi satu baris per perubahan
--      baris stok_batch atau master_barang: nilai lama & baru tiap kolom yang
--      berubah (jsonb "perubahan"), pelaku (oleh), jalur (sumber), referensi
--      (ref: ID SO / no faktur), alasan (keterangan), cabang, waktu.
--   2. Fungsi trigger public.catat_log_audit() + trigger AFTER INSERT/UPDATE/
--      DELETE pada public.stok_batch dan public.master_barang. Karena di level
--      database, SEMUA jalur ikut tercatat: POS, pembelian, edit/batal faktur,
--      retur, markup harga, Stok Opname, persetujuan SO, form batch, dan
--      perubahan langsung lewat SQL Editor (oleh NULL, sumber LANGSUNG_DB).
--   3. Pelaku dibaca dari header request yang ditempelkan Edge Function api:
--        x-famitra-user    base64(username sesi)
--        x-famitra-sumber  jalur singkat, mis. PENJUALAN / PEMBELIAN / FORM_BATCH
--        x-famitra-ref     base64(referensi: ID SO / no faktur / no nota)
--        x-famitra-alasan  base64(alasan/keterangan)
--      Nilai yang tidak ada / rusak diabaikan (sumber LANGSUNG_DB).
--   4. Keamanan: RLS aktif; hanya service_role yang boleh SELECT/INSERT;
--      anon/authenticated dicabut semua akses (data log tidak publik).
--
-- Keselamatan data live:
--   - Tidak ada UPDATE/DELETE/ALTER pada tabel lama; tidak ada backfill.
--   - Seluruh isi trigger dibungkus EXCEPTION WHEN OTHERS + RAISE WARNING:
--     kegagalan mencatat log TIDAK PERNAH menggagalkan penjualan, pembelian,
--     atau perubahan stok/barang yang sedang berjalan.
--   - UPDATE yang hanya mengubah updated_at (mis. hitung ulang modal) tidak
--     dicatat supaya log tidak penuh noise.
--   - CREATE TRIGGER meminta kunci SHARE ROW EXCLUSIVE pada stok_batch dan
--     master_barang sesaat (menunggu transaksi yang sedang berjalan, biasanya
--     milidetik), lalu langsung lepas lagi.
--   - Log mulai berlaku SETELAH migrasi dijalankan; perubahan sebelum tanggal
--     ini tidak bisa direkonstruksi.
--
-- Verifikasi setelah diterapkan (read-only):
--   select tgname, tgrelid::regclass as tabel
--     from pg_trigger
--    where tgname in ('trg_log_audit_stok_batch','trg_log_audit_master_barang');
--   -> 2 baris (stok_batch, master_barang).
--   select count(*) from public.log_audit;  -> 0 (belum ada aktivitas baru).
--   select has_table_privilege('anon','public.log_audit','SELECT');  -> false
--
-- Rollback (tidak menyentuh data stok/barang sama sekali):
--   drop trigger if exists trg_log_audit_stok_batch on public.stok_batch;
--   drop trigger if exists trg_log_audit_master_barang on public.master_barang;
--   drop function if exists public.catat_log_audit();
--   drop table if exists public.log_audit;

create table if not exists public.log_audit (
  id bigint generated always as identity primary key,
  waktu timestamptz not null default now(),
  cabang_id text not null,
  oleh text,
  sumber text not null default 'LANGSUNG_DB',
  ref text,
  tabel text not null check (tabel in ('stok_batch', 'master_barang')),
  aksi text not null check (aksi in ('TAMBAH', 'UBAH', 'HAPUS')),
  kode_obat text,
  kode_batch text,
  id_batch text,
  keterangan text,
  perubahan jsonb not null default '{}'::jsonb
);

create index if not exists log_audit_cabang_waktu_idx
  on public.log_audit (cabang_id, waktu desc, id desc);
create index if not exists log_audit_cabang_kode_idx
  on public.log_audit (cabang_id, kode_obat, waktu desc);

alter table public.log_audit enable row level security;
drop policy if exists log_audit_service_role on public.log_audit;
create policy log_audit_service_role on public.log_audit
  for all to service_role using (true) with check (true);
revoke all on public.log_audit from public, anon, authenticated;
grant select, insert on public.log_audit to service_role;
grant usage, select on sequence public.log_audit_id_seq to service_role;

create or replace function public.catat_log_audit()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_h jsonb := '{}'::jsonb;
  v_teks text;
  v_oleh text; v_sumber text := 'LANGSUNG_DB'; v_ref text; v_ket text;
  v_kolom text[]; v_k text; v_ubah jsonb := '{}'::jsonb;
  v_baris jsonb; v_lama jsonb; v_baru jsonb;
  v_aksi text; v_cab text; v_kode text; v_batch text; v_id text;
begin
  -- 1) Identitas pelaku dari header request (kalau ada & valid).
  begin
    v_teks := coalesce(nullif(current_setting('request.headers', true), ''), '{}');
    v_h := v_teks::jsonb;
    v_oleh := nullif(btrim(convert_from(decode(coalesce(v_h->>'x-famitra-user', ''), 'base64'), 'UTF8')), '');
    v_sumber := coalesce(nullif(btrim(v_h->>'x-famitra-sumber'), ''), 'LANGSUNG_DB');
    v_ref := nullif(btrim(convert_from(decode(coalesce(v_h->>'x-famitra-ref', ''), 'base64'), 'UTF8')), '');
    v_ket := nullif(btrim(convert_from(decode(coalesce(v_h->>'x-famitra-alasan', ''), 'base64'), 'UTF8')), '');
  exception when others then
    v_oleh := null; v_sumber := 'LANGSUNG_DB'; v_ref := null; v_ket := null;
  end;

  -- 2) Kolom yang dipantau per tabel.
  begin
    if tg_table_name = 'stok_batch' then
      v_kolom := array['kode_obat', 'kode_batch', 'expired_date', 'stok_real', 'harga_modal_batch'];
    else
      v_kolom := array['nama_obat', 'kategori', 'golongan', 'satuan', 'barcode', 'stok_min',
                       'harga_modal', 'harga_jual_umum', 'harga_khusus', 'harga_jual_mutasi',
                       'ppn', 'aktif'];
    end if;

    if tg_op = 'INSERT' then
      v_aksi := 'TAMBAH';
      v_baris := to_jsonb(new);
      foreach v_k in array v_kolom loop
        v_ubah := v_ubah || jsonb_build_object(v_k, jsonb_build_object('lama', null, 'baru', v_baris->v_k));
      end loop;
      v_cab := new.cabang_id; v_kode := new.kode_obat;
      if tg_table_name = 'stok_batch' then v_batch := new.kode_batch; v_id := new.id_batch; end if;
    elsif tg_op = 'UPDATE' then
      v_aksi := 'UBAH';
      v_lama := to_jsonb(old);
      v_baru := to_jsonb(new);
      foreach v_k in array v_kolom loop
        if (v_lama->v_k) is distinct from (v_baru->v_k) then
          v_ubah := v_ubah || jsonb_build_object(v_k, jsonb_build_object('lama', v_lama->v_k, 'baru', v_baru->v_k));
        end if;
      end loop;
      -- Tidak ada kolom terpantau yang berubah (mis. hanya updated_at): lewati.
      if v_ubah = '{}'::jsonb then return null; end if;
      v_cab := new.cabang_id; v_kode := new.kode_obat;
      if tg_table_name = 'stok_batch' then v_batch := new.kode_batch; v_id := new.id_batch; end if;
    else
      v_aksi := 'HAPUS';
      v_baris := to_jsonb(old);
      foreach v_k in array v_kolom loop
        v_ubah := v_ubah || jsonb_build_object(v_k, jsonb_build_object('lama', v_baris->v_k, 'baru', null));
      end loop;
      v_cab := old.cabang_id; v_kode := old.kode_obat;
      if tg_table_name = 'stok_batch' then v_batch := old.kode_batch; v_id := old.id_batch; end if;
    end if;

    insert into public.log_audit
      (cabang_id, oleh, sumber, ref, tabel, aksi, kode_obat, kode_batch, id_batch, keterangan, perubahan)
    values
      (coalesce(v_cab, ''), v_oleh, v_sumber, v_ref, tg_table_name, v_aksi,
       v_kode, v_batch, v_id, v_ket, v_ubah);
  exception when others then
    -- Log audit tidak boleh menggagalkan transaksi bisnis yang sedang berjalan.
    raise warning 'catat_log_audit: %', sqlerrm;
    return null;
  end;
  return null;
end;
$function$;

revoke all on function public.catat_log_audit() from public, anon, authenticated;

drop trigger if exists trg_log_audit_stok_batch on public.stok_batch;
create trigger trg_log_audit_stok_batch
  after insert or update or delete on public.stok_batch
  for each row execute function public.catat_log_audit();

drop trigger if exists trg_log_audit_master_barang on public.master_barang;
create trigger trg_log_audit_master_barang
  after insert or update or delete on public.master_barang
  for each row execute function public.catat_log_audit();
