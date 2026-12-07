"""Browser QA against an isolated browser profile; requires local Pages key and Playwright."""
import asyncio, json, os, io
from PIL import Image
from pathlib import Path
from playwright.async_api import async_playwright, expect

ROOT = Path(__file__).resolve().parents[1]
ORIGIN = os.environ.get('PAGES_ORIGIN', 'http://127.0.0.1:4174/WeLove/').rstrip('/') + '/'

async def main():
    credentials = json.loads((ROOT / '.private/pages-key.json').read_text())
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=r'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe', headless=True)
        page = await browser.new_page()
        page.set_default_timeout(60000)
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        async def login(user):
            await page.goto(ORIGIN + 'login.html#key=' + credentials['secret'])
            await page.fill('#username', user)
            await page.fill('#password', credentials['password'])
            await page.click('button[type=submit]')
            await expect(page.locator('#session-user')).to_have_text(user)
            await expect(page.locator('#main .loading-state')).to_have_count(0)
        await login('wsy')
        await expect(page.locator('.admin-link')).to_be_hidden()
        await page.goto(ORIGIN + '#admin')
        await expect(page.locator('.admin-denied')).to_be_visible()
        await page.goto(ORIGIN + '#album')
        await page.locator('[data-action=new-photo]').first.click()
        photo = io.BytesIO()
        Image.new('RGB', (64, 48), (128, 160, 100)).save(photo, format='PNG')
        await page.set_input_files('#photo-files', {'name':'QA-photo.png','mimeType':'image/png','buffer':photo.getvalue()})
        await expect(page.locator('.upload-preview')).to_have_count(1)
        await page.fill('#editor-form [name=title]', 'QA照片署名')
        await page.click('#editor-form button[type=submit]')
        await expect(page.locator('#editor-dialog')).not_to_be_visible()
        assert await page.evaluate("async()=>{const s=await import('./js/store.js');return (await s.loadState()).photos.find(p=>p.title==='QA照片署名').createdBy === 'wsy';}")
        await page.goto(ORIGIN + '#moments')
        await page.locator('[data-action=new-moment]').first.click()
        await page.fill('#editor-form [name=title]', 'QA一页晚风')
        await page.fill('#editor-form [name=body]', '今天也想和你认真记录。')
        await page.click('#editor-form button[type=submit]')
        await expect(page.locator('#editor-dialog')).not_to_be_visible()
        card = page.locator('.moment-card').filter(has_text='QA一页晚风')
        await expect(card.locator('.memory-signature')).to_contain_text('wsy')
        original = await page.evaluate("""async()=>{const s=await import('./js/store.js');const state=await s.loadState();const m=state.moments.find(m=>m.title==='QA一页晚风');return {author:m.createdBy,createdAt:m.createdAt,photos:state.photos.length};}""")
        assert original['author'] == 'wsy' and original['createdAt']
        await page.click('[data-action=logout]')
        await login('admin')
        await expect(page.locator('.admin-page')).to_be_visible()
        await expect(page.locator('.admin-link')).to_be_visible()
        await page.locator('[data-action=new-moment]').first.click()
        await page.fill('#editor-form [name=title]', '管家的小纸条')
        await page.click('#editor-form button[type=submit]')
        await expect(page.locator('#editor-dialog')).not_to_be_visible()
        assert await page.evaluate("async()=>{const s=await import('./js/store.js');return (await s.loadState()).moments.find(m=>m.title==='管家的小纸条').createdBy === 'admin';}")
        # A second fixture verifies that bulk operations don't rewrite the author.
        await page.evaluate("""async()=>{const s=await import('./js/store.js');const state=await s.loadState();const source=state.moments.find(m=>m.title==='QA一页晚风');state.moments.push({...source,id:crypto.randomUUID(),title:'QA一起散步',createdBy:'wwb'});await s.saveState(state);location.reload();}""")
        await expect(page.locator('.admin-page')).to_be_visible()
        await page.fill('[name=admin-search]', 'QA')
        await page.click('[data-action=admin-select-all]')
        await expect(page.locator('.admin-batch strong')).to_have_text('已选 2 条')
        await page.select_option('[name=admin-author]', 'wsy')
        await expect(page.locator('.admin-batch strong')).to_have_text('已选 0 条')
        await expect(page.locator('.admin-record')).to_have_count(1)
        await page.select_option('[name=admin-author]', '')
        await page.click('[data-action=admin-select-all]')
        await page.click('[data-action=admin-batch-favorite]')
        await page.select_option('#admin-batch-category', '约会')
        await page.click('[data-action=admin-select-all]')
        await page.select_option('#admin-batch-category', '约会')
        await page.click('[data-action=admin-batch-category]')
        await expect(page.locator('.admin-record .category-tag')).to_have_text(['约会', '约会'])
        # Editing as admin keeps the original upload identity.
        await page.locator('.admin-record').filter(has_text='QA一页晚风').locator('[data-action=edit-moment]').click()
        await page.fill('#editor-form [name=body]', '整理过文字，仍是同一份心意。')
        await page.click('#editor-form button[type=submit]')
        await expect(page.locator('#editor-dialog')).not_to_be_visible()
        await page.click('[data-action=admin-select-all]')
        await page.click('[data-action=admin-batch-delete]')
        await page.click('#confirm-dialog [value=cancel]')
        await expect(page.locator('.admin-record')).to_have_count(2)
        await page.click('[data-action=admin-batch-delete]')
        await page.click('#confirm-dialog [value=accept]')
        await expect(page.locator('.admin-record')).to_have_count(0)
        await page.reload()
        await expect(page.locator('.admin-page')).to_be_visible()
        await page.click('[data-action=admin-undo]')
        await expect(page.locator('.admin-record').filter(has_text='QA')).to_have_count(2)
        restored = await page.evaluate("""async()=>{const s=await import('./js/store.js');const state=await s.loadState();const records=state.moments.filter(m=>m.title.startsWith('QA'));const backup=await s.exportBackup(state);const imported=await s.importBackup(new File([backup],'qa.welove'));return {records:records.map(m=>({by:m.createdBy,category:m.category,liked:m.liked})),photos:state.photos.length,backupAuthors:imported.moments.filter(m=>m.title.startsWith('QA')).map(m=>m.createdBy).sort()};}""")
        assert restored['photos'] == original['photos']
        assert sorted(m['by'] for m in restored['records']) == ['wsy', 'wwb']
        assert all(m['liked'] and m['category'] == '约会' for m in restored['records'])
        assert restored['backupAuthors'] == ['wsy', 'wwb']
        await page.screenshot(path=str(ROOT / '.qa/admin-desktop.png'))
        await page.set_viewport_size({'width':390, 'height':844})
        assert not await page.evaluate('document.documentElement.scrollWidth > innerWidth')
        await page.screenshot(path=str(ROOT / '.qa/admin-mobile.png'), full_page=True)
        assert not errors, errors
        print('PASS: author stamps, admin entry, route guard, filters, batch favorite/category, edit preservation, cancel/delete, persisted undo, album preservation, encrypted backup, mobile layout')
        await browser.close()

asyncio.run(main())
