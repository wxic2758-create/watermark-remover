// Inference for restore.py. NHWC, 2x2 pixel unshuffle, 6 dilated layers.
// Bounded crops only. Inputs are log-encoded in the worker.
typedef float F4 __attribute__((vector_size(16)));
#define EXPORT __attribute__((visibility("default")))
#define MAX 640
static unsigned char rgba[MAX*MAX*4];
static float a[MAX*MAX*4], b[MAX*MAX*4], gray[MAX*MAX];
static const float weights[] = {
#include "weights.inc"
};
EXPORT unsigned char *input(void){return rgba;}
EXPORT float *infer(int w,int h){
 if(w>MAX || h>MAX || w<4 || h<4 || (w|h)&1)return 0;
 for(int i=0;i<w*h;i++)gray[i]=(rgba[i*4]+rgba[i*4+1]+rgba[i*4+2])/765.f;
 for(int y=0;y<h;y++)for(int x=0;x<w;x++){
  int i=y*w+x, j=((y/2)*(w/2)+x/2)*16+(y%2)*2+x%2;
  for(int c=0;c<3;c++)a[j+4*c]=rgba[4*i+c]/127.5f-1;
  float sum=0;int n=0;
  for(int dy=-2;dy<=2;dy++)for(int dx=-2;dx<=2;dx++)
   if(y+dy>=0&&y+dy<h&&x+dx>=0&&x+dx<w){sum+=gray[i+dy*w+dx];n++;}
  a[j+12]=(gray[i]-sum/n)*6;
 }
 const float *p=weights;
 int steps[]={1,1,2,4,6,3,2,1};
 for(int l=0;l<8;l++){
  const float *src=l%2?b:a;float *dst=l%2?a:b;
  int d=steps[l];
  for(int y=0;y<h/2;y++)for(int x=0;x<w/2;x++){
   const F4 *k=(const F4*)p;
   F4 r=k[0],s=k[1],t=k[2],u=k[3];k+=4;
   for(int yy=y-d;yy<=y+d;yy+=d)for(int xx=x-d;xx<=x+d;xx+=d){
    if(yy<0||yy>=h/2||xx<0||xx>=w/2){k+=64;continue;}
    const float *f=src+(yy*w/2+xx)*16;
    for(int j=0;j<16;j++,k+=4){
     float v=f[j];r+=v*k[0];s+=v*k[1];t+=v*k[2];u+=v*k[3];
    }
   }
   F4 *o=(F4*)(dst+(y*w/2+x)*16);
   o[0]=__builtin_elementwise_max(r,(F4){0});o[1]=__builtin_elementwise_max(s,(F4){0});o[2]=__builtin_elementwise_max(t,(F4){0});o[3]=__builtin_elementwise_max(u,(F4){0});
  }
  p+=16+9*256;
 }
 // Output planes: stroke logits and RGB residuals.
 for(int y=0;y<h/2;y++)for(int x=0;x<w/2;x++){
  const float *f=a+(y*w/2+x)*16;
  for(int c=0;c<4;c++){
   F4 v=((const F4*)p)[c];
   for(int j=0;j<16;j++)v+=((const F4*)p)[4+j*4+c]*f[j];
   int offset=c*w*h+y*2*w+x*2;
   b[offset]=v[0];b[offset+1]=v[1];b[offset+w]=v[2];b[offset+w+1]=v[3];
  }
 }
 return b;
}
