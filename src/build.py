import base64
h=open('page.html').read();h=h.replace('/*DEMO*/',base64.b64encode(open('demo/demo.gba','rb').read()).decode()).replace('/*CORE*/',open('core.js').read())
open('index.html','w').write(h);print(len(h))
