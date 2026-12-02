// ==UserScript==
// @name         CKG SEKOLAH Launcher Production - UPTD Puskesmas Antapani
// @namespace    https://github.com/ckg-antapani
// @version      2.0.0
// @description  Automasi pendaftaran CKG Sekolah (NIK lookup, Vue dropdown, modal search, date picker, verifikasi)
// @author       CKG Team
// @match        https://sehatindonesiaku.kemkes.go.id/*
// @match        https://form.kemkes.go.id/*
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_deleteValue
// @connect      docs.google.com
// @connect      firestore.googleapis.com
// @run-at       document-idle
// ==/UserScript==

(function (GM_xmlhttpRequest) {
    'use strict';

    // ============================================================
    // CONSTANTS & CONFIGURATION
    // ============================================================
    const CONFIG = {
        // Google Sheets Database
        SHEETS: [{
            id: "1x0kh5ngCziWeZfnWxliklZSkvaMQ6cYuYn9_GhftJ_s",
            gids: ["0"],
            // New spreadsheet column mappings (0-indexed):
            // NIK=12 (M), Nama=8 (I), JK=9 (J), Telp=13 (N), Alamat=14 (O)
            // Provinsi=20 (U), Kota=19 (T), Kecamatan=18 (S), Kelurahan=17 (R)
            // Tgl Lahir=29 (AD), Usia=30 (AE), Pekerjaan=32 (AG), Status Nikah=34 (AI)
            // Sistole=46 (AU), Diastole=47 (AV), BB=49 (AX), TB=50 (AY), Gula Darah=65 (BP)
            // Mata=81 (CD), Merokok=82 (CE), Jiwa1=83 (CF), Jiwa2=84 (CG), Jiwa3=85 (CH), Jiwa4=86 (CI)
            colNama: 8,
            colTgl: 29,
            colWA: 13,
            colJK: 9,
            colPekerjaan: 32,
            colSekolah: 14,     // placeholder - not in new sheet
            colKelas: 15,       // placeholder - not in new sheet
            colDisabilitas: 16, // placeholder - not in new sheet
            colAlamat: 14,
            colMartial: 34,
            waStatis: false
        }],

        // Cache Settings
        CACHE_KEY: 'CKG_SEKOLAH_CACHE',
        CACHE_TIME_KEY: 'CKG_SEKOLAH_CACHE_TIME',
        CACHE_EXPIRY_MS: 1 * 60 * 60 * 1000, // 1 hour

        // Firestore Logging
        FIRESTORE_URL: "https://firestore.googleapis.com/v1/projects/jadwal-daily-pkm-padasuka/databases/(default)/documents/Customer/Antapani/error_logs",
        MODULE_NAME: "REG_CKG_SEKOLAH_BOT",

        // UI
        UI_ID: 'reg-ckg-sekolah-box',
        TOAST_ID: 'ckg-toast-container',
        LOADING_ID: 'ckg-loading-overlay',
        SPINNER_STYLE_ID: 'ckg-spinner-style',
        INFO_ID: 'infoAI',
        DRAG_HANDLE_ID: 'dragHeader',
        NIK_INPUT_ID: 'nikAI',
        RESET_BTN_ID: 'btnResetBot'
    };

    const request = GM_xmlhttpRequest;

    // ============================================================
    // GLOBAL STATE
    // ============================================================
    let isProcessing = false;
    let loadingEl = null;
    let cachedSheetDataList = null;

    // ============================================================
    // UTILITY FUNCTIONS
    // ============================================================
    const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

    const normalizeNIK = (v) => String(v || "").replace(/\D/g, '');

    // ============================================================
    // STORAGE WRAPPERS (GM_* with localStorage/sessionStorage fallback)
    // ============================================================
    function gmSet(key, value) {
        try { GM_setValue(key, value); } catch (e) {
            try { sessionStorage.setItem(key, value); } catch (err) { localStorage.setItem(key, value); }
        }
    }
    function gmGet(key, defaultValue = null) {
        try { return GM_getValue(key, defaultValue); } catch (e) {
            try { return sessionStorage.getItem(key) ?? defaultValue; } catch (err) { return localStorage.getItem(key) ?? defaultValue; }
        }
    }
    function gmDelete(key) {
        try { GM_deleteValue(key); } catch (e) {
            try { sessionStorage.removeItem(key); } catch (err) { localStorage.removeItem(key); }
        }
    }

    // ============================================================
    // TELEMETRY & ERROR LOGGING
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
                    data: JSON.stringify(payload)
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
            } else if (type === 'error') {
                osc.type = 'sawtooth';
                osc.frequency.setValueAtTime(220, ctx.currentTime);
                gain.gain.setValueAtTime(0.3, ctx.currentTime);
                gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.3);
                osc.start();
                osc.stop(ctx.currentTime + 0.3);
            }
        } catch (e) { /* no audio context */ }
    }

    // ============================================================
    // LOADING OVERLAY
    // ============================================================
    function showLoading(text) {
        if (loadingEl) {
            loadingEl.querySelector('#loadText').innerHTML = text;
            return;
        }
        loadingEl = document.createElement("div");
        loadingEl.id = CONFIG.LOADING_ID;
        loadingEl.style.cssText = "position:fixed;top:0;left:0;width:100%;height:100%;background:rgba(0,0,0,0.85);z-index:99999;display:flex;align-items:center;justify-content:center;color:#00c8ff;font-size:20px;font-weight:bold;text-align:center;flex-direction:column;";
        loadingEl.innerHTML = `
            <div style="background:#111;padding:30px;border-radius:12px;border:3px solid #00c8ff;box-shadow:0 0 20px #00c8ff;">
                <span id="loadText">${text}</span><br><br>
                <div style="margin:auto;border:6px solid #333;border-top:6px solid #00c8ff;border-radius:50%;width:50px;height:50px;animation:spin 1s linear infinite;"></div>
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
    // DOM INTERACTOR CORE
    // ============================================================
    async function ultraClick(el) {
        if (!el) return false;
        const rect = el.getBoundingClientRect();
        const x = rect.left + rect.width / 2;
        const y = rect.top + rect.height / 2;
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        await sleep(300);
        ['pointerover', 'mouseover', 'mouseenter'].forEach(type => {
            el.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX: x, clientY: y }));
        });
        await sleep(80);
        el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'mouse', clientX: x, clientY: y, isPrimary: true }));
        el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: x, clientY: y }));
        await sleep(120);
        el.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerType: 'mouse', clientX: x, clientY: y, isPrimary: true }));
        el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: x, clientY: y }));
        await sleep(50);
        el.click();
        return true;
    }

    function sikatReactInput(element, value) {
        if (!element) return;
        try {
            const proto = element.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
            const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
            if (setter) {
                setter.call(element, value);
                element.dispatchEvent(new Event('input', { bubbles: true }));
                element.dispatchEvent(new Event('change', { bubbles: true }));
            }
        } catch (e) {}
    }

    function forceInject(element, value) {
        if (!element) return;
        element.removeAttribute('disabled');
        element.removeAttribute('readonly');
        sikatReactInput(element, value);
    }

    function getInput(keyword) {
        const inputs = Array.from(document.querySelectorAll("input, textarea"));
        let target = inputs.find(i => (i.placeholder || "").toLowerCase().includes(keyword.toLowerCase()));
        if (target) return target;
        const labels = Array.from(document.querySelectorAll('.ant-form-item-label label'));
        const label = labels.find(l => l.innerText.toLowerCase().includes(keyword.toLowerCase()));
        if (label) {
            const row = label.closest('.ant-form-item');
            if (row) return row.querySelector('input, textarea');
        }
        return null;
    }

    async function waitAndClickText(text, timeout = 30000) {
        const start = Date.now();
        while (Date.now() - start < timeout) {
            const btn = Array.from(document.querySelectorAll('button')).find(btn => (btn.innerText || "").includes(text));
            if (btn) {
                console.log("[BOT] Klik tombol:", text);
                await ultraClick(btn);
                return true;
            }
            await sleep(500);
        }
        console.log("[BOT] Timeout:", text);
        return false;
    }

    // ============================================================
    // CSV PARSER
    // ============================================================
    function parseCSV(text) {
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
    // DATA FETCHING FROM GOOGLE SHEETS
    // ============================================================
    async function cariData(nikInput) {
        const target = normalizeNIK(nikInput);

        if (!cachedSheetDataList) {
            let savedCache = null;
            let cacheTime = 0;
            const now = Date.now();

            try {
                const rawCache = gmGet(CONFIG.CACHE_KEY);
                cacheTime = parseInt(gmGet(CONFIG.CACHE_TIME_KEY) || '0');
                if (rawCache) savedCache = JSON.parse(rawCache);
            } catch (e) {}

            if (savedCache && savedCache.length > 0 && (now - cacheTime < CONFIG.CACHE_EXPIRY_MS)) {
                console.log('[CACHE READY] Memuat data dari penyimpanan lokal...');
                cachedSheetDataList = savedCache;
            } else {
                if (typeof updateStatus === 'function') updateStatus("MENGUNDUH DATA SPREADSHEET...");
                console.log('[DOWNLOAD] Memulai unduhan Multi-Sheet...');
                cachedSheetDataList = [];

                for (let s = 0; s < CONFIG.SHEETS.length; s++) {
                    const source = CONFIG.SHEETS[s];
                    for (const gid of source.gids) {
                        console.log(`Download Sheet: ${source.id} | GID: ${gid}`);
                        const csv = await new Promise(resolve => {
                            request({
                                method: "GET",
                                url: `https://docs.google.com/spreadsheets/d/${source.id}/export?format=csv&gid=${gid}`,
                                timeout: 10000,
                                onload: r => resolve(r.responseText || ""),
                                onerror: () => resolve("")
                            });
                        });

                        if (!csv || csv.trim() === "") continue;
                        if (csv.toLowerCase().includes('<!doctype html>') || csv.toLowerCase().includes('<html')) {
                            alert("🔴 ERROR AKSES GOOGLE SHEET!\n\nBot mendownload halaman HTML, bukan data.\nPastikan Google Sheet di set 'Anyone with the link can view'.");
                            return null;
                        }
                        const rows = parseCSV(csv);

                        cachedSheetDataList.push({
                            sheetIndex: s,
                            rows: rows
                        });
                    }
                }
                console.log('[DOWNLOAD SELESAI]');
                try {
                    gmSet(CONFIG.CACHE_KEY, JSON.stringify(cachedSheetDataList));
                    gmSet(CONFIG.CACHE_TIME_KEY, now.toString());
                } catch (e) {
                    console.warn("Storage penuh, data hanya disimpan di RAM sementara.");
                }
            }
        }

        for (const cacheItem of cachedSheetDataList) {
            const source = CONFIG.SHEETS[cacheItem.sheetIndex];
            const rows = cacheItem.rows;
            let waD2 = (source.waStatis && rows[1]) ? normalizeNIK(rows[1][3]) : "";

            for (let i = 1; i < rows.length; i++) {
                const row = rows[i];
                if (Array.isArray(row) && row.find(col => normalizeNIK(col) === target)) {
                    return {
                        nik: target,
                        nama: (row[source.colNama] || "").trim(),
                        tgl: (row[source.colTgl] || "").trim(),
                        hp: waD2 || (row[source.colWA] || "").replace(/\D/g, ''),
                        jk: (row[source.colJK] || "").trim(),
                        alamat: (row[source.colAlamat] || "").trim(),
                        sekolah: (row[source.colSekolah] || "").trim(),
                        disabilitas: (row[source.colDisabilitas] || "").trim(),
                        kelas: (row[source.colKelas] || "").trim()
                    };
                }
            }
        }
        return null;
    }

    // ============================================================
    // VUE DROPDOWN ENGINE (NON-MODAL)
    // ============================================================
    async function clickVueDropdown(placeholderKeyword, valueText) {
        console.log(`[BOT] Memilih: "${placeholderKeyword}" -> "${valueText}"`);

        const allDivs = Array.from(document.querySelectorAll('div, span'));
        const trigger = allDivs.find(el =>
            (el.innerText || "").toLowerCase().trim().includes(placeholderKeyword.toLowerCase()) &&
            (el.className.includes('cursor-pointer') || el.closest('.cursor-pointer'))
        );

        if (!trigger) {
            console.log(`[BOT] ❌ Kotak "${placeholderKeyword}" tidak ditemukan.`);
            return false;
        }

        const clickableTrigger = trigger.closest('.cursor-pointer') || trigger;
        await ultraClick(clickableTrigger);
        await sleep(1000);

        let optionFound = false;
        for (let i = 0; i < 10; i++) {
            const targetOption = [...document.querySelectorAll('.py-2.px-4.cursor-pointer')].find(el =>
                (el.innerText || '').trim().toLowerCase() === valueText.toLowerCase()
            );

            if (targetOption) {
                await ultraClick(targetOption);
                console.log(`[BOT] ✅ Opsi dipilih: ${valueText}`);
                optionFound = true;
                await sleep(1000);
                break;
            }
            await sleep(400);
        }

        if (!optionFound) {
            console.log(`[BOT] ❌ Opsi "${valueText}" tidak muncul. Menutup list.`);
            document.body.click();
        }
        return optionFound;
    }

    // ============================================================
    // MODAL SEARCH ENGINE (SCHOOL & CLASS)
    // ============================================================
    async function isiModalPencarian(triggerKeyword, searchPlaceholder, targetValue) {
        if (!targetValue) return;
        console.log(`[BOT] Memproses Pencarian: ${triggerKeyword} | Target: ${targetValue}`);

        const allElements = Array.from(document.querySelectorAll('div, span'));
        const triggerDiv = allElements.find(el => {
            const txt = (el.innerText || "").toLowerCase().trim();
            const rect = el.getBoundingClientRect();
            return txt === triggerKeyword.toLowerCase() && el.children.length === 0 && rect.width > 0;
        });

        if (!triggerDiv) {
            console.log(`[BOT] ❌ Kotak pemicu '${triggerKeyword}' tidak ditemukan.`);
            return;
        }

        console.log(`[BOT] Modal ${triggerKeyword} ditemukan! Membuka...`);
        const clickableArea = triggerDiv.closest('.cursor-pointer') || triggerDiv;
        clickableArea.scrollIntoView({ behavior: 'smooth', block: 'center' });
        await sleep(800);
        await ultraClick(clickableArea);
        await sleep(1500);

        const searchInput = document.querySelector(`input[placeholder="${searchPlaceholder}"]`);
        if (searchInput) {
            console.log(`[BOT] Mengetik "${targetValue}" untuk menyortir...`);
            searchInput.focus();
            forceInject(searchInput, targetValue);
            searchInput.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true }));
            await sleep(1500);
        } else {
            clickableArea.click();
            await sleep(1500);
        }

        let found = false;
        const optionDivs = Array.from(document.querySelectorAll('.modal-content div.flex.items-center.justify-between'));

        for (let el of optionDivs) {
            let text = (el.innerText || "").trim().toLowerCase();
            if (text === targetValue.toLowerCase() || text.includes(targetValue.toLowerCase())) {
                const parentBtn = el.closest('button') || el;
                console.log(`[BOT] ✅ Opsi ditemukan: "${text}". Mengeklik...`);
                parentBtn.scrollIntoView({ behavior: 'smooth', block: 'center' });
                await sleep(500);
                await ultraClick(parentBtn);
                found = true;
                await sleep(1000);
                break;
            }
        }

        if (!found) console.log(`[BOT] ⚠️ Pilihan "${targetValue}" tidak ada di sistem.`);

        // Aggressive modal close
        let cekModal = 0;
        while (document.querySelector(`input[placeholder="${searchPlaceholder}"]`) && cekModal < 8) {
            const closeBtn = document.querySelector('.modal-content header button');
            if (closeBtn) await ultraClick(closeBtn);
            else document.body.click();
            await sleep(500);
            cekModal++;
        }
    }

    // ============================================================
    // VERIFICATION FLOW
    // ============================================================
    async function prosesVerifikasi() {
        while (true) {
            const pilihText = Array.from(document.querySelectorAll('.tracking-wide')).find(el => (el.innerText || "").trim() === "Pilih");
            const pilihBtn = pilihText?.closest('.flex.flex-row.justify-center.gap-2') || pilihText?.parentElement || pilihText;
            if (pilihBtn) {
                await ultraClick(pilihBtn);
                break;
            }
            await sleep(500);
        }
        console.log("[BOT] Tombol Pilih berhasil diklik");

        while (true) {
            const daftarBtn = document.querySelector('button.btn-fill-primary-v2');
            if (daftarBtn && daftarBtn.innerText.includes("Daftarkan dengan NIK")) {
                console.log("[BOT] Tombol Daftarkan ditemukan");
                await ultraClick(daftarBtn);
                break;
            }
            await sleep(500);
        }
    }

    // ============================================================
    // PAGE 2 EXECUTION (SCHOOL SPECIFIC)
    // ============================================================
    async function eksekusiHalamanDua(data) {
        showLoading("⚡ MENGISI HALAMAN 2 (SEKOLAH)... ⚡");
        await sleep(3000);

        // 1. STATUS PERNIKAHAN (Force 'Belum Menikah')
        await clickVueDropdown("Pilih status pernikahan", "Belum Menikah");

        // 2. PENYANDANG DISABILITAS
        let disabilitasTarget = (data.disabilitas || "Tidak memiliki disabilitas").trim();
        await clickVueDropdown("Pilih penyandang disabilitas", disabilitasTarget);

        // 3. NAMA SEKOLAH (Modal Search)
        let sekolahTarget = (data.sekolah || "").trim();
        if (sekolahTarget) {
            await isiModalPencarian("Pilih nama sekolah", "Cari nama sekolah", sekolahTarget);
        }

        // 4. JENJANG PENDIDIKAN / KELAS (Modal Search)
        let kelasTarget = (data.kelas || "").trim();
        if (kelasTarget) {
            await isiModalPencarian("Pilih jenjang pendidikan", "Cari jenjang pendidikan", kelasTarget);
        }

        await sleep(1500);

        // 5. CENTANG ALAMAT SAMA DENGAN SEKOLAH
        console.log("[BOT] Mencentang Alamat sama dengan sekolah...");

        const checkboxInput = document.querySelector('input[name="sameAddress"]') || document.querySelector('input[type="checkbox"]#alamat-sama-dengan-sekolah');
        const visualBox = document.querySelector('div.check#alamat-sama-dengan-sekolah');

        if (checkboxInput) {
            if (!checkboxInput.checked) {
                const clickableWrapper = checkboxInput.closest('label') || visualBox || checkboxInput;
                clickableWrapper.scrollIntoView({ behavior: "smooth", block: "center" });
                await sleep(500);
                await ultraClick(clickableWrapper);
                await sleep(800);

                if (!checkboxInput.checked) {
                    checkboxInput.checked = true;
                    checkboxInput.dispatchEvent(new Event('click', { bubbles: true }));
                    checkboxInput.dispatchEvent(new Event('input', { bubbles: true }));
                    checkboxInput.dispatchEvent(new Event('change', { bubbles: true }));
                }
                console.log("[BOT] ✅ Kotak alamat dicentang (Vue API Triggered).");
                await sleep(2500); // Wait for API to fetch kecamatan/kelurahan
            } else {
                console.log("[BOT] Kotak alamat sudah tercentang dari awal.");
            }
        } else if (visualBox) {
            if (!visualBox.innerHTML.includes("svg")) {
                await ultraClick(visualBox);
                await sleep(2500);
            }
        }

        // 6. DETAIL DOMISILI
        console.log("[BOT] Mengisi Detail Alamat...");
        let inpAlamat = document.getElementById('detail-domisili') || document.querySelector('textarea[name="detail-domisili"]');

        if (inpAlamat) {
            inpAlamat.scrollIntoView({ behavior: "smooth", block: "center" });
            await sleep(500);
            let alamatTarget = data.alamat || "-";
            forceInject(inpAlamat, alamatTarget);
            await sleep(500);
            inpAlamat.dispatchEvent(new Event('input', { bubbles: true }));
            inpAlamat.dispatchEvent(new Event('change', { bubbles: true }));
            inpAlamat.blur();
            console.log("[BOT] Detail alamat terisi.");
        }

        hideLoading();
        console.log("[BOT] Halaman 2 selesai diproses.");
        console.log("[BOT] Menunggu user melengkapi data...");

        const infoEl = document.getElementById(CONFIG.INFO_ID);
        if (infoEl) {
            infoEl.innerHTML += `
            <div style="margin-top:8px;padding:6px;background:#222;border-radius:5px;color:#ffcc00;">
            ⏳ Menunggu tombol Selanjutnya aktif...
            </div>
            `;
        }

        while (true) {
            const btnNext2 = Array.from(document.querySelectorAll("button")).find(btn => {
                const txt = (btn.innerText || "").trim();
                return (txt === "Selanjutnya" && !btn.disabled && btn.offsetParent !== null);
            });

            if (btnNext2) {
                console.log("[BOT] Tombol Selanjutnya aktif");
                await ultraClick(btnNext2);
                console.log("[BOT] Menuju halaman verifikasi");
                await sleep(3000);
                await prosesVerifikasi();
                break;
            }
            await sleep(1000);
        }
    }

    // ============================================================
    // MAIN AUTO-PILOT FLOW
    // ============================================================
    async function autoPilotSikatHabis(data) {
        showLoading("⚡ AUTO-PILOT AKTIF ⚡<br><span style='font-size:14px;color:#fff;'>Mengisi NIK...</span>");

        const btnTambah = Array.from(document.querySelectorAll('button')).find(b =>
            b.innerText.includes('Tambah Baru') || b.innerText.includes('Tambah Peserta')
        );
        if (btnTambah && !document.querySelector('.ant-modal-content')) {
            await ultraClick(btnTambah);
            await sleep(1500);
        }

        const inpNIK = getInput("nik");
        if (inpNIK) {
            forceInject(inpNIK, data.nik);
            await sleep(300);
            const btnCek = Array.from(document.querySelectorAll('button')).find(b =>
                b.innerText.includes('Cek NIK') || b.innerText.includes('Cari')
            );
            if (btnCek) await ultraClick(btnCek);
        }

        showLoading("⏳ Menunggu Dukcapil Mereset Form...");
        await sleep(5000);
        showLoading("⚡ MENGISI DATA AWAL... ⚡");

        // NAMA
        let inpNama = getInput("nama lengkap");
        if (inpNama) forceInject(inpNama, data.nama);

        // WHATSAPP / TELEPON
        let cleanHP = (data.hp || "").replace(/^0/, "");
        let inpWA = getInput("whatsapp") || getInput("telepon");
        if (inpWA) forceInject(inpWA, cleanHP);

        // JENIS KELAMIN (Vue/Tailwind Dropdown)
        console.log("[BOT] Memproses Jenis Kelamin:", data.jk);
        let rawJK = (data.jk || "").trim().toUpperCase();
        let textToFindJK = "";

        if (rawJK.includes("LAKI") || rawJK === "L" || rawJK === "LK") {
            textToFindJK = "Laki-laki";
        } else if (rawJK.includes("PEREM") || rawJK === "P" || rawJK === "PR" || rawJK.includes("WANITA")) {
            textToFindJK = "Perempuan";
        }

        if (textToFindJK !== "") {
            const allElements = Array.from(document.querySelectorAll('span, div.cursor-pointer, label'));
            const triggerJK = allElements.find(el => {
                const txt = (el.innerText || "").toLowerCase().trim();
                return txt === 'pilih jenis kelamin' || txt === 'jenis kelamin';
            });

            if (triggerJK) {
                const clickableTrigger = triggerJK.closest('.cursor-pointer') || triggerJK;
                await ultraClick(clickableTrigger);
                await sleep(1000);

                let optionFound = false;
                for (let i = 0; i < 15; i++) {
                    const possibleOptions = Array.from(document.querySelectorAll('*')).filter(el => {
                        return (el.innerText || "").trim() === textToFindJK && el.children.length === 0;
                    });

                    if (possibleOptions.length > 0) {
                        const targetOption = possibleOptions[possibleOptions.length - 1];
                        await ultraClick(targetOption);
                        console.log("[BOT] Sukses mengklik Jenis Kelamin:", textToFindJK);
                        optionFound = true;
                        await sleep(800);
                        break;
                    }
                    await sleep(400);
                }
            }
        }

        // TANGGAL LAHIR (mx-datepicker)
        let tglRaw = data.tgl || "";
        if (tglRaw.trim() !== "") {
            let parts = tglRaw.split(/[-/]/);
            if (parts.length === 3) {
                let yyyy, mm, dd;
                if (parts[0].length === 4) { yyyy = parts[0]; mm = parts[1]; dd = parts[2]; }
                else { dd = parts[0]; mm = parts[1]; yyyy = parts[2]; }

                const targetDay = parseInt(dd, 10).toString();
                const targetMonthIdx = parseInt(mm, 10) - 1;
                const targetYear = yyyy;

                const wrappers = Array.from(document.querySelectorAll('.mx-input-wrapper'));
                const targetWrapper = wrappers.find(w => w.innerText.toLowerCase().includes('tanggal lahir'));

                if (targetWrapper) {
                    await ultraClick(targetWrapper);
                    await sleep(800);

                    const btnYear = document.querySelector('.mx-btn-current-year');
                    if (btnYear) {
                        await ultraClick(btnYear);
                        await sleep(600);
                        for (let i = 0; i < 15; i++) {
                            const yearCells = Array.from(document.querySelectorAll('.mx-table-year td'));
                            const cell = yearCells.find(c => c.innerText.trim() === targetYear);
                            if (cell) { await ultraClick(cell); await sleep(600); break; }
                            else {
                                const btnPrev = document.querySelector('.mx-btn-icon-double-left') || document.querySelector('.mx-icon-double-left')?.closest('button');
                                if (btnPrev) { await ultraClick(btnPrev); await sleep(500); }
                                else break;
                            }
                        }
                    }

                    if (document.querySelectorAll('.mx-table-month td').length === 0) {
                        const btnMonth = document.querySelector('.mx-btn-current-month');
                        if (btnMonth) { await ultraClick(btnMonth); await sleep(600); }
                    }

                    const monthCells = Array.from(document.querySelectorAll('.mx-table-month td'));
                    if (monthCells.length > targetMonthIdx) { await ultraClick(monthCells[targetMonthIdx]); await sleep(600); }

                    const dateCells = Array.from(document.querySelectorAll('.mx-table-date td:not(.not-current-month):not(.out-in)'));
                    const dayCell = dateCells.find(c => c.innerText.trim() === targetDay);
                    if (dayCell) { await ultraClick(dayCell); await sleep(800); }
                }
            }
        }

        // INFO UI UPDATE
        hideLoading();
        const infoEl = document.getElementById(CONFIG.INFO_ID);
        if (infoEl) {
            infoEl.innerHTML = `
                <div style="background:#00c8ff; color:#000; padding:8px; border-radius:5px; text-align:center; font-weight:bold; margin-bottom:8px;">
                    ✅ HALAMAN 1 OTOMATIS
                </div>
                <div style="background:#222; border:1px solid #555; padding:8px; border-radius:5px; font-size:12px; line-height:1.7;">
                    <b>📌 DATA SEKOLAH:</b><br><br>
                    • Nama: <b style="color:#00c8ff;">${data.nama || '-'}</b><br>
                    • Tgl: <b style="color:#00c8ff;">${data.tgl || '-'}</b><br>
                    • Sekolah: <b style="color:#00c8ff;">${data.sekolah || '-'}</b><br>
                    • Kelas: <b style="color:#00c8ff;">${data.kelas || '-'}</b><br>
                    • Disabilitas: <b style="color:#00c8ff;">${data.disabilitas || 'Tidak memiliki disabilitas'}</b><br>
                </div>
                <div style="margin-top:8px; font-size:11px; color:#aaa; text-align:center;">
                    Bot memantau tombol <b>'Selanjutnya'</b>...
                </div>
            `;
        }

        // AUTO NEXT - wait for button to enable
        let btnLanjut = null;
        while (true) {
            btnLanjut = Array.from(document.querySelectorAll('button')).find(b =>
                b.innerText.includes('Selanjutnya') && !b.disabled && !b.classList.contains('ant-btn-disabled')
            );
            if (btnLanjut) break;
            await sleep(500);
        }

        await ultraClick(btnLanjut);
        console.log("[BOT] Menunggu popup Lanjutkan...");

        while (true) {
            const lanjutBtn = Array.from(document.querySelectorAll('button.btn-fill-primary')).find(btn =>
                (btn.innerText || "").includes("Lanjutkan")
            );
            if (lanjutBtn) {
                console.log("[BOT] Popup validasi ditemukan");
                await ultraClick(lanjutBtn);
                break;
            }
            await sleep(500);
        }

        // HALAMAN 2
        await eksekusiHalamanDua(data);
    }

    // ============================================================
    // UI CONTROL & DRAGGABLE LOGIC
    // ============================================================
    function updateStatus(text) {
        const el = document.getElementById(CONFIG.INFO_ID);
        if (el) el.innerHTML = `Status: <b style="color:#00c8ff;">${text}</b>`;
    }

    function initUI() {
        if (document.getElementById(CONFIG.UI_ID)) return;

        const box = document.createElement("div");
        box.id = CONFIG.UI_ID;
        box.style.cssText = "position:fixed;top:150px;right:20px;background:#111;color:#fff;padding:15px;border-radius:12px;z-index:99999;width:270px;font-family:sans-serif;box-shadow:0 0 15px #00c8ff; border: 2px solid #222;";

        box.innerHTML = `
            <div id="${CONFIG.DRAG_HANDLE_ID}" style="text-align:center; margin-bottom:10px; cursor:move; background:#222; padding:8px; border-radius:8px; border:1px solid #444;" title="Klik dan tahan untuk menggeser bot">
                <b style="color:#00c8ff; font-size:16px;">Register SEKOLAH</b><br>
                <span style="font-size:10px; color:#aaa; letter-spacing:1px;">UPTD Puskesmas Antapani</span>
            </div>
            <div style="background:#222; padding:10px; border-radius:8px; text-align:center; margin-bottom:10px; border:1px solid #444;">
                <b style="color:#ffcc00; font-size:11px;">⚡ TEMPEL/SCAN NIK DI SINI ⚡</b><br>
                <input id="${CONFIG.NIK_INPUT_ID}" placeholder="16 Digit NIK..." style="width:90%; margin-top:8px; padding:8px; border-radius:5px; background:#000; color:#00c8ff; font-weight:bold; text-align:center; border:1px solid #00c8ff; outline:none;">

                <button id="${CONFIG.RESET_BTN_ID}" style="width:95%; margin-top:10px; padding:8px; border-radius:5px; background:#b30000; color:#fff; font-weight:bold; cursor:pointer; border:1px solid #ff3333; transition:0.2s;" title="Hapus cache dan download ulang database terbaru">
                    ♻️ BERSIHKAN & UPDATE DATA
                </button>
            </div>
            <div id="${CONFIG.INFO_ID}" style="font-size:12px; line-height:1.5; color:#ccc;">
                Status: <b style="color:#00c8ff;">Siaga. Menunggu NIK...</b>
            </div>
        `;
        document.body.appendChild(box);

        // Draggable
        const dragHeader = document.getElementById(CONFIG.DRAG_HANDLE_ID);
        let isDraggingBox = false;
        let offsetX, offsetY;

        dragHeader.addEventListener('mousedown', function (e) {
            isDraggingBox = true;
            offsetX = e.clientX - box.getBoundingClientRect().left;
            offsetY = e.clientY - box.getBoundingClientRect().top;
            box.style.opacity = "0.8";
        });

        document.addEventListener('mousemove', function (e) {
            if (isDraggingBox) {
                box.style.right = 'auto';
                box.style.bottom = 'auto';
                box.style.left = (e.clientX - offsetX) + 'px';
                box.style.top = (e.clientY - offsetY) + 'px';
            }
        });

        document.addEventListener('mouseup', function () {
            if (isDraggingBox) {
                isDraggingBox = false;
                box.style.opacity = "1";
            }
        });

        // RESET / UPDATE BUTTON
        document.getElementById(CONFIG.RESET_BTN_ID).addEventListener('click', async () => {
            document.getElementById(CONFIG.NIK_INPUT_ID).value = "";
            isProcessing = false;
            cachedSheetDataList = null;

            document.getElementById(CONFIG.INFO_ID).innerHTML = `<b style="color:#ffcc00;">Menghapus Cache & Mengunduh Ulang... ⏳</b>`;

            gmDelete(CONFIG.CACHE_KEY);
            gmDelete(CONFIG.CACHE_TIME_KEY);

            try {
                await cariData("0000000000000000");
                document.getElementById(CONFIG.INFO_ID).innerHTML = `<b style="color:#00c8ff;">✅ Database Terbaru Berhasil Diunduh!<br>Silakan masukkan NIK.</b>`;
                playSound('sukses');
            } catch (err) {
                document.getElementById(CONFIG.INFO_ID).innerHTML = `<b style="color:#ff3333;">❌ Gagal mengunduh. Periksa koneksi internet Anda.</b>`;
                playSound('error');
            }
        });

        // NIK INPUT HANDLER
        async function prosesNIK(val) {
            if (val.length === 16) {
                if (isProcessing) {
                    console.log("[BOT] Gagal: Bot sedang memproses data lain.");
                    document.getElementById(CONFIG.INFO_ID).innerHTML = `<b style="color:#ff3333;">Bot sedang sibuk! Klik "Bersihkan & Update" jika macet.</b>`;
                    return;
                }

                isProcessing = true;
                document.getElementById(CONFIG.INFO_ID).innerHTML = `<b style="color:#ffcc00;">Mencari NIK: ${val}...</b>`;

                try {
                    let data = await cariData(val);
                    if (data) {
                        await autoPilotSikatHabis(data);
                        playSound('selesai');
                    } else {
                        document.getElementById(CONFIG.INFO_ID).innerHTML = `<b style="color:#ff3333;">Data NIK ${val} tidak ditemukan!</b>`;
                        playSound('error');
                    }
                } catch (err) {
                    console.log("[BOT ERROR]", err);
                    sendBotErrorLog("autoPilotSikatHabis", err.message || err);
                    hideLoading();
                    document.getElementById(CONFIG.INFO_ID).innerHTML = `<b style="color:#ff3333;">Terjadi Kendala. Coba lagi!</b>`;
                    playSound('error');
                } finally {
                    document.getElementById(CONFIG.NIK_INPUT_ID).value = "";
                    isProcessing = false;
                }
            } else {
                console.log("[BOT] NIK belum 16 digit, saat ini: " + val.length);
            }
        }

        // Input listener
        document.getElementById(CONFIG.NIK_INPUT_ID).addEventListener('input', async (e) => {
            let val = e.target.value.replace(/\D/g, '');
            await prosesNIK(val);
        });

        // Paste listener
        document.getElementById(CONFIG.NIK_INPUT_ID).addEventListener('paste', async (e) => {
            setTimeout(() => {
                let val = e.target.value.replace(/\D/g, '');
                console.log("[BOT] Paste terdeteksi, NIK: " + val);
                prosesNIK(val);
            }, 50);
        });
    }

    // Initialize UI after DOM ready
    setTimeout(initUI, 1500);

})(typeof GM_xmlhttpRequest !== "undefined" ? GM_xmlhttpRequest : null);
