h=open('index.html').read()
def r(a,b):
    global h
    assert h.count(a)==1,(a,h.count(a)); h=h.replace(a,b)
r('user-scalable=no">','user-scalable=no,viewport-fit=cover">\n<link rel="manifest" href="manifest.webmanifest">\n<link rel="icon" href="icon-192.png">\n<link rel="apple-touch-icon" href="icon-180.png">\n<meta name="apple-mobile-web-app-capable" content="yes">\n<meta name="mobile-web-app-capable" content="yes">\n<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">\n<meta name="apple-mobile-web-app-title" content="GBA">\n<meta name="theme-color" content="#f27a5f">')
r('<div id="unit">','<style>#unit{padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)}.in{padding-bottom:calc(26px + env(safe-area-inset-bottom))}#glass canvas{max-height:100%}</style>\n<div id="unit">')
a=h.index("window.claude?.use?.('downloads')");b=h.index('\n',a)
h=h[:a]+"""$('savout').hidden = false; $('savout').onclick = () => { const s = gba.getSave(); if (!s.length) return fail(Error('這個遊戲沒有存檔功能')); const f = new File([s], cur.name + '.sav', { type: 'application/octet-stream' }), dl = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(f); a.download = f.name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); }; if (/iP(hone|ad)/.test(navigator.userAgent) && navigator.canShare?.({ files: [f] })) navigator.share({ files: [f] }).catch(e => { if (e.name !== 'AbortError') dl(); }); else dl(); };
navigator.storage?.persist?.().catch(() => { }); navigator.serviceWorker?.register('sw.js').catch(() => { });"""+h[b:]
open('site/index.html','w').write(h)
import json
json.dump({"name":"GBA 模擬器","short_name":"GBA","lang":"zh-Hant","id":"./","start_url":"./","scope":"./","display":"standalone","background_color":"#e4593f","theme_color":"#f27a5f","icons":[{"src":"icon-192.png","sizes":"192x192","type":"image/png"},{"src":"icon-512.png","sizes":"512x512","type":"image/png"},{"src":"icon-512.png","sizes":"512x512","type":"image/png","purpose":"maskable"}]},open('site/manifest.webmanifest','w'),ensure_ascii=False,indent=1)
open('site/sw.js','w').write("""const C='gba-v1',F=['./','manifest.webmanifest','icon-192.png','icon-180.png','icon-512.png'];
self.addEventListener('install',e=>e.waitUntil(caches.open(C).then(c=>c.addAll(F)).then(()=>self.skipWaiting())));
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x.startsWith('gba-')&&x!==C).map(x=>caches.delete(x)))).then(()=>self.clients.claim())));
// Network first, so updates arrive; the cached copy is used when offline.
self.addEventListener('fetch',e=>{const u=new URL(e.request.url);if(e.request.method!=='GET'||u.origin!==location.origin)return;
e.respondWith(fetch(e.request).then(r=>{if(r.ok){const k=r.clone();e.waitUntil(caches.open(C).then(c=>c.put(e.request,k)))}return r}).catch(()=>caches.match(e.request,{ignoreSearch:true}).then(r=>r||(e.request.mode==='navigate'?caches.match('./'):Response.error()))))});
""")
open('site/README.md','w').write("""# GBA 模擬器

在瀏覽器執行的 Game Boy Advance 模擬器，可加入手機主畫面，離線也能玩。

- 手機開啟：https://eastsheep.github.io/gba-emulator/
- 支援 `.gba` 與 `.zip`，遊戲檔與存檔只留在裝置上，不會上傳
- 遊戲內建存檔自動保存，另有 3 格即時存檔，可匯入與匯出 `.sav`
- 內建原創示範遊戲 Star Drift，原始碼在 `src/demo`

本專案不提供任何遊戲 ROM 或 Nintendo BIOS，與 Nintendo 無關。

## 原始碼

- `index.html`：完成的單頁程式
- `src/core.js`：模擬器核心（CPU、畫面、音效、存檔）
- `src/demo`：示範遊戲
""")
from PIL import Image,ImageDraw
n=2048;im=Image.new('RGB',(n,n));d=ImageDraw.Draw(im)
for y in range(n):
    t=y/n;d.line([(0,y),(n,y)],fill=tuple(int(a+(b-a)*t) for a,b in zip((246,134,106),(190,64,42))))
s=Image.open('demo/d90.png').convert('RGB')
R=lambda b,r,f:d.rounded_rectangle([int(v*n) for v in b],int(r*n),fill=f)
R((.18,.2,.82,.64),.06,(29,26,32))
import subprocess
art=Image.open('u5.png')
sc=Image.open('icon_src.png').convert('RGB').resize((int(.56*n),int(.36*n)),Image.NEAREST);im.paste(sc,(int(.22*n),int(.24*n)))
for b in((.2,.735,.4,.795),(.27,.665,.33,.865)):R(b,.015,(47,42,51))
for x,y in((.58,.79),(.74,.73)):
    d.ellipse([int((x-.062)*n),int((y-.05)*n),int((x+.062)*n),int((y+.074)*n)],fill=(140,42,26));d.ellipse([int((x-.062)*n),int((y-.062)*n),int((x+.062)*n),int((y+.062)*n)],fill=(255,201,77))
for k in(180,192,512):im.resize((k,k),Image.LANCZOS).save(f'site/icon-{k}.png')
