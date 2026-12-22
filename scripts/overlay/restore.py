from PIL import Image,ImageDraw,ImageFont
import glob,torch,numpy as np,random as r,time,os
from torch import nn
from torch.nn import functional as F
r.seed(54);torch.manual_seed(45)
dev='mps';t=time.time();D=os.environ.get("OUT",".")
def gpu(a):return torch.tensor(np.stack(a),device=dev,dtype=torch.float32)/255
bg=[]
extra=sorted(glob.glob(os.path.join(os.environ['OVERLAY_BACKGROUNDS'],'*.webp'))) if 'OVERLAY_BACKGROUNDS' in os.environ else []
for f in extra+glob.glob('public/images/*.jpg')+['public/demo/after.webp','public/samples/studio.webp','public/samples/pet.webp','public/samples/summit.webp']:
 im=Image.open(f).convert('RGB')
 for w in [384,512,640,860,1080]:
  a=np.asarray(im.resize((w,w),r.choice([Image.Resampling.BILINEAR,Image.Resampling.LANCZOS,Image.Resampling.BICUBIC])))
  for i in range(90):
   y,x=r.randrange(w-96),r.randrange(w-96);bg.append(a[y:y+96,x:x+96])
bg=gpu(bg).permute(0,3,1,2).contiguous()
m=[]
for j in range(4000):
 a=Image.new('L',(288,288));d=ImageDraw.Draw(a)
 font=ImageFont.truetype('/System/Library/Fonts/Supplemental/'+r.choice(['Arial Bold','Arial Bold','Georgia','Arial','Verdana Bold','Verdana Bold','Courier New Bold','Arial Black','Tahoma Bold'])+'.ttf',r.randint(70,212))
 d.text((144,144),''.join(r.choices('ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 abcde',k=r.randint(5,15))),255,font=font,anchor='mm')
 a=a.rotate(r.choice([0,0,0,0,r.randint(-5,5)]),translate=(r.randint(-55,55),r.randint(-39,39)))
 m.append(np.asarray(a.resize((96,96),Image.Resampling.LANCZOS)))
m=gpu(m)[:,None]
N=16
def rand(c=1):return torch.rand(N,c,1,1,device=dev)
def batch():
 a=bg[torch.randint(len(bg),(N,),device=dev)]
 a=(a*(.3+rand())+rand(3)*.2-.08).clamp(0,1)
 a=a**(.85+rand()*1.4)
 # Overlay dark ink across smooth gradients, grain, deep shadows and specular edges.
 a=torch.where(rand()<.48,a*(.035+.52*rand()**3)+rand(3)*.1,a)
 # Mixed exposure edges and dark hardware against bright specular areas.
 field=F.interpolate(torch.rand(N,1,3,3,device=dev),size=(96,96),mode='bilinear')
 a=torch.where(rand()<.35,a*(.05+.95*torch.sigmoid((field-.5)*55)),a)
 a=torch.where(rand()<.4,F.avg_pool2d(a,5,1,2,count_include_pad=False),a)
 a=(a+torch.randn_like(a[:,:1])*rand()*.026+torch.randn_like(a)*rand()*.01).clamp(0,1)
 mask=m[torch.randint(len(m),(N,),device=dev)]*(rand()>.1)
 col=rand()*.105
 mixed=torch.lerp(a,col,mask*(.38+.41*rand()))
 x=torch.lerp(mixed,F.avg_pool2d(mixed,3,1,1,count_include_pad=False),rand()*.24)
 x=(x+torch.randn_like(x)*rand()*.007).clamp(0,1)
 x=(x*255).round()/255
 # Predict the missing signal relative to the observed level.
 residual=(a-mixed)/(mixed+.08)
 x=torch.log1p(x*24)/3.218876
 y=x.mean(1,keepdim=True)
 return F.pixel_unshuffle(torch.cat((x*2-1,(y-F.avg_pool2d(y,5,1,2,count_include_pad=False))*6),1),2),F.pixel_unshuffle(mask,2),F.pixel_unshuffle(residual,2)
layers=[]
for i,dil in enumerate((1,1,2,3,6,8,4,2,1,1)):
 layers.extend([nn.Conv2d(24 if i else 16,24,3,padding=dil,dilation=dil),nn.LeakyReLU(.1)])
net=nn.Sequential(*layers,nn.Conv2d(24,16,1)).to(dev)
opt=torch.optim.AdamW(net.parameters(),lr=.0015)
print('ready',time.time()-t)
for i in range(29001):
 x,y,res=batch();pred=net(x);p=pred[:,:4];loss=(F.softplus(p)-y*p).mean()+.27*(1-(2*(p.sigmoid()*y).sum()+1)/(p.sigmoid().sum()+y.sum()+1))
 diff=pred[:,4:]-res
 loss=loss+3*((diff.abs()+.45*diff.square())*(.7+y.repeat(1,3,1,1))).mean()
 opt.zero_grad();loss.backward();opt.step()
 if i in (20000,26000):opt.param_groups[0]['lr']*=.33
 if i%500==0:
  print(i,time.time()-t,loss.item())
  with open(D+'/w.bin','wb') as f:
   for l in net:
    if isinstance(l,nn.Conv2d):
     l.bias.detach().cpu().numpy().tofile(f);l.weight.detach().cpu().numpy().transpose(2,3,1,0).tofile(f)
