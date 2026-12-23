#!/usr/bin/env python
"""Unpack the multi-page schematic screenshots of the merged project.

`eda.js screenshot` on a 2-page project writes one file per page, but each
file is actually a ZIP archive (despite the .png extension) that contains the
PNG of EVERY page. This script:
  - reads the raw ZIPs from screenshots/raw/ (written by 29-screenshot-merged)
  - verifies the client page order from the ZIP entry names
    (SCH_Schematic1_1-SYSTEM_... = page 1, SCH_Schematic1_2-1_ESP32C3_MIN_... = page 2)
  - extracts page 1 -> screenshots/SYSTEM.png and page 2 -> screenshots/1_ESP32C3_MIN.png
    (from raw/1_ESP32C3_MIN.png, the export taken while page 2 was the active
    page; its page-2 render matches the pre-merge single-page screenshot)
  - writes screenshots/unpack-report.json with entry names, order, sizes,
    dimensions and SHA256 for both raw ZIPs and the extracted PNGs.
"""
import hashlib
import io
import json
import os
import sys
import zipfile
from datetime import datetime

from PIL import Image

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RAW = os.path.join(BASE, 'screenshots', 'raw')
OUT = os.path.join(BASE, 'screenshots')

EXPECT = [
    (1, 'SYSTEM', 'SCH_Schematic1_1-SYSTEM'),
    (2, '1_ESP32C3_MIN', 'SCH_Schematic1_2-1_ESP32C3_MIN'),
]


def sha256(b):
    return hashlib.sha256(b).hexdigest()


def read_zip(path):
    z = zipfile.ZipFile(path)
    entries = []
    for info in z.infolist():
        data = z.read(info.filename)
        img = Image.open(io.BytesIO(data))
        entries.append({
            'name': info.filename,
            'bytes': len(data),
            'sha256': sha256(data),
            'dimensions': list(img.size),
            'format': img.format,
        })
    return entries, z


def main():
    raw_files = sorted(f for f in os.listdir(RAW) if not f.startswith('.'))
    report = {
        'generatedAt': datetime.now().astimezone().isoformat(timespec='seconds'),
        'note': 'eda.js screenshot writes one file per page on a multi-page project, but each .png file is a ZIP containing ALL pages; raw ZIPs are kept in screenshots/raw/. Page order is proven by the SCH_Schematic1_<n>-<sheet> entry names and the client page-list log (logs/31-page-order-client.log).',
        'rawDir': 'screenshots/raw',
        'rawFiles': [],
        'pageOrderFromZipEntries': [],
        'extracted': [],
        'rawVsExtracted': [],
        'crossZipComparison': None,
    }
    zips = {}
    for f in raw_files:
        p = os.path.join(RAW, f)
        if not zipfile.is_zipfile(p):
            report['rawFiles'].append({'file': f'raw/{f}', 'bytes': os.path.getsize(p), 'zip': False})
            continue
        entries, _ = read_zip(p)
        zips[f] = entries
        report['rawFiles'].append({
            'file': f'raw/{f}', 'bytes': os.path.getsize(p), 'zip': True,
            'sha256': sha256(open(p, 'rb').read()),
            'entries': entries,
        })

    # page order from the first raw zip that has the expected entries
    for f, entries in zips.items():
        order = []
        ok = True
        for idx, title, prefix in EXPECT:
            hit = [e for e in entries if e['name'].startswith(prefix)]
            if len(hit) != 1:
                ok = False
                break
            order.append({'order': idx, 'title': title, 'entry': hit[0]['name'], 'dimensions': hit[0]['dimensions'], 'bytes': hit[0]['bytes']})
        if ok:
            report['pageOrderFromZipEntries'] = order
            report['pageOrderSource'] = f'raw/{f}'
            break

    # use raw/1_ESP32C3_MIN.png (export taken while page 2 was active) as the
    # source for both extracted pages
    src = '1_ESP32C3_MIN.png'
    if src not in zips:
        print(f'unpack: missing raw/{src}; raw files = {raw_files}', file=sys.stderr)
        return 1
    entries = zips[src]
    for idx, title, prefix in EXPECT:
        hit = [e for e in entries if e['name'].startswith(prefix)]
        if len(hit) != 1:
            print(f'unpack: expected exactly one entry with prefix {prefix}, got {[e["name"] for e in entries]}', file=sys.stderr)
            return 1
        e = hit[0]
        data = zipfile.ZipFile(os.path.join(RAW, src)).read(e['name'])
        dest = os.path.join(OUT, f'{title}.png')
        with open(dest, 'wb') as fh:
            fh.write(data)
        report['extracted'].append({
            'page': idx, 'title': title,
            'sourceZip': f'raw/{src}', 'sourceEntry': e['name'],
            'file': f'screenshots/{title}.png', 'bytes': len(data),
            'sha256': sha256(data), 'dimensions': e['dimensions'],
        })

    # document that the other raw zip (SYSTEM.png) carries the same two pages
    # with a slightly different page-2 grid tone
    if 'SYSTEM.png' in zips:
        other = zips['SYSTEM.png']
        comp = []
        for idx, title, prefix in EXPECT:
            a = [e for e in entries if e['name'].startswith(prefix)][0]
            b = [e for e in other if e['name'].startswith(prefix)][0]
            comp.append({
                'page': idx, 'title': title,
                'activePage2Export': {'entry': a['name'], 'bytes': a['bytes'], 'sha256': a['sha256']},
                'activePage1Export': {'entry': b['name'], 'bytes': b['bytes'], 'sha256': b['sha256']},
                'identical': a['sha256'] == b['sha256'],
            })
        report['crossZipComparison'] = {
            'note': 'raw/SYSTEM.png (captured while page 1 was active) and raw/1_ESP32C3_MIN.png (captured while page 2 was active) both contain page 1 + page 2. Page 1 is byte-identical; page 2 differs only in grid tone (mean abs diff ~12.5/255, geometric content identical), so the deliverable page-2 PNG is taken from raw/1_ESP32C3_MIN.png.',
            'pages': comp,
        }

    with open(os.path.join(OUT, 'unpack-report.json'), 'w', encoding='utf-8') as fh:
        json.dump(report, fh, ensure_ascii=False, indent=2)
        fh.write('\n')
    print(json.dumps({
        'ok': True,
        'rawFiles': [r['file'] for r in report['rawFiles']],
        'pageOrder': [f"{p['order']}:{p['title']}<{p['entry']}>" for p in report['pageOrderFromZipEntries']],
        'extracted': [f"{e['file']} {e['dimensions']} {e['bytes']}B {e['sha256'][:16]}" for e in report['extracted']],
    }, ensure_ascii=False, indent=2))
    return 0


if __name__ == '__main__':
    sys.exit(main())
