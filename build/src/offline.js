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
const OFFLINE_HEARTBEAT_MS=25000;  /* no result and no queued work this long = a dead engine */
let localEngine=null;
/* cold start, stage by stage: what the phone spends before the first word is understood */
let engineBootAt=0,engineReadyMs=0,engineLoadMs=0;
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
  if(!engineBootAt)engineBootAt=Date.now();
  localEngine=(async ()=>{
    const response=bundledOffline?await fetch(OFFLINE_MODEL):
      await caches.match(OFFLINE_MODEL,{cacheName:OFFLINE_CACHE});
    if(!response?.ok)throw new Error('Missing local model');
    const modelAt=Date.now();
    const model=await response.arrayBuffer();
    engineLoadMs=Date.now()-modelAt;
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
  })().then(engine=>{if(!engineReadyMs)engineReadyMs=Date.now()-(engineBootAt||Date.now());return engine})
    .catch(error=>{localEngine=null;throw error});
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
    this.queued=0;
    this.sampleRate=0;
    this.micDetail='';
    this.lastAudioAt=0;
    this.lastSegmentAt=0;
    this.lastResultAt=0;
    this.heartbeat=null;
    this._preparing=false;
    this.clearSegment();
  }

  clearSegment(){
    this.chunks=[];
    this.preRoll=null;
    this.voiceSamples=0;
    this.quietSamples=0;
    this.samples=0;
  }

  async start(){
    const generation=++this.generation;
    this.results=[];
    this.queued=0;
    this.lastAudioAt=this.lastSegmentAt=this.lastResultAt=Date.now();
    this.startedAt=Date.now();this.micOpenMs=0;this.firstResultMs=0;this.firstVoiceAt=0;
    try{
      if(bundledOffline){
        this.sampleRate=16000;
        /* v17.56: back to v17.50's behaviour — the microphone opens at the same moment the model
           starts loading, so pressing ابدأ listens immediately instead of waiting for 132 MB */
        this.engine=loadLocalEngine();
        await Promise.all([this.engine,this.startNative(generation)]);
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
    this.micOpenMs=Date.now()-(this.startedAt||Date.now());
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
      if(this.queued){this.lastResultAt=Date.now();return}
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
      this.preRoll=new Float32Array(input);
      return;
    }
    if(!this.chunks.length&&this.preRoll){
      this.chunks.push(this.preRoll);
      this.samples+=this.preRoll.length;
    }
    this.chunks.push(new Float32Array(input));
    this.samples+=input.length;
    if(voice){if(!this.firstVoiceAt)this.firstVoiceAt=Date.now();this.quietSamples=0;this.voiceSamples+=input.length}
    else this.quietSamples+=input.length;
    /* v17.56: the original windows — 0.72 s of silence ends a segment and the ceiling is twenty
       seconds. v17.51 cut them to 0.40 s and six seconds to answer sooner; on the phone that
       chopped his recitation mid-word and fed the engine many short fragments. */
    if(this.quietSamples>=rate*0.72||this.samples>=rate*20)this.submit();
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
    /* v17.56: the original queue. Every segment reaches the engine in order — v17.51 kept only
       the newest two and threw the rest away, so words he had said were never analysed and came
       back to him as mistakes. */
    const generation=this.generation;
    this.queued++;
    this.lastSegmentAt=Date.now();
    /* what he can read off the diag panel on his own phone: how much audio went to the engine
       and how long the engine took over it */
    this.lastAudioMs=Math.round(audio.length/rate*1000);
    this.pending=this.pending.then(async ()=>{
      if(generation!==this.generation)return;
      const engine=await this.engine;
      if(generation!==this.generation)return;
      const decodeAt=Date.now();
      const text=await engine.recognize(downsample(audio,rate));
      this.lastDecodeMs=Date.now()-decodeAt;
      if(!text||generation!==this.generation)return;
      const resultIndex=this.results.length;
      const result=[{transcript:text}];
      result.isFinal=true;
      this.results.push(result);
      this.lastResultAt=Date.now();
      if(!this.firstResultMs){
        this.firstResultMs=this.firstVoiceAt?Date.now()-this.firstVoiceAt:Date.now()-(this.startedAt||Date.now());
        this.firstResultAt=Date.now();
      }
      this.onresult?.({resultIndex,results:this.results});
    }).catch(()=>this.fail('local-model',generation)).finally(()=>{this.queued--});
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
