"""Generate the deterministic JSONL benchmark or assemble the public file set locally.

Requires a new output directory. Copies regular files only. Nothing is executed or
downloaded. Use --homepage with the checkout specified in docs/benchmarks.md.
"""
from argparse import ArgumentParser
from pathlib import Path
import random
from shutil import copyfile, copyfileobj
from zipfile import ZipFile


def logs(folder):
    folder.mkdir()
    rng = random.Random(192)
    with (folder / 'events.jsonl').open('w', encoding='utf-8', newline='\n') as out:
        for i in range(125000):
            row = (i, rng.choice(['news', 'course', 'image', 'tool', 'video']),
                   rng.randint(1, 5000), rng.randint(1, 1_000_000), rng.randint(1, 300),
                   rng.choice([200, 200, 200, 304]), rng.choice(['pages', 'public', 'posts']),
                   rng.randint(1, 50), rng.randrange(90000))
            out.write(('{"id":%s,"category":"%s","article":%s,"user":%s,"elapsed":%s,'
                       '"status":%s,"url":"/static/%s-%s.js","sent_bytes":%d}\n') % row)


def mixed(parent, checkout):
    blend = parent / 'blend'
    blend.mkdir()
    for key, pattern in [('photos', 'liquid-lab/assets/*.jpg'), ('photos', 'assets/*.webp'),
                         ('video', 'videos/roadster/roadster-assembly.mp4')]:
        dest = parent / key
        dest.mkdir(exist_ok=True)
        for path in checkout.glob(pattern):
            copyfile(path, dest / path.name)
            copyfile(path, blend / path.name)
    with ZipFile(checkout / 'ridgebound/downloads/Ridgebound-Windows-x64.zip') as archive:
        entries = [f for f in archive.infolist() if not f.is_dir()]
        if len(entries) != 14 or sum(f.file_size for f in entries) != 105136512:
            raise ValueError('Use the homepage revision specified in docs/benchmarks.md')
        for entry in entries:
            name = Path(entry.filename).name
            if not name or name in ('.', '..') or '\\' in name or ':' in name:
                raise ValueError('Unexpected filename')
            with archive.open(entry) as src, (blend / name).open('xb') as target:
                copyfileobj(src, target)
    if len(list(blend.iterdir())) != 31 or sum(p.stat().st_size for p in blend.iterdir()) != 143948520:
        raise ValueError('Unexpected input sample version')


if __name__ == '__main__':
    parser = ArgumentParser(description=__doc__)
    parser.add_argument('output', type=Path)
    parser.add_argument('--homepage', type=Path)
    args = parser.parse_args()
    args.output.mkdir()
    logs(args.output / 'logs')
    if args.homepage:
        mixed(args.output, args.homepage)
    for item in sorted(args.output.iterdir()):
        print(item.name, len(list(item.iterdir())), sum(p.stat().st_size for p in item.iterdir()))
