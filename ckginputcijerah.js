// ===== 1. FUNGSI CARI DATA DARI SHEET =====
    function parseCSV(text) {
        const rows = [];
        let row = [];
        let cur = '';
        let inQuotes = false;

        for (let i = 0; i < text.length; i++) {
            const c = text[i];
            const next = text[i + 1];

            if (c === '"') {
                if (inQuotes && next === '"') {
                    cur += '"';
                    i++;
                } else {
                    inQuotes = !inQuotes;
                }
            } else if (c === ',' && !inQuotes) {
                row.push(cur.trim());
                cur = '';
            } else if ((c === '\r' || c === '\n') && !inQuotes) {
                if (c === '\r' && next === '\n') i++;
                row.push(cur.trim());
                if (row.some(cell => cell !== '')) rows.push(row);
                row = [];
                cur = '';
            } else {
                cur += c;
            }
        }
        row.push(cur.trim());
        if (row.some(cell => cell !== '')) rows.push(row);
        return rows;
    }

    function normYaTidak(val, fallback) {
        const s = (val || '').trim().toLowerCase();
        if (!s) return fallback;
        if (s === 'ya' || s === 'y' || s === '1' || s === 'true') return 'Ya';
        if (s === 'tidak' || s === 't' || s === '0' || s === 'false') return 'Tidak';
        return fallback;
    }

    function extractGula(cells) {
        // Prioritas 1: ambil angka Glukosa dari teks hasil lab (col AN / index 39, cadangan AL / index 37)
        const teksLab = `${cells[39] || ''} ${cells[37] || ''}`;
        const match = teksLab.match(/(?:Glukosa|Gula\s*darah)\s*(?:Sewaktu|Puasa)?\s*[:=]\s*(\d+(?:[.,]\d+)?)/i);
        if (match) return match[1].replace(',', '.');

        // Prioritas 2: fallback ke col AI / CATATAN PENUNJANG (index 34) jika berupa angka
        const penunjang = (cells[34] || '').trim();
        if (/^\d+(?:[.,]\d+)?$/.test(penunjang)) return penunjang.replace(',', '.');

        return '';
    }

    function buildPasien(cells, target) {
        const dataDefault = ['Ya', 'Tidak', 'Ya', 'Tidak', 'Tidak', 'Ya', 'Tidak', 'Tidak', 'Ya', 'Tidak'];

        return {
            nik: target,
            nama: cells[3] || '',
            sistole: cells[22] || '',
            diastole: cells[23] || '',
            bb: cells[25] || '',
            tb: cells[26] || '',
            lp: cells[28] || '',
            gula: extractGula(cells),
            merokok: 'Tidak', // Tidak ada kolom merokok di spreadsheet
            skilasKog1: normYaTidak(cells[40], 'Ya'),    // AO
            skilasKog2: normYaTidak(cells[41], 'Ya'),    // AP
            skilasKog3: normYaTidak(cells[42], 'Ya'),    // AQ
            skilasMob:  normYaTidak(cells[43], 'Ya'),    // AR
            skilasMal1: normYaTidak(cells[44], 'Tidak'), // AS
            skilasMal2: normYaTidak(cells[45], 'Tidak'), // AT
            skilasMal3: normYaTidak(cells[46], 'Tidak'), // AU
            mata:       normYaTidak(cells[47], 'Tidak'), // AV
            // AW (48) = Hitung jari, AX (49) = Tes bisik
            skilasDep1: normYaTidak(cells[50], 'Tidak'), // AY
            skilasDep2: normYaTidak(cells[51], 'Tidak'), // AZ
            dataDefault: dataDefault
        };
    }

    async function cariData(nikInput) {
        const target = String(nikInput).replace(/[^0-9]/g, '');
        if (!target) return null;

        const url = `https://docs.google.com/spreadsheets/d/${SHEET_ID}/export?format=csv&gid=${SHEET_GID}`;
        const res = await fetch(url);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);

        const text = await res.text();
        if (/^\s*<!doctype|^\s*<html/i.test(text)) {
            throw new Error('Respons berupa HTML (cek izin akses atau konversi file .xlsx ke Google Sheets native).');
        }

        const rows = parseCSV(text);
        if (rows.length < 2) throw new Error('Sheet kosong / tidak terbaca.');

        // Baca dari baris terakhir ke atas agar pasien dengan kunjungan ulang mendapat data terbaru
        for (let i = rows.length - 1; i >= 1; i--) {
            const cells = rows[i];
            if (!cells || cells.length < 8) continue;
            const nik = (cells[7] || '').replace(/[^0-9]/g, '');
            if (nik && nik === target) {
                log('Data ditemukan di baris CSV:', i + 1, cells[3]);
                return buildPasien(cells, target);
            }
        }
        return null;
    }
