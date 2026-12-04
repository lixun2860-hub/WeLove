"""Run against npm start. Uses an isolated browser context; never touches user data."""
from pathlib import Path
from datetime import datetime, timezone
import json
from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parents[1]
QA = ROOT / '.qa'
QA.mkdir(exist_ok=True)
URL = 'http://127.0.0.1:4173/'


def main():
    with sync_playwright() as p:
        browser = p.chromium.launch(channel='msedge')
        context = browser.new_context(viewport={'width': 1440, 'height': 1000}, accept_downloads=True)
        page = context.new_page()
        page.clock.install(time=datetime(2026, 12, 2, 4, 0, tzinfo=timezone.utc))
        page.emulate_media(reduced_motion='reduce')
        errors, failed_requests = [], []
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.on('response', lambda response: failed_requests.append(response.url) if response.status >= 400 else None)
        page.goto(URL)
        expect(page.locator('.hero')).to_be_visible()
        for width in [375, 390, 768, 1024, 1440]:
            page.set_viewport_size({'width': width, 'height': 1000})
            for route in ['home', 'moments', 'album', 'anniversaries', 'wishes']:
                page.goto(URL + '#' + route)
                expect(page.locator('main h1')).to_be_visible()
                assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), (width, route, 'horizontal overflow')
                if width in [390, 1440]:
                    page.evaluate("async () => { const images = [...document.images]; images.forEach(image => image.loading = 'eager'); await Promise.all(images.map(image => image.decode().catch(() => {}))); }")
                    page.screenshot(path=str(QA / f'{route}-{width}.png'), full_page=True)

        page.set_viewport_size({'width': 1440, 'height': 1000})
        page.goto(URL + '#moments')
        page.locator('.new-moment').click()
        dialog = page.locator('#editor-dialog')
        dialog.locator('[name=title]').fill('QA 一起收藏的测试时光')
        dialog.locator('[name=body]').fill('第一行回忆\n第二行回忆 <script>throw new Error("unsafe")</script>')
        dialog.locator('[name=date]').fill('2026-11-30')
        dialog.locator('[name=category]').select_option(label='约会')
        dialog.locator('#photo-files').set_input_files(str(ROOT / 'assets/photos/photo-01-thumb.webp'))
        expect(dialog.locator('.upload-preview')).to_have_count(1)
        dialog.locator('button[type=submit]').click()
        expect(dialog).not_to_be_visible()
        card = page.locator('.moment-card').filter(has=page.get_by_role('heading', name='QA 一起收藏的测试时光', exact=True))
        expect(card).to_be_visible()
        expect(card.locator('.moment-body')).to_contain_text('<script>')
        card.locator('[data-action=like-moment]').click()
        expect(card.locator('.liked')).to_have_count(1)
        page.reload()
        expect(card).to_be_visible()
        expect(card.locator('.liked')).to_have_count(1)

        card.locator('[data-action=edit-moment]').click()
        dialog.locator('[name=title]').fill('QA 修改后的回忆')
        dialog.locator('[data-action=toggle-library]').click()
        dialog.locator('[data-action=pick-library][data-id=photo-02]').click()
        expect(dialog.locator('.upload-preview')).to_have_count(2)
        dialog.locator('button[type=submit]').click()
        expect(dialog).not_to_be_visible()
        page.locator('[name=search]').fill('QA 修改后的回忆')
        expect(page.locator('.moment-card')).to_have_count(1)
        page.locator('[data-action=moment-photos]').first.click()
        expect(page.locator('#lightbox-dialog')).to_be_visible()
        page.keyboard.press('ArrowRight')
        expect(page.locator('.lightbox-bar')).to_contain_text('2 / 2')
        page.keyboard.press('Escape')
        page.locator('[name=search]').fill('不存在的回忆')
        expect(page.locator('.moment-card')).to_have_count(0)
        expect(page.locator('.empty-state')).to_be_visible()

        page.goto(URL + '#anniversaries')
        page.locator('[data-action=new-anniversary]').first.click()
        dialog.locator('[name=title]').fill('QA 闰日纪念')
        dialog.locator('[name=date]').fill('2024-02-29')
        dialog.locator('button[type=submit]').click()
        expect(dialog).not_to_be_visible()
        anniversary = page.locator('.anniversary-card').filter(has_text='QA 闰日纪念')
        expect(anniversary).to_contain_text('2027.02.28')
        anniversary.locator('[data-action=edit-anniversary]').click()
        dialog.locator('[name=title]').fill('QA 过去的一次约定')
        dialog.locator('[name=date]').fill('2020-01-01')
        dialog.locator('[name=repeat]').select_option('once')
        dialog.locator('button[type=submit]').click()
        expect(dialog).not_to_be_visible()
        expect(page.locator('.anniversary-card').filter(has_text='QA 过去的一次约定')).to_contain_text('已过去')

        page.goto(URL + '#wishes')
        page.locator('[data-action=new-wish]').first.click()
        dialog.locator('[name=title]').fill('QA 一起完成心愿')
        dialog.locator('button[type=submit]').click()
        expect(dialog).not_to_be_visible()
        wish = page.locator('.wish-item').filter(has_text='QA 一起完成心愿')
        wish.locator('[data-action=toggle-wish]').click()
        expect(wish.locator('.wish-check')).to_have_attribute('aria-pressed', 'true')
        page.reload()
        expect(wish.locator('.wish-check')).to_have_attribute('aria-pressed', 'true')
        page.get_by_role('button', name='已实现', exact=True).click()
        expect(wish).to_be_visible()

        page.locator('.settings-button').click()
        dialog.locator('[name=nameA]').fill('测试阿屿')
        dialog.locator('[name=nameB]').fill('测试小满')
        dialog.locator('[name=startDate]').fill('2026-12-01')
        dialog.locator('button[type=submit]').click()
        expect(dialog).not_to_be_visible()
        page.goto(URL + '#home')
        expect(page.locator('.together-label')).to_contain_text('测试阿屿')
        expect(page.locator('.together-count strong')).to_have_text('2')

        page.locator('.settings-button').click()
        with page.expect_download() as download:
            dialog.locator('[data-action=export]').click()
        backup_path = QA / 'e2e-backup.json'
        download.value.save_as(backup_path)
        backup = json.loads(backup_path.read_text(encoding='utf-8'))
        assert backup['profile']['nameA'] == '测试阿屿'
        assert any(photo['src'].startswith('data:image/webp;base64,') for photo in backup['photos'])
        dialog.locator('[data-action=close-editor]').first.click()

        page.goto(URL + '#moments')
        page.locator('[name=search]').fill('QA 修改后的回忆')
        page.locator('[data-action=delete-moment]').click()
        page.locator('#confirm-dialog button[value=accept]').click()
        expect(page.locator('.moment-card')).to_have_count(0)

        page.locator('.settings-button').click()
        dialog.locator('#import-file').set_input_files(str(backup_path))
        expect(page.locator('#confirm-dialog')).to_be_visible()
        page.locator('#confirm-dialog button[value=cancel]').click()
        expect(dialog).to_be_visible()
        expect(page.locator('.moment-card')).to_have_count(0)
        dialog.locator('#import-file').set_input_files(str(backup_path))
        page.locator('#confirm-dialog button[value=accept]').click()
        expect(dialog).not_to_be_visible()
        expect(page.locator('.moment-card')).to_have_count(1)

        # Invalid imports leave all current records in place.
        page.locator('.settings-button').click()
        dialog.locator('#import-file').set_input_files({'name': 'invalid.json', 'mimeType': 'application/json', 'buffer': b'{broken'})
        expect(dialog.locator('#form-error')).to_contain_text('不是可读取的 JSON')
        expect(page.locator('.moment-card')).to_have_count(1)
        dialog.locator('[data-action=close-editor]').first.click()

        page.goto(URL + '#album')
        page.locator('[name=search]').fill('QA 一起收藏的测试时光')
        expect(page.locator('.album-item')).to_have_count(1)
        page.locator('.album-item').click()
        page.locator('#lightbox-dialog [data-action=delete-photo]').click()
        page.locator('#confirm-dialog button[value=accept]').click()
        expect(page.locator('#lightbox-dialog')).not_to_be_visible()
        expect(page.locator('.album-item')).to_have_count(0)
        page.goto(URL + '#moments')
        page.locator('[name=search]').fill('QA 修改后的回忆')
        page.locator('[data-action=moment-photos]').first.click()
        expect(page.locator('.lightbox-bar')).to_contain_text('1 / 1')
        page.keyboard.press('Escape')

        # Identical image bytes can have distinct album captions; act on the clicked ID.
        page.goto(URL + '#album')
        for title in ['QA 重复照片 A', 'QA 重复照片 B']:
            page.locator('[data-action=new-photo]').first.click()
            dialog.locator('[name=title]').fill(title)
            dialog.locator('#photo-files').set_input_files(str(ROOT / 'assets/photos/photo-03-thumb.webp'))
            expect(dialog.locator('.upload-preview')).to_have_count(1)
            dialog.locator('button[type=submit]').click()
            expect(dialog).not_to_be_visible()
        page.locator('[name=search]').fill('QA 重复照片 A')
        page.locator('.album-item').click()
        expect(page.locator('.lightbox-caption h2')).to_have_text('QA 重复照片 A')
        page.locator('#lightbox-dialog [data-action=delete-photo]').click()
        expect(page.locator('#confirm-title')).to_contain_text('QA 重复照片 A')
        page.locator('#confirm-dialog button[value=accept]').click()
        expect(page.locator('#lightbox-dialog')).not_to_be_visible()
        page.locator('[name=search]').fill('QA 重复照片 B')
        expect(page.locator('.album-item')).to_have_count(1)

        assert not errors, errors
        assert not failed_requests, failed_requests
        report = {'passed': True, 'responsive_layouts': 25, 'page_errors': errors, 'failed_requests': failed_requests,
                  'flows': ['moment create/edit/search/delete', 'safe text rendering', 'photo upload/compression',
                            'album library picker', 'lightbox keyboard', 'favorites persistence',
                            'anniversary leap day and past once', 'wish persistence', 'profile settings',
                            'backup export/restore/cancel/invalid rejection', 'photo delete reference cleanup',
                            'duplicate photo identity and correct deletion']}
        (QA / 'browser-report.json').write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding='utf-8')
        print(json.dumps(report, ensure_ascii=False))
        context.close()
        browser.close()


if __name__ == '__main__':
    main()
