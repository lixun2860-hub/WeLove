"""Private-site integration QA in a fresh server directory and isolated Edge contexts.

Run `python tests/private_qa.py` after the private server implementation is ready.
The test starts its own port 4175 server, never reads or writes the main .private
directory, keeps the generated test password in memory, and shuts down its server.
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
PORT = 4175
ORIGIN = f'http://127.0.0.1:{PORT}'
NODE = os.environ.get('JOURNAL_QA_NODE', 'node')


def main():
    QA.mkdir(exist_ok=True)
    private_dir = QA / 'integration-private' / uuid.uuid4().hex
    private_dir.mkdir(parents=True)
    password = secrets.token_urlsafe(24)
    environment = dict(os.environ, PRIVATE_DIR=str(private_dir), PORT=str(PORT), JOURNAL_INITIAL_PASSWORD=password)
    report = {
        'origin': ORIGIN,
        'private_dir': str(private_dir),
        'main_private_directory_untouched': True,
        'isolated_browser_contexts': True,
        'started_at': datetime.now(timezone.utc).isoformat(),
        'checks': [],
        'page_errors': [],
        'screenshots': [],
    }
    server = None
    log = None

    def redact(value):
        return str(value).replace(password, '[redacted]')

    def write_report():
        report['passed'] = sum(check['passed'] for check in report['checks'])
        report['failed'] = sum(not check['passed'] for check in report['checks'])
        (QA / 'private-report.json').write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding='utf-8')

    try:
        with socket.socket() as probe:
            assert probe.connect_ex(('127.0.0.1', PORT)) != 0, f'Test port {PORT} is already occupied; existing service was left untouched'
        initialized = subprocess.run([NODE, 'scripts/init-accounts.mjs'], cwd=ROOT, env=environment,
                                     text=True, capture_output=True, encoding='utf-8', timeout=30)
        if initialized.returncode:
            raise RuntimeError(redact(initialized.stderr))
        environment.pop('JOURNAL_INITIAL_PASSWORD', None)
        server_code = f'''
import {{ createJournalServer }} from './server/app.mjs';
const server = await createJournalServer({{
  rootDir: process.cwd(), privateDir: process.env.PRIVATE_DIR,
  publicOrigin: '{ORIGIN}',
  rateLimit: {{ maxFailures: 50, windowMs: 60000 }}
}});
server.listen({PORT}, '127.0.0.1');
process.stdin.setEncoding('utf8');
process.stdin.on('data', () => server.close(() => process.exit(0)));
'''
        log = (private_dir / 'server.log').open('w', encoding='utf-8')
        server = subprocess.Popen([NODE, '--input-type=module', '--eval', server_code], cwd=ROOT, env=environment,
                                  stdin=subprocess.PIPE, stdout=log, stderr=log,
                                  creationflags=subprocess.CREATE_NO_WINDOW if os.name == 'nt' else 0)
        deadline = time.monotonic() + 25
        while True:
            if server.poll() is not None:
                log.flush()
                raise RuntimeError('Isolated server exited: ' + redact((private_dir / 'server.log').read_text(encoding='utf-8')))
            try:
                with urllib.request.urlopen(ORIGIN + '/', timeout=1) as response:
                    if response.status == 200:
                        break
            except (urllib.error.URLError, TimeoutError, ConnectionError):
                pass
            if time.monotonic() > deadline:
                raise RuntimeError('Isolated server did not become ready within 25 seconds')
            time.sleep(0.1)

        with sync_playwright() as p:
            browser = p.chromium.launch(channel='msedge', headless=True)
            contexts = []

            def new_page(date='2026-12-02', reduced=True, width=1440):
                context = browser.new_context(viewport={'width': width, 'height': 1000}, accept_downloads=True)
                contexts.append(context)
                page = context.new_page()
                page.set_default_timeout(10000)
                clock = datetime.fromisoformat(date + 'T04:00:00+00:00')
                page.clock.install(time=clock)
                page.emulate_media(reduced_motion='reduce' if reduced else 'no-preference')
                page.on('pageerror', lambda error: report['page_errors'].append(redact(error)))
                return page

            page_a = new_page()
            page_b = new_page()
            anonymous = browser.new_context()
            contexts.append(anonymous)
            active_page = page_a

            def check(name, action):
                nonlocal active_page
                started = time.monotonic()
                result = {'name': name, 'passed': False}
                try:
                    details = action()
                    result['passed'] = True
                    if details is not None:
                        result['details'] = details
                except Exception as error:
                    result['error'] = redact(error)
                    result['traceback'] = redact(traceback.format_exc())
                    try:
                        active_page.screenshot(path=str(QA / f'private-failure-{len(report["checks"]):02}.png'), full_page=True)
                        active_page.evaluate("document.querySelectorAll('dialog[open]').forEach(dialog => dialog.close())")
                    except Exception:
                        pass
                result['duration_ms'] = round((time.monotonic() - started) * 1000)
                report['checks'].append(result)
                write_report()
                print(f'{"PASS" if result["passed"] else "FAIL"} {name}', flush=True)
                if not result['passed']:
                    print(result['error'], flush=True)

            def screenshot(page, name):
                target = QA / name
                modal_open = page.locator('dialog[open]').count() > 0
                if not modal_open:
                    page.locator('img').evaluate_all('nodes => nodes.forEach(node => node.loading = "eager")')
                    page.wait_for_function('Array.from(document.images).every(image => image.complete)')
                page.screenshot(path=str(target), full_page=not modal_open)
                report['screenshots'].append(str(target))

            def login(page, username):
                page.goto(ORIGIN + '/')
                expect(page.locator('#login-form')).to_be_visible()
                page.locator('[name="username"]').fill(username)
                page.locator('[name="password"]').fill(password)
                page.locator('#login-form button[type="submit"]').click()
                expect(page.locator('.hero')).to_be_visible(timeout=20000)
                expect(page.locator('#session-user')).to_contain_text(username)

            def privacy_and_login():
                statuses = {}
                for path in ['/assets/photos/photo-01.webp', '/assets/photos/manifest.json', '/js/app.js', '/api/state']:
                    response = anonymous.request.get(ORIGIN + path)
                    statuses[path] = response.status
                    assert response.status == 401, f'Unauthenticated private path {path} returned {response.status}'
                    assert response.headers.get('cache-control', '').find('no-store') >= 0
                invalid = anonymous.request.post(ORIGIN + '/api/login', data={'username': 'uninvited', 'password': password}, headers={'Origin': ORIGIN})
                assert invalid.status == 401
                page_a.goto(ORIGIN + '/')
                expect(page_a.locator('#login-form')).to_be_visible()
                screenshot(page_a, 'private-login-1440.png')
                page_a.set_viewport_size({'width': 390, 'height': 844})
                screenshot(page_a, 'private-login-390.png')
                assert page_a.evaluate('document.documentElement.scrollWidth <= innerWidth')
                page_a.set_viewport_size({'width': 1440, 'height': 1000})
                page_a.locator('[name="username"]').fill('wwb')
                page_a.locator('[name="password"]').fill('intentionally-incorrect-password')
                page_a.locator('#login-form button[type="submit"]').click()
                expect(page_a.locator('#login-error')).not_to_have_text('')
                expect(page_a.locator('#login-form')).to_be_visible()
                login(page_a, 'wwb')
                return {'unauthenticated_statuses': statuses, 'wrong_username': invalid.status, 'wrong_password_rejected': True, 'wwb_login': True}
            check('private assets require authentication; wrong credentials fail and wwb logs in', privacy_and_login)

            def real_profile():
                response = page_a.request.get(ORIGIN + '/api/state')
                assert response.status == 200
                state = response.json()['state']
                assert state['profile']['startDate'] == '2023-04-26'
                assert (state['profile']['nameA'], state['profile']['nameB']) == ('wwb', 'wsy')
                events = {event['id']: event for event in state['anniversaries']}
                assert events['anniversary-0426']['date'] == '2023-04-26'
                assert events['birthday-girl']['date'][5:] == '12-12'
                assert events['birthday-boy']['date'][5:] == '06-13'
                assert not {'sample-start', 'sample-christmas', 'sample-newyear'}.intersection(events)
                screenshot(page_a, 'private-home-1440.png')
                page_a.set_viewport_size({'width': 390, 'height': 1000})
                screenshot(page_a, 'private-home-390.png')
                assert page_a.evaluate('document.documentElement.scrollWidth <= innerWidth')
                page_a.set_viewport_size({'width': 1440, 'height': 1000})
                return {'start_date': state['profile']['startDate'], 'builtin_anniversaries': {key: events[key]['date'] for key in ['anniversary-0426', 'birthday-girl', 'birthday-boy']}}
            check('personal profile and three real anniversaries seed correctly', real_profile)

            def sharing():
                nonlocal active_page
                page_a.locator('a[data-route="moments"]').click()
                page_a.locator('[data-action="new-moment"]').first.click()
                page_a.locator('[name="title"]').fill('QA两个账号共享的回忆')
                page_a.locator('[name="date"]').fill('2026-12-02')
                page_a.locator('[name="body"]').fill('wwb 写下，wsy 也能看见。')
                page_a.locator('#editor-form button[type="submit"]').click()
                expect(page_a.locator('#editor-dialog')).not_to_be_visible()
                active_page = page_b
                login(page_b, 'wsy')
                page_b.locator('a[data-route="moments"]').click()
                expect(page_b.locator('.moment-card h3', has_text='QA两个账号共享的回忆')).to_be_visible()
                state_a = page_a.request.get(ORIGIN + '/api/state').json()
                state_b = page_b.request.get(ORIGIN + '/api/state').json()
                assert state_a == state_b
                return {'wwb_write_wsy_read': True, 'shared_revision': state_a['revision']}
            check('two independently authenticated browser accounts share the same journal', sharing)

            def conflicting_edit():
                nonlocal active_page
                active_page = page_a
                title = 'QA两个账号共享的回忆'
                draft = 'wwb 还没有提交的文字，冲突后必须完整保留。'
                remote = 'wsy 已经保存的最新故事，旧编辑不能覆盖。'
                page_a.locator('.moment-card').filter(has_text=title).locator('[data-action="edit-moment"]').click()
                page_a.locator('[name="body"]').fill(draft)
                page_b.locator('.moment-card').filter(has_text=title).locator('[data-action="edit-moment"]').click()
                page_b.locator('[name="body"]').fill(remote)
                page_b.locator('#editor-form button[type="submit"]').click()
                expect(page_b.locator('#editor-dialog')).not_to_be_visible()
                with page_a.expect_response(lambda response: response.url.endswith('/api/state') and response.request.method == 'PUT') as conflict:
                    page_a.locator('#editor-form button[type="submit"]').click()
                assert conflict.value.status == 409
                expect(page_a.locator('#editor-dialog')).to_be_visible()
                expect(page_a.locator('[name="body"]')).to_have_value(draft)
                expect(page_a.locator('#form-error')).to_contain_text('刷新')
                expect(page_a.locator('#editor-form button[type="submit"]')).to_be_enabled()
                saved = page_b.request.get(ORIGIN + '/api/state').json()['state']
                assert next(moment for moment in saved['moments'] if moment['title'] == title)['body'] == remote
                page_a.locator('#editor-dialog [data-action="close-editor"]').first.click()
                page_a.reload()
                expect(page_a.locator('.moment-card').filter(has_text=title).locator('.moment-body')).to_have_text(remote)
                return {'http_status': conflict.value.status, 'local_draft_retained': True, 'remote_edit_preserved': True, 'reload_reads_latest': True}
            check('wsy update rejects wwb stale editor with 409 and retains the unsaved draft', conflicting_edit)

            def live_upload():
                nonlocal active_page
                active_page = page_b
                pictures = Path.home() / 'Pictures'
                image = next((path for path in sorted(pictures.glob('*.HEIC')) if path.with_suffix('.MOV').is_file()), None)
                assert image, 'A same-name HEIC/MOV Live Photo pair must be available in Pictures'
                movie = image.with_suffix('.MOV')
                page_b.locator('a[data-route="album"]').click()
                page_b.locator('[data-action="new-photo"]').first.click()
                page_b.locator('[name="title"]').fill('QA自动配对的Live照片')
                page_b.locator('#photo-files').set_input_files([str(image), str(movie)])
                expect(page_b.locator('.upload-preview')).to_have_count(1, timeout=90000)
                expect(page_b.locator('.pending-live-label')).to_have_text('LIVE')
                expect(page_b.locator('#editor-form button[type="submit"]')).to_be_enabled()
                page_b.locator('#editor-form button[type="submit"]').click()
                expect(page_b.locator('#editor-dialog')).not_to_be_visible(timeout=15000)
                photo = page_b.locator('.album-item').filter(has_text='QA自动配对的Live照片')
                expect(photo).to_be_visible()
                expect(photo.locator('.live-badge')).to_be_visible()
                photo.click()
                expect(page_b.locator('.live-video')).to_be_hidden()
                video_src = page_b.locator('.live-video').get_attribute('src')
                image_src = page_b.locator('.lightbox-still').get_attribute('src')
                assert video_src.startswith('media/') and video_src.endswith('.mp4')
                assert image_src.startswith('media/') and image_src.endswith('.webp')
                ranged = page_b.request.get(ORIGIN + '/' + video_src, headers={'Range': 'bytes=0-63'})
                assert ranged.status == 206
                assert ranged.headers.get('content-range', '').startswith('bytes 0-63/')
                assert len(ranged.body()) == 64
                page_b.locator('.live-play-control').click()
                expect(page_b.locator('.live-play-control')).to_have_attribute('aria-pressed', 'true')
                expect(page_b.locator('.live-video')).to_be_visible()
                page_b.wait_for_function("document.querySelector('.live-video').currentTime > 0", timeout=20000)
                screenshot(page_b, 'private-live-1440.png')
                page_b.locator('.live-play-control').click()
                expect(page_b.locator('.live-video')).to_be_hidden()
                expect(page_b.locator('.lightbox-still')).to_be_visible()
                page_b.locator('[data-action="close-lightbox"]').click()
                page_b.reload()
                expect(page_b.locator('.album-item').filter(has_text='QA自动配对的Live照片').locator('.live-badge')).to_be_visible()
                return {'heic_mov_pair': image.stem, 'image_src': image_src, 'video_src': video_src, 'range_status': ranged.status, 'range_bytes': len(ranged.body()), 'played': True, 'saved_after_reload': True}
            check('same-name HEIC and MOV convert, pair, persist and play with HTTP range support', live_upload)

            def independent_backup_restore():
                nonlocal active_page
                active_page = page_b
                page_b.locator('.settings-button').click()
                with page_b.expect_download(timeout=90000) as download_info:
                    page_b.locator('[data-action="export"]').click()
                download = download_info.value
                backup_path = str(download.path())
                backup = json.loads(Path(backup_path).read_text(encoding='utf-8'))
                assert backup['photos']
                assert all(photo['src'].startswith('data:image/') for photo in backup['photos'])
                assert all(not photo.get('thumbnail') or photo['thumbnail'].startswith('data:image/') for photo in backup['photos'])
                live_photos = [photo for photo in backup['photos'] if photo.get('liveVideo')]
                assert live_photos and all(photo['liveVideo'].startswith('data:video/mp4;base64,') for photo in live_photos)
                assert all(src.startswith('data:image/') for moment in backup['moments'] for src in moment['photos'])
                page_b.locator('#editor-dialog [data-action="close-editor"]').first.click()
                page_b.locator('a[data-route="wishes"]').click()
                page_b.locator('[data-action="new-wish"]').first.click()
                page_b.locator('[name="title"]').fill('QA导入备份时应恢复掉的临时心愿')
                page_b.locator('#editor-form button[type="submit"]').click()
                expect(page_b.locator('#editor-dialog')).not_to_be_visible()
                assert len(page_b.request.get(ORIGIN + '/api/state').json()['state']['wishes']) == len(backup['wishes']) + 1
                page_b.locator('.settings-button').click()
                page_b.locator('#import-file').set_input_files(backup_path)
                expect(page_b.locator('#confirm-dialog')).to_be_visible(timeout=30000)
                page_b.locator('#confirm-dialog button[value="accept"]').click()
                expect(page_b.locator('#confirm-dialog')).not_to_be_visible()
                expect(page_b.locator('#editor-dialog')).not_to_be_visible(timeout=30000)
                restored = page_b.request.get(ORIGIN + '/api/state').json()['state']
                assert restored == backup, 'Restore must recreate the exact fully embedded backup'
                # Deny every original media file in this browser to demonstrate that
                # restored pictures and Live playback use only embedded backup bytes.
                for pattern in ['**/media/**', '**/assets/live/**', '**/assets/photos/*.webp', '**/assets/photos/*.jpg']:
                    page_b.route(pattern, lambda route: route.abort())
                page_b.locator('a[data-route="album"]').click()
                photo = page_b.locator('.album-item').filter(has_text='QA自动配对的Live照片')
                expect(photo.locator('.live-badge')).to_be_visible()
                photo.click()
                assert page_b.locator('.lightbox-still').get_attribute('src').startswith('data:image/')
                assert page_b.locator('.live-video').get_attribute('src').startswith('data:video/mp4;base64,')
                page_b.locator('.live-play-control').click()
                expect(page_b.locator('.live-play-control')).to_have_attribute('aria-pressed', 'true')
                page_b.wait_for_function("document.querySelector('.live-video').currentTime > 0", timeout=20000)
                screenshot(page_b, 'private-live-restored.png')
                page_b.locator('[data-action="close-lightbox"]').click()
                return {'embedded_photos': len(backup['photos']), 'embedded_live_videos': len(live_photos), 'backup_bytes': Path(backup_path).stat().st_size, 'exact_restore': True, 'original_media_requests_blocked': True, 'restored_live_played': True}
            check('full backup embeds every photo and Live video and restores playable media independently', independent_backup_restore)

            def logout():
                nonlocal active_page
                active_page = page_a
                page_a.locator('[data-action="logout"]').click()
                expect(page_a.locator('#login-form')).to_be_visible()
                assert page_a.request.get(ORIGIN + '/assets/photos/photo-01.webp').status == 401
                assert page_a.request.get(ORIGIN + '/api/state').status == 401
                page_a.go_back(wait_until='domcontentloaded')
                expect(page_a.locator('#login-form')).to_be_visible(timeout=15000)
                expect(page_a.locator('.moment-card')).to_have_count(0)
                assert 'QA两个账号共享的回忆' not in page_a.locator('body').inner_text()
                assert page_a.request.get(ORIGIN + '/assets/photos/photo-01.webp').status == 401
                assert page_b.request.get(ORIGIN + '/api/state').status == 200, 'Logging out one account must not invalidate the other account session'
                return {'assets_after_logout': 401, 'history_back_private_content_visible': False, 'other_account_still_logged_in': True}
            check('logout revokes private assets and history back does not reveal journal data', logout)

            def celebration(date, theme, label):
                nonlocal active_page
                page = new_page(date=date, reduced=False)
                active_page = page
                login(page, 'wwb')
                dialog = page.locator('.celebration-dialog')
                expect(dialog).to_be_visible(timeout=12000)
                expect(dialog).to_have_class('celebration-dialog theme-' + theme)
                expect(dialog.locator('.celebration-occasion')).to_contain_text(label)
                expect(dialog.locator('.celebration-footnote')).not_to_contain_text('预览')
                expect(dialog.locator('.celebration-petal')).to_have_count(30)
                replay = dialog.locator('.celebration-replay')
                replay.click()
                expect(replay).to_have_attribute('aria-label', '已重新洒下祝福；可以再次播放')
                expect(dialog.locator('.celebration-petal')).to_have_count(30)
                page.emulate_media(reduced_motion='reduce')
                animations = dialog.locator('.celebration-petal').evaluate_all('nodes => nodes.map(node => getComputedStyle(node).animationName)')
                assert all(name == 'none' for name in animations), animations
                screenshot(page, f'private-celebration-{theme}.png')
                if theme == 'girl-birthday':
                    page.set_viewport_size({'width': 390, 'height': 844})
                    screenshot(page, 'private-celebration-390.png')
                page.keyboard.press('Escape')
                expect(dialog).to_have_count(0)
                page.reload()
                expect(page.locator('.hero')).to_be_visible()
                page.wait_for_timeout(350)
                expect(page.locator('.celebration-dialog')).to_have_count(0)
                page.locator('.celebration-banner-button').click()
                expect(page.locator('.celebration-dialog')).to_be_visible()
                page.locator('.celebration-close').click()
                expect(page.locator('.celebration-dialog')).to_have_count(0)
                return {'date': date, 'theme': theme, 'automatic': True, 'replay': True, 'reduced_motion': True, 'escape_close': True, 'one_auto_per_day': True, 'manual_reopen': True}

            check('April 26 automatically celebrates the real anniversary', lambda: celebration('2026-04-26', 'anniversary', '3 周年'))
            check('December 12 automatically celebrates her birthday', lambda: celebration('2026-12-12', 'girl-birthday', '她的生日'))
            check('June 13 automatically celebrates his birthday', lambda: celebration('2026-06-13', 'boy-birthday', '他的生日'))

            def runtime_errors():
                assert not report['page_errors'], report['page_errors']
            check('private application has no browser runtime errors', runtime_errors)
            for context in contexts:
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
    print(f'{report["passed"]} passed, {report["failed"]} failed; report: {QA / "private-report.json"}', flush=True)
    return 1 if report.get('setup_error') or report['failed'] else 0


if __name__ == '__main__':
    sys.exit(main())
