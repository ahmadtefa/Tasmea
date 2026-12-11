/* The local recognizer never sends microphone samples outside the browser. */
const OFFLINE_CACHE='tasmea-recognition-v1';
const OFFLINE_SIZE=132305118;
const OFFLINE_HASH='2daa42e649c460af42d35455e382967c648bc6e5fb0f48d1c232df85550d796d';
const OFFLINE_MODEL='./offline/quran-fastconformer-int8.onnx';
const OFFLINE_FILES=[
  './offline/recognizer-worker.js',
  './offline/ort/ort.wasm.min.js',
  './offline/ort/ort-wasm-simd-threaded.mjs',
  './offline/ort/ort-wasm-simd-threaded.wasm',
  './bench/model/fb.bin','./bench/model/win.bin','./bench/model/ctc_w.bin',
  './bench/model/ctc_b.bin','./bench/model/tokens.json'
];
const OFFLINE_LOAD_MS=180000;      /* the 132 MB model is fetched and compiled once, at boot */
const OFFLINE_JOB_MS=60000;        /* one segment on the engine */
const OFFLINE_MAX_PENDING=2;       /* segments waiting for the engine: the oldest is dropped */
const OFFLINE_HEARTBEAT_MS=25000;  /* no result and no queued work this long = a dead engine */
let localEngine=null;
let offlineReady=false;
let offlineInstalling=false;
const bundledOffline=window.__tasmeeBundledModel===true;
let nativeMicToken=0, nativeMic=null;

function supportsLocalSpeech(){
  if(!window.isSecureContext||!window.Worker||!window.WebAssembly)return false;
  if(bundledOffline)return true;
  return location.protocol!=='file:'&&!!(window.caches&&navigator.serviceWorker&&
    navigator.mediaDevices?.getUserMedia&&(window.AudioContext||window.webkitAudioContext));
}

async function hasLocalSpeech(){
  if(!supportsLocalSpeech())return false;
  if(bundledOffline)return (await fetch(OFFLINE_MODEL,{method:'HEAD'})).ok;
  const find=path=>caches.match(path,{cacheName:OFFLINE_CACHE});
  return (await Promise.all([OFFLINE_MODEL,...OFFLINE_FILES].map(find))).every(Boolean);
}

function loadLocalEngine(){
  if(localEngine)return localEngine;
  localEngine=(async ()=>{
    const response=bundledOffline?await fetch(OFFLINE_MODEL):
      await caches.match(OFFLINE_MODEL,{cacheName:OFFLINE_CACHE});
    if(!response?.ok)throw new Error('Missing local model');
    const model=await response.arrayBuffer();
    if(model.byteLength!==OFFLINE_SIZE)throw new Error('Incomplete local model');
    const worker=new Worker('./offline/recognizer-worker.js');
    let sequence=0, failed=false;
    const requests=new Map();
    const fail=error=>{
      if(failed)return;
      failed=true;
      worker.terminate();
      localEngine=null;
      for(const request of requests.values()){
        clearTimeout(request.timeout);
        request.reject(error);
      }
      requests.clear();
    };
    worker.onmessage=({data})=>{
      const request=requests.get(data.id);
      if(!request)return;
      clearTimeout(request.timeout);
      requests.delete(data.id);
      if(data.error){
        const error=new Error(data.error);
        fail(error);
        request.reject(error);
      }else request.resolve(data.text);
    };
    worker.onerror=()=>fail(new Error('Local recognition worker failed'));
    const send=(payload,transfer,timeoutMs)=>new Promise((resolve,reject)=>{
      if(failed){reject(new Error('Local recognition worker stopped'));return}
      const id=++sequence;
      const timeout=setTimeout(()=>fail(new Error('Local recognition timed out')),timeoutMs||OFFLINE_JOB_MS);
      requests.set(id,{resolve,reject,timeout});
      try{worker.postMessage({...payload,id},transfer)}catch(error){fail(error)}
    });
    await send({model},[model],OFFLINE_LOAD_MS);
    return {recognize:samples=>send({samples},[samples.buffer],OFFLINE_JOB_MS)};
  })().catch(error=>{localEngine=null;throw error});
  return localEngine;
}

function downsample(samples, rate){
  if(rate===16000)return samples;
  const ratio=rate/16000;
  const output=new Float32Array(Math.floor(samples.length/ratio));
  for(let i=0;i<output.length;i++){
    const start=Math.floor(i*ratio), end=Math.max(start+1,Math.floor((i+1)*ratio));
    let sum=0;
    for(let j=start;j<end;j++)sum+=samples[j];
    output[i]=sum/(end-start);
  }
  return output;
}

class LocalSpeechRecognition {
  constructor(){
    this.local=true;
    this.generation=0;
    this.results=[];
    this.pending=Promise.resolve();
    this.queue=[];
    this.pumping=false;
    this.sampleRate=0;
    this.micDetail='';
    this.lastAudioAt=0;
    this.lastSegmentAt=0;
    this.lastResultAt=0;
    this.heartbeat=null;
    this._preparing=false;
    this.clearSegment();
  }

  get queued(){return this.queue.length}

  clearSegment(){
    this.chunks=[];
    this.preRoll=[];
    this.preRollSamples=0;
    this.voiceSamples=0;
    this.quietSamples=0;
    this.samples=0;
  }

  async start(){
    const generation=++this.generation;
    this.results=[];
    this.queue.length=0;
    this.lastAudioAt=this.lastSegmentAt=this.lastResultAt=Date.now();
    try{
      if(bundledOffline){
        this.sampleRate=16000;
        /* the microphone must not open before the engine is ready: every segment captured
           while the 132 MB model was still loading queued up and the session ended as «بطيء» */
        this._preparing=true;
        this.engine=loadLocalEngine();
        await this.engine;
        if(generation!==this.generation)return;
        await this.startNative(generation);
        return;
      }
      // Start permission and resume within the original press, before model initialization.
      const Context=window.AudioContext||window.webkitAudioContext;
      try{this.context=new Context({sampleRate:16000})}
      catch(_){this.context=new Context()}
      const resumed=this.context.resume();
      const streamPromise=navigator.mediaDevices.getUserMedia({audio:{
        channelCount:1,echoCancellation:false,noiseSuppression:false,autoGainControl:false
      }}).then(stream=>{
        if(generation!==this.generation){
          stream.getTracks().forEach(track=>track.stop());
          return null;
        }
        this.stream=stream;
        stream.getAudioTracks().forEach(track=>{
          track.onended=()=>this.fail('audio-capture',generation);
        });
        return stream;
      });
      this.engine=loadLocalEngine();
      await Promise.all([this.engine,Promise.all([streamPromise,resumed]).then(([stream])=>{
        if(generation!==this.generation||!stream)return;
        // Capture from the first frame, even while the model is being initialized.
        this.sampleRate=this.context.sampleRate;
        this.source=this.context.createMediaStreamSource(stream);
        this.processor=this.context.createScriptProcessor(4096,1,1);
        this.processor.onaudioprocess=event=>this.capture(event.inputBuffer.getChannelData(0));
        this.source.connect(this.processor);
        this.processor.connect(this.context.destination);
        this.onstart?.();
        this.startHeartbeat(generation);
      })]);
    }catch(error){
      const permission=error.name==='NotAllowedError'||error.name==='SecurityError';
      const device=error.name==='NotFoundError'||error.name==='NotReadableError';
      this.fail(permission?'not-allowed':device?'audio-capture':'local-model',generation);
    }
  }

  async startNative(generation){
    const token=++nativeMicToken;
    this.nativeToken=token;
    this.nativeBytes='';
    this.micDetail='';
    nativeMic=this;
    let code=null;
    try{
      code=await window.flutter_inappwebview.callHandler('localMicStart',token);
    }catch(error){
      /* the bridge itself threw: that is the microphone, never the model */
      this.micDetail=String((error&&error.message)||error||'');
      this.fail('audio-capture',generation);
      return;
    }
    if(code&&typeof code==='object'){
      this.micDetail=String(code.detail||'');
      code=String(code.code||'audio-capture');
    }
    if(generation!==this.generation)return;
    this._preparing=false;
    if(code){this.fail(code,generation);return}
    this.onstart?.();
    this.startHeartbeat(generation);
  }

  /* The local engine has no end-of-segment event, so a stream that stopped producing looks
     exactly like a healthy quiet session. This hands the page the restart path it already
     has, instead of sitting there claiming «يستمع الآن» forever. */
  startHeartbeat(generation){
    clearInterval(this.heartbeat);
    this.heartbeat=setInterval(()=>{
      if(generation!==this.generation){clearInterval(this.heartbeat);this.heartbeat=null;return}
      if(this.pumping||this.queue.length){this.lastResultAt=Date.now();return}
      const idle=Date.now()-Math.max(this.lastAudioAt||0,this.lastSegmentAt||0,this.lastResultAt||0);
      if(idle<OFFLINE_HEARTBEAT_MS)return;
      this.lastAudioAt=this.lastSegmentAt=this.lastResultAt=Date.now();
      try{this.onend?.()}catch(_){}
    },5000);
  }

  stopNative(){
    if(this.nativeToken==null)return;
    if(nativeMic===this)nativeMic=null;
    const token=this.nativeToken;
    this.nativeToken=null;
    window.flutter_inappwebview.callHandler('localMicStop',token).catch(()=>{});
  }

  acceptNative(encoded){
    this.lastAudioAt=Date.now();
    this.nativeBytes+=atob(encoded);
    while(this.nativeBytes.length>=8192)this.captureNativeBytes(8192);
  }

  captureNativeBytes(length){
    const samples=new Float32Array(length/2);
    for(let i=0;i<samples.length;i++){
      const value=this.nativeBytes.charCodeAt(i*2)|(this.nativeBytes.charCodeAt(i*2+1)<<8);
      samples[i]=(value>32767?value-65536:value)/32768;
    }
    this.nativeBytes=this.nativeBytes.slice(length);
    this.capture(samples);
  }

  capture(input){
    const rate=this.sampleRate;
    if(!rate)return;
    this.lastAudioAt=Date.now();
    let power=0;
    for(const sample of input)power+=sample*sample;
    const voice=Math.sqrt(power/input.length)>0.008;
    if(!voice&&!this.chunks.length){
      /* keep the half second before he speaks, not one 256 ms chunk: the single chunk
         clipped the onset of the first word of every segment */
      this.preRoll.push(new Float32Array(input));
      this.preRollSamples+=input.length;
      while(this.preRoll.length>1&&this.preRollSamples-this.preRoll[0].length>=rate*0.5){
        this.preRollSamples-=this.preRoll.shift().length;
      }
      return;
    }
    if(!this.chunks.length&&this.preRoll.length){
      for(const chunk of this.preRoll){this.chunks.push(chunk);this.samples+=chunk.length}
      this.preRoll=[];
      this.preRollSamples=0;
    }
    this.chunks.push(new Float32Array(input));
    this.samples+=input.length;
    if(voice){this.quietSamples=0;this.voiceSamples+=input.length}
    else this.quietSamples+=input.length;
    /* a segment has to come back while he is still near the words he just said: 0.40 s of
       silence ends it, and six seconds is the ceiling, not twenty */
    if(this.quietSamples>=rate*0.40||this.samples>=rate*6)this.submit();
  }

  submit(){
    if(!this.sampleRate||!this.chunks.length)return this.pending;
    const {chunks,voiceSamples,samples,quietSamples}=this;
    const rate=this.sampleRate;
    this.clearSegment();
    if(voiceSamples<rate*0.18)return this.pending;
    // Preserve a little trailing context and keep long pauses out of the model input.
    const length=samples-Math.max(0,quietSamples-Math.floor(rate*0.16));
    const audio=new Float32Array(length);
    let offset=0;
    for(const chunk of chunks){
      const count=Math.min(chunk.length,length-offset);
      audio.set(chunk.subarray(0,count),offset);
      offset+=count;
      if(offset===length)break;
    }
    /* A slow engine must never end the session. Keep the newest segments and drop the oldest,
       so the words he just said are the ones that get analysed. */
    this.queue.push({audio,rate,generation:this.generation});
    while(this.queue.length>OFFLINE_MAX_PENDING)this.queue.shift();
    this.lastSegmentAt=Date.now();
    this.pump();
    return this.pending;
  }

  pump(){
    if(this.pumping)return this.pending;
    this.pumping=true;
    const run=async ()=>{
      while(this.queue.length){
        const job=this.queue.shift();
        if(job.generation!==this.generation)continue;
        const engine=await this.engine;
        if(job.generation!==this.generation)continue;
        const text=await engine.recognize(downsample(job.audio,job.rate));
        if(!text||job.generation!==this.generation)continue;
        const resultIndex=this.results.length;
        const result=[{transcript:text}];
        result.isFinal=true;
        this.results.push(result);
        this.lastResultAt=Date.now();
        this.onresult?.({resultIndex,results:this.results});
      }
    };
    this.pending=run().catch(()=>this.fail('local-model',this.generation)).finally(()=>{this.pumping=false});
    return this.pending;
  }

  finish(){
    if(this.nativeToken!=null&&this.nativeBytes.length>=2){
      this.captureNativeBytes(this.nativeBytes.length&~1);
    }
    this.stopNative();
    if(this.processor)this.processor.onaudioprocess=null;
    return this.submit();
  }

  fail(error,generation){
    if(generation!==this.generation)return;
    const callback=this.onerror;
    this.abort();
    callback?.({error,detail:this.micDetail||''});
  }

  abort(){
    this.generation++;
    clearInterval(this.heartbeat);this.heartbeat=null;
    this.queue.length=0;this._preparing=false;
    this.stopNative();
    this.sampleRate=0;
    if(this.processor){
      this.processor.onaudioprocess=null;
      this.processor.disconnect();
    }
    this.source?.disconnect();
    this.stream?.getTracks().forEach(track=>track.stop());
    this.context?.close().catch(()=>{});
    this.processor=this.source=this.stream=this.context=null;
    this.clearSegment();
  }
}

window.__tasmeePcm=(token,pcm)=>{
  if(nativeMic?.nativeToken===token)nativeMic.acceptNative(pcm);
};
window.__tasmeePcmError=token=>{
  if(nativeMic?.nativeToken===token)nativeMic.fail('audio-capture',nativeMic.generation);
};

function refreshOfflineControls(){
  const enabled=supportsLocalSpeech();
  $('offlineInstall').disabled=offlineInstalling||!enabled;
  $('offlineSelect').disabled=offlineInstalling||(!offlineReady&&!SET.localSpeech)||running||paused;
  $('offlineSelect').checked=!!SET.localSpeech;
  $('offlineWebSetup').hidden=bundledOffline;
  $('offlineStatus').textContent=bundledOffline&&offlineReady?'النموذج مدمج في التطبيق وجاهز بدون إنترنت.':!enabled?'التسميع بدون إنترنت غير متاح في هذا المتصفح.':
    bundledOffline?'جارٍ التحقق من النموذج المدمج…':
    offlineReady?'النموذج محفوظ على هذا الجهاز.':'نزّل ملف النموذج مرة، وبعدها اختاره هنا لحفظه على الجهاز.';
}

function initOffline(){
  hasLocalSpeech().then(ready=>{
    offlineReady=ready;
    refreshOfflineControls();
    /* load the bundled engine while he is still choosing the range, not when he presses
       «ابدأ التسميع» with the microphone about to open */
    if(ready&&bundledOffline)loadLocalEngine().catch(()=>{});
  }).catch(()=>refreshOfflineControls());
  $('offlineSelect').onchange=event=>{
    SET.localSpeech=event.target.checked;
    saveSet();
    refreshOfflineControls();
  };
  $('offlineInstall').onchange=async event=>{
    const file=event.target.files[0];
    if(!file||offlineInstalling)return;
    offlineInstalling=true;
    refreshOfflineControls();
    const status=$('offlineStatus');
    let packWritten=false,installed=false;
    try{
      status.textContent='جارٍ التحقق من ملف النموذج…';
      if(file.size!==OFFLINE_SIZE)throw new Error('حجم الملف مختلف عن النموذج المطلوب.');
      const hash=await crypto.subtle.digest('SHA-256',await file.arrayBuffer());
      const hex=Array.from(new Uint8Array(hash),byte=>byte.toString(16).padStart(2,'0')).join('');
      if(hex!==OFFLINE_HASH)throw new Error('بصمة الملف مختلفة عن النموذج المطلوب.');
      status.textContent='جارٍ حفظ المحرك وتشغيله لأول مرة…';
      const cache=await caches.open(OFFLINE_CACHE);
      await cache.addAll(OFFLINE_FILES);
      await cache.put(OFFLINE_MODEL,new Response(file,{headers:{'Content-Type':'application/octet-stream'}}));
      packWritten=true;
      await loadLocalEngine();
      offlineReady=installed=true;
      if(!running&&!paused){
        SET.localSpeech=true;
        saveSet();
      }
    }catch(error){
      if(packWritten){
        const cache=await caches.open(OFFLINE_CACHE);
        await cache.delete(OFFLINE_MODEL);
        offlineReady=false;
      }
      status.textContent='تعذر تجهيز التسميع بدون إنترنت. '+error.message;
    }finally{
      offlineInstalling=false;
      event.target.value='';
      $('offlineInstall').disabled=false;
      $('offlineSelect').disabled=(!offlineReady&&!SET.localSpeech)||running||paused;
      if(installed)refreshOfflineControls();
    }
  };
}
