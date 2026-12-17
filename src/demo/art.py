import math,random
from PIL import Image,ImageDraw,ImageFilter
random.seed(7)
out=[]
def c15(c): return (c[0]>>3)|(c[1]>>3)<<5|(c[2]>>3)<<10
def arr(t,n,v): out.append("const %s %s[]={%s};"%(t,n,','.join(map(str,v))))
def quant(im,n=15):
    a=im.getchannel('A');rgb=im.convert('RGB');q=rgb.quantize(n,dither=0);pal=q.getpalette()[:n*3];pal+=[0]*(n*3-len(pal))
    idx=[(p+1 if al>127 else 0) for p,al in zip(q.getdata(),a.getdata())]
    return idx,[0]+[c15(pal[i*3:i*3+3]) for i in range(n)]
def tiles(idx,w,h):
    b=[]
    for ty in range(0,h,8):
        for tx in range(0,w,8):
            for y in range(8):
                v=0
                for x in range(8): v|=idx[(ty+y)*w+tx+x]<<(4*x)
                b.append(v)
    return b
S=8
def canvas(n): return Image.new('RGBA',(n*S,n*S),(0,0,0,0))
def fin(im,n): return im.resize((n,n),Image.LANCZOS)
def sc(*p): return [(x*S,y*S) for x,y in p]
# ship, facing up, lit from upper left
im=canvas(32);d=ImageDraw.Draw(im)
d.polygon(sc((16,10),(30,25),(30,28),(19,24)),fill=(38,96,120));d.polygon(sc((16,10),(2,25),(2,28),(13,24)),fill=(78,176,186))
d.polygon(sc((16,14),(27,25),(19,23)),fill=(28,70,96));d.polygon(sc((2,25),(13,17),(12,20),(2,27)),fill=(170,232,220))
d.polygon(sc((16,1),(21,12),(21,26),(16,29),(11,26),(11,12)),fill=(206,214,208));d.polygon(sc((16,1),(21,12),(21,26),(16,29)),fill=(140,150,160))
d.ellipse([13*S,9*S,19*S,18*S],fill=(230,92,60));d.ellipse([14*S,10*S,17*S,14*S],fill=(255,196,140))
d.rectangle([12*S,26*S,20*S,28*S],fill=(62,66,84))
i,p=quant(fin(im,32));arr('unsigned','t_ship',tiles(i,32,32));arr('unsigned short','p_ship',p)
# flame 16x16 x2 frames
b=[]
for f in (13,9):
    im=canvas(16);d=ImageDraw.Draw(im);d.polygon(sc((4,0),(12,0),(8,f+2)),fill=(232,100,44));d.polygon(sc((5.5,0),(10.5,0),(8,f-2)),fill=(255,214,110));b.append(fin(im,16))
two=Image.new('RGBA',(16,32));two.paste(b[0],(0,0));two.paste(b[1],(0,16))
gem=canvas(16);d=ImageDraw.Draw(gem)
d.polygon(sc((8,1),(14,7),(8,15),(2,7)),fill=(245,184,52));d.polygon(sc((8,1),(2,7),(8,7)),fill=(255,240,170));d.polygon(sc((8,1),(14,7),(8,7)),fill=(255,214,96));d.polygon(sc((8,7),(14,7),(8,15)),fill=(204,120,30))
al=Image.new('RGBA',(16,48));al.paste(two,(0,0));al.paste(fin(gem,16),(0,32))
i,p=quant(al);arr('unsigned','t_small',tiles(i,16,48));arr('unsigned short','p_small',p)
im=canvas(32);d=ImageDraw.Draw(im);pts=[(16+math.cos(a*math.pi/6)*(r:=random.uniform(11.5,15)),16+math.sin(a*math.pi/6)*r) for a in range(12)]
m=Image.new('L',im.size,0);ImageDraw.Draw(m).polygon(sc(*pts),fill=255)
t=Image.new('RGBA',im.size,(84,64,84,255));dd=ImageDraw.Draw(t);dd.ellipse([-4*S,-5*S,25*S,24*S],fill=(140,108,112));dd.ellipse([0,-1*S,18*S,17*S],fill=(190,152,138))
for x,y,r in((11,10,3),(21,16,4),(12,21,3),(20,7,2)): dd.ellipse([(x-r)*S,(y-r)*S,(x+r)*S,(y+r)*S],fill=(72,52,74));dd.ellipse([(x-r+1.2)*S,(y-r+1.2)*S,(x+r)*S,(y+r)*S],fill=(120,90,100))
im.paste(t,(0,0),m)
i,p=quant(fin(im,32));arr('unsigned','t_rock',tiles(i,32,32));arr('unsigned short','p_rock',p)
# nebula 256x256, wraps
def noise(n):
    g=[[random.random() for _ in range(n)] for _ in range(n)]
    def f(x,y):
        x=x*n/256;y=y*n/256;a=int(x);b=int(y);u=x-a;v=y-b;u=u*u*(3-2*u);v=v*v*(3-2*v);G=lambda i,j:g[j%n][i%n]
        return (G(a,b)*(1-u)+G(a+1,b)*u)*(1-v)+(G(a,b+1)*(1-u)+G(a+1,b+1)*u)*v
    return f
N=[noise(k) for k in(4,8,16,32)];W=[.5,.27,.15,.08]
ramp=[(8,10,30),(10,14,38),(14,18,48),(18,24,58),(26,32,70),(34,40,84),(48,48,98),(66,56,110),(88,66,120),(114,78,126),(142,92,128),(170,112,128),(200,140,132),(255,226,190),(255,255,255)]
bay=[0,8,2,10,12,4,14,6,3,11,1,9,15,7,13,5]
idx=[]
for y in range(256):
    for x in range(256):
        v=sum(w*f(x,y) for w,f in zip(W,N));v=max(0,(v-.36)/.42);v=v**1.25*12+(bay[(y&3)*4+(x&3)]/16-.5)*.9
        idx.append(1+max(0,min(12,int(v+.5))))
for _ in range(90): idx[random.randrange(65536)]=random.choice([14,14,15])
T=tiles(idx,256,256);seen={};mp=[];tt=[]
for k in range(1024):
    t=tuple(T[k*8:k*8+8]);
    if t not in seen: seen[t]=len(seen);tt+=t
    mp.append(seen[t])
arr('unsigned','t_neb',tt);arr('unsigned short','m_neb',mp);arr('unsigned short','p_neb',[0]+[c15(c) for c in ramp]);print(len(seen))
# font 5x7
F={'A':'01110 10001 10001 11111 10001 10001 10001','B':'11110 10001 10001 11110 10001 10001 11110','C':'01110 10001 10000 10000 10000 10001 01110','D':'11110 10001 10001 10001 10001 10001 11110','E':'11111 10000 10000 11110 10000 10000 11111','F':'11111 10000 10000 11110 10000 10000 10000','G':'01110 10001 10000 10111 10001 10001 01111','I':'01110 00100 00100 00100 00100 00100 01110','L':'10000 10000 10000 10000 10000 10000 11111','M':'10001 11011 10101 10101 10001 10001 10001','O':'01110 10001 10001 10001 10001 10001 01110','P':'11110 10001 10001 11110 10000 10000 10000','R':'11110 10001 10001 11110 10100 10010 10001','S':'01111 10000 10000 01110 00001 00001 11110','T':'11111 00100 00100 00100 00100 00100 00100','V':'10001 10001 10001 10001 10001 01010 00100','H':'10001 10001 10001 11111 10001 10001 10001','N':'10001 11001 10101 10011 10001 10001 10001','U':'10001 10001 10001 10001 10001 10001 01110',
'0':'01110 10001 10011 10101 11001 10001 01110','1':'00100 01100 00100 00100 00100 00100 01110','2':'01110 10001 00001 00010 00100 01000 11111','3':'11111 00010 00100 00010 00001 10001 01110','4':'00010 00110 01010 10010 11111 00010 00010','5':'11111 10000 11110 00001 00001 10001 01110','6':'00110 01000 10000 11110 10001 10001 01110','7':'11111 00001 00010 00100 01000 01000 01000','8':'01110 10001 10001 01110 10001 10001 01110','9':'01110 10001 10001 01111 00001 00010 01100'}
f=[0]*8*64
for c,g in F.items():
    k=ord(c)-32
    px=[[0]*8 for _ in range(8)]
    for y,r in enumerate(g.split()):
        for x,b in enumerate(r):
            if b=='1': px[y][x+1]=1
            if b=='1' and px[y+1][x+2]==0: px[y+1][x+2]=2
    for y,r in enumerate(g.split()):
        for x,b in enumerate(r):
            if b=='1': px[y][x+1]=1
    for y in range(8): f[k*8+y]=sum(px[y][x]<<(4*x) for x in range(8))
# star tiles 64.. 4 variants
st=[]
for a in([(3,3,3)],[(5,2,4)],[(1,6,4),(6,1,3)],[(3,3,3),(2,3,4),(4,3,4),(3,2,4),(3,4,4)]):
    px=[[0]*8 for _ in range(8)]
    for x,y,v in a: px[y][x]=v
    st+=[sum(px[y][x]<<(4*x) for x in range(8)) for y in range(8)]
arr('unsigned','t_font',f+st)
arr('signed char','s_gem',[int(90*math.exp(-i/500)*(1 if math.sin(2*math.pi*i*(880 if i<500 else 1320)/8192)>0 else -1)*.6) for i in range(1600)]+[0]*16)
arr('signed char','s_hit',[int(120*math.exp(-i/900)*random.uniform(-1,1)) for i in range(3600)]+[0]*16)
open('art.h','w').write('\n'.join(out))
