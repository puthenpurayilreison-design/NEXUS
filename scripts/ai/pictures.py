"""Can the look of a picture say that a model made it? Tried, measured, and not used in NEXUS (see inspect/ai/picture.rs).

Statistics of what is left when each dot is guessed from its neighbours, in threes, as in the literature on hidden messages.
Learned from every collection but two (one of models, one of photos) and tried on those two, for all pairs.
Needs: numpy, opencv, scikit-learn, gcc; the collections named in pictures_sets.py under /tmp/ai/pics.

    python3 pictures.py
"""
import subprocess, tempfile, os
C = r'''// residual statistics of a picture: what is left when each dot is guessed from its neighbours, counted in threes
#include <stdlib.h>
#include <string.h>
#include <math.h>
static inline int q(int v,int d){ int s=v<0?-1:1; v=(abs(v)+d/2)/d; if(v>2)v=2; return s*v+2; }
// residual kinds: 0 h1,1 v1 (merged) ; 2 second order h/v ; 3 square 3x3 ; 4 5x5
void feat(const unsigned char*rgb,int w,int h,float*out){
  int n=w*h; short*p[3]; for(int c=0;c<3;c++)p[c]=malloc(n*2);
  for(int i=0;i<n;i++){int r=rgb[3*i],g=rgb[3*i+1],b=rgb[3*i+2]; p[0][i]=(77*r+150*g+29*b+128)>>8; p[1][i]=(short)(r-g); p[2][i]=(short)(b-g);}
  short*e=malloc(n*2); int o=0;
  #define AT(c,x,y) p[c][(y)*w+(x)]
  for(int c=0;c<3;c++) for(int k=0;k<4;k++){
    if(c>0&&(k==1)) {continue;}
    for(int dir=0;dir<2;dir++){
      memset(e,0,n*2);
      for(int y=2;y<h-2;y++)for(int x=2;x<w-2;x++){int v,a;
        if(k==0) v= dir? AT(c,x,y+1)-AT(c,x,y):AT(c,x+1,y)-AT(c,x,y);
        else if(k==1) v= dir? AT(c,x,y-1)-2*AT(c,x,y)+AT(c,x,y+1):AT(c,x-1,y)-2*AT(c,x,y)+AT(c,x+1,y);
        else if(k==2) { a=2*(AT(c,x-1,y)+AT(c,x+1,y)+AT(c,x,y-1)+AT(c,x,y+1))-(AT(c,x-1,y-1)+AT(c,x+1,y-1)+AT(c,x-1,y+1)+AT(c,x+1,y+1)); v=a-4*AT(c,x,y);}
        else { v=-12*AT(c,x,y); v+=8*(AT(c,x-1,y)+AT(c,x+1,y)+AT(c,x,y-1)+AT(c,x,y+1)) -6*(AT(c,x-1,y-1)+AT(c,x+1,y-1)+AT(c,x-1,y+1)+AT(c,x+1,y+1)) -2*(AT(c,x-2,y)+AT(c,x+2,y)+AT(c,x,y-2)+AT(c,x,y+2)) +2*(AT(c,x-1,y-2)+AT(c,x+1,y-2)+AT(c,x-2,y-1)+AT(c,x+2,y-1)+AT(c,x-2,y+1)+AT(c,x+2,y+1)+AT(c,x-1,y+2)+AT(c,x+1,y+2)) -(AT(c,x-2,y-2)+AT(c,x+2,y-2)+AT(c,x-2,y+2)+AT(c,x+2,y+2)); v=-v;}
        e[y*w+x]=v; }
      int d= k==0?1: k==1?2: k==2?4:12;
      float*f=out+o; if(dir==0)memset(f,0,125*4);
      double cnt=0;
      for(int y=2;y<h-2;y++)for(int x=2;x<w-4;x++){
        int A,B,C; int yy=y; if(dir&&y>=h-4)break;
        if(!dir){A=e[yy*w+x];B=e[yy*w+x+1];C=e[yy*w+x+2];}else{A=e[yy*w+x];B=e[(yy+1)*w+x];C=e[(yy+2)*w+x];}
        f[q(A,d)*25+q(B,d)*5+q(C,d)]+=1; cnt++; }
      if(dir){double s=0; for(int i=0;i<125;i++)s+=f[i]; for(int i=0;i<125;i++)f[i]=f[i]/s;
        // the sign and the direction do not matter
        float g[125]; for(int i=0;i<5;i++)for(int j=0;j<5;j++)for(int l=0;l<5;l++) g[i*25+j*5+l]=(f[i*25+j*5+l]+f[l*25+j*5+i]+f[(4-i)*25+(4-j)*5+4-l]+f[(4-l)*25+(4-j)*5+4-i])/4;
        for(int i=0;i<125;i++)f[i]=sqrtf(g[i]); }
    }
    o+=125; }
  for(int c=0;c<3;c++)free(p[c]); free(e);
}
'''
SO = os.path.join(tempfile.gettempdir(), 'nexus_feat.so')
subprocess.run(['gcc', '-O3', '-march=native', '-ffast-math', '-shared', '-fPIC', '-x', 'c', '-', '-o', SO, '-lm'], input=C.encode(), check=True)
import sys,glob,os,json,ctypes,numpy as np,cv2,random,re
from concurrent.futures import ProcessPoolExecutor
L=ctypes.CDLL(SO); N=125*(4+3+3)
def feat(a):
    a=np.ascontiguousarray(a[:,:,::-1]); out=np.zeros(N,np.float32); L.feat(a.ctypes.data_as(ctypes.c_void_p),a.shape[1],a.shape[0],out.ctypes.data_as(ctypes.c_void_p)); return out
def files():
    r=[]
    P='/tmp/ai/pics/'
    def said(d): return {x['file'] for x in json.load(open(P+d+'.json')) if (x.get('found') or {}).get('said_ai')}
    for d,g in (('a1111','sd1'),('comfy','comfy')): r+=[(P+d+'/'+f,1,g) for f in sorted(said(d)) if 'webp' not in f and not re.search('upscale|unclip_example_images|video|wan',f)]
    r+=[(p,1,'gpt4o') for p in glob.glob(P+'gpt4o/cases/**/*.png',recursive=True)+glob.glob(P+'gpt4o/gpt-image-1/**/*output*.png',recursive=True)]
    r+=[(p,1,'nano') for p in glob.glob(P+'nano2/images/**/*',recursive=True) if re.search(r'output|result',p) and p.endswith(('png','jpg'))]
    r+=[(p,1,'release') for p in glob.glob(P+'rel/sd/assets/**/*.png',recursive=True)+glob.glob(P+'rel/flux/assets/*.jpg')+glob.glob(P+'rel/pix/asset/images/*.png')+glob.glob(P+'rel/sgm/assets/*.jpg')]
    r+=[(p,0,'kodak') for p in glob.glob(P+'kodak/**/*.png',recursive=True)]
    r+=[(p,0,'exs') for p in glob.glob('/tmp/ref/exs/jpg/**/*.jpg',recursive=True)]
    r+=[(p,0,'imnet') for p in sorted(glob.glob(P+'imnet/*.JPEG'))[::2]]
    r+=[(p,0,'bsds') for p in sorted(glob.glob(P+'bsds/**/images/**/*.jpg',recursive=True))[::2]]
    r+=[(p,0,'sample') for p in sorted(glob.glob(P+'sample/**/*.jpg',recursive=True))[::3]]
    return r
def one(t):
    p,y,g=t; a=cv2.imread(p,cv2.IMREAD_COLOR)
    if a is None or min(a.shape[:2])<256: return None
    rnd=random.Random(p); out=[]
    h,w=a.shape[:2]
    if max(h,w)>1600: s=1280/max(h,w); a=cv2.resize(a,None,fx=s,fy=s,interpolation=cv2.INTER_AREA); h,w=a.shape[:2]
    def crop(a):
        h,w=a.shape[:2]; m=min(640,h,w); y0=(h-m)//2; x0=(w-m)//2; return a[y0:y0+m,x0:x0+m]
    def jpg(a,q): return cv2.imdecode(cv2.imencode('.jpg',a,[cv2.IMWRITE_JPEG_QUALITY,q])[1],1)
    ox,oy=rnd.randrange(1,8),rnd.randrange(1,8)
    b=a[oy:,ox:]
    out.append(feat(crop(a)))
    out.append(feat(crop(jpg(b,95))))
    s=rnd.uniform(.6,.9); c=cv2.resize(b,None,fx=s,fy=s,interpolation=cv2.INTER_AREA)
    out.append(feat(crop(jpg(c,rnd.randrange(75,93)))) if min(c.shape[:2])>=200 else out[-1])
    return p,y,g,np.stack(out)
if __name__=='__main__':
    F=files(); import collections; print(collections.Counter((y,g) for _,y,g in F))
    with ProcessPoolExecutor(2) as ex: R=[r for r in ex.map(one,F,chunksize=8) if r]
    np.savez('/tmp/ai/pictures.npz',X=np.stack([r[3] for r in R]),y=np.array([r[1] for r in R]),g=np.array([r[2] for r in R]),p=np.array([r[0] for r in R])); print(len(R))

    import numpy as np, sys
    from sklearn.linear_model import LogisticRegression
    from sklearn.metrics import roc_auc_score
    z=np.load('/tmp/ai/pictures.npz',allow_pickle=False); X,y,g=z['X'],z['y'],z['g']
    print(X.shape)
    ai=[a for a in np.unique(g[y==1])]; re=[a for a in np.unique(g[y==0])]
    def w(i):
        v=np.zeros(len(i))
        for k in np.unique(g[i]): j=g[i]==k; v[j]=1/np.sqrt(j.sum())
        for k in (0,1): v[y[i]==k]/=v[y[i]==k].sum()
        return v/v.mean()
    for name,tr_v,te_v in (('as is',(0,),0),('q95',(1,2),1),('smaller, q75-92',(1,2),2)):
        S=np.full(len(y),np.nan); 
        for a in ai:
            for r in re:
                tr=np.where((g!=a)&(g!=r))[0]; te=np.where((g==a)|(g==r))[0]
                XX=np.concatenate([X[tr,v] for v in tr_v]); yy=np.concatenate([y[tr]]*len(tr_v)); ww=np.concatenate([w(tr)]*len(tr_v))
                m0,sd=XX.mean(0),XX.std(0)+1e-4
                m=LogisticRegression(C=.003,max_iter=400).fit((XX-m0)/sd,yy,sample_weight=ww)
                s=m.decision_function((X[te,te_v]-m0)/sd)
                for i,v in zip(te,s): S[i]=v if np.isnan(S[i]) else (S[i]+v)
        n=np.where(y==1,len(re),len(ai)); S/=n
        t=np.quantile(S[y==0],.99)
        print(name,'AUC',round(roc_auc_score(y,S),3),'found at 1%',round(np.mean(S[y==1]>t),3),{a:round(np.mean(S[g==a]>t),2) for a in ai},'wrong',{a:round(np.mean(S[g==a]>t),3) for a in re})
