#include "art.h"
typedef unsigned short u16;typedef unsigned u32;typedef volatile u16 vu16;typedef volatile u32 vu32;
#define R16(a) (*(vu16*)(0x4000000+(a)))
#define R32(a) (*(vu32*)(0x4000000+(a)))
#define VR ((vu16*)0x6000000)
#define SR ((volatile unsigned char*)0xE000000)
static vu16 oam[512];static int scr,best,lives,state,t,inv;static u32 rs;
static int px,py,vx,vy;typedef struct{int x,y,vy,a,k,on;}Ob;static Ob o[12];
static const short sn[17]={0,50,98,142,181,213,237,251,256,251,237,213,181,142,98,50,0};
static int sine(int a){a&=255;int s=a&128?-1:1;a&=127;int i=a>>3,f=a&7;return s*(sn[i]+((sn[i+1]-sn[i])*f>>3));}
static u32 rnd(void){rs^=rs<<13;rs^=rs>>17;rs^=rs<<5;return rs>>1;}
static void cp(u32 d,const void*s,int n){R32(0xD4)=(u32)s;R32(0xD8)=d;R32(0xDC)=0x84000000|(n>>2);}
__attribute__((target("arm"),noinline)) static void isr(void){u16 f=R16(0x202);*(vu16*)0x3007FF8|=f;R16(0x202)=f;}
static void text(int x,int y,const char*s){for(;*s;s++,x++)VR[0xE000/2+y*32+x]=*s-32;}
static void num(int x,int y,int v){char b[7];b[6]=0;for(int i=5;i>=0;i--){b[i]='0'+v%10;v/=10;}text(x,y,b);}
static void clr(void){for(int i=0;i<640;i++)VR[0xE000/2+i]=0;}
static int sl;static void sfx(const signed char*s,int n){R16(0xC6)=0;R16(0x102)=0;R16(0x82)=(R16(0x82)&0x00ff)|0x0B00;R32(0xBC)=(u32)s;R32(0xC0)=0x40000A0;R16(0x100)=65536-2048;R16(0xC6)=0xB640;R16(0x102)=0x80;sl=n*60/8192;}
#define N(f) (2048-131072/(f))
static const u16 mel[32]={N(440),0,N(523),N(659),0,N(587),N(523),0,N(392),0,N(494),N(587),0,N(523),N(494),0,N(349),0,N(440),N(523),0,N(659),N(698),0,N(659),0,N(587),N(494),0,N(523),N(494),N(392)};
static const u16 bas[4]={N(110),N(98),N(87),N(98)};
static void music(void){if(t%9)return;int i=t/9&31;if(mel[i]){R16(0x60)=0;R16(0x62)=0xA380;R16(0x64)=0x8000|mel[i];}if(!(i&1)){R16(0x68)=0x8280;R16(0x6C)=0x8000|(bas[i>>3]+(i&2?(2048-bas[i>>3])/2:0));}if(i&1){R16(0x78)=0x3100;R16(0x7C)=0x8011;}}
static void spawn(Ob*q){q->x=(rnd()%208)<<8;q->y=-(int)(40+rnd()%170)<<8;q->vy=200+rnd()%220+scr/2;if(q->vy>900)q->vy=900;q->a=rnd()&255;q->k=rnd()%5<2;q->on=1;}
static void begin(void){scr=0;lives=3;inv=90;px=104<<8;py=112<<8;vx=vy=0;for(int i=0;i<9;i++)spawn(o+i);clr();text(1,1,"SCORE");text(20,1,"LIVES");}
static void spr(int i,int x,int y,int a0,int a1,int a2){oam[i*4]=(y&255)|a0;oam[i*4+1]=(x&511)|a1;oam[i*4+2]=a2;}
int main(void){rs=12345;
 *(vu32*)0x3007FFC=(u32)isr;R16(0x204)=0x4317;
 cp(0x6000000,t_neb,sizeof t_neb);cp(0x600C000,t_font,sizeof t_font);cp(0x6010000,t_ship,sizeof t_ship);cp(0x6010200,t_rock,sizeof t_rock);cp(0x6010400,t_small,sizeof t_small);
 for(int i=0;i<1024;i++){VR[0xF000/2+i]=m_neb[i];VR[0xF800/2+i]=(rnd()%9)?0x1000:0x1040+(rnd()&3);}
 vu16*P=(vu16*)0x5000000;for(int i=0;i<16;i++){P[i]=0;P[32+i]=p_neb[i];P[256+i]=p_ship[i];P[272+i]=p_rock[i];P[288+i]=p_small[i];P[304+i]=0;}
 P[0]=0x0820;P[1]=0x7fff;P[2]=0x1403;P[17]=0x7fff;P[19]=0x7fff;P[20]=0x4e52;
 R16(0x8)=0x1C0C;R16(0xC)=0x1F0D;R16(0xE)=0x1E02|0;
 for(int i=0;i<1024;i++)VR[0xF000/2+i]|=0x2000;
 R16(0x84)=0x80;R16(0x80)=0xBB55;R16(0x82)=2;
 SR[0]==0x5A?(best=SR[1]|SR[2]<<8):(best=0);
 R16(0x4)=8;R16(0x200)=1;R16(0x208)=1;state=0;text(10,6,"STAR DRIFT");text(9,13,"PRESS START");text(9,16,"BEST");num(14,16,best);
 for(int i=0;i<9;i++){spawn(o+i);o[i].y=(rnd()%150)<<8;}px=104<<8;py=116<<8;
 u16 pk=0;R16(0)=0x1D40;
 for(;;){
  __asm__ volatile("swi 5":::"r0","r1","r2","r3","memory");
  cp(0x7000000,(void*)oam,1024);
  u16 k=~R16(0x130)&1023,nk=k&~pk;pk=k;t++;rnd();music();if(sl&&!--sl){R16(0xC6)=0;R16(0x102)=0;}
  R16(0x1E)=-(t>>2);R16(0x16)=-(t);R16(0x1C)=px>>12;R16(0x14)=px>>11;
  if(state!=1){if(nk&8||nk&1){state=1;begin();}else if(state==0){for(int x=9;x<20;x++)VR[0xE000/2+13*32+x]=t&32?0:"PRESS START"[x-9]-32;}}
  if(state==1){int ac=k&1?70:44;if(k&32)vx-=ac;if(k&16)vx+=ac;if(k&64)vy-=ac;if(k&128)vy+=ac;vx-=vx>>4;vy-=vy>>4;px+=vx;py+=vy;
   if(px<0)px=vx=0;if(px>208<<8){px=208<<8;vx=0;}if(py<16<<8){py=16<<8;vy=0;}if(py>124<<8){py=124<<8;vy=0;}if(inv)inv--;num(7,1,scr);VR[0xE000/2+32+26]=lives+16;}
  for(int i=0;i<128;i++)oam[i*4]=0x200;
  int sx=px>>8,sy=py>>8;if(!(inv&4)&&state!=2){spr(0,sx,sy,0,0x8000,0x400);spr(1,sx+8,sy+27,0,0x4000,0x2400|(t&4?32:36));}
  for(int i=0;i<9;i++){Ob*q=o+i;q->y+=q->vy;q->a+=q->k?3:2;if(q->y>170<<8)spawn(q);int x=q->x>>8,y=q->y>>8;
   if(y>-40&&y<164){if(q->k){spr(2+i,x,y,0,0x4000,0x2400|40);}else{spr(2+i,x-16,y-16,0x300,0x8000|i<<9,0x1400|16);}}
   int c=sine(q->a+64),s=sine(q->a);oam[i*16+3]=c;oam[i*16+7]=s;oam[i*16+11]=-s;oam[i*16+15]=c;
   if(state==1){int z=q->k?8:16,dx=x+z-sx-16,dy=y+z-sy-16;int r=q->k?19:22;if(dx*dx+dy*dy<r*r){if(q->k){scr+=10;spawn(q);sfx(s_gem,1600);}else if(!inv){sfx(s_hit,3600);spawn(q);inv=100;if(!--lives){state=2;if(scr>best){best=scr;SR[1]=best;SR[2]=best>>8;SR[0]=0x5A;}clr();text(10,7,"GAME OVER");text(9,10,"SCORE");num(15,10,scr);text(9,12,"BEST");num(15,12,best);text(9,15,"PRESS START");}}}}}
 }}
