#!/usr/bin/env python3
"""Скачивает расписание групп с cist.nure.ua и сохраняет его в schedule/*.json.

Запускается GitHub Actions по расписанию (см. .github/workflows/schedule.yml).
Группы перечислены в schedule/groups.txt, по одной в строке.
"""
import csv, html, io, json, re, sys, urllib.request
from datetime import date, datetime, timezone
from pathlib import Path

BASE = 'https://cist.nure.ua/ias/app/tt/'
ROOT = Path(__file__).resolve().parent.parent / 'schedule'


def get(url):
    req = urllib.request.Request(url, headers={'User-Agent': 'ucheba-schedule/1.0'})
    with urllib.request.urlopen(req, timeout=90) as r:
        return r.read().decode('cp1251')


def all_groups():
    data = json.loads(get(BASE + 'P_API_GROUP_JSON'))
    out = []
    for f in data['university']['faculties']:
        for d in f.get('directions', []):
            groups = list(d.get('groups', []))
            for s in d.get('specialities', []):
                groups += s.get('groups', [])
            for g in groups:
                out.append({'id': g['id'], 'name': g['name'], 'faculty': f.get('full_name') or f.get('short_name')})
    return out


def window():
    t = date.today()
    start = date(t.year if t.month >= 8 else t.year - 1, 8, 1)
    return start, date(start.year + 1, 7, 31)


def parse_legend(page):
    """ABBR -> {name, teachers: {тип: преподаватель}} из легенды HTML-страницы."""
    subj = {}
    for m in re.finditer(r'<td class="name"><a name="\d+">(.*?)</a></td><td>(.*?)</td></tr>', page, re.S):
        abbr = html.unescape(m.group(1)).strip()
        body = m.group(2)
        first = html.unescape(re.sub(r'<[^>]+>', '', body.split(':', 1)[0])).strip()
        teachers = {}
        for t in re.finditer(r'(?:^|:\s*)([^:<>]+?)\s*\(\d+\)\s*-\s*<a[^>]*>[^<]*</a>,\s*<a[^>]*>([^<]*)</a>', body):
            teachers[html.unescape(t.group(1)).strip()] = html.unescape(t.group(2)).strip()
        subj[abbr] = {'name': re.sub(r'^\(.*?\)', '', first).strip() or abbr, 'teachers': teachers}
    return subj


def fetch_group(g):
    a, b = window()
    q = f"&Aid_group={g['id']}&Aid_potok=0&ADateStart={a:%d.%m.%Y}&ADateEnd={b:%d.%m.%Y}&AMultiWorkSheet=0"
    raw = get(BASE + 'WEB_IAS_TT_GNR_RASP.GEN_GROUP_POTOK_RASP?ATypeDoc=3' + q)
    rows = list(csv.reader(io.StringIO(raw.replace('\r', '\n'), newline='')))
    subjects = parse_legend(get(BASE + 'WEB_IAS_TT_GNR_RASP.GEN_GROUP_POTOK_RASP?ATypeDoc=1' + q))
    events = []
    for r in rows[1:]:
        if len(r) < 5 or not r[1]:
            continue
        parts = r[0].split(' ')
        d = datetime.strptime(r[1], '%d.%m.%Y').date()
        events.append({
            'd': d.isoformat(), 's': r[2][:5], 'e': r[4][:5],
            'subj': parts[0], 'type': parts[1] if len(parts) > 1 else '',
            'room': parts[2] if len(parts) > 2 else '',
            'groups': ' '.join(parts[3:]),
        })
    events.sort(key=lambda e: (e['d'], e['s']))
    return {'group': g['name'], 'id': g['id'], 'from': a.isoformat(), 'to': b.isoformat(),
            'updated': datetime.now(timezone.utc).isoformat(timespec='seconds'),
            'subjects': subjects, 'events': events}


def main():
    ROOT.mkdir(exist_ok=True)
    groups = all_groups()
    (ROOT / 'groups.json').write_text(json.dumps(sorted(groups, key=lambda g: g['name']), ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
    wanted = [l.strip() for l in (ROOT / 'groups.txt').read_text(encoding='utf-8').splitlines() if l.strip() and not l.startswith('#')]
    by_name = {g['name'].lower(): g for g in groups}
    index = []
    for name in wanted:
        g = by_name.get(name.lower())
        if not g:
            print('Группа не найдена:', name, file=sys.stderr)
            continue
        data = fetch_group(g)
        path = ROOT / f"{g['id']}.json"
        try:
            old = json.loads(path.read_text(encoding='utf-8'))
            same = all(old.get(k) == data[k] for k in ('events', 'subjects', 'from', 'to'))
        except (OSError, ValueError):
            same = False
        if not same:  # отметку времени меняем только при настоящих изменениях
            path.write_text(json.dumps(data, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
        index.append({'name': g['name'], 'id': g['id'], 'file': f"{g['id']}.json"})
        print(g['name'], len(data['events']), 'занятий')
    (ROOT / 'index.json').write_text(json.dumps(index, ensure_ascii=False), encoding='utf-8')


if __name__ == '__main__':
    main()
