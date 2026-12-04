"""Match local GPS to a downloaded public gazetteer. No coordinates leave this machine."""
from pathlib import Path
import argparse
import json
import math
import re
import zipfile

ROOT = Path(__file__).resolve().parents[1]

def chinese_name(fields):
    names = [fields[1], *fields[3].split(',')]
    chinese = list(dict.fromkeys(name for name in names if re.fullmatch(r'[\u3400-\u9fff·]{2,20}', name)))
    if chinese:
        # Prefer an explicitly supplied city name; never invent a translation.
        return next((name for name in chinese if name.endswith('市')), chinese[0])
    return fields[1]

def distance(lat1, lon1, lat2, lon2):
    a, b = math.radians(lat1), math.radians(lat2)
    dlat, dlon = b-a, math.radians(lon2-lon1)
    h = math.sin(dlat/2)**2 + math.cos(a)*math.cos(b)*math.sin(dlon/2)**2
    return 6371.0088 * 2 * math.asin(math.sqrt(min(1, h)))

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--batch', default=str(ROOT / '.qa/photo-import/current-batch.json'))
    parser.add_argument('--gazetteer', default=str(ROOT / '.qa/geonames/cities15000.zip'))
    args = parser.parse_args()
    with zipfile.ZipFile(args.gazetteer) as archive:
        rows = archive.read('cities15000.txt').decode('utf-8').splitlines()
    places = []
    for row in rows:
        fields = row.split('\t')
        if len(fields) >= 19 and fields[6] == 'P':
            places.append((float(fields[4]), float(fields[5]), chinese_name(fields), fields[0], fields[8]))
    batch_path = Path(args.batch)
    batch = json.loads(batch_path.read_text(encoding='utf-8'))
    audit = []
    counts = {}
    for photo in batch['photos'] + batch.get('legacyUpdates', []):
        coords = photo.get('coordinates')
        if not coords or photo.get('location'):
            continue
        lat, lon = coords['latitude'], coords['longitude']
        nearby = [place for place in places if abs(place[0]-lat) <= 1 and abs(place[1]-lon) <= 2]
        ranked = [(distance(lat, lon, place[0], place[1]), place) for place in nearby]
        if not ranked:
            continue
        km, place = min(ranked, key=lambda item: item[0])
        if km > 50:
            continue
        photo['location'] = f'{place[2]}附近'
        photo['locationSource'] = 'offline-nearby'
        counts[photo['location']] = counts.get(photo['location'], 0) + 1
        audit.append({'photoId': photo['id'], 'geonamesId': place[3], 'nearbyPlace': place[2], 'distanceKm': round(km, 3)})
    batch['report']['offlineLocations'] = len(audit)
    batch['report']['locationCounts'] = counts
    batch['report']['locationAttribution'] = 'GeoNames cities15000, CC BY 4.0; local nearest-place labels within 50 km, not exact addresses.'
    batch_path.write_text(json.dumps(batch, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    manifest_path = ROOT / 'assets/photos/manifest.json'
    manifest = json.loads(manifest_path.read_text(encoding='utf-8'))
    metadata = {p['id']: p for p in batch['photos'] + batch.get('legacyUpdates', [])}
    for photo in manifest:
        source = metadata.get(photo['id'], {})
        for key in ['location', 'locationSource']:
            if key in source:
                photo[key] = source[key]
    manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    (ROOT / '.qa/photo-import/location-audit.json').write_text(json.dumps(audit, ensure_ascii=False, indent=2), encoding='utf-8')
    print(json.dumps({'matched': len(audit), 'places': counts, 'coordinates_sent_outside': False}, ensure_ascii=False))

if __name__ == '__main__':
    main()
