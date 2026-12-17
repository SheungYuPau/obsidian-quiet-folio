"""Check a release with a parser independent of the runtime and packaging script."""
from pathlib import Path
import hashlib
import json
import sys
import zipfile

target, plugin_id, *members=sys.argv[1:]
with zipfile.ZipFile(target) as archive:
    names=[plugin_id+'/'+m for m in members]
    if archive.namelist()!=names or archive.testzip() is not None:
        raise SystemExit('Unexpected paths, order, duplicate or CRC failure')
    for name in names:
        entry=archive.getinfo(name)
        if entry.file_size>5*1024*1024 or entry.flag_bits!=2048 or entry.external_attr>>16!=0o100644:
            raise SystemExit('Unexpected ZIP member flags or size')
        data=archive.read(name)
        if data!=(Path('dist')/name).read_bytes():
            raise SystemExit('Archive does not match the build')
        print(hashlib.sha256(data).hexdigest(),name)
    manifest=json.loads(archive.read(plugin_id+'/manifest.json'))
    if manifest['id']!=plugin_id or manifest['isDesktopOnly']:
        raise SystemExit('Wrong plugin ID or incompatible mobile manifest')
