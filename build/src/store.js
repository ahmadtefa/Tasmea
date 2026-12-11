/* ================= store: settings, history, mistake log, spaced repetition ================= */
const STORE = {
  get(k, d){ try{ const v = localStorage.getItem('tas16_'+k); return v===null? d : JSON.parse(v); }catch(_){ return d } },
  set(k, v){ try{ localStorage.setItem('tas16_'+k, JSON.stringify(v)); }catch(_){} },
  del(k){ try{ localStorage.removeItem('tas16_'+k); }catch(_){} }
};

const RECITERS = {
  hafs: [
    {id:'Husary_64kbps', name:'محمود خليل الحصري (مرتل — مع توقيت الكلمات)', timings:true},
    {id:'Minshawy_Murattal_128kbps', name:'محمد صديق المنشاوي (مرتل)'},
    {id:'Alafasy_128kbps', name:'مشاري راشد العفاسي'}
  ],
  warsh: [
    {id:'warsh/warsh_ibrahim_aldosary_128kbps', name:'إبراهيم الدوسري (ورش)', map:null},
    {id:'warsh/warsh_yassin_al_jazaery_64kbps', name:'ياسين الجزائري (ورش)', map:null},
    {id:'warsh/warsh_Abdul_Basit_128kbps', name:'عبد الباسط عبد الصمد (ورش)', map:'ab'}
  ]
};

const DEFAULTS = {
  theme:'theme-c', riwaya:'hafs', reciterHafs:'Husary_64kbps', reciterWarsh:'warsh/warsh_ibrahim_aldosary_128kbps',
  mode:'auto', hide:true, autoNext:true, repeatErr:false, taj:false, diag:false, font:'m', bsmRec:true, localSpeech:window.__tasmeeBundledModel===true
};
let SET = Object.assign({}, DEFAULTS, STORE.get('settings', {}));
function saveSet(){ STORE.set('settings', SET); }

/* session reports history: [{ts, sura, from, to, mode:'tasmee'|'test'|'final'|'mutashabihat'|'review',
   words, correct, mistakes:[{ay,exp,said}], score, durSec, riwaya}] */
let HISTORY = STORE.get('history', []);
function saveHistory(){ STORE.set('history', HISTORY.slice(-200)); }

/* mistake log: key = riwaya:sura:ayah:wordNorm -> {sura,ayah,word,exp,count,last,next,level,riwaya}
   spaced repetition levels (days): 0->1->3->7->16->35 */
const SR_DAYS = [1,3,7,16,35,90];
let MISTAKES = STORE.get('mistakes', {});
function saveMistakes(){ STORE.set('mistakes', MISTAKES); }
function logMistake(riwaya, sura, ayah, exp, said){
  const wn = norm(exp);
  const key = riwaya+':'+sura+':'+ayah+':'+wn;
  const now = Date.now();
  const m = MISTAKES[key] || {sura, ayah, word: exp, count:0, level:0, riwaya, first: now};
  m.count++; m.last = now; m.lastSaid = said || null;
  m.level = 0;
  m.next = now + SR_DAYS[0]*86400000;
  MISTAKES[key] = m; saveMistakes();
}
function markReviewed(key, remembered){
  const m = MISTAKES[key]; if(!m) return;
  const now = Date.now();
  if(remembered){ m.level = Math.min(m.level+1, SR_DAYS.length-1); }
  else { m.level = 0; m.count++; }
  m.last = now;
  m.next = now + SR_DAYS[m.level]*86400000;
  saveMistakes();
}
function dueMistakes(){
  const now = Date.now();
  return Object.entries(MISTAKES).filter(([k,m]) => m.riwaya===SET.riwaya && m.next <= now)
    .sort((a,b) => a[1].next - b[1].next);
}

/* grading helpers */
function gradeOf(pct){ return pct>=95?'ممتاز':pct>=85?'جيد جدًا':pct>=70?'جيد':pct>=50?'مقبول':'يحتاج مراجعة'; }
function suraGrades(){
  // per sura: weighted accuracy across sessions
  const agg = {};
  for(const h of HISTORY){
    if(h.sura===0||!h.words)continue;
    const k = h.riwaya+':'+h.sura;
    const a = agg[k] || {words:0, correct:0, n:0};
    a.words += h.words; a.correct += h.correct; a.n++;
    agg[k] = a;
  }
  return agg;
}
