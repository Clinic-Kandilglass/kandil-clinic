/* ---- medical English for the clinic's own wording -------------------------------
   The table itself does NOT live here. It is rows in Supabase, read after sign-in and kept in
   memory, because its keys are his patients' own sentences and a static file on the public site
   is readable by anyone with the URL. This file carries only the lookup and the normaliser.

   Key: the Arabic string normalised — alef shapes, ta marbuta, final ya, doubled spaces and
   punctuation folded, so two spellings of one phrase are a single entry.
   Lookup order is decided by the caller: this table first, then the general dictionary, and when
   nothing answers, his Arabic is printed rather than a dash. ---------------------------------- */
var MED_AR_EN = {};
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
function medEn(v){
  try{
    var k=medNorm(v);
    return (k && MED_AR_EN[k]) ? MED_AR_EN[k] : '';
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
        var m={};
        rows.forEach(function(r){
          var k=medNorm(r && r.ar);
          if(k && r && r.en) m[k]=String(r.en);
        });
        MED_AR_EN=m; MED_LOADED=true;
        return true;
      },function(){ return false; });
    }catch(e){ return Promise.resolve(false); }
  })();
  return MED_LOADING;
}
