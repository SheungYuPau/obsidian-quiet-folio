"""Generate a small, deterministic ZIP of synthetic files for offline native checks."""
import argparse
import hashlib
import io
from pathlib import Path
import zipfile

MiB = 1024**2
sizes = {
    '01-below.txt': MiB - 1,
    '02-edit.txt': MiB + 1,
    '03-read.txt': 2 * MiB + 1,
    '04-journey.txt': 5 * MiB + 13,
    '05-article.html': MiB - 1,
    '06-source.html': MiB + 1,
}


def fixture(name):
    html = name.endswith('.html')
    start = '简阅 · 离线验收样本\r\n第一行的天气是雨。🌊\r\n\r\n'
    end = '\r\n末尾标记 END-完'
    if html:
        start = '<!doctype html><html><head><meta charset="utf-8"><title>Sample</title></head>' \
                '<body><h1>离线游记</h1><p>清晨的河岸</p><pre>'
        end += '</pre></body></html>'
    if name == '03-read.txt':
        start = 'English sample for read-only paging.\r\n'
    tail = end.encode()
    data = bytearray(start.encode())
    remaining = sizes[name] - len(tail)
    places = ['河湾', '山路', '渡口', '石桥', '竹林', '水塘', '小溪']
    notes = ['远处有船经过', '岸边的草上还有露水', '石阶上留着一片叶子',
             '波纹在阳光下闪动', '树梢的风渐渐停了', '有人沿着小径散步']
    for index in range(1, sizes[name]):
        if name == '03-read.txt':
            line = f'{index:06d}  A walk along the river. The sky is clear.\r\n'
        else:
            line = f'{index:06d}  {places[index % len(places)]}  {notes[index % len(notes)]}。\r\n'
        piece = line.encode()
        if len(data) + len(piece) > remaining:
            break
        data.extend(piece)
    data.extend(b' ' * (remaining-len(data)))
    data.extend(tail)
    assert len(data) == sizes[name] and 'END-完' in data[-80:].decode(errors='ignore')
    data.decode('utf-8', errors='strict')
    return bytes(data)


def samples():
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, 'w', compression=zipfile.ZIP_DEFLATED, compresslevel=9) as z:
        for name in sizes:
            info = zipfile.ZipInfo(name, (2026, 1, 1, 0, 0, 0))
            info.external_attr = 0o100644 << 16
            z.writestr(info, fixture(name), compress_type=zipfile.ZIP_DEFLATED, compresslevel=9)
    with zipfile.ZipFile(buffer) as z:
        assert z.testzip() is None and z.namelist() == list(sizes)
        for info in z.infolist():
            assert info.file_size <= info.compress_size * 300
            assert z.read(info.filename) == fixture(info.filename)
    return buffer.getvalue()


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('path', type=Path, help='New ZIP to create. Existing files are never overwritten.')
    output = parser.parse_args().path
    if output.suffix.lower() != '.zip':
        parser.error('Choose a new .zip file.')
    output.parent.mkdir(parents=True, exist_ok=True)
    contents = samples()
    with output.open('xb') as stream:
        stream.write(contents)
    print(hashlib.sha256(contents).hexdigest(), output.name)
    for filename, size in sizes.items():
        print(hashlib.sha256(fixture(filename)).hexdigest(), filename, size)
