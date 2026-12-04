"""Exercise Moment interactions in an isolated system Edge browser context.

Start `npm start` first, then run `python tests/timeline_qa.py`.
No user browser data or application source files are changed.
"""
from datetime import datetime, timezone
from pathlib import Path
import json
import os
import sys
import time
import traceback

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
QA = ROOT / '.qa'
URL = os.environ.get('TIMELINE_QA_URL', 'http://127.0.0.1:4173/')
LONG_BODY = ('和你一起慢慢散步，今天的好天气值得认真收藏。' * 12) + '\n第一行\n第二行\n第三行\n第四行\n第五行'
TITLE_2025 = 'QA：故事起点的春天'
TITLE_2026 = 'QA：秋天湖边的长长回忆'
TITLE_LINES = 'QA：六行小纸条'


def main():
    QA.mkdir(exist_ok=True)
    report = {
        'url': URL,
        'browser': 'system Microsoft Edge',
        'isolated_context': True,
        'started_at': datetime.now(timezone.utc).isoformat(),
        'checks': [],
        'page_errors': [],
        'failed_requests': [],
        'screenshots': [],
    }

    with sync_playwright() as p:
        browser = p.chromium.launch(channel='msedge', headless=True)
        context = browser.new_context(viewport={'width': 1440, 'height': 1000}, accept_downloads=True)
        page = context.new_page()
        page.set_default_timeout(8000)
        page.clock.install(time=datetime(2026, 12, 2, 4, 0, tzinfo=timezone.utc))
        page.emulate_media(reduced_motion='reduce')
        page.on('pageerror', lambda error: report['page_errors'].append(str(error)))
        page.on('response', lambda response: report['failed_requests'].append({'url': response.url, 'status': response.status}) if response.status >= 400 else None)

        def write_report():
            report['passed'] = sum(check['passed'] for check in report['checks'])
            report['failed'] = sum(not check['passed'] for check in report['checks'])
            (QA / 'timeline-report.json').write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding='utf-8')

        def check(name, action):
            started = time.monotonic()
            result = {'name': name, 'passed': False}
            try:
                details = action()
                result['passed'] = True
                if details is not None:
                    result['details'] = details
            except Exception as error:
                result['error'] = str(error)
                result['traceback'] = traceback.format_exc()
                try:
                    page.screenshot(path=str(QA / f'timeline-failure-{len(report["checks"]):02}.png'), full_page=True)
                    page.evaluate("document.querySelectorAll('dialog[open]').forEach(dialog => dialog.close())")
                except Exception:
                    pass
            result['duration_ms'] = round((time.monotonic() - started) * 1000)
            report['checks'].append(result)
            write_report()
            print(f'{"PASS" if result["passed"] else "FAIL"} {name}', flush=True)
            if not result['passed']:
                print(result['error'], flush=True)

        def close_editor():
            page.locator('#editor-dialog [data-action="close-editor"]').first.click()
            expect(page.locator('#editor-dialog')).not_to_be_visible()

        def save_editor():
            page.locator('#editor-form button[type="submit"]').click()
            expect(page.locator('#editor-dialog')).not_to_be_visible()

        def card(title):
            return page.locator('#collection .moment-card').filter(has=page.locator('h3', has_text=title))

        def reset_filters():
            if page.locator('[data-action="favorites-filter"]').get_attribute('aria-pressed') == 'true':
                page.locator('[data-action="favorites-filter"]').click()
            page.locator('[name="moment-year"]').select_option('全部')
            page.locator('[name="moment-order"]').select_option('newest')
            page.locator('[name="search"]').fill('')
            page.locator('.filter[data-category="全部"]').click()

        def set_view(view):
            page.locator(f'[data-action="moment-view"][data-view="{view}"]').click()

        def set_metadata(mood, weather, location):
            details = page.locator('.moment-extra-fields')
            if details.get_attribute('open') is None:
                details.locator('summary').click()
            page.locator('[name="mood"]').select_option(mood)
            page.locator('[name="weather"]').select_option(weather)
            page.locator('[name="location"]').fill(location)

        def create_moment(title, date, body, photo_ids=(), metadata=None, prompt=False, reorder=False):
            page.locator('[data-action="new-moment"]').first.click()
            page.locator('[name="title"]').fill(title)
            page.locator('[name="date"]').fill(date)
            page.locator('[name="body"]').fill(body)
            if prompt:
                page.locator('[data-action="writing-prompt"][data-index="2"]').click()
                actual = page.locator('[name="body"]').input_value()
                assert actual.startswith(body + '\n\n'), 'Writing prompt replaced the existing text'
                assert actual.endswith('今天想对你说：')
                expect(page.locator('#body-count')).to_have_text(f'{len(actual)} / 10000')
            if metadata:
                set_metadata(*metadata)
            if photo_ids:
                page.locator('[data-action="toggle-library"]').click()
                for photo_id in photo_ids:
                    page.locator(f'[data-action="pick-library"][data-id="{photo_id}"]').click()
                expect(page.locator('.upload-preview')).to_have_count(len(photo_ids))
                if reorder:
                    page.locator('[data-action="move-upload"][data-index="1"][data-delta="-1"]').click()
                    assert 'photo-02-thumb.webp' in page.locator('.upload-preview img').first.get_attribute('src')
                    expect(page.locator('.photo-order-tools small').first).to_have_text('封面')
            save_editor()
            expect(card(title)).to_have_count(1)

        def export_data():
            page.locator('.settings-button').click()
            with page.expect_download() as download_info:
                page.locator('[data-action="export"]').click()
            download = download_info.value
            data = json.loads(Path(download.path()).read_text(encoding='utf-8'))
            close_editor()
            return data

        def import_data(data):
            page.locator('.settings-button').click()
            page.locator('#import-file').set_input_files({
                'name': 'timeline-roundtrip.json',
                'mimeType': 'application/json',
                'buffer': json.dumps(data, ensure_ascii=False).encode('utf-8'),
            })
            expect(page.locator('#confirm-dialog')).to_be_visible()
            page.locator('#confirm-dialog button[value="accept"]').click()
            expect(page.locator('#confirm-dialog')).not_to_be_visible()
            expect(page.locator('#editor-dialog')).not_to_be_visible()

        def default_timeline():
            assert (ROOT / 'assets' / 'timeline.css').is_file(), 'timeline.css must exist before browser QA'
            page.goto(URL + '#moments')
            expect(page.locator('.memory-timeline')).to_be_visible()
            expect(page.locator('[data-view="timeline"]')).to_have_attribute('aria-pressed', 'true')
            expect(page.locator('#collection .moment-card')).to_have_count(4)
            groups = page.locator('.timeline-month').evaluate_all('''nodes => nodes.map(node => ({
                month: node.id.replace('month-', ''),
                dates: [...node.querySelectorAll('.moment-meta time')].map(time => time.dateTime)
            }))''')
            assert groups and all(all(date.startswith(group['month']) for date in group['dates']) for group in groups)
            months = [group['month'] for group in groups]
            assert months == sorted(months, reverse=True)
            return groups

        check('default timeline groups seeded moments by year and month', default_timeline)

        def fixtures():
            create_moment(TITLE_2025, '2025-04-11', '保留已经写好的春天故事。', prompt=True)
            create_moment(TITLE_2026, '2026-10-19', LONG_BODY,
                          photo_ids=['photo-01', 'photo-02', 'photo-03', 'photo-04', 'photo-05'],
                          metadata=('开心', '晴天', 'QA地点-公园'), reorder=True)
            create_moment(TITLE_LINES, '2026-10-20', '第一行\n第二行\n第三行\n第四行\n第五行\n第六行')
            expect(page.locator('#collection .moment-card')).to_have_count(7)
            return {'new_moments': 3, 'years': ['2025', '2026'], 'writing_prompt_preserved_existing_text': True}

        check('create cross-year moments with metadata, reordered photos and safe writing prompt', fixtures)

        def view_switch():
            set_view('grid')
            expect(page.locator('.full-moments')).to_be_visible()
            expect(page.locator('.memory-timeline')).to_have_count(0)
            expect(page.locator('.full-moments .moment-card')).to_have_count(7)
            set_view('timeline')
            expect(page.locator('.memory-timeline')).to_be_visible()
            expect(page.locator('.timeline-card')).to_have_count(7)
        check('switch between timeline and journal grid without losing records', view_switch)

        def years_and_order():
            page.locator('[name="moment-year"]').select_option('2025')
            expect(page.locator('#collection .moment-card')).to_have_count(1)
            expect(card(TITLE_2025)).to_be_visible()
            page.locator('[name="moment-year"]').select_option('2026')
            expect(page.locator('#collection .moment-card')).to_have_count(6)
            page.locator('[name="moment-year"]').select_option('全部')
            page.locator('[name="moment-order"]').select_option('newest')
            newest = page.locator('#collection .moment-meta time').evaluate_all('nodes => nodes.map(node => node.dateTime)')
            assert newest == sorted(newest, reverse=True)
            page.locator('[name="moment-order"]').select_option('oldest')
            oldest = page.locator('#collection .moment-meta time').evaluate_all('nodes => nodes.map(node => node.dateTime)')
            assert oldest == sorted(oldest) and oldest == list(reversed(newest))
            expect(card(TITLE_2025)).to_be_visible()
            page.locator('[name="moment-order"]').select_option('newest')
            return {'newest': newest, 'oldest': oldest}
        check('year filter and both chronological orders', years_and_order)

        def favorites():
            reset_filters()
            page.locator('[data-action="favorites-filter"]').click()
            expect(page.locator('#collection .moment-card')).to_have_count(0)
            expect(page.locator('#collection .empty-state')).to_be_visible()
            page.locator('[data-action="favorites-filter"]').click()
            card(TITLE_2025).locator('[data-action="like-moment"]').click()
            expect(card(TITLE_2025).locator('[data-action="like-moment"]')).to_have_attribute('aria-pressed', 'true')
            page.locator('[data-action="favorites-filter"]').click()
            expect(page.locator('#collection .moment-card')).to_have_count(1)
            expect(card(TITLE_2025)).to_be_visible()
            card(TITLE_2025).locator('[data-action="like-moment"]').click()
            expect(page.locator('#collection .moment-card')).to_have_count(0)
            page.locator('[data-action="favorites-filter"]').click()
        check('favorites filter has correct empty and populated states and reacts to unlike', favorites)

        def location_search():
            reset_filters()
            page.locator('[name="search"]').fill('QA地点-公园')
            expect(page.locator('#collection .moment-card')).to_have_count(1)
            expect(card(TITLE_2026)).to_be_visible()
            page.locator('[name="search"]').fill('')
            expect(page.locator('#collection .moment-card')).to_have_count(7)
        check('location metadata participates in search', location_search)

        def fold_long_body():
            for title in [TITLE_2026, TITLE_LINES]:
                story = card(title)
                body = story.locator('.moment-body')
                expect(body).to_have_class('moment-body collapsed')
                button = story.locator('[data-action="toggle-body"]')
                expect(button).to_have_attribute('aria-expanded', 'false')
                collapsed_height = body.evaluate('node => node.getBoundingClientRect().height')
                button.click()
                expect(button).to_have_attribute('aria-expanded', 'true')
                expect(body).not_to_have_class('moment-body collapsed')
                assert body.evaluate('node => node.getBoundingClientRect().height') > collapsed_height
                button.click()
                expect(button).to_have_attribute('aria-expanded', 'false')
                expect(body).to_have_class('moment-body collapsed')
        check('long text and multiline text expand and collapse', fold_long_body)

        def collage_lightbox():
            story = card(TITLE_2026)
            expect(story.locator('.timeline-photo')).to_have_count(4)
            expect(story.locator('.more-photos')).to_have_text('＋1')
            sources = ['photo-02.webp', 'photo-01.webp', 'photo-03.webp', 'photo-04.webp']
            for index, suffix in enumerate(sources):
                story.locator(f'.timeline-photo[data-index="{index}"]').click()
                expect(page.locator('#lightbox-dialog')).to_be_visible()
                expect(page.locator('.lightbox-bar .field-hint')).to_contain_text(f'{index + 1} / 5')
                assert page.locator('.lightbox-stage img').get_attribute('src').endswith(suffix)
                page.locator('[data-action="close-lightbox"]').click()
            story.locator('.timeline-photo[data-index="3"]').click()
            page.keyboard.press('ArrowRight')
            expect(page.locator('.lightbox-bar .field-hint')).to_contain_text('5 / 5')
            assert page.locator('.lightbox-stage img').get_attribute('src').endswith('photo-05.webp')
            page.locator('[data-action="close-lightbox"]').click()
            set_view('grid')
            assert card(TITLE_2026).locator('.moment-cover img').get_attribute('src').endswith('photo-02-thumb.webp')
            set_view('timeline')
        check('ordered cover persists and every collage thumbnail opens its own photo index', collage_lightbox)

        def metadata_roundtrip():
            card(TITLE_2026).locator('[data-action="edit-moment"]').click()
            set_metadata('心动', '微风', 'QA地点-湖边步道')
            expect(page.locator('.upload-preview img').first).to_have_attribute('src', 'assets/photos/photo-02-thumb.webp')
            save_editor()
            page.reload()
            expect(page.locator('.memory-timeline')).to_be_visible()
            expect(card(TITLE_2026).locator('.moment-details')).to_contain_text('心动')
            expect(card(TITLE_2026).locator('.moment-details')).to_contain_text('微风')
            expect(card(TITLE_2026).locator('.moment-details')).to_contain_text('QA地点-湖边步道')
            backup = export_data()
            moment = next(item for item in backup['moments'] if item['title'] == TITLE_2026)
            assert (moment['mood'], moment['weather'], moment['location']) == ('心动', '微风', 'QA地点-湖边步道')
            assert moment['photos'][0] == 'assets/photos/photo-02.webp'
            assert moment['body'] == LONG_BODY
            card(TITLE_2026).locator('[data-action="edit-moment"]').click()
            set_metadata('平静', '下雨', '导入后应当被替换')
            save_editor()
            import_data(backup)
            page.reload()
            expect(page.locator('.memory-timeline')).to_be_visible()
            restored = export_data()
            assert restored == backup, 'Export/import round trip must preserve every field and photo order'
            return {'mood': moment['mood'], 'weather': moment['weather'], 'location': moment['location'], 'photo_count': len(moment['photos']), 'backup_roundtrip_equal': True}
        check('metadata editing survives reload and exact JSON backup round trip', metadata_roundtrip)

        def random_and_months():
            reset_filters()
            set_view('timeline')
            hash_before = page.evaluate('location.hash')
            month = page.locator('[data-action="jump-month"]').last
            month_id = month.get_attribute('data-month')
            month.click()
            expect(page.locator('.memory-timeline')).to_be_visible()
            assert page.evaluate('location.hash') == hash_before == '#moments'
            top = page.locator('#' + month_id).evaluate('node => node.getBoundingClientRect().top')
            # The last month may be too short to reach the requested scroll margin:
            # scrolling legitimately stops at the bottom of the document.
            assert -10 <= top <= page.viewport_size['height'] - 100, f'Month jump did not reveal its target: {top}'
            page.locator('[data-action="random-memory"]').click()
            expect(page.locator('.memory-highlight')).to_have_count(1)
            assert page.evaluate('location.hash') == '#moments'
            expect(page.locator('.memory-timeline')).to_be_visible()
            page.locator('[name="search"]').fill('QA绝对不存在的回忆')
            page.locator('[data-action="random-memory"]').click()
            expect(page.locator('#toast')).to_contain_text('这一页还空着')
            assert page.evaluate('location.hash') == '#moments'
            page.locator('[name="search"]').fill('')
            return {'route_preserved': True, 'month_target': month_id, 'target_top': top}
        check('month jump and random memory keep the Moment route including empty state', random_and_months)

        def screenshots():
            reset_filters()
            set_view('timeline')
            for width in [1440, 768, 390, 375]:
                page.set_viewport_size({'width': width, 'height': 1000})
                page.evaluate('scrollTo(0, 0)')
                page.locator('img').evaluate_all('nodes => nodes.forEach(node => node.loading = "eager")')
                page.wait_for_function('Array.from(document.images).every(image => image.complete)')
                dimensions = page.evaluate('({scroll:document.documentElement.scrollWidth, viewport:innerWidth})')
                assert dimensions['scroll'] <= dimensions['viewport'], f'Horizontal overflow at {width}: {dimensions}'
                screenshot = QA / f'timeline-{width}.png'
                page.screenshot(path=str(screenshot), full_page=True)
                report['screenshots'].append(str(screenshot))
            page.set_viewport_size({'width': 1440, 'height': 1000})
            set_view('grid')
            page.evaluate('scrollTo(0,0)')
            screenshot = QA / 'timeline-grid-1440.png'
            page.screenshot(path=str(screenshot), full_page=True)
            report['screenshots'].append(str(screenshot))
            set_view('timeline')
        check('responsive timeline screenshots and no horizontal overflow', screenshots)

        check('no browser runtime errors or failed requests', lambda: (
            None if not report['page_errors'] and not report['failed_requests']
            else (_ for _ in ()).throw(AssertionError(json.dumps({'errors': report['page_errors'], 'requests': report['failed_requests']}, ensure_ascii=False)))
        ))
        report['finished_at'] = datetime.now(timezone.utc).isoformat()
        write_report()
        context.close()
        browser.close()
    print(f'{report["passed"]} passed, {report["failed"]} failed; report: {QA / "timeline-report.json"}', flush=True)
    return 1 if report['failed'] else 0


if __name__ == '__main__':
    sys.exit(main())
