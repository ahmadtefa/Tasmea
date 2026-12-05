// JS that replaces webkitSpeechRecognition inside the app with a bridge to
// Android's native recognizer (speech_to_text). Injected at document start.
const String speechShimJs = r'''
(function(){
  if (window.__tasmeeShim) return;
  window.__tasmeeShim = true;
  function call(name, arg){
    try { return window.flutter_inappwebview.callHandler(name, arg); } catch(e) { return null; }
  }
  var cur = null;
  function mkResult(alts, isFinal){
    /* isFinal must sit on each result item as well as on the list: the page reads
       item.isFinal, and a list-level flag alone made every result look interim,
       so the pointer never committed and words only ever flashed as tentative */
    var r = alts.map(function(a){ return {transcript: a.t, confidence: a.c, isFinal: isFinal}; });
    r.isFinal = isFinal;
    r.item = function(i){ return r[i]; };
    return r;
  }
  function SR(){
    this.lang = 'ar-SA'; this.continuous = false; this.interimResults = false;
    this.maxAlternatives = 1;
    this.onresult = null; this.onend = null; this.onerror = null;
    this.onstart = null; this.onaudiostart = null;
    this._active = false; this._finals = []; this._partial = null;
  }
  SR.prototype.start = function(){
    if (this._active) throw new Error('InvalidStateError');
    this._active = true; this._finals = []; this._partial = null; cur = this;
    call('srStart', {lang: this.lang});
    var self = this; setTimeout(function(){ if(self._active && self.onstart) try{self.onstart({})}catch(e){} }, 0);
  };
  SR.prototype.stop = function(){ this._close(false); };
  SR.prototype.abort = function(){ this._close(false); };
  SR.prototype._close = function(fireEnd){
    if (!this._active) return;
    this._active = false; if (cur === this) cur = null;
    call('srStop', {});
    if (fireEnd && this.onend) try { this.onend({}); } catch(e){}
  };
  SR.prototype._emit = function(){
    if (!this.onresult) return;
    var list = this._finals.slice();
    if (this._partial) list.push(this._partial);
    list.item = function(i){ return list[i]; };
    var idx = Math.max(0, list.length - 1);
    try { this.onresult({resultIndex: idx, results: list}); } catch(e){}
  };
  window.__tasmeeSR = {
    partial: function(alts){
      if (!cur) return;
      cur._partial = mkResult(alts, false); cur._emit();
    },
    final: function(alts){
      if (!cur) return;
      cur._partial = null; cur._finals.push(mkResult(alts, true)); cur._emit();
    },
    segEnd: function(){
      // native session ended with no final result: keep what was heard
      if (!cur) return;
      if (cur._partial) {
        var p = cur._partial; p.isFinal = true;
        cur._finals.push(p); cur._partial = null; cur._emit();
      }
    },
    error: function(code){
      if (!cur) return;
      var c = cur; c._active = false; cur = null;
      if (c.onerror) try { c.onerror({error: code}); } catch(e){}
      if (c.onend) try { c.onend({}); } catch(e){}
    }
  };
  window.SpeechRecognition = SR;
  window.webkitSpeechRecognition = SR;
  window.__tasmeeApp = true;
})();
''';
