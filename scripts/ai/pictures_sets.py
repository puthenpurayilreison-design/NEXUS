import os,re,glob,json,shutil
P='/tmp/ai/pics/'; A='/tmp/ai/set/models/'; H='/tmp/ai/set/people/'
shutil.rmtree('/tmp/ai/set',ignore_errors=True)
def said(d): return {x['file'] for x in json.load(open(P+d+'.json')) if (x.get('found') or {}).get('said_ai')}
r=[]
# In these two collections there are pictures of windows of programs too: what the models made is what is left after them.
r+=[(p,'sd1') for p in glob.glob(P+'a1111/**/*',recursive=True) if re.search(r'\.(png|jpe?g|webp)$',p) and not re.search(r'screen|ui|extension|settings|interface',os.path.basename(p),re.I)]
r+=[(p,'comfy') for p in glob.glob(P+'comfy/**/*',recursive=True) if re.search(r'\.(png|jpe?g)$',p) and not re.search(r'example_workflow|_ui|screenshot|input|image\.jpg|pose|depth|canny|scribble|yosemite',p,re.I)]
r+=[(p,'gpt4o') for p in glob.glob(P+'gpt4o/cases/**/*.png',recursive=True)+glob.glob(P+'gpt4o/gpt-image-1/**/*output*.png',recursive=True)]
r+=[(p,'nano') for p in glob.glob(P+'nano2/images/**/*',recursive=True) if re.search(r'output|result',p) and p.endswith(('png','jpg'))]
r+=[(p,'release') for p in glob.glob(P+'rel/sd/assets/**/*.png',recursive=True)+glob.glob(P+'rel/flux/assets/*.jpg')+glob.glob(P+'rel/pix/asset/images/*.png')+glob.glob(P+'rel/sgm/assets/*.jpg')]
h=[(p,'kodak') for p in glob.glob(P+'kodak/**/*.png',recursive=True)]+[(p,'exs') for p in glob.glob('/tmp/ref/exs/jpg/**/*.jpg',recursive=True)]+[(p,'imnet') for p in glob.glob(P+'imnet/*.JPEG')]+[(p,'bsds') for p in glob.glob(P+'bsds/**/images/**/*.jpg',recursive=True)]+[(p,'sample') for p in glob.glob(P+'sample/**/*.jpg',recursive=True)]
for l,D in ((r,A),(h,H)):
    for i,(p,g) in enumerate(l):
        os.makedirs(D+g,exist_ok=True); e=os.path.splitext(p)[1].lower().replace('.jpeg','.jpg'); os.link(p,f'{D}{g}/{i:05d}{e}')
    print(D,len(l))
