"""Compare the portable browser UI to a local 7-Zip binary on a flat test directory.

Python 3.11+, Playwright Chromium and a desktop 7zz are required.
Run as a normal user. Input files are read only. Archives and extracted files
stay in temporary directories. JSON lines go to stdout, timings are seconds.
"""
from argparse import ArgumentParser
import hashlib
import json
from pathlib import Path
from shutil import copyfile, which
from subprocess import run
import sys
from tempfile import TemporaryDirectory
from time import perf_counter

from playwright.sync_api import sync_playwright
from browser import ROOT

CASES = {
    'standard': ('7z', 'normal', 3, 0),
    'high': ('7z', 'high', 5, 0),
    'zip': ('zip', 'normal', 5, 0),
    'same': ('7z', 'high', 5, 32),
    'single': ('7z', 'high', 5, 8),
}


def hashes(folder):
    result = {}
    for entry in sorted(folder.iterdir()):
        if entry.is_symlink() or not entry.is_file():
            raise ValueError('Use a flat directory of regular files')
        with entry.open('rb') as src:
            result[entry.name] = hashlib.file_digest(src, 'sha256').hexdigest()
    return result


def native(cli, folder, target, case):
    fmt, _, level, dictionary = CASES[case]
    options = ['a', '-t' + fmt, '-mx' + str(level), '-bd']
    if dictionary:
        options += ['-mmt=1', f'-m0=LZMA2:d={dictionary}m', '-ms=on', '-mqs=on']
    if case == 'single':
        options.append('-mf=off')
    start = perf_counter()
    run([cli, *options, target, '.'], cwd=folder, check=True, capture_output=True)
    elapsed = perf_counter() - start
    return elapsed, elapsed


def web(page, folder, target, case):
    fmt, level, _, dictionary = CASES[case]
    page.set_input_files('#file-picker', sorted(folder.iterdir()))
    page.wait_for_selector('#selection')
    page.select_option('#format', fmt)
    page.select_option('#level', level)
    if dictionary:
        page.click('#advanced')
        page.select_option('#dict', str(dictionary))
        page.uncheck('#parallel')
        page.click('#apply')
    start = perf_counter()
    ms = page.evaluate("""() => new Promise((resolve, reject) => {
      const get = id => document.getElementById(id)
      const now = performance.now()
      const watcher = new MutationObserver(() => {
        if (!get('complete').hidden) {
          watcher.disconnect()
          resolve(performance.now() - now)
        } else if (!get('alert').hidden) {
          watcher.disconnect()
          reject(new Error(get('alert').textContent))
        }
      })
      watcher.observe(get('workspace'), {attributes: true, subtree: true})
      get('start').click()
    })""")
    with page.expect_download() as event:
        page.evaluate("document.getElementById('download').click()")
    path = event.value.path()
    elapsed = perf_counter() - start
    copyfile(path, target)
    event.value.delete()
    page.click('#complete [data-reset]')
    return ms / 1000, elapsed


def verify(cli, target, expected, extract):
    run([cli, 't', '-bd', target], check=True, capture_output=True)
    if extract:
        with TemporaryDirectory() as dest:
            run([cli, 'x', '-bd', '-y', '-o' + dest, target], check=True, capture_output=True)
            if hashes(Path(dest)) != expected:
                raise ValueError('Round-trip file hashes differ')


def measure(args, page, cli, work, requests):
    folder = args.directory.resolve()
    expected = hashes(folder)
    original = sum(f.stat().st_size for f in folder.iterdir())
    if not original or original > 1024**3 or len(expected) > 5000:
        raise ValueError('Use 1–5000 files totaling 1 byte to 1 GiB')
    for case in args.cases:
        target = work / ('bench.' + CASES[case][0])
        for i in range(args.runs):
            for engine in (['Web', 'Native'] if i % 2 == 0 else ['Native', 'Web']):
                if engine == 'Native':
                    seconds, written = native(cli, folder, target, case)
                else:
                    seconds, written = web(page, folder, target, case)
                size = target.stat().st_size
                verify(cli, target, expected, i == 0)
                if requests:
                    raise RuntimeError('Unexpected network access')
                row = dict(name=folder.name, case=case, run=i + 1, engine=engine,
                           count=len(expected), original=original, size=size,
                           seconds=round(seconds, 4), written=round(written, 4),
                           saved=round((1 - size / original) * 100, 4), tested=True, hashes=i == 0)
                if case == 'single' and len(expected) == 1:
                    with target.open('rb') as src:
                        header = src.read(32)
                        length = int.from_bytes(header[12:20], 'little')
                        row['stream_bytes'] = length
                        row['stream_sha256'] = hashlib.sha256(src.read(length)).hexdigest()
                print(json.dumps(row, ensure_ascii=False), flush=True)
                target.unlink()


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument('directory', type=Path)
    parser.add_argument('--seven', default='7zz', help='Path to a trusted copy of the desktop 7-Zip CLI')
    parser.add_argument('--runs', type=int, default=3)
    parser.add_argument('--cases', nargs='+', choices=CASES, default=['standard', 'high', 'zip'])
    args = parser.parse_args()
    executable = which(args.seven)
    if not executable or args.runs < 1:
        parser.error('Set --seven to the 7-Zip executable and --runs to a positive integer')
    cli = str(Path(executable).resolve())
    with TemporaryDirectory() as dest, sync_playwright() as pw, pw.chromium.launch() as browser:
        work = Path(dest)
        html = work / 'Web Zip 便携版.html'
        copyfile(ROOT / 'Web-Zip.html', html)
        requests = []
        with browser.new_context(offline=True, accept_downloads=True) as context:
            context.on('request', lambda r: requests.append(r.url) if r.url.startswith('http') else None)
            page = context.new_page()
            page.set_default_timeout(360000)
            page.goto(html.as_uri())
            print('Chromium', browser.version, 'cores', page.evaluate('navigator.hardwareConcurrency'),
                  'HTML bytes', html.stat().st_size, file=sys.stderr)
            measure(args, page, cli, work, requests)


if __name__ == '__main__':
    main()
