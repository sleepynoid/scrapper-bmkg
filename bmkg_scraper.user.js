// ==UserScript==
// @name         BMKG DataOnline - Auto Scrapper
// @namespace    https://dataonline.bmkg.go.id/
// @version      1.1.0
// @description  Auto scrapping data cuaca harian dari BMKG DataOnline dengan mode batch dan auto-submit survey
// @author       grabber-bmkg
// @match        https://dataonline.bmkg.go.id/data-harian
// @grant        GM_addStyle
// @grant        GM_download
// @grant        GM_notification
// @grant        GM_setValue
// @grant        GM_getValue
// @grant        GM_xmlhttpRequest
// @connect      dataonline.bmkg.go.id
// @run-at       document-idle
// ==/UserScript==

(function () {
    'use strict';

    // ─── CONSTANTS ────────────────────────────────────────────────────────────
    const BASE_URL = 'https://dataonline.bmkg.go.id';
    const SCRAPER_ID = 'bmkg-scraper-panel';

    const PARAMETERS = [
        { value: 'wind_dir',     label: 'Arah angin maks (ddd_x)' },
        { value: 'wind_dir_car', label: 'Arah angin terbanyak (ddd_car)' },
        { value: 'rainfall',     label: 'Curah hujan (RR)' },
        { value: 'wind_speed',   label: 'Kecepatan angin maks (ff_x)' },
        { value: 'wind_avg',     label: 'Kecepatan angin rata-rata (ff_avg)' },
        { value: 'hum_avg',      label: 'Kelembapan rata-rata (RH_avg)' },
        { value: 'sunshine',     label: 'Penyinaran matahari (ss)' },
        { value: 'temp_max',     label: 'Temperatur maksimum (Tx)' },
        { value: 'temp_min',     label: 'Temperatur minimum (Tn)' },
        { value: 'temp_avg',     label: 'Temperatur rata-rata (Tavg)' },
    ];

    // Dummy survey defaults — configurable via UI
    const SURVEY_DEFAULTS = {
        nama: 'Pengguna BMKG',
        usia: '20_29',
        jk: 'Laki-laki',
        pendidikan: 'S1',
        instansi: 'eksternalbmkg',
        namaInstansi: 'Universitas / Penelitian',
        bidang: 'pendidikan',
        jabatan: 'mahasiswa',
        keperluan: 'penelitian_akademik',
        komentar: 'Data sangat membantu. Terima kasih BMKG.',
        starRating: '4',       // nilai 1-4 untuk semua bintang
        checkbox28: 'tidak_ada',
    };

    // ─── STATE ────────────────────────────────────────────────────────────────
    let state = {
        running: false,
        stop: false,
        queue: [],
        done: 0,
        failed: 0,
        surveyConfig: { ...SURVEY_DEFAULTS },
    };

    // ─── UTILITY ──────────────────────────────────────────────────────────────
    const delay = (ms) => new Promise(res => setTimeout(res, ms));

    function getCsrfToken() {
        const meta = document.querySelector('meta[name="csrf-token"]');
        return meta ? meta.getAttribute('content') : '';
    }

    function formatDate(d) {
        // Returns dd-mm-yyyy (format API BMKG)
        const dd = String(d.getDate()).padStart(2, '0');
        const mm = String(d.getMonth() + 1).padStart(2, '0');
        const yyyy = d.getFullYear();
        return `${dd}-${mm}-${yyyy}`;
    }

    function parseDate(str) {
        // Parses dd-mm-yyyy
        const [dd, mm, yyyy] = str.split('-').map(Number);
        return new Date(yyyy, mm - 1, dd);
    }

    /** Konversi yyyy-mm-dd (input[type=date]) → dd-mm-yyyy (format BMKG) */
    function toApiDate(isoStr) {
        const [yyyy, mm, dd] = isoStr.split('-');
        return `${dd}-${mm}-${yyyy}`;
    }

    const BULAN_ID = [
        'Januari','Februari','Maret','April','Mei','Juni',
        'Juli','Agustus','September','Oktober','November','Desember'
    ];

    /**
     * Buat nama file yang human-readable.
     * Format normal (bulan penuh): "BMKG_Stasiun_Meteorologi_Perak_I_Mei_2024.xls"
     * Format parsial (sebagian bulan): "BMKG_Stasiun_Meteorologi_Perak_I_15_Mei_2024_sd_31_Mei_2024.xls"
     */
    function buildFilename(stationName, stationId, from, to) {
        // from / to  dalam format  dd-mm-yyyy
        const [fromDd, fromMm, fromYyyy] = from.split('-').map(Number);
        const [toDd,   toMm,   toYyyy]   = to.split('-').map(Number);

        const isFirstDay = fromDd === 1;
        const isLastDay  = toDd === lastDayOfMonth(toYyyy, toMm - 1);
        const sameMY     = fromMm === toMm && fromYyyy === toYyyy;

        let periodeStr;
        if (sameMY && isFirstDay && isLastDay) {
            // Contoh: Mei_2024
            periodeStr = `${BULAN_ID[fromMm - 1]}_${fromYyyy}`;
        } else if (sameMY) {
            // Contoh: 15_Mei_2024_sd_31_Mei_2024
            periodeStr = `${fromDd}_${BULAN_ID[fromMm-1]}_${fromYyyy}_sd_${toDd}_${BULAN_ID[toMm-1]}_${toYyyy}`;
        } else {
            periodeStr = `${fromDd}_${BULAN_ID[fromMm-1]}_${fromYyyy}_sd_${toDd}_${BULAN_ID[toMm-1]}_${toYyyy}`;
        }

        // Nama stasiun: hapus awalan ID/dash, hapus karakter ilegal, ganti spasi → underscore
        // Format asli dari dropdown: "96933 — Stasiun Meteorologi Perak I"
        const cleanStation = (stationName || String(stationId))
            .replace(/^[\d\s—\-]+/, '')     // hilangkan awalan angka, spasi, dash, mdash
            .replace(/[/\\:*?"<>|]/g, '')   // hapus karakter ilegal di nama file
            .trim()
            .replace(/\s+/g, '_');          // spasi → underscore

        return `BMKG_${cleanStation}_${periodeStr}.xls`;
    }

    /** Ambil tanggal terakhir dalam bulan */
    function lastDayOfMonth(year, month) {
        return new Date(year, month + 1, 0).getDate();
    }

    /**
     * Split date range menjadi chunk per bulan kalender.
     * Contoh: 01-05-2024 s/d 31-07-2024 →
     *   [{ from:'01-05-2024', to:'31-05-2024' },
     *    { from:'01-06-2024', to:'30-06-2024' },
     *    { from:'01-07-2024', to:'31-07-2024' }]
     */
    function splitByCalendarMonth(fromStr, toStr) {
        const chunks = [];
        const start = parseDate(fromStr);
        const end   = parseDate(toStr);

        let curYear  = start.getFullYear();
        let curMonth = start.getMonth(); // 0-indexed
        let curDay   = start.getDate();

        while (true) {
            const lastDay = lastDayOfMonth(curYear, curMonth);
            // Akhir chunk = akhir bulan ini, tapi tidak melebihi `end`
            const chunkEndDate = new Date(curYear, curMonth, lastDay);
            const effectiveEnd = chunkEndDate < end ? chunkEndDate : end;

            chunks.push({
                from: formatDate(new Date(curYear, curMonth, curDay)),
                to:   formatDate(effectiveEnd),
            });

            // Jika sudah melewati/sama dengan akhir range, selesai
            if (effectiveEnd >= end) break;

            // Lanjut ke bulan berikutnya, mulai dari tanggal 1
            curMonth++;
            if (curMonth > 11) { curMonth = 0; curYear++; }
            curDay = 1;
        }
        return chunks;
    }

    /** Validasi range tanggal: max 2 tahun ke belakang, max sampai kemarin */
    function validateDateRange(fromStr, toStr) {
        const today = new Date();
        today.setHours(0,0,0,0);
        const yesterday = new Date(today);
        yesterday.setDate(yesterday.getDate() - 1);
        const twoYearsAgo = new Date(today);
        twoYearsAgo.setFullYear(today.getFullYear() - 2);

        const fromDate = parseDate(fromStr);
        const toDate   = parseDate(toStr);

        if (fromDate < twoYearsAgo) {
            return { ok: false, msg: `Tanggal awal (${fromStr}) melebihi batas 2 tahun terakhir (min: ${formatDate(twoYearsAgo)})` };
        }
        if (toDate > yesterday) {
            return { ok: false, msg: `Tanggal akhir (${toStr}) tidak boleh lebih dari kemarin (${formatDate(yesterday)})` };
        }
        if (fromDate > toDate) {
            return { ok: false, msg: 'Tanggal awal tidak boleh setelah tanggal akhir' };
        }
        return { ok: true };
    }

    function serializeParams(params) {
        return Object.entries(params)
            .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
            .join('&');
    }

    function log(msg, type = 'info') {
        const box = document.getElementById('bmkg-log');
        if (!box) return;
        const colors = { info: '#a8d8ea', success: '#4caf50', error: '#f44336', warn: '#ff9800' };
        const time = new Date().toLocaleTimeString('id-ID');
        box.innerHTML += `<div style="color:${colors[type] || '#fff'};margin:2px 0;font-size:11px">[${time}] ${msg}</div>`;
        box.scrollTop = box.scrollHeight;
    }

    function setProgress(val, max) {
        const bar = document.getElementById('bmkg-progress-bar');
        const label = document.getElementById('bmkg-progress-label');
        if (!bar || !label) return;
        const pct = max > 0 ? Math.round((val / max) * 100) : 0;
        bar.style.width = pct + '%';
        label.textContent = `${val} / ${max} (${pct}%)`;
    }

    // ─── API CALLS ────────────────────────────────────────────────────────────
    function ajaxPost(url, bodyStr) {
        return new Promise((resolve, reject) => {
            GM_xmlhttpRequest({
                method: 'POST',
                url: BASE_URL + url,
                headers: {
                    'Content-Type': 'application/x-www-form-urlencoded',
                    'X-CSRF-TOKEN': getCsrfToken(),
                    'X-Requested-With': 'XMLHttpRequest',
                    'Referer': BASE_URL + '/data-harian',
                },
                data: bodyStr,
                onload: (res) => {
                    try {
                        resolve(JSON.parse(res.responseText));
                    } catch {
                        resolve(res.responseText);
                    }
                },
                onerror: reject,
                ontimeout: () => reject(new Error('Timeout')),
                timeout: 60000,
            });
        });
    }

    function ajaxGet(url, params = {}) {
        const qs = serializeParams(params);
        return new Promise((resolve, reject) => {
            GM_xmlhttpRequest({
                method: 'GET',
                url: BASE_URL + url + (qs ? '?' + qs : ''),
                headers: {
                    'X-CSRF-TOKEN': getCsrfToken(),
                    'X-Requested-With': 'XMLHttpRequest',
                    'Referer': BASE_URL + '/data-harian',
                },
                onload: (res) => {
                    try { resolve(JSON.parse(res.responseText)); }
                    catch { resolve(res.responseText); }
                },
                onerror: reject,
                timeout: 30000,
            });
        });
    }

    async function prosesDataHarian(stationId, parameters, from, to) {
        const csrf = getCsrfToken();
        let body = `_token=${encodeURIComponent(csrf)}&type=mkg&station_id=${stationId}`;
        parameters.forEach(p => { body += `&parameter[]=${p}`; });
        body += `&from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`;
        return ajaxPost('/proses-data-harian', body);
    }

    async function submitSurvey(stationId, parameters, from, to, cfg) {
        const csrf = getCsrfToken();
        // Build survey payload
        const s = cfg;
        let body = `_token=${encodeURIComponent(csrf)}`;
        body += `&id_soal[1]=1&jawaban[1]=${encodeURIComponent(s.nama)}`;
        body += `&id_soal[2]=2&jawaban[2]=${s.usia}`;
        body += `&id_soal[3]=3&jawaban[3]=${encodeURIComponent(s.jk)}`;
        body += `&id_soal[4]=4&jawaban[4]=${s.pendidikan}`;       // SMA/Diploma/S1/S2/S3
        body += `&id_soal[5]=5&jawaban[5]=${s.instansi}`;          // internal/eksternal bmkg
        // question 6 = pendidikan terakhir (using same value)
        body += `&id_soal[6]=6&jawaban[6]=${s.pendidikan}`;
        body += `&id_soal[7]=7&jawaban[7]=${s.instansi}`;
        body += `&id_soal[8]=8&jawaban[8]=${encodeURIComponent(s.namaInstansi)}`;
        body += `&id_soal[9]=9&jawaban[9]=${s.bidang}`;
        body += `&id_soal[10]=10&jawaban[10]=${s.jabatan}`;

        // Star ratings Q11–Q27 (rating 1-4)
        for (let i = 11; i <= 27; i++) {
            body += `&id_soal[${i}]=${i}&jawaban[${i}]=${s.starRating}`;
        }

        // Q28 - checkbox layanan lain
        body += `&id_soal[28]=28&jawaban[28][]=${s.checkbox28}`;
        body += `&comment=${encodeURIComponent(s.komentar)}`;

        // Append form data (same as main form)
        body += `&type=mkg&station_id=${stationId}`;
        parameters.forEach(p => { body += `&parameter[]=${p}`; });
        body += `&from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`;

        return ajaxPost('/proses-data-harian-feedback', body);
    }

    /**
     * Trigger download via anchor click di context browser.
     * Cara ini menyertakan session cookie secara otomatis,
     * Dua mode download tersedia:
     *  1. GM_download  → silent, tanpa dialog Save As, tidak membawa cookie
     *  2. Anchor click → membawa cookie, tapi mengikuti setting "Ask where to save" browser
     */
    function triggerBrowserDownload(downloadLink, filename, silent = false) {
        if (silent) {
            // Mode silent: gm_download, tidak ada dialog Save As
            try {
                GM_download({ url: downloadLink, name: filename, saveAs: false });
                return;
            } catch (e) {
                // Fallback ke anchor click jika GM_download tidak tersedia
            }
        }
        // Mode normal: anchor click (membawa cookie browser)
        const a = document.createElement('a');
        a.href = downloadLink;
        a.download = filename;
        a.style.display = 'none';
        document.body.appendChild(a);
        a.click();
        setTimeout(() => { document.body.removeChild(a); }, 2000);
    }

    async function downloadExcel(stationId, parameters, from, to, idfeedback, stationName) {
        const csrf = getCsrfToken();
        let body = `_token=${encodeURIComponent(csrf)}&type=mkg&station_id=${stationId}`;
        parameters.forEach(p => { body += `&parameter[]=${p}`; });
        body += `&from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`;
        if (idfeedback) body += `&idfeedback=${idfeedback}`;

        const res = await ajaxPost('/export-excel-data-harian', body);
        if (res && res.download_link) {
            const filename = buildFilename(stationName, stationId, from, to);
            const silentMode = document.getElementById('bmkg-silent-dl')?.checked ?? false;
            log(`   ↓ Link: ${res.download_link}`, 'info');
            triggerBrowserDownload(res.download_link, filename, silentMode);
            // Jeda agar browser tidak memblok multiple download sekaligus
            await delay(1500);
            return { success: true, filename, link: res.download_link };
        }
        throw new Error(res?.message || 'Download link tidak ditemukan dalam response');
    }

    // ─── SCRAPE ONE STATION ───────────────────────────────────────────────────
    async function scrapeOne(item, parameters, cfg) {
        const { stationId, stationName, from, to } = item;
        log(`⏳ Memproses ${stationName} [${stationId}] periode ${from} s/d ${to}`, 'info');

        // Step 1: Proses
        const prosesRes = await prosesDataHarian(stationId, parameters, from, to);
        if (!prosesRes || !prosesRes.getStation) {
            throw new Error('Response proses-data-harian tidak valid: ' + JSON.stringify(prosesRes));
        }
        log(`   ✓ Data stasiun ditemukan: ${prosesRes.getStation.station_name}`, 'info');

        // Step 2: Auto-submit survey
        const surveyRes = await submitSurvey(stationId, parameters, from, to, cfg);
        const idfeedback = surveyRes?.idfeedback;
        if (!idfeedback) {
            log(`   ⚠ Survey mungkin sudah diisi, lanjut download...`, 'warn');
        } else {
            log(`   ✓ Survey berhasil (idfeedback=${idfeedback})`, 'info');
        }

        // Step 3: Download Excel
        await delay(1000);
        const dlResult = await downloadExcel(stationId, parameters, from, to, idfeedback, stationName);
        log(`   ✓ Download: ${dlResult.filename}`, 'success');

        return dlResult;
    }

    // ─── BATCH RUNNER ─────────────────────────────────────────────────────────
    async function runBatch() {
        const parameters = getSelectedParameters();
        if (parameters.length === 0) {
            alert('Pilih minimal satu parameter!');
            return;
        }

        const fromInput = document.getElementById('bmkg-from').value;
        const toInput   = document.getElementById('bmkg-to').value;
        if (!fromInput || !toInput) {
            alert('Isi rentang tanggal terlebih dahulu!');
            return;
        }

        // Konversi yyyy-mm-dd → dd-mm-yyyy untuk validasi & API
        const fromVal = toApiDate(fromInput);
        const toVal   = toApiDate(toInput);

        const validation = validateDateRange(fromVal, toVal);
        if (!validation.ok) {
            alert('⚠️ ' + validation.msg);
            return;
        }

        const stationSelect = document.getElementById('bmkg-station-select');
        const selectedOptions = Array.from(stationSelect.selectedOptions);
        if (selectedOptions.length === 0) {
            alert('Pilih minimal satu stasiun!');
            return;
        }

        // Build queue: split per bulan kalender
        state.queue = [];
        const chunks = splitByCalendarMonth(fromVal, toVal);
        selectedOptions.forEach(opt => {
            chunks.forEach(chunk => {
                state.queue.push({
                    stationId: opt.value,
                    stationName: opt.text,
                    from: chunk.from,
                    to: chunk.to,
                });
            });
        });

        state.running = true;
        state.stop = false;
        state.done = 0;
        state.failed = 0;
        const total = state.queue.length;

        document.getElementById('bmkg-btn-start').disabled = true;
        document.getElementById('bmkg-btn-stop').disabled = false;
        log(`🚀 Memulai batch: ${selectedOptions.length} stasiun × ${chunks.length} bulan = ${total} request`, 'info');
        setProgress(0, total);

        const delayMs = parseInt(document.getElementById('bmkg-delay').value) || 3000;
        const cfg = getSurveyConfig();

        for (let i = 0; i < state.queue.length; i++) {
            if (state.stop) {
                log('⛔ Dihentikan oleh pengguna.', 'warn');
                break;
            }
            const item = state.queue[i];
            try {
                await scrapeOne(item, parameters, cfg);
                state.done++;
                log(`✅ [${state.done}/${total}] Selesai: ${item.stationName} (${item.from} - ${item.to})`, 'success');
            } catch (err) {
                state.failed++;
                log(`❌ Gagal: ${item.stationName} — ${err.message}`, 'error');
            }
            setProgress(i + 1, total);
            if (i < state.queue.length - 1 && !state.stop) await delay(delayMs);
        }

        state.running = false;
        document.getElementById('bmkg-btn-start').disabled = false;
        document.getElementById('bmkg-btn-stop').disabled = true;
        log(`🏁 Selesai! Berhasil: ${state.done}, Gagal: ${state.failed}`, state.failed > 0 ? 'warn' : 'success');

        try {
            GM_notification({
                title: 'BMKG Scraper',
                text: `Selesai! ✅ ${state.done} berhasil, ❌ ${state.failed} gagal`,
                timeout: 5000,
            });
        } catch(_) { /* GM_notification opsional */ }
    }

    // ─── LOAD STATION LIST ────────────────────────────────────────────────────
    async function loadStations() {
        log('📡 Mengambil daftar stasiun...', 'info');
        try {
            const res = await ajaxGet('/mcstation-station-type', { type: 'mkg' });
            const stations = res?.mapStation || [];
            const sel = document.getElementById('bmkg-station-select');
            sel.innerHTML = '';
            stations.forEach(s => {
                const opt = document.createElement('option');
                opt.value = s.wmo_id;
                opt.textContent = `${s.wmo_id} — ${s.station_name}`;
                sel.appendChild(opt);
            });
            log(`✅ ${stations.length} stasiun dimuat.`, 'success');
        } catch (e) {
            log('❌ Gagal memuat stasiun: ' + e.message, 'error');
        }
    }

    // ─── GETTERS ──────────────────────────────────────────────────────────────
    function getSelectedParameters() {
        return Array.from(document.querySelectorAll('.bmkg-param-check:checked'))
            .map(el => el.value);
    }

    function getSurveyConfig() {
        return {
            nama:        document.getElementById('bmkg-s-nama')?.value      || SURVEY_DEFAULTS.nama,
            usia:        document.getElementById('bmkg-s-usia')?.value      || SURVEY_DEFAULTS.usia,
            jk:          document.getElementById('bmkg-s-jk')?.value       || SURVEY_DEFAULTS.jk,
            pendidikan:  document.getElementById('bmkg-s-pendidikan')?.value|| SURVEY_DEFAULTS.pendidikan,
            instansi:    document.getElementById('bmkg-s-instansi')?.value  || SURVEY_DEFAULTS.instansi,
            namaInstansi:document.getElementById('bmkg-s-namaInstansi')?.value || SURVEY_DEFAULTS.namaInstansi,
            bidang:      SURVEY_DEFAULTS.bidang,
            jabatan:     SURVEY_DEFAULTS.jabatan,
            komentar:    document.getElementById('bmkg-s-komentar')?.value  || SURVEY_DEFAULTS.komentar,
            starRating:  document.getElementById('bmkg-s-rating')?.value    || SURVEY_DEFAULTS.starRating,
            checkbox28:  SURVEY_DEFAULTS.checkbox28,
        };
    }

    // ─── UI BUILDER ───────────────────────────────────────────────────────────
    function buildUI() {
        if (document.getElementById(SCRAPER_ID)) return;

        const style = document.createElement('style');
        style.textContent = `
        #${SCRAPER_ID} {
            position: fixed;
            top: 80px;
            right: 16px;
            width: 360px;
            max-height: calc(100vh - 100px);
            overflow-y: auto;
            background: linear-gradient(135deg, rgba(8,24,55,0.97) 0%, rgba(12,48,90,0.97) 100%);
            backdrop-filter: blur(16px);
            border: 1px solid rgba(20,140,210,0.4);
            border-radius: 14px;
            box-shadow: 0 8px 40px rgba(0,0,0,0.6), inset 0 1px 0 rgba(255,255,255,0.07);
            z-index: 99999;
            font-family: 'Inter', 'Segoe UI', sans-serif;
            color: #e4f0ff;
            scrollbar-width: thin;
            scrollbar-color: rgba(20,140,210,0.5) transparent;
        }
        #${SCRAPER_ID}::-webkit-scrollbar { width: 5px; }
        #${SCRAPER_ID}::-webkit-scrollbar-track { background: transparent; }
        #${SCRAPER_ID}::-webkit-scrollbar-thumb { background: rgba(20,140,210,0.5); border-radius: 4px; }
        .bmkg-header {
            display: flex;
            align-items: center;
            justify-content: space-between;
            padding: 12px 16px;
            background: linear-gradient(90deg, #0cb4db22, #1a5fa822);
            border-bottom: 1px solid rgba(12,180,219,0.2);
            border-radius: 14px 14px 0 0;
            cursor: move;
        }
        .bmkg-header h3 {
            margin: 0;
            font-size: 13px;
            font-weight: 700;
            letter-spacing: 0.5px;
            color: #0cb4db;
            display: flex;
            align-items: center;
            gap: 8px;
        }
        .bmkg-badge {
            font-size: 9px;
            padding: 1px 6px;
            background: #0cb4db33;
            border: 1px solid #0cb4db55;
            border-radius: 20px;
            color: #0cb4db;
        }
        .bmkg-collapse-btn {
            background: none;
            border: none;
            color: #a0b8d8;
            cursor: pointer;
            font-size: 16px;
            padding: 0 4px;
            transition: color 0.2s;
        }
        .bmkg-collapse-btn:hover { color: #0cb4db; }
        .bmkg-body { padding: 14px 16px; }
        .bmkg-section {
            margin-bottom: 14px;
        }
        .bmkg-label {
            font-size: 10px;
            font-weight: 600;
            letter-spacing: 0.8px;
            text-transform: uppercase;
            color: #5d8fbf;
            margin-bottom: 6px;
        }
        .bmkg-input, .bmkg-select {
            width: 100%;
            background: rgba(255,255,255,0.05);
            border: 1px solid rgba(20,140,210,0.25);
            border-radius: 7px;
            color: #e4f0ff;
            padding: 7px 10px;
            font-size: 12px;
            outline: none;
            box-sizing: border-box;
            transition: border-color 0.2s;
        }
        .bmkg-input:focus, .bmkg-select:focus {
            border-color: #0cb4db;
            background: rgba(12,180,219,0.08);
        }
        .bmkg-select[multiple] { height: 130px; }
        .bmkg-select option:checked {
            background: #0cb4db33;
        }
        .bmkg-row { display: flex; gap: 8px; }
        .bmkg-row > * { flex: 1; }
        .bmkg-param-grid {
            display: grid;
            grid-template-columns: 1fr 1fr;
            gap: 4px 10px;
        }
        .bmkg-param-item {
            display: flex;
            align-items: center;
            gap: 5px;
            font-size: 11px;
            cursor: pointer;
            padding: 2px 0;
        }
        .bmkg-param-item input[type=checkbox] {
            accent-color: #0cb4db;
            width: 13px;
            height: 13px;
        }
        .bmkg-divider {
            height: 1px;
            background: rgba(20,140,210,0.15);
            margin: 10px 0;
        }
        .bmkg-btn {
            border: none;
            border-radius: 8px;
            font-size: 12px;
            font-weight: 600;
            cursor: pointer;
            padding: 8px 14px;
            transition: all 0.2s;
            display: inline-flex;
            align-items: center;
            gap: 5px;
        }
        .bmkg-btn-primary {
            background: linear-gradient(135deg, #0cb4db, #1a7fbd);
            color: #fff;
            box-shadow: 0 4px 14px rgba(12,180,219,0.35);
        }
        .bmkg-btn-primary:hover:not(:disabled) {
            background: linear-gradient(135deg, #10d0fa, #1a93db);
            transform: translateY(-1px);
            box-shadow: 0 6px 18px rgba(12,180,219,0.5);
        }
        .bmkg-btn-danger {
            background: linear-gradient(135deg, #f44336, #c62828);
            color: #fff;
        }
        .bmkg-btn-danger:hover:not(:disabled) { opacity: 0.85; }
        .bmkg-btn-ghost {
            background: rgba(255,255,255,0.06);
            border: 1px solid rgba(255,255,255,0.12);
            color: #a0b8d8;
        }
        .bmkg-btn-ghost:hover { background: rgba(255,255,255,0.1); color: #e4f0ff; }
        .bmkg-btn:disabled { opacity: 0.4; cursor: not-allowed; transform: none !important; }
        .bmkg-actions { display: flex; gap: 8px; flex-wrap: wrap; }
        .bmkg-progress-wrap {
            background: rgba(255,255,255,0.05);
            border-radius: 20px;
            height: 8px;
            overflow: hidden;
            margin: 6px 0 2px;
        }
        #bmkg-progress-bar {
            height: 100%;
            width: 0%;
            background: linear-gradient(90deg, #0cb4db, #1a7fbd);
            border-radius: 20px;
            transition: width 0.4s ease;
        }
        #bmkg-progress-label {
            font-size: 10px;
            color: #5d8fbf;
            text-align: right;
        }
        #bmkg-log {
            background: rgba(0,0,0,0.35);
            border: 1px solid rgba(20,140,210,0.12);
            border-radius: 7px;
            height: 110px;
            overflow-y: auto;
            padding: 8px;
            font-size: 11px;
            font-family: 'JetBrains Mono', 'Courier New', monospace;
            scrollbar-width: thin;
            scrollbar-color: rgba(20,140,210,0.3) transparent;
        }
        #bmkg-log::-webkit-scrollbar { width: 3px; }
        #bmkg-log::-webkit-scrollbar-thumb { background: rgba(20,140,210,0.3); }
        .bmkg-tab-bar { display: flex; gap: 2px; margin-bottom: 12px; }
        .bmkg-tab {
            flex: 1;
            text-align: center;
            padding: 5px 0;
            font-size: 11px;
            font-weight: 600;
            border-radius: 6px;
            cursor: pointer;
            color: #5d8fbf;
            background: rgba(255,255,255,0.03);
            border: 1px solid transparent;
            transition: all 0.2s;
        }
        .bmkg-tab.active {
            background: rgba(12,180,219,0.15);
            border-color: rgba(12,180,219,0.3);
            color: #0cb4db;
        }
        .bmkg-tab-content { display: none; }
        .bmkg-tab-content.active { display: block; }
        .bmkg-select-all-btn {
            font-size: 10px;
            color: #0cb4db;
            cursor: pointer;
            text-decoration: underline;
            background: none;
            border: none;
            padding: 0;
        }
        .bmkg-hint { font-size: 10px; color: #4a6888; margin-top: 3px; }
        `;
        document.head.appendChild(style);

        // ── Panel HTML ──────────────────────────────────────────────────
        const panel = document.createElement('div');
        panel.id = SCRAPER_ID;
        panel.innerHTML = `
        <div class="bmkg-header" id="bmkg-drag-handle">
            <h3>🌦 BMKG Scraper <span class="bmkg-badge">v1.0</span></h3>
            <button class="bmkg-collapse-btn" id="bmkg-toggle" title="Sembunyikan/Tampilkan">▼</button>
        </div>
        <div id="bmkg-panel-body" class="bmkg-body">
            <div class="bmkg-tab-bar">
                <div class="bmkg-tab active" data-tab="scraper">Scraper</div>
                <div class="bmkg-tab" data-tab="survey">Survey Config</div>
                <div class="bmkg-tab" data-tab="log">Log</div>
            </div>

            <!-- ── TAB: SCRAPER ── -->
            <div class="bmkg-tab-content active" id="tab-scraper">
                <div class="bmkg-section">
                    <div class="bmkg-label">Stasiun <span style="color:#4a6888">(multi-pilih dengan Ctrl/Shift)</span></div>
                    <button class="bmkg-select-all-btn" id="bmkg-station-load">↻ Muat Daftar Stasiun</button>
                    <select id="bmkg-station-select" class="bmkg-select" multiple style="margin-top:5px">
                        <option disabled>Klik "Muat Daftar Stasiun" ↑</option>
                    </select>
                    <div class="bmkg-hint">Ctrl+A untuk pilih semua</div>
                </div>

                <div class="bmkg-section">
                    <div class="bmkg-label" style="display:flex;justify-content:space-between">
                        Parameter
                        <span>
                            <button class="bmkg-select-all-btn" id="bmkg-param-all">Pilih Semua</button>
                            &nbsp;|&nbsp;
                            <button class="bmkg-select-all-btn" id="bmkg-param-none">Hapus</button>
                        </span>
                    </div>
                    <div class="bmkg-param-grid">
                        ${PARAMETERS.map(p => `
                        <label class="bmkg-param-item">
                            <input type="checkbox" class="bmkg-param-check" value="${p.value}" checked>
                            <span>${p.label}</span>
                        </label>`).join('')}
                    </div>
                </div>

                <div class="bmkg-section">
                    <div class="bmkg-label">Rentang Tanggal</div>
                    <div class="bmkg-row">
                        <div>
                            <div class="bmkg-hint">Dari</div>
                            <input type="date" id="bmkg-from" class="bmkg-input">
                        </div>
                        <div>
                            <div class="bmkg-hint">Sampai</div>
                            <input type="date" id="bmkg-to" class="bmkg-input">
                        </div>
                    </div>
                    <div class="bmkg-hint" id="bmkg-chunk-info">⚡ Otomatis dibagi per bulan kalender. Pilih stasiun &amp; tanggal untuk melihat estimasi request.</div>
                </div>

                <div class="bmkg-section">
                    <div class="bmkg-label">Jeda Antar Request (ms)</div>
                    <input type="number" id="bmkg-delay" class="bmkg-input" value="3000" min="1000" step="500">
                    <div class="bmkg-hint">Minimal 1000ms agar tidak diblok server</div>
                </div>

                <div class="bmkg-section">
                    <label class="bmkg-param-item" style="gap:8px;cursor:pointer">
                        <input type="checkbox" id="bmkg-silent-dl" style="accent-color:#0cb4db;width:14px;height:14px">
                        <span style="font-size:12px;font-weight:600;color:#e4f0ff">Mode Silent Download</span>
                    </label>
                    <div class="bmkg-hint" style="margin-top:4px">
                        ✅ <b>Centang ini</b> → file langsung tersimpan tanpa dialog "Save As" (pakai GM_download).<br>
                        ⚠️ Jika file tidak terdownload, nonaktifkan — server BMKG mungkin butuh cookie login.
                    </div>
                </div>

                <div class="bmkg-actions">
                    <button class="bmkg-btn bmkg-btn-primary" id="bmkg-btn-start">▶ Mulai Scraping</button>
                    <button class="bmkg-btn bmkg-btn-danger" id="bmkg-btn-stop" disabled>⏹ Stop</button>
                    <button class="bmkg-btn bmkg-btn-ghost" id="bmkg-btn-clear-log">🗑 Clear Log</button>
                </div>

                <div class="bmkg-section" style="margin-top:12px">
                    <div class="bmkg-progress-wrap"><div id="bmkg-progress-bar"></div></div>
                    <div id="bmkg-progress-label">0 / 0 (0%)</div>
                </div>
            </div>

            <!-- ── TAB: SURVEY CONFIG ── -->
            <div class="bmkg-tab-content" id="tab-survey">
                <div class="bmkg-hint" style="margin-bottom:10px">Data ini digunakan untuk auto-submit survey kepuasan.</div>
                <div class="bmkg-section">
                    <div class="bmkg-label">Nama Lengkap</div>
                    <input type="text" id="bmkg-s-nama" class="bmkg-input" value="${SURVEY_DEFAULTS.nama}">
                </div>
                <div class="bmkg-section">
                    <div class="bmkg-label">Usia</div>
                    <select id="bmkg-s-usia" class="bmkg-select" style="height:auto">
                        <option value="under_20">&lt;20 Tahun</option>
                        <option value="20_29" selected>20–29 Tahun</option>
                        <option value="30_39">30–39 Tahun</option>
                        <option value="40_49">40–49 Tahun</option>
                        <option value="over_50">&gt;50 Tahun</option>
                    </select>
                </div>
                <div class="bmkg-section">
                    <div class="bmkg-label">Jenis Kelamin</div>
                    <select id="bmkg-s-jk" class="bmkg-select" style="height:auto">
                        <option value="Laki-laki" selected>Laki-laki</option>
                        <option value="Perempuan">Perempuan</option>
                    </select>
                </div>
                <div class="bmkg-section">
                    <div class="bmkg-label">Pendidikan</div>
                    <select id="bmkg-s-pendidikan" class="bmkg-select" style="height:auto">
                        <option value="SMA">SMA</option>
                        <option value="Diploma">Diploma</option>
                        <option value="S1" selected>S1</option>
                        <option value="S2">S2</option>
                        <option value="S3">S3</option>
                    </select>
                </div>
                <div class="bmkg-section">
                    <div class="bmkg-label">Asal Instansi</div>
                    <select id="bmkg-s-instansi" class="bmkg-select" style="height:auto">
                        <option value="internalbmkg">Internal BMKG</option>
                        <option value="eksternalbmkg" selected>Eksternal BMKG</option>
                    </select>
                </div>
                <div class="bmkg-section">
                    <div class="bmkg-label">Nama Instansi/Kampus</div>
                    <input type="text" id="bmkg-s-namaInstansi" class="bmkg-input" value="${SURVEY_DEFAULTS.namaInstansi}">
                </div>
                <div class="bmkg-section">
                    <div class="bmkg-label">Rating Bintang (1–4, untuk semua pertanyaan)</div>
                    <select id="bmkg-s-rating" class="bmkg-select" style="height:auto">
                        <option value="1">1 ⭐</option>
                        <option value="2">2 ⭐⭐</option>
                        <option value="3">3 ⭐⭐⭐</option>
                        <option value="4" selected>4 ⭐⭐⭐⭐</option>
                    </select>
                </div>
                <div class="bmkg-section">
                    <div class="bmkg-label">Komentar</div>
                    <textarea id="bmkg-s-komentar" class="bmkg-input" rows="3" style="resize:vertical">${SURVEY_DEFAULTS.komentar}</textarea>
                </div>
            </div>

            <!-- ── TAB: LOG ── -->
            <div class="bmkg-tab-content" id="tab-log">
                <div id="bmkg-log"><span style="color:#5d8fbf">Log aktivitas akan muncul di sini...</span></div>
                <div style="margin-top:8px;display:flex;gap:8px">
                    <div style="font-size:10px;color:#5d8fbf">✅ Berhasil: <span id="stat-done">0</span></div>
                    <div style="font-size:10px;color:#5d8fbf">❌ Gagal: <span id="stat-failed">0</span></div>
                </div>
            </div>
        </div>`;

        document.body.appendChild(panel);
        hookEvents(panel);
        makeDraggable(panel, document.getElementById('bmkg-drag-handle'));
        setDefaultDates();
        log('Panel BMKG Scraper siap. Muat daftar stasiun untuk memulai.', 'info');
    }

    function setDefaultDates() {
        const today = new Date();
        const yesterday = new Date(today);
        yesterday.setDate(yesterday.getDate() - 1);
        const sevenDaysAgo = new Date(today);
        sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);

        const fmt = d => d.toISOString().slice(0, 10); // yyyy-mm-dd for input[type=date]
        document.getElementById('bmkg-from').value = fmt(sevenDaysAgo);
        document.getElementById('bmkg-to').value = fmt(yesterday);
    }

    function hookEvents(panel) {
        // Tab switching
        panel.querySelectorAll('.bmkg-tab').forEach(tab => {
            tab.addEventListener('click', () => {
                panel.querySelectorAll('.bmkg-tab').forEach(t => t.classList.remove('active'));
                panel.querySelectorAll('.bmkg-tab-content').forEach(c => c.classList.remove('active'));
                tab.classList.add('active');
                document.getElementById('tab-' + tab.dataset.tab).classList.add('active');

                // Auto-switch to log during scraping
                if (tab.dataset.tab === 'log') {
                    const box = document.getElementById('bmkg-log');
                    if (box) box.scrollTop = box.scrollHeight;
                }
            });
        });

        // Collapse
        document.getElementById('bmkg-toggle').addEventListener('click', () => {
            const body = document.getElementById('bmkg-panel-body');
            const btn = document.getElementById('bmkg-toggle');
            if (body.style.display === 'none') {
                body.style.display = '';
                btn.textContent = '▼';
            } else {
                body.style.display = 'none';
                btn.textContent = '▲';
            }
        });

        // Load stations
        document.getElementById('bmkg-station-load').addEventListener('click', loadStations);

        // Parameter all/none
        document.getElementById('bmkg-param-all').addEventListener('click', () => {
            document.querySelectorAll('.bmkg-param-check').forEach(c => c.checked = true);
        });
        document.getElementById('bmkg-param-none').addEventListener('click', () => {
            document.querySelectorAll('.bmkg-param-check').forEach(c => c.checked = false);
        });

        // Start / Stop
        document.getElementById('bmkg-btn-start').addEventListener('click', () => {
            // Switch to log tab
            document.querySelectorAll('.bmkg-tab').forEach(t => t.classList.remove('active'));
            document.querySelectorAll('.bmkg-tab-content').forEach(c => c.classList.remove('active'));
            document.querySelector('.bmkg-tab[data-tab="log"]').classList.add('active');
            document.getElementById('tab-log').classList.add('active');
            runBatch();
        });
        document.getElementById('bmkg-btn-stop').addEventListener('click', () => {
            state.stop = true;
            log('⚠ Stop diminta, menunggu request selesai...', 'warn');
        });

        // Clear log
        document.getElementById('bmkg-btn-clear-log').addEventListener('click', () => {
            const box = document.getElementById('bmkg-log');
            if (box) box.innerHTML = '';
            state.done = 0;
            state.failed = 0;
            setProgress(0, 0);
        });

        // Update estimasi chunk saat tanggal berubah
        const updateChunkInfo = () => {
            const fromInput = document.getElementById('bmkg-from').value;
            const toInput   = document.getElementById('bmkg-to').value;
            const infoEl    = document.getElementById('bmkg-chunk-info');
            const stationCount = document.getElementById('bmkg-station-select').selectedOptions.length;
            if (!fromInput || !toInput || !infoEl) return;
            try {
                const fromVal = toApiDate(fromInput);
                const toVal   = toApiDate(toInput);
                const v = validateDateRange(fromVal, toVal);
                if (!v.ok) {
                    infoEl.style.color = '#f44336';
                    infoEl.textContent = '⚠️ ' + v.msg;
                    return;
                }
                const chunks = splitByCalendarMonth(fromVal, toVal);
                const total  = stationCount > 0 ? chunks.length * stationCount : chunks.length;
                infoEl.style.color = '#5d8fbf';
                infoEl.textContent = `📅 ${chunks.length} bulan × ${stationCount || '?'} stasiun = estimasi ${total} request`;
            } catch (e) { /* ignore */ }
        };
        document.getElementById('bmkg-from').addEventListener('change', updateChunkInfo);
        document.getElementById('bmkg-to').addEventListener('change', updateChunkInfo);
        document.getElementById('bmkg-station-select').addEventListener('change', updateChunkInfo);

        // Update stat counters on log mutation
        const observer = new MutationObserver(() => {
            const sd = document.getElementById('stat-done');
            const sf = document.getElementById('stat-failed');
            if (sd) sd.textContent = state.done;
            if (sf) sf.textContent = state.failed;
        });
        observer.observe(document.getElementById('bmkg-log'), { childList: true });
    }

    function makeDraggable(el, handle) {
        let ox = 0, oy = 0, mx = 0, my = 0;
        handle.addEventListener('mousedown', (e) => {
            e.preventDefault();
            ox = e.clientX - el.getBoundingClientRect().left;
            oy = e.clientY - el.getBoundingClientRect().top;
            document.onmousemove = (e) => {
                mx = e.clientX - ox;
                my = e.clientY - oy;
                mx = Math.max(0, Math.min(window.innerWidth - el.offsetWidth, mx));
                my = Math.max(0, Math.min(window.innerHeight - el.offsetHeight, my));
                el.style.left = mx + 'px';
                el.style.top = my + 'px';
                el.style.right = 'auto';
            };
            document.onmouseup = () => {
                document.onmousemove = null;
                document.onmouseup = null;
            };
        });
    }

    // ─── INIT ─────────────────────────────────────────────────────────────────
    function init() {
        buildUI();

        // Sync observer: update stat counters
        const logIntervalId = setInterval(() => {
            const sd = document.getElementById('stat-done');
            const sf = document.getElementById('stat-failed');
            if (sd) sd.textContent = state.done;
            if (sf) sf.textContent = state.failed;
        }, 1000);
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }

})();
