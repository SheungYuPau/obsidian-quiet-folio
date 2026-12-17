"""Optional libarchive 3.8.11 synthetic interoperability cases.

Only read explicitly named reference files from the pinned source tree.
No test archives or external documents are bundled with the plugin.
"""
import binascii
from pathlib import Path
from struct import pack


def cases(source):
    folder = Path(source) / 'libarchive' / 'test'

    def fixture(label, kind):
        filename = f"test_read_format_{'rar5' if kind == 'rar' else '7zip'}_{label}.{kind}.uu"
        lines = (folder / filename).read_bytes().splitlines()
        if not lines[0].startswith(b'begin ') or lines[-1] != b'end':
            raise ValueError(filename)
        return b''.join(binascii.a2b_uu(line) for line in lines[1:-1] if line)

    # Regenerate known contents from the numeric test pattern in
    # libarchive/test/test_read_format_rar5.c. Compare every word in the UI output.
    for label, count, length in [('compressed', 1, 1200), ('multiple_files', 4, 4096),
                                 ('multiple_files_solid', 4, 4096)]:
        expected = {}
        for index in range(1, count + 1):
            bias = index if count > 1 else 0
            name = f'test{bias}.bin' if bias else 'test.bin'
            expected[name] = b''.join(
                pack('<I', max(0, (i - 1) * (i - 2) - 1 + bias))
                for i in range(1, length // 4 + 1)
            )
        yield label + '.rar', fixture(label, 'rar'), expected

    # Four short lines in progressively longer files, supplied by
    # libarchive/test/test_read_format_7zip.c as multi-file reference data.
    for label in ('copy_2', 'lzma1_2', 'lzma1_lzma2'):
        expected = {}
        for prefix in (['', 'z'] if label == 'lzma1_lzma2' else ['']):
            for count in range(1, 5):
                name = ('dir1/' if count == 1 else '') + prefix + 'file' + str(count)
                expected[name] = b''.join(bytes([97 + i]) * 12 + b'\n' for i in range(count))
        yield label + '.7z', fixture(label, '7z'), expected

    for kind, labels in [('rar', ['encrypted', 'encrypted_filenames']),
                         ('7z', ['encryption', 'encryption_header', 'encryption_partially'])]:
        for label in labels:
            yield label + '.' + kind, fixture(label, kind), None
