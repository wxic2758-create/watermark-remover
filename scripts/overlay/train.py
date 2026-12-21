from PIL import Image,ImageDraw,ImageFont
import glob,torch,numpy as np,random as r,time,os
from torch import nn
from torch.nn import functional as F
r.seed(45);torch.manual_seed(45)
dev='mps';t=time.time();D=os.environ.get("OUT",".")
def gpu(a):return torch.tensor(np.stack(a),device=dev,dtype=torch.float32)/255
bg=[]
for f in glob.glob('public/images/*.jpg')+['public/demo/after.webp','public/samples/studio.webp','public/samples/pet.webp','public/samples/summit.webp']:
 im=Image.open(f).convert('RGB')
 for w in [512,640,640,860,1080]:
  a=np.asarray(im.resize((w,w)))
  for i in range(140):
   y,x=r.randrange(w-96),r.randrange(w-96);bg.append(a[y:y+96,x:x+96])
bg=gpu(bg).permute(0,3,1,2).contiguous()
m=[]
for j in range(2500):
 a=Image.new('L',(288,288));d=ImageDraw.Draw(a)
 if j%2:
  font=ImageFont.truetype('/System/Library/Fonts/Supplemental/'+r.choice(['Arial Bold','Georgia','Arial','Verdana Bold','Courier New Bold','Arial Italic'])+'.ttf',r.randint(36,82))
  d.text((144,144),''.join(r.choices('ABCDEFabcdefg0184©@',k=r.randint(3,12))),255,font=font,anchor='mm')
 else:
  for _ in range(r.randint(2,6)):
   x,y=r.randint(55,165),r.randint(55,165);v=r.randint(27,108);b=(x,y,x+v,y+v)
   if r.random()<.65:r.choice([d.ellipse,d.rectangle])(b,outline=255,width=r.randint(5,24))
   else:d.line([(x,y),(x+v//2,y+v),(x+v,y)],255,width=r.randint(6,24))
 a=a.rotate(r.choice([0,0,r.randint(-48,48)]),translate=(r.randint(-55,55),r.randint(-56,56)))
 m.append(np.asarray(a.resize((96,96),Image.Resampling.LANCZOS)))
m=gpu(m)[:,None]
N=24
def rand(c=1):return torch.rand(N,c,1,1,device=dev)
def batch():
 a=bg[torch.randint(len(bg),(N,),device=dev)]
 a=(a*(.55+rand())+rand(3)*.26-.13).clamp(0,1)
 mask=m[torch.randint(len(m),(N,),device=dev)]*(rand()>.15)
 mask=torch.lerp(mask,F.avg_pool2d(mask,3,1,1),rand()*.42)
 col=torch.where(rand()<.8,(rand()<.86).float(),rand(3))
 x=torch.lerp(a,col,mask*(.19+.80*rand()**2))
 x=(x+torch.randn_like(x)*rand()*.006).clamp(0,1)
 y=x.mean(1,keepdim=True)
 return F.pixel_unshuffle(torch.cat((x*2-1,(y-F.avg_pool2d(y,5,1,2,count_include_pad=False))*6),1),2),F.pixel_unshuffle(mask,2)
net=nn.Sequential(*[l for d in (1,1,2,4,6,3,2,1) for l in (nn.Conv2d(16,16,3,padding=d,dilation=d),nn.ReLU())],nn.Conv2d(16,4,1)).to(dev)
opt=torch.optim.AdamW(net.parameters(),lr=.002)
print('ready',time.time()-t)
for i in range(12501):
 x,y=batch();p=net(x);loss=(F.softplus(p)-y*p).mean()+.16*(1-(2*(p.sigmoid()*y).sum()+1)/(p.sigmoid().sum()+y.sum()+1))
 opt.zero_grad();loss.backward();opt.step()
 if i in (7500,10300):opt.param_groups[0]['lr']*=.33
 if i%500==0:
  print(i,time.time()-t,loss.item())
  with open(D+'/w.bin','wb') as f:
   for l in net:
    if isinstance(l,nn.Conv2d):
     l.bias.detach().cpu().numpy().tofile(f);l.weight.detach().cpu().numpy().transpose(2,3,1,0).tofile(f)
