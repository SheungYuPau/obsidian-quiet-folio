"""Exercise the actual ZIP offline in Chromium. The Obsidian API and OS handoff are doubles.
Only the known public 3.1 demo (verified digest) can be launched in the second browser.
"""
from pathlib import Path
import argparse, hashlib, json, subprocess, zipfile
from playwright.sync_api import sync_playwright, expect

parser=argparse.ArgumentParser()
current = json.loads(Path('manifest.json').read_text(encoding='utf-8'))['version']
parser.add_argument('--chrome')
parser.add_argument('--zip', default=f'dist/quiet-folio-{current}.zip')
parser.add_argument('--demo',required=True,help='Public unicode-text-check index.html, e2e15fab…')
parser.add_argument('--out',default='.test/feedback')
args=parser.parse_args()
out=Path(args.out)
out.mkdir(exist_ok=True,parents=True)
def sha(b):
    return hashlib.sha256(b).hexdigest()

sample=Path(args.demo).read_bytes()
if sha(sample)!='e2e15fab0401fe5e6fba2519a4387d0b6c06344a61ce14260617b97b4a0c1e8b':
    raise ValueError('Only the reviewed public 3.1 HTML fixture can run')
demo='工具/文本检查与双稿对比 3.1.html'
external=out/'isolated-fixture'/demo
external.parent.mkdir(exist_ok=True, parents=True)
external.write_bytes(sample)
package=Path(args.zip)
install=out/'plugins'/'quiet-folio'
with zipfile.ZipFile(package) as z:
    assert z.testzip() is None
    assert z.namelist()==['quiet-folio/'+s for s in ['manifest.json','main.js','styles.css','LICENSE','THIRD_PARTY_NOTICES.txt']]
    z.extractall(install.parent)
meta=json.loads((install/'manifest.json').read_text())
assert meta['id']=='quiet-folio' and meta['version']==current and not meta['isDesktopOnly']
subprocess.run(['node','scripts/browser-harness.mjs',str(out),str(install)],check=True)
report={'scope':'Offline Linux Chromium. Simulated Obsidian and OS dispatch. No native Android, Windows or Obsidian. Managed Chromium blocks file: navigation. The second browser receives the original public HTML text using set_content.',
        'zip':sha(package.read_bytes()),'main':sha((install/'main.js').read_bytes()),
        'publicExample':{'repo':'SheungYuPau/unicode-text-check','file':'index.html','sha256':sha(sample),'bytes':len(sample)},
        'checks':[], 'network':[], 'errors':[]}
def ok(title, **details):
    print('PASS', profile, title, details,flush=True)
    report['checks'].append({'profile':profile,'check':title,**details})

def monitor(page):
    page.on('request', lambda req:report['network'].append(req.url.split(':')[0]) if req.url.startswith(('http:','https:','ws:','wss:')) else None)
    page.on('websocket',lambda ws:report['network'].append('websocket'))
    page.on('pageerror',lambda err:report['errors'].append(str(err)))
    page.set_default_timeout(6500)

def shot(page,filename):
    page.screenshot(path=out/(profile+'-'+filename+'.png'),animations='disabled')

def tap(label):
    b=p.get_by_role('button',name=label,exact=True)
    if mobile: b.tap()
    else: b.click()

def open_file(name):
    p.evaluate("""async name=>{
      h.workspace.detachLeavesOfType('quiet-folio-view');
      document.querySelector('#filename').textContent=name.split('/').pop();
      await h.direct(name);
    }""",name)
    expect(p.locator('.qf-root')).to_have_count(1)
    assert not p.locator('.qf-alert').count(),p.locator('.qf-status').inner_text()
    assert p.evaluate("document.body.scrollWidth<=innerWidth && document.querySelector('.qf-main').clientHeight>85")

def boot():
    monitor(p)
    p.set_content(Path('tests/browser.html').read_text())
    p.add_style_tag(content=(out/'styles.css').read_text())
    p.add_style_tag(content="""
    .theme-dark { --background-primary:#202124; --background-secondary:#292b30; --text-normal:#ebedf2;
      --text-muted:#b4bdc9; --background-modifier-border:#474c57; --background-modifier-active-hover:#224f52; }
    .theme-dark #banner{background:#27292b}
    .modal{position:fixed; background:var(--background-primary);border:1px solid var(--background-modifier-border);
      border-radius:12px; box-shadow:0 0 0 100vw #161a2077; padding:18px; left:50%; top:50%;
      transform:translate(-50%,-50%); width:min(94vw,460px); max-height:95vh; overflow:auto}
    .modal h3{margin-top:0}.modal button{font-size:14px;}
    """)
    p.add_script_tag(content=(out/'host.js').read_text())
    p.evaluate("""({files,mobile})=>{
      window.h=QFTest.host(document,Object.fromEntries(Object.entries(files).map(([k,v])=>[k,new TextEncoder().encode(v)])),undefined,['md','svg','pdf','png']);
      h.api.Platform.isAndroidApp=mobile; h.api.Platform.isDesktopApp=!mobile;
      window.qfModule={exports:{}};window.require=key=>{if(key==='obsidian')return h.api;throw Error(key)};
      window.handoffs=[];window.urls=[];
      h.hooks.resource=f=>{const u=URL.createObjectURL(new Blob([h.read(f.path)]));urls.push(u);return u;};
      document.body.className=mobile?'theme-dark':'theme-light';
    }""",{'files':files,'mobile':mobile})
    p.add_script_tag(content='(function(module,exports,require){\n'+(out/'main.js').read_text()+'\n})(qfModule,qfModule.exports,window.require);')
    p.evaluate("""()=>{
        window.app=h.mount(qfModule.exports.default??qfModule.exports).app;
        window.dispatchOriginal=(...args)=>{handoffs.push(args);};
        app.openWithDefaultApp=dispatchOriginal;
    }""")

def reading():
    for name in ['example.sha256','example.sha256sum']:
        open_file(name)
        assert p.locator('.qf-raw').text_content()==files[name]
        assert not p.locator('.qf-raw *').count()
        if name.endswith('256'):shot(p,'checksum')
    assert p.evaluate("h.reads.join('|')==='example.sha256|example.sha256sum' && !h.writes.length")
    assert p.evaluate("['md','svg'].every(x=>h.registry.get(x)==='existing-'+x && !h.menu('diagram.'+x))")
    ok('File click on both checksum extensions reads only selected lists; SVG and Markdown left native')
    for name in ['sample.json','sample.py','sample.sh','short.html','client.ts','client.js','ui.css','map.xml','task.yaml','query.sql']:
        open_file(name)
        if name.endswith('html'):
            assert not p.locator('.qf-article :is(script,style,button,form,iframe,a)').count()
            tap('查看源码')
        assert p.locator('.qf-raw').text_content()==files[name]
        colors=p.eval_on_selector_all('.qf-raw span','els=>[...new Set(els.map(el=>getComputedStyle(el).color))]')
        assert len(colors)>=2,(name,colors)
        if name in ['sample.json','sample.py','sample.sh','short.html']:shot(p,name.split('.')[-1])
        tap('编辑源码' if name.endswith('html') else '编辑')
        ed=p.locator('.qf-editor')
        assert ed.input_value()==files[name].replace('\r\n','\n')
        expect(p.locator('.qf-lit .qf-mirror')).to_be_visible()
        assert p.locator('.qf-mirror').text_content()==ed.input_value()
        tap('取消')
    if mobile:
        p.set_viewport_size({'width':320,'height':568})
        open_file('short.html')
        for label in ['查看源码','编辑源码']:
            assert p.evaluate("document.querySelector('.qf-header').scrollWidth<=innerWidth")
            tap(label)
        expect(p.locator('.qf-lit .qf-mirror')).to_be_visible()
        p.set_viewport_size({'width':740,'height':360})
        expect(p.locator('.qf-lit .qf-mirror')).to_be_visible()
        assert p.locator('.qf-editor').evaluate('e=>e.clientHeight>65')
        p.set_viewport_size({'width':360,'height':740})
        tap('取消')
        ok('320 px narrow viewport, rotation, editor and action access')
    assert not p.evaluate('window.bad || h.writes.length || handoffs.length')
    ok('Ten read and live-edit grammars: visible colours, source exactness, no scripts or writes')
    open_file('sample.json')
    def palette():
        return p.eval_on_selector_all('.qf-raw span','els=>Object.fromEntries(els.map(el=>[el.className,getComputedStyle(el).color]))')
    before=palette()
    p.evaluate("document.body.className=document.body.className==='theme-light'?'theme-dark':'theme-light'")
    after=palette()
    assert all(before[k]!=after[k] for k in before)
    p.evaluate("document.body.className=document.body.className==='theme-light'?'theme-dark':'theme-light'")
    ok('Theme colours update without reload',before=before,after=after)
    open_file('notes.txt')
    assert p.locator('.qf-raw').text_content()==files['notes.txt'] and not p.locator('.qf-raw span').count()
    open_file('malformed.json')
    assert p.locator('.qf-raw').text_content()==files['malformed.json']
    assert not p.locator('.qf-raw :not(span)').count()
    ok('Plain fallback and malformed document stay readable')

def editing():
    open_file('sample.py')
    tap('编辑')
    ed=p.locator('.qf-editor')
    ed.focus()
    ed.evaluate("t=>t.setSelectionRange(0,0)")
    p.keyboard.insert_text('# 草稿😀\n')
    expect(p.locator('.qf-lit .qf-mirror')).to_be_visible()
    assert p.locator('.qf-mirror').text_content()==ed.input_value()
    shot(p,'edit')
    ed.dispatch_event('compositionstart')
    assert not p.locator('.qf-lit').count()
    p.keyboard.insert_text('# 组合输入\n')
    ed.dispatch_event('compositionend')
    expect(p.locator('.qf-lit .qf-mirror')).to_be_visible()
    data=ed.input_value()
    pos=ed.evaluate("t=>[t.selectionStart,t.selectionEnd]")
    tap('高亮')
    assert not p.locator('.qf-lit').count()
    tap('高亮')
    assert ed.input_value()==data and ed.evaluate("t=>[t.selectionStart,t.selectionEnd]")==pos
    if mobile:
        tap('保存并备份')
    else:
        ed.focus()
        p.keyboard.press('Control+s')
    expect(p.locator('.qf-status')).to_contain_text('已保存')
    updated=p.evaluate("""()=>[...h.paths.keys()].filter(k=>k.startsWith('sample.py')).map(k=>new TextDecoder().decode(h.read(k)))""")
    assert updated==[data.replace('\n','\r\n'),files['sample.py']],updated
    ok('Native textarea: caret, simulated composition events, toggle, save, CRLF and backup')
    open_file('long.py')
    tap('编辑')
    expect(p.locator('.qf-lit .qf-mirror')).to_be_visible()
    ed.evaluate('t=>t.scrollTop=t.scrollHeight')
    p.wait_for_function("()=>document.querySelector('.qf-mirror').scrollTop===document.querySelector('.qf-editor').scrollTop")
    assert ed.evaluate('t=>t.scrollTop')>0
    shot(p,'scroll')
    value=ed.input_value()+'\n# unsaved'
    import time
    start=time.monotonic()
    ed.fill(value)
    expect(p.locator('.qf-lit .qf-mirror')).to_be_visible()
    ok('260-line replacement recoloured',ms=round((time.monotonic()-start)*1000))
    assert ed.input_value()==value
    p.evaluate("h.external('long.py',new TextEncoder().encode('# changed'))")
    tap('保存并备份')
    expect(p.locator('.qf-status')).to_contain_text('外部更改')
    assert ed.input_value()==value and p.evaluate("new TextDecoder().decode(h.read('long.py'))")== '# changed'
    ok('Scrolled live overlay stays aligned; external update blocks saving and retains draft')

def large():
    for name in ['many.jsonl','large.html']:
        open_file(name)
        if name.endswith('html'):
            expect(p.locator('.qf-heading')).to_contain_text('开头预览')
            tap('查看完整源码')
        assert not p.locator('.qf-editor').count()
        assert not p.get_by_role('button',name='编辑',exact=True).count()
        result=p.evaluate("""async name=>{
          const pre=document.querySelector('.qf-raw'),input=document.querySelector('.qf-pages input');
          const next=document.querySelector('.qf-pages button:last-child'), parts=[],counts=[],times=[];
          while(true){
            parts.push(pre.textContent);counts.push(pre.childElementCount);
            if(next.disabled)break;
            const start=performance.now();
            next.click();
            while(input.disabled){
              if(performance.now()-start>4000)throw Error('page timeout');
              await new Promise(r=>setTimeout(r,5));
            }
            if(+input.value!==parts.length+1)throw Error('page did not advance');
            times.push(performance.now()-start);
          }
          const original=new TextDecoder().decode(h.read(name));
          return {exact:parts.join('')===original,pages:parts.length,minSpans:Math.min(...counts),maxSpans:Math.max(...counts),
              wholeReads:h.reads.filter(k=>k===name).length,peakMs:Math.round(Math.max(...times)),last:parts.at(-1).slice(-22)};
        }""",name)
        assert result['exact'] and result['minSpans']>0 and result['maxSpans']<=6000 and not result['wholeReads'],result
        expect(p.locator('.qf-status')).to_contain_text('已到末页')
        shot(p,'last-'+name.split('.')[-1])
        ok('Full paged reconstruction with highlights on every page',file=name,**result)
    open_file('mid.ts')
    tap('编辑')
    ed=p.locator('.qf-editor')
    assert ed.input_value()==files['mid.ts']
    expect(p.locator('.qf-meta').filter(has_text='长文编辑')).to_be_visible()
    assert not p.locator('.qf-lit').count()
    tap('取消')
    ok('Large editor uses one complete validated snapshot with plain input')

def browser_checks():
    open_file(demo)
    assert not p.locator('.qf-article :is(form,script,style,iframe,button,textarea,a,link)').count()
    assert not p.evaluate('handoffs.length || window.bad')
    shot(p,'static')
    tap('查看源码')
    a=p.locator('.qf-raw').text_content()
    assert p.locator('.qf-syn-tag').count()>5
    shot(p,'source')
    tap('下一页')
    b=p.locator('.qf-raw').text_content()
    assert a+b==sample.decode() and p.locator('.qf-syn-keyword').count()>10
    tap('编辑源码')
    ed=p.locator('.qf-editor')
    assert ed.input_value()==sample.decode()
    expect(p.locator('.qf-mirror span').first).to_be_attached()
    layout=p.evaluate("""()=>{
        let e=document.querySelector('.qf-editor'),m=document.querySelector('.qf-mirror');
        return {live:!!document.querySelector('.qf-lit'),editor:e.scrollHeight,mirror:m.scrollHeight,spans:m.childElementCount}
    }""")
    assert layout['live'],layout
    shot(p,'demo-editor')
    tap('取消')
    ok('Public 3.1 inert article; both source pages rejoin exactly, original edit value',**layout)
    action='在浏览器中打开原始 HTML'
    accept='信任并用系统打开'
    tap(action)
    shot(p,'confirm')
    p.get_by_role('button',name=accept,exact=True).evaluate("b=>b.click()")
    tap('返回简阅')
    assert not p.evaluate('handoffs.length')
    p.evaluate("delete app.openWithDefaultApp")
    tap(action)
    expect(p.locator('.qf-browser')).to_contain_text('文件管理器')
    assert not p.get_by_role('button',name=accept,exact=True).count()
    tap('返回简阅')
    p.evaluate("()=>{app.openWithDefaultApp=()=>Promise.reject(new Error('denied'))}")
    tap(action)
    tap(accept)
    expect(p.locator('.qf-browser')).to_contain_text('系统未能打开')
    tap('返回简阅')
    p.evaluate("()=>{app.openWithDefaultApp=dispatchOriginal}")
    open_file('short.html')
    tap(action)
    p.evaluate("h.external('short.html',new TextEncoder().encode('changed'),false)")
    tap(accept)
    expect(p.locator('.qf-browser')).to_contain_text('重新读取')
    tap('返回简阅')
    open_file('run.htm')
    tap(action)
    p.evaluate("h.vault.emit('modify',h.vault.getFileByPath('run.htm'))")
    tap(accept)
    expect(p.locator('.qf-browser')).to_contain_text('重新读取')
    tap('返回简阅')
    assert not p.evaluate('handoffs.length')
    ok('No dispatch on cancel, synthetic click, missing capability or stale file; rejected request explained')
    open_file(demo)
    tap(action)
    tap(accept)
    expect(p.locator('.qf-browser')).to_have_count(0)
    calls=p.evaluate('handoffs')
    assert calls==[[demo]],calls
    assert not p.evaluate('window.bad || document.querySelector("#entry")')
    ok('Trusted confirmation passes only the selected vault-relative HTML to the host double',arguments=len(calls[0]))
    # The test substitutes only the OS dispatch. The unaltered local file is
    # really loaded by a separate offline Chromium process after the request.
    target=out/'isolated-fixture'/calls[0][0]
    assert target==external and target.read_bytes()==sample
    second=pw.chromium.launch(**launch)
    ctx=second.new_context(**context_opts)
    q=ctx.new_page()
    monitor(q)
    # Managed Chromium disallows file: navigation. Supply the same UTF-8 document
    # offline without changing that policy or setting up any local server.
    q.set_content(target.read_bytes().decode('utf-8'))
    assert '3.1' in q.title()
    assert not q.evaluate('window.opener || window.h || window.app || window.require')
    bg=q.locator('body').evaluate("el=>getComputedStyle(el).backgroundColor")
    assert bg==('rgb(12, 25, 39)' if mobile else 'rgb(243, 246, 249)'),bg
    q.locator('#entry').fill('知\u200b识')
    expect(q.locator('#view')).to_have_text('知识')
    q.locator('#zero').click()
    expect(q.locator('#view')).to_have_text('知[ZWSP]识')
    q.locator('#zero').click()
    expect(q.locator('#view')).to_have_text('知识')
    q.locator('#tDiff').click()
    expect(q.locator('#tDiff')).to_have_attribute('aria-pressed','true')
    expect(q.locator('#view')).to_have_text('第 1 行 · 第 2 列[ZWSP] → 移除')
    expect(q.locator('#brief')).to_contain_text('移除 1 个零宽空格')
    shot(q,'external')
    ok('Separate Chromium loaded original CSS and JS; zero-width removal toggled, diff clicked',titleOfDemo=q.title(),css=bg,output=q.locator('#view').inner_text()[:130])
    second.close()

files={
    'example.sha256':'0'*64+'  example.zip\r\n'+'f'*64+' *second.bin\r\n',
    'example.sha256sum':'a'*64+'  demo.txt\n',
    'diagram.md':'```mermaid\nflowchart LR\nA --> B\n```', 'diagram.svg':'<svg/>',
    'sample.json':'{\n  "title": "清晨的湖岸 🌿",\n  "level": 42,\n  "active": true,\n  "tags": ["阅读", "收藏"],\n  "next": null\n}\n',
    'sample.py':'# 读取示例 · 保留原文\r\ndef greeting(name):\r\n    message = "你好，" + name\r\n    return message\r\n\r\nfor i in range(3):\r\n    print(greeting("晴天"))\r\n',
    'sample.sh':'#!/bin/sh\n# 天气记录\nexport WEATHER="晴"\nif test -n "$WEATHER"; then\n    echo $WEATHER\nfi\n',
    'short.html':'<!doctype html>\n<html lang="zh">\n<style>h1 { color: #15665e; }</style>\n<h1>简阅</h1>\n<script>const n=2; window.bad=true</script>\n<button onclick="bad()">Go</button>\n</html>',
    'run.htm':'<h1>trusted local change test</h1>',
    'client.ts':'const n: number = 2; // note', 'client.js':'let today = "rain";',
    'ui.css':'.card { color: #f00; }', 'map.xml':'<root lang="zh">你好</root>',
    'task.yaml':'weather: "晴" # note', 'query.sql':"SELECT * FROM files WHERE id = 12;",
    'malformed.json':'{"broken": "<img onerror=bad()>\n\t  true', 'notes.txt':'const s = "<x>";',
    'long.py':'print("晴天🌱", 42) # 备注\n'*260, demo:sample.decode(),
    'many.jsonl':'{"data":"开篇🌊'+'水'*100+'","n":1,"ok":true}\r\n',
    'large.html':'<p class="note">'+'雨'*130+'</p>\n',
    'mid.ts':'const length = 123;\n'*58000,
}
files['many.jsonl']=files['many.jsonl']*7400+'{"last":"END-完"}'
files['large.html']=files['large.html']*3200+'<footer>END-完</footer>'
with sync_playwright() as pw:
    launch={'executable_path':args.chrome,'headless':True,'args':['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND']}
    browser=pw.chromium.launch(**launch)
    report['engine']=browser.version
    for profile,mobile,width,height in [('android-touch-dark',True,360,740),('windows-mouse-light',False,1280,800)]:
        context_opts={'viewport':{'width':width,'height':height}, 'is_mobile':mobile,'has_touch':mobile,'offline':True,
            'locale':'zh-CN','device_scale_factor':1,'color_scheme':'dark' if mobile else 'light'}
        context=browser.new_context(**context_opts)
        p=context.new_page()
        boot()
        reading()
        editing()
        large()
        browser_checks()
        p.evaluate("()=>{h.unmount();urls.forEach(u=>URL.revokeObjectURL(u))}")
        context.close()
    browser.close()
assert not report['errors'] and not report['network'],report
(out/'feedback.json').write_text(json.dumps(report,indent=2,ensure_ascii=False)+'\n')
print('PASS no external traffic or uncaught page errors')
