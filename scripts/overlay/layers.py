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
for j in range(6800):
 a=Image.new('L',(288,288));d=ImageDraw.Draw(a)
 if j%8==0:
  d.ellipse((36,36,252,252),outline=255,width=r.randint(3,9))
  d.ellipse((55,55,233,233),outline=255,width=r.randint(3,6))
  d.line([(88,165),(142,90),(192,171),(88,165)],255,width=r.randint(4,13))
  for x in range(7):d.ellipse((89+16*x,178,97+16*x,190),fill=255)
 elif j%8==1:
  x,y=r.randint(20,130),r.randint(20,130);v=r.randint(40,149)
  d.rounded_rectangle((x,y,x+v,y+v),radius=r.randint(4,20),fill=255)
  d.ellipse((x+v//4,y+v//4,x+3*v//4,y+3*v//4),fill=r.choice([0,128,255]))
  d.polygon([(x+v,y),(x+v+30,y+50),(x+v,y+v)],fill=216)
 elif j%12==2:
  font=ImageFont.truetype('/System/Library/Fonts/Supplemental/Songti.ttc',r.randint(52,180))
  d.text((144,144),''.join(r.choices('清山处图记录风文海创原著最共叶六空示名香水印光影一品山人',k=6)),255,font=font,anchor='mm')
 elif j%12==3:
  # A generic four-point flare, a common corner logo
  z=r.randint(35,142)
  d.polygon([(144+int(z*np.cos(q)**3),144+int(z*np.sin(q)**3)) for q in np.arange(0,6.29,.06)],255)
 elif j%12!=4:
  font=ImageFont.truetype('/System/Library/Fonts/Supplemental/'+r.choice(['Arial Bold','Georgia','Arial','Verdana Bold','Courier New Bold','Arial Italic','Brush Script','Verdana Bold','Arial Black'])+'.ttf',r.randint(33,176))
  d.text((144,144),''.join(r.choices('ABCDEFGHIJKLMNOPRSTUVWXYZabcdefglnkop036184©@/',k=r.randint(3,12))),0 if j%7==0 else 255,font=font,anchor='mm',stroke_width=r.randint(3,9) if j%7==0 else 0,stroke_fill=255)
 else:
  for _ in range(r.randint(2,6)):
   x,y=r.randint(55,165),r.randint(55,165);v=r.randint(27,108);b=(x,y,x+v,y+v)
   if r.random()<.65:r.choice([d.ellipse,d.rectangle])(b,outline=255,width=r.randint(5,24))
   else:d.line([(x,y),(x+v//2,y+v),(x+v,y)],255,width=r.randint(6,24))
 a=a.rotate(r.choice([0,0,-90,r.randint(-45,45),r.randint(-45,45)]),translate=(r.randint(-55,55),r.randint(-56,56)))
 m.append(np.asarray(a.resize((96,96),Image.Resampling.LANCZOS)))
m=gpu(m)[:,None]
N=16
def rand(c=1):return torch.rand(N,c,1,1,device=dev)
def batch():
 a=bg[torch.randint(len(bg),(N,),device=dev)]
 a=torch.where(rand()<.5,1-a,a)
 a=(a*(.49+rand())+rand(3)*.26-.14).clamp(0,1)
 a=a**(.77+rand()*.78)
 a=torch.where(rand()<.35,F.avg_pool2d(a,5,1,2,count_include_pad=False),a)
 a=(a+torch.randn_like(a[:,:1])*rand()*.027+torch.randn_like(a)*rand()*.009).clamp(0,1)
 mask=m[torch.randint(len(m),(N,),device=dev)]*(rand()>.13)
 col=torch.where(rand()<.24,rand(3),torch.where(rand()<.59,1-rand()*.075,rand()*.1))
 opacity=.15+.85*rand()
 mixed=torch.lerp(a,col,mask*opacity)
 x=torch.lerp(mixed,F.avg_pool2d(mixed,3,1,1,count_include_pad=False),rand()*.35)
 x=(x+torch.randn_like(x)*rand()*.011).clamp(0,1)
 x=(x*255).round()/255
 residual=a-mixed
 y=x.mean(1,keepdim=True)
 return F.pixel_unshuffle(torch.cat((x*2-1,(y-F.avg_pool2d(y,5,1,2,count_include_pad=False))*6),1),2),F.pixel_unshuffle(mask,2),F.pixel_unshuffle(residual,2)
layers=[]
for i,dil in enumerate((1,1,2,3,6,8,4,2,1,1)):
 layers.extend([nn.Conv2d(24 if i else 16,24,3,padding=dil,dilation=dil),nn.LeakyReLU(.1)])
net=nn.Sequential(*layers,nn.Conv2d(24,16,1)).to(dev)
opt=torch.optim.AdamW(net.parameters(),lr=.0015)
print('ready',time.time()-t)
for i in range(36001):
 x,y,res=batch();pred=net(x);p=pred[:,:4];loss=(F.softplus(p)-y*p).mean()+.27*(1-(2*(p.sigmoid()*y).sum()+1)/(p.sigmoid().sum()+y.sum()+1))
 diff=pred[:,4:]-res
 loss=loss+6*((diff.abs()+.45*diff.square())*(.7+y.repeat(1,3,1,1))).mean()
 opt.zero_grad();loss.backward();opt.step()
 if i in (25500,32500):opt.param_groups[0]['lr']*=.33
 if i%500==0:
  print(i,time.time()-t,loss.item())
  with open(D+'/w.bin','wb') as f:
   for l in net:
    if isinstance(l,nn.Conv2d):
     l.bias.detach().cpu().numpy().tofile(f);l.weight.detach().cpu().numpy().transpose(2,3,1,0).tofile(f)
