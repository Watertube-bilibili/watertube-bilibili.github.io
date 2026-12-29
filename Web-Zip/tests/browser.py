"""Offline browser tests. pip install playwright && python -m playwright install"""
from argparse import ArgumentParser
from hashlib import sha256
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZipFile
from zlib import crc32
from playwright.sync_api import sync_playwright
import re
import shutil

ROOT = Path(__file__).resolve().parents[1]
SAMPLE = ('Web Zip 2.0 文件名与内容 🌲\n' * 390).encode('utf8')
NAME = '随身 文档 🌲.txt'
PASSWORD = '小路 夜晚!42'
FORMATS = ['zip', '7z', 'tar', 'tar.gz', 'tar.xz', 'tar.zst', 'tar.bz2', 'xz', 'bz2', 'gz', 'zst']


def wait(page, state):
    element = page.wait_for_selector(f'#{state}:visible, #alert:visible')
    assert element.get_attribute('id') == state, element.text_content()


def has(page, selector, text):
    page.locator(selector).filter(has_text=text).wait_for(state='attached')


def download(page, selector, target=None):
    with page.expect_download() as handle:
        page.click(selector)
    result = handle.value
    if target is None:
        return result.path().read_bytes()
    path = target / result.suggested_filename
    result.save_as(path)
    return path


def choose(page, files):
    with page.expect_file_chooser() as chooser:
        page.click('#empty [data-pick]')
    chooser.value.set_files(files)


def one(page, folder, path, fmt, password='', method='', level='normal'):
    choose(page, path)
    wait(page, 'selection')
    page.select_option('#format', fmt)
    if fmt != 'tar':
        page.select_option('#level', level)
    if password:
        page.check('#encrypt')
        page.fill('#password', password)
    if method:
        page.click('#advanced')
        page.select_option('#method' if fmt == '7z' else '#zip-method', method)
        page.click('#apply')
    page.click('#start')
    wait(page, 'complete')
    saved = download(page, '#download', folder)
    assert saved.name.endswith('.' + fmt)
    print(' · '.join((fmt, method or level, 'password' if password else 'plain', page.inner_text('#timing'))), saved.stat().st_size)
    if fmt == 'zip' and not password and not method:
        with ZipFile(saved) as archive:
            assert archive.testzip() is None
            assert archive.read(NAME) == SAMPLE
    page.click('#complete [data-reset]')
    page.click('#unpack')
    choose(page, saved)
    if password:
        wait(page, 'unlock')
        page.fill('#key', password + 'wrong')
        page.click('#unlock-button')
        has(page, '#alert', '密码错误')
        page.fill('#key', password)
        page.click('#unlock-button')
    wait(page, 'extracted')
    assert page.inner_text('#entries .file-name') == NAME
    assert download(page, '#save-all') == SAMPLE
    page.click('#extracted [data-reset]')
    page.click('#pack')


def layout(page):
    for w, h in [(320, 568), (360, 800), (390, 844), (430, 932), (701, 800),
                 (768, 1024), (820, 1180), (1024, 768), (1440, 900), (844, 390)]:
        page.set_viewport_size({'width': w, 'height': h})
        overflow = page.evaluate("""() => [...document.querySelectorAll(
          'html,body,.wrap,#tool,#workspace,.stage,.settings,.actions,.file-toolbar,dialog,.option-grid,nav'
        )].filter(e=>e.clientWidth && e.scrollWidth-e.clientWidth>2).map(e=>e.id||e.className||e.localName)""")
        assert not overflow, (w, h, overflow)
        star = page.locator('.star-link').evaluate("""a => {
           const letters = [...a.querySelectorAll('span span')].map(s => s.getBoundingClientRect())
           const icon = a.querySelector('svg').getBoundingClientRect()
           return [parseFloat(getComputedStyle(a).fontSize), icon.width,
                   icon.right <= letters[0].left, letters[1].top - letters[0].top]
        }""")
        assert star[0] >= (16 if w <= 700 else 20) and star[1] >= 20 and star[2], (w, star)
        assert (15 < star[3] < 38) if w <= 520 else star[3] == 0, (w, star)
    page.set_viewport_size({'width': 1366, 'height': 820})


def features(page, folder, doc):
    files = [doc]
    for n in range(6):
        temp = folder / f'报告 {n}.txt'
        temp.write_bytes(f'Report {n}'.encode())
        files.append(temp)
    choose(page, files)
    wait(page, 'selection')
    layout(page)
    page.keyboard.press('/')
    assert page.locator('#queue-search').evaluate('(element) => element === document.activeElement')
    page.fill('#queue-search', '文档')
    page.click('#queue [data-action=rename]')
    page.fill('#rename-input', '新名称 🌲.txt')
    page.click('#rename-save')
    assert doc.read_bytes() == SAMPLE
    page.fill('#queue-search', '')
    page.select_option('#queue-sort', 'size')
    page.locator('#queue .file-name').first.click()
    has(page, '#preview', 'Web Zip 2.0')
    page.click('#hash')
    has(page, '#digests', sha256(SAMPLE).hexdigest())
    has(page, '#digests', f'{crc32(SAMPLE):08X}')
    page.click('#info-box [data-close]')
    page.select_option('#format', '7z')
    page.click('#advanced')
    layout(page)
    page.select_option('#dict', '2')
    page.click('#apply')
    page.keyboard.press('Control+Enter')
    wait(page, 'complete')
    archive = download(page, '#download', folder)
    page.click('#complete [data-reset]')
    page.click('#unpack')
    page.check('#browse')
    choose(page, archive)
    wait(page, 'extracted')
    has(page, '#extract-title', '压缩包内容')
    layout(page)
    page.click('#test')
    has(page, '#save-note', '校验通过')
    page.fill('#entries-search', '新名称')
    page.check('#select-all')
    assert download(page, '#save-all') == SAMPLE
    page.click('#repack')
    wait(page, 'selection')
    assert page.locator('#queue li').count() == 1
    page.click('#selection [data-reset]')
    page.click('#unpack')
    page.click('#extracted [data-reset]')
    page.uncheck('#browse')
    page.click('#pack')
    print('preview, rename, checksums, keyboard, list, select, test and repack OK')


def volumes(page, folder):
    doc = folder / '分卷大文件.bin'
    with doc.open('wb') as stream:
        for _ in range(6):
            stream.write(bytes(range(256)) * 2048)
    choose(page, doc)
    page.select_option('#level', 'store')
    page.click('#advanced')
    page.select_option('#split', '-1')
    page.fill('#split-size', '1')
    page.click('#apply')
    page.click('#start')
    wait(page, 'complete')
    assert page.locator('.volume').count() == 4
    parts = [download(page, f'.volume:nth-child({n})', folder) for n in [2, 4, 3, 1]]
    page.click('#complete [data-reset]')
    page.click('#unpack')
    choose(page, parts[1:])
    has(page, '#alert', '分卷不完整')
    choose(page, parts)
    wait(page, 'extracted')
    assert download(page, '#save-all') == doc.read_bytes()
    page.click('#extracted [data-reset]')
    page.click('#pack')
    print('unordered .001 volumes and missing-part validation OK')


def large(page, folder):
    doc = folder / '本地 大文件.exe'
    # Repetitive test pattern for the executable filter. Never run file content.
    with doc.open('wb') as stream:
        block = (bytes(range(256)) + bytes([232, 0, 0, 0, 0])) * 4096
        for _ in range(34):
            stream.write(block)
    for fmt in ['zip', '7z']:
        choose(page, doc)
        page.select_option('#format', fmt)
        page.click('#start')
        wait(page, 'complete')
        saved = download(page, '#download', folder)
        page.click('#complete [data-reset]')
        page.click('#unpack')
        choose(page, saved)
        wait(page, 'extracted')
        assert sha256(download(page, '#save-all')).digest() == sha256(doc.read_bytes()).digest()
        page.click('#extracted [data-reset]')
        page.click('#pack')
        print('multi-block', fmt, doc.stat().st_size, saved.stat().st_size, 'OK')


def exercise(browser, source, full):
    with TemporaryDirectory(prefix='U 盘 ') as directory, TemporaryDirectory() as output:
        standalone = Path(directory) / 'Web Zip 独立版.html'
        shutil.copyfile(source, standalone)
        folder = Path(output)
        doc = folder / NAME
        doc.write_bytes(SAMPLE)
        with browser.new_context(accept_downloads=True, service_workers='block') as context:
            # WebKit's network emulation rejects even file: navigation when
            # set_offline(True). All engines explicitly block HTTP and HTTPS.
            if browser.browser_type.name != 'webkit':
                context.set_offline(True)
            context.route(re.compile('^https?://'), lambda route: route.abort())
            page = context.new_page()
            page.set_default_timeout(90000)
            requests, errors = [], []
            context.on('request', lambda r: requests.append(r.url) if r.url.startswith('http') else None)
            page.on('pageerror', lambda error: errors.append(str(error)))
            page.goto(standalone.as_uri())
            assert '离线版' in page.get_attribute('#portable', 'title')
            layout(page)
            page.click('#theme')
            assert page.locator('html').get_attribute('data-theme') == 'dark'
            page.click('#portable')
            page.click('#show-license')
            has(page, '#license-text', 'LGPL')
            page.click('#about-box [data-close]')
            page.click('#theme')
            for fmt in FORMATS if full else ['zip', '7z', 'tar.zst']:
                one(page, folder, doc, fmt)
            for fmt in ['zip', '7z']:
                one(page, folder, doc, fmt, PASSWORD)
            if full:
                for method in ['deflate64', 'bzip2', 'lzma', 'ppmd']:
                    one(page, folder, doc, 'zip', method=method)
                for method in ['lzma', 'ppmd']:
                    one(page, folder, doc, '7z', method=method)
                one(page, folder, doc, 'zip', PASSWORD, level='high')
            features(page, folder, doc)
            volumes(page, folder)
            if full:
                large(page, folder)
            assert list(Path(directory).iterdir()) == [standalone]
            assert not requests, requests
            assert not errors, errors
            print(browser.browser_type.name, browser.version, 'passed, 0 HTTP(S) requests')


if __name__ == '__main__':
    parser = ArgumentParser()
    parser.add_argument('--browser', nargs='+', default=['chromium'], choices=['chromium', 'firefox', 'webkit'])
    parser.add_argument('--html', type=Path, default=ROOT / 'Web-Zip.html')
    parser.add_argument('--full', action='store_true')
    args = parser.parse_args()
    with sync_playwright() as pw:
        for name in args.browser:
            with getattr(pw, name).launch() as instance:
                exercise(instance, args.html, args.full)
