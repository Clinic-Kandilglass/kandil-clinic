/* ---- medical English for the clinic's own wording -------------------------------
   The table itself does NOT live here. It is rows in Supabase, read after sign-in and kept in
   memory, because its keys are his patients' own sentences and a static file on the public site
   is readable by anyone with the URL. This file carries only the lookup and the normalisers.

   Key: the Arabic string normalised — alef shapes, ta marbuta, final ya, doubled spaces and
   punctuation folded, so two spellings of one phrase are a single entry.
   Lookup order is decided by the caller: this table first, then the general dictionary, and when
   nothing answers, his Arabic is printed rather than a dash. ---------------------------------- */
var MED_AR_EN = {};
var MED_LOOSE = {};        /* the same table on a second key: letters only — no spaces, no punctuation, no harakat */
var MED_LOOSE_BAD = {};    /* a second key two different phrases share answers nothing at all */
var MED_LOADED = false;
var MED_LOADING = null;

function medNorm(s){
  s=String(s==null?'':s).replace(/\u0640/g,'');
  s=s.replace(/[\u0623\u0625\u0622\u0671]/g,'\u0627').replace(/\u0649/g,'\u064a').replace(/\u0629/g,'\u0647')
     .replace(/\u0624/g,'\u0648').replace(/\u0626/g,'\u064a');
  var out='';
  for(var i=0;i<s.length;i++){
    var c=s.charAt(i), code=c.charCodeAt(0);
    if((code>=0x0600&&code<=0x06FF)||(code>=48&&code<=57)||/[A-Za-z]/.test(c)||c===' '||c==='-'||c==='/'||c==='_') out+=c;
    else out+=' ';
  }
  return out.replace(/\s+/g,' ').trim();
}
/* The second key. The first key keeps a lot that is only how the sentence was typed: harakat
   (\u064B-\u0652 sit inside the Arabic block, so medNorm lets them through), the Arabic comma and
   question mark, Arabic-Indic digits, the Farsi shapes of kaf/ya/heh, and every space. A phrase
   stored from one copy of a sentence then misses the same sentence pasted from another source —
   which is exactly how a hospital's own wording arrives. So this key keeps the letters and the
   digits and throws away everything else: no spaces, no punctuation, no harakat, no tatweel, no
   invisible marks, digits in one shape. Two spellings of one phrase land on one key. */
function medLoose(s){
  s=String(s==null?'':s);
  s=s.replace(/[\u0640\u064B-\u065F\u0670\u06D6-\u06ED\u200B-\u200F\u202A-\u202E\uFEFF]/g,'');
  s=s.replace(/[\u0622\u0623\u0625\u0671\u0672\u0673]/g,'\u0627')
     .replace(/[\u0649\u064A\u06CC\u06D2]/g,'\u064A')
     .replace(/[\u0629\u06C1\u06BE\u06D5]/g,'\u0647')
     .replace(/[\u0643\u06A9]/g,'\u0643')
     .replace(/\u0624/g,'\u0648').replace(/\u0626/g,'\u064A')
     .replace(/[\u0660-\u0669]/g,function(d){ return String(d.charCodeAt(0)-0x0660); })
     .replace(/[\u06F0-\u06F9]/g,function(d){ return String(d.charCodeAt(0)-0x06F0); });
  var out='';
  for(var i=0;i<s.length;i++){
    var c=s.charAt(i), code=c.charCodeAt(0);
    if(code>=0x0621&&code<=0x064A) out+=c;                 /* an Arabic letter */
    else if(code>=48&&code<=57) out+=c;                    /* a digit: a number is part of the sentence */
    else if(code>=97&&code<=122) out+=c;
    else if(code>=65&&code<=90) out+=c.toLowerCase();
    /* everything else — space, full stop, comma, bracket, haraka, dash — is not part of the sentence */
  }
  return out;
}
function medEn(v){
  try{
    var k=medNorm(v);
    if(k && MED_AR_EN[k]) return MED_AR_EN[k];
    var lk=medLoose(v);
    if(lk && MED_LOOSE[lk] && !MED_LOOSE_BAD[lk]) return MED_LOOSE[lk];
    return '';
  }catch(e){ return ''; }
}
/* read once after sign-in; every later print reads it from memory */
function medLoad(force){
  if(MED_LOADED && !force) return Promise.resolve(true);
  if(MED_LOADING && !force) return MED_LOADING;
  MED_LOADING=(function(){
    try{
      if(typeof Cloud==='undefined' || !Cloud.medTerms) return Promise.resolve(false);
      return Cloud.medTerms().then(function(rows){
        if(!rows || !rows.length) return false;
        var m={}, L={}, B={};
        rows.forEach(function(r){
          if(!r || !r.ar || !r.en) return;
          var en=String(r.en), k=medNorm(r.ar);
          if(k) m[k]=en;
          var lk=medLoose(r.ar);
          /* two different phrases on one key: keep neither, so nothing is answered with the wrong
             sentence — a wrong medical sentence is worse than a dash */
          if(lk){ if(L[lk] && L[lk]!==en) B[lk]=1; else L[lk]=en; }
        });
        MED_AR_EN=m; MED_LOOSE=L; MED_LOOSE_BAD=B; MED_LOADED=true;
        return true;
      },function(){ return false; });
    }catch(e){ return Promise.resolve(false); }
  })();
  return MED_LOADING;
}
