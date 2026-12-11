/* FastConformer frontend and CTC decoder adapted from bench/index.html. */
importScripts('./ort/ort.wasm.min.js');

ort.env.wasm.numThreads = 1;
ort.env.wasm.wasmPaths = new URL('./ort/', self.location.href).href;

let session, W, B, TOK, FB, WIN;

async function loadModel(model){
  const assets = new URL('../bench/model/', self.location.href);
  const read = async name => {
    const response = await fetch(new URL(name, assets));
    if(!response.ok)throw new Error(name+' '+response.status);
    return response;
  };
  const buffers = await Promise.all(['fb.bin','win.bin','ctc_w.bin','ctc_b.bin']
    .map(async name => new Float32Array(await (await read(name)).arrayBuffer())));
  [FB, WIN, W, B] = buffers;
  TOK = await (await read('tokens.json')).json();
  if(FB.length!==80*257||WIN.length!==400||W.length!==1025*512||B.length!==1025||TOK.length!==1024){
    throw new Error('Invalid FastConformer assets');
  }
  session = await ort.InferenceSession.create(new Uint8Array(model), {executionProviders:['wasm']});
}

async function recognize(samples){
  const {out, frames} = melOf(samples);
  const mel = new ort.Tensor('float32', out, [1,80,frames]);
  const length = new ort.Tensor('int64', BigInt64Array.of(BigInt(frames)), [1]);
  const outputs = await session.run({mel,length});
  return ctc(outputs[session.outputNames[0]].data, 1025);
}

self.onmessage = async ({data}) => {
  try{
    if(data.model){
      await loadModel(data.model);
      self.postMessage({id:data.id});
    }else{
      const text = await recognize(data.samples);
      self.postMessage({id:data.id,text});
    }
  }catch(error){
    self.postMessage({id:data.id,error:error.message});
  }
};

function fft(re,im){const n=re.length;for(let i=1,j=0;i<n;i++){let bit=n>>1;for(;j&bit;bit>>=1)j^=bit;j^=bit;
  if(i<j){let t=re[i];re[i]=re[j];re[j]=t;t=im[i];im[i]=im[j];im[j]=t}}
 for(let len=2;len<=n;len<<=1){const ang=-2*Math.PI/len,wr=Math.cos(ang),wi=Math.sin(ang);
  for(let i=0;i<n;i+=len){let cr=1,ci=0;for(let k=0;k<len/2;k++){const ur=re[i+k],ui=im[i+k];
   const vr=re[i+k+len/2]*cr-im[i+k+len/2]*ci, vi=re[i+k+len/2]*ci+im[i+k+len/2]*cr;
   re[i+k]=ur+vr;im[i+k]=ui+vi;re[i+k+len/2]=ur-vr;im[i+k+len/2]=ui-vi;
   const ncr=cr*wr-ci*wi;ci=cr*wi+ci*wr;cr=ncr}}}}
function melOf(x){
  const N=512,HOP=160,WL=400,NM=80;
  const y=new Float32Array(x.length); y[0]=x[0]; for(let i=1;i<x.length;i++)y[i]=x[i]-0.97*x[i-1];
  const pad=256,len=y.length+2*pad,xp=new Float32Array(len); xp.set(y,pad);
  const frames=Math.max(1,1+Math.floor((len-N)/HOP)), out=new Float32Array(frames*NM);
  const re=new Float32Array(N), im=new Float32Array(N);
  for(let f=0;f<frames;f++){const base=f*HOP; re.fill(0); im.fill(0);
    for(let k=0;k<WL;k++)re[k]=xp[base+k]*WIN[k];
    fft(re,im);
    for(let m=0;m<NM;m++){let s=0;const row=m*257;
      for(let k=0;k<257;k++){const p=re[k]*re[k]+im[k]*im[k]; s+=FB[row+k]*p}
      out[m*frames+f]=Math.log(s+5.960464477539063e-8)}}
  for(let m=0;m<NM;m++){let s=0,s2=0;for(let f=0;f<frames;f++){const v=out[m*frames+f];s+=v;s2+=v*v}
    const mu=s/frames, sd=Math.sqrt(Math.max(0,s2/frames-mu*mu));
    for(let f=0;f<frames;f++)out[m*frames+f]=(out[m*frames+f]-mu)/(sd+1e-5)}
  return {out,frames};
}
/* ---------- CTC ---------- */
function ctc(enc,classes){ // enc: Float32Array [512 * T], row-major by feature
  const T=enc.length/512, blank=classes-1, out=[];
  let prev=-1;
  for(let t=0;t<T;t++){
    let best=-1,bv=-Infinity;
    for(let c=0;c<classes;c++){
      let s=B[c]; const wr=c*512;
      for(let k=0;k<512;k++)s+=enc[k*T+t]*W[wr+k];
      if(s>bv){bv=s;best=c}
    }
    if(best!==prev&&best!==blank&&best<TOK.length&&TOK[best]!=='<unk>')out.push(TOK[best]);
    prev=best;
  }
  return out.join('').replace(/\u2581/g,' ').trim();
}
