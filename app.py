import os
import re
import json
import sqlite3
from datetime import datetime
from flask import Flask, request, render_template, redirect, url_for, send_from_directory
from werkzeug.utils import secure_filename

app = Flask(__name__)
app.config['UPLOAD_FOLDER'] = 'uploads'
app.config['MAX_CONTENT_LENGTH'] = 500 * 1024 * 1024  # 500 MB
os.makedirs(app.config['UPLOAD_FOLDER'], exist_ok=True)

DB_PATH = 'logs.db'

def init_db():
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    c.execute('''CREATE TABLE IF NOT EXISTS reports (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        filename TEXT,
        upload_time TEXT,
        duration TEXT,
        players TEXT,
        total_damage INTEGER,
        total_healing INTEGER,
        deaths INTEGER,
        stats_json TEXT
    )''')
    conn.commit()
    conn.close()

init_db()

def parse_combat_log(filepath):
    players = {}
    deaths = []
    start_time = None
    end_time = None
    zones = set()
    encounters = []

    # Simple regex for timestamp and event
    line_re = re.compile(r'^(\d+/\d+/\d+ \d+:\d+:\d+\.\d+)\s+(.+)$')
    # More flexible timestamp
    ts_re = re.compile(r'^(\d{1,2}/\d{1,2}/\d{2,4} \d{1,2}:\d{2}:\d{2}\.\d+)\s+(.+)$')

    with open(filepath, 'r', encoding='utf-8', errors='ignore') as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            m = ts_re.match(line)
            if not m:
                continue
            ts_str, rest = m.groups()
            if start_time is None:
                start_time = ts_str
            end_time = ts_str

            # Split CSV carefully (basic)
            parts = []
            current = ''
            in_quote = False
            for char in rest:
                if char == '"':
                    in_quote = not in_quote
                elif char == ',' and not in_quote:
                    parts.append(current.strip('"'))
                    current = ''
                else:
                    current += char
            if current:
                parts.append(current.strip('"'))

            if not parts:
                continue
            event = parts[0]

            # Zone
            if event == 'ZONE_CHANGE':
                if len(parts) > 2:
                    zones.add(parts[2])

            # Deaths
            if event == 'UNIT_DIED':
                if len(parts) > 6:
                    dest_name = parts[6]
                    if dest_name and dest_name not in deaths:
                        deaths.append(dest_name)

            # Damage events
            damage_events = ['SWING_DAMAGE', 'SPELL_DAMAGE', 'SPELL_PERIODIC_DAMAGE', 'RANGE_DAMAGE', 'DAMAGE_SPLIT', 'ENVIRONMENTAL_DAMAGE']
            if event in damage_events and len(parts) > 10:
                source_name = parts[2] if len(parts) > 2 else 'Unknown'
                # Amount is usually after spell info
                try:
                    # Rough: look for numeric amount near the end
                    for i in range(len(parts)-1, 8, -1):
                        if parts[i].isdigit():
                            amount = int(parts[i])
                            if amount > 0 and amount < 100000000:  # sanity
                                if source_name not in players:
                                    players[source_name] = {'damage': 0, 'healing': 0}
                                players[source_name]['damage'] += amount
                                break
                except:
                    pass

            # Healing events
            heal_events = ['SPELL_HEAL', 'SPELL_PERIODIC_HEAL']
            if event in heal_events and len(parts) > 10:
                source_name = parts[2] if len(parts) > 2 else 'Unknown'
                try:
                    for i in range(len(parts)-1, 8, -1):
                        if parts[i].isdigit():
                            amount = int(parts[i])
                            if amount > 0 and amount < 100000000:
                                if source_name not in players:
                                    players[source_name] = {'damage': 0, 'healing': 0}
                                players[source_name]['healing'] += amount
                                break
                except:
                    pass

            # Encounter
            if event == 'ENCOUNTER_START' and len(parts) > 3:
                encounters.append({'name': parts[3], 'start': ts_str})
            if event == 'ENCOUNTER_END' and len(parts) > 3 and encounters:
                encounters[-1]['end'] = ts_str
                encounters[-1]['success'] = parts[4] if len(parts) > 4 else '1'

    total_damage = sum(p['damage'] for p in players.values())
    total_healing = sum(p['healing'] for p in players.values())

    # Sort players
    damage_list = sorted(
        [{'name': k, 'damage': v['damage'], 'healing': v['healing']} for k, v in players.items() if v['damage'] > 0],
        key=lambda x: x['damage'], reverse=True
    )
    healing_list = sorted(
        [{'name': k, 'damage': v['damage'], 'healing': v['healing']} for k, v in players.items() if v['healing'] > 0],
        key=lambda x: x['healing'], reverse=True
    )

    duration = "Unknown"
    if start_time and end_time:
        duration = f"{start_time} → {end_time}"

    return {
        'players': list(players.keys()),
        'damage_done': damage_list[:50],
        'healing_done': healing_list[:50],
        'total_damage': total_damage,
        'total_healing': total_healing,
        'deaths': deaths[:100],
        'duration': duration,
        'zones': list(zones),
        'encounters': encounters[:50],
        'start_time': start_time,
        'end_time': end_time
    }

@app.route('/')
def index():
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    c.execute('SELECT id, filename, upload_time, total_damage, total_healing, deaths FROM reports ORDER BY id DESC')
    reports = c.fetchall()
    conn.close()
    return render_template('index.html', reports=reports)

@app.route('/upload', methods=['POST'])
def upload():
    if 'logfile' not in request.files:
        return redirect(url_for('index'))
    file = request.files['logfile']
    if file.filename == '':
        return redirect(url_for('index'))
    if file and file.filename.endswith('.txt'):
        filename = secure_filename(file.filename)
        timestamp = datetime.now().strftime('%Y%m%d_%H%M%S')
        safe_name = f"{timestamp}_{filename}"
        filepath = os.path.join(app.config['UPLOAD_FOLDER'], safe_name)
        file.save(filepath)

        stats = parse_combat_log(filepath)

        conn = sqlite3.connect(DB_PATH)
        c = conn.cursor()
        c.execute('''INSERT INTO reports 
                     (filename, upload_time, duration, players, total_damage, total_healing, deaths, stats_json)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?)''',
                  (safe_name, datetime.now().isoformat(), stats['duration'],
                   json.dumps(stats['players']), stats['total_damage'], stats['total_healing'],
                   len(stats['deaths']), json.dumps(stats)))
        report_id = c.lastrowid
        conn.commit()
        conn.close()

        return redirect(url_for('report', report_id=report_id))
    return redirect(url_for('index'))

@app.route('/report/<int:report_id>')
def report(report_id):
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    c.execute('SELECT * FROM reports WHERE id = ?', (report_id,))
    row = c.fetchone()
    conn.close()
    if not row:
        return "Rapport non trouvé", 404
    stats = json.loads(row[8])
    return render_template('report.html', report=row, stats=stats)

@app.route('/uploads/<filename>')
def download_log(filename):
    return send_from_directory(app.config['UPLOAD_FOLDER'], filename)

if __name__ == '__main__':
    app.run(host='0.0.0.0', port=5000, debug=True)
