/* The session score and the strict matcher: node build/test/score_test.js
   Extracts the real correctN(), gradeSession() and buildFlags() from build/src/session.js and the
   real step() from build/src/engine.js, then scores four readings and checks that the matcher is
   strict in every mode. */
const fs=require('fs'), path=require('path');
const SRC=fs.readFileSync(path.resolve(__dirname,'../src/session.js'),'utf8');
const ENGINE=fs.readFileSync(path.resolve(__dirname,'../src/engine.js'),'utf8');
function grab(name){
  const i=SRC.indexOf('function '+name+'(');
  if(i<0)throw new Error('missing '+name);
  const j=SRC.indexOf('\n}',i);
  return SRC.slice(i,j+2);
}
var words=[],rev=[],errCount=[],SET={localSpeech:true};
function gradeOf(pct){return pct>=95?'ممتاز':pct>=85?'جيد جدًا':pct>=70?'جيد':pct>=50?'مقبول':'يحتاج مراجعة'}
eval(grab('correctN')+'\n'+grab('gradeSession')+'\n'+grab('buildFlags')+
     '\n;globalThis.S={correctN,gradeSession,buildFlags};');
eval(ENGINE+'\n;globalThis.E={mk,step,norm,best,ok};');
const S=globalThis.S, E=globalThis.E;

let pass=0, fail=0;
function check(cond,label,extra){ if(cond){pass++;console.log('PASS '+label)} else {fail++;console.log('FAIL '+label+(extra?' -> '+extra:''))} }
function setup(n){ words=[];rev=[];errCount=[]; for(let i=0;i<n;i++){words.push({t:'ك'+i,n:'ك'+i,ay:1,sura:0});rev.push(false)} }
function show(g){return 'score '+g.score+'/'+g.total+' = '+g.pct+'٪ heard='+g.heard}

/* 1 a full correct reading */
setup(1200); rev.fill(true);
let g=S.gradeSession();
check(g.score===1200&&g.pct===100&&g.heard===true,'full correct reading is 100٪ ('+show(g)+')');

/* 2 a reading that stopped early */
setup(1200); for(let i=0;i<10;i++)rev[i]=true;
g=S.gradeSession();
check(g.score===10&&g.pct===0&&g.heard===true,'ten words of a hizb is not 100٪ ('+show(g)+')');
setup(50); for(let i=0;i<10;i++)rev[i]=true;
g=S.gradeSession();
check(g.pct===20,'ten of fifty words is 20٪ ('+show(g)+')');

/* 3 a wrong word is not correct, and a big range cannot round it away */
setup(1200); rev.fill(true); errCount=[{idx:5,ay:1,sura:0,exp:'ك5',said:'ك6'}]; rev[5]=false;
g=S.gradeSession();
check(g.score===1199&&g.pct===99,'one wrong word in a hizb is 99٪, not 100 ('+show(g)+')');
setup(1200); rev.fill(true); errCount=[{idx:5},{idx:6},{idx:7}];
g=S.gradeSession();
check(g.score===1197&&g.pct===99,'three wrong words never round to 100٪ ('+show(g)+')');
setup(20); rev.fill(true); errCount=[{idx:3}]; rev[3]=false;
g=S.gradeSession();
check(g.score===19&&g.pct===95,'one wrong word in a short range costs a point ('+show(g)+')');

/* 4 nothing recognised is not a pass */
setup(1200);
g=S.gradeSession();
check(g.score===0&&g.pct===0&&g.heard===false,'silence is 0٪ and not heard ('+show(g)+')');

/* 5 the matcher is strict in every mode, the bundled engine included */
SET={localSpeech:true};
check(S.buildFlags().strict===true,'strict is on for the bundled local engine');
SET={localSpeech:false};
check(S.buildFlags().strict===true,'strict is on for the web recognizer too');

/* 6 what strict costs and what it refuses, on collision free words */
function cleanWords(n){
  const L='بتثجحخدذرزسشصضطظعغفقكلمنهوي';
  let seed=7;
  const rnd=()=>{seed|=0;seed=seed+0x6D2B79F5|0;let t=Math.imul(seed^seed>>>15,1|seed);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296};
  const out=[];
  while(out.length<n){
    let w='';for(let k=0;k<6;k++)w+=L[Math.floor(rnd()*L.length)];
    w=E.norm(w);
    if(w.length!==6)continue;
    if(out.some(x=>E.best([w],x)>=0.5))continue;
    out.push(w);
  }
  return out;
}
{
  const exp=cleanWords(40);
  const run=(toks,strict)=>{
    const st=E.mk(exp,{first:null,bsm:null,strict});
    const ev=E.step(st,toks.map(t=>({c:[t],fin:true})),true);
    return {pos:st.pos,ok:ev.filter(e=>e.type==='ok').map(e=>e.idx),err:ev.filter(e=>e.type==='err')};
  };
  const lost=[0,1,2,3,4,6,7,8,9].map(i=>exp[i]);
  const wrong=[0,1,2,3,4].map(i=>exp[i]).concat(['زززززز'],[6,7,8].map(i=>exp[i]));
  const jump=[0,1,2,30,31,32].map(i=>exp[i]);
  const a=run(lost,true), b=run(wrong,true), c=run(jump,true);
  const looseA=run(lost,false), looseB=run(wrong,false);
  check(a.err.length===1&&a.err[0].kind==='skip'&&a.err[0].idx===5,'strict: a lost word is a mistake (skip@'+a.err[0].idx+')');
  check(b.err.length===1&&b.err[0].kind==='wrong'&&b.err[0].idx===5,'strict: a wrong word is a mistake (wrong@'+b.err[0].idx+')');
  check(c.err.length===1&&c.pos===3,'strict: a jump across a passage is refused (pos '+c.pos+')');
  check(looseA.err.length===0&&looseA.pos===10,'forgiving mode would have credited the lost word (pos '+looseA.pos+')');
  check(looseB.err.length===0&&looseB.pos===9,'forgiving mode would have credited the wrong word (pos '+looseB.pos+')');
}
/* 7 exact matching after normalisation, and what a card is confirmed by */
{
  const exp=cleanWords(40);
  const run=(toks,strict)=>{
    const st=E.mk(exp,{first:null,bsm:null,strict});
    const ev=E.step(st,toks.map(t=>({c:[t],fin:true})),true);
    return {pos:st.pos,ok:ev.filter(e=>e.type==='ok').map(e=>e.idx),err:ev.filter(e=>e.type==='err')};
  };
  const near=exp[5].slice(0,5)+'ك';
  const oneOff=run([0,1,2,3,4].map(i=>exp[i]).concat([near],[6,7,8].map(i=>exp[i])),true);
  check(oneOff.err.length===1&&oneOff.err[0].kind==='wrong'&&oneOff.err[0].idx===5,
    'one letter different is a mistake, not a match (wrong@'+(oneOff.err[0]&&oneOff.err[0].idx)+')');
  const normOk=[
    ['أَحَدٌ','احد'],['قُلْ','قل'],['رَحْمَة','رحمه'],['هُدًى','هدي'],['ٱلْكِتَٰب','الكتب']
  ].every(([a,b])=>E.ok([E.norm(a)],E.norm(b)));
  check(normOk,'normalisation still matches hamza, ta marbuta, alef maqsura and the diacritics');
  check(!E.ok([E.norm('احد')],E.norm('احمد')),'a different word is still a different word');
  const stopped=run([0,1,2,3,4].map(i=>exp[i]),true);
  check(stopped.err.length===0,'a transcript that stops mid-range raises no card (pos '+stopped.pos+')');
  const between=run([0,1,2,3,4,6,7,8].map(i=>exp[i]),true);
  check(between.err.length===1&&between.err[0].kind==='skip'&&between.err[0].idx===5,
    'a word missing between two recognised words is carded (skip@'+(between.err[0]&&between.err[0].idx)+')');
}
console.log('\n'+pass+' passed, '+fail+' failed');
process.exit(fail?1:0);
