"""Verify the real promotion clip through the website and a disconnected copy.

Run with a Playwright browser supporting H.264, VP9 and Opus, ffprobe and ffmpeg installed. The local HTTP server
binds to loopback, uses an ephemeral port and is shut down at the end.
"""
from argparse import ArgumentParser
from contextlib import contextmanager
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import re
import shutil
from subprocess import check_output, run
from tempfile import TemporaryDirectory
from threading import Thread

from playwright.sync_api import sync_playwright
from browser import ROOT, choose, download, layout, wait


class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


@contextmanager
def serve():
    with ThreadingHTTPServer(('127.0.0.1', 0), partial(Quiet, directory=str(ROOT))) as server:
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            yield f'http://127.0.0.1:{server.server_port}/'
        finally:
            server.shutdown()
            thread.join()


def loaded(page, selector):
    page.wait_for_function("""selector => {
      const player = document.querySelector(selector)
      return player.hidden || (player.readyState && player.videoWidth > 0)
    }""", arg=selector, timeout=15000)
    assert page.is_visible(selector), selector


def probe(path, video, sound, width, height, fps):
    data = json.loads(check_output(['ffprobe', '-v', 'error', '-show_streams',
                                    '-show_format', '-of', 'json', path]))
    streams = {s['codec_type']: s for s in data['streams']}
    v = streams['video']
    assert v['codec_name'] == video and (v['width'], v['height']) == (width, height), v
    assert streams['audio']['codec_name'] == sound, streams['audio']
    assert abs(float(data['format']['duration']) - 40) < .15, data['format']
    num, den = map(int, v['avg_frame_rate'].split('/'))
    assert abs(num / den - fps) < .1, (num, den)
    decoded = run(['ffmpeg', '-v', 'error', '-xerror', '-i', path, '-map', '0', '-f', 'null', '-'],
                  check=True, capture_output=True)
    assert not decoded.stderr, decoded.stderr[:500]


def exercise(browser, url, folder, portable):
    demo = ROOT / 'media/web-zip.mp4'
    with browser.new_context(accept_downloads=True, service_workers='block') as context:
        if portable:
            if browser.browser_type.name != 'webkit':
                context.set_offline(True)
            context.route(re.compile('^https?://'), lambda route: route.abort())
        requests, errors = [], []
        context.on('request', lambda r: requests.append(r.url) if r.url.startswith('http') else None)
        page = context.new_page()
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.set_default_timeout(240000)
        page.goto(url)
        page.click('#video')
        layout(page)
        assert not any('.mp4' in r for r in requests)
        if portable:
            assert not requests, requests
            assert page.is_hidden('#video-demo')
            choose(page, demo)
        else:
            requests.clear()
            page.click('#video-demo')
        wait(page, 'video-options')
        loaded(page, '#original')
        assert '00:40' in page.inner_text('#video-description')
        layout(page)
        assert page.is_enabled('#transcode'), page.inner_text('#video-note')
        page.click('#transcode')
        page.wait_for_selector('#progress[value]:not([value="0"])')
        page.keyboard.press('Escape')
        wait(page, 'video-options')
        assert page.is_enabled('#transcode')
        if portable:
            page.select_option('#video-resolution', '480')
            page.select_option('#video-fps', '24')
            page.wait_for_selector('#video-codec:enabled')
            page.select_option('#video-codec', 'vp9')
            page.select_option('#video-quality', 'custom')
            page.fill('#video-rate', '0')
            assert page.is_disabled('#transcode')
            page.fill('#video-rate', '600')
            assert 'OPUS' in page.inner_text('#video-note')
        else:
            page.select_option('#video-codec', 'avc')
            assert '保留原音轨' in page.inner_text('#video-note')
        print('Offline' if portable else 'Hosted', page.inner_text('#video-estimate'), flush=True)
        page.keyboard.press('Control+Enter')
        wait(page, 'video-result')
        print(page.inner_text('#video-change'), page.inner_text('#video-saved'), flush=True)
        loaded(page, '#converted')
        layout(page)
        result = download(page, '#video-save', folder)
        assert 0 < result.stat().st_size < demo.stat().st_size
        print('bytes', demo.stat().st_size, result.stat().st_size, flush=True)
        page.click('#video-adjust')
        wait(page, 'video-options')
        assert not page.get_attribute('#converted', 'src')
        page.click('#video-options [data-reset]')
        assert not page.get_attribute('#original', 'src')
        assert not errors, errors
        assert requests == ([] if portable else [url + 'media/web-zip.mp4']), requests
        if portable:
            probe(result, 'vp9', 'opus', 854, 480, 24)
        else:
            probe(result, 'h264', 'aac', 1280, 720, 30)
        print('Video + audio decode, cancel, layout and network checks passed', flush=True)


if __name__ == '__main__':
    parser = ArgumentParser(description=__doc__)
    parser.add_argument('--browser', nargs='+', default=['chromium'], choices=['chromium', 'firefox', 'webkit'])
    args = parser.parse_args()
    with TemporaryDirectory() as location, TemporaryDirectory() as work, serve() as hosted:
        offline = Path(location) / 'Web Zip.html'
        shutil.copyfile(ROOT / 'Web-Zip.html', offline)
        with sync_playwright() as pw:
            for name in args.browser:
                with getattr(pw, name).launch() as browser:
                    print(name, browser.version)
                    exercise(browser, hosted, Path(work), False)
                    exercise(browser, offline.as_uri(), Path(work), True)
