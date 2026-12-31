// ==UserScript==
// @name         Input CKG Anak & Remaja - Puskesmas Cijerah
// @namespace    https://github.com/ckg-cijerah
// @version      3.0.0
// @description  Automasi skrining anak/remaja SurveyJS (Gizi, TB, Tensi, Gula, THT, Gigi, Kebugaran, dll)
// @author       CKG Team
// @match        *://form.kemkes.go.id/*
// @match        *://sehatindonesiaku.kemkes.go.id/*
// @grant        GM_xmlhttpRequest
// @grant        GM_setValue
// @grant        GM_getValue
// @grant        GM_deleteValue
// @connect      docs.google.com
// @connect      googleusercontent.com
// @connect      *.googleusercontent.com
// @connect      firestore.googleapis.com
// @run-at       document-idle
// ==/UserScript==

'use strict';

// ============================================================
// CONSTANTS & CONFIGURATION
// ============================================================
const CONFIG = {
    // Google Sheets Database
    SHEET_ID: '17zbvari4OsXTKScnLnlr7x503jHIqBbT',
    GIDS: ['977925951','264423006'],

    // SurveyJS Target Forms (id: internal key, txt: text to match in page title/row)
    TARGETS: [
        { id: 'gizi', txt: 'gizi anak' },
        { id: 'gizi_balita', txt: 'pertumbuhan' },
        { id: 'tensi', txt: 'tekanan darah anak' },
        { id: 'gula', txt: 'pemeriksaan gula darah anak' },
        { id: 'tb', txt: 'x-ray tb' },
        { id: 'frambusia', txt: 'frambusia' },
        { id: 'kusta', txt: 'kusta' },
        { id: 'skabies', txt: 'skabies' },
        { id: 'telinga_mata', txt: 'telinga dan mata' },
        { id: 'gigi', txt: 'pemeriksaan gigi' },
        { id: 'jasmani', txt: 'kebugaran jasmani' },
        { id: 'merokok', txt: 'kadar co' },
        { id: 'merokok_alt', txt: 'merokok' }
    ],

    // Storage Keys
    STORAGE: {
        BOT_DATA: 'AUTO_CKG_ANAK_DATA',
        COMPLETED: 'AUTO_CKG_ANAK_COMPLETED',
        LAST_NIK: 'LAST_USED_NIK',
        PASIEN_AKTIF: 'PASIEN_AKTIF_CIJERAH',
        CKG_MODE: 'CKG_MODE'
    },

    // Cache Settings
    DB_NAME: 'CKG_CACHE_DB_ANAK_CIJERAH',
    STORE_NAME: 'SheetDataStore',
    CACHE_KEY_DATA: 'CKG_SHEET_DATA',
    CACHE_KEY_TIME: 'CKG_SHEET_TIME',
    CACHE_EXPIRY_MS: 10 * 60 * 1000, // 10 menit

    // Firestore Logging
    FIRESTORE_URL: "https://firestore.googleapis.com/v1/projects/jadwal-daily-pkm-padasuka/databases/(default)/documents/Customer/Cijerah/error_logs",
    MODULE_NAME: "INPUT_ANAK_BOT_SMART",

    // UI
    UI_ID: 'auto-ckg-ui',
    TOAST_ID: 'ckg-toast-container',
    LOADING_ID: 'ckg-loading-overlay',
    SPINNER_STYLE_ID: 'ckg-spinner-style'
};

// Use global GM_xmlhttpRequest directly (injected by @grant + @run-at document-idle)
const request = typeof GM_xmlhttpRequest !== "undefined" ? GM_xmlhttpRequest : null;

// ============================================================
// GLOBAL STATE
// ============================================================
let BOT_RUNNING = false;
let SUPERVISOR_BUSY = false;
let formSelesaiDiproses = '';
let jedaSampai = 0;
let cachedSheetData = null;
let dbPromise = null; // Cache IndexedDB connection
let sheetLoadPromise = null; // Prevent concurrent downloads

// ============================================================
// UTILITY FUNCTIONS
// ============================================================
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

const normalizeNIK = (v) => String(v || '').replace(/\D/g, '');

// ============================================================
// TELEMETRY & ERROR LOGING
// ============================================================
function sendBotErrorLog(context, errorMessage) {
    try {
        const deviceId = localStorage.getItem("CKG_DEVICE_ID") || "Unknown_Device";
        const payload = {
            fields: {
                timestamp: { stringValue: new Date().toISOString() },
                device: { stringValue: deviceId },
                module: { stringValue: CONFIG.MODULE_NAME },
                context: { stringValue: context },
                message: { stringValue: String(errorMessage) }
            }
        };
        if (request) {
            request({
                method: "POST",
                url: CONFIG.FIRESTORE_URL,
                headers: { "Content-Type": "application/json" },
                data: JSON.stringify(payload),
                onerror: () => {}, // suppress network errors
                ontimeout: () => {},
                onload: r => { if (r.status !== 200 && r.status !== 201) {} } // ignore 404, etc.
            });
        }
    } catch (e) { /* fail silently */ }
}

// ============================================================
// TOAST NOTIFICATIONS
// ============================================================
function showToast(message, type = 'info') {
    const colors = { info: '#3b82f6', success: '#10b981', error: '#ef4444', warning: '#f59e0b' };
    let container = document.getElementById(CONFIG.TOAST_ID);

    if (!container) {
        container = document.createElement('div');
        container.id = CONFIG.TOAST_ID;
        container.style.cssText = "position:fixed; top:20px; right:20px; z-index:999999; display:flex; flex-direction:column; gap:10px; pointer-events:none;";
        document.body.appendChild(container);
    }

    const toast = document.createElement('div');
    const isWarning = type === 'warning';
    toast.style.cssText = `background:${colors[type] || colors.warning}; color:${isWarning ? '#000' : '#fff'}; padding:12px 20px; border-radius:8px; box-shadow:0 4px 15px rgba(0,0,0,0.3); font-family:sans-serif; font-size:14px; font-weight:bold; opacity:0; transform:translateX(50px); transition:all 0.3s ease;`;
    toast.innerHTML = message;

    container.appendChild(toast);
    requestAnimationFrame(() => {
        toast.style.opacity = '1';
        toast.style.transform = 'translateX(0)';
    });

    setTimeout(() => {
        toast.style.opacity = '0';
        toast.style.transform = 'translateX(50px)';
        setTimeout(() => toast.remove(), 300);
    }, 4000);
}

// ============================================================
// AUDIO FEEDBACK
// ============================================================
function playSound(type) {
    try {
        const ctx = new (window.AudioContext || window.webkitAudioContext)();
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.connect(gain);
        gain.connect(ctx.destination);

        if (type === 'sukses') {
            osc.type = 'sine';
            osc.frequency.setValueAtTime(880, ctx.currentTime);
            gain.gain.setValueAtTime(0.5, ctx.currentTime);
            gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.5);
            osc.start();
            osc.stop(ctx.currentTime + 0.5);
        } else if (type === 'selesai') {
            osc.type = 'triangle';
            osc.frequency.setValueAtTime(523.25, ctx.currentTime);
            osc.frequency.setValueAtTime(659.25, ctx.currentTime + 0.2);
            osc.frequency.setValueAtTime(783.99, ctx.currentTime + 0.4);
            gain.gain.setValueAtTime(0.5, ctx.currentTime);
            gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 1);
            osc.start();
            osc.stop(ctx.currentTime + 1);
        }
    } catch (e) { /* no audio context */ }
}

// ============================================================
// LOADING OVERLAY
// ============================================================
let loadingEl = null;

function showLoading(text) {
    if (loadingEl) {
        loadingEl.querySelector('#loadText').innerHTML = text;
        return;
    }
    loadingEl = document.createElement("div");
    loadingEl.id = CONFIG.LOADING_ID;
    loadingEl.style.cssText = "position:fixed;top:0;left:0;width:100%;height:100%;background:rgba(0,0,0,0.85);z-index:99999;display:flex;align-items:center;justify-content:center;color:#00ff88;font-size:20px;font-weight:bold;text-align:center;flex-direction:column;";
    loadingEl.innerHTML = `
        <div style="background:#111;padding:30px;border-radius:12px;border:3px solid #00ff88;box-shadow:0 0 20px #00ff88;">
            <span id="loadText">${text}</span><br><br>
            <div style="margin:auto;border:6px solid #333;border-top:6px solid #00ff88;border-radius:50%;width:50px;height:50px;animation:spin 1s linear infinite;"></div>
        </div>
    `;
    document.body.appendChild(loadingEl);

    if (!document.getElementById(CONFIG.SPINNER_STYLE_ID)) {
        const style = document.createElement('style');
        style.id = CONFIG.SPINNER_STYLE_ID;
        style.textContent = `@keyframes spin { 0% { transform: rotate(0deg); } 100% { transform: rotate(360deg); } }`;
        document.head.appendChild(style);
    }
}

function hideLoading() {
    if (loadingEl) {
        loadingEl.remove();
        loadingEl = null;
    }
}

// ============================================================
// STORAGE WRAPPERS (GM_* with localStorage fallback) - ASYNC/PROMISE-AWARE
// ============================================================
async function gmSet(key, value) {
    try {
        if (typeof GM_setValue !== 'undefined') {
            await GM_setValue(key, value);
            return;
        }
    } catch (e) { }
    try { localStorage.setItem(key, value); } catch (e) { }
}

async function gmGet(key, defaultValue = null) {
    try {
        if (typeof GM_getValue !== 'undefined') {
            return await GM_getValue(key, defaultValue);
        }
    } catch (e) { }
    try { return localStorage.getItem(key) ?? defaultValue; } catch (e) { return defaultValue; }
}

async function gmDelete(key) {
    try {
        if (typeof GM_deleteValue !== 'undefined') {
            await GM_deleteValue(key);
            return;
        }
    } catch (e) { }
    try { localStorage.removeItem(key); } catch (e) { }
}

// ============================================================
// SESSION & DYNAMIC TRACKER - ALL ASYNC
// ============================================================
async function saveBOT(data) {
    await gmSet(CONFIG.STORAGE.BOT_DATA, JSON.stringify(data));
    await gmSet(CONFIG.STORAGE.LAST_NIK, data.nik);
}

async function loadBOT() {
    const raw = await gmGet(CONFIG.STORAGE.BOT_DATA);
    return raw ? JSON.parse(raw) : null;
}

async function clearBOT() { await gmDelete(CONFIG.STORAGE.BOT_DATA); }

async function getCompleted() {
    const raw = await gmGet(CONFIG.STORAGE.COMPLETED, '[]');
    return JSON.parse(raw);
}

async function addCompleted(id) {
    const arr = await getCompleted();
    if (!arr.includes(id)) arr.push(id);
    await gmSet(CONFIG.STORAGE.COMPLETED, JSON.stringify(arr));
}

async function clearCompleted() { await gmDelete(CONFIG.STORAGE.COMPLETED); }

// ============================================================
// INDEXEDDB CACHE LAYER (FIXED: tx.oncomplete, connection caching)
// ============================================================
function openDB() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
        const req = indexedDB.open(CONFIG.DB_NAME, 1);
        req.onupgradeneeded = (e) => {
            const db = e.target.result;
            if (!db.objectStoreNames.contains(CONFIG.STORE_NAME)) {
                db.createObjectStore(CONFIG.STORE_NAME);
            }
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
            const tx = db.transaction(CONFIG.STORE_NAME, 'readonly');
            const req = tx.objectStore(CONFIG.STORE_NAME).get(key);
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(tx.error);
        });
    } catch (e) {
        sendBotErrorLog("getCacheDB_Anak", e.message || e);
        return null;
    }
}

async function setCacheDB(key, value) {
    try {
        const db = await openDB();
        return await new Promise((resolve, reject) => {
            const tx = db.transaction(CONFIG.STORE_NAME, 'readwrite');
            tx.objectStore(CONFIG.STORE_NAME).put(value, key);
            tx.oncomplete = () => resolve(true); // FIXED: use tx.oncomplete
            tx.onerror = () => reject(tx.error);
        });
    } catch (e) {
        sendBotErrorLog("setCacheDB_Anak", e.message || e);
        return false;
    }
}

// ============================================================
// CACHE MANAGEMENT - Force clear to re-download fresh data
// ============================================================
async function clearSheetCache() {
    try {
        const db = await openDB();
        await new Promise((resolve, reject) => {
            const tx = db.transaction(CONFIG.STORE_NAME, 'readwrite');
            tx.objectStore(CONFIG.STORE_NAME).delete(CONFIG.CACHE_KEY_DATA);
            tx.objectStore(CONFIG.STORE_NAME).delete(CONFIG.CACHE_KEY_TIME);
            tx.oncomplete = () => resolve(true);
            tx.onerror = () => reject(tx.error);
        });
        cachedSheetData = null;
        sheetLoadPromise = null;
        console.log('[clearSheetCache] Cache cleared successfully');
        showToast('Cache dihapus - data akan diunduh ulang', 'success');
        return true;
    } catch (e) {
        console.error('[clearSheetCache] Error:', e);
        showToast('Gagal hapus cache', 'error');
        return false;
    }
}

// ============================================================
// CSV PARSER (RFC 4180 compliant)
// ============================================================
function parseCSV(text) {
    if (!text) return [];
    const rows = [];
    let row = [];
    let current = "";
    let insideQuote = false;

    for (let i = 0; i < text.length; i++) {
        const char = text[i];
        const next = text[i + 1];

        if (char === '"') {
            if (insideQuote && next === '"') { current += '"'; i++; }
            else { insideQuote = !insideQuote; }
        } else if (char === ',' && !insideQuote) {
            row.push(current);
            current = "";
        } else if ((char === '\n' || char === '\r') && !insideQuote) {
            if (current || row.length) { row.push(current); rows.push(row); row = []; current = ""; }
        } else {
            current += char;
        }
    }
    if (current || row.length) { row.push(current); rows.push(row); }
    return rows;
}

// ============================================================
// DATA FETCHING FROM GOOGLE SHEETS (FIXED: GM_xmlhttpRequest, HTML detection, cache-first)
// ============================================================
function httpGet(url) {
    return new Promise((resolve, reject) => {
        if (!request) {
            reject(new Error('GM_xmlhttpRequest not available'));
            return;
        }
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
    for (const gid of CONFIG.GIDS) {
        const url = `https://docs.google.com/spreadsheets/d/${CONFIG.SHEET_ID}/export?format=csv&gid=${gid}&t=${Date.now()}`;
        const csvText = await httpGet(url);
        if (!csvText) continue;

        // Detect HTML error page (access denied, not published, etc.)
        if (/<!doctype html|<html/i.test(csvText)) {
            throw new Error("Spreadsheet belum publik. Set 'Anyone with the link can view'.");
        }

        const rows = parseCSV(csvText);
        if (rows && rows.length > 1) {
            if (all.length === 0) all = rows;
            else for (let i = 1; i < rows.length; i++) all.push(rows[i]);
        }
    }

    if (all.length > 1) {
        cachedSheetData = all;
        await setCacheDB(CONFIG.CACHE_KEY_DATA, all);
        await setCacheDB(CONFIG.CACHE_KEY_TIME, Date.now());
    }
    return all;
}

async function ensureSheetData(forceRefresh = false) {
    // 1. Check in-memory cache first
    if (!forceRefresh && cachedSheetData && cachedSheetData.length > 1) {
        return cachedSheetData;
    }

    // 2. Prevent concurrent downloads
    if (sheetLoadPromise) return sheetLoadPromise;

    sheetLoadPromise = (async () => {
        const now = Date.now();

        // 3. Check IndexedDB cache
        const savedCache = await getCacheDB(CONFIG.CACHE_KEY_DATA);
        const cacheTime = await getCacheDB(CONFIG.CACHE_KEY_TIME) || 0;
        const savedValid = Array.isArray(savedCache) && savedCache.length > 1;

        if (!forceRefresh && savedValid && (now - cacheTime < CONFIG.CACHE_EXPIRY_MS)) {
            cachedSheetData = savedCache;
            return savedCache;
        }

        // 4. Download fresh data
        try {
            const fresh = await downloadSheetData();
            if (fresh.length > 1) return fresh;
            throw new Error('Data spreadsheet kosong');
        } catch (err) {
            // Download failed but we have valid old cache: use it instead of failing
            if (savedValid) {
                cachedSheetData = savedCache;
                showToast('Unduh gagal, memakai data tersimpan sebelumnya', 'warning');
                sendBotErrorLog('ensureSheetData_fallback', err);
                return savedCache;
            }
            throw err;
        }
    })();

    try {
        return await sheetLoadPromise;
    } finally {
        sheetLoadPromise = null;
    }
}

// ============================================================
// HELPER: Parse date from various formats (DD/MM/YYYY, YYYY-MM-DD, etc.)
// ============================================================
function parseDateFlexible(dateStr) {
    if (!dateStr) return null;
    const s = String(dateStr).trim();
    // Try DD/MM/YYYY or DD-MM-YYYY
    let m = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
    if (m) return new Date(parseInt(m[3]), parseInt(m[2]) - 1, parseInt(m[1]));
    // Try YYYY-MM-DD
    m = s.match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})$/);
    if (m) return new Date(parseInt(m[1]), parseInt(m[2]) - 1, parseInt(m[3]));
    // Try parsing with Date constructor
    const d = new Date(s);
    return isNaN(d.getTime()) ? null : d;
}

const formatTanggal = (d) => d ? d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0') : '';

// ============================================================
// HELPER: Parse NIK to extract date of birth, sex, and age
// ============================================================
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

// ============================================================
// HELPER: Calculate age in years from date string
// ============================================================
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
            if (m > 12 && d <= 12) { const t = d; d = m; m = t; }
        }
        else if (namaMatch) { d = +namaMatch[1]; m = BULAN[namaMatch[2].toLowerCase().substring(0,3)] || 1; y = +namaMatch[3]; }
        else return 0;
        if (!y || !m || !d) return 0;
        const birth = new Date(y, m - 1, d);
        let umur = now.getFullYear() - birth.getFullYear();
        const mDiff = now.getMonth() - birth.getMonth();
        if (mDiff < 0 || (mDiff === 0 && now.getDate() < birth.getDate())) umur--;
        return Math.max(0, umur);
    } catch (e) {
        return 0;
    }
}

// ============================================================
// HELPER: Calculate age in months from birth date
// ============================================================
function getAgeMonths(birthDate) {
    if (!birthDate) return null;
    const today = new Date();
    let months = (today.getFullYear() - birthDate.getFullYear()) * 12 + (today.getMonth() - birthDate.getMonth());
    // Adjust for day of month
    if (today.getDate() < birthDate.getDate()) months--;
    return Math.max(0, months);
}

// ============================================================
// WHO BMI-for-age LMS parameters (simplified)
// LMS method: z = ((BMI/M)^L - 1) / (L*S) for L != 0
// For children 5-19 years (60-228 months)
// Source: WHO Growth Reference 2007 (BMI-for-age)
// ============================================================
const WHO_BMI_LMS = {
    // Male: age in months -> {L, M, S}
    'male': {
        60: {L: -0.8875, M: 15.2919, S: 0.1025},   // 5 years
        72: {L: -0.9888, M: 15.2033, S: 0.1015},   // 6 years
        84: {L: -1.0623, M: 15.1752, S: 0.1008},   // 7 years
        96: {L: -1.1134, M: 15.2082, S: 0.1004},   // 8 years
        108: {L: -1.1465, M: 15.3156, S: 0.1002},  // 9 years
        120: {L: -1.1653, M: 15.4967, S: 0.1003},  // 10 years
        132: {L: -1.1725, M: 15.7433, S: 0.1006},  // 11 years
        144: {L: -1.1702, M: 16.0452, S: 0.1012},  // 12 years
        156: {L: -1.1600, M: 16.3882, S: 0.1020},  // 13 years
        168: {L: -1.1444, M: 16.7532, S: 0.1030},  // 14 years
        180: {L: -1.1259, M: 17.1132, S: 0.1040},  // 15 years
        192: {L: -1.1063, M: 17.4463, S: 0.1048},  // 16 years
        204: {L: -1.0872, M: 17.7357, S: 0.1053},  // 17 years
        216: {L: -1.0693, M: 17.9750, S: 0.1054},  // 18 years
        228: {L: -1.0531, M: 18.1605, S: 0.1051}   // 19 years
    },
    // Female: age in months -> {L, M, S}
    'female': {
        60: {L: -1.1820, M: 15.0552, S: 0.1116},
        72: {L: -1.2067, M: 14.9821, S: 0.1110},
        84: {L: -1.2124, M: 15.0187, S: 0.1105},
        96: {L: -1.2028, M: 15.1631, S: 0.1101},
        108: {L: -1.1800, M: 15.3995, S: 0.1098},
        120: {L: -1.1475, M: 15.7136, S: 0.1096},
        132: {L: -1.1092, M: 16.0856, S: 0.1095},
        144: {L: -1.0685, M: 16.4877, S: 0.1095},
        156: {L: -1.0281, M: 16.8933, S: 0.1095},
        168: {L: -0.9896, M: 17.2775, S: 0.1095},
        180: {L: -0.9543, M: 17.6218, S: 0.1094},
        192: {L: -0.9231, M: 17.9123, S: 0.1092},
        204: {L: -0.8962, M: 18.1414, S: 0.1089},
        216: {L: -0.8738, M: 18.3095, S: 0.1086},
        228: {L: -0.8562, M: 18.4200, S: 0.1082}
    }
};

// Interpolate LMS values for exact age
function getLMS(sex, ageMonths) {
    const table = WHO_BMI_LMS[sex] || WHO_BMI_LMS['male'];
    const ages = Object.keys(table).map(Number).sort((a,b) => a-b);

    // Clamp to table range
    if (ageMonths <= ages[0]) return table[ages[0]];
    if (ageMonths >= ages[ages.length-1]) return table[ages[ages.length-1]];

    // Find surrounding ages
    let lower = ages[0], upper = ages[ages.length-1];
    for (let i = 0; i < ages.length - 1; i++) {
        if (ageMonths >= ages[i] && ageMonths <= ages[i+1]) {
            lower = ages[i];
            upper = ages[i+1];
            break;
        }
    }

    if (lower === upper) return table[lower];

    // Linear interpolation
    const t = (ageMonths - lower) / (upper - lower);
    const L = table[lower].L + t * (table[upper].L - table[lower].L);
    const M = table[lower].M + t * (table[upper].M - table[lower].M);
    const S = table[lower].S + t * (table[upper].S - table[lower].S);
    return {L, M, S};
}

// Calculate BMI-for-age Z-score using LMS method
function calcBMIZScore(bmi, sex, ageMonths) {
    const lms = getLMS(sex, ageMonths);
    const {L, M, S} = lms;
    if (L === 0) return (Math.log(bmi / M)) / S;
    return (Math.pow(bmi / M, L) - 1) / (L * S);
}

// Convert Z-score to percentile (using standard normal CDF approximation)
function zScoreToPercentile(z) {
    // Abramowitz & Stegun approximation
    const t = 1 / (1 + 0.2316419 * Math.abs(z));
    const d = 0.3989423 * Math.exp(-z * z / 2);
    const prob = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
    return z >= 0 ? 1 - prob : prob;
}

// Map BMI-for-age percentile to 5-level Indonesian fitness categories
function mapBMIPercentileToFitness(percentile, sex, ageMonths) {
    // WHO BMI-for-age categories (5-19 years):
    // Severe thinness: < 3rd percentile
    // Thinness: 3rd to < 15th percentile
    // Normal: 15th to < 85th percentile
    // Overweight: 85th to < 97th percentile
    // Obese: ≥ 97th percentile

    // Map to 5 Indonesian categories:
    // "Baik sekali" - Optimal normal (25th-75th percentile)
    // "Baik" - Normal (15th-85th percentile)
    // "Cukup" - Overweight (85th-97th) or Thinness (3rd-15th)
    // "Kurang" - Obese (≥97th) or Severe thinness (<3rd)
    // "Kurang sekali" - Extreme values

    if (percentile >= 0.97) return 'Kurang sekali';       // Obese
    if (percentile >= 0.85) return 'Kurang';              // Overweight
    if (percentile >= 0.25) return 'Baik sekali';         // Optimal normal
    if (percentile >= 0.15) return 'Baik';                // Normal
    if (percentile >= 0.03) return 'Cukup';               // Thinness
    return 'Kurang sekali';                               // Severe thinness
}

// ============================================================
// MAIN: Calculate kebugaran jasmani from BB, TB, tglLahir, jenisKelamin
// ============================================================
function hitungKebugaranJasmani(bb, tb, tglLahir, jenisKelamin) {
    // bb in kg, tb in cm
    const berat = parseFloat(String(bb).replace(',', '.')) || 0;
    const tinggi = parseFloat(String(tb).replace(',', '.')) || 0;

    if (berat <= 0 || tinggi <= 0) return ''; // Data kosong: jangan mengarang

    // Calculate BMI
    const tinggiM = tinggi / 100;
    const imt = berat / (tinggiM * tinggiM);

    // Get birth date
    const birthDate = tglLahir instanceof Date ? tglLahir : parseDateFlexible(tglLahir);
    if (!birthDate) return '';

    // Calculate age in months
    const ageMonths = getAgeMonths(birthDate);
    if (ageMonths < 60 || ageMonths > 228) {
        // Outside WHO reference range (5-19 years), use adult cutoffs as fallback
        if (imt >= 18.5 && imt <= 22.9) return 'Baik';
        if ((imt >= 17.0 && imt < 18.5) || (imt > 22.9 && imt <= 24.9)) return 'Cukup';
        if ((imt >= 16.0 && imt < 17.0) || (imt > 24.9 && imt <= 29.9)) return 'Kurang';
        return 'Kurang sekali';
    }

    // Determine sex for LMS table
    const sex = (jenisKelamin || '').toLowerCase().includes('perempuan') ? 'female' : 'male';

    // Calculate Z-score and percentile
    const zScore = calcBMIZScore(imt, sex, ageMonths);
    const percentile = zScoreToPercentile(zScore);

    // Map to fitness category
    return mapBMIPercentileToFitness(percentile, sex, ageMonths);
}

async function cariData(nikInput) {
    try {
        const target = normalizeNIK(nikInput);
        if (target.length !== 16) {
            showToast('NIK harus 16 digit', 'warning');
            return null;
        }

        const cari = (rows) => (rows || []).slice(1).find(row =>
            row && row.length >= 5 && row.some(col => normalizeNIK(col) === target));

        let row = cari(await ensureSheetData(false));
        // Tidak ketemu: unduh ulang sekali, siapa tahu datanya baru diinput
        if (!row) row = cari(await ensureSheetData(true));
        if (!row) return null;

        const cells = row.map(col => String(col || '').trim());
        const infoNik = parseInfoDariNIK(target);

        // Tanggal lahir: kolom V (index 21), cadangan dari NIK
        let tglLahir = parseDateFlexible(cells[21]);
        const tahunIni = new Date().getFullYear();
        if (!tglLahir || tglLahir.getFullYear() < tahunIni - 19 || tglLahir > new Date()) {
            tglLahir = infoNik ? parseDateFlexible(infoNik.tglLahir) : null;
        }

                return {
                    nik: target,
                    nama: cells[3] || '',
                    tglLahir: formatTanggal(tglLahir),
                    jenisKelamin: infoNik ? infoNik.jenisKelamin : '',
                    sistole: cells[24] || '',
                    diastole: cells[25] || '',
                    bb: cells[27] || '',
                    tb: cells[28] || '',
                    lp: cells[30] || '',
                    gula: cells[35] || '',
                    mata: cells[82] || 'Tidak',
                    
                    gigi: cells[53] || 'Tidak',                 
                    serumenKanan: cells[54] || 'Tidak ada',     
                    serumenKiri: cells[55] || 'Tidak ada',      
                    infeksiKanan: cells[56] || 'Tidak ada',     
                    infeksiKiri: cells[57] || 'Tidak ada',      
                    pendengaranKanan: cells[58] || 'Normal',    
                    pendengaranKiri: cells[59] || 'Normal',     
                    selaputKanan: cells[60] || 'Normal',        
                    selaputKiri: cells[61] || 'Normal',         
                    visusKanan: cells[62] || 'Normal',          
                    visusKiri: cells[63] || 'Normal',           
                    kacamata: cells[64] || 'Tidak',             
                    kusta: cells[65] || 'Tidak ada',            
                    skabies: cells[66] || 'Tidak ada',          
                    frambusia: cells[67] || 'Tidak ada',        
                    kebugaran: cells[68] || '',                 // kosong = dihitung dari IMT
                   
                    merokok: cells[69] || 'Tidak'               
                };
    } catch (error) {
        sendBotErrorLog("cariData_Anak", error.message || error);
        showToast(error.message || 'Gagal mengambil data', 'error');
        updateStatus("ERROR: " + (error.message || 'Cek koneksi'));
        return null;
    }
}

// ============================================================
// DOM INTERACTOR CORE
// ============================================================
function triggerClick(el) {
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    const rect = el.getBoundingClientRect();
    ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'].forEach(type => {
        el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, clientX: rect.left + 5, clientY: rect.top + 5 }));
    });
    el.click();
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

        if (element._valueTracker) element._valueTracker.setValue('');
        element.dispatchEvent(new Event('input', { bubbles: true }));
        element.dispatchEvent(new Event('change', { bubbles: true }));
        element.dispatchEvent(new Event('blur', { bubbles: true }));
        element.blur();
    } catch (e) {}
}

// ============================================================
// SURVEYJS ENGINE HELPERS
// ============================================================
async function selectDropdownSurveyJS(optionText) {
    if (!BOT_RUNNING) return false;
    const dropdownTrigger = document.querySelector('.sd-dropdown, .sv-dropdown');
    if (!dropdownTrigger) return false;

    dropdownTrigger.click();
    await sleep(1200);

    const allOptions = [...document.querySelectorAll('.sv-list__item-body, .sd-list__item-body')];
    const target = String(optionText).toLowerCase().trim();
    const teks = el => (el.innerText || '').toLowerCase().trim();
    const targetOpt = allOptions.find(el => teks(el) === target) ||
        allOptions.find(el => teks(el).includes(target) && !(target.startsWith('ada') && teks(el).includes('tidak')));

    if (targetOpt) {
        targetOpt.click();
        await sleep(800);
        return true;
    }
    dropdownTrigger.click();
    return false;
}

async function isiDropdownSurveyJS(soalSelector, optionText) {
    if (!BOT_RUNNING) return false;
    const questions = [...document.querySelectorAll('.sd-question, .sv-question')];
    const targetQ = questions.find(q => (q.innerText || '').toLowerCase().includes(soalSelector.toLowerCase()));
    if (!targetQ) return false;

    const valEl = targetQ.querySelector('.sd-dropdown__value, input.sd-dropdown__filter-string-input');
    if (valEl && (valEl.value || valEl.innerText || '').toLowerCase().includes(optionText.toLowerCase())) return true;

    const dropdownTrigger = targetQ.querySelector('.sd-dropdown, .sv-dropdown');
    if (!dropdownTrigger) return false;

    dropdownTrigger.scrollIntoView({ behavior: 'smooth', block: 'center' });
    dropdownTrigger.click();
    await sleep(850);

    const allOptions = [...document.querySelectorAll('.sv-list__item-body, .sd-list__item-body')];
    const targetOpt = allOptions.find(el => el.offsetParent !== null && (el.innerText || '').toLowerCase().includes(optionText.toLowerCase()));

    if (targetOpt) {
        targetOpt.click();
        await sleep(800);
        return true;
    }
    dropdownTrigger.click();
    return false;
}

async function pilihSemuaRadioLimit(text, limit = 99, exact = false) {
    let clicked = 0;
    const items = [...document.querySelectorAll('label, .ant-radio-wrapper, .sd-item, .sv-item')];

    for (const el of items) {
        if (!BOT_RUNNING || clicked >= limit) break;
        const txt = (el.innerText || '').trim().toLowerCase();
        const target = text.toLowerCase();
        const isMatch = exact ? (txt === target) : (txt.includes(target) && !(target === 'ada' && txt.includes('tidak')));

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

// ============================================================
// FORM HANDLERS (PER TARGET)
// ============================================================
// ============================================================
// TELINGA & MATA - HYBRID (BALITA/PRASEKOLAH + ANAK SEKOLAH)
// Setiap pertanyaan dibaca satu per satu, termasuk versi kanan & kiri.
// ============================================================
function getJudulSoal(q) {
    const el = q.querySelector('.sd-question__title, .sv-question__title, h5');
    return ((el || q).textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();
}

function jawabanTelingaMata(judul, data) {
    const has = (t) => judul.includes(t);
    const sisi = has('kiri') ? 'Kiri' : 'Kanan';
    const val = (k) => String(data[k] || '').trim().toLowerCase();
    const normal = (k) => val(k).includes('normal') && !val(k).includes('tidak');
    const tidak = (k) => val(k).includes('tidak') || val(k) === 'false';
    const mataYa = val('mata') === 'ya';

    // dropdown = teks opsi form Balita; radio = jenis jawaban form Anak Sekolah
    if (has('daya dengar')) return { dropdown: normal('pendengaran' + sisi) ? 'sesuai umur' : val('pendengaran' + sisi) };
    if (has('daya lihat')) {
        const v = val('visus' + sisi);
        if (mataYa || v.includes('kurang') || v.includes('indikasi')) return { dropdown: 'anak kurang' };
        return { dropdown: normal('visus' + sisi) ? 'anak baik' : v };
    }
    if (has('kacamata')) return { radio: tidak('kacamata') ? 'tidak' : 'ya' };
    if (has('tajam penglihatan')) return { radio: normal('visus' + sisi) ? 'normal' : 'indikasi' };
    if (has('gangguan pendengaran')) return { radio: normal('pendengaran' + sisi) ? 'normal' : 'indikasi' };
    if (has('serumen')) {
        const t = tidak('serumen' + sisi);
        return { radio: t ? 'tidak ada' : 'serumen', dropdown: t ? 'tidak ada serumen' : val('serumen' + sisi) };
    }
    if (has('infeksi')) {
        const t = tidak('infeksi' + sisi);
        return { radio: t ? 'tidak ada' : 'infeksi', dropdown: t ? 'tidak ada infeksi' : val('infeksi' + sisi) };
    }
    if (has('selaput') || has('pupil putih')) {
        const n = normal('selaput' + sisi);
        return { radio: n ? 'normal' : 'curiga', dropdown: n ? 'normal' : val('selaput' + sisi) };
    }
    return null;
}

async function klikRadioSoal(q, jenis) {
    const radios = [...q.querySelectorAll('input[type="radio"]')];
    // Jangan menimpa jawaban yang sudah ada (misalnya koreksi manual petugas)
    if (radios.some(r => r.checked)) return true;

    const teks = r => ((r.closest('label') || r.parentElement)?.textContent || '').trim().toLowerCase();
    const cocok = (t) => {
        if (jenis === 'ya') return /^ya\b/.test(t);
        if (jenis === 'tidak' || jenis === 'tidak ada') return t.startsWith('tidak');
        return t.includes(jenis) && !t.includes('tidak');
    };
    const target = radios.find(r => cocok(teks(r)));
    if (!target) return false;

    target.scrollIntoView({ block: 'center' });
    target.click();
    await sleep(500);
    return target.checked;
}

async function isiDropdownSoal(q, opsi) {
    const trigger = q.querySelector('.sd-dropdown, .sv-dropdown');
    if (!trigger || !opsi) return false;
    const sekarang = q.querySelector('.sd-dropdown__value, input.sd-dropdown__filter-string-input');
    if (sekarang && (sekarang.value || sekarang.innerText || '').trim()) return true;

    trigger.scrollIntoView({ block: 'center' });
    trigger.click();
    await sleep(900);
    const opts = [...document.querySelectorAll('.sv-list__item-body, .sd-list__item-body')].filter(el => el.offsetParent !== null);
    const teks = el => (el.innerText || '').trim().toLowerCase();
    const target = opts.find(el => teks(el) === opsi) || opts.find(el => teks(el).includes(opsi));
    if (target) { target.click(); await sleep(700); return true; }
    trigger.click();
    await sleep(300);
    return false;
}

async function handleTelingaMata(data) {
    try {
        updateStatus('MENGISI: SKRINING TELINGA & MATA...');
        await sleep(800);

        const soal = [...document.querySelectorAll('.sd-question, .sv-question')].filter(q => q.offsetParent !== null);
        const gagal = [];

        for (let i = 0; i < soal.length; i++) {
            if (!BOT_RUNNING) return;
            const q = soal[i];
            const judul = getJudulSoal(q);
            const jawab = jawabanTelingaMata(judul, data);
            let ok = false;

            if (jawab && q.querySelector('.sd-dropdown, .sv-dropdown')) {
                ok = await isiDropdownSoal(q, jawab.dropdown);
            } else if (jawab && jawab.radio) {
                ok = await klikRadioSoal(q, jawab.radio);
            }
            if (!ok) gagal.push(judul);
        }

        if (gagal.length) {
            console.log('[handleTelingaMata] Belum terisi:', gagal);
            showToast(`${gagal.length} soal Telinga & Mata belum terisi, cek manual`, 'warning');
            sendBotErrorLog('handleTelingaMata_BelumTerisi', gagal.join(' | '));
        }
    } catch (e) { sendBotErrorLog("handleTelingaMata", e.message); }
}

// Helper: Pilih radio button berdasarkan teks pertanyaan dan teks pilihan
async function pilihRadioByQuestion(questionText, optionText) {
    if (!BOT_RUNNING) return false;
    const questions = [...document.querySelectorAll('.sd-question, .sv-question, .sd-element')].filter(q => q.offsetParent !== null);
    const targetQ = questions.find(q => (q.innerText || '').toLowerCase().includes(questionText.toLowerCase()));
    if (!targetQ) {
        console.log('[pilihRadioByQuestion] Question not found:', questionText);
        return false;
    }

    const radios = targetQ.querySelectorAll('input[type="radio"]');
    for (const radio of radios) {
        const label = radio.closest('label') || radio.parentElement;
        const labelText = (label?.innerText || '').toLowerCase().trim();
        if (labelText.includes(optionText.toLowerCase())) {
            if (!radio.checked) {
                radio.click();
                radio.dispatchEvent(new Event('change', { bubbles: true }));
                radio.dispatchEvent(new Event('input', { bubbles: true }));
                await sleep(400);
            }
            return true;
        }
    }
    console.log('[pilihRadioByQuestion] Option not found:', optionText, 'in question:', questionText);
    return false;
}

async function handlePemeriksaanGigi(data) {
    updateStatus('MENGISI TAHAP: PEMERIKSAAN GIGI...');
    await sleep(1000);
    if (!BOT_RUNNING) return;
    
    let rawGigi = (data.gigi || '').toLowerCase().trim();
    let targetValue = '';

    if (rawGigi.includes('tidak') || rawGigi === '0' || rawGigi === '-' || rawGigi === '') {
        targetValue = 'tidak ada';
    } else if (rawGigi.includes('>')) {
        targetValue = '>3';
    } else {
        const match = rawGigi.match(/\d+/);
        if (match) {
            const num = parseInt(match[0]);
            if (num > 3) {
                targetValue = '>3';
            } else {
                targetValue = String(num); 
            }
        } else {
            targetValue = 'tidak ada';
        }
    }

    const radios = [...document.querySelectorAll('input[type="radio"]')];
    
    if (radios.length > 0) {
        for (const radio of radios) {
            const wrapper = radio.closest('.sd-item, .sv-item, label, .ant-radio-wrapper') || radio.parentElement;
            const txt = (wrapper.innerText || wrapper.textContent || '').trim().toLowerCase();

            let isMatch = false;
            if (targetValue === 'tidak ada') {
                isMatch = txt.includes('tidak ada');
            } else if (targetValue === '>3') {
                isMatch = txt.includes('>3');
            } else {
                isMatch = (txt === targetValue); 
            }

            if (isMatch) {
                wrapper.scrollIntoView({ behavior: 'smooth', block: 'center' });
                await sleep(300);
                if (!radio.checked) {
                    triggerClick(wrapper); 
                    await sleep(200);
                    triggerClick(radio);   
                    
                    radio.checked = true;  
                    radio.dispatchEvent(new Event('change', { bubbles: true }));
                    radio.dispatchEvent(new Event('input', { bubbles: true }));
                }
                break; 
            }
        }
    } 
    else {
        const dropdowns = [...document.querySelectorAll('.sd-dropdown, .sv-dropdown')];
        for (let pakaiDropdown of dropdowns) {
            if (pakaiDropdown.offsetParent === null) continue;
            
            pakaiDropdown.scrollIntoView({ behavior: 'smooth', block: 'center' });
            await sleep(300);

            const teksKotak = (pakaiDropdown.innerText || '').toLowerCase().trim();
            let isAlreadyFilled = false;
            
            if (targetValue === 'tidak ada' && teksKotak.includes('tidak ada')) isAlreadyFilled = true;
            else if (targetValue === '>3' && teksKotak.includes('>3')) isAlreadyFilled = true;
            else if (teksKotak === targetValue) isAlreadyFilled = true;

            if (!isAlreadyFilled) {
                triggerClick(pakaiDropdown);
                await sleep(1000);

                const allOptions = [...document.querySelectorAll('.sv-list__item-body, .sd-list__item-body, .sv-list__item, .sd-list__item')]
                    .filter(el => el.offsetParent !== null);
                
                const targetOpt = allOptions.find(el => {
                    const txt = (el.innerText || '').toLowerCase().trim();
                    if (targetValue === 'tidak ada') return txt.includes('tidak ada');
                    if (targetValue === '>3') return txt.includes('>3');
                    return txt === targetValue;
                });

                if (targetOpt) {
                    triggerClick(targetOpt);
                    await sleep(1000);
                } else {
                    triggerClick(pakaiDropdown);
                    await sleep(500);
                }
            }
        }
    }
}

async function handleKebugaran(data) {
    const hasil = String(data.kebugaran || '').trim() ||
        hitungKebugaranJasmani(data.bb, data.tb, data.tglLahir, data.jenisKelamin);
    if (!hasil) { showToast('Kebugaran: BB/TB kosong, isi manual', 'warning'); return; }
    const target = hasil.toLowerCase();
    const teks = el => (el?.textContent || '').trim().toLowerCase();
    const pilih = (list, ambil) => list.find(x => teks(ambil(x)) === target) || list.find(x => teks(ambil(x)).startsWith(target));

    const radios = [...document.querySelectorAll('.sd-question input[type="radio"], .sv-question input[type="radio"]')];
    if (radios.length) {
        const r = pilih(radios, x => x.closest('label') || x.parentElement);
        if (r && !r.checked) { r.click(); await sleep(500); }
        return;
    }
    const q = document.querySelector('.sd-dropdown, .sv-dropdown')?.closest('.sd-question, .sv-question');
    if (!q) return;
    q.querySelector('.sd-dropdown, .sv-dropdown').click();
    await sleep(1000);
    const opts = [...document.querySelectorAll('.sv-list__item-body, .sd-list__item-body')].filter(el => el.offsetParent !== null);
    const opt = pilih(opts, x => x);
    if (opt) { opt.click(); await sleep(700); }
}

// ============================================================
// FORM VALIDATION & SUBMIT
// ============================================================
async function klikKirim() {
    try {
        if (!BOT_RUNNING) return false;
        updateStatus('Mengirim data form...');
        await sleep(800);

        const btn = document.querySelector('.sd-navigation__complete-btn') ||
            [...document.querySelectorAll('button')].find(b => (b.innerText || '').toLowerCase().includes('kirim'));
        if (!btn) { updateStatus('Tombol kirim tidak ketemu!'); return false; }

        const currentUrl = location.href;
        btn.click();
        updateStatus('Menunggu respon validasi...');

        let isSuccess = false;
        for (let i = 0; i < 8; i++) {
            if (!BOT_RUNNING) return false;
            await sleep(500);
            if (location.href !== currentUrl || !document.body.contains(btn)) {
                isSuccess = true;
                break;
            }
        }

        if (isSuccess) {
            updateStatus('Kirim Berhasil! Berpindah halaman...');
            await sleep(1000);
            return true;
        } else {
            updateStatus('⚠️ Validasi Gagal!\nCek tanda merah pada soal yang belum terjawab.');
            sendBotErrorLog("klikKirim_Anak_Validasi", "Formulir gagal tervalidasi oleh sistem Kemenkes (merah).");
            return false;
        }
    } catch (e) {
        sendBotErrorLog("klikKirim_Anak", e.message);
        return false;
    }
}

// ============================================================
// MAIN FORM FILLER (GIANT SWITCH BY PAGE TITLE)
// ============================================================
async function autoContinueForm() {
    try {
        const data = await loadBOT();
        if (!data) { updateStatus('IDLE\nSiap Digunakan'); return; }

        BOT_RUNNING = true;
        updateStatus('MENUNGGU FORM DIMUAT...');

        for (let i = 0; i < 10; i++) {
            if (!BOT_RUNNING) return;
            if (document.querySelector('.sd-question, .sv-question, input')) break;
            await sleep(800);
        }
        await sleep(800);
        if (!BOT_RUNNING) return;

        const title = document.body.innerText.toLowerCase();
        const realInputs = [...document.querySelectorAll('input')].filter(el =>
            (!el.type || el.type === 'text' || el.type === 'number') &&
            !el.closest('.ant-select') && !el.closest('.sd-dropdown')
        );

        let currentId = null;

        if (title.includes('telinga dan mata')) {
            currentId = 'telinga_mata';
            await handleTelingaMata(data);
        }
        else if (title.includes('skrining pertumbuhan - balita') || title.includes('balita dan anak prasekolah')) {
            currentId = 'gizi_balita';
            updateStatus('MENGISI TAHAP: SKRINING PERTUMBUHAN BALITA');
            const inputBB = document.querySelector('input[placeholder*="kilogram" i]') || realInputs[0];
            if (inputBB) forceInject(inputBB, data.bb); await sleep(800);
            const inputTB = document.querySelector('input[placeholder*="tinggi badan" i]') || realInputs[1];
            if (inputTB) forceInject(inputTB, data.tb); await sleep(800);
            await isiDropdownSurveyJS('posisi pengukuran', 'berdiri'); await sleep(800);
            await isiDropdownSurveyJS('lingkar kepala', 'normal'); await sleep(800);
        }
        else if (title.includes('gizi anak') || title.includes('imt/u')) {
            currentId = 'gizi';
            updateStatus('MENGISI TAHAP: GIZI ANAK');
            const inputBB = document.querySelector('input[placeholder*="satuan kg" i]') ||
                document.querySelector('input[placeholder*="Berat Badan" i]') || realInputs[0];
            const inputTB = document.querySelector('input[placeholder*="tinggi badan" i]') || realInputs[1];
            const inputLP = realInputs.find(el => (el.placeholder || '').toLowerCase().includes('hasil pengukuran') &&
                !(el.placeholder || '').toLowerCase().includes('tinggi badan')) || realInputs[2];
            if (inputBB) forceInject(inputBB, data.bb); await sleep(800);
            if (inputTB) forceInject(inputTB, data.tb); await sleep(800);
            if (inputLP) forceInject(inputLP, data.lp); await sleep(850);
        }
        else if (title.includes('pemeriksaan gula darah anak')) {
            currentId = 'gula';
            updateStatus('MENGISI TAHAP: PEMERIKSAAN GULA DARAH ANAK');
            await pilihSemuaRadioLimit('tidak', 99, true); await sleep(800);
            const inputGula = document.querySelector('input[placeholder*="Isi sesuai hasil" i]') || realInputs[0];
            if (inputGula) forceInject(inputGula, data.gula); await sleep(800);
        }
        else if (title.includes('tekanan darah anak')) {
            currentId = 'tensi';
            updateStatus('MENGISI TAHAP: TEKANAN DARAH ANAK');
            await pilihSemuaRadioLimit('tidak', 99, true); await sleep(800);
            const inSistol = document.querySelector('input[placeholder*="Sistolik" i]') || realInputs[0];
            const inDiastol = document.querySelector('input[placeholder*="Diastolik" i]') || realInputs[1];
            if (inSistol) forceInject(inSistol, data.sistole); await sleep(800);
            if (inDiastol) forceInject(inDiastol, data.diastole); await sleep(850);
        }
        else if (title.includes('x-ray tb')) {
            currentId = 'tb';
            updateStatus('MENGISI TAHAP: TUBERKULOSIS ANAK');
            await pilihSemuaRadioLimit('tidak batuk', 1, false); await sleep(800);
            await pilihSemuaRadioLimit('tidak', 99, true); await sleep(800);
        }
        else if (title.includes('frambusia') || title.includes('kusta') || title.includes('skabies')) {
            currentId = title.includes('frambusia') ? 'frambusia' : title.includes('kusta') ? 'kusta' : 'skabies';
            updateStatus('MENGISI TAHAP: ' + currentId.toUpperCase());
            await pilihSemuaRadioLimit(data[currentId], 99, false);
            await selectDropdownSurveyJS(data[currentId]);
        }
        else if (title.includes('pemeriksaan gigi')) { currentId = 'gigi'; await handlePemeriksaanGigi(data); }
        else if (title.includes('kebugaran jasmani')) {
            currentId = 'jasmani';
            updateStatus('MENGISI TAHAP: KEBUGARAN JASMANI');
            await handleKebugaran(data); await sleep(800);
        }
        else if (title.includes('merokok') || title.includes('kadar co')) {
            currentId = 'merokok';
            updateStatus('MENGISI TAHAP: MEROKOK / KADAR CO');
            await pilihSemuaRadioLimit(data.merokok, 99, false);
            await selectDropdownSurveyJS(data.merokok); await sleep(800);
        }

        // Fallback: match by TARGETS list
        if (!currentId) {
            const foundTarget = CONFIG.TARGETS.find(t => title.includes(t.txt));
            if (foundTarget) {
                currentId = foundTarget.id;
                updateStatus(`MENGISI TAHAP: ${foundTarget.txt.toUpperCase()}`);
            }
        }

        if (!BOT_RUNNING) return;
        if (!currentId) {
            updateStatus('Form tidak dikenali.\nIsi dan kirim manual.');
            return;
        }
        await addCompleted(currentId);

        // Check for "Simpan" button (final save on main page) vs "Kirim" (form submit)
        let finalSaveBtn = Array.from(document.querySelectorAll('button')).find(el =>
            el.innerText.includes('Simpan') && !el.className.includes('sd-navigation')
        );
        if (finalSaveBtn && !document.querySelector('.sd-navigation__complete-btn')) {
            finalSaveBtn.click();
            await clearBOT();
            await clearCompleted();
            await gmDelete(CONFIG.STORAGE.PASIEN_AKTIF);
            playSound('selesai');
            updateStatus('Data Anak Berhasil Disimpan & Selesai!\nSilakan pilih menu selanjutnya.');
            await syncUI();
            showToast("Bot Anak sukses input semua pemeriksaan!", "success");
        } else {
            await klikKirim();
        }
    } catch (e) {
        sendBotErrorLog("autoContinueForm_GiantSwitch_Anak", e.message || e);
        updateStatus("Melewati error, mencoba antrean lain...");
    }
}

// ============================================================
// TRACKER ROUTER (SMART DOM TRAVERSAL)
// ============================================================
async function getNextTargetAsync() {
    try {
        const completed = await getCompleted();
        const formRows = [...document.querySelectorAll('div[id^="rowfrm" i], div[id^="row-frm" i]')];

        for (const row of formRows) {
            const allElements = [...row.querySelectorAll('*')];
            let actionBtn = allElements.find(el => {
                const txt = (el.innerText || el.textContent || '').trim().toLowerCase();
                return (txt === 'input data' || txt === 'ubah data') && el.children.length === 0;
            });

            if (!actionBtn) {
                actionBtn = allElements.find(el => (el.innerText || '').trim().toLowerCase().includes('input data'));
            }
            if (!actionBtn) continue;

            // Traverse up to grid row container (Kemenkes layout)
            let rowContainer = row.closest('.grid') || row.closest('.border-y-solid') || row.parentElement?.parentElement;
            if (!rowContainer) continue;

            // Title column is usually col-span-2
            const titleCol = rowContainer.querySelector('.col-span-2') || rowContainer;
            const txt = (titleCol.innerText || '').replace(/\s+/g, ' ').trim().toLowerCase();

            const found = CONFIG.TARGETS.find(t => txt.includes(t.txt));
            if (found && !completed.includes(found.id)) {
                return { btn: actionBtn, id: found.id, title: found.txt };
            }
        }
        return null;
    } catch (e) {
        sendBotErrorLog("getNextTarget_Anak", e.message || e);
        return null;
    }
}

async function mainLoopCKG(data) {
    try {
        updateStatus('MENCARI ANTRIAN...');
        await sleep(1000);

        let nextItem = await getNextTargetAsync();
        if (!nextItem) { await sleep(1000); nextItem = await getNextTargetAsync(); }

        if (!BOT_RUNNING) return;
        if (!nextItem) {
            await clearBOT();
            await clearCompleted();
            BOT_RUNNING = false;
            await gmDelete(CONFIG.STORAGE.PASIEN_AKTIF);
            playSound('selesai');
            updateStatus('SELESAI SEMUA PEMERIKSAAN\nSilakan pilih menu selanjutnya.');
            await syncUI();
            showToast("BOT ANAK/REMAJA SUKSES INPUT SEMUA PEMERIKSAAN!", "success");
            return;
        }

        updateStatus('MEMBUKA TARGET:\n' + nextItem.title.toUpperCase());
        await sleep(800);
        triggerClick(nextItem.btn);
    } catch (e) {
        sendBotErrorLog("mainLoopCKG_Anak", e.message || e);
        await sleep(2000);
    }
}

// ============================================================
// UI (MODERN, DRAGGABLE, ESTAFET-AWARE)
// ============================================================
function updateStatus(text) {
    const el = document.getElementById('bot-status');
    if (el) el.innerText = text;
}

async function stopBOT() {
    BOT_RUNNING = false;
    await clearBOT();
    await clearCompleted();
    await gmDelete(CONFIG.STORAGE.LAST_NIK);
    updateStatus('BOT DIHENTIKAN. DATA DIRESET.');
    showToast("Proses bot dihentikan secara paksa.", "warning");
    await syncUI();
}

async function syncUI() {
    const data = await loadBOT();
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
        let lastNik = await gmGet(CONFIG.STORAGE.LAST_NIK);
        if (lastNik) {
            estafetWrap.style.display = 'flex';
            if (inputNik.value === '') inputNik.value = lastNik;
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
    if (document.getElementById(CONFIG.UI_ID)) return;
    const box = document.createElement('div');
    box.id = CONFIG.UI_ID;
    box.innerHTML = `
        <div id="drag-handle">INPUT CKG BALITA, ANAK & REMAJA - CIJERAH</div>
        <div id="bot-status">Menyiapkan Database, Klik Start !...</div>
        <input id="nik-bot" placeholder="Masukkan NIK">
        <div id="btn-wrap">
            <button id="run-bot">START</button><button id="stop-bot">BATAL</button>
        </div>
        <div id="cache-wrap" style="display:flex; gap:8px; margin-top:8px;">
            <button id="btn-refresh-cache" style="flex:1; background:#f59e0b; color:#fff; border:none; padding:8px; border-radius:8px; cursor:pointer; font-weight:bold; transition:0.2s; box-shadow:0 2px 5px rgba(0,0,0,0.5);">🔄 REFRESH DATA</button>
            <button id="btn-clear-cache" style="flex:1; background:#ef4444; color:#fff; border:none; padding:8px; border-radius:8px; cursor:pointer; font-weight:bold; transition:0.2s; box-shadow:0 2px 5px rgba(0,0,0,0.5);">🗑️ CLEAR CACHE</button>
        </div>
        <div id="estafet-wrap" style="display:none; gap:8px; margin-top:8px;">
            <button id="btn-to-skrining" style="flex:1; background:#3b82f6; color:#fff; border:none; padding:8px; border-radius:8px; cursor:pointer; font-weight:bold; transition:0.2s; box-shadow:0 2px 5px rgba(0,0,0,0.5);">⏮️ SKRINING</button>
            <button id="btn-to-daftar" style="flex:1; background:#6b7280; color:#fff; border:none; padding:8px; border-radius:8px; cursor:pointer; font-weight:bold; transition:0.2s; box-shadow:0 2px 5px rgba(0,0,0,0.5);">🔙 DAFTAR</button>
        </div>
    `;

    const style = document.createElement('style');
    style.textContent = `
        #auto-ckg-ui {
            position: fixed; top: 100px; right: 20px; width: 300px;
            background: rgba(15, 15, 15, 0.95); backdrop-filter: blur(15px);
            border: 1px solid rgba(255, 204, 0, 0.5); border-radius: 16px;
            z-index: 2147483647; padding: 15px; box-shadow: 0 8px 32px rgba(0,0,0,0.5);
            font-family: 'Segoe UI', sans-serif; color: white; cursor: default;
        }
        #drag-handle {
            padding: 5px; text-align: center; font-weight: bold; color: #ffcc00;
            cursor: move; margin-bottom: 10px; border-bottom: 1px solid #333;
        }
        #bot-status {
            background: rgba(0,0,0,0.4); border-radius: 8px; padding: 10px; font-weight:bold;
            min-height: 50px; margin-bottom: 10px; color: #ffcc00; display:flex; align-items:center; justify-content:center;
            font-size: 13px; text-align: center; white-space: pre-wrap;
        }
        #nik-bot {
            width: 100%; box-sizing: border-box; padding: 10px; border: 1px solid #ffcc00; outline:none; font-weight:bold; text-align:center;
            border-radius: 8px; background: #000; color: #ffcc00; margin-bottom: 10px;
        }
        #btn-wrap { display: flex; gap: 8px; }
        #run-bot, #stop-bot {
            flex: 1; border: none; padding: 10px; border-radius: 8px; box-shadow:0 2px 5px rgba(0,0,0,0.5);
            font-weight: bold; cursor: pointer; transition: 0.2s;
        }
        #run-bot { background: #ffcc00; color: #000; }
        #run-bot:hover { background: #e6b800; }
        #stop-bot { background: #ff4444; color: white; }
        #stop-bot:hover { background: #cc0000; }
        #btn-to-skrining:hover { background: #2563eb; }
        #btn-to-daftar:hover { background: #4b5563; }
    `;
    document.head.appendChild(style);
    document.body.appendChild(box);

    // Draggable
    const handle = document.getElementById('drag-handle');
    if (handle) {
        let isDragging = false, offsetX, offsetY;
        handle.onmousedown = (e) => { isDragging = true; offsetX = e.clientX - box.offsetLeft; offsetY = e.clientY - box.offsetTop; box.style.opacity = "0.8"; };
        document.onmousemove = (e) => { if (isDragging) { box.style.left = (e.clientX - offsetX) + 'px'; box.style.top = (e.clientY - offsetY) + 'px'; box.style.right = 'auto'; } };
        document.onmouseup = () => { isDragging = false; box.style.opacity = "1"; };
    }

    // START - async handler
    document.getElementById('run-bot').onclick = async () => {
        if (BOT_RUNNING) { showToast("Bot masih berjalan!", "warning"); return; }
        const nik = document.getElementById('nik-bot').value;
        if (!nik) { showToast("Masukkan NIK pasien!", "warning"); return; }

        updateStatus('MENGAMBIL DATA SPREADSHEET...');
        const data = await cariData(nik);
        if (!data) {
            showToast("Data Pasien Anak tidak ditemukan!", "error");
            return updateStatus('DATA TIDAK DITEMUKAN');
        }

        BOT_RUNNING = true;
        SUPERVISOR_BUSY = true;
        formSelesaiDiproses = '';
        await saveBOT(data);
        await clearCompleted();
        await syncUI();

        updateStatus('MEMULAI BOT ANAK...');
        showToast("Memulai Injeksi Form Input Anak...", "info");
        await sleep(500);
        await mainLoopCKG(data);
        jedaSampai = Date.now() + 8000;
        SUPERVISOR_BUSY = false;
    };

    // STOP - async handler
    document.getElementById('stop-bot').onclick = async () => {
        await stopBOT();
    };

    document.getElementById('btn-refresh-cache').onclick = async () => {
        try {
            await ensureSheetData(true);
            showToast('Data spreadsheet diperbarui', 'success');
            updateStatus('Database Siap!');
        } catch (e) { showToast(e.message, 'error'); }
    };
    document.getElementById('btn-clear-cache').onclick = clearSheetCache;

    // ESTAFET -> SKRINING - async handler
    const btnSkrining = document.getElementById('btn-to-skrining');
    if (btnSkrining) {
        btnSkrining.onclick = async () => {
            const nik = document.getElementById('nik-bot').value;
            if (!confirm('Anda yakin ingin kembali ke Modul SKRINING?')) return;

            await clearBOT(); await clearCompleted(); await gmDelete(CONFIG.STORAGE.LAST_NIK);
            await gmSet(CONFIG.STORAGE.PASIEN_AKTIF, JSON.stringify({ nik: nik, kategori: 'skrining' }));
            await gmSet(CONFIG.STORAGE.CKG_MODE, 'skrining');

            updateStatus('Beralih ke Skrining...');
            showToast("Beralih ke Modul Skrining...", "success");
            setTimeout(() => location.reload(), 500);
        };
    }

    // ESTAFET -> DAFTAR - async handler
    const btnDaftar = document.getElementById('btn-to-daftar');
    if (btnDaftar) {
        btnDaftar.onclick = async () => {
            if (!confirm('Anda yakin ingin mereset memori dan kembali ke daftar awal?')) return;

            await clearBOT(); await clearCompleted(); await gmDelete(CONFIG.STORAGE.LAST_NIK);
            await gmDelete(CONFIG.STORAGE.PASIEN_AKTIF);
            await gmSet(CONFIG.STORAGE.CKG_MODE, 'daftar');

            updateStatus('Membersihkan data & memuat ulang...');
            showToast("Beralih ke Modul Pendaftaran...", "success");
            setTimeout(() => location.reload(), 500);
        };
    }

    syncUI(); // fire-and-forget is fine here, it's async internally
}

// ============================================================
// INIT / AUTO RESUME SUPERVISOR
// ============================================================
// Ensure UI exists
setInterval(createUI, 1000);

// Supervisor loop: handles form pages & main page resume
setInterval(async () => {
    if (SUPERVISOR_BUSY || Date.now() < jedaSampai) return;
    SUPERVISOR_BUSY = true;
    try {
        const soal = document.querySelector('.sd-question, .sv-question');
        const isMainPage = !soal && !!document.querySelector('div[id^="rowfrm" i], div[id^="row-frm" i]');
        let data = await loadBOT();

        if (soal) {
            // Satu form hanya diproses sekali, supaya tidak looping saat validasi gagal
            const kunci = location.href + '|' + soal.textContent.slice(0, 80);
            if (data && kunci !== formSelesaiDiproses) {
                formSelesaiDiproses = kunci;
                BOT_RUNNING = true;
                await autoContinueForm();
            }
        } else if (isMainPage) {
            formSelesaiDiproses = '';
            const estafetRaw = await gmGet(CONFIG.STORAGE.PASIEN_AKTIF);
            if (estafetRaw && !data) {
                const estafet = JSON.parse(estafetRaw);
                if (estafet.kategori === 'anak') {
                    await gmDelete(CONFIG.STORAGE.PASIEN_AKTIF);
                    updateStatus('Estafet Anak Diterima. Mengunduh data...');
                    data = await cariData(estafet.nik);
                    if (data) { await saveBOT(data); playSound('sukses'); }
                }
            }
            if (data) {
                BOT_RUNNING = true;
                updateStatus('MELANJUTKAN OTOMATIS...\nMencari Form Berikutnya');
                await mainLoopCKG(data);
                jedaSampai = Date.now() + 8000;
            }
        }
    } catch (e) {
        sendBotErrorLog("Interval_Supervisor_Anak", e.message || e);
    } finally {
        SUPERVISOR_BUSY = false;
    }
}, 2000);
