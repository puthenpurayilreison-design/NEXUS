import sys
from PIL import Image
out,cols,scale=sys.argv[1],int(sys.argv[2]),float(sys.argv[3]); ims=[Image.open(f).convert('RGB') for f in sys.argv[4:]]
W=max(i.width for i in ims); H=max(i.height for i in ims); rows=-(-len(ims)//cols)
s=Image.new('RGB',(W*cols+16*(cols-1),H*rows+16*(rows-1)),(110,110,110))
for k,i in enumerate(ims): s.paste(i,((k%cols)*(W+16),(k//cols)*(H+16)))
s.resize((int(s.width*scale),int(s.height*scale)),Image.LANCZOS).save(out)
