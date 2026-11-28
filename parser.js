// Simple IndexedDB wrapper
const DB_NAME = 'wow_logs_db';
const STORE_NAME = 'reports';

function openDB() {
    return new Promise((resolve, reject) => {
        const request = indexedDB.open(DB_NAME, 1);
        request.onupgradeneeded = e => {
            const db = e.target.result;
            if (!db.objectStoreNames.contains(STORE_NAME)) {
                db.createObjectStore(STORE_NAME, { keyPath: 'id', autoIncrement: true });
            }
        };
        request.onsuccess = e => resolve(e.target.result);
        request.onerror = e => reject(e.target.error);
    });
}

async function saveReport(report) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        const req = store.add(report);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });
}

async function getAllReports() {
    const db = await openDB();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const store = tx.objectStore(STORE_NAME);
        const req = store.getAll();
        req.onsuccess = () => resolve(req.result.reverse());
        req.onerror = () => reject(req.error);
    });
}

async function getReport(id) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const store = tx.objectStore(STORE_NAME);
        const req = store.get(id);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });
}

function parseCombatLog(text) {
    const players = {};
    const deaths = [];
    let startTime = null;
    let endTime = null;
    const zones = new Set();
    const encounters = [];

    const lines = text.split('\n');
    const tsRe = /^(\d{1,2}\/\d{1,2}\/\d{2,4} \d{1,2}:\d{2}:\d{2}\.\d+)\s+(.+)$/;

    for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        const m = trimmed.match(tsRe);
        if (!m) continue;
        const tsStr = m[1];
        const rest = m[2];
        if (!startTime) startTime = tsStr;
        endTime = tsStr;

        const parts = [];
        let current = '';
        let inQuote = false;
        for (const char of rest) {
            if (char === '"') inQuote = !inQuote;
            else if (char === ',' && !inQuote) {
                parts.push(current.replace(/^"|"$/g, ''));
                current = '';
            } else current += char;
        }
        if (current) parts.push(current.replace(/^"|"$/g, ''));

        if (!parts.length) continue;
        const event = parts[0];

        if (event === 'ZONE_CHANGE' && parts.length > 2) zones.add(parts[2]);

        if (event === 'UNIT_DIED' && parts.length > 6) {
            const name = parts[6];
            if (name && !deaths.includes(name)) deaths.push(name);
        }

        const damageEvents = ['SWING_DAMAGE', 'SPELL_DAMAGE', 'SPELL_PERIODIC_DAMAGE', 'RANGE_DAMAGE', 'DAMAGE_SPLIT', 'ENVIRONMENTAL_DAMAGE'];
        if (damageEvents.includes(event) && parts.length > 10) {
            const source = parts[2] || 'Unknown';
            for (let i = parts.length - 1; i > 8; i--) {
                if (/^\d+$/.test(parts[i])) {
                    const amount = parseInt(parts[i], 10);
                    if (amount > 0 && amount < 1e8) {
                        if (!players[source]) players[source] = { damage: 0, healing: 0 };
                        players[source].damage += amount;
                        break;
                    }
                }
            }
        }

        const healEvents = ['SPELL_HEAL', 'SPELL_PERIODIC_HEAL'];
        if (healEvents.includes(event) && parts.length > 10) {
            const source = parts[2] || 'Unknown';
            for (let i = parts.length - 1; i > 8; i--) {
                if (/^\d+$/.test(parts[i])) {
                    const amount = parseInt(parts[i], 10);
                    if (amount > 0 && amount < 1e8) {
                        if (!players[source]) players[source] = { damage: 0, healing: 0 };
                        players[source].healing += amount;
                        break;
                    }
                }
            }
        }

        if (event === 'ENCOUNTER_START' && parts.length > 3) {
            encounters.push({ name: parts[3], start: tsStr });
        }
        if (event === 'ENCOUNTER_END' && parts.length > 3 && encounters.length) {
            encounters[encounters.length - 1].end = tsStr;
            encounters[encounters.length - 1].success = parts[4] || '1';
        }
    }

    const totalDamage = Object.values(players).reduce((s, p) => s + p.damage, 0);
    const totalHealing = Object.values(players).reduce((s, p) => s + p.healing, 0);

    const damageList = Object.entries(players)
        .filter(([, v]) => v.damage > 0)
        .map(([name, v]) => ({ name, damage: v.damage }))
        .sort((a, b) => b.damage - a.damage)
        .slice(0, 50);

    const healingList = Object.entries(players)
        .filter(([, v]) => v.healing > 0)
        .map(([name, v]) => ({ name, healing: v.healing }))
        .sort((a, b) => b.healing - a.healing)
        .slice(0, 50);

    return {
        players: Object.keys(players),
        damage_done: damageList,
        healing_done: healingList,
        total_damage: totalDamage,
        total_healing: totalHealing,
        deaths: deaths.slice(0, 100),
        duration: startTime && endTime ? `${startTime} → ${endTime}` : 'Unknown',
        zones: [...zones],
        encounters: encounters.slice(0, 50),
        rawText: text
    };
}

function formatNumber(n) {
    return n.toLocaleString('fr-FR');
}

async function handleUpload() {
    const input = document.getElementById('logfile');
    if (!input.files.length) return alert('Choisis un fichier');
    const file = input.files[0];
    const text = await file.text();
    const stats = parseCombatLog(text);
    const report = {
        filename: file.name,
        uploadTime: new Date().toISOString(),
        stats,
        rawText: text
    };
    await saveReport(report);
    input.value = '';
    loadReports();
    alert('Rapport sauvegardé !');
}

async function loadReports() {
    const reports = await getAllReports();
    const container = document.getElementById('reports-list');
    if (!reports.length) {
        container.innerHTML = '<p>Aucun rapport. Uploade ton premier combat log !</p>';
        return;
    }
    let html = `<table><tr><th>ID</th><th>Fichier</th><th>Date</th><th>Dégâts</th><th>Soins</th><th>Morts</th><th>Action</th></tr>`;
    for (const r of reports) {
        html += `<tr>
            <td>${r.id}</td>
            <td>${r.filename.slice(0, 40)}</td>
            <td>${r.uploadTime.slice(0, 19)}</td>
            <td>${formatNumber(r.stats.total_damage)}</td>
            <td>${formatNumber(r.stats.total_healing)}</td>
            <td>${r.stats.deaths.length}</td>
            <td><a href="#" onclick="viewReport(${r.id}); return false;">Voir</a></td>
        </tr>`;
    }
    html += '</table>';
    container.innerHTML = html;
}

async function viewReport(id) {
    const report = await getReport(id);
    if (!report) return;
    const s = report.stats;
    let html = `
        <h1>Rapport #${report.id}</h1>
        <p><strong>Fichier :</strong> ${report.filename}</p>
        <p><strong>Uploadé le :</strong> ${report.uploadTime}</p>
        <p><strong>Durée :</strong> ${s.duration}</p>
        ${s.zones.length ? `<p><strong>Zones :</strong> ${s.zones.join(', ')}</p>` : ''}
        <div class="stats">
            <div class="stat-box"><strong>${formatNumber(s.total_damage)}</strong> Dégâts totaux</div>
            <div class="stat-box"><strong>${formatNumber(s.total_healing)}</strong> Soins totaux</div>
            <div class="stat-box"><strong>${s.deaths.length}</strong> Morts</div>
            <div class="stat-box"><strong>${s.players.length}</strong> Joueurs</div>
        </div>
    `;
    if (s.encounters.length) {
        html += '<h2>Encounters</h2><ul>';
        for (const enc of s.encounters) {
            html += `<li>${enc.name} ${enc.success === '1' ? '✅ Kill' : '❌ Wipe'}</li>`;
        }
        html += '</ul>';
    }
    if (s.damage_done.length) {
        html += '<h2>Dégâts faits</h2><table><tr><th>#</th><th>Joueur</th><th>Dégâts</th><th>%</th></tr>';
        s.damage_done.forEach((p, i) => {
            const pct = s.total_damage ? (p.damage / s.total_damage * 100).toFixed(1) : 0;
            html += `<tr><td>${i + 1}</td><td>${p.name}</td><td>${formatNumber(p.damage)}</td><td>${pct}%</td></tr>`;
        });
        html += '</table>';
    }
    if (s.healing_done.length) {
        html += '<h2>Soins faits</h2><table><tr><th>#</th><th>Joueur</th><th>Soins</th><th>%</th></tr>';
        s.healing_done.forEach((p, i) => {
            const pct = s.total_healing ? (p.healing / s.total_healing * 100).toFixed(1) : 0;
            html += `<tr><td>${i + 1}</td><td>${p.name}</td><td>${formatNumber(p.healing)}</td><td>${pct}%</td></tr>`;
        });
        html += '</table>';
    }
    if (s.deaths.length) {
        html += `<h2>Morts</h2><p>${s.deaths.join(', ')}</p>`;
    }
    html += `<p><button onclick="downloadRaw(${id})">Télécharger le fichier original</button></p>`;
    document.getElementById('report-content').innerHTML = html;
    document.getElementById('list-section').classList.add('hidden');
    document.getElementById('upload-section').classList.add('hidden');
    document.getElementById('report-view').classList.remove('hidden');
}

function showList() {
    document.getElementById('report-view').classList.add('hidden');
    document.getElementById('list-section').classList.remove('hidden');
    document.getElementById('upload-section').classList.remove('hidden');
}

async function downloadRaw(id) {
    const report = await getReport(id);
    if (!report) return;
    const blob = new Blob([report.rawText], { type: 'text/plain' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = report.filename;
    a.click();
}

// Load on start
loadReports();
