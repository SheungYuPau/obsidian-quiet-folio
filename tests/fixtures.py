"""Generate a small, fully synthetic test corpus. No downloaded documents or user data."""
from pathlib import Path
from struct import pack, unpack_from, pack_into
import gzip
import io
import lzma
import sys
import tarfile
import zipfile
import zlib


def u32(n):
    return pack('<I',n)


def checksum(data):
    return zlib.crc32(data) & 0xffffffff


def vint(n):
    if n < 128:
        return bytes([n])
    return bytes([128 | (n & 127)]) + vint(n >> 7)


def rar4():
    def header(block):
        return pack('<H',checksum(block) & 0xffff) + block
    result = b'Rar!\x1a\x07\0' + header(pack('<BHHHI',0x73,0,13,0,0))
    for name, data in [(b'letters/a.txt', b'alpha\n'), (b'b.txt',b'beta\n')]:
        h = pack('<BHHIIBIIBBHI',0x74,0x8000,32+len(name),len(data),len(data),3,
                 checksum(data),0,20,0x30,len(name),0o100644)
        result += header(h+name) + data
    return result + header(pack('<BHH',0x7b,0x4000,7))


def rar5(volume=False):
    def header(body):
        data = vint(len(body)) + body
        return u32(checksum(data)) + data
    result = b'Rar!\x1a\x07\x01\0' + header(bytes([1,0,int(volume)]))
    for name, data in [('短信/你好.txt'.encode(), '离线文本\n'.encode()), (b'b.txt',b'beta\n')]:
        h = b'\x02\x02' + vint(len(data)) + b'\x04' + vint(len(data)) + vint(0o100644)
        result += header(h + u32(checksum(data)) + b'\0\x01' + vint(len(name)) + name) + data
    return result + header(b'\x05\0\0')


def seven(name='文档/雨天.txt'):
    # One LZMA2 stream, 1 MiB dictionary and an uncompressed 7z index.
    data = 'Cloud archive\n'.encode()*5
    encoded = lzma.compress(data, format=lzma.FORMAT_RAW,
                            filters=[{'id':lzma.FILTER_LZMA2,'dict_size':2**20}])
    assert max(len(data), len(encoded)) < 128
    idx = b'\x01\x04\x06\0\x01\x09' + vint(len(encoded)) + b'\0'
    idx += b'\x07\x0b\x01\0\x01\x21\x21\x01\x10\x0c' + vint(len(data))
    idx += b'\x0a\x01' + u32(checksum(data)) + b'\0\x08\0\0'
    filename = b'\0' + name.encode('utf-16le') + b'\0\0'
    idx += b'\x05\x01\x11' + vint(len(filename)) + filename + b'\0\0'
    start = pack('<QQI',len(encoded),len(idx),checksum(idx))
    return b"7z\xbc\xaf'\x1c\0\x04" + u32(checksum(start)) + start + encoded + idx


def png():
    def chunk(key,data):
        return pack('>I',len(data)) + key + data + pack('>I',checksum(key+data))
    w,h=420,132
    rows=[]
    for y in range(h):
        row=bytearray([0])
        for x in range(w):
            c=(32,93,98) if y>95-(x%180)*0.2 else (93,145,138) if y>56+abs(x-140)*0.18 else (243,211,143) if (x-320)**2+(y-38)**2<19**2 else (222,238,235)
            row.extend(c)
        rows.append(row)
    return b'\x89PNG\r\n\x1a\n'+chunk(b'IHDR',pack('>IIBBBBB',w,h,8,2,0,0,0))+chunk(b'IDAT',zlib.compress(b''.join(rows)))+chunk(b'IEND',b'')


def zipped(items, streaming=False):
    class Stream(io.BytesIO):
        def seek(self,*a):
            raise io.UnsupportedOperation()
    target=Stream() if streaming else io.BytesIO()
    with zipfile.ZipFile(target, 'w') as z:
        z.comment=b'local sample'
        for name,data in items:
            member=zipfile.ZipInfo(name,date_time=(2025,1,1,0,0,0))
            member.external_attr=(0o40755<<16|16) if name.endswith('/') else 0o100644<<16
            z.writestr(member,data,compress_type=zipfile.ZIP_STORED if name.endswith('/') or name.endswith('.bin') else zipfile.ZIP_DEFLATED)
    return target.getvalue()


def docx(extra='', settings='', streaming=False, signed=False):
    x='http://schemas.openxmlformats.org/wordprocessingml/2006/main'
    rel='http://schemas.openxmlformats.org/package/2006/relationships'
    types='http://schemas.openxmlformats.org/package/2006/content-types'
    ns='http://schemas.openxmlformats.org/officeDocument/2006/relationships'
    xdecl='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n'
    xml=(xdecl+f'<w:document xmlns:w="{x}" xmlns:r="{ns}"><w:body>'
        '<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>湖边手记</w:t></w:r></w:p>\r\n'
        '<w:p><w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve">雨 &amp; 风 🌱</w:t></w:r></w:p>'
        '<w:p><w:r><w:t>混合</w:t></w:r><w:r><w:rPr><w:i/></w:rPr><w:t>格式</w:t></w:r></w:p>'
        '<w:p><w:hyperlink r:id="r2"><w:r><w:t>静态链接</w:t></w:r></w:hyperlink></w:p>'
        '<w:tbl><w:tblPr/><w:tblGrid><w:gridCol w:w="1000"/></w:tblGrid><w:tr><w:tc><w:p><w:r><w:t>表格</w:t></w:r></w:p></w:tc></w:tr></w:tbl>'
        '<w:p><w:r><w:t>末行原文</w:t></w:r></w:p>'+extra+'<w:sectPr/></w:body></w:document>')
    ct=(f'<Types xmlns="{types}"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
        '<Default Extension="png" ContentType="image/png"/><Default Extension="xml" ContentType="application/xml"/>'
        '<Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/>'
        '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')
    parts=[('[Content_Types].xml',ct),('_rels/.rels',f'<Relationships xmlns="{rel}"><Relationship Id="r1" Type="{ns}/officeDocument" Target="word/document.xml"/></Relationships>'),
           ('word/document.xml',b'\xef\xbb\xbf'+xml.encode()),('word/media/shore.png',png()),
           ('word/_rels/document.xml.rels',f'<Relationships xmlns="{rel}"><Relationship Id="r1" Type="{ns}/image" Target="media/shore.png"/><Relationship Id="r2" Type="{ns}/hyperlink" Target="https://example.invalid/" TargetMode="External"/></Relationships>'),
           ('word/settings.xml',f'<w:settings xmlns:w="{x}">{settings}</w:settings>')]
    if signed:
        parts.append(('_xmlsignatures/sig1.xml','<signature/>'))
    return zipped(parts,streaming)


def tape(link=False,pax=False):
    stream=io.BytesIO()
    with tarfile.open(mode='w',fileobj=stream,format=tarfile.PAX_FORMAT if pax else tarfile.USTAR_FORMAT) as tar:
        for name,value in [('logs/log.txt',b'day\n'),('晴天.txt','温度 15'.encode())]:
            f=tarfile.TarInfo(name)
            f.size=len(value)
            tar.addfile(f,io.BytesIO(value))
        if link:
            f=tarfile.TarInfo('pointer')
            f.type=tarfile.SYMTYPE
            f.linkname='logs/log.txt'
            tar.addfile(f)
    return stream.getvalue()


def generate(directory):
    directory.mkdir(parents=True,exist_ok=True)
    def put(name,value):
        (directory/name).write_bytes(value if isinstance(value,(bytes,bytearray)) else value.encode())
    put('coast.png',png())
    put('walk.html',"""<!doctype html><html><head><meta charset="utf-8"><title>湖畔散步</title>
    <style>body {display:none} p{background:url(https://example.invalid/track)}</style></head>
    <body onload="window.pageRan=true"><article><h1>清晨的湖岸</h1><p>雨停了，石阶上留下几片湿叶。</p>
    <figure><img src="./coast.png" alt="湖岸插图"><figcaption>从北岸向东看</figcaption></figure>
    <h2>观察记录</h2><blockquote>风从水面吹过，芦苇轻轻晃动。</blockquote>
    <table><tr><th>时间</th><th>天气</th></tr><tr><td>07:15</td><td>多云</td></tr></table>
    <script>window.pageRan=true</script><a href="https://example.invalid/">相关阅读</a>
    <img src="https://example.invalid/collect" onerror="window.pageRan=true" alt="远程图">
    <svg><script>window.pageRan=true</script></svg><iframe src="https://example.invalid/"></iframe>
    <form><input name="sample"></form></article></body></html>""")
    put('coast.docx',docx())
    put('stream.docx',docx(streaming=True))
    put('protected.docx',docx(settings='<w:documentProtection w:enforcement="1"/>'))
    put('signature.docx',docx(signed=True))
    put('fields.docx',docx(extra='<w:p><w:r><w:fldChar w:fldCharType="begin"/></w:r></w:p>'))
    put('rows.txt',b'\xef\xbb\xbf'+'你好\r\n世界\r\n'.encode())
    put('daily.log','line 1\nline 2\n')
    put('novel.xyznote','未注册的文本\n')
    put('unknown.bintext',b'\0\x01\x02bin')
    put('settings.yaml','原样: "是"  # 备注\r\n')
    put('config.json','{ "id": 12345678901234567890, "status": "ok" }\n')
    put('gbk.txt','保留旧编码'.encode('gbk'))
    put('utf16.txt',b'\xff\xfe'+'路过\r\n'.encode('utf-16le'))
    put('release.sha256','0'*64+'  example.zip\r\n'+'f'*64+' *second.bin\r\n')
    put('release.sha256sum','a'*64+'  demo.txt\n')
    put('native.md','# 普通笔记\n')
    items=[('资料/',b''),('资料/观测.txt','湖边\n'),('资料/读数.csv','时间,温度\n07:15,15\n'),('raw.bin',bytes(range(256))),('保留空目录/',b'')]
    put('travel.zip',zipped(items))
    put('stream.zip',zipped(items,True))
    for label, names in [('up',['data/../outside.txt']),('absolute',['/absolute.txt']),('config',['.obsidian/app.json']),('case',['A/x','a/y']),('overlap',['A','A/z']),('windows',['CON.txt']),('hidden',['a/.b']),('slash',['a\\b.txt'])]:
        put(label+'.zip',zipped([(name,b'x') for name in names]))
    clean=zipped([('x.bin',b'one')])
    central=clean.index(b'PK\x01\x02')
    for label,offset,local,value,fmt in [('link',38,None,0o120777<<16,'<I'),('encrypted',8,6,1,'<H'),('method',10,8,99,'<H'),('wrongSize',24,22,100,'<I')]:
        changed=bytearray(clean)
        pack_into(fmt,changed,central+offset,value)
        if local is not None:
            pack_into(fmt,changed,local,value)
        put(label+'.zip',changed)
    put('crc.zip',clean.replace(b'one',b'two'))
    put('empty.zip',zipped([]))
    put('ratio.zip',zipped([('repeated.txt',b'Y'*500000)]))
    put('tooMany.zip',zipped([(str(i)+'.txt',b'') for i in range(513)]))
    put('day.tar',tape())
    put('day-pax.tar',tape(pax=True))
    put('link.tar',tape(link=True))
    put('day.tar.gz',gzip.compress(tape(),mtime=0))
    put('day.tgz',gzip.compress(tape(pax=True),mtime=0))
    put('single.txt.gz',gzip.compress(b'one\n',mtime=0))
    put('alpha.rar',rar4())
    put('bravo.rar',rar5())
    put('volume.rar',rar5(True))
    put('china.7z',seven())
    put('up.7z',seven('../not-allowed.txt'))


if __name__=='__main__':
    generate(Path(sys.argv[1]))
