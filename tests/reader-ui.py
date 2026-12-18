"""Run the installed entry against synthetic text in an offline touch browser."""
import argparse
import base64
import hashlib
import io
import json
from pathlib import Path
import subprocess
import tempfile
import zipfile

from read_samples import fixture, samples, sizes

from playwright.sync_api import sync_playwright, expect

parser = argparse.ArgumentParser()
parser.add_argument('--chrome')
parser.add_argument('--installed', default='dist/quiet-folio')
parser.add_argument('--sample-zip', help='Test the exact generated mobile sample ZIP')
parser.add_argument('--out', default='.test/reader')
parser.add_argument('--baseline', action='store_true', help='Compare with the 1.0.0 binary')
parser.add_argument('--sparse', action='store_true', help='Use a 5 GiB sparse fixture on a supported local filesystem')
args = parser.parse_args()
out = Path(args.out)
subprocess.run(['node', 'scripts/browser-harness.mjs', str(out), args.installed], check=True)
version = json.loads((out / 'manifest.json').read_text())['version']
assert version == ('1.0.0' if args.baseline else json.loads(Path('manifest.json').read_text(encoding='utf-8'))['version'])
MiB = 1024 * 1024
report = {
    'version': version,
    'bundle_sha256': hashlib.sha256((out / 'main.js').read_bytes()).hexdigest(),
    'scope': 'Offline Chromium, actual bundle, synthetic Obsidian API. No native client.',
    'checks': [], 'network': [], 'errors': [],
}


def ok(name, **detail):
    report['checks'].append({'check': name, **detail})
    print('PASS', name, detail, flush=True)


def screenshot(name):
    p.screenshot(path=str(out / (name + '.png')), animations='disabled')


def click(name):
    p.get_by_role('button', name=name, exact=True).tap()


def make(name, length, language='en', way='direct', mode='blob'):
    # The host supplies a real object URL for local-only browser range reads.
    return p.evaluate("""async ([name,n,language,way,mode])=>{
        if (window.h) h.unmount();
        if (window.mockUrl) URL.revokeObjectURL(mockUrl);
        const enc=new TextEncoder(), b=new Uint8Array(n);
        const head=enc.encode(name.endsWith('.html')?'<html><body><h1>离线读本</h1><script>window.notAllowed=1</script><p>':'开篇🌊 ');
        const tail=enc.encode(name.endsWith('.html')?'</p>END-完</body></html>':'END-完');
        const middle=enc.encode(language==='zh'?'长河，落日。\\r\\n':'river and sky\\r\\n');
        b.fill(32);
        b.set(head);
        if(n>head.length+tail.length) {
          const length=Math.floor((n-head.length-tail.length)/middle.length)*middle.length;
          const chunk=b.subarray(head.length,head.length+length);
          if(length)chunk.set(middle);
          for(let done=middle.length;done<chunk.length;done*=2)
              chunk.copyWithin(done,0,Math.min(done,chunk.length-done));
        }
        b.set(tail,n-tail.length);
        window.mockUrl=URL.createObjectURL(new Blob([b],{type:'application/octet-stream'}));
        window.originalBytes=b;
        window.testName=name;
        window.h=QFTest.host(document,{[name]:b},undefined,['md','png','pdf']);
        h.vault.getResourcePath=()=>mode==='blob'?mockUrl:mode==='remote'?'https://example.invalid/never':'';
        makePlugin();
        h.mount(qfModule.exports.default??qfModule.exports);
        document.getElementById('filename').textContent=name;
        const start=performance.now();
        window.opening=start;
        if(way==='direct')await h.direct(name);
        else if(way==='menu')h.menu(name)();
        else await h.choose(name);
        return Math.round(performance.now()-start);
    }""", [name, length, language, way, mode])


def boot():
    p.on('pageerror', lambda e: report['errors'].append(str(e)))
    p.on('request', lambda req: report['network'].append(req.url)
         if req.url.startswith(('http:', 'https:', 'ws:', 'wss:')) else None)
    p.on('websocket', lambda ws: report['network'].append(ws.url))
    p.set_default_timeout(60000 if args.baseline else 12000)
    p.set_content(Path('tests/browser.html').read_text())
    p.add_style_tag(content=(out / 'styles.css').read_text())
    p.add_script_tag(content=(out / 'host.js').read_text())
    p.evaluate("""()=>{
        window.qfModule={exports:{}};
        window.h=null;
        window.require=key=>{if(key==='obsidian')return h.api;throw Error('unexpected dependency')};
        window.originalFetch=window.fetch;
        window.localRequests=[];
        window.fetch=(url,init)=>{
          if(!String(url).startsWith('blob:'))throw Error('disallowed test transport');
          localRequests.push(new Headers(init?.headers).get('Range'));
          return originalFetch(url,init);
        };
    }""")
    # Bind the installed module to the fresh host double for each synthetic file.
    p.evaluate("""code=>{
      window.makePlugin=()=>{window.qfModule={exports:{}};
        Function('module','exports','require',code)(qfModule,qfModule.exports,window.require)};
    }""", (out / 'main.js').read_text())


def exercise():
    for ext, n in [('txt', MiB-1), ('txt', MiB), ('txt', MiB+1), ('txt', 2*MiB),
                   ('txt', 2*MiB+1), ('txt', 5*MiB+13), ('html', MiB-1),
                   ('html', MiB), ('html', MiB+1), ('html', 3*MiB)]:
        ms=make('book.'+ext, n, 'zh')
        heading=p.locator('.qf-heading strong').inner_text()
        issue=p.locator('.qf-status').inner_text()
        rejected=heading=='无法打开'
        baseline_failure=n>(2*MiB if ext=='txt' else MiB)
        assert rejected==(args.baseline and baseline_failure),(ext,n,issue)
        assert not p.evaluate('h.writes.length||window.notAllowed')
        assert not p.locator('.qf-editor').count()
        pristine()
        if not args.baseline and n>MiB:
            assert p.evaluate('h.reads.length')==0
            assert '分段阅读' in heading if ext=='txt' else '开头预览' in heading
        detail=p.evaluate("""()=>({wholeReads:h.reads.length,writes:h.writes.length})""")
        ok('registered file click',file='book.'+ext,bytes=n,heading=heading,
           message=issue,ms=ms,**detail)
        if args.baseline and n==((2*MiB if ext=='txt' else MiB)+1):
            screenshot('old-'+ext+'-limit')
            click('关闭')



def page_ready():
    p.locator('.qf-pages').wait_for()
    expect(p.get_by_label('目标页码')).to_be_enabled()


def jump(index, enter=False):
    inp = p.get_by_label('目标页码')
    inp.fill(str(index))
    if enter:
        inp.press('Enter')
    else:
        click('跳转')
    expect(inp).to_be_enabled()
    expect(inp).to_have_value(str(index))


def end_page(size):
    n = (size + 63999) // 64000
    jump(n)
    expect(p.locator('.qf-status')).to_contain_text('末页')
    expect(p.get_by_role('button',name='下一页')).to_be_disabled()
    return n


def layout():
    r = p.evaluate("""()=>{
      const root=document.querySelector('.qf-root'),main=root.querySelector('.qf-main');
      const buttons=[...root.querySelectorAll('button')];
      return {width:innerWidth,height:innerHeight,mainHeight:main.clientHeight,
        overflow:root.scrollWidth>root.clientWidth+1 || document.body.scrollWidth>innerWidth+1,
        minTarget:Math.min(...buttons.map(b=>b.getBoundingClientRect().height)),
        rightEdge:Math.ceil(Math.max(...buttons.map(b=>b.getBoundingClientRect().right)))};
    }""")
    assert r['minTarget']>=44 and not r['overflow'] and r['rightEdge']<=r['width']+1 and r['mainHeight']>=60,r
    return r


def pristine():
    assert p.evaluate("""()=>{
      const b=h.read(testName);
      if(b.length!==originalBytes.length||h.writes.length)return false;
      for(let i=0;i<b.length;i++)if(b[i]!==originalBytes[i])return false;
      return true;
    }""")


def performance_read(name,n,lang,way,throttled):
    p.evaluate('()=>{localRequests.length=0}')
    if throttled:
        cdp.send('Emulation.setCPUThrottlingRate',{'rate':4})
    try:
        make(name,n,lang,way)
        page_ready()
        first=p.evaluate("""async()=>{
          const pane=document.querySelector('.qf-raw');
          if(!pane.textContent.startsWith('开篇🌊'))throw Error('missing beginning');
          const chars=pane.textContent.length;
          await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
          return {firstPageMs:Math.round(performance.now()-opening),firstPageUnits:chars};
        }""")
        assert first['firstPageUnits']<=64003
        assert not p.get_by_role('button',name='编辑',exact=True).count()
        click('下一页')
        expect(p.get_by_label('目标页码')).to_have_value('2')
        click('上一页')
        expect(p.get_by_label('目标页码')).to_have_value('1')
        jump(4,True)
        expect(p.locator('.qf-raw')).to_have_attribute('aria-label','第 4 页，共 '+str((n+63999)//64000)+' 页')
        if throttled:
            screenshot('text-5m-middle')
        p.get_by_label('目标页码').fill('0')
        click('跳转')
        expect(p.locator('.qf-status')).to_contain_text('请输入 1 到')
        expect(p.get_by_label('目标页码')).to_have_value('4')
        last=end_page(n)
        assert p.evaluate("document.querySelector('.qf-raw').textContent.endsWith('END-完')")
        p.evaluate("()=>{const el=document.querySelector('.qf-main');el.scrollTop=el.scrollHeight}")
        if throttled:
            screenshot('text-5m-last')
        d=layout()
    finally:
        if throttled:
            cdp.send('Emulation.setCPUThrottlingRate',{'rate':1})
    raw=p.evaluate('localRequests')
    spans=[list(map(int,r[6:].split('-'))) for r in raw]
    assert len(spans)==5 and all(a>=0 and a<=b<n and b-a+1<=64008 for a,b in spans),spans
    assert spans[-1][1]==n-1
    assert p.evaluate('h.reads.length')==0
    pristine()
    click('关闭')
    expect(p.locator('.qf-root')).to_have_count(0)
    ok('paged read to EOF, back, jump, invalid input and close',file=name,bytes=n,route=way,
       language=lang,cpuSlowdown=4 if throttled else 1,wholeReads=0,writes=0,
       pageCount=last,ranges=raw,**first,**d)


def edit_and_conflict():
    n=MiB+71
    make('edit.txt',n,'en')
    page_ready()
    jump(8)
    assert p.evaluate('h.reads.length')==0
    click('编辑')
    editor=p.locator('.qf-editor')
    expect(editor).to_be_visible(timeout=30000)
    assert p.evaluate("""()=>{
      const old=new TextDecoder().decode(originalBytes).replaceAll('\\r\\n','\\n');
      const el=document.querySelector('.qf-editor');
      if(el.value!==old||h.reads.length!==1)return false;
      el.setRangeText('FIN-末',el.value.length-5,el.value.length,'end');
      el.dispatchEvent(new Event('input'));
      return true;
    }""")
    pristine()
    click('保存并备份')
    expect(p.locator('.qf-status')).to_contain_text('已保存',timeout=30000)
    assert p.evaluate("""()=>{
      const backup=[...h.paths.keys()].find(f=>f.endsWith('.bak'));
      if(!backup||h.writes.length!==2)return false;
      const a=h.read(backup),b=h.read(testName);
      if(a.length!==originalBytes.length||b.length!==a.length)return false;
      for(let i=0;i<a.length;i++)if(a[i]!==originalBytes[i]||(i<a.length-7&&a[i]!==b[i]))return false;
      return new TextDecoder().decode(b.slice(-7))==='FIN-末';
    }""")
    ok('edit from page 8 revalidates whole text, preserves all preceding CRLF bytes and verifies the backup',bytes=n,writes=2)
    make('sync.log',MiB+37,'zh')
    page_ready()
    p.evaluate('()=>h.rename(testName,"renamed.log")')
    expect(p.locator('.qf-status')).to_contain_text('外部更改')
    click('编辑')
    assert not p.locator('.qf-editor').count()
    assert p.evaluate('h.writes.length===0 && h.reads.length===0 && h.paths.has("renamed.log")')
    screenshot('text-renamed')
    click('关闭')
    make('sync.log',MiB+37,'zh')
    page_ready()
    p.evaluate("""()=>h.external(testName,new TextEncoder().encode('外部版本'),false)""")
    click('下一页')
    expect(p.locator('.qf-status')).to_contain_text('外部更改')
    expect(p.get_by_label('目标页码')).to_have_value('1')
    assert p.evaluate("!h.writes.length&&new TextDecoder().decode(h.read(testName))==='外部版本'")
    click('关闭')
    ok('external rename and a silent update block edits and page changes',writes=0)


def html_read():
    make('dense.html',MiB,'zh')
    expect(p.locator('.qf-article h1')).to_have_text('离线读本')
    assert p.get_by_role('button',name='编辑源码',exact=True).count()==1
    click('下一页')
    expect(p.locator('.qf-foot')).to_contain_text('离线排版 · 2 / ')
    click('上一页')
    expect(p.locator('.qf-article h1')).to_have_text('离线读本')
    pristine()
    ok('1 MiB HTML renders a dense article over multiple inert pages',label=p.locator('.qf-foot').inner_text())
    n=3*MiB+1
    make('article.html',n,'zh')
    expect(p.locator('.qf-article h1')).to_have_text('离线读本')
    assert not p.locator('.qf-article script').count()
    assert not p.get_by_role('button',name='编辑源码',exact=True).count()
    expect(p.locator('.qf-status')).to_contain_text('正文可能不完整')
    screenshot('html-large')
    click('查看完整源码')
    page_ready()
    assert p.evaluate("document.querySelector('.qf-raw').textContent.includes('<script>')")
    last=end_page(n)
    assert p.evaluate("document.querySelector('.qf-raw').textContent.endsWith('END-完</body></html>')")
    assert not p.evaluate('h.reads.length||window.notAllowed')
    click('预览开头')
    expect(p.locator('.qf-article h1')).to_have_text('离线读本')
    pristine()
    click('关闭')
    ok('large HTML shows an explicit partial article then complete read-only source through EOF',bytes=n,pages=last,writes=0)

def selected_file():
    # Two real text regions separated by a hole. The fixture only proves
    # 64-bit addressing, rejection of the binary hole and bounded file slices.
    # Keep sparse construction opt-in on filesystems other than Linux.
    n=(5*1024*MiB+13) if args.sparse else (9*MiB+13)
    name='partial.txt'
    make(name,3*MiB,'en','direct','remote')
    expect(p.locator('.qf-status')).to_contain_text('分段读取通道')
    p.evaluate("""async ([name,size])=>{
      h.workspace.detachLeavesOfType('quiet-folio-view');
      h.vault.getFileByPath(name).stat.size=size;
      window.fileSlices=[];
      const orig=File.prototype.slice;
      File.prototype.slice=function(start,end,...etc){
        fileSlices.push([start,end]);
        return orig.call(this,start,end,...etc);
      };
      await h.direct(name);
    }""",[name,n])
    screenshot('pick-file')
    with p.expect_file_chooser() as choice:
        click('选择本地原文件')
    choice.value.set_files({'name':'other.txt','mimeType':'text/plain','buffer':b'wrong'})
    expect(p.locator('.qf-status')).to_contain_text('名称或大小不一致')
    assert not p.evaluate('fileSlices.length')
    with tempfile.TemporaryDirectory(dir=out) as d:
        f=Path(d)/name
        head=b'begin '+b'a'*65536
        tail=(b'last page\r\n'*6500)+'END-完'.encode()
        with f.open('xb') as doc:
            doc.write(head)
            doc.seek(n-len(tail))
            doc.write(tail)
        assert f.stat().st_size==n
        with p.expect_file_chooser() as choice:
            click('选择本地原文件')
        choice.value.set_files(f.resolve())
        page_ready()
        expect(p.locator('.qf-heading')).to_contain_text('系统选取')
        assert not p.get_by_role('button',name='编辑',exact=True).count()
        assert p.evaluate("document.querySelector('.qf-raw').textContent.startsWith('begin ')")
        click('下一页')
        expect(p.locator('.qf-status')).to_contain_text('二进制')
        expect(p.get_by_label('目标页码')).to_have_value('1')
        screenshot('invalid-page')
        last=end_page(n)
        assert p.evaluate("document.querySelector('.qf-raw').textContent.endsWith('END-完')")
        p.evaluate("()=>{const el=document.querySelector('.qf-main');el.scrollTop=el.scrollHeight}")
        screenshot('selected-file-last')
        slices=p.evaluate('fileSlices')
        assert len(slices)==3 and slices[-1][1]==n and max(b-a for a,b in slices)<=64008,slices
        assert p.evaluate('h.reads.length===0&&h.writes.length===0')
        d=layout()
        click('关闭')
        with f.open('rb') as doc:
            assert doc.read(len(head))==head
            doc.seek(n-len(tail))
            assert doc.read()==tail
        assert f.stat().st_size==n
        ok('chooser rejects mismatched file, then actual sparse File.slice reaches EOF; binary gap blocked',
           bytes=n,pageCount=last,slices=slices,wholeReads=0,writes=0,**d)



def reconstruct():
    n=5*MiB+13
    make('continuous.log',n,'zh')
    page_ready()
    result=p.evaluate("""async n=>{
      const parts=[], next=[...document.querySelectorAll('.qf-pages button')].at(-1);
      const field=document.querySelector('.qf-pages input');
      const span=document.querySelector('.qf-raw');
      for(let i=0;i<Math.ceil(n/64000);i++){
        if(Number(field.value)!==i+1)throw Error('wrong page');
        parts.push(span.textContent);
        if(next.disabled)break;
        next.click();
        let ticks=0;
        while(field.disabled){
          if(++ticks>500)throw Error('page timeout');
          await new Promise(done=>setTimeout(done,4));
        }
      }
      const raw=new TextDecoder('utf-8',{fatal:true}).decode(originalBytes);
      return {matchesOriginal:parts.join('')===raw,units:raw.length,
              pages:parts.length,wholeReads:h.reads.length,writes:h.writes.length};
    }""",n)
    assert result['matchesOriginal'] and result['pages']==82
    assert result['wholeReads']==result['writes']==0
    pristine()
    click('关闭')
    ok('reconstruct every page in order, including CRLF and non-BMP characters',bytes=n,**result)


def local_protocol():
    # All requests below are fulfilled by Playwright before they reach any
    # socket. This models WebView responses. It is not an Android client.
    q=context.new_page()
    q.set_default_timeout(15000)
    q.on('pageerror',lambda e:report['errors'].append(str(e)))
    base='http://localhost/'
    document=base+'quiet-folio-synthetic'
    file_url=base+'_capacitor_file_/fixture/local.txt'
    data=b'FIRST\n'+b'example01234\r\n'*160000+'END-完'.encode()
    reqs=[]
    mode='range-overrun'
    def answer(route):
        req=route.request
        if req.url==document and req.method=='GET':
            route.fulfill(body=Path('tests/browser.html').read_text(),content_type='text/html; charset=utf-8')
            return
        if req.url!=file_url or req.method!='GET':
            report['network'].append(req.url)
            route.abort()
            return
        r=req.headers.get('range')
        reqs.append(r)
        if mode=='range-overrun':
            assert r
            start,end=map(int,r[6:].split('-'))
            route.fulfill(status=206,body=data[start:],headers={
                'Content-Range':f'bytes {start}-{end}/{len(data)}','Content-Type':'application/octet-stream'})
        elif mode=='stream':
            route.fulfill(status=200,body=data,content_type='application/octet-stream')
        elif mode=='wrong-range':
            route.fulfill(status=206,body=data[:64004],headers={
                'Content-Range':f'bytes 1-64004/{len(data)}','Content-Type':'application/octet-stream'})
        else:
            route.abort()
    q.route('**/*',answer)
    q.goto(document)
    q.add_style_tag(content=(out/'styles.css').read_text())
    q.add_script_tag(content=(out/'host.js').read_text())
    q.evaluate("""([code,size,url])=>{
      window.h=QFTest.host(document,{'local.txt':new Uint8Array(0)},undefined,['md','png','pdf']);
      h.vault.getFileByPath('local.txt').stat.size=size;
      h.api.Platform.isAndroidApp=true;
      h.vault.getResourcePath=()=>url;
      const mod={exports:{}};
      Function('module','exports','require',code)(mod,mod.exports,k=>{if(k==='obsidian')return h.api;throw Error(k)});
      h.mount(mod.exports.default??mod.exports);
      document.getElementById('filename').textContent='local.txt';
    }""",[(out/'main.js').read_text(),len(data),file_url])
    for mode in ['range-overrun','stream','wrong-range']:
        reqs.clear()
        q.evaluate("async()=>{await h.direct('local.txt')}")
        if mode=='wrong-range':
            expect(q.get_by_role('button',name='选择本地原文件')).to_be_visible()
            expect(q.locator('.qf-status')).to_contain_text('位置或文件大小不一致')
            assert not q.locator('.qf-raw').count()
        else:
            expect(q.locator('.qf-heading')).to_contain_text('本地分段' if mode=='range-overrun' else '本地顺序流')
            assert q.evaluate("document.querySelector('.qf-raw').textContent.startsWith('FIRST')")
            if mode=='stream':
                expect(q.get_by_role('button',name='选择本地原文件')).to_be_visible()
                q.screenshot(path=str(out/'local-stream.png'))
            for i in [2,1,(len(data)+63999)//64000]:
                field=q.get_by_label('目标页码')
                field.fill(str(i))
                q.get_by_role('button',name='跳转').tap()
                expect(field).to_be_enabled()
                expect(field).to_have_value(str(i))
                a=(i-1)*64000
                b=min(len(data),i*64000)
                if data[a-1:a+1]==b'\r\n':
                    a-=1
                if data[b-1:b+1]==b'\r\n':
                    b-=1
                assert q.locator('.qf-raw').text_content()==data[a:b].decode(),(mode,i)
            expect(q.locator('.qf-status')).to_contain_text('末页')
        q.get_by_role('button',name='关闭').tap()
        assert q.evaluate('h.writes.length===0&&h.reads.length===0&&h.workspace.leaves.size===0')
        if mode=='range-overrun':
            assert len(reqs)==4 and all(r for r in reqs)
        elif mode=='stream':
            assert reqs==['bytes=0-64003',None,None],reqs
        else:
            assert reqs==['bytes=0-64003']
        ok('offline intercepted localhost resource with simulated Android flag',response=mode,
           requestedRanges=reqs.copy(),fixtureBytes=len(data),wholeReads=0,writes=0)
    q.evaluate('()=>h.unmount()')
    q.close()



def sample_pack():
    # First verify this is the synthetic package. Never use a real archive.
    payload=Path(args.sample_zip).read_bytes() if args.sample_zip else samples()
    with zipfile.ZipFile(io.BytesIO(payload)) as z:
        assert z.namelist()==list(sizes)
        assert all(entry.file_size==sizes[entry.filename] for entry in z.infolist())
        assert all(z.read(name)==fixture(name) for name in sizes)
    p.evaluate("""async encoded=>{
       h.unmount();URL.revokeObjectURL(mockUrl);
       window.h=QFTest.host(document,{'samples.zip':Uint8Array.from(atob(encoded),c=>c.charCodeAt(0))},undefined,['md']);
       h.vault.getResourcePath=f=>{
         URL.revokeObjectURL(mockUrl);
         window.mockUrl=URL.createObjectURL(new Blob([h.read(f.path)]));
         return mockUrl;
       };
       makePlugin(); h.mount(qfModule.exports.default??qfModule.exports);
       document.getElementById('filename').textContent='samples.zip';
       await h.direct('samples.zip');
    }""",base64.b64encode(payload).decode())
    expect(p.locator('.qf-item')).to_have_count(len(sizes))
    assert p.evaluate('h.writes.length')==0
    click('全选')
    click('解压所选')
    expect(p.locator('.qf-status')).to_contain_text('已解压到',timeout=30000)
    def read(name):
        raw=p.evaluate("""name=>{
          const b=h.read(name);
          let s='';
          for(let i=0;i<b.length;i+=8192)s+=String.fromCharCode(...b.subarray(i,i+8192));
          return btoa(s);
        }""",name)
        return base64.b64decode(raw)
    assert read('samples.zip')==payload
    p.evaluate("()=>{h.workspace.detachLeavesOfType('quiet-folio-view');h.reads.length=h.writes.length=0}")
    states=[]
    for name,n in sizes.items():
        p.evaluate("""async name=>{
          h.workspace.detachLeavesOfType('quiet-folio-view');
          document.getElementById('filename').textContent=name;
          await h.direct('samples/'+name);
        }""",name)
        is_html=name.endswith('.html')
        title=p.locator('.qf-heading strong').inner_text()
        if is_html:
            expect(p.locator('article h1')).to_have_text('离线游记')
        editable=bool(p.get_by_role('button',name='编辑源码' if is_html else '编辑',exact=True).count())
        assert editable==(n<=(MiB if is_html else 2*MiB)),name
        if n>MiB:
            if is_html:
                click('查看完整源码')
            page_ready()
            end_page(n)
            assert p.evaluate("document.querySelector('.qf-raw').textContent.includes('END-完')")
        if name=='04-journey.txt':
            p.evaluate("()=>{const el=document.querySelector('.qf-main');el.scrollTop=el.scrollHeight}")
            screenshot('sample-last')
        assert read('samples/'+name)==fixture(name)
        states.append({'name':name,'bytes':n,'heading':title,'editOffered':editable})
    assert p.evaluate('h.writes.length')==0
    ok('exact mobile sample ZIP, explicit extraction and byte comparison followed by six file clicks',
       sampleSha256=hashlib.sha256(payload).hexdigest(),files=states,originalUnchanged=True,previewWrites=0)


def lifecycle():
    make('reopen.log',3*MiB+5,'en')
    page_ready()
    click('关闭')
    data=p.evaluate("""async()=>{
      localRequests.length=0;
      const samples=[];
      for(let i=0;i<30;i++){
        const t=performance.now(),leaf=await h.direct(testName);
        const page=document.querySelector('.qf-raw');
        if(!page?.textContent.startsWith('开篇🌊'))throw Error('missing initial page');
        leaf.detach();
        samples.push(Math.round(performance.now()-t));
        if(document.querySelector('.qf-root')||h.workspace.leaves.size)throw Error('view not removed');
      }
      return {listenerCount:[...h.vault.handlers.values()].reduce((n,s)=>n+s.size,0),
        cycles:samples.length,ranges:localRequests.length,wholeReads:h.reads.length,
        writes:h.writes.length,slowestMs:Math.max(...samples)};
    }""")
    assert data['ranges']==data['cycles'] and data['listenerCount']==data['wholeReads']==data['writes']==0
    pristine()
    ok('30 open/close cycles remove views and vault listeners',**data)
    p.evaluate("""()=>{
      window.fetch=async()=>new Promise(()=>{});
      window.blocked=h.direct(testName);
    }""")
    expect(p.locator('.qf-status')).to_contain_text('正在读取第一页')
    click('关闭')
    p.evaluate('async()=>{await blocked}')
    expect(p.locator('.qf-root')).to_have_count(0)
    pristine()
    ok('a pending first request can be closed immediately')


with sync_playwright() as pw:
    opts={'headless':True,'args':['--host-resolver-rules=MAP * ~NOTFOUND','--disable-background-networking']}
    if args.chrome:
        opts['executable_path']=str(Path(args.chrome).resolve())
    browser=pw.chromium.launch(**opts)
    report['browser']=browser.version
    context=browser.new_context(viewport={'width':390,'height':760}, device_scale_factor=1,
                                has_touch=True, is_mobile=True, offline=True, locale='zh-CN')
    p=context.new_page()
    cdp=context.new_cdp_session(p)
    boot()
    exercise()
    if not args.baseline:
        p.set_viewport_size({'width':360,'height':740})
        performance_read('river.txt',5*MiB+13,'zh','direct',True)
        performance_read('sky.xyzlog',7*MiB+19,'en','command',False)
        performance_read('archive.jsonl',24*MiB+73,'zh','menu',False)
        reconstruct()
        local_protocol()
        html_read()
        edit_and_conflict()
        sample_pack()
        selected_file()
        lifecycle()
    assert not report['errors'] and not report['network'],report
    ok('no observed outward requests or uncaught page errors')
    p.evaluate('()=>{h.unmount();URL.revokeObjectURL(mockUrl)}')
    context.close()
    browser.close()
(out/'reader.json').write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n')
