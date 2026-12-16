import math, random, colorsys, sys
from PIL import Image, ImageDraw, ImageFilter
out='/home/claude/qa/ytt/site/art/'
def grad(w,h,stops):
    im=Image.new('RGB',(1,h)); px=im.load()
    for y in range(h):
        t=y/(h-1)
        for i in range(len(stops)-1):
            a,b=stops[i],stops[i+1]
            if a[0]<=t<=b[0]:
                k=(t-a[0])/(b[0]-a[0]); px[0,y]=tuple(int(a[1][j]+(b[1][j]-a[1][j])*k) for j in range(3)); break
    return im.resize((w,h))
def hx(s): return tuple(int(s[i:i+2],16) for i in (0,2,4))
def ridge(d,w,h,base,amp,col,seed,rough=5):
    r=random.Random(seed); ph=[r.random()*6.28 for _ in range(rough)]; fr=[(i+1)*r.uniform(.7,1.4) for i in range(rough)]
    pts=[(x,base-amp*sum(math.sin(x/w*6.28*fr[i]+ph[i])/(i+1.4) for i in range(rough))) for x in range(0,w+4,4)]
    d.polygon(pts+[(w,h),(0,h)],fill=col)
def scene(name,w,h,sky,sun,layers,seed,stars=0,water=False):
    S=2; W,H=w*S,h*S
    im=grad(W,H,[(p,hx(c)) for p,c in sky]); d=ImageDraw.Draw(im); r=random.Random(seed)
    for _ in range(stars):
        x,y,s=r.random()*W,r.random()*H*.6,r.choice([1,1,2,3]); d.ellipse([x,y,x+s,y+s],fill=(255,255,255))
    if sun:
        sx,sy,sr,c=sun; glow=Image.new('RGB',(W,H)); g=ImageDraw.Draw(glow); g.ellipse([sx*W-sr*H*2.2,sy*H-sr*H*2.2,sx*W+sr*H*2.2,sy*H+sr*H*2.2],fill=tuple(v//3 for v in hx(c)))
        from PIL import ImageChops
        im=ImageChops.add(im,glow.filter(ImageFilter.GaussianBlur(H*.09))); d=ImageDraw.Draw(im); d.ellipse([sx*W-sr*H,sy*H-sr*H,sx*W+sr*H,sy*H+sr*H],fill=hx(c))
    for i,(b,a,c) in enumerate(layers): ridge(d,W,H,b*H,a*H,hx(c),seed+i)
    im.resize((w,h),Image.LANCZOS).save(out+name+'.jpg',quality=90)
scene('alps',1280,720,[(0,'1b2a5e'),(.45,'7c5a9b'),(.75,'f2a07b'),(1,'ffd9a0')],(.68,.58,.055,'fff1cf'),[(.66,.07,'6d5a8f'),(.76,.08,'43406f'),(.88,.06,'221f45')],3,40)
scene('sea',1280,720,[(0,'0b3a5c'),(.5,'2b86a3'),(.62,'bfe3df'),(.63,'1a6b87'),(1,'062c44')],(.3,.4,.07,'fff7de'),[(.95,.03,'04202f')],8)
scene('night',1280,720,[(0,'050716'),(.6,'141c4a'),(1,'3b3a7a')],(.8,.22,.045,'f3f1e6'),[(.72,.05,'151a3d'),(.84,.06,'0b0f28')],12,260)
scene('desert',1280,720,[(0,'f3c98b'),(.6,'f7e3c1'),(1,'e9b98a')],(.5,.4,.06,'fffaf0'),[(.62,.05,'d99a66'),(.76,.06,'bd7348'),(.9,.05,'8b4a2f')],20)
scene('forest',1280,720,[(0,'cfe8e4'),(.6,'8fc3b4'),(1,'4d8c7d')],None,[(.5,.06,'7ab3a3'),(.64,.08,'3f8072'),(.78,.08,'1f594f'),(.92,.06,'0b332e')],33)
scene('city',1280,720,[(0,'2a0f3d'),(.55,'a2325e'),(1,'ff8b5e')],(.5,.62,.11,'ffd46b'),[],41,30)
scene('snow',1280,720,[(0,'9cc3ea'),(1,'f4f9ff')],(.2,.25,.05,'ffffff'),[(.6,.1,'b9cfe6'),(.74,.08,'dfeaf5'),(.9,.04,'ffffff')],55)
# round covers for songs
for n,a,b,c in [('vinyl','f97316','7c2d12','fde68a'),('wave','0ea5e9','1e1b4b','a5f3fc'),('bloom','ec4899','4c0519','fbcfe8')]:
    S=2; w=720*S; im=grad(w,w,[(0,hx(a)),(1,hx(b))]); d=ImageDraw.Draw(im)
    if n=='vinyl':
        for i in range(9): r=w*(.42-i*.035); d.ellipse([w/2-r,w/2-r,w/2+r,w/2+r],outline=hx(c),width=5)
        d.ellipse([w*.44]*2+[w*.56]*2,fill=hx(c))
    elif n=='wave':
        for i in range(15): y=w*(.2+i*.045); d.line([(x,y+math.sin(x/w*9+i*.5)*w*.035) for x in range(0,w,6)],fill=hx(c),width=7)
    else:
        for i in range(12):
            t=i/12*6.283; x,y=w/2+math.cos(t)*w*.17,w/2+math.sin(t)*w*.17; r=w*.14; d.ellipse([x-r,y-r,x+r,y+r],outline=hx(c),width=8)
    im.resize((720,720),Image.LANCZOS).save(out+n+'.jpg',quality=90)
S=2; W,H=720*S,1280*S
im=grad(W,H,[(0,hx('0f172a')),(.5,hx('7c3aed')),(1,hx('f472b6'))]); d=ImageDraw.Draw(im)
for i in range(7): r=W*(.12+i*.055); d.ellipse([W/2-r,H*.4-r,W/2+r,H*.4+r],outline=(255,255,255),width=5)
ridge(d,W,H,H*.8,H*.05,hx('1e1b4b'),5); im.resize((720,1280),Image.LANCZOS).save(out+'tall.jpg',quality=90)
