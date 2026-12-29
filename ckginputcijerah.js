(function () {
'use strict';

/* =========================================================
   CONFIG
========================================================= */
const SHEET_ID = '17zbvari4OsXTKScnLnlr7x503jHIqBbT';
const GIDS = ['264423006'];   // bisa lebih dari satu: ['111', '222']

// Nomor kolom mulai dari 0 (A=0, B=1, dst). Isi sesuai sheet Anda.
// null = tidak diambil dari sheet.
const KOLOM_TAMBAHAN = {
    merokok: null,
    skilasKog1: null,
    skilasKog2: null
};

let BOT_RUNNING = false;

const TARGETS = [
    { id: 'gizi', txt: 'gizi (bb' },
    { id: 'gula', txt: 'gula darah' },
    { id: 'tensi', txt: 'tekanan darah' },
    { id: 'frambusia', txt: 'frambusia' },
    { id: 'kusta', txt: 'kusta' },
    { id: 'skabies', txt: 'skabies' },
    { id: 'telinga_mata', txt: 'telinga dan mata' },
    { id: 'karies', txt: 'karies' },
    { id: 'periodontal', txt: 'periodontal' },
    { id: 'puma', txt: 'puma' },
    { id: 'kanker_paru', txt: 'skrining kanker paru' },
    { id: 'skilas_kog', txt: 'penurunan kognitif' },
    { id: 'skilas_mob', txt: 'mobilisasi' },
    { id: 'skilas_mob_alt', txt: 'tingkat kemandirian' },
    { id: 'skilas_mal', txt: 'malnutrisi' },
    { id: 'skilas_dep', txt: 'depresi' },
    { id: 'skilas_dep_alt', txt: 'emosional' }
];

const sleep = ms => new Promise(r => setTimeout(r,ms));
function normalizeNIK(v) { return String(v || '').replace(/\D/g,''); }

/* =========================================================
   SESSION & DYNAMIC TRACKER
========================================================= */
const WAKTU_KEDALUWARSA = 60 * 60 * 1000; // 60 menit

function saveBOT(data) {
    const payload = { waktuSimpan: Date.now(), dataPasien: data };
    try { GM_setValue('AUTO_CKG_DATA', JSON.stringify(payload)); }
    catch(e) { localStorage.setItem('AUTO_CKG_DATA', JSON.stringify(payload)); }
}

function loadBOT() {
    let raw;
    try { raw = GM_getValue('AUTO_CKG_DATA'); }
    catch(e) { raw = localStorage.getItem('AUTO_CKG_DATA'); }

    if (!raw) return null;

    try {
        const payload = JSON.parse(raw);
        if (payload.waktuSimpan) {
            if (Date.now() - payload.waktuSimpan > WAKTU_KEDALUWARSA) {
                console.log("Sesi bot kedaluwarsa, mereset data...");
                clearBOT();
                return null;
            }
            return payload.dataPasien;
        }
        return payload;
    } catch(e) {
        return null;
    }
}

function clearBOT() {
    try { GM_deleteValue('AUTO_CKG_DATA'); }
    catch(e) { localStorage.removeItem('AUTO_CKG_DATA'); }
}

function getCompleted() {
    try { return JSON.parse(GM_getValue('AUTO_CKG_COMPLETED') || '[]'); }
    catch(e) { return JSON.parse(localStorage.getItem('AUTO_CKG_COMPLETED') || '[]'); }
}
function addCompleted(id) {
    const arr = getCompleted();
    if(!arr.includes(id)) arr.push(id);
    try { GM_setValue('AUTO_CKG_COMPLETED', JSON.stringify(arr)); }
    catch(e) { localStorage.setItem('AUTO_CKG_COMPLETED', JSON.stringify(arr)); }
}
function clearCompleted() {
    try { GM_deleteValue('AUTO_CKG_COMPLETED'); }
    catch(e) { localStorage.removeItem('AUTO_CKG_COMPLETED'); }
}

/* =========================================================
   INDEXEDDB CACHE HELPER
========================================================= */
const DB_NAME = 'CKG_CACHE_DB';
const STORE_NAME = 'SheetDataStore';

function openDB() {
    return new Promise((resolve, reject) => {
        const request = indexedDB.open(DB_NAME, 1);
        request.onupgradeneeded = (e) => {
            const db = e.target.result;
            if (!db.objectStoreNames.contains(STORE_NAME)) {
                db.createObjectStore(STORE_NAME);
            }
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
}

async function getCacheDB(key) {
    try {
        const db = await openDB();
        return await new Promise((resolve, reject) => {
            const transaction = db.transaction(STORE_NAME, 'readonly');
            const store = transaction.objectStore(STORE_NAME);
            const request = store.get(key);
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
        });
    } catch (e) {
        return null;
    }
}

async function setCacheDB(key, value) {
    try {
        const db = await openDB();
        return await new Promise((resolve, reject) => {
            const transaction = db.transaction(STORE_NAME, 'readwrite');
            const store = transaction.objectStore(STORE_NAME);
            const request = store.put(value, key);
            request.onsuccess = () => resolve(true);
            request.onerror = () => reject(request.error);
        });
    } catch (e) {
        return false;
    }
}

/* =========================================================
   DATA LOADER & MATCHER
========================================================= */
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
            if (insideQuote && next === '"') {
                current += '"';
                i++;
            } else {
                insideQuote = !insideQuote;
            }
        } else if (char === ',' && !insideQuote) {
            row.push(current);
            current = "";
        } else if ((char === '\n' || char === '\r') && !insideQuote) {
            if (current || row.length) {
                row.push(current);
                rows.push(row);
                row = [];
                current = "";
            }
        } else {
            current += char;
        }
    }

    if (current || row.length) {
        row.push(current);
        rows.push(row);
    }
    return rows;
}

let cachedSheetData = null;
let loadingPromise = null;

async function unduhData() {
    const EXPIRATION_TIME = 4 * 60 * 60 * 1000; // Cache 4 jam
    const now = Date.now();
    const cacheKey = 'CKG_SHEET_DATA_' + SHEET_ID + '_' + GIDS.join('_');

    const saved = await getCacheDB(cacheKey);
    if (saved && saved.rows && saved.rows.length > 1 && (now - saved.time < EXPIRATION_TIME)) {
        console.log('[CACHE READY]', saved.rows.length, 'baris');
        return saved.rows;
    }

    updateStatus("MENGUNDUH DATA SPREADSHEET...");
    const semua = [];

    for (const gid of GIDS) {
        const url = `https://docs.google.com/spreadsheets/d/${SHEET_ID}/export?format=csv&gid=${gid}`;
        const res = await fetch(url);
        if (!res.ok) throw new Error('HTTP ' + res.status + ' untuk GID ' + gid);
        if ((res.headers.get('content-type') || '').includes('text/html')) {
            throw new Error('Sheet tidak bisa diakses (muncul halaman login)');
        }

        const rows = parseCSV(await res.text());
        // Header hanya diambil dari sheet pertama
        for (let i = semua.length ? 1 : 0; i < rows.length; i++) semua.push(rows[i]);
    }

    if (semua.length < 2) throw new Error('Data sheet kosong');

    console.log('[DOWNLOAD SELESAI]', semua.length, 'baris didapat.');
    await setCacheDB(cacheKey, { rows: semua, time: now });
    return semua;
}

// Satu unduhan saja walau pre-load dan tombol START jalan bersamaan
async function muatData() {
    if (cachedSheetData) return cachedSheetData;
    if (!loadingPromise) {
        loadingPromise = unduhData().finally(() => { loadingPromise = null; });
    }
    cachedSheetData = await loadingPromise;
    return cachedSheetData;
}

// Mengembalikan null jika NIK tidak ada, dan melempar error jika data gagal dimuat
async function cariData(nikInput) {
    const target = normalizeNIK(nikInput);
    const rows = await muatData();
    if (!target) return null;

    for (let i = 1; i < rows.length; i++) {
        const row = rows[i];
        if (!row || row.length < 10) continue;

        const cells = row.map(col => String(col || '').trim());
        if (!cells.some(col => normalizeNIK(col) === target)) continue;

        const ambil = key => KOLOM_TAMBAHAN[key] === null ? '' : (cells[KOLOM_TAMBAHAN[key]] || '');

        return {
            nik: target,
            nama: cells[3] || '',
            sistole: cells[24] || '',
            diastole: cells[25] || '',
            bb: cells[27] || '',
            tb: cells[28] || '',
            lp: cells[30] || '',
            gula: cells[36] || '',
            mata: cells[82] || 'Tidak',
            merokok: ambil('merokok'),
            skilasKog1: ambil('skilasKog1'),
            skilasKog2: ambil('skilasKog2'),
            skilasKog3: cells[39] || 'Ya',
            skilasMob:  cells[40] || 'Ya',
            skilasMal1: cells[41] || 'Tidak',
            skilasMal2: cells[42] || 'Tidak',
            skilasMal3: cells[43] || 'Tidak',
            skilasDep1: cells[44] || 'Tidak',
            skilasDep2: cells[45] || 'Tidak'
        };
    }
    return null;
}

/* =========================================================
   DOM INTERACTOR CORE
========================================================= */
function triggerClick(el){
    if(!el) return;
    el.scrollIntoView({ behavior:'smooth', block:'center' });
    const rect = el.getBoundingClientRect();
    ['pointerdown','mousedown','pointerup','mouseup','click'].forEach(type=>{
        el.dispatchEvent(new MouseEvent(type,{ bubbles:true, cancelable:true, clientX: rect.left + 5, clientY: rect.top + 5 }));
    });
    el.click();
}

function forceInject(element, value) {
    if (!element) return;
    const nativeSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
    nativeSetter.call(element, value);
    if (element._valueTracker) element._valueTracker.setValue('');
    element.dispatchEvent(new Event('input', { bubbles: true }));
    element.dispatchEvent(new Event('change', { bubbles: true }));
    element.dispatchEvent(new Event('blur', { bubbles: true }));
    element.blur();
}

/* =========================================================
   SURVEYJS DROPDOWN & RADIO ENGINE
========================================================= */
async function selectDropdownSurveyJS(optionText) {
    let success = false;
    const dropdownTrigger = document.querySelector('.sd-dropdown, .sv-dropdown');
    if (dropdownTrigger) {
        triggerClick(dropdownTrigger);
        await sleep(1000);
        const searchInput = document.querySelector('input[type="text"][role="combobox"], input[aria-expanded="true"]');
        if (searchInput) { forceInject(searchInput, 't'); await sleep(500); }
        const targetOpt = [...document.querySelectorAll('.sv-list__item-body, .sd-list__item-body')].find(el =>
            el.innerText.toLowerCase().includes(optionText.toLowerCase())
        );
        if (targetOpt) {
            triggerClick(targetOpt);
            await sleep(500);
            success = true;
        } else triggerClick(dropdownTrigger);
    }
    return success;
}

async function selectDropdownContext(soalText, optionText) {
    const questions = [...document.querySelectorAll('.sd-question, .sv-question, .sd-element')];
    const targetQ = questions.find(q => (q.innerText || '').toLowerCase().includes(soalText.toLowerCase()));
    if (!targetQ) return false;

    const dropdown = targetQ.querySelector('.sd-dropdown');
    if (!dropdown) return false;

    dropdown.click();
    await sleep(1000);

    const listElement = document.getElementById(dropdown.getAttribute('aria-controls'));
    if (!listElement) {
        console.warn('Daftar pilihan tidak ditemukan untuk:', soalText);
        dropdown.click();
        return false;
    }

    const targetOpt = [...listElement.querySelectorAll('.sv-list__item-body')].find(el =>
        (el.innerText || '').trim().toLowerCase() === optionText.toLowerCase()
    );

    if (targetOpt) {
        targetOpt.click();
        await sleep(500);
        console.log('[AI] Berhasil memilih:', optionText);
        return true;
    }
    console.warn('Opsi tidak ditemukan di list:', optionText);
    dropdown.click();
    return false;
}

async function pilihSemuaRadioLimit(text, limit = 99, exact = false) {
    let clicked = 0;
    const items = [...document.querySelectorAll('label, .ant-radio-wrapper, .sd-item, .sv-item')];
    const target = text.toLowerCase();

    for (const el of items) {
        if (clicked >= limit) break;
        const txt = (el.innerText || '').trim().toLowerCase();
        const isMatch = exact ? (txt === target) : txt.includes(target);
        if (!isMatch) continue;

        const radio = el.querySelector('input[type="radio"]');
        const container = el.closest('.sd-question, .sv-question, [role="radiogroup"]');
        const answered = container &&
            Array.from(container.querySelectorAll('input[type="radio"]')).some(r => r.checked);

        if (radio && !answered) {
            radio.click();
            radio.dispatchEvent(new Event('change', { bubbles: true }));
            radio.dispatchEvent(new Event('input', { bubbles: true }));
            await sleep(600);
            clicked++;
        }
    }
    return clicked;
}

async function isiRadioSurveyJS(soalSelector, teksJawaban) {
    if (!teksJawaban) return false; // jawaban kosong, jangan asal pilih
    const questions = [...document.querySelectorAll('.sd-question, .sv-question')];
    const targetQ = questions.find(q => q.innerText.toLowerCase().includes(soalSelector.toLowerCase()));
    if (!targetQ) return false;
    const labels = [...targetQ.querySelectorAll('label')];
    const targetLabel = labels.find(l => l.innerText.toLowerCase().includes(teksJawaban.toLowerCase()));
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
    updateStatus('MENGISI: TELINGA & MATA...');

    await isiRadioSurveyJS('serumen impaksi', 'tidak ada serumen impaksi');
    await sleep(500);
    await selectDropdownSurveyJS('tidak ada infeksi');
    await sleep(500);
    await isiRadioSurveyJS('tajam pendengaran', 'normal');
    await sleep(500);

    console.log('[MATA]', JSON.stringify(data.mata));
    if ((data.mata || '').toLowerCase() === 'ya') {
        await isiRadioSurveyJS('tajam penglihatan', 'curiga gangguan penglihatan');
        await sleep(1500);
        await isiRadioSurveyJS('hasil pemeriksaan visus', 'gangguan penglihatan ringan');
    } else {
        await isiRadioSurveyJS('tajam penglihatan', 'normal (visus 6/6 - 6/12)');
    }

    await sleep(500);
    await isiRadioSurveyJS('pupil', 'normal');
}

/* =========================================================
   KLIK KIRIM & VALIDASI
========================================================= */
function isFormValid() {
    const questions = document.querySelectorAll('.sd-question, .sv-question');

    for (let q of questions) {
        const pertanyaan = q.innerText.toLowerCase();
        if (pertanyaan.includes('pinhole') || pertanyaan.includes('funduskopi')) continue;

        const radios = q.querySelectorAll('input[type="radio"]');
        if (radios.length > 0 && !Array.from(radios).some(r => r.checked)) {
            return { valid: false, container: q };
        }
    }
    return { valid: true };
}

async function klikKirim() {
    updateStatus('Validasi form...');
    await sleep(2000);
    let check = isFormValid();

    while (!check.valid) {
        updateStatus('Mengisi soal kosong...');
        let foundDefaultAnswer = false;

        for (let l of check.container.querySelectorAll('label')) {
            const labelText = l.innerText.toLowerCase();
            if (labelText.includes('normal') || labelText.includes('tidak')) {
                const input = l.querySelector('input[type="radio"]');
                if (input && !input.checked) {
                    input.click();
                    input.dispatchEvent(new Event('change', { bubbles: true }));
                    foundDefaultAnswer = true;
                    await sleep(800);
                    break;
                }
            }
        }

        if (!foundDefaultAnswer) {
            console.warn("[WARNING] Soal wajib kosong tanpa opsi default (Normal/Tidak).");
            updateStatus('Terjebak soal wajib.\nSilakan isi manual lalu klik Kirim.');
            return false;
        }

        await sleep(1000);
        check = isFormValid();
    }

    const btn = document.querySelector('.sd-navigation__complete-btn') ||
                [...document.querySelectorAll('button')].find(b => (b.innerText||'').toLowerCase().includes('kirim'));

    if (btn) {
        updateStatus('Mengirim data...');
        btn.click();
        await sleep(4000);
        return true;
    }
    updateStatus('Tombol kirim tidak ketemu!');
    return false;
}

/* =========================================================
   FORM FILLER LOGIC
========================================================= */
async function autoContinueForm(){
    const data = loadBOT();
    if(!data) {
        updateStatus('IDLE\nSiap Digunakan (Form)');
        return;
    }

    BOT_RUNNING = true;
    updateStatus('MENGISI FORM...');
    await sleep(3500);

    const title = document.body.innerText.toLowerCase();
    const realInputs = [...document.querySelectorAll('input')].filter(el =>
        (!el.type || el.type === 'text' || el.type === 'number') && !el.closest('.ant-select') && !el.closest('.sd-dropdown')
    );
    const teksMerokok = (data.merokok || '').toLowerCase();
    const isPerokok = teksMerokok.includes('ya') || teksMerokok.includes('rokok');

    let currentId = null;

    if(title.includes('gizi (bb') || title.includes('lingkar perut')){
        currentId = 'gizi'; updateStatus('MENGISI TAHAP: GIZI');
        const inputBB = document.querySelector('input[placeholder*="satuan kg" i]') || document.querySelector('input[placeholder*="Berat Badan" i]') || realInputs[0];
        const inputTB = document.querySelector('input[placeholder*="tinggi badan" i]') || realInputs[1];
        const inputLP = realInputs.find(el => (el.placeholder || '').toLowerCase().includes('hasil pengukuran') && !(el.placeholder || '').toLowerCase().includes('tinggi badan')) || realInputs[2];

        if(inputBB) forceInject(inputBB, data.bb); await sleep(800);
        if(inputTB) forceInject(inputTB, data.tb); await sleep(800);
        if(inputLP) forceInject(inputLP, data.lp); await sleep(1000);
    }
    else if(title.includes('gula darah')){
        currentId = 'gula'; updateStatus('MENGISI TAHAP: GULA DARAH');
        await pilihSemuaRadioLimit('tidak', 99, true); await sleep(800);
        if(realInputs[0]) forceInject(realInputs[0], data.gula); await sleep(1000);
    }
    else if(title.includes('tekanan darah')){
        currentId = 'tensi'; updateStatus('MENGISI TAHAP: TEKANAN DARAH');
        await pilihSemuaRadioLimit('tidak', 99, true); await sleep(800);
        const inSistol = document.querySelector('input[placeholder*="Sistolik" i]') || realInputs[0];
        const inDiastol = document.querySelector('input[placeholder*="Diastolik" i]') || realInputs[1];
        if(inSistol) forceInject(inSistol, data.sistole); await sleep(800);
        if(inDiastol) forceInject(inDiastol, data.diastole); await sleep(1000);
    }
    else if(title.includes('frambusia')){
        currentId = 'frambusia'; updateStatus('MENGISI TAHAP: FRAMBUSIA');
        await pilihSemuaRadioLimit('tidak ada', 99, false);
        await selectDropdownSurveyJS('tidak ada');
    }
    else if(title.includes('kusta')){
        currentId = 'kusta'; updateStatus('MENGISI TAHAP: KUSTA');
        await selectDropdownSurveyJS('tidak ada');
    }
    else if(title.includes('skabies')){
        currentId = 'skabies'; updateStatus('MENGISI TAHAP: SKABIES');
        await selectDropdownSurveyJS('tidak ada');
    }
    else if(title.includes('telinga dan mata')){
        currentId = 'telinga_mata';
        await handleTelingaMata(data);
    }
    else if(title.includes('karies')){
        currentId = 'karies'; updateStatus('MENGISI TAHAP: KARIES');
        await pilihSemuaRadioLimit('tidak', 1, true);
        await selectDropdownSurveyJS('tidak');
    }
    else if(title.includes('periodontal')){
        currentId = 'periodontal'; updateStatus('MENGISI TAHAP: PERIODONTAL');
        await pilihSemuaRadioLimit('tidak', 2, true);
        await selectDropdownSurveyJS('tidak');
    }
    else if(title.includes('skrining kanker paru')){
        currentId = 'kanker_paru';
        updateStatus('MENGISI TAHAP: KANKER PARU');
        await sleep(2000);

        await isiRadioSurveyJS('didiagnosis atau menderita kanker', 'tidak pernah didiagnosis');
        await isiRadioSurveyJS('ada anggota keluarga yang menderita kanker', 'tidak ada keluarga');
        await isiRadioSurveyJS('riwayat merokok', isPerokok ? 'perokok aktif' : 'tidak pernah merokok');
        await isiRadioSurveyJS('zat karsinogenik', 'Tidak tempat kerja mengandung zat karsinogenik');
        await isiRadioSurveyJS('berpotensi tinggi', 'Tidak memiliki tempat tinggal berpotensi tinggi');
        await isiRadioSurveyJS('dalam rumah yang tidak sehat', 'Memiliki lingkungan dalam rumah yang sehat');
        await isiRadioSurveyJS('penyakit paru kronik', 'tidak pernah didiagnosis penyakit paru kronik');
        await sleep(500); // Foto toraks sengaja tidak diisi
    }
    else if(title.includes('puma') || title.includes('ppok')){
        currentId = 'puma'; updateStatus('MENGISI TAHAP: PPOK (PUMA)');

        await isiRadioSurveyJS('mempunyai riwayat merokok', isPerokok ? 'iya' : 'tidak');
        await sleep(400);
        await isiRadioSurveyJS('napas pendek', 'tidak');
        await isiRadioSurveyJS('mempunyai dahak', 'tidak');
        await isiRadioSurveyJS('batuk saat sedang tidak menderita', 'tidak');
        await isiRadioSurveyJS('spirometri', 'tidak');
        await sleep(500);
    }
    else if (title.includes('penurunan kognitif')) {
        currentId = 'skilas_kog'; updateStatus('MENGISI TAHAP: PENURUNAN KOGNITIF');
        await isiRadioSurveyJS('mengingat tiga kata: bunga', data.skilasKog1);
        if (data.skilasKog2) {
            const opsiKog2 = data.skilasKog2.toLowerCase().includes('ya') ? 'benar semua' : 'salah';
            await isiRadioSurveyJS('tanggal berapakah hari ini', opsiKog2);
        }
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
        currentId = 'skilas_dep';
        updateStatus('MENGISI TAHAP: DEPRESI');
        await selectDropdownContext('merasa sedih, tertekan', data.skilasDep1 || 'Tidak');
        await sleep(500);
        await selectDropdownContext('sedikit minat atau kesenangan', data.skilasDep2 || 'Tidak');
    }

    if(currentId) addCompleted(currentId);
    if(await klikKirim()) updateStatus('Menunggu sistem pindah halaman...');
}

/* =========================================================
   TRACKER ROUTER
========================================================= */
function getNextTarget(){
    const completed = getCompleted();
    const btns = [...document.querySelectorAll('button')].filter(btn => (btn.innerText || '').toLowerCase().includes('input data'));
    for(let btn of btns){
        let parent = btn.parentElement;
        for(let i=0; i<10; i++){
            if(!parent) break;
            const txt = (parent.innerText || '').replace(/\s+/g,' ').trim().toLowerCase();
            const found = TARGETS.find(t => txt.includes(t.txt));
            if(found && !completed.includes(found.id)){
                return { btn: btn, id: found.id, title: found.txt };
            } else if(found) break;
            parent = parent.parentElement;
        }
    }
    return null;
}

async function mainLoopCKG(){
    updateStatus('MENCARI ANTRIAN...');
    await sleep(2000);

    let nextItem = getNextTarget();
    if(!nextItem) {
        console.warn("Tombol tidak ketemu, mencoba scan ulang dalam 2 detik...");
        await sleep(2000);
        nextItem = getNextTarget();
    }

    if(!nextItem){
        clearBOT(); clearCompleted(); BOT_RUNNING = false;
        updateStatus('SELESAI SEMUA PEMERIKSAAN');
        alert('BOT SUKSES INPUT SEMUA PEMERIKSAAN');
        return;
    }

    updateStatus('MEMBUKA TARGET:\n' + nextItem.title.toUpperCase());
    await sleep(1000);
    triggerClick(nextItem.btn);
}

/* =========================================================
   UI MODERN & DRAGGABLE
========================================================= */
function updateStatus(text){ const el = document.getElementById('bot-status'); if(el) el.innerText = text; }
function stopBOT(){ BOT_RUNNING = false; clearBOT(); clearCompleted(); updateStatus('BOT DIHENTIKAN. DATA DIRESET.'); }

function createUI(){
    if(document.getElementById('auto-ckg-ui')) return;
    const box = document.createElement('div'); box.id = 'auto-ckg-ui';
    box.innerHTML = `
        <div id="drag-handle">INPUT CKG CIJERAH</div>
        <div id="bot-status">Menyiapkan Database, Masukan NIK & Klik Start !...</div>
        <input id="nik-bot" placeholder="Masukkan NIK">
        <div id="btn-wrap">
            <button id="run-bot">START</button><button id="stop-bot">BATAL</button>
        </div>
    `;
    const style = document.createElement('style');
    style.innerHTML = `
        #auto-ckg-ui {
            position: fixed; top: 100px; right: 20px; width: 300px;
            background: rgba(15, 15, 15, 0.85); backdrop-filter: blur(15px);
            border: 1px solid rgba(0, 255, 136, 0.3); border-radius: 16px;
            z-index: 999999999; padding: 15px; box-shadow: 0 8px 32px rgba(0,0,0,0.5);
            font-family: 'Segoe UI', sans-serif; color: white; cursor: default;
        }
        #drag-handle {
            padding: 5px; text-align: center; font-weight: bold; color: #00ff88;
            cursor: move; margin-bottom: 10px; border-bottom: 1px solid #333;
        }
        #bot-status {
            background: rgba(0,0,0,0.3); border-radius: 8px; padding: 10px;
            min-height: 50px; margin-bottom: 10px; color: #00ff88;
            font-size: 13px; text-align: center; white-space: pre-wrap;
        }
        #nik-bot {
            width: 100%; box-sizing: border-box; padding: 10px; border: none;
            border-radius: 8px; background: #333; color: white; margin-bottom: 10px;
        }
        #btn-wrap { display: flex; gap: 8px; }
        #run-bot, #stop-bot {
            flex: 1; border: none; padding: 10px; border-radius: 8px;
            font-weight: bold; cursor: pointer; transition: 0.2s;
        }
        #run-bot { background: #00ff88; color: #000; }
        #run-bot:hover { background: #00cc6a; }
        #stop-bot { background: #ff4444; color: white; }
    `;
    document.head.appendChild(style); document.body.appendChild(box);

    const handle = document.getElementById('drag-handle');
    let isDragging = false, offsetX, offsetY;
    handle.onmousedown = (e)=>{ isDragging = true; offsetX = e.clientX - box.offsetLeft; offsetY = e.clientY - box.offsetTop; };
    document.addEventListener('mousemove', (e)=>{ if(isDragging){ box.style.left = (e.clientX - offsetX) + 'px'; box.style.top = (e.clientY - offsetY) + 'px'; box.style.right = 'auto'; } });
    document.addEventListener('mouseup', ()=>{ isDragging = false; });

    document.getElementById('run-bot').onclick = async ()=>{
        if(BOT_RUNNING) return alert('BOT SEDANG BERJALAN');
        const nik = normalizeNIK(document.getElementById('nik-bot').value);
        if(!nik) return alert('Masukkan NIK');

        updateStatus('MENGAMBIL DATA SPREADSHEET...');
        let data;
        try { data = await cariData(nik); }
        catch(e) {
            console.error(e);
            return updateStatus('GAGAL MEMUAT SHEET:\n' + e.message);
        }
        if(!data) return updateStatus('DATA TIDAK DITEMUKAN');

        BOT_RUNNING = true; saveBOT(data); clearCompleted();
        updateStatus('MEMULAI BOT...\n' + data.nama);
        await sleep(1500); await mainLoopCKG();
    };
    document.getElementById('stop-bot').onclick = stopBOT;
}

/* =========================================================
   INIT / AUTO RESUME
========================================================= */
setInterval(createUI, 1000);

async function waitForElement(selector, timeout = 10000) {
    const start = Date.now();
    while (Date.now() - start < timeout) {
        if (document.querySelector(selector)) return true;
        await sleep(500);
    }
    return false;
}

(async () => {
    const isFormPage = location.href.includes('form');
    const isReady = await waitForElement(isFormPage ? 'input' : 'button', 10000);
    createUI();

    if (!isReady) return updateStatus('GAGAL: Halaman lambat dimuat (Timeout)');
    if (isFormPage) return autoContinueForm();

    if (loadBOT()) {
        BOT_RUNNING = true;
        updateStatus('MELANJUTKAN OTOMATIS...\nJangan tekan apapun');
        await sleep(1000);
        return mainLoopCKG();
    }

    updateStatus('IDLE\nSiap Digunakan');
    // Pre-load di background
    muatData()
        .then(() => { if (!BOT_RUNNING) updateStatus('Database Siap !\nKlik START'); })
        .catch(e => { console.error(e); updateStatus('GAGAL MEMUAT SHEET:\n' + e.message); });
})();

})();
