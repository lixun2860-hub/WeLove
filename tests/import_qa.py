"""Photo-import metadata QA with synthetic records in an isolated private server.

Run `python tests/import_qa.py`. This uses port 4176 and a new directory under
.qa/import-private, never the actual .private journal or original Pictures files.
"""
from datetime import datetime, timezone
from pathlib import Path
import json
import os
import secrets
import socket
import subprocess
import sys
import time
import traceback
import urllib.error
import urllib.request
import uuid

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
QA = ROOT / '.qa'
PORT = 4176
ORIGIN = f'http://127.0.0.1:{PORT}'


def fixture_state():
    photos = []
    examples = [
        ('QA湖边的纪念日', '2023-04-26', '2023-04-26T10:20:30+08:00', 'exif', 'QA 湖边附近', {'latitude': 30.123456, 'longitude': 120.654321}),
        ('QA湖边的第二天', '2023-04-27', '2023-04-27T18:19:20', 'filename', 'QA 湖边附近', None),
        ('QA公园的秋天', '2024-08-04', '2024-08-04T15:16:17Z', 'exif', 'QA 公园', {'latitude': 0, 'longitude': 0}),
        ('QA没有地点的旧照片', '2025-06-13', '2025-06-13T07:08:09', 'manual', '', None),
        ('QA公园的新故事', '2026-10-11', '2026-10-11T12:13:14+08:00', 'exif', 'QA 公园', {'latitude': -30.25, 'longitude': -120.75}),
        ('QA湖边的另一张合影', '2023-04-26', '2023-04-26T11:22:33+08:00', 'exif', 'QA 湖边附近', None),
    ]
    for index, (title, date, captured_at, date_source, location, coordinates) in enumerate(examples, start=1):
        photo = {
            'id': f'qa-import-{index}', 'src': f'assets/photos/photo-{index:02}.webp',
            'thumbnail': f'assets/photos/photo-{index:02}-thumb.webp',
            'title': title, 'date': date, 'category': '日常',
            'capturedAt': captured_at, 'dateSource': date_source, 'location': location,
            'sourceHash': f'{index:064x}',
            'locationSource': 'offline-nearby' if index in [1, 2, 6] else 'exif' if index == 3 else 'manual',
        }
        if coordinates is not None:
            photo['coordinates'] = coordinates
        photos.append(photo)
    return {
        'version': 1,
        'profile': {'nameA': 'wwb', 'nameB': 'wsy', 'startDate': '2023-04-26', 'subtitle': 'QA隔离样本'},
        'photos': photos, 'moments': [], 'wishes': [],
        'anniversaries': [
            {'id': 'anniversary-0426', 'title': '我们的恋爱纪念日', 'date': '2023-04-26', 'repeat': 'yearly', 'emoji': '♡'},
            {'id': 'birthday-girl', 'title': '她的生日', 'date': '2026-12-12', 'repeat': 'yearly', 'emoji': '🎂'},
            {'id': 'birthday-boy', 'title': '他的生日', 'date': '2026-06-13', 'repeat': 'yearly', 'emoji': '🎂'},
        ],
    }


def main():
    QA.mkdir(exist_ok=True)
    private_dir = QA / 'import-private' / uuid.uuid4().hex
    private_dir.mkdir(parents=True)
    password = secrets.token_urlsafe(24)
    environment = dict(os.environ, PRIVATE_DIR=str(private_dir), JOURNAL_INITIAL_PASSWORD=password)
    report = {
        'origin': ORIGIN, 'private_dir': str(private_dir), 'main_private_directory_untouched': True,
        'synthetic_fixture_count': 6, 'checks': [], 'screenshots': [], 'page_errors': [],
        'started_at': datetime.now(timezone.utc).isoformat(),
    }
    server = None
    log = None

    def redact(value):
        return str(value).replace(password, '[redacted]')

    def write_report():
        report['passed'] = sum(check['passed'] for check in report['checks'])
        report['failed'] = sum(not check['passed'] for check in report['checks'])
        (QA / 'import-report.json').write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding='utf-8')

    try:
        with socket.socket() as probe:
            assert probe.connect_ex(('127.0.0.1', PORT)) != 0, f'Port {PORT} is occupied; existing process left untouched'
        result = subprocess.run(['node', 'scripts/init-accounts.mjs'], cwd=ROOT, env=environment,
                                text=True, capture_output=True, encoding='utf-8', timeout=30)
        if result.returncode:
            raise RuntimeError(redact(result.stderr))
        environment.pop('JOURNAL_INITIAL_PASSWORD', None)
        (private_dir / 'journal.json').write_text(json.dumps({'state': fixture_state(), 'revision': 1}, ensure_ascii=False), encoding='utf-8')
        server_code = f'''
import {{ createJournalServer }} from './server/app.mjs';
const server = await createJournalServer({{rootDir: process.cwd(), privateDir: process.env.PRIVATE_DIR,
publicOrigin: '{ORIGIN}', rateLimit: {{maxFailures: 50, windowMs: 60000}}}});
server.listen({PORT}, '127.0.0.1');
process.stdin.setEncoding('utf8');
process.stdin.on('data', () => server.close(() => process.exit(0)));
'''
        log = (private_dir / 'server.log').open('w', encoding='utf-8')
        server = subprocess.Popen(['node', '--input-type=module', '--eval', server_code], cwd=ROOT, env=environment,
                                  stdin=subprocess.PIPE, stdout=log, stderr=log,
                                  creationflags=subprocess.CREATE_NO_WINDOW if os.name == 'nt' else 0)
        deadline = time.monotonic() + 25
        while True:
            if server.poll() is not None:
                log.flush()
                raise RuntimeError('Isolated server stopped: ' + redact((private_dir / 'server.log').read_text(encoding='utf-8')))
            try:
                with urllib.request.urlopen(ORIGIN + '/', timeout=1) as response:
                    if response.status == 200:
                        break
            except (urllib.error.URLError, TimeoutError, ConnectionError):
                pass
            if time.monotonic() > deadline:
                raise RuntimeError('Isolated server was not ready in 25 seconds')
            time.sleep(0.1)

        with sync_playwright() as p:
            browser = p.chromium.launch(channel='msedge', headless=True)
            context = browser.new_context(viewport={'width': 1440, 'height': 1000}, accept_downloads=True)
            page = context.new_page()
            page.set_default_timeout(10000)
            page.clock.install(time=datetime(2026, 12, 4, 4, 0, tzinfo=timezone.utc))
            page.emulate_media(reduced_motion='reduce')
            page.on('pageerror', lambda error: report['page_errors'].append(redact(error)))

            def check(name, action):
                started = time.monotonic()
                entry = {'name': name, 'passed': False}
                try:
                    details = action()
                    entry['passed'] = True
                    if details is not None:
                        entry['details'] = details
                except Exception as error:
                    entry['error'] = redact(error)
                    entry['traceback'] = redact(traceback.format_exc())
                    try:
                        page.screenshot(path=str(QA / f'import-failure-{len(report["checks"]):02}.png'))
                        page.evaluate("document.querySelectorAll('dialog[open]').forEach(dialog => dialog.close())")
                    except Exception:
                        pass
                entry['duration_ms'] = round((time.monotonic() - started) * 1000)
                report['checks'].append(entry)
                write_report()
                print(f'{"PASS" if entry["passed"] else "FAIL"} {name}', flush=True)
                if not entry['passed']:
                    print(entry['error'], flush=True)

            def screenshot(name):
                target = QA / name
                modal_open = page.locator('dialog[open]').count() > 0
                if not modal_open:
                    page.locator('img').evaluate_all('nodes => nodes.forEach(node => node.loading = "eager")')
                    page.wait_for_function('Array.from(document.images).every(image => image.complete && image.naturalWidth > 0)')
                page.screenshot(path=str(target), full_page=not modal_open)
                report['screenshots'].append(str(target))

            def open_album():
                page.locator('a[data-route="album"]').click()
                expect(page.locator('.album-item')).to_have_count(6)

            def reset_filters():
                page.locator('[name="album-year"]').select_option('全部')
                page.locator('[name="album-location"]').select_option('全部')
                page.locator('[name="album-from"]').fill('')
                page.locator('[name="album-to"]').fill('')
                page.locator('[name="search"]').fill('')

            def sign_in():
                assert context.request.get(ORIGIN + '/api/state').status == 401
                page.goto(ORIGIN + '/')
                page.locator('#login-form [name="username"]').fill('wwb')
                page.locator('#login-form [name="password"]').fill(password)
                page.locator('#login-form button[type="submit"]').click()
                expect(page.locator('.hero')).to_be_visible()
                assert page.request.get(ORIGIN + '/api/state').json()['state'] == fixture_state()
                open_album()
            check('photo metadata remains gated by authentication and loads unchanged', sign_in)

            def filters():
                page.locator('[name="album-year"]').select_option('2023')
                expect(page.locator('.album-item')).to_have_count(3)
                page.locator('[name="album-from"]').fill('2023-04-26')
                page.locator('[name="album-to"]').fill('2023-04-26')
                expect(page.locator('.album-item')).to_have_count(2)
                expect(page.locator('.album-item').filter(has_text='QA湖边的纪念日')).to_have_count(1)
                reset_filters()
                page.locator('[name="album-year"]').select_option('2024')
                expect(page.locator('.album-item')).to_have_count(1)
                expect(page.locator('.album-item')).to_contain_text('QA公园的秋天')
                reset_filters()
                page.locator('[name="album-location"]').select_option('QA 湖边附近')
                expect(page.locator('.album-item')).to_have_count(3)
                page.locator('[name="album-year"]').select_option('2026')
                expect(page.locator('.album-item')).to_have_count(0)
                reset_filters()
                page.locator('[name="search"]').fill('QA 公园')
                expect(page.locator('.album-item')).to_have_count(2)
                reset_filters()
                for width in [1440, 390]:
                    page.set_viewport_size({'width': width, 'height': 1000})
                    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
                    screenshot(f'import-album-{width}.png')
                page.set_viewport_size({'width': 1440, 'height': 1000})
                return {'year_counts': {'2023': 3, '2024': 1}, 'inclusive_day_range': 2, 'location_count': 3, 'combined_empty_state': True}
            check('album year, inclusive date range, location and text filters combine correctly', filters)

            def details_and_moment():
                reset_filters()
                page.locator('.album-item').filter(has_text='QA湖边的纪念日').click()
                expect(page.locator('#lightbox-dialog')).to_be_visible()
                expect(page.locator('#lightbox-dialog')).to_contain_text('10:20:30')
                expect(page.locator('#lightbox-dialog')).to_contain_text('QA 湖边附近')
                expect(page.locator('.photo-metadata')).to_contain_text('离线匹配')
                expect(page.locator('#lightbox-dialog')).to_contain_text('30.123456')
                expect(page.locator('#lightbox-dialog')).to_contain_text('120.654321')
                screenshot('import-photo-details.png')
                page.locator('[data-action="photo-to-moment"]').click()
                expect(page.locator('#editor-dialog')).to_be_visible()
                expect(page.locator('[name="date"]')).to_have_value('2023-04-26')
                expect(page.locator('[name="location"]')).to_have_value('QA 湖边附近')
                expect(page.locator('.upload-preview')).to_have_count(1)
                page.locator('[name="title"]').fill('QA旧照片写成的新Moment')
                page.locator('[name="body"]').fill('在旧照片的那一天，重新写下我们。')
                screenshot('import-photo-moment.png')
                page.locator('#editor-form button[type="submit"]').click()
                expect(page.locator('#editor-dialog')).not_to_be_visible()
                saved = page.request.get(ORIGIN + '/api/state').json()['state']
                moment = next(item for item in saved['moments'] if item['title'] == 'QA旧照片写成的新Moment')
                assert moment['date'] == '2023-04-26' and moment['location'] == 'QA 湖边附近'
                assert moment['photos'] == ['assets/photos/photo-01.webp']
                return {'captured_time_visible': True, 'gps_visible': True, 'moment_date': moment['date'], 'moment_location': moment['location']}
            check('photo detail shows capture time and GPS and creates a Moment with original date and place', details_and_moment)

            def selected_photos_to_moments():
                reset_filters()
                before = page.request.get(ORIGIN + '/api/state').json()['state']['photos']

                def select(ids):
                    if page.locator('[data-action="album-select-mode"]').get_attribute('aria-pressed') != 'true':
                        page.locator('[data-action="album-select-mode"]').click()
                    page.locator('[data-action="clear-photo-selection"]').click()
                    for photo_id in ids:
                        page.locator(f'[data-action="select-photo"][data-id="{photo_id}"]').click()
                    expect(page.locator('.album-item.is-selected')).to_have_count(len(ids))
                    page.locator('[data-action="selection-to-moment"]').click()
                    expect(page.locator('#editor-dialog')).to_be_visible()
                    expect(page.locator('.upload-preview')).to_have_count(len(ids))
                    expect(page.locator('[name="body"]')).to_have_value('')

                select(['qa-import-1', 'qa-import-6'])
                expect(page.locator('[name="date"]')).to_have_value('2023-04-26')
                expect(page.locator('[name="location"]')).to_have_value('QA 湖边附近')
                expect(page.locator('.selection-date-note')).to_have_count(0)
                page.locator('[name="title"]').fill('QA同一天的两张照片')
                page.locator('#editor-form button[type="submit"]').click()
                expect(page.locator('#editor-dialog')).not_to_be_visible()

                select(['qa-import-1', 'qa-import-3'])
                expect(page.locator('[name="date"]')).to_have_value('2023-04-26')
                expect(page.locator('[name="location"]')).to_have_value('')
                expect(page.locator('.selection-date-note')).to_contain_text('最早照片的日期')
                expect(page.locator('.selection-date-note')).to_contain_text('原始日期保持不变')
                page.locator('[name="date"]').fill('2024-08-04')
                page.locator('[name="title"]').fill('QA跨日照片自己选日期')
                screenshot('import-cross-day-moment.png')
                page.locator('#editor-form button[type="submit"]').click()
                expect(page.locator('#editor-dialog')).not_to_be_visible()
                saved = page.request.get(ORIGIN + '/api/state').json()['state']
                assert saved['photos'] == before, 'Creating Moments must not alter the source-photo dates or metadata'
                same = next(moment for moment in saved['moments'] if moment['title'] == 'QA同一天的两张照片')
                mixed = next(moment for moment in saved['moments'] if moment['title'] == 'QA跨日照片自己选日期')
                assert same['date'] == '2023-04-26' and same['location'] == 'QA 湖边附近' and same['body'] == ''
                assert mixed['date'] == '2024-08-04' and mixed['location'] == '' and mixed['body'] == ''
                assert len(same['photos']) == len(mixed['photos']) == 2
                page.locator('[data-action="album-select-mode"]').click()
                return {'same_day_date_and_place_retained': True, 'mixed_day_warning': True, 'chosen_date_honored': True, 'source_metadata_unchanged': True, 'body_not_fabricated': True}
            check('same-day and cross-day multi-photo Moments preserve source metadata and require honest date choice', selected_photos_to_moments)

            def manual_metadata_and_zero_gps():
                reset_filters()
                page.locator('.album-item').filter(has_text='QA公园的秋天').click()
                page.locator('.photo-gps summary').click()
                expect(page.locator('.photo-coordinates')).to_be_visible()
                expect(page.locator('.photo-coordinates')).to_have_text('0.000000, 0.000000')
                page.locator('[data-action="edit-photo"]').click()
                place = 'QA 手动地点：' + '长' * 152
                assert len(place) == 160
                page.locator('[name="location"]').fill(place)
                page.locator('[name="date"]').fill('2022-01-02')
                page.locator('#editor-form button[type="submit"]').click()
                expect(page.locator('#editor-dialog')).not_to_be_visible()
                saved = page.request.get(ORIGIN + '/api/state').json()['state']
                photo = next(photo for photo in saved['photos'] if photo['id'] == 'qa-import-3')
                assert photo['date'] == '2022-01-02' and photo['dateSource'] == 'manual'
                assert photo['location'] == place and photo['locationSource'] == 'manual'
                assert photo['coordinates'] == {'latitude': 0, 'longitude': 0}
                assert photo['capturedAt'] == '2024-08-04T15:16:17Z'
                page.locator('.album-item').filter(has_text='QA公园的秋天').click()
                expect(page.locator('.photo-metadata')).to_contain_text('手动填写的地点')
                page.locator('[data-action="photo-to-moment"]').click()
                expect(page.locator('[name="location"]')).to_have_value(place)
                expect(page.locator('[name="date"]')).to_have_value('2022-01-02')
                page.locator('[name="title"]').fill('QA一百六十字地点Moment')
                page.locator('#editor-form button[type="submit"]').click()
                expect(page.locator('#editor-dialog')).not_to_be_visible()
                saved = page.request.get(ORIGIN + '/api/state').json()['state']
                moment = next(moment for moment in saved['moments'] if moment['title'] == 'QA一百六十字地点Moment')
                assert moment['location'] == place
                return {'zero_coordinates_visible': True, 'manual_date_source': True, 'manual_location_source': True, 'original_gps_and_capture_time_unchanged': True, 'location_length_preserved_in_moment': len(moment['location'])}
            check('zero GPS coordinates display and manual edits retain original metadata and a 160-character Moment place', manual_metadata_and_zero_gps)

            def manual_date_sorting():
                reset_filters()
                page.locator('[name="album-sort"]').select_option('newest')
                newest = page.locator('.album-item .album-caption time').evaluate_all('nodes => nodes.map(node => node.dateTime)')
                assert newest == sorted(newest, reverse=True), f'Manually selected album dates sort incorrectly: {newest}'
                page.locator('[name="album-sort"]').select_option('oldest')
                oldest = page.locator('.album-item .album-caption time').evaluate_all('nodes => nodes.map(node => node.dateTime)')
                assert oldest == sorted(oldest), oldest
                page.locator('[name="album-sort"]').select_option('newest')
                return {'newest': newest, 'oldest': oldest}
            check('album date ordering honors corrected manual dates in both directions', manual_date_sorting)

            def backup_roundtrip():
                before = page.request.get(ORIGIN + '/api/state').json()['state']
                page.locator('.settings-button').click()
                with page.expect_download(timeout=60000) as download_info:
                    page.locator('[data-action="export"]').click()
                download = download_info.value
                path = str(download.path())
                backup = json.loads(Path(path).read_text(encoding='utf-8'))
                for original in before['photos']:
                    photo = next(item for item in backup['photos'] if item['id'] == original['id'])
                    for field in ['capturedAt', 'dateSource', 'location', 'locationSource', 'coordinates', 'sourceHash']:
                        assert photo.get(field) == original.get(field), f'Backup lost {field}'
                    assert photo['src'].startswith('data:image/')
                page.locator('#import-file').set_input_files(path)
                expect(page.locator('#confirm-dialog')).to_be_visible()
                page.locator('#confirm-dialog button[value="accept"]').click()
                expect(page.locator('#editor-dialog')).not_to_be_visible()
                page.reload()
                expect(page.locator('#session-user')).to_contain_text('wwb')
                restored = page.request.get(ORIGIN + '/api/state').json()['state']
                assert restored == backup
                return {'photo_metadata_preserved': 6, 'full_backup_embedded': True, 'exact_restore': True}
            check('embedded backup and confirmed import round trip preserve all imported photo metadata', backup_roundtrip)

            check('no runtime errors in the imported-photo UI', lambda: None if not report['page_errors'] else (_ for _ in ()).throw(AssertionError(report['page_errors'])))
            context.close()
            browser.close()
    except Exception as error:
        report['setup_error'] = redact(error)
        report['setup_traceback'] = redact(traceback.format_exc())
        print('SETUP FAILED: ' + redact(error), flush=True)
    finally:
        if server and server.poll() is None:
            try:
                server.stdin.write(b'stop\n')
                server.stdin.flush()
                server.wait(timeout=15)
            except (OSError, subprocess.TimeoutExpired):
                server.terminate()
                server.wait(timeout=10)
        if log:
            log.close()
        report['test_server_stopped'] = server is None or server.poll() is not None
        report['finished_at'] = datetime.now(timezone.utc).isoformat()
        write_report()
    print(f'{report["passed"]} passed, {report["failed"]} failed; report: {QA / "import-report.json"}', flush=True)
    return 1 if report.get('setup_error') or report['failed'] else 0


if __name__ == '__main__':
    sys.exit(main())
