/**
 * API Katalog Bersama - PT. Wira Hutama Multindo & CV. Prakarsa Tekindo
 * Pasang di Google Sheet master: Extensions > Apps Script > tempel file ini.
 * Deploy > New deployment > Web app > Execute as: Me, Who has access: Anyone.
 * Lihat API_HANDOFF.md untuk kontrak lengkap.
 */
var SH = {produk:'Produk', include:'Include', perusahaan:'Perusahaan', diskon:'Diskon', promo:'Promo', aplikasi:'Aplikasi', log:'Log Foto'};
var SESSION_SEC = 6 * 3600;
var MAX_PHOTO_BYTES = 3 * 1024 * 1024;
var CO = ['whm', 'prakarsa'];
/* Apps Script tidak sanggup mengirim balasan ratusan KB sekaligus (muncul error
   "Maaf, saat ini tidak dapat membuka file"), jadi data dikirim per halaman kecil. */
var PER_P = 120;   // produk per halaman
var PER_I = 220;   // item include per halaman

/* ============ pintu masuk ============ */
function doGet(e) {
  try {
    var p = e.parameter || {}, a = p.action || 'meta', c = coOf(p.c);
    if (a === 'ping') return out({ok: true, time: new Date().toISOString()}, p);
    if (a === 'version') return out({ok: true, version: version()}, p);
    if (a === 'meta') return out(meta(c, p), p);
    if (a === 'products') return out(page('products', c, p, null, adminSesi(p)), p);
    if (a === 'includes') return out(page('includes', c, p, showPrices(c, p)), p);
    if (a === 'catalog' || a === 'quote_catalog')
      return out({ok: false, error: 'Endpoint ini sudah diganti. Pakai action=meta, products, includes (lihat API_HANDOFF.md).'}, p);
    return out({ok: false, error: 'action tidak dikenal'}, p);
  } catch (err) { return out({ok: false, error: 'server: ' + err.message}); }
}

function doPost(e) {
  try {
    var b = JSON.parse(e.postData.contents), a = b.action, c = coOf(b.c);
    /* Data katalog juga dilayani lewat POST. Sebagian browser gagal memanggil
       Apps Script dengan GET (Failed to fetch), sedangkan POST selalu lolos. */
    if (a === 'meta') return out(meta(c, b));
    if (a === 'products') return out(page('products', c, b, null, adminSesi(b)));
    if (a === 'includes') return out(page('includes', c, b, showPrices(c, b)));
    if (a === 'ping') return out({ok: true, time: new Date().toISOString()});
    if (a === 'login') return out(login(b));
    var s = session(b.token);
    if (!s) return out({ok: false, error: 'sesi'});
    if (a === 'upload_photo') return out(uploadPhoto(s, b));
    if (a === 'set_discount') return out(setDiscount(s, b));
    if (a === 'set_show_include') return out(setShowInclude(s, b));
    if (a === 'set_hpp') return out(setHpp(s, b));
    if (a === 'logout') { CacheService.getScriptCache().remove('ses_' + b.token); return out({ok: true}); }
    return out({ok: false, error: 'action tidak dikenal'});
  } catch (err) { return out({ok: false, error: 'server: ' + err.message}); }
}

/* Balasan JSON biasa, atau JSONP bila ada parameter callback.
   JSONP dipakai web katalog karena tidak terkena aturan CORS dan tidak diblokir browser. */
function out(o, p) {
  var s = JSON.stringify(o), cb = p && p.callback ? String(p.callback) : '';
  if (cb && /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(cb))
    return ContentService.createTextOutput(cb + '(' + s + ');').setMimeType(ContentService.MimeType.JAVASCRIPT);
  return ContentService.createTextOutput(s).setMimeType(ContentService.MimeType.JSON);
}
function coOf(c) { c = String(c || '').toLowerCase(); return CO.indexOf(c) >= 0 ? c : 'whm'; }

/* ============ utilitas sheet ============ */
function sheet(n) { var s = SpreadsheetApp.getActive().getSheetByName(n); if (!s) throw new Error('Tab tidak ada: ' + n); return s; }
function table(n) {
  var s = sheet(n), v = s.getDataRange().getValues(); if (!v.length) return {head: [], rows: []};
  var h = v.shift().map(String);
  return {head: h, rows: v.filter(function (r) { return r.some(function (c) { return c !== ''; }); }).map(function (r) {
    var o = {}; h.forEach(function (k, i) { o[k] = r[i]; }); return o; })};
}
function col(n, name) { var h = sheet(n).getRange(1, 1, 1, sheet(n).getLastColumn()).getValues()[0]; var i = h.indexOf(name); if (i < 0) throw new Error('Kolom tidak ada: ' + name); return i + 1; }
function num(v) {
  if (typeof v === 'number') return v; var s = String(v == null ? '' : v).replace(/rp/i, '').replace(/\s/g, ''); if (!s) return null;
  if (/^\d{1,3}(,\d{3})+$/.test(s)) s = s.replace(/,/g, '');
  else if (s.indexOf(',') >= 0) s = s.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
  var f = parseFloat(s); return isNaN(f) ? null : f;
}
function ymd(v) { if (!v) return ''; if (v instanceof Date) return Utilities.formatDate(v, 'Asia/Jakarta', 'yyyy-MM-dd'); return String(v).slice(0, 10); }
function yes(v) { return /^(ya|yes|true|1)$/i.test(String(v).trim()); }
function sha(s) { return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, s, Utilities.Charset.UTF_8).map(function (b) { return ('0' + (b & 255).toString(16)).slice(-2); }).join(''); }
function salt() { return Utilities.getUuid().replace(/-/g, ''); }

/* ============ versi + cache bertingkat (batas 100 KB per kunci) ============ */
function version() { return PropertiesService.getScriptProperties().getProperty('VERSION') || '0'; }
function bump() { PropertiesService.getScriptProperties().setProperty('VERSION', Utilities.formatDate(new Date(), 'Asia/Jakarta', "yyyy-MM-dd'T'HH:mm:ss")); }
function onEdit() { bump(); }  // sunting manual di Sheet => versi baru. Sunting skrip memanggil bump() sendiri.
function cacheGet(k) { try { return CacheService.getScriptCache().get(k); } catch (e) { return null; } }
function cachePut(k, s) { try { if (s.length < 95000) CacheService.getScriptCache().put(k, s, 600); } catch (e) {} }
/* buang field kosong supaya balasan jauh lebih ringan */
function tidy(o) {
  var r = {}, k, v;
  for (k in o) { v = o[k];
    if (v === '' || v === null || v === undefined) continue;
    if (typeof v === 'object' && !Array.isArray(v) && !Object.keys(v).length) continue;
    r[k] = v; }
  return r;
}

/* ============ pembentukan data ============ */
function companies() {
  var m = {}; table(SH.perusahaan).rows.forEach(function (r) { m[String(r['Kode']).toLowerCase()] = r; }); return m;
}
function discounts(co) {
  var m = {};
  table(SH.diskon).rows.forEach(function (r) {
    if (String(r['Perusahaan']).toLowerCase() !== co) return;
    var p = num(r['Persen']); if (p > 0) m[r['ID Produk']] = {p: p, s: ymd(r['Mulai']), e: ymd(r['Selesai'])};
  }); return m;
}
/** Kolom Milik memisahkan barang: bersama (atau kosong) tampil di dua perusahaan,
    whm atau prakarsa hanya tampil di katalog perusahaan itu. */
function milikCocok(r, co) {
  var m = String(r['Milik'] || '').toLowerCase().trim();
  return !m || m === 'bersama' || m === 'semua' || m === co;
}
/** HPP tidak pernah ikut ke katalog publik: hanya permintaan yang membawa token
    direktur yang sah (adminSesi) yang mendapatkannya. */
function adminSesi(p) { return !!(p && p.token && session(p.token)); }
function baseProducts(co, withHpp) {
  var dm = discounts(co);
  return table(SH.produk).rows.filter(function (r) {
    return String(r['Status']) !== 'Nonaktif' && milikCocok(r, co);
  }).map(function (r) {
    var o = {id: r['ID'], kode: r['Kode Prakarsa'], whm: r['Kode WHM'], nama: r['Nama Produk'], tampil: r['Nama Tampil'] || r['Nama Produk'], kat: r['Kategori'], sub: r['Sub Kategori'],
      varian: r['Varian / Ukuran'], std: r['Standar'], spec: r['Spesifikasi'], qty: num(r['Qty']) || 1, sat: r['Satuan'], harga: num(r['Harga Satuan (Rp)']),
      tipe: r['Tipe'], slug: r['Slug'], nI: num(r['Jumlah Item Include']) || 0, foto: r['Foto ID'] || r['URL Gambar'] || '', d: {}};
    if (withHpp) o.hpp = num(r['HPP (Rp)']);
    if (o.nama === o.tampil) o.nama = '';
    if (dm[o.id]) o.d[co] = dm[o.id];
    return tidy(o);
  });
}
/** Hanya item milik produk yang memang tampil di perusahaan itu. */
function includes(co, withPrice) {
  var boleh = {};
  baseProducts(co).forEach(function (p) { boleh[p.id] = 1; });
  return table(SH.include).rows.filter(function (r) { return boleh[r['ID Produk']]; }).map(function (r) {
    // sebagian baris mengisi nama item di kolom Nama Produk, jadi dipakai sebagai cadangan
    return tidy({pid: r['ID Produk'], grup: r['Grup'], kode: r['Kode Item'] || r['Kode Produk'],
      nama: r['Nama Item'] || r['Nama Produk'], spec: r['Spesifikasi'],
      qty: num(r['Qty']) || 1, sat: r['Satuan'], harga: withPrice ? num(r['Harga Satuan (Rp)']) : null, ket: r['Keterangan']});
  });
}
function promos(co) {
  return table(SH.promo).rows.filter(function (r) { var c = String(r['Perusahaan']).toLowerCase(); return yes(r['Aktif']) && (c === 'semua' || c === 'all' || c === co); })
    .map(function (r) { return {judul: r['Judul'], teks: r['Teks'], label: r['Label Tombol'], img: r['Gambar'] || '',
      s: ymd(r['Mulai']), e: ymd(r['Selesai']), co: 'all', aktif: true}; });
}
function companyInfo(co) {
  var r = companies()[co] || {}, o = {}; o[co] = {nama: r['Nama Perusahaan'], wa: String(r['WhatsApp'] || '').replace(/\D/g, ''), showInc: yes(r['Tampil Harga Include'])}; return o;
}

/* ============ katalog publik, dikirim per halaman ============
   meta     -> versi, perusahaan, promo, jumlah data, besar halaman
   products -> ?page=0,1,2...
   includes -> ?page=0,1,2...  (harga item hanya bila diizinkan)              */
function meta(co, p) {
  var key = 'meta_' + co + '_' + version(), hit = cacheGet(key), base;
  if (hit) base = JSON.parse(hit);
  else {
    base = {companies: companyInfo(co), promos: promos(co),
      n: {p: baseProducts(co).length, i: includes(co, false).length}, per: {p: PER_P, i: PER_I}};
    cachePut(key, JSON.stringify(base));
  }
  base.ok = true; base.version = version(); base.showInc = showPrices(co, p);
  base.hppAda = adminSesi(p);   // web memakai ini untuk memunculkan kolom HPP
  return base;
}
function page(what, co, p, withPrice, adm) {
  var n = Math.max(0, parseInt(p.page, 10) || 0), per = what === 'products' ? PER_P : PER_I;
  // 'a' / 'u' di kunci cache memisahkan simpanan direktur dari simpanan publik,
  // supaya balasan ber-HPP tidak pernah terkirim ke pengunjung biasa
  var key = what + '_' + co + '_' + n + '_' + (withPrice ? 1 : 0) + '_' + (adm ? 'a' : 'u') + '_' + version(), hit = cacheGet(key);
  if (hit) return JSON.parse(hit);
  var all = what === 'products' ? baseProducts(co, adm) : includes(co, withPrice), s = n * per;
  var res = {ok: true, version: version(), page: n, items: all.slice(s, s + per), more: s + per < all.length};
  cachePut(key, JSON.stringify(res)); return res;
}
/* Harga item include dikirim hanya untuk: direktur yang sedang masuk,
   aplikasi penawaran dengan key sah, atau bila perusahaan menyalakannya untuk customer. */
function showPrices(co, p) {
  if (p.token && session(p.token)) return true;
  if (p.app && p.key && appOk(p.app, p.key)) return true;
  return companyInfo(co)[co].showInc === true;
}
function appOk(app, key) {
  var ok = false;
  table(SH.aplikasi).rows.forEach(function (r) {
    if (String(r['Nama Aplikasi']) === String(app) && yes(r['Aktif']) && sha(r['Salt'] + key) === r['Key Hash'] && yes(r['Tampil Harga Item'])) ok = true;
  });
  return ok;
}

/* ============ login direktur ============ */
function login(b) {
  var co = coOf(b.company), name = String(b.director || '').trim().toLowerCase(), pin = String(b.pin || '');
  if (!name || !pin) return {ok: false, error: 'Lengkapi nama dan PIN'};
  var c = CacheService.getScriptCache(), rk = 'try_' + co + '_' + name, tries = +(c.get(rk) || 0);
  if (tries >= 5) return {ok: false, error: 'Terlalu banyak percobaan. Coba lagi 10 menit lagi.'};
  var r = companies()[co], ok = false;
  if (r && String(r['Status']) === 'Aktif' && r['PIN Hash'] && String(r['Nama Direktur']).trim().toLowerCase() === name) ok = sha(r['Salt'] + pin) === r['PIN Hash'];
  if (!ok) { c.put(rk, String(tries + 1), 600); return {ok: false, error: 'Nama atau PIN tidak cocok'}; }
  c.remove(rk);
  var token = Utilities.getUuid() + sha(String(Math.random())).slice(0, 16);
  c.put('ses_' + token, JSON.stringify({co: co, director: r['Nama Direktur']}), SESSION_SEC);
  return {ok: true, token: token, company: co, director: r['Nama Direktur']};
}
function session(t) { if (!t) return null; var v = CacheService.getScriptCache().get('ses_' + t); return v ? JSON.parse(v) : null; }

/* ============ tindakan direktur ============ */
function uploadPhoto(s, b) {
  var pid = String(b.productId || ''), mime = String(b.mime || '');
  if (!/^image\/(jpeg|png|webp)$/.test(mime)) return {ok: false, error: 'Format foto harus JPG, PNG, atau WebP'};
  var bytes = Utilities.base64Decode(String(b.data || '')); if (!bytes.length || bytes.length > MAX_PHOTO_BYTES) return {ok: false, error: 'Ukuran foto maksimal 3 MB'};
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    var rows = sheet(SH.produk).getDataRange().getValues(), h = rows[0], ci = h.indexOf('ID'), cf = h.indexOf('Foto ID'), at = -1;
    for (var i = 1; i < rows.length; i++) if (rows[i][ci] === pid) { at = i + 1; break; }
    if (at < 0) return {ok: false, error: 'Produk tidak ditemukan'};
    var ext = mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpg';
    var f = photoFolder().createFile(Utilities.newBlob(bytes, mime, pid + '_' + Date.now() + '.' + ext));
    f.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
    sheet(SH.produk).getRange(at, cf + 1).setValue(f.getId());
    sheet(SH.log).appendRow([new Date(), s.co, pid, f.getId(), f.getName()]);
    bump(); return {ok: true, fotoId: f.getId()};
  } finally { lock.releaseLock(); }
}
function photoFolder() {
  var p = PropertiesService.getScriptProperties(), id = p.getProperty('PHOTO_FOLDER');
  if (id) { try { return DriveApp.getFolderById(id); } catch (e) {} }
  var f = DriveApp.createFolder('Foto Katalog (jangan dihapus)'); p.setProperty('PHOTO_FOLDER', f.getId()); return f;
}
/** HPP disimpan ke kolom 'HPP (Rp)' di tab Produk. Hanya direktur yang sudah masuk,
    dan hanya untuk produk yang memang tampil di perusahaannya. */
function setHpp(s, b) {
  var pid = String(b.productId || ''), v = String(b.hpp == null ? '' : b.hpp).trim();
  var n = v === '' ? '' : num(v);
  if (v !== '' && (n === null || n < 0)) return {ok: false, error: 'HPP harus angka'};
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    pastikanKolomHpp();
    var sh = sheet(SH.produk), val = sh.getDataRange().getValues(), h = val[0].map(String);
    var ci = h.indexOf('ID'), ch = h.indexOf('HPP (Rp)');
    for (var i = 1; i < val.length; i++) {
      if (String(val[i][ci]) !== pid) continue;
      var baris = {}; h.forEach(function (k, j) { baris[k] = val[i][j]; });
      if (!milikCocok(baris, s.co)) return {ok: false, error: 'Produk ini bukan milik perusahaan Anda'};
      sh.getRange(i + 1, ch + 1).setValue(n === '' ? '' : n);
      bump(); return {ok: true, hpp: n === '' ? null : n};
    }
    return {ok: false, error: 'Produk tidak ditemukan'};
  } finally { lock.releaseLock(); }
}
function pastikanKolomHpp() {
  var sh = sheet(SH.produk), n = sh.getLastColumn(), h = sh.getRange(1, 1, 1, n).getValues()[0].map(String);
  if (h.indexOf('HPP (Rp)') >= 0) return false;
  sh.getRange(1, n + 1).setValue('HPP (Rp)'); return true;
}
function setDiscount(s, b) {
  var pid = String(b.productId || ''), pct = Number(b.pct), st = String(b.start || ''), en = String(b.end || '');
  if (isNaN(pct) || pct < 0 || pct > 90) return {ok: false, error: 'Diskon 0 sampai 90 persen'};
  if (st && en && en < st) return {ok: false, error: 'Tanggal akhir sebelum tanggal mulai'};
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    ensureDiscountCols();
    var sh = sheet(SH.diskon), v = sh.getDataRange().getValues(), h = v[0], at = -1;
    for (var i = 1; i < v.length; i++) if (String(v[i][0]).toLowerCase() === s.co && v[i][1] === pid) { at = i + 1; break; }
    var row = [s.co, pid, pct, new Date(), st, en];
    if (pct === 0) { if (at > 0) sh.deleteRow(at); }
    else if (at > 0) sh.getRange(at, 1, 1, 6).setValues([row]); else sh.appendRow(row);
    bump(); return {ok: true};
  } finally { lock.releaseLock(); }
}
function ensureDiscountCols() {
  var sh = sheet(SH.diskon); if (sh.getRange(1, 5).getValue() !== 'Mulai') sh.getRange(1, 5, 1, 2).setValues([['Mulai', 'Selesai']]);
}
function setShowInclude(s, b) {
  var sh = sheet(SH.perusahaan), v = sh.getDataRange().getValues(), h = v[0], ck = h.indexOf('Kode'), cs = h.indexOf('Tampil Harga Include');
  for (var i = 1; i < v.length; i++) if (String(v[i][ck]).toLowerCase() === s.co) { sh.getRange(i + 1, cs + 1).setValue(b.value ? 'Ya' : 'Tidak'); bump(); return {ok: true}; }
  return {ok: false, error: 'Perusahaan tidak ditemukan'};
}

/* ============ menu Sheet (untuk Anda, bukan untuk publik) ============ */
function onOpen() {
  SpreadsheetApp.getUi().createMenu('Katalog')
    .addItem('Atur PIN direktur...', 'menuPin')
    .addItem('Buat key aplikasi penawaran...', 'menuKey')
    .addItem('Siapkan kolom & folder foto', 'menuSetup')
    .addItem('Buka akses foto di Drive', 'menuFotoPublik')
    .addItem('Segarkan data web sekarang', 'bump').addToUi();
}
function menuSetup() {
  ensureDiscountCols(); pastikanKolomHpp(); photoFolder(); bump();
  SpreadsheetApp.getUi().alert('Siap. Kolom HPP (Rp) dan folder foto sudah ada.');
}
/** Foto yang masuk ke Drive dari luar web katalog masih privat, jadi katalog tidak bisa
    menampilkannya. Sekali jalan: foldernya dicatat sebagai folder resmi, lalu semua
    berkas di dalamnya dibuat bisa dilihat siapa saja yang memegang tautannya. */
function menuFotoPublik() {
  var ui = SpreadsheetApp.getUi(), f = folderFotoAda();
  if (!f) { ui.alert('Folder "Foto Katalog (jangan dihapus)" belum ada di Drive.'); return; }
  PropertiesService.getScriptProperties().setProperty('PHOTO_FOLDER', f.getId());
  var it = f.getFiles(), ubah = 0, lewat = 0, gagal = 0;
  while (it.hasNext()) {
    var x = it.next();
    try {
      if (x.getSharingAccess() === DriveApp.Access.ANYONE_WITH_LINK) { lewat++; continue; }
      x.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW); ubah++;
    } catch (e) { gagal++; }
  }
  bump();
  ui.alert('Folder: ' + f.getName() + '\n\n' + ubah + ' foto baru dibuka, ' + lewat
    + ' memang sudah terbuka' + (gagal ? ', ' + gagal + ' gagal' : '') + '.');
}
function folderFotoAda() {
  var id = PropertiesService.getScriptProperties().getProperty('PHOTO_FOLDER');
  if (id) { try { return DriveApp.getFolderById(id); } catch (e) {} }
  var it = DriveApp.getFoldersByName('Foto Katalog (jangan dihapus)');
  return it.hasNext() ? it.next() : null;
}
function menuPin() {
  var ui = SpreadsheetApp.getUi();
  var c = ui.prompt('Kode perusahaan (whm atau prakarsa)'); if (c.getSelectedButton() !== ui.Button.OK) return;
  var n = ui.prompt('Nama direktur (dipakai saat login)'); if (n.getSelectedButton() !== ui.Button.OK) return;
  var p = ui.prompt('PIN baru (minimal 6 angka)'); if (p.getSelectedButton() !== ui.Button.OK) return;
  var pin = p.getResponseText().trim(); if (!/^\d{6,}$/.test(pin)) { ui.alert('PIN minimal 6 angka.'); return; }
  var sh = sheet(SH.perusahaan), v = sh.getDataRange().getValues(), h = v[0];
  for (var i = 1; i < v.length; i++) if (String(v[i][0]).toLowerCase() === c.getResponseText().trim().toLowerCase()) {
    var s = salt(); sh.getRange(i + 1, h.indexOf('Nama Direktur') + 1).setValue(n.getResponseText().trim());
    sh.getRange(i + 1, h.indexOf('Salt') + 1).setValue(s); sh.getRange(i + 1, h.indexOf('PIN Hash') + 1).setValue(sha(s + pin));
    ui.alert('PIN tersimpan (terenkripsi). PIN asli tidak disimpan di Sheet.'); return;
  }
  ui.alert('Kode perusahaan tidak ditemukan.');
}
function menuKey() {
  var ui = SpreadsheetApp.getUi(), a = ui.prompt('Nama aplikasi penawaran (contoh: penawaran-whm)'); if (a.getSelectedButton() !== ui.Button.OK) return;
  var key = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, ''), s = salt();
  sheet(SH.aplikasi).appendRow([a.getResponseText().trim(), sha(s + key), s, 'semua', 'Ya', 'Ya']);
  ui.alert('KEY (catat sekarang, tidak bisa ditampilkan lagi):\n\n' + key + '\n\nSimpan di environment variable Netlify aplikasi penawaran, jangan di kode browser.');
}
