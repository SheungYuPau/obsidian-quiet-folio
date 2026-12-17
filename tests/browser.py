"""Optional offline Chromium UI exercise, using the packaged entry and an API test double.
Run from project root with Python 3.10+ and Playwright already installed.
"""
import argparse
import base64
import hashlib
import io
import json
import subprocess
import zipfile
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

cli=argparse.ArgumentParser()
cli.add_argument('--chrome')
cli.add_argument('--installed',default='dist/quiet-folio')
cli.add_argument('--out',default='.test/browser')
cli.add_argument('--libarchive',help='Optional extracted, pinned libarchive source directory')
args=cli.parse_args()
out=Path(args.out)
subprocess.run(['node','scripts/browser-harness.mjs',str(out),args.installed],check=True)
sources=json.loads((out/'fixtures.json').read_text())
payload=bytes(range(251))*(8*1024*1024//251)
stream=io.BytesIO()
with zipfile.ZipFile(stream,'w',compression=zipfile.ZIP_DEFLATED) as archive:
    archive.writestr('readings.raw',payload)
sources['large.zip']=base64.b64encode(stream.getvalue()).decode()
results={'scope':'Chromium + synthetic API double. Not an Obsidian, Android or Windows client.',
         'bundle_sha256':hashlib.sha256((out/'main.js').read_bytes()).hexdigest(),
         'checks':[],'network':[],'errors':[],'screenshots':[]}


def ok(name,**detail):
    results['checks'].append(dict(check=name,**detail))
    print('PASS',name,detail,flush=True)


def init(p):
    p.on('request',lambda req:results['network'].append(req.url) if req.url.startswith(('http:','https:','ws:','wss:')) else None)
    p.on('websocket',lambda ws:results['network'].append(ws.url))
    p.on('pageerror',lambda e:results['errors'].append(str(e)))
    p.set_default_timeout(8000)
    p.set_content(Path('tests/browser.html').read_text())
    p.add_style_tag(content=(out/'styles.css').read_text())
    p.add_script_tag(content=(out/'host.js').read_text())
    p.evaluate("""files=>{
      window.h=QFTest.host(document,Object.fromEntries(Object.entries(files).map(([k,v])=>[k,Uint8Array.from(atob(v),c=>c.charCodeAt(0))])),undefined,['md','png','pdf']);
      window.qfModule={exports:{}};
      window.require=(key)=>{if (key==='obsidian')return h.api;throw Error(key);};
    }""",sources)
    p.add_script_tag(content='(function(module,exports,require){\n'+(out/'main.js').read_text()+'\n})(qfModule,qfModule.exports,window.require);')
    p.evaluate('()=>{h.mount(qfModule.exports.default ?? qfModule.exports)}')


def open_doc(p,name):
    p.evaluate("""async name=>{
      h.workspace.detachLeavesOfType('quiet-folio-view');
      document.getElementById('filename').textContent=name;
      if (h.registry.get(name.split('.').pop())==='quiet-folio-view') await h.direct(name);
      else await h.choose(name);
    }""",name)
    p.locator('.qf-heading strong').wait_for()


def press(p,label):
    p.get_by_role('button',name=label,exact=True).tap()


def screen(p,name):
    p.screenshot(path=str(out/(name+'.png')),animations='disabled')
    results['screenshots'].append(name+'.png')


def status(p,key):
    expect(p.locator('.qf-status')).to_contain_text(key)


def layout(p):
    return p.evaluate("""()=>{
      const main=document.querySelector('.qf-main'), root=document.querySelector('.qf-root');
      const buttons=Array.from(root.querySelectorAll('button'));
      return {width:innerWidth,height:innerHeight,mainHeight:main.clientHeight,
        pageOverflow:document.body.scrollWidth>innerWidth || root.scrollWidth>root.clientWidth+1,
        touch:matchMedia('(pointer:coarse)').matches,
        shortestButton:Math.min(...buttons.map(b=>b.getBoundingClientRect().height)),
        clipped:buttons.filter(b=>b.getBoundingClientRect().right>innerWidth+1).map(b=>b.innerText)};
    }""")


def inspect(p,title):
    d=layout(p)
    assert d['mainHeight']>55 and not d['pageOverflow'] and not d['clipped'] and d['shortestButton']>=44,d
    ok(title,**d)


with sync_playwright() as pw:
    opts={'headless':True,'args':['--host-resolver-rules=MAP * ~NOTFOUND','--disable-background-networking']}
    if args.chrome:
        opts['executable_path']=str(Path(args.chrome).resolve())
    browser=pw.chromium.launch(**opts)
    results['chromium']=browser.version
    context=browser.new_context(viewport={'width':1100,'height':760},device_scale_factor=1,has_touch=True,is_mobile=True,offline=True,locale='zh-CN')
    p=context.new_page()
    init(p)
    open_doc(p,'walk.html')
    p.wait_for_function("()=>document.querySelector('.qf-article img')?.naturalWidth===420")
    assert p.locator('.qf-article img').count()==1
    assert not p.locator('.qf-article script, .qf-article iframe, .qf-article form, .qf-article a, .qf-article [onerror]').count()
    assert not p.evaluate('()=>window.pageRan||h.writes.length')
    inspect(p,'HTML local image displayed, active content omitted')
    screen(p,'html-tablet')
    press(p,'查看源码')
    expect(p.locator('.qf-raw')).to_contain_text('window.pageRan')
    press(p,'编辑源码')
    editor=p.locator('.qf-editor')
    editor.fill(editor.input_value().replace('清晨的湖岸','黄昏的湖岸'))
    press(p,'保存并备份')
    status(p,'已保存')
    expect(p.locator('.qf-article h1')).to_have_text('黄昏的湖岸')
    ok('HTML source save and preview')
    open_doc(p,'coast.docx')
    press(p,'编辑段落')
    assert p.locator('.qf-row button').count()==3
    p.get_by_role('button',name='修改第 2 段').tap()
    p.locator('.qf-editor').fill('湖风 & 暖阳')
    p.locator('.qf-original summary').tap()
    screen(p,'docx-edit')
    press(p,'另存 DOCX 副本')
    status(p,'已另存')
    open_doc(p,'coast - 副本.docx')
    expect(p.locator('.qf-docx')).to_contain_text('湖风 & 暖阳')
    open_doc(p,'coast.docx')
    expect(p.locator('.qf-docx')).to_contain_text('雨 & 风')
    ok('DOCX copy independently reopened, original retained')
    for name,expected in [
            ('travel.zip','travel/资料/观测.txt'),('alpha.rar','alpha/letters/a.txt'),
            ('bravo.rar','bravo/短信/你好.txt'),('china.7z','china/文档/雨天.txt'),
            ('day.tar','day/logs/log.txt'),('day.tgz','tgz/logs/log.txt'),
            ('day.tar.gz','tar-gz/logs/log.txt'),('single.txt.gz','single.txt/single.txt')]:
        before=p.evaluate('h.writes.length')
        open_doc(p,name)
        assert p.evaluate('h.writes.length')==before
        assert p.locator('.qf-items').count(),p.locator('.qf-status').inner_text()
        assert p.get_by_role('button',name='解压所选').is_disabled()
        if name=='travel.zip':
            p.get_by_role('checkbox',name='资料/观测.txt').tap()
            inspect(p,'select one ZIP entry on tablet')
            screen(p,'zip-select')
        else:
            press(p,'全选')
        if name in ('day.tgz','day.tar.gz'):
            p.locator('.qf-field input').fill(expected.split('/')[0])
        assert p.evaluate('h.writes.length')==before
        press(p,'解压所选')
        status(p,'已解压到')
        assert p.evaluate('(k)=>h.paths.has(k)',expected)
        assert not p.evaluate("()=>Array.from(h.paths.keys()).some(s=>s.includes('简阅-未完成-'))")
        if name=='travel.zip':
            assert not p.evaluate("h.paths.has('travel/raw.bin')")
        ok('explicit extraction '+name,verified=expected)
    for name in ['up.zip','volume.rar','up.7z','unknown.bintext','tooMany.zip','ratio.zip','encrypted.zip']:
        before=p.evaluate('h.writes.length')
        open_doc(p,name)
        assert p.locator('.qf-alert').count()
        error=p.locator('.qf-alert').inner_text()
        press(p,'关闭')
        assert p.evaluate('h.writes.length')==before
        assert not p.locator('.qf-root').count()
        ok('clear failure '+name,message=error)
    open_doc(p,'crc.zip')
    before=p.evaluate('h.writes.length')
    press(p,'全选')
    press(p,'解压所选')
    status(p,'CRC')
    assert p.evaluate('h.writes.length')==before
    ok('CRC stops before any writes')
    p.set_viewport_size({'width':360,'height':740})
    open_doc(p,'travel.zip')
    inspect(p,'narrow archive')
    screen(p,'zip-narrow')
    open_doc(p,'settings.yaml')
    press(p,'编辑')
    p.locator('textarea').fill('new: local')
    inspect(p,'narrow text editor')
    p.set_viewport_size({'width':360,'height':360})
    inspect(p,'short viewport editor')
    p.set_viewport_size({'width':390,'height':760})
    p.evaluate("""()=>h.external('settings.yaml',new TextEncoder().encode('new: synced'))""")
    press(p,'保存并备份')
    status(p,'外部更改')
    assert p.locator('textarea').input_value()=='new: local'
    assert p.evaluate("()=>new TextDecoder().decode(h.read('settings.yaml'))")== 'new: synced'
    screen(p,'sync-conflict')
    ok('external change preserved, draft still visible')
    p.evaluate("()=>h.rename('settings.yaml','renamed.yaml')")
    press(p,'保存并备份')
    status(p,'外部更改')
    assert p.locator('textarea').input_value()=='new: local'
    open_doc(p,'renamed.yaml')
    expect(p.locator('.qf-raw')).to_have_text('new: synced')
    assert p.evaluate("""()=>!h.paths.has('settings.yaml') &&
        h.vault.getFiles().filter(f=>f.path==='renamed.yaml').length===1""")
    ok('external rename keeps one current path in simulated index and refuses the stale write')
    p.evaluate("""()=>{
      const enc=new TextEncoder();
      for(let i=0;i<10000;i++)h.create('note-'+i+'.log',enc.encode('x'));
      h.create('limit.txt',enc.encode('x'.repeat(2*1024*1024)));
      h.create('over.rar',new Uint8Array(12*1024*1024+1));
      h.create('over.zip',new Uint8Array(20*1024*1024+1));
      h.create('over.docx',new Uint8Array(12*1024*1024+1));
      h.create('over.7z',new Uint8Array(12*1024*1024+1));
    }""")
    cdp=context.new_cdp_session(p)
    cdp.send('Emulation.setCPUThrottlingRate',{'rate':4})
    for name in ['over.rar','over.zip','over.docx','over.7z']:
        before=p.evaluate('h.reads.length')
        open_doc(p,name)
        status(p,'上限')
        if name=='over.zip':
            screen(p,'oversize-guard')
        error=p.locator('.qf-alert').inner_text()
        assert p.evaluate('h.reads.length')==before
        press(p,'关闭')
        assert not p.locator('.qf-root').count()
        ok('oversize before read '+name,message=error)
    perf=p.evaluate("""async()=>{
      const start=performance.now();
      await h.choose('note-9999.log');
      await new Promise(r=>setTimeout(r,25));
      const picker=performance.now()-start;
      h.workspace.detachLeavesOfType('quiet-folio-view');
      const t=performance.now();
      await h.direct('limit.txt');
      const first=document.querySelector('.qf-raw').textContent.length;
      const ms=performance.now()-t;
      h.workspace.detachLeavesOfType('quiet-folio-view');
      const t2=performance.now();
      for (let i=0;i<50;++i) {
        const l=await h.direct('note-'+i+'.log'); l.detach();
      }
      return {cpuSlowdown:4,files:h.vault.getFiles().length,syntheticPickerMs:Math.round(picker),limitBytes:2*1024*1024,
        firstPageChars:first,openLimitMs:Math.round(ms),openClose50Ms:Math.round(performance.now()-t2),
        leaves:h.workspace.leaves.size,roots:document.querySelectorAll('.qf-root').length,
        remainingVaultListeners:Array.from(h.vault.handlers.values()).reduce((n,x)=>n+x.size,0)};
    }""")
    assert not (perf['leaves'] or perf['roots'] or perf['remainingVaultListeners'])
    assert perf['firstPageChars']==64000
    ok('large synthetic vault and 50 open/close cycles',**perf)
    open_doc(p,'large.zip')
    press(p,'全选')
    before=p.evaluate('h.writes.length')
    p.evaluate("""()=>{
      const action = name=>Array.from(document.querySelectorAll('button')).find(b=>b.innerText.trim()===name);
      action('解压所选').click();
      setTimeout(()=>action('停止')?.click(),0);
    }""")
    status(p,'取消')
    assert p.evaluate('h.writes.length')==before and not p.evaluate("h.paths.has('large')")
    ok('large Deflate entry yields to Stop before creating any output')
    p.evaluate('window.extractStarted=performance.now()')
    press(p,'解压所选')
    status(p,'已解压到')
    load=p.evaluate("""()=>{
        const durationMs=Math.round(performance.now()-window.extractStarted);
        const bytes=h.read('large/readings.raw');
        let verified=true;
        for(let i=0;i<bytes.length;i++) if(bytes[i]!==i%251){verified=false;break;}
        return {durationMs,expandedBytes:bytes.length,verified};
    }""")
    assert load['verified'] and load['expandedBytes']==len(payload)
    ok('4x CPU slowdown, bounded Deflate extraction with byte comparison',**load)
    cdp.send('Emulation.setCPUThrottlingRate',{'rate':1})
    if args.libarchive:
        from upstream import cases
        for name,raw,expected in cases(args.libarchive):
            p.evaluate("""([name,src])=>{h.create(name,Uint8Array.from(atob(src),c=>c.charCodeAt(0)))}""",
                       [name,base64.b64encode(raw).decode()])
            before=p.evaluate('h.writes.length')
            open_doc(p,name)
            assert p.evaluate('h.writes.length')==before
            if expected is None:
                status(p,'加密')
                assert not p.locator('.qf-items').count()
                msg=p.locator('.qf-status').inner_text()
                press(p,'关闭')
                assert p.evaluate('h.writes.length')==before
                ok('libarchive encrypted sample refused '+name,message=msg)
            else:
                press(p,'全选')
                press(p,'解压所选')
                status(p,'已解压到')
                for path,data in expected.items():
                    dest=Path(name).stem+'/'+path
                    assert bytes(p.evaluate('k=>Array.from(h.read(k))',dest))==data
                ok('libarchive synthetic reference '+name,files=len(expected),
                   bytesVerified=sum(map(len,expected.values())))
            assert bytes(p.evaluate('k=>Array.from(h.read(k))',name))==raw
    assert not results['network'],results['network']
    assert not results['errors'],results['errors']
    ok('no external HTTP(S)/WS requests observed or uncaught page errors')
    p.evaluate('h.unmount()')
    context.close()
    browser.close()
(out/'report.json').write_text(json.dumps(results,ensure_ascii=False,indent=2)+'\n')
