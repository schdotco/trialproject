/* =========================================================
   INPUT CKG ANTAPANI - DEWASA & LANSIA
   Versi 2.0 (struktur sama dengan versi sebelumnya)
   Dimuat oleh CKG Launcher lewat eval(), jadi GM_* tersedia.
========================================================= */
(function (GM_xmlhttpRequest) {
'use strict';
    const request = typeof GM_xmlhttpRequest !== "undefined" ? GM_xmlhttpRequest : null;

/* =========================================================
   PENYIMPANAN (GM_* dengan fallback localStorage)
========================================================= */
const Store = {
    get(key) {
        try { if (typeof GM_getValue !== 'undefined') return GM_getValue(key); } catch (e) { }
        try { return localStorage.getItem(key); } catch (e) { return null; }
    },
    set(key, value) {
        try { if (typeof GM_setValue !== 'undefined') { GM_setValue(key, value); return; } } catch (e) { }
        try { localStorage.setItem(key, value); } catch (e) { }
    },
    del(key) {
        try { if (typeof GM_deleteValue !== 'undefined') { GM_deleteValue(key); return; } } catch (e) { }
        try { localStorage.removeItem(key); } catch (e) { }
    }
};

/* =========================================================
   [EXPERT FEATURE] 1. SISTEM TELEMETRI & ERROR LOGGING
========================================================= */
const ERROR_LOG_LAST = {};
const ERROR_LOG_INTERVAL = 60 * 1000; // error yang sama dikirim maksimal 1x per menit

function getDeviceId() {
    return Store.get("CKG_DEVICE_ID") || "Unknown_Device";
}

function sendBotErrorLog(context, errorMessage) {
    try {
        const message = String((errorMessage && errorMessage.message) || errorMessage);
        const key = context + '|' + message.slice(0, 80);
        const now = Date.now();
        if (ERROR_LOG_LAST[key] && now - ERROR_LOG_LAST[key] < ERROR_LOG_INTERVAL) return;
        ERROR_LOG_LAST[key] = now;

        const payload = {
            fields: {
                timestamp: { stringValue: new Date().toISOString() },
                device: { stringValue: String(getDeviceId()) },
                module: { stringValue: "INPUT_DEWASA_BOT_SMART" },
                context: { stringValue: context },
                message: { stringValue: message }
            }
        };
        if (request) {
            request({
                method: "POST",
                url: "https://firestore.googleapis.com/v1/projects/jadwal-daily-pkm-padasuka/databases/(default)/documents/Customer/Antapani/error_logs",
                headers: { "Content-Type": "application/json" },
                data: JSON.stringify(payload)
            });
        }
    } catch (e) { /* Fallback diam agar tidak mengganggu UI */ }
}

/* =========================================================
   [EXPERT FEATURE] 2. TOAST NOTIFICATION (NON-BLOCKING UI)
========================================================= */
function showToast(message, type = 'info') {
    if (!document.body) return;
    const toastId = 'ckg-toast-container';
    let container = document.getElementById(toastId);
    if (!container) {
        container = document.createElement('div');
        container.id = toastId;
        container.style = "position:fixed; top:20px; right:20px; z-index:999999; display:flex; flex-direction:column; gap:10px; pointer-events:none;";
        document.body.appendChild(container);
    }

    const toast = document.createElement('div');
    const bgColors = { info: '#3b82f6', success: '#10b981', error: '#ef4444', warning: '#f59e0b' };
    toast.style = `background:${bgColors[type] || bgColors.info}; color:#fff; padding:12px 20px; border-radius:8px; box-shadow:0 4px 15px rgba(0,0,0,0.3); font-family:sans-serif; font-size:14px; font-weight:bold; opacity:0; transform:translateX(50px); transition:all 0.3s ease;`;
    toast.textContent = message;

    container.appendChild(toast);
    requestAnimationFrame(() => { toast.style.opacity = '1'; toast.style.transform = 'translateX(0)'; });

    setTimeout(() => {
        toast.style.opacity = '0'; toast.style.transform = 'translateX(50px)';
        setTimeout(() => toast.remove(), 300);
    }, 4000);
}

/* =========================================================
   MODUL ESTAFET, AUDIO & HUMANIZED DELAY
========================================================= */
function randomJeda(min, max) {
    if (!max) max = min + 300;
    return new Promise(r => setTimeout(r, Math.random() * (max - min) + min));
}

let audioCtx = null; // satu AudioContext dipakai ulang

function playSound(type) {
    try {
        if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
        if (audioCtx.state === 'suspended') audioCtx.resume();
        const ctx = audioCtx;
        const osc = ctx.createOscillator(); const gain = ctx.createGain();
        osc.connect(gain); gain.connect(ctx.destination);
        if (type === 'sukses') {
            osc.type = 'sine'; osc.frequency.setValueAtTime(880, ctx.currentTime);
            gain.gain.setValueAtTime(0.5, ctx.currentTime); gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.5);
            osc.start(); osc.stop(ctx.currentTime + 0.5);
        } else if (type === 'selesai') {
            osc.type = 'triangle'; osc.frequency.setValueAtTime(523.25, ctx.currentTime);
            osc.frequency.setValueAtTime(659.25, ctx.currentTime + 0.2);
            osc.frequency.setValueAtTime(783.99, ctx.currentTime + 0.4);
            gain.gain.setValueAtTime(0.5, ctx.currentTime); gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 1);
            osc.start(); osc.stop(ctx.currentTime + 1);
        }
    } catch (e) { }
}

/* =========================================================
   CONFIG - TARGETS DEWASA & LANSIA
========================================================= */
const SHEET_ID = '1x0kh5ngCziWeZfnWxliklZSkvaMQ6cYuYn9_GhftJ_s';
const GIDS = ['0'];
let BOT_RUNNING = false;
let LAST_ACTIVITY = Date.now();      // dipakai watchdog
let LAST_SUBMIT = 0;                 // jeda setelah kirim form
const WATCHDOG_MS = 90 * 1000;       // reset otomatis kalau bot diam terlalu lama
const SUBMIT_COOLDOWN_MS = 12 * 1000;

const TARGETS = [
    { id: 'gizi', txt: 'gizi' },
    { id: 'gula', txt: 'gula darah' },
    { id: 'tensi', txt: 'tekanan darah' },
    { id: 'frambusia', txt: 'frambusia' },
    { id: 'kusta', txt: 'kusta' },
    { id: 'skabies', txt: 'skabies' },
    { id: 'telinga_mata', txt: 'telinga dan mata' },
    { id: 'karies', txt: 'karies' },
    { id: 'periodontal', txt: 'periodontal' },
    { id: 'puma', txt: 'puma' },
    { id: 'apcs', txt: 'apcs' },
    { id: 'kolorektal', txt: 'kolorektal' },
    { id: 'kanker_paru', txt: 'skrining kanker paru' },
    { id: 'skilas_kog', txt: 'penurunan kognitif' },
    { id: 'skilas_mob', txt: 'mobilisasi' },
    { id: 'skilas_mob_alt', txt: 'tingkat kemandirian' },
    { id: 'skilas_mal', txt: 'malnutrisi' },
    { id: 'skilas_dep', txt: 'depresi' },
    { id: 'skilas_dep_alt', txt: 'emosional' },
    // NEW TARGETS - LANSIA / DEWASA
    { id: 'tb_risiko', txt: 'faktor risiko tb' },
    { id: 'tb_xray', txt: 'skrining x-ray tb' },
    { id: 'kanker_usus', txt: 'pemeriksaan lanjutan kanker usus' },
    { id: 'kanker_payudara', txt: 'skrining kanker payudara' }
];

// Pengatur kecepatan bot. 1 = kecepatan awal, 0.55 = sekitar 45% lebih cepat.
// Kalau ada isian yang sering terlewat, naikkan nilainya (mis. 0.7). Terlalu kecil bisa membuat form belum siap.
const SPEED_FACTOR = 0.55;
const sleep = ms => new Promise(r => setTimeout(r, Math.max(50, ms * SPEED_FACTOR)));
function normalizeNIK(v) { return String(v || '').replace(/\D/g, ''); }

// Hitung umur. Kalau tanggal lengkap terbaca, ulang tahun ikut diperhitungkan.
// Kalau hanya tahun yang terbaca, dipakai selisih tahun seperti sebelumnya.
function hitungUmur(tglLahirStr) {
    if (!tglLahirStr) return 0;
    try {
        const s = String(tglLahirStr).trim();
        const now = new Date();
        let y, m, d;

        const BULAN = { jan: 1, feb: 2, mar: 3, apr: 4, mei: 5, may: 5, jun: 6, jul: 7, agu: 8, aug: 8, ags: 8, sep: 9, okt: 10, oct: 10, nov: 11, des: 12, dec: 12 };
        const isoMatch = s.match(/^(\d{4})[-\/.](\d{1,2})[-\/.](\d{1,2})/);
        const dmyMatch = s.match(/^(\d{1,2})[-\/.](\d{1,2})[-\/.](\d{4})/);
        const namaMatch = s.match(/(\d{1,2})[\s-]+([A-Za-z]{3,})[a-z]*[\s-,]+(\d{4})/);
        if (isoMatch) { y = +isoMatch[1]; m = +isoMatch[2]; d = +isoMatch[3]; }
        else if (dmyMatch) {
            d = +dmyMatch[1]; m = +dmyMatch[2]; y = +dmyMatch[3];
            if (m > 12 && d <= 12) { const t = d; d = m; m = t; } // format bulan/tanggal/tahun
        }
        else if (namaMatch && BULAN[namaMatch[2].slice(0, 3).toLowerCase()]) {
            d = +namaMatch[1]; m = BULAN[namaMatch[2].slice(0, 3).toLowerCase()]; y = +namaMatch[3];
        }

        if (y && m >= 1 && m <= 12 && d >= 1 && d <= 31) {
            let umur = now.getFullYear() - y;
            const bulanIni = now.getMonth() + 1;
            if (bulanIni < m || (bulanIni === m && now.getDate() < d)) umur--;
            return umur;
        }

        const match = s.match(/(19\d{2}|20\d{2})/);
        if (match && match[1]) return now.getFullYear() - parseInt(match[1]);
        return 0;
    } catch (e) {
        return 0;
    }
}

// Ambil tanggal lahir, umur, dan jenis kelamin langsung dari NIK:
// digit 7-8 = tanggal (ditambah 40 untuk perempuan), digit 9-10 = bulan, digit 11-12 = tahun.
// Ini sumber yang paling pasti, tidak bergantung pada kolom spreadsheet.
function parseInfoDariNIK(nik) {
    const clean = normalizeNIK(nik);
    if (clean.length !== 16) return null;

    let tgl = parseInt(clean.substring(6, 8), 10);
    const bln = parseInt(clean.substring(8, 10), 10);
    const thn2 = parseInt(clean.substring(10, 12), 10);
    if (isNaN(tgl) || isNaN(bln) || isNaN(thn2)) return null;

    let jenisKelamin = 'laki-laki';
    if (tgl > 40) { jenisKelamin = 'perempuan'; tgl -= 40; }
    if (bln < 1 || bln > 12 || tgl < 1 || tgl > 31) return null;

    const tahunLahir = (thn2 > new Date().getFullYear() % 100) ? 1900 + thn2 : 2000 + thn2;
    const tglLahir = tahunLahir + '-' + String(bln).padStart(2, '0') + '-' + String(tgl).padStart(2, '0');
    return { tglLahir: tglLahir, jenisKelamin: jenisKelamin, umur: hitungUmur(tglLahir) };
}

// Umur & jenis kelamin pasien: NIK diutamakan, kolom spreadsheet sebagai cadangan.
// Dibaca saat form diisi, jadi data pasien lama yang sudah tersimpan pun tetap benar.
function getUmurPasien(data) {
    const info = parseInfoDariNIK(data && data.nik);
    if (info && info.umur > 0) return info.umur;
    return hitungUmur(data && data.tglLahir);
}

function getJenisKelaminPasien(data) {
    const info = parseInfoDariNIK(data && data.nik);
    return (info && info.jenisKelamin) || (data && data.jenisKelamin) || '';
}

/* =========================================================
   SESSION & DYNAMIC TRACKER
========================================================= */
const WAKTU_KEDALUWARSA = 60 * 60 * 1000;

function saveBOT(data) {
    const payload = { waktuSimpan: Date.now(), dataPasien: data };
    Store.set('AUTO_CKG_DATA', JSON.stringify(payload));
    Store.set('LAST_USED_NIK', data.nik);
}

function loadBOT() {
    const raw = Store.get('AUTO_CKG_DATA');
    if (!raw) return null;
    try {
        const payload = JSON.parse(raw);
        if (payload.waktuSimpan) {
            const umurData = Date.now() - payload.waktuSimpan;
            if (umurData > WAKTU_KEDALUWARSA) { clearBOT(); return null; }
            return payload.dataPasien;
        }
        return payload;
    } catch (e) { return null; }
}

function clearBOT() {
    Store.del('AUTO_CKG_DATA');
}

function getCompleted() {
    try { return JSON.parse(Store.get('AUTO_CKG_COMPLETED') || '[]'); } catch (e) { return []; }
}
function addCompleted(id) {
    const arr = getCompleted();
    if (!arr.includes(id)) arr.push(id);
    Store.set('AUTO_CKG_COMPLETED', JSON.stringify(arr));
}
function removeCompleted(id) {
    const arr = getCompleted().filter(x => x !== id);
    Store.set('AUTO_CKG_COMPLETED', JSON.stringify(arr));
}
function clearCompleted() {
    Store.del('AUTO_CKG_COMPLETED');
}

/* =========================================================
   INDEXEDDB CACHE HELPER
   Nama database & store HARUS sama dengan launcher
   (CKG_CACHE_DB / SheetDataStore), supaya hasil "UNDUH & UPDATE DATA" terbaca.
========================================================= */
const DB_NAME = 'CKG_CACHE_DB';
const STORE_NAME = 'SheetDataStore';
const CACHE_TTL = 12 * 60 * 60 * 1000; // 12 jam; refresh manual lewat tombol launcher

let dbPromise = null; // satu koneksi dipakai ulang

function openDB() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
        const req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = (e) => {
            const db = e.target.result;
            if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME);
        };
        req.onsuccess = () => {
            const db = req.result;
            db.onversionchange = () => { db.close(); dbPromise = null; };
            resolve(db);
        };
        req.onerror = () => { dbPromise = null; reject(req.error); };
        req.onblocked = () => { dbPromise = null; reject(new Error('IndexedDB blocked')); };
    });
    return dbPromise;
}

async function getCacheDB(key) {
    try {
        const db = await openDB();
        return await new Promise((resolve, reject) => {
            const req = db.transaction(STORE_NAME, 'readonly').objectStore(STORE_NAME).get(key);
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
        });
    } catch (e) { return null; }
}

async function setCacheDB(key, value) {
    try {
        const db = await openDB();
        return await new Promise((resolve, reject) => {
            const req = db.transaction(STORE_NAME, 'readwrite').objectStore(STORE_NAME).put(value, key);
            req.onsuccess = () => resolve(true);
            req.onerror = () => reject(req.error);
        });
    } catch (e) { return false; }
}

/* =========================================================
   DATA MATCHER (OPTIMASI DENGAN CACHE & ANTI-CORS)
========================================================= */
function parseCSV(text) {
    if (!text) return [];
    const rows = []; let row = []; let current = ""; let insideQuote = false;
    for (let i = 0; i < text.length; i++) {
        const char = text[i]; const next = text[i + 1];
        if (char === '"') {
            if (insideQuote && next === '"') { current += '"'; i++; } else { insideQuote = !insideQuote; }
        } else if (char === ',' && !insideQuote) {
            row.push(current); current = "";
        } else if ((char === '\n' || char === '\r') && !insideQuote) {
            if (current || row.length) { row.push(current); rows.push(row); row = []; current = ""; }
        } else { current += char; }
    }
    if (current || row.length) { row.push(current); rows.push(row); }
    return rows;
}

let cachedSheetData = null;
let sheetLoadPromise = null; // mencegah dua unduhan berjalan bersamaan

// Unduh via GM_xmlhttpRequest (sudah ada di @connect), fetch() biasa rawan CORS
function gmGet(url) {
    return new Promise((resolve, reject) => {
        if (!request) { fetch(url).then(r => r.text()).then(resolve, reject); return; }
        request({
            method: 'GET', url, timeout: 90000,
            onload: r => r.status === 200 ? resolve(r.responseText) : reject(new Error('HTTP ' + r.status)),
            onerror: () => reject(new Error('Koneksi gagal')),
            ontimeout: () => reject(new Error('Timeout'))
        });
    });
}

async function downloadSheetData() {
    updateStatus('MENGUNDUH DATA SPREADSHEET...');
    let all = [];
    for (const gid of GIDS) {
        const csv = await gmGet(`https://docs.google.com/spreadsheets/d/${SHEET_ID}/export?format=csv&gid=${gid}&t=${Date.now()}`);
        if (!csv) continue;
        if (/<!doctype html|<html/i.test(csv)) {
            throw new Error("Spreadsheet belum publik. Set 'Anyone with the link can view'.");
        }
        const rows = parseCSV(csv);
        if (rows.length > 1) {
            if (all.length === 0) all = rows;
            else for (let i = 1; i < rows.length; i++) all.push(rows[i]);
        }
    }
    if (all.length > 1) {
        cachedSheetData = all;
        await setCacheDB('CKG_SHEET_DATA', all);
        await setCacheDB('CKG_SHEET_TIME', Date.now());
        refreshCacheInfo();
    }
    return all;
}

async function ensureSheetData(forceRefresh = false) {
    if (!forceRefresh && cachedSheetData && cachedSheetData.length > 1) return cachedSheetData;

    if (sheetLoadPromise) return sheetLoadPromise;

    sheetLoadPromise = (async () => {
        const saved = await getCacheDB('CKG_SHEET_DATA');
        const savedTime = (await getCacheDB('CKG_SHEET_TIME')) || 0;
        const savedValid = Array.isArray(saved) && saved.length > 1;

        if (!forceRefresh && savedValid && (Date.now() - savedTime < CACHE_TTL)) {
            cachedSheetData = saved;
            return saved;
        }

        try {
            const fresh = await downloadSheetData();
            if (fresh.length > 1) return fresh;
            throw new Error('Data spreadsheet kosong');
        } catch (err) {
            // Unduh gagal tapi masih ada data lama: pakai data lama daripada berhenti
            if (savedValid) {
                cachedSheetData = saved;
                showToast('Unduh gagal, memakai data tersimpan sebelumnya', 'warning');
                sendBotErrorLog('ensureSheetData_fallback', err);
                return saved;
            }
            throw err;
        }
    })();

    try { return await sheetLoadPromise; }
    finally { sheetLoadPromise = null; }
}

function findRow(rows, target) {
    for (let i = 1; i < rows.length; i++) {
        const row = rows[i];
        if (!row || row.length < 5) continue;
        const cells = row.map(c => String(c || '').trim());
        if (cells.some(c => normalizeNIK(c) === target)) return cells;
    }
    return null;
}

function buildPasien(cells, target) {
    // Tanggal lahir: kolom 4-9 yang berisi tahun masuk akal (bukan tahun pendaftaran)
    const tahunMaks = new Date().getFullYear() - 15;
    let extractedTglLahir = '';
    for (let colIdx = 4; colIdx <= 9; colIdx++) {
        const m = cells[colIdx] && String(cells[colIdx]).match(/(19\d{2}|20\d{2})/);
        if (m && parseInt(m[1]) <= tahunMaks) {
            extractedTglLahir = cells[colIdx];
            break;
        }
    }

    // Catat kolom pemeriksaan utama yang kosong (memakai nilai default)
    const dataDefault = [];
    const vital = (idx, def, label) => {
        const v = (cells[idx] || '').trim();
        if (v) return v;
        dataDefault.push(label);
        return def;
    };

    // Jenis kelamin: dicari otomatis di 30 kolom pertama
    let jenisKelamin = '';
    for (let c = 0; c < Math.min(cells.length, 30); c++) {
        const v = String(cells[c] || '').trim().toLowerCase();
        if (/^(laki[\s-]?laki|pria|male)$/.test(v)) { jenisKelamin = 'laki-laki'; break; }
        if (/^(perempuan|wanita|female)$/.test(v)) { jenisKelamin = 'perempuan'; break; }
    }
    if (!jenisKelamin) {
        for (let c = 0; c < Math.min(cells.length, 15); c++) {
            const v = String(cells[c] || '').trim().toLowerCase();
            if (v === 'l') { jenisKelamin = 'laki-laki'; break; }
            if (v === 'p') { jenisKelamin = 'perempuan'; break; }
        }
    }

    // NIK lebih pasti daripada tebakan kolom spreadsheet
    const infoNik = parseInfoDariNIK(target);
    if (infoNik) {
        extractedTglLahir = infoNik.tglLahir;
        jenisKelamin = infoNik.jenisKelamin;
    }

    return {
        nik: target,
        nama: cells[8] || '',           // I = idx 8
        tglLahir: extractedTglLahir,     // AD = idx 29
        jenisKelamin: jenisKelamin,
        // New health metrics from new spreadsheet (0-indexed)
        sistole: cells[46] || 'belum di set',      // AU = idx 46
        diastole: cells[47] || 'belum di set',     // AV = idx 47
        bb: cells[49] || 'belum di set',           // AX = idx 49
        tb: cells[50] || 'belum di set',           // AY = idx 50
        lp: vital(43, '80', 'lingkar perut'),      // existing - keep as fallback
        gula: cells[65] || 'belum di set',         // BP = idx 65
        mata: cells[81] || 'belum di set',         // CD = idx 81
        merokok: cells[82] || 'belum di set',      // CE = idx 82
        // Jiwa fields
        jiwa1: cells[83] || 'belum di set',        // CF = idx 83
        jiwa2: cells[84] || 'belum di set',        // CG = idx 84
        jiwa3: cells[85] || 'belum di set',        // CH = idx 85
        jiwa4: cells[86] || 'belum di set',        // CI = idx 86
        // Skilas fields - keep existing indices
        skilasKog1: (cells[78] || 'Ya').trim(),
        skilasKog2: (cells[79] || 'Benar semua').trim(),
        skilasKog3: (cells[80] || 'Ya').trim(),
        skilasMob: (cells[81] || 'Ya').trim(),
        skilasMal1: (cells[82] || 'Tidak').trim(),
        skilasMal2: (cells[83] || 'Tidak').trim(),
        skilasMal3: (cells[84] || 'Tidak').trim(),
        skilasDep1: (cells[88] || 'Tidak').trim(),
        skilasDep2: (cells[89] || 'Tidak').trim(),
        dataDefault: dataDefault
    };
}

async function cariData(nikInput) {
    try {
        const target = normalizeNIK(nikInput);
        if (target.length !== 16) { showToast('NIK harus 16 digit', 'warning'); return null; }

        const rows = await ensureSheetData(false);
        const cells = rows && findRow(rows, target);
        if (!cells) return null;

        const pasien = buildPasien(cells, target);
        if (pasien.dataDefault.length > 0) {
            showToast('Data kosong di spreadsheet, memakai nilai default: ' + pasien.dataDefault.join(', '), 'warning');
            sendBotErrorLog('cariData_default', 'NIK ' + target.slice(0, 6) + '****: ' + pasien.dataDefault.join(', '));
        }
        return pasien;
    } catch (error) {
        sendBotErrorLog('cariData', error.message || error);
        updateStatus('ERROR: ' + (error.message || 'Cek koneksi'));
        showToast('Gagal memuat data: ' + (error.message || 'Cek koneksi'), 'error');
        return null;
    }
}

/* =========================================================
   DOM INTERACTOR CORE
========================================================= */
function triggerClick(el) {
    if (!el) return;
    console.log('[triggerClick] Clicking element:', el.tagName, el.className, el.innerText?.trim());
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    const rect = el.getBoundingClientRect();

    // For div/span acting as button, also try direct event dispatch on the element
    ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'].forEach(type => {
        el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, clientX: rect.left + 5, clientY: rect.top + 5 }));
    });

    // Also try native click
    el.click();

    // If it's a div/span (not a real button), also try triggering on parent links/buttons
    if (el.tagName !== 'BUTTON' && el.tagName !== 'A') {
        const parentBtn = el.closest('button, a, [role="button"]');
        if (parentBtn) {
            console.log('[triggerClick] Also clicking parent:', parentBtn.tagName);
            parentBtn.click();
            ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'].forEach(type => {
                parentBtn.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, clientX: rect.left + 5, clientY: rect.top + 5 }));
            });
        }
    }
}

function forceInject(element, value) {
    if (!element) return;
    try {
        let finalValue = String(value || '');
        if (element.type === 'number') {
            finalValue = finalValue.replace(/,/g, '.');
        } else {
            finalValue = finalValue.replace(/\./g, ',');
        }

        const nativeSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
        nativeSetter.call(element, finalValue);

        if (element._valueTracker) { element._valueTracker.setValue(''); }
        element.dispatchEvent(new Event('input', { bubbles: true }));
        element.dispatchEvent(new Event('change', { bubbles: true }));
        element.dispatchEvent(new Event('blur', { bubbles: true }));
        element.blur();
    } catch (e) { }
}

/* =========================================================
   SURVEYJS DROPDOWN & RADIO & SMART SEARCH ENGINE
========================================================= */
async function isiInputBySoal(keywords, value) {
    if (!BOT_RUNNING || !value) return false;

    const keywordArr = Array.isArray(keywords) ? keywords : [keywords];
    const questions = [...document.querySelectorAll('.sd-question, .sv-question, .ant-form-item, .form-group')];
    const inputs = [...document.querySelectorAll('input:not([type="radio"]):not([type="checkbox"])')];

    for (let kw of keywordArr) {
        const lowerKw = kw.toLowerCase();

        let targetQ = questions.find(q => (q.innerText || '').toLowerCase().includes(lowerKw));
        if (targetQ) {
            const input = targetQ.querySelector('input');
            if (input) { forceInject(input, value); await sleep(500); return true; }
        }

        let targetInput = inputs.find(i => (i.placeholder || '').toLowerCase().includes(lowerKw));
        if (targetInput) { forceInject(targetInput, value); await sleep(500); return true; }

        for (let input of inputs) {
            const parentText = ((input.parentElement && input.parentElement.innerText) || '').toLowerCase();
            if (parentText.includes(lowerKw)) {
                forceInject(input, value); await sleep(500); return true;
            }
        }
    }
    return false;
}

async function selectDropdownContext(soalText, optionText) {
    if (!BOT_RUNNING) return false;

    let targetQ = null;
    if (soalText) {
        const questions = [...document.querySelectorAll('.sd-question, .sv-question, .sd-element')];
        targetQ = questions.find(q => (q.innerText || '').toLowerCase().includes(soalText.toLowerCase()));
    }

    if (!targetQ) {
        const allDropdowns = document.querySelectorAll('.sd-dropdown, .sv-dropdown');
        if (allDropdowns.length > 0) {
            targetQ = allDropdowns[0].closest('.sd-question, .sv-question, .sd-element') || allDropdowns[0].parentElement;
        } else {
            return false;
        }
    }

    const dropdown = targetQ.querySelector('.sd-dropdown, .sv-dropdown');
    if (!dropdown) return false;

    triggerClick(dropdown); await sleep(1000);

    const listId = dropdown.getAttribute('aria-controls');
    let listElement = listId ? document.getElementById(listId) : null;
    if (!listElement) listElement = document.querySelector('.sv-popup--show, .sd-popup--show, .sv-list, .sd-list');

    if (!listElement) { triggerClick(dropdown); return false; }

    const searchInput = document.querySelector('input[type="text"][role="combobox"], input[aria-expanded="true"]');
    if (searchInput) { forceInject(searchInput, optionText.charAt(0)); await sleep(500); }

    const options = [...listElement.querySelectorAll('.sv-list__item-body, .sd-list__item-body')];
    const targetOpt = options.find(el => (el.innerText || '').trim().toLowerCase().includes(optionText.toLowerCase()));

    if (targetOpt) { triggerClick(targetOpt); await sleep(500); return true; }
    else { triggerClick(dropdown); return false; }
}

async function pilihSemuaRadioLimit(text, limit = 99, exact = false) {
    let clicked = 0;
    const items = [...document.querySelectorAll('label, .ant-radio-wrapper, .sd-item, .sv-item')];

    for (const el of items) {
        if (!BOT_RUNNING || clicked >= limit) break;
        const txt = (el.innerText || '').trim().toLowerCase();
        const target = text.toLowerCase();
        const isMatch = exact ? (txt === target) : txt.includes(target);

        if (isMatch) {
            const radio = el.querySelector('input[type="radio"]');
            const questionContainer = el.closest('.sd-question, .sv-question, [role="radiogroup"]');
            let isQuestionAnswered = false;
            if (questionContainer) {
                const allRadiosInQuestion = questionContainer.querySelectorAll('input[type="radio"]');
                isQuestionAnswered = Array.from(allRadiosInQuestion).some(r => r.checked);
            }
            if (radio && !isQuestionAnswered) {
                radio.click();
                radio.dispatchEvent(new Event('change', { bubbles: true }));
                radio.dispatchEvent(new Event('input', { bubbles: true }));
                await sleep(600);
                clicked++;
            }
        }
    }
    return clicked;
}

async function isiRadioSurveyJS(soalSelector, teksJawaban) {
    if (!BOT_RUNNING) return false;
    const questions = [...document.querySelectorAll('.sd-question, .sv-question')];
    const targetQ = questions.find(q => q.innerText.toLowerCase().includes(soalSelector.toLowerCase()));
    if (!targetQ) return false;
    const labels = [...targetQ.querySelectorAll('label')];
    const targetLabel = labels.find(l => l.innerText.toLowerCase().includes(String(teksJawaban).toLowerCase()));
    if (targetLabel) {
        const input = targetLabel.querySelector('input[type="radio"]');
        if (input && !input.checked) {
            input.click(); input.checked = true;
            input.dispatchEvent(new Event('mousedown', { bubbles: true }));
            input.dispatchEvent(new Event('change', { bubbles: true }));
            input.dispatchEvent(new Event('input', { bubbles: true }));
            input.dispatchEvent(new Event('click', { bubbles: true }));
            await sleep(800);
            return true;
        }
    }
    return false;
}

async function handleTelingaMata(data) {
    try {
        updateStatus('MENGISI: TELINGA & MATA...');
        await isiRadioSurveyJS('serumen impaksi', 'tidak ada serumen impaksi'); await sleep(500);
        await selectDropdownContext('infeksi', 'tidak ada infeksi'); await sleep(500);
        await isiRadioSurveyJS('tajam pendengaran', 'normal'); await sleep(500);

        // Usia di atas 60 tahun otomatis dianggap gangguan penglihatan ringan
        const umurPasien = getUmurPasien(data);
        if ((data.mata || '').toLowerCase() === 'ya' || umurPasien > 60) {
            await isiRadioSurveyJS('tajam penglihatan', 'curiga gangguan penglihatan'); await sleep(1500);
            await isiRadioSurveyJS('hasil pemeriksaan visus', 'gangguan penglihatan ringan');
        } else {
            await isiRadioSurveyJS('tajam penglihatan', 'normal (visus 6/6 - 6/12)');
        }
        await sleep(500);
        await isiRadioSurveyJS('pupil', 'normal');
    } catch (e) { sendBotErrorLog("handleTelingaMata", e); }
}

/* =========================================================
   NEW FORM HANDLERS - LANSIA / DEWASA
========================================================= */

// Faktor Risiko TB & Skrining X-Ray TB - Dynamic question ordering
async function handleTB(data) {
    try {
        updateStatus('MENGISI: FAKTOR RISIKO TB & SKRINING X-RAY...');

        // Wait for form to load
        await sleep(1500);

        // Get all questions on the page
        const questions = [...document.querySelectorAll('.sd-question, .sv-question')];

        let processedCount = 0;
        let totalAnswerable = 0;

        for (const q of questions) {
            if (!BOT_RUNNING) return;

            // Skip if question already has an answer (radio checked) - handles DOM re-renders
            const radios = [...q.querySelectorAll('input[type="radio"]')];
            if (radios.length > 0 && radios.some(r => r.checked)) {
                continue;
            }

            const questionText = (q.innerText || '').toLowerCase().trim();

            // Question: Apakah pasien memiliki gejala batuk > 2 minggu? (PPM00000004)
            if (questionText.includes('batuk') && questionText.includes('minggu')) {
                await isiRadioSurveyJS('batuk', 'tidak');
                await sleep(500);
            }
            // Question: Apakah pasien memiliki gejala demam > 2 minggu?
            else if (questionText.includes('demam') && questionText.includes('minggu')) {
                await isiRadioSurveyJS('demam', 'tidak');
                await sleep(500);
            }
            // Question: Apakah pasien memiliki gejala berat badan turun?
            else if (questionText.includes('berat badan') && questionText.includes('turun')) {
                await isiRadioSurveyJS('berat badan', 'tidak');
                await sleep(500);
            }
            // Question: Apakah pasien memiliki gejala berkeringat malam?
            else if (questionText.includes('berkeringat') && questionText.includes('malam')) {
                await isiRadioSurveyJS('berkeringat', 'tidak');
                await sleep(500);
            }
            // Question: Riwayat kontak erat dengan penderita TB
            else if (questionText.includes('kontak') && questionText.includes('tb')) {
                await isiRadioSurveyJS('kontak', 'tidak');
                await sleep(500);
            }
            // Question: Riwayat TB sebelumnya
            else if (questionText.includes('riwayat') && questionText.includes('tb')) {
                await isiRadioSurveyJS('riwayat tb', 'tidak pernah');
                await sleep(500);
            }
            // Question: Status HIV
            else if (questionText.includes('hiv')) {
                await isiRadioSurveyJS('hiv', 'negatif');
                await sleep(500);
            }
            // Question: Diabetes
            else if (questionText.includes('diabetes') || questionText.includes('kencing manis')) {
                await isiRadioSurveyJS('diabetes', 'tidak');
                await sleep(500);
            }
            // Question: Apakah akan melakukan pemeriksaan rontgen thoraks? (X-Ray screening)
            else if (questionText.includes('rontgen') || questionText.includes('x-ray') || questionText.includes('thoraks')) {
                await isiRadioSurveyJS('rontgen', 'ya');
                await sleep(500);
            }
            // Question: Hasil rontgen thoraks
            else if (questionText.includes('hasil') && (questionText.includes('rontgen') || questionText.includes('thoraks'))) {
                await isiRadioSurveyJS('hasil rontgen', 'normal');
                await sleep(500);
            }
            // Question: Apakah pasien disarankan pemeriksaan lanjutan?
            else if (questionText.includes('saran') && questionText.includes('lanjutan')) {
                await isiRadioSurveyJS('saran lanjutan', 'tidak');
                await sleep(500);
            }
            // Generic: Any unanswered radio question - select "Tidak" or "Normal" options
            else {
                if (radios.length > 0 && !radios.some(r => r.checked)) {
                    totalAnswerable++;
                    const labels = [...q.querySelectorAll('label')];
                    // Try to find "Tidak", "Normal", "Negatif" options first
                    const preferredLabel = labels.find(l => {
                        const txt = (l.innerText || '').toLowerCase().trim();
                        return txt.startsWith('tidak') || txt === 'normal' || txt === 'negatif' || txt.includes('tidak ada');
                    });
                    if (preferredLabel) {
                        const input = preferredLabel.querySelector('input[type="radio"]');
                        if (input && !input.checked) {
                            input.click();
                            input.dispatchEvent(new Event('change', { bubbles: true }));
                            processedCount++;
                            await sleep(500);
                        }
                    }
                }
            }
        }

        updateStatus('SELESAI: FAKTOR RISIKO TB & SKRINING X-RAY');
    } catch (e) { sendBotErrorLog("handleTB", e); }
}

// Pemeriksaan Lanjutan Kanker Usus - Only Q1 "Menolak"
async function handleKankerUsus(data) {
    try {
        updateStatus('MENGISI: PEMERIKSAAN LANJUTAN KANKER USUS...');

        await sleep(1500);

        // Find question with data-name="PPM00000076" - "Kesediaan untuk diperiksa Colok Dubur"
        // Select radio option with value "PPV00000106" - "Menolak"

        // First, try to find by data-name attribute
        const targetQuestion = document.querySelector('[data-name="PPM00000076"]');

        if (targetQuestion) {
            // Find the radio option with value "PPV00000106" or label containing "Menolak"
            const radios = targetQuestion.querySelectorAll('input[type="radio"][value="PPV00000106"]');
            if (radios.length > 0) {
                radios[0].click();
                radios[0].dispatchEvent(new Event('change', { bubbles: true }));
                radios[0].dispatchEvent(new Event('input', { bubbles: true }));
                await sleep(800);
                updateStatus('SELESAI: PEMERIKSAAN LANJUTAN KANKER USUS - Q1 diisi "Menolak"');
                return;
            }

            // Fallback: find by label text
            const labels = [...targetQuestion.querySelectorAll('label')];
            const menolakLabel = labels.find(l => (l.innerText || '').toLowerCase().includes('menolak'));
            if (menolakLabel) {
                const input = menolakLabel.querySelector('input[type="radio"]');
                if (input) {
                    input.click();
                    input.dispatchEvent(new Event('change', { bubbles: true }));
                    input.dispatchEvent(new Event('input', { bubbles: true }));
                    await sleep(800);
                    updateStatus('SELESAI: PEMERIKSAAN LANJUTAN KANKER USUS - Q1 diisi "Menolak"');
                    return;
                }
            }
        }

        // Fallback: Search by question text
        const questions = [...document.querySelectorAll('.sd-question, .sv-question')];
        for (const q of questions) {
            const questionText = (q.innerText || '').toLowerCase();
            if (questionText.includes('kesediaan') && questionText.includes('colok dubur')) {
                const labels = [...q.querySelectorAll('label')];
                const menolakLabel = labels.find(l => (l.innerText || '').toLowerCase().includes('menolak'));
                if (menolakLabel) {
                    const input = menolakLabel.querySelector('input[type="radio"]');
                    if (input) {
                        input.click();
                        input.dispatchEvent(new Event('change', { bubbles: true }));
                        input.dispatchEvent(new Event('input', { bubbles: true }));
                        await sleep(800);
                        updateStatus('SELESAI: PEMERIKSAAN LANJUTAN KANKER USUS - Q1 diisi "Menolak"');
                        return;
                    }
                }
            }
        }

        sendBotErrorLog("handleKankerUsus", "Tidak menemukan soal Q1 (PPM00000076) atau opsi Menolak (PPV00000106)");
        updateStatus('GAGAL: Tidak menemukan soal Kanker Usus');
    } catch (e) { sendBotErrorLog("handleKankerUsus", e); }
}

// Skrining Kanker Payudara - Q1 "SADANIS", Q2 "Normal"
async function handleKankerPayudara(data) {
    try {
        updateStatus('MENGISI: SKRINING KANKER PAYUDARA...');

        await sleep(1500);

        // Q1: Pemeriksaan yang dilakukan (data-name="PPM00000067") - select "SADANIS" (PPV00000090)
        // Q2: Hasil pemeriksaan SADANIS (data-name="PPM00000082") - select "Normal" (PPV00000114)

        // Find first dropdown (Q1)
        let q1Done = false;
        let q2Done = false;

        const questions = [...document.querySelectorAll('.sd-question, .sv-question')];

        for (const q of questions) {
            if (!BOT_RUNNING) return;

            // Check for data-name attribute
            const dataName = q.getAttribute('data-name');

            // Q1: PPM00000067 - Pemeriksaan yang dilakukan
            if (dataName === 'PPM00000067' || (q.innerText || '').toLowerCase().includes('pemeriksaan yang dilakukan')) {
                const dropdown = q.querySelector('.sd-dropdown, .sv-dropdown');
                if (dropdown) {
                    triggerClick(dropdown);
                    await sleep(1000);

                    const listId = dropdown.getAttribute('aria-controls');
                    let listElement = listId ? document.getElementById(listId) : null;
                    if (!listElement) listElement = document.querySelector('.sv-popup--show, .sd-popup--show, .sv-list, .sd-list');

                    if (listElement) {
                        const options = [...listElement.querySelectorAll('.sv-list__item-body, .sd-list__item-body')];
                        const sadanisOpt = options.find(el => (el.innerText || '').toLowerCase().includes('sadanis'));
                        if (sadanisOpt) {
                            triggerClick(sadanisOpt);
                            await sleep(500);
                            q1Done = true;
                        }
                    }
                }
            }

            // Q2: PPM00000082 - Hasil pemeriksaan SADANIS
            if (dataName === 'PPM00000082' || (q.innerText || '').toLowerCase().includes('hasil pemeriksaan sadanis')) {
                const dropdown = q.querySelector('.sd-dropdown, .sv-dropdown');
                if (dropdown) {
                    triggerClick(dropdown);
                    await sleep(1000);

                    const listId = dropdown.getAttribute('aria-controls');
                    let listElement = listId ? document.getElementById(listId) : null;
                    if (!listElement) listElement = document.querySelector('.sv-popup--show, .sd-popup--show, .sv-list, .sd-list');

                    if (listElement) {
                        const options = [...listElement.querySelectorAll('.sv-list__item-body, .sd-list__item-body')];
                        const normalOpt = options.find(el => (el.innerText || '').toLowerCase().includes('normal'));
                        if (normalOpt) {
                            triggerClick(normalOpt);
                            await sleep(500);
                            q2Done = true;
                        }
                    }
                }
            }
        }

        if (q1Done && q2Done) {
            updateStatus('SELESAI: SKRINING KANKER PAYUDARA - Q1="SADANIS", Q2="Normal"');
        } else if (q1Done) {
            updateStatus('SELESAI SEBAGIAN: SKRINING KANKER PAYUDARA - Q1="SADANIS" (Q2 tidak ditemukan)');
        } else {
            sendBotErrorLog("handleKankerPayudara", "Gagal mengisi Q1 dan/atau Q2");
            updateStatus('GAGAL: Tidak menemukan dropdown Skrining Kanker Payudara');
        }
    } catch (e) { sendBotErrorLog("handleKankerPayudara", e); }
}

// Pilih jawaban dengan beberapa variasi teks soal & jawaban (teks form bisa sedikit berbeda)
async function isiRadioVariasi(soalKeys, jawabanKeys) {
    for (const sk of soalKeys) {
        for (const jk of jawabanKeys) {
            if (await isiRadioSurveyJS(sk, jk)) return true;
        }
    }
    return false;
}

// Soal radio yang masih kosong dijawab dengan opsi berawalan "Tidak"
// (mis. "Tidak pernah ...", "Tidak ada ...", "Tidak memiliki ...").
async function isiSisaRadioNegatif() {
    const questions = [...document.querySelectorAll('.sd-question, .sv-question')];
    for (const q of questions) {
        if (!BOT_RUNNING) return;
        const radios = [...q.querySelectorAll('input[type="radio"]')];
        if (radios.length === 0 || radios.some(r => r.checked)) continue;

        const target = [...q.querySelectorAll('label')].find(l => (l.innerText || '').trim().toLowerCase().startsWith('tidak'));
        const input = target && target.querySelector('input[type="radio"]');
        if (input && !input.checked) {
            input.click(); input.checked = true;
            input.dispatchEvent(new Event('change', { bubbles: true }));
            input.dispatchEvent(new Event('input', { bubbles: true }));
            await sleep(600);
        }
    }
}

// Soal Skrining Kanker Paru (dipakai form kanker paru biasa maupun yang memuat skor APCS)
async function isiKankerParu(data) {
    await sleep(2000);
    const merokokTxt = (data.merokok || '').toLowerCase();
    const isPerokok = merokokTxt.includes('ya') || merokokTxt.includes('rokok');

    await isiRadioVariasi(['didiagnosis atau menderita kanker', 'pernah didiagnosis'], ['tidak pernah didiagnosis']);
    await isiRadioVariasi(['ada anggota keluarga yang menderita kanker', 'ada keluarga'], ['tidak ada keluarga']);
    await isiRadioVariasi(['riwayat merokok', 'paparan asap rokok'], [isPerokok ? 'perokok aktif' : 'tidak pernah merokok']);
    await isiRadioVariasi(['zat karsinogenik'], ['Tidak tempat kerja mengandung zat karsinogenik', 'tidak memiliki tempat kerja']);
    await isiRadioVariasi(['berpotensi tinggi'], ['Tidak memiliki tempat tinggal berpotensi tinggi', 'tidak memiliki tempat tinggal']);
    await isiRadioVariasi(['dalam rumah yang tidak sehat', 'lingkungan dalam rumah'], ['Memiliki lingkungan dalam rumah yang sehat']);
    await isiRadioVariasi(['penyakit paru kronik'], ['tidak pernah didiagnosis penyakit paru kronik', 'tidak pernah didiagnosis']);

    // Sisa soal yang belum terjawab
    await isiSisaRadioNegatif();
    await sleep(500);
}

/* =========================================================
   KLIK KIRIM & VALIDASI
========================================================= */
function isFormValid() {
    const questions = document.querySelectorAll('.sd-question, .sv-question');
    for (let q of questions) {
        const pertanyaan = q.innerText.toLowerCase();
        if (pertanyaan.includes('pinhole') || pertanyaan.includes('funduskopi') ||
            pertanyaan.includes('foto torax') || pertanyaan.includes('foto toraks')) {
            continue;
        }
        const radios = q.querySelectorAll('input[type="radio"]');
        if (radios.length > 0) {
            const hasSelected = Array.from(radios).some(r => r.checked);
            if (!hasSelected) return { valid: false, container: q };
        }
    }
    return { valid: true };
}

async function klikKirim() {
    try {
        if (!BOT_RUNNING) return false;
        updateStatus('Validasi form...');
        await sleep(2000);

        let check = isFormValid();
        let loopSafety = 0;

        while (!check.valid && BOT_RUNNING && loopSafety < 10) {
            loopSafety++;
            updateStatus('Mengisi soal kosong otomatis...');
            const labels = check.container.querySelectorAll('label');
            let foundDefaultAnswer = false;

            for (let l of labels) {
                let labelText = l.innerText.toLowerCase();
                if (labelText.includes('normal') || labelText.includes('tidak')) {
                    const input = l.querySelector('input[type="radio"]');
                    if (input && !input.checked) {
                        input.click(); input.dispatchEvent(new Event('change', { bubbles: true }));
                        await sleep(800); foundDefaultAnswer = true; break;
                    }
                }
            }

            if (!foundDefaultAnswer) {
                updateStatus('Terjebak soal wajib.\nSilakan isi manual lalu klik Kirim.');
                sendBotErrorLog("klikKirim_Validasi", "Gagal auto-fill opsi Normal/Tidak pada soal spesifik.");
                return false;
            }
            await sleep(1000); check = isFormValid();
        }

        if (!BOT_RUNNING) return false;
        const btn = document.querySelector('.sd-navigation__complete-btn') || [...document.querySelectorAll('button')].find(b => (b.innerText || '').toLowerCase().includes('kirim'));

        if (btn) {
            updateStatus('Mengirim data...');
            btn.click();
            await sleep(4000);
            return true;
        } else {
            updateStatus('Tombol kirim tidak ketemu!');
            return false;
        }
    } catch (e) {
        sendBotErrorLog("klikKirim_Error", e);
        return false;
    }
}

/* =========================================================
   FORM FILLER LOGIC
========================================================= */
async function autoContinueForm() {
    try {
        const data = loadBOT();
        if (!data) { updateStatus('IDLE\nSiap Digunakan'); return; }

        BOT_RUNNING = true;
        updateStatus('MENUNGGU FORM DIMUAT...');

        for (let i = 0; i < 45; i++) {
            if (!BOT_RUNNING) return;
            if (document.querySelector('.sd-question, .sv-question, input')) break;
            await sleep(800);
        }
        await sleep(1000);
        if (!BOT_RUNNING) return;

        const title = document.body.innerText.toLowerCase();
        let currentId = null;

        // TAHAP 0: APCS (dicek paling awal karena form ini memuat kata yang mirip form lain)
        // Form "Skrining Kanker Paru (Usia >= 45 thn)" memuat skor APCS + soal kanker paru sekaligus.
        if (title.includes('apcs')) {
            const formKankerParu = title.includes('kanker paru');
            currentId = formKankerParu ? 'kanker_paru' : 'apcs';
            updateStatus('MENGISI TAHAP: ' + (formKankerParu ? 'KANKER PARU (SKOR APCS)' : 'SKRINING APCS'));

            const umurApcs = getUmurPasien(data);
            const jkApcs = getJenisKelaminPasien(data);

            if (jkApcs) {
                await isiRadioSurveyJS('jenis kelamin', jkApcs === 'laki-laki' ? 'laki-laki' : 'perempuan');
            } else {
                showToast('Jenis kelamin tidak terbaca. Pilih manual.', 'warning');
                sendBotErrorLog('apcs_jk', 'Jenis kelamin tidak ditemukan untuk NIK ' + String(data.nik).slice(0, 6) + '****');
            }

            if (umurApcs > 0) {
                const opsiApcs = umurApcs > 65 ? '>65 tahun' : (umurApcs >= 45 ? '45-65 thn' : '<45 thn');
                await isiRadioSurveyJS('usia - skor apcs', opsiApcs);
            } else {
                showToast('Umur pasien tidak terbaca. Pilih usia APCS manual.', 'warning');
                sendBotErrorLog('apcs_umur', 'Umur tidak terbaca (tglLahir: ' + data.tglLahir + ')');
            }

            if (formKankerParu) await isiKankerParu(data);
        }
        // TAHAP 1: GIZI
        else if (title.includes('gizi (bb') || title.includes('gizi') || title.includes('lingkar perut')) {
            currentId = 'gizi'; updateStatus('MENGISI TAHAP: GIZI');
            await isiInputBySoal(['berat badan', 'satuan kg'], data.bb);
            await isiInputBySoal(['tinggi badan', 'satuan cm'], data.tb);
            await isiInputBySoal(['lingkar perut', 'hasil pengukuran'], data.lp);
        }
        // TAHAP 2: GULA
        else if (title.includes('gula darah')) {
            currentId = 'gula'; updateStatus('MENGISI TAHAP: GULA DARAH');
            await pilihSemuaRadioLimit('tidak', 99, true); await sleep(800);
            await isiInputBySoal(['sewaktu', 'gula darah', 'mg/dl'], data.gula);
        }
        // TAHAP 3: TENSI
        else if (title.includes('tekanan darah')) {
            currentId = 'tensi'; updateStatus('MENGISI TAHAP: TEKANAN DARAH');
            await pilihSemuaRadioLimit('tidak', 99, true); await sleep(800);
            await isiInputBySoal(['sistol', 'sistolik'], data.sistole);
            await isiInputBySoal(['diastol', 'diastolik'], data.diastole);
        }
        // TAHAP 4: PTM LAINNYA
        else if (title.includes('frambusia')) { currentId = 'frambusia'; updateStatus('MENGISI TAHAP: FRAMBUSIA'); await pilihSemuaRadioLimit('tidak ada', 99, false); await selectDropdownContext('', 'tidak ada'); }
        else if (title.includes('kusta')) { currentId = 'kusta'; updateStatus('MENGISI TAHAP: KUSTA'); await selectDropdownContext('', 'tidak ada'); }
        else if (title.includes('skabies')) { currentId = 'skabies'; updateStatus('MENGISI TAHAP: SKABIES'); await selectDropdownContext('', 'tidak ada'); }
        else if (title.includes('telinga dan mata')) { currentId = 'telinga_mata'; await handleTelingaMata(data); }
        else if (title.includes('karies')) { currentId = 'karies'; updateStatus('MENGISI TAHAP: KARIES'); await pilihSemuaRadioLimit('tidak', 1, true); await selectDropdownContext('', 'tidak'); }
        else if (title.includes('periodontal')) { currentId = 'periodontal'; updateStatus('MENGISI TAHAP: PERIODONTAL'); await pilihSemuaRadioLimit('tidak', 2, true); await selectDropdownContext('', 'tidak'); }

        // TAHAP 5: KANKER PARU
        else if (title.includes('skrining kanker paru') && (title.includes('riwayat merokok') || title.includes('skrining kanker paru'))) {
            currentId = 'kanker_paru'; updateStatus('MENGISI TAHAP: KANKER PARU');
            await isiKankerParu(data);
        }
        // TAHAP 6: PUMA
        else if (title.includes('puma') || title.includes('ppok')) {
            currentId = 'puma'; updateStatus('MENGISI TAHAP: PPOK (PUMA)');

            let umur = getUmurPasien(data);
            let opsiUmur = '';

            if (umur >= 40 && umur <= 49) {
                opsiUmur = '40-49';
            } else if (umur >= 50 && umur <= 59) {
                opsiUmur = '50-59';
            } else if (umur >= 60) {
                opsiUmur = '=>60';
            } else {
                sendBotErrorLog('puma_umur', 'Umur tidak terbaca/di luar rentang: ' + umur + ' (tglLahir: ' + data.tglLahir + ')');
                showToast('Umur pasien tidak terbaca (' + umur + '). Cek skor usia PUMA manual.', 'warning');
            }

            if (opsiUmur !== '') {
                let success = await isiRadioSurveyJS('usia - skor puma', opsiUmur);
                if (!success) {
                    const labels = [...document.querySelectorAll('label')];
                    const targetLabel = labels.find(l => (l.innerText || '').includes(opsiUmur));
                    if (targetLabel) {
                        const input = targetLabel.querySelector('input[type="radio"]');
                        if (input && !input.checked) {
                            input.click(); input.dispatchEvent(new Event('change', { bubbles: true }));
                        }
                    }
                }
                await sleep(500);
            }

            let isPerokok = (data.merokok || '').toLowerCase().includes('ya') || (data.merokok || '').toLowerCase().includes('rokok');
            await isiRadioSurveyJS('mempunyai riwayat merokok', isPerokok ? 'iya' : 'tidak'); await sleep(400);
            await isiRadioSurveyJS('napas pendek', 'tidak');
            await isiRadioSurveyJS('mempunyai dahak', 'tidak');
            await isiRadioSurveyJS('batuk saat sedang tidak menderita', 'tidak');
            await isiRadioSurveyJS('spirometri', 'tidak'); await sleep(500);
        }
        // TAHAP 7: LANSIA (SKILAS)
        else if (title.includes('penurunan kognitif')) {
            currentId = 'skilas_kog'; updateStatus('MENGISI TAHAP: PENURUNAN KOGNITIF');
            await isiRadioSurveyJS('mengingat tiga kata: bunga', data.skilasKog1);
            let opsiKog2 = /ya|benar/i.test(data.skilasKog2 || '') ? 'benar semua' : 'salah';
            await isiRadioSurveyJS('tanggal berapakah hari ini', opsiKog2);
            await isiRadioSurveyJS('mengingat tiga kata sebelumnya', data.skilasKog3);
        }
        else if (title.includes('mobilisasi') || title.includes('tingkat kemandirian')) {
            currentId = 'skilas_mob'; updateStatus('MENGISI TAHAP: MOBILISASI');
            await isiRadioSurveyJS('berdiri dari kursi lima kali', data.skilasMob);
        }
        else if (title.includes('malnutrisi')) {
            currentId = 'skilas_mal'; updateStatus('MENGISI TAHAP: MALNUTRISI');
            await isiRadioSurveyJS('berat badan anda berkurang', data.skilasMal1);
            await isiRadioSurveyJS('hilang nafsu makan', data.skilasMal2);
            await isiRadioSurveyJS('ukuran lingkar lengan atas', data.skilasMal3);
        }
        else if (title.includes('gejala depresi') || title.includes('emosional')) {
            currentId = 'skilas_dep'; updateStatus('MENGISI TAHAP: DEPRESI');
            await selectDropdownContext('merasa sedih, tertekan', (data.skilasDep1 || 'tidak').trim()); await sleep(500);
            await selectDropdownContext('sedikit minat atau kesenangan', (data.skilasDep2 || 'tidak').trim());
        }
        // NEW FORMS - LANSIA / DEWASA
        else if (title.includes('faktor risiko') && title.includes('tb')) {
            currentId = 'tb_risiko'; updateStatus('MENGISI TAHAP: FAKTOR RISIKO TB');
            await handleTB(data);
        }
        else if (title.includes('skrining') && title.includes('x-ray') && title.includes('tb')) {
            currentId = 'tb_xray'; updateStatus('MENGISI TAHAP: SKRINING X-RAY TB');
            await handleTB(data);
        }
        else if (title.includes('pemeriksaan lanjutan') && title.includes('kanker usus')) {
            currentId = 'kanker_usus'; updateStatus('MENGISI TAHAP: PEMERIKSAAN LANJUTAN KANKER USUS');
            await handleKankerUsus(data);
        }
        else if (title.includes('skrining kanker payudara')) {
            currentId = 'kanker_payudara'; updateStatus('MENGISI TAHAP: SKRINING KANKER PAYUDARA');
            await handleKankerPayudara(data);
        }

        if (!BOT_RUNNING) return;

        console.log('[autoContinueForm] currentId:', currentId, 'title:', title);

        // Form tidak dikenali: jangan kirim form kosong
        if (!currentId) {
            updateStatus('FORM TIDAK DIKENALI\nIsi manual atau klik BATAL.');
            sendBotErrorLog('autoContinueForm_unknown', 'Judul form tidak cocok dengan target mana pun.');
            return;
        }

        // Ditandai selesai SEBELUM kirim, karena halaman bisa pindah sebelum script sempat lanjut.
        // Kalau pengiriman gagal, tanda dicabut supaya tahap ini diulang.
        addCompleted(currentId);
        const terkirim = await klikKirim();
        if (!terkirim) {
            removeCompleted(currentId);
            return;
        }
        LAST_SUBMIT = Date.now();
        if (currentId === 'kanker_paru' && title.includes('apcs')) addCompleted('apcs'); // form gabungan: kedua target selesai
        updateStatus('Menunggu sistem pindah halaman...');

        console.log('[autoContinueForm] Form submitted, completed:', getCompleted());

    } catch (e) {
        sendBotErrorLog("autoContinueForm_GiantSwitch", e.message || e);
        updateStatus("Melewati error, mencoba antrean lain...");
    }
}

/* =========================================================
   TRACKER ROUTER & ESTAFET UI [SMART DOM TRAVERSAL DEWASA]
========================================================= */
async function getNextTarget() {
    try {
        const completed = getCompleted();

        // First, expand all collapsed accordions to reveal sub-services
        const allAccordions = [...document.querySelectorAll('button[aria-controls="dropdown-content"]')];
        console.log('[getNextTarget] Found accordions:', allAccordions.length);
        let expandedAny = false;
        allAccordions.forEach((accordion, idx) => {
            const expanded = accordion.getAttribute('aria-expanded');
            const contentId = accordion.getAttribute('aria-controls');
            const content = contentId ? document.getElementById(contentId) : null;
            const isHidden = content && (content.style.display === 'none' || content.hidden || content.classList.contains('hidden'));

            if (expanded === 'false' || isHidden) {
                console.log('[getNextTarget] Expanding accordion', idx, ':', accordion.innerText?.trim());
                triggerClick(accordion);
                expandedAny = true;
            }
        });

        // Wait for accordion animation/expansion
        if (expandedAny) {
            await sleep(500);
        }

        // Find all rows with "Input Data" or "Ubah Data" buttons
        // The button is a div with class "tracking-wide text-[12px]" inside a clickable container
        const actionButtons = [...document.querySelectorAll('button, div, span, a')].filter(el => {
            const txt = (el.innerText || el.textContent || '').trim().toLowerCase();
            return txt === 'input data' || txt === 'ubah data';
        });

        console.log('[getNextTarget] Found action buttons:', actionButtons.length);
        console.log('[getNextTarget] Completed targets:', completed);

        for (let i = 0; i < actionButtons.length; i++) {
            const actionBtn = actionButtons[i];

            // Find the actual clickable element - might be parent of the text div
            let clickableBtn = actionBtn;
            if (actionBtn.tagName === 'DIV' || actionBtn.tagName === 'SPAN') {
                // Try to find parent with click handler or role button
                const parentClickable = actionBtn.closest('button, a, [role="button"], [onclick], [data-href], .w-auto.text-sm.px-2, .cursor-pointer');
                if (parentClickable) {
                    clickableBtn = parentClickable;
                }
            }

            // Find the parent row container (the grid row with status)
            // Structure: actionBtn (div.tracking-wide) -> div.w-auto.text-sm.px-2 -> div.flex.justify-center.items-center -> div.grid.grid-cols-5 (row)
            let rowContainer = clickableBtn.closest('.grid.grid-cols-5');

            // If not found, try other patterns - traverse up from actionBtn too
            if (!rowContainer) {
                rowContainer = actionBtn.closest('[class*="grid-cols-5"]');
            }
            if (!rowContainer) {
                rowContainer = clickableBtn.closest('[class*="grid-cols-5"]');
            }
            if (!rowContainer) {
                rowContainer = actionBtn.closest('.border-y-solid');
            }
            if (!rowContainer) {
                rowContainer = clickableBtn.closest('.border-y-solid');
            }
            // Try going up multiple levels
            if (!rowContainer) {
                let el = clickableBtn.parentElement;
                for (let level = 0; el && level < 6; level++) {
                    if (el.classList && (el.classList.contains('grid') && el.classList.contains('grid-cols-5') || el.classList.contains('border-y-solid'))) {
                        rowContainer = el;
                        break;
                    }
                    el = el.parentElement;
                }
            }

            if (!rowContainer) {
                console.log('[getNextTarget] Button', i, '- No row container found');
                continue;
            }

            // Check status badge - look for "Selesai Pemeriksaan" text anywhere in the row
            const rowText = (rowContainer.innerText || rowContainer.textContent || '').trim();
            const hasSelesai = rowText.includes('Selesai Pemeriksaan');
            const hasBelum = rowText.includes('Belum Pemeriksaan');

            console.log('[getNextTarget] Button', i, '- Row text preview:', rowText.substring(0, 100), '| Selesai:', hasSelesai, '| Belum:', hasBelum);

            // Skip if already completed (has "Selesai Pemeriksaan" status)
            if (hasSelesai) {
                console.log('[getNextTarget] Button', i, '- SKIPPED: Status Selesai Pemeriksaan');
                continue;
            }

            // Also double check by looking for the green status badge specifically
            const statusBadges = [...rowContainer.querySelectorAll('[class*="text-\\[#40AE87\\]"], [class*="text-#40AE87"], [style*="#40AE87"]')];
            const hasGreenBadge = statusBadges.some(b => (b.innerText || b.textContent || '').includes('Selesai'));
            if (hasGreenBadge) {
                console.log('[getNextTarget] Button', i, '- SKIPPED: Green badge Selesai');
                continue;
            }

            // Find the service title - it's in the row's col-span-2 (the sub-service name like "Skrining X-Ray TB", "Faktor Risiko TB")
            let serviceTitle = '';
            const titleCol = rowContainer.querySelector('.col-span-2');
            if (titleCol) {
                serviceTitle = (titleCol.innerText || titleCol.textContent || '').trim();
                console.log('[getNextTarget] Button', i, '- Found col-span-2:', serviceTitle);
            }

            // Fallback: try to get from any text in the row that looks like a service name
            if (!serviceTitle || serviceTitle.toLowerCase().includes('dewasa') || serviceTitle.toLowerCase().includes('lansia') || serviceTitle.toLowerCase().includes('kategori')) {
                const rowText = (rowContainer.innerText || rowContainer.textContent || '').trim();
                // Get first meaningful line that's not a status/button/category
                const lines = rowText.split('\n').map(l => l.trim()).filter(l => l && !l.includes('Selesai') && !l.includes('Belum') && !l.includes('Input Data') && !l.includes('Ubah Data') && !l.toLowerCase().includes('dewasa') && !l.toLowerCase().includes('lansia') && !l.toLowerCase().includes('kategori'));
                if (lines.length > 0) {
                    serviceTitle = lines[0];
                    console.log('[getNextTarget] Button', i, '- Fallback title:', serviceTitle);
                }
            }

            // Additional fallback: look for specific sub-service keywords in the row
            if (!serviceTitle || serviceTitle.toLowerCase().includes('dewasa') || serviceTitle.toLowerCase().includes('lansia')) {
                const rowText = (rowContainer.innerText || rowContainer.textContent || '').toLowerCase();
                const subServices = ['faktor risiko', 'skrining x-ray', 'tb', 'gizi', 'gula darah', 'tekanan darah', 'frambusia', 'kusta', 'skabies', 'telinga', 'mata', 'karies', 'periodontal', 'puma', 'apcs', 'kolorektal', 'kanker paru', 'kognitif', 'mobilisasi', 'kemandirian', 'malnutrisi', 'depresi', 'emosional', 'kanker usus', 'kanker payudara'];
                for (const sub of subServices) {
                    if (rowText.includes(sub)) {
                        serviceTitle = sub;
                        console.log('[getNextTarget] Button', i, '- Keyword match:', serviceTitle);
                        break;
                    }
                }
            }

            // Clean up the title
            serviceTitle = serviceTitle.replace(/\s+/g, ' ').trim().toLowerCase();
            console.log('[getNextTarget] Button', i, '- Service title:', serviceTitle);

            if (!serviceTitle) {
                console.log('[getNextTarget] Button', i, '- No service title found');
                continue;
            }

            // Match with TARGETS
            const found = TARGETS.find(t => serviceTitle.includes(t.txt));

            if (found) {
                console.log('[getNextTarget] Button', i, '- Matched target:', found.id, found.txt, 'Completed?', completed.includes(found.id));
                if (!completed.includes(found.id)) {
                    return { btn: clickableBtn, id: found.id, title: found.txt };
                } else {
                    console.log('[getNextTarget] Button', i, '- Target already completed, skipping');
                }
            } else {
                console.log('[getNextTarget] Button', i, '- No matching target in TARGETS for:', serviceTitle);
            }
        }
        console.log('[getNextTarget] No valid target found, returning null');
        return null;
    } catch (e) {
        console.error('[getNextTarget] ERROR:', e);
        sendBotErrorLog("getNextTarget", e.message || e);
        return null;
    }
}

async function mainLoopCKG(data) {
    try {
        console.log('[mainLoopCKG] START - URL:', window.location.href);
        updateStatus('MENCARI ANTRIAN...');
        await sleep(2000);

        let nextItem = await getNextTarget();
        if (!nextItem) {
            await sleep(2000);
            nextItem = await getNextTarget();
        }

        if (!BOT_RUNNING) return;

        console.log('[mainLoopCKG] nextItem:', nextItem);

        if (!nextItem) {
            console.log('[mainLoopCKG] No nextItem found - FINISHING ALL');
            clearBOT(); clearCompleted(); BOT_RUNNING = false;
            Store.del('PASIEN_AKTIF');
            playSound('selesai');

            updateStatus('SELESAI SEMUA PEMERIKSAAN\nSilakan pilih menu selanjutnya.');
            syncUI();

            showToast("BOT SUKSES INPUT SEMUA PEMERIKSAAN!", "success");
            return;
        }

        updateStatus('MEMBUKA TARGET:\n' + nextItem.title.toUpperCase());
        await sleep(1000);
        console.log('[mainLoopCKG] Clicking button for:', nextItem.title);
        triggerClick(nextItem.btn);

        // Also try clicking parent if it's a div/span (some elements need parent click for navigation)
        if (nextItem.btn && nextItem.btn.tagName !== 'BUTTON' && nextItem.btn.tagName !== 'A') {
            const parentClickable = nextItem.btn.closest('button, a, [role="button"], [onclick], [data-href]');
            if (parentClickable) {
                console.log('[mainLoopCKG] Also clicking parent:', parentClickable.tagName, parentClickable.className);
                triggerClick(parentClickable);
            }
        }

        // Wait a bit for navigation to start
        await sleep(2000);
        console.log('[mainLoopCKG] After click - URL:', window.location.href);
    } catch (e) {
        console.error('[mainLoopCKG] ERROR:', e);
        sendBotErrorLog("mainLoopCKG", e.message || e);
        await sleep(2000);
    }
}

/* =========================================================
   UI MODERN & DRAGGABLE
========================================================= */
function updateStatus(text) {
    LAST_ACTIVITY = Date.now();
    const el = document.getElementById('bot-status');
    if (el) el.innerText = text;
}

async function refreshCacheInfo() {
    const el = document.getElementById('cache-info');
    if (!el) return;
    // Cache hanya ada di halaman utama; di halaman form (domain lain) info ini tidak relevan
    if (location.hostname.includes('form.kemkes.go.id')) { el.style.display = 'none'; return; }
    try {
        const t = await getCacheDB('CKG_SHEET_TIME');
        if (!t) { el.textContent = 'Data: belum ada (diunduh saat START)'; return; }
        const menit = Math.floor((Date.now() - t) / 60000);
        let teks = 'baru saja';
        if (menit >= 60) teks = Math.floor(menit / 60) + ' jam lalu';
        else if (menit >= 1) teks = menit + ' menit lalu';
        el.textContent = 'Data: ' + teks;
    } catch (e) { }
}

function stopBOT() {
    BOT_RUNNING = false;
    clearBOT(); clearCompleted();
    Store.del('LAST_USED_NIK');
    updateStatus('BOT DIHENTIKAN. DATA DIRESET.');
    showToast("Proses bot dihentikan secara paksa.", "warning");
    syncUI();
}

function syncUI() {
    const data = loadBOT();
    const btnStart = document.getElementById('run-bot');
    const inputNik = document.getElementById('nik-bot');
    const estafetWrap = document.getElementById('estafet-wrap');
    const statusEl = document.getElementById('bot-status');

    if (!btnStart || !inputNik || !estafetWrap) return;

    if (data) {
        btnStart.style.display = 'none';
        estafetWrap.style.display = 'none';
        inputNik.value = data.nik || '';
        inputNik.disabled = true;
    } else {
        btnStart.style.display = 'block';

        const estafetRaw = Store.get('PASIEN_AKTIF');
        let estafetNik = '';
        if (estafetRaw) {
            try { estafetNik = JSON.parse(estafetRaw).nik; } catch (e) { }
        }

        const lastNik = Store.get('LAST_USED_NIK');
        let activeNik = estafetNik || lastNik;

        if (activeNik) {
            estafetWrap.style.display = 'flex';
            if (inputNik.value === '') inputNik.value = activeNik;
            inputNik.disabled = false;
        } else {
            estafetWrap.style.display = 'none';
            inputNik.value = '';
            inputNik.disabled = false;
            if (statusEl && !statusEl.innerText.includes('DIHENTIKAN')) {
                updateStatus('Siap Digunakan. Masukkan NIK.');
            }
        }
    }
}

function createUI() {
    if (!document.body || !document.head) return;
    if (document.getElementById('auto-ckg-ui')) return;

    const box = document.createElement('div');
    box.id = 'auto-ckg-ui';
    box.innerHTML = `
        <div id="drag-handle">INPUT CKG ANTAPANI</div>
        <div id="bot-status">Menyiapkan Database, Klik Start !...</div>
        <div id="cache-info">Data: memeriksa...</div>
        <input id="nik-bot" placeholder="Masukkan NIK" maxlength="16" inputmode="numeric">
        <div id="btn-wrap">
            <button id="run-bot">START</button><button id="stop-bot">BATAL</button>
        </div>
        <div id="estafet-wrap" style="display:none; gap:8px; margin-top:8px;">
            <button id="btn-to-skrining" style="flex:1; background:#3b82f6; color:#fff; border:none; padding:8px; border-radius:8px; cursor:pointer; font-weight:bold; transition:0.2s; box-shadow:0 2px 5px rgba(0,0,0,0.5);">⏮️ SKRINING</button>
            <button id="btn-to-daftar" style="flex:1; background:#6b7280; color:#fff; border:none; padding:8px; border-radius:8px; cursor:pointer; font-weight:bold; transition:0.2s; box-shadow:0 2px 5px rgba(0,0,0,0.5);">🔙 DAFTAR</button>
        </div>
    `;

    if (!document.getElementById('auto-ckg-style')) {
        const style = document.createElement('style');
        style.id = 'auto-ckg-style';
        style.innerHTML = `
            #auto-ckg-ui {
                position: fixed; top: 100px; right: 20px; width: 300px;
                background: rgba(15, 15, 15, 0.95); backdrop-filter: blur(15px);
                border: 1px solid rgba(0, 255, 136, 0.5); border-radius: 16px;
                z-index: 2147483647; padding: 15px; box-shadow: 0 8px 32px rgba(0,0,0,0.5);
                font-family: 'Segoe UI', sans-serif; color: white; cursor: default;
            }
            #drag-handle {
                padding: 5px; text-align: center; font-weight: bold; color: #00ff88;
                cursor: move; margin-bottom: 10px; border-bottom: 1px solid #333;
            }
            #bot-status {
                background: rgba(0,0,0,0.4); border-radius: 8px; padding: 10px;
                min-height: 50px; margin-bottom: 6px; color: #00ff88; font-weight:bold;
                font-size: 13px; text-align: center; white-space: pre-wrap; display:flex; align-items:center; justify-content:center;
            }
            #cache-info {
                font-size: 11px; color: #9ca3af; text-align: center; margin-bottom: 8px;
            }
            #nik-bot {
                width: 100%; box-sizing: border-box; padding: 10px; border: 1px solid #00ff88; font-weight:bold; text-align:center; outline:none;
                border-radius: 8px; background: #000; color: #00ff88; margin-bottom: 10px;
            }
            #btn-wrap { display: flex; gap: 8px; }
            #run-bot, #stop-bot {
                flex: 1; border: none; padding: 10px; border-radius: 8px;
                font-weight: bold; cursor: pointer; transition: 0.2s; box-shadow:0 2px 5px rgba(0,0,0,0.5);
            }
            #run-bot { background: #00ff88; color: #000; }
            #run-bot:hover { background: #00cc6a; }
            #stop-bot { background: #ff4444; color: white; }
            #stop-bot:hover { background: #cc0000; }
            #btn-to-skrining:hover { background: #2563eb; }
            #btn-to-daftar:hover { background: #4b5563; }
        `;
        document.head.appendChild(style);
    }

    document.body.appendChild(box);

    const handle = document.getElementById('drag-handle');
    if (handle) {
        let isDragging = false, offsetX, offsetY;
        handle.addEventListener('mousedown', (e) => {
            isDragging = true;
            offsetX = e.clientX - box.offsetLeft;
            offsetY = e.clientY - box.offsetTop;
            box.style.opacity = "0.8";
        });
        document.addEventListener('mousemove', (e) => {
            if (isDragging) {
                box.style.left = (e.clientX - offsetX) + 'px';
                box.style.top = (e.clientY - offsetY) + 'px';
                box.style.right = 'auto';
            }
        });
        document.addEventListener('mouseup', () => {
            isDragging = false;
            box.style.opacity = "1";
        });
    }

    document.getElementById('run-bot').onclick = async () => {
        if (BOT_RUNNING) { showToast("Bot masih berjalan!", "warning"); return; }
        const nik = document.getElementById('nik-bot').value;
        if (!nik) { showToast("Masukkan NIK pasien!", "warning"); return; }

        updateStatus('MENGAMBIL DATA SPREADSHEET...');
        const data = await cariData(nik);
        if (!data) {
            showToast("Data Pasien tidak ditemukan di Spreadsheet", "error");
            return updateStatus('DATA TIDAK DITEMUKAN');
        }

        console.log('[run-bot] Starting bot with data:', data.nik);
        BOT_RUNNING = true; saveBOT(data); clearCompleted();
        syncUI();

        updateStatus('MEMULAI BOT...');
        showToast("Memulai Injeksi Form Input...", "info");
        await sleep(500); await mainLoopCKG(data);
    };

    document.getElementById('stop-bot').onclick = stopBOT;

    const btnSkrining = document.getElementById('btn-to-skrining');
    if (btnSkrining) {
        btnSkrining.onclick = () => {
            const nik = document.getElementById('nik-bot').value;
            if (!confirm('Anda yakin ingin kembali ke Modul SKRINING?')) return;

            clearBOT(); clearCompleted();
            Store.del('LAST_USED_NIK');

            Store.set('PASIEN_AKTIF', JSON.stringify({ nik: nik, kategori: 'skrining' }));
            Store.set('CKG_MODE', 'skrining');

            updateStatus('Beralih ke Skrining...');
            showToast("Beralih ke Modul Skrining...", "success");
            setTimeout(() => location.reload(), 500);
        };
    }

    const btnDaftar = document.getElementById('btn-to-daftar');
    if (btnDaftar) {
        btnDaftar.onclick = () => {
            if (!confirm('Anda yakin ingin mereset memori dan kembali ke daftar awal?')) return;

            clearBOT(); clearCompleted();
            Store.del('LAST_USED_NIK');
            Store.del('PASIEN_AKTIF');
            Store.set('CKG_MODE', 'daftar');

            updateStatus('Membersihkan data & memuat ulang...');
            showToast("Beralih ke Modul Pendaftaran...", "success");
            setTimeout(() => location.reload(), 500);
        };
    }

    syncUI();
    refreshCacheInfo();
}

/* =========================================================
   INIT / AUTO RESUME OBSERVER (SAFE HYDRATION)
========================================================= */
function startBotEngine() {
    setTimeout(() => {
        createUI();
        setInterval(createUI, 1500);
        setInterval(refreshCacheInfo, 30 * 1000);

        setInterval(async () => {
            try {
                const currentUrl = window.location.href;
                const isFormPage = currentUrl.includes('form.kemkes.go.id') || document.querySelector('.sd-root-modern, .sv-root-modern, .sd-page');
                const isMainPage = currentUrl.includes('sehatindonesiaku.kemkes.go.id');

                if (BOT_RUNNING) {
                    // Watchdog: bot dianggap macet kalau tidak ada aktivitas terlalu lama
                    if (Date.now() - LAST_ACTIVITY > WATCHDOG_MS) {
                        BOT_RUNNING = false;
                        LAST_ACTIVITY = Date.now();
                        updateStatus('Bot macet terlalu lama.\nMencoba melanjutkan ulang...');
                        sendBotErrorLog('Watchdog', 'BOT_RUNNING direset karena tidak ada aktivitas ' + (WATCHDOG_MS / 1000) + ' detik.');
                    }
                    return;
                }

                console.log('[Supervisor] URL:', currentUrl, 'isFormPage:', isFormPage, 'isMainPage:', isMainPage, 'BOT_RUNNING:', BOT_RUNNING);

                if (isFormPage) {
                    // Beri waktu halaman berpindah setelah kirim, jangan isi/kirim ulang
                    if (Date.now() - LAST_SUBMIT < SUBMIT_COOLDOWN_MS) {
                        console.log('[Supervisor] In SUBMIT_COOLDOWN, skipping');
                        return;
                    }
                    BOT_RUNNING = true;
                    await autoContinueForm();
                    BOT_RUNNING = false;
                } else if (isMainPage) {
                    let data = loadBOT();
                    const estafetRaw = Store.get('PASIEN_AKTIF');

                    if (estafetRaw && !data) {
                        const estafet = JSON.parse(estafetRaw);
                        if (estafet.kategori === 'dewasa') {
                            updateStatus('Estafet Dewasa Diterima. Mengunduh data...');
                            data = await cariData(estafet.nik);
                            if (data) {
                                saveBOT(data);
                                playSound('sukses');
                            } else {
                                Store.del('PASIEN_AKTIF');
                                updateStatus('Data estafet tidak ditemukan.');
                            }
                        }
                    }

                    if (data) {
                        BOT_RUNNING = true;
                        updateStatus('MELANJUTKAN OTOMATIS...\nMencari Form Berikutnya');
                        await mainLoopCKG(data);
                    }
                }
            } catch (e) {
                console.error('[Supervisor] ERROR:', e);
                BOT_RUNNING = false;
                sendBotErrorLog("Interval_Supervisor", e.message || e);
            }
        }, 1500);
    }, 1500); // Tunggu 1.5 detik setelah window.load agar sidebar SATUSEHAT selesai render
}

if (document.readyState === 'complete') {
    startBotEngine();
} else {
    window.addEventListener('load', startBotEngine);
}
})(typeof GM_xmlhttpRequest !== "undefined" ? GM_xmlhttpRequest : null);
