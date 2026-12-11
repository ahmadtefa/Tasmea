function norm(w){return w.replace(/[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640\u08D3-\u08FF\u200c-\u200f\ufeff]/g,'').replace(/[أإآٱٲٳ]/g,'ا').replace(/[ىيێ]/g,'ي').replace(/[ةۀ]/g,'ه').replace(/ؤ/g,'و').replace(/ئ/g,'ي').replace(/ء/g,'').replace(/ک/g,'ك').replace(/ے/g,'ي').replace(/ې/g,'ي').replace(/[^\u0621-\u064A]/g,'')}
const CONF={};[['ض','ظ'],['ذ','ز'],['ز','ظ'],['ذ','ظ'],['س','ص'],['ث','س'],['ث','ص'],['ت','ط'],['د','ض'],['ح','ه'],['ع','ا'],['ق','ك'],['غ','خ'],['ع','ء'],['ا','و'],['ا','ي'],['ن','م'],['ب','م'],['ف','ث'],['ج','ش']].forEach(([a,b])=>{CONF[a+b]=1;CONF[b+a]=1});
function wlev(a,b){const n=a.length,m=b.length;let prev=[];for(let j=0;j<=m;j++)prev[j]=j;
 for(let i=1;i<=n;i++){const cur=[i];for(let j=1;j<=m;j++){const sub=a[i-1]===b[j-1]?0:(CONF[a[i-1]+b[j-1]]?0.45:1);cur[j]=Math.min(prev[j]+1,cur[j-1]+1,prev[j-1]+sub)}prev=cur}return prev[m]}
function sim0(a,b){return 1-wlev(a,b)/Math.max(a.length,b.length)}
function sim(a,b){if(!a||!b)return 0;if(a===b)return 1;return sim0(a,b)}
function strip(x){return x.length>4&&x.startsWith('ال')?x.slice(2):x}
function ssim(a,b){if(!a||!b)return 0;if(a===b)return 1;return Math.min(sim0(a,b),sim0(strip(a),strip(b)))}
function sbest(c,e){let b=0;for(const x of c){const s=ssim(x,e);if(s>b)b=s}return b}
function thr(e){const l=e.length;if(l<=2)return 1;if(l===3)return 0.66;if(l===4)return 0.74;if(l<=6)return 0.65;return 0.62}
function best(c,e){let b=0;for(const x of c){const s=ssim(x,e);if(s>b)b=s}return b}
/* «مفيش أي تساهل في القرآن»: a word matches only when it is the same word. norm() already
   unifies the hamza forms, ta marbuta/ha, alef maqsura/ya, the diacritics and the Arabic-Indic
   digits, so an exact comparison after norm() is exact after normalisation, and one different
   letter is a different word. Similarity is kept for the repeat and re-delivery guards only. */
function ok(c,e){if(!c||e===undefined)return false;for(const x of c)if(x===e)return true;return false}
function okStr(c,e){return ok([c],e)}
const LETTERS={'الم':['الف','لام','ميم'],'المص':['الف','لام','ميم','صاد'],'الر':['الف','لام','را'],'المر':['الف','لام','ميم','را'],'كهيعص':['كاف','ها','يا','عين','صاد'],'طه':['طا','ها'],'طسم':['طا','سين','ميم'],'طس':['طا','سين'],'يس':['يا','سين'],'حم':['حا','ميم'],'عسق':['عين','سين','قاف'],'ص':['صاد'],'ق':['قاف'],'ن':['نون']};
const BSMSET=['بسم','الله','الرحمن','الرحيم'].map(x=>norm(x));
function isBsm(c){return c.some(x=>BSMSET.indexOf(x)>=0||/^بسم/.test(x)||x==='الله'||/^الرحم/.test(x))}
const ISTI=['اعوذ','بالله','من','الشيطان','الرجيم','السميع','العليم'].map(x=>norm(x));
function isIsti(c){return c.some(x=>ISTI.indexOf(x)>=0)}
function mk(exp,fl){return {exp,pos:0,cur:0,first:fl?fl.first:null,bsm:fl?fl.bsm:null,touched:false,lead:0,strict:!!fl?.strict}}
function clone(s){return {exp:s.exp,pos:s.pos,cur:s.cur,first:s.first,bsm:s.bsm,touched:s.touched,lead:s.lead,strict:s.strict}}
// toks: [{c:[cands],fin:bool}] ; returns events [{type:'ok',idx}|{type:'err',...}]
function step(st,toks,force){
 const ev=[],e=st.exp,N=e.length;
 const reveal=(a,b)=>{for(let i=a;i<b;i++)ev.push({type:'ok',idx:i});if(b>a)st.touched=true};
 while(st.cur<toks.length&&st.pos<N){
  const T=toks[st.cur],n1=toks[st.cur+1],n2=toks[st.cur+2],w=e[st.pos];
  /* Only a surah's opening word can be a muqatta'at. Before v17.45 this branch ran for ANY word that
     normalized to the same letters, and «أَلَمْ» normalizes to «الم»: a near miss on it («لام») made
     the matcher stop the whole delivery, so the pointer never moved again, no card was raised and
     nothing was said. A silent freeze is the worst failure the app can ship. */
  if(LETTERS[w]&&st.first&&st.first[st.pos]){const L=LETTERS[w];let all=true;for(let k=0;k<L.length;k++){const t=toks[st.cur+k];if(!t||!ok(t.c,L[k])){all=false;break}}if(all){reveal(st.pos,st.pos+1);st.pos++;st.cur+=L.length;continue}
   /* the recognizer may still be spelling the muqatta'at out one letter at a time (ألف … لام … را): a single letter name must never consume the whole word, or the rest of the letters arrive as errors. Wait only while the spelling can still arrive; a delivery that already carries enough tokens falls through to the normal handling, so this can never stop the matcher. */
   const t0=toks[st.cur];if(t0&&!ok(t0.c,w)&&L.some(n=>ok(t0.c,n))&&toks.length-st.cur<L.length)return ev}
  if(ok(T.c,w)){reveal(st.pos,st.pos+1);st.pos++;st.cur++;continue}
  if(n1&&ok(T.c.flatMap(a=>n1.c.map(b=>a+b)),w)){reveal(st.pos,st.pos+1);st.pos++;st.cur+=2;continue}
  if(n1&&n2&&w.length>=4&&ok(T.c.flatMap(a=>n1.c.flatMap(b=>n2.c.map(c=>a+b+c))),w)){reveal(st.pos,st.pos+1);st.pos++;st.cur+=3;continue}
  if(st.pos+1<N&&ok(T.c,w+e[st.pos+1])){reveal(st.pos,st.pos+2);st.pos+=2;st.cur++;continue}
  if(st.pos+2<N&&ok(T.c,w+e[st.pos+1]+e[st.pos+2])){reveal(st.pos,st.pos+3);st.pos+=3;st.cur++;continue}
  // basmala is optional at a surah opening: never an error either way
  if(st.first&&st.first[st.pos]&&!ok(T.c,w)&&isBsm(T.c)){st.cur++;continue}
  if(st.bsm&&st.bsm[st.pos]&&!ok(T.c,w)){
   let j=0;while(st.pos+j<N&&st.bsm[st.pos+j])j++;
   if(j&&st.pos+j<N&&ok(T.c,e[st.pos+j])){st.pos+=j;continue}
  }
  // repeats: stutter, running start, or going back a few words - never an error
 let rep=false;const KB=Math.min(20,st.pos,toks.length-st.cur);
 for(let k=KB;k>=2;k--){let m=true;for(let j=0;j<k;j++){const t=toks[st.cur+j];if(!t||!ok(t.c,e[st.pos-k+j])){m=false;break}}if(m){st.cur+=k;rep=true;break}}
 if(!rep)for(let k=1;k<=Math.min(5,st.pos);k++){const p=e[st.pos-k];if(ok(T.c,p)&&(p.length>2||sbest(T.c,p)>0.99)){st.cur++;rep=true;break}}
 if(!rep)for(let k=6;k<=Math.min(60,st.pos);k++){if(ok(T.c,e[st.pos-k])){st.cur++;rep=true;break}}
 if(!rep){
  outer:for(let m=Math.min(6,toks.length-st.cur);m>=2;m--){
   for(let p=Math.max(0,st.pos-60);p<=st.pos-m;p++){
    let mm=true;for(let j=0;j<m;j++){const t=toks[st.cur+j];if(!t||!ok(t.c,e[p+j])){mm=false;break}}
    if(mm){st.cur+=m;rep=true;break outer}
   }
  }
 }
 if(!rep&&!st.strict){ /* forward anchor: his words belong further ahead (a recognizer restart dropped the opening, or he continued while the app was busy) - jump to where he actually is instead of sitting on an old word */
  /* twelve words, not forty: the anchor exists for a dropped opening, and a forty word jump on
     three common words moved him across a passage he had not read */
  const lim=Math.min(N-3,st.pos+12);
  for(let p=st.pos+1;p<=lim;p++){
   let mm=true;
   for(let j=0;j<3;j++){const t=toks[st.cur+j];const ew=e[p+j];
    if(!t||!ew||ew.length<3||best(t.c,ew)<0.8){mm=false;break}}
   if(mm){st.pos=p;st.touched=true;rep=true;break}
  }
 }
 if(rep)continue
  // nothing recited yet: speech before the first word (isti'adha, "بسم الله", warm-up) is not a mistake
  if(!st.strict&&!st.touched&&st.pos===0&&st.lead<8){
   /* give the forward anchor three tokens to work with before swallowing the opening: he may have
      started in the middle of the ayah, and eating his first words one by one left the pointer at word 1 */
   if(toks.length-st.cur<3)return ev;
   st.lead++;st.cur++;continue}
  /* the isti'adha plus the basmala is nine words: a warm-up longer than that first cap must never
     turn into a mistake at the first real word (that fired the correction clip on every word after) */
  if(!st.touched&&st.pos===0&&st.lead<24&&(isIsti(T.c)||(st.lead>0&&isBsm(T.c)))){st.lead++;st.cur++;continue}
  if(st.first&&st.first[st.pos]&&!ok(T.c,w)&&isIsti(T.c)){st.cur++;continue}
  if(T.c.every(x=>x.length<=1)){st.cur++;continue}
  const fin=T.fin||force;
  // recognizer garbled this token but next token fits the following word
  const s1=sbest(T.c,w);
  const clear=s1<0.34&&(w.length>=3||T.c.every(x=>x.length>=3));
  /* the two words after the garbled one line up with the next two: he said the word, the recognizer
     misheard it, and how far off it looks must not matter. A two letter transposition inside «كان»
     («كنا», similarity 0.33) used to switch this forgiveness off and card a word he had said. */
  const twoAhead=!!(n1&&n2&&st.pos+2<N&&ok(n1.c,e[st.pos+1])&&ok(n2.c,e[st.pos+2]));
  if(!st.strict&&n1&&st.pos+1<N&&ok(n1.c,e[st.pos+1])&&(!clear||twoAhead)){reveal(st.pos,st.pos+2);st.pos+=2;st.cur+=2;continue}
  // stray noise token followed by the right word
  if(n1&&ok(n1.c,w)&&!ok(T.c,e[st.pos+1])){st.cur++;continue}
  // skipped ahead?
  let skipped=false;
  for(let j=1;j<=3&&st.pos+j<N;j++){
   /* a one word gap may be followed by a short word: for j===1 the match on a two letter word is
      exact (threshold 1.0) and it still has to be confirmed by the word after it, so the short word
      is no reason to stop looking */
   const t=e[st.pos+j];if((j>1&&t.length<3)||!ok(T.c,t))continue;
   /* a skip is confirmed only when the word after it was recognised: a word the engine never
      returned, with nothing recognised after it, counts as missing in the score but must not raise
      a card or the shaikh's clip */
   const conf=!!(n1&&st.pos+j+1<N&&ok(n1.c,e[st.pos+j+1]));
   if(!n1&&!force){return ev}
   const gap=e.slice(st.pos,st.pos+j);
   /* «بيقفل عليّ كلمة أنا قلتها»: one missing word is not evidence that he skipped it. A word the
      recognizer lost and a word he skipped leave the same transcript, and carding the loss stops his
      session for something he did say. One word gap with the words after it in place is credited;
      two or more still card. */
   if(!st.strict&&(gap.every(x=>x.length<=2)||(j===1&&conf))){reveal(st.pos,st.pos+j);st.pos+=j;skipped=true;break}
   if(conf){ev.push({type:'err',kind:'skip',idx:st.pos,said:T.c[0],after:toks.length-st.cur-1,confidence:T.confidence,final:T.fin});return ev}
   if(!n1)return ev;
  }
  if(skipped)continue;
  /* a token that only looks like the expected word is no longer credited: it goes on to the
     error path below like any other wrong word */
  if(!n1&&!force)return ev;
  if(!st.strict&&!clear&&force&&!n1){reveal(st.pos,st.pos+1);st.pos++;st.cur++;continue}
  if(!clear&&!(n1&&fin)&&!force)return ev;
  if(!fin&&!(toks.length-st.cur>=4))return ev;
  ev.push({type:'err',kind:'wrong',idx:st.pos,said:T.c[0],after:toks.length-st.cur-1,confidence:T.confidence,final:T.fin});return ev;
 }
 return ev;
}
