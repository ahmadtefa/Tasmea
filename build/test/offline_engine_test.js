/* The bundled local engine's segmenter, queue and heartbeat, run against the real class
   with a stub engine: node build/test/offline_engine_test.js */
const fs=require('fs'), path=require('path');
const src=fs.readFileSync(path.resolve(__dirname,'../src/offline.js'),'utf8');
const GLOBALS=src.slice(src.indexOf('const OFFLINE_LOAD_MS'), src.indexOf('function supportsLocalSpeech'));
const BODY=src.slice(src.indexOf('function downsample'), src.indexOf('window.__tasmeePcm'));

let pass=0, fail=0;
function ok(cond,label){ if(cond){pass++;console.log('PASS '+label)} else {fail++;console.log('FAIL '+label)} }
const sleep=ms=>new Promise(r=>setTimeout(r,ms));

function build(opts={}){
  const log=[];
  const stub={calls:[],delay:opts.delay||0};
  stub.recognize=function(samples){stub.calls.push(samples.length);return new Promise(r=>setTimeout(()=>r('t'+stub.calls.length),stub.delay))};
  var engineDelay=opts.engineDelay||0;
  var loadLocalEngine=function(){return new Promise(res=>setTimeout(()=>{log.push('engine');res(stub)},engineDelay))};
  var window={__tasmeeBundledModel:true,flutter_inappwebview:{callHandler:(name,arg)=>{if(name==='localMicStart')log.push('mic');return Promise.resolve(null)}}};
  var globals=opts.shortHeartbeat?GLOBALS.replace('OFFLINE_HEARTBEAT_MS=25000','OFFLINE_HEARTBEAT_MS=150'):GLOBALS;
  var body=opts.shortHeartbeat?BODY.replace('},5000);','},30);'):BODY;
  eval(globals+'\n'+body+'\n;globalThis.__L=LocalSpeechRecognition;globalThis.__log=log;globalThis.__stub=stub;');
  return {Cls:globalThis.__L,log:globalThis.__log,stub:globalThis.__stub};
}
const voice=n=>{const a=new Float32Array(n);for(let i=0;i<n;i++)a[i]=0.2*Math.sin(2*Math.PI*180*i/16000);return a};
const silence=n=>new Float32Array(n);

(async()=>{
  {  /* the microphone opens only after the engine is ready */
    const {Cls,log}=build({engineDelay:60});
    const r=new Cls();
    await r.start();
    ok(log[0]==='engine'&&log[1]==='mic','engine loads before the microphone opens ('+log.join(',')+')');
    ok(r._preparing===false,'_preparing cleared once the microphone is live');
    r.abort();
  }
  {  /* 0.40 s of silence closes a segment */
    const {Cls,stub}=build();
    const r=new Cls(); r.sampleRate=16000; r.engine=Promise.resolve(stub);
    r.capture(voice(4096));
    await sleep(0);
    ok(stub.calls.length===0,'a short burst is not submitted immediately');
    r.capture(silence(4096)); r.capture(silence(4096));
    await sleep(30);
    ok(stub.calls.length===1,'0.40 s of silence closes the segment (calls='+stub.calls.length+')');
    ok(r.results.length===1,'the result reaches onresult');
  }
  {  /* six seconds of unbroken speech closes a segment */
    const {Cls,stub}=build();
    const r=new Cls(); r.sampleRate=16000; r.engine=Promise.resolve(stub);
    for(let i=0;i<24;i++) r.capture(voice(4096));
    await sleep(30);
    ok(stub.calls.length===1,'unbroken speech closes a segment at the 6 s cap (calls='+stub.calls.length+')');
    ok(stub.calls[0]<=16000*6+4096,'the capped segment is at most 6 s of audio ('+stub.calls[0]+' samples)');
  }
  {  /* half a second of pre-roll before the first word */
    const {Cls,stub}=build();
    const r=new Cls(); r.sampleRate=16000; r.engine=Promise.resolve(stub);
    for(let i=0;i<4;i++) r.capture(silence(4096));
    r.capture(voice(4096));
    r.capture(silence(4096)); r.capture(silence(4096));
    await sleep(30);
    ok(stub.calls.length===1&&stub.calls[0]>=8192+4096,'the pre-roll keeps ~0.5 s before the voice ('+stub.calls[0]+' samples)');
  }
  {  /* a slow engine drops the oldest segment and never ends the session */
    const {Cls,stub}=build({delay:200});
    const r=new Cls(); r.sampleRate=16000; r.engine=Promise.resolve(stub);
    let errors=0,maxQ=0; r.onerror=()=>errors++;
    for(let i=0;i<5;i++){
      r.capture(voice(4096)); r.capture(silence(4096)); r.capture(silence(4096));
      await sleep(0); maxQ=Math.max(maxQ,r.queue.length);
    }
    await sleep(900);
    ok(errors===0,'a slow engine raises no error (overload never pauses the session)');
    ok(maxQ<=2,'the pending queue is capped at 2 (max '+maxQ+')');
    ok(stub.calls.length>=2,'the newest segments are still analysed ('+stub.calls.length+' of 5)');
    ok(r.results.length===stub.calls.length,'every analysed segment reports a result');
  }
  {  /* the heartbeat hands the page its restart path when the engine goes quiet */
    const {Cls}=build({shortHeartbeat:true});
    const r=new Cls(); r.sampleRate=16000;
    let ends=0; r.onend=()=>ends++;
    r.startHeartbeat(r.generation);
    await sleep(400);
    clearInterval(r.heartbeat);
    ok(ends>=1,'the heartbeat fires onend after the idle limit ('+ends+')');
  }
  console.log('\n'+pass+' passed, '+fail+' failed');
  process.exit(fail?1:0);
})();
