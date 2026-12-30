/* cloud.js — the app's link to the shared database.
   Plain fetch, no SDK, so the app stays a single offline-capable page.
   Only the publishable key ever lives here. Nothing elevated ships. */
window.Cloud=(function(){
  var CFG={url:'', key:''};
  var SKEY='kandil_session_v1';
  var S=null;
  var PAGE=1000;

  function cfg(url,key){ CFG.url=String(url||'').replace(/\/+$/,''); CFG.key=String(key||''); return configured(); }
  function configured(){ return !!(CFG.url && CFG.key); }
  function session(){ return S; }
  function headers(at){
    var h={'apikey':CFG.key,'Content-Type':'application/json'};
    if(at) h['Authorization']='Bearer '+at;
    return h;
  }
  function loadSession(){
    try{ S=JSON.parse(localStorage.getItem(SKEY)||'null'); }catch(e){ S=null; }
    return S;
  }
  function saveSession(x){
    S=x;
    try{ if(x) localStorage.setItem(SKEY,JSON.stringify(x)); else localStorage.removeItem(SKEY); }catch(e){}
  }
  function errText(j,status){
    if(j && (j.error_description || j.msg)) return j.error_description || j.msg;
    if(j && j.message) return j.message;
    return 'HTTP '+status;
  }
  function friendly(msg){
    var m=String(msg||'');
    if(/already registered|already been registered/i.test(m)) return 'الاسم ده مستخدم بالفعل';
    if(/password.*(short|6 characters)/i.test(m)) return 'كلمة السر قصيرة — 6 حروف على الأقل';
    if(/signups? not allowed|signup is disabled/i.test(m)) return 'فتح الحسابات مقفول في إعدادات المشروع';
    if(/invalid login credentials/i.test(m)) return 'الإيميل أو كلمة السر غلط';
    if(/email not confirmed/i.test(m)) return 'الإيميل لسه ما اتأكدش';
    if(/jwt expired|token is expired|invalid claim/i.test(m)) return 'انتهت الجلسة، سجّل الدخول تاني';
    if(/row-level security|permission denied/i.test(m)) return 'الحساب ده مش مسموح له بالعملية دي';
    if(/failed to fetch|networkerror|load failed/i.test(m)) return 'مفيش اتصال بالإنترنت';
    return m || 'حصل خطأ';
  }

  async function signIn(email, pass){
    if(!configured()) throw new Error('الإعداد ناقص');
    var r=await fetch(CFG.url+'/auth/v1/token?grant_type=password',{
      method:'POST', headers:headers(null), cache:'no-store',
      body:JSON.stringify({email:String(email||'').trim(), password:String(pass||'')})
    });
    var j={}; try{ j=await r.json(); }catch(e){}
    if(!r.ok) throw new Error(friendly(errText(j,r.status)));
    saveSession({
      at:j.access_token, rt:j.refresh_token,
      exp:Date.now()+((j.expires_in||3600)*1000)-30000,
      uid:(j.user&&j.user.id)||'', email:(j.user&&j.user.email)||''
    });
    return S;
  }
  /* ---- login rate limit ----
     Three failed attempts for one username lock it for a minute, then five, then fifteen. The
     counter lives on the server (public.login_attempt) and is reached without a session, because
     the whole point is to be there before anyone is signed in. A missing function (the SQL has not
     been run) is not a lock-out: it throws and the caller falls back to its own local counter. */
  async function rpcAnon(fn, body){
    if(!configured()) throw new Error('الإعداد ناقص');
    var r=await fetch(CFG.url+'/rest/v1/rpc/'+fn,{
      method:'POST', cache:'no-store',
      headers:{'apikey':CFG.key,'Authorization':'Bearer '+CFG.key,'Content-Type':'application/json'},
      body:JSON.stringify(body||{})
    });
    if(!r.ok){ var j={}; try{ j=await r.json(); }catch(e){} var raw=errText(j,r.status); var er=new Error(friendly(raw)); er.raw=raw; er.status=r.status; throw er; }
    var t=await r.text(); return t?JSON.parse(t):null;
  }
  /* the server counts by the address the request came from, never by the username: a wrong guess
     on one name must not be able to lock that name, and one person guessing must not lock the clinic */
  async function loginCheck(){ return await rpcAnon('clinic_login_check',{}); }
  async function loginFail(){ return await rpcAnon('clinic_login_fail',{}); }
  async function loginOk(){ return await rpcAnon('clinic_login_ok',{}); }

  // Re-authentication for exports: proves the password again without touching the session.
  async function recheck(pass){
    if(!configured()) throw new Error('الإعداد ناقص');
    var em=(S&&S.email)||'';
    if(!em) throw new Error('التصدير محتاج تسجيل دخول');
    var r=await fetch(CFG.url+'/auth/v1/token?grant_type=password',{
      method:'POST', headers:headers(null), cache:'no-store',
      body:JSON.stringify({email:em, password:String(pass||'')})
    });
    var j={}; try{ j=await r.json(); }catch(e){}
    if(!r.ok) throw new Error(friendly(errText(j,r.status)));
    return true;
  }
  async function changePassword(newPass){
    if(!S||!S.at) throw new Error('سجّل الدخول الأول');
    var r=await fetch(CFG.url+'/auth/v1/user',{method:'PUT',headers:headers(S.at),cache:'no-store',
      body:JSON.stringify({password:String(newPass||'')})});
    var j={}; try{ j=await r.json(); }catch(e){}
    if(!r.ok) throw new Error(friendly(errText(j,r.status)));
    return true;
  }
  async function refresh(){
    if(!S || !S.rt) throw new Error('انتهت الجلسة، سجّل الدخول تاني');
    var r=await fetch(CFG.url+'/auth/v1/token?grant_type=refresh_token',{
      method:'POST', headers:headers(null), cache:'no-store',
      body:JSON.stringify({refresh_token:S.rt})
    });
    if(!r.ok){ saveSession(null); throw new Error('انتهت الجلسة، سجّل الدخول تاني'); }
    var j=await r.json();
    saveSession({
      at:j.access_token, rt:j.refresh_token,
      exp:Date.now()+((j.expires_in||3600)*1000)-30000,
      uid:(j.user&&j.user.id)||S.uid, email:(j.user&&j.user.email)||S.email
    });
    return S;
  }
  async function signOut(){
    var at=S&&S.at;
    saveSession(null);
    if(at){
      try{ await fetch(CFG.url+'/auth/v1/logout',{method:'POST',headers:headers(at),cache:'no-store'}); }catch(e){}
    }
  }
  async function api(path, opts, retried){
    opts=opts||{};
    if(!S) throw new Error('سجّل الدخول الأول');
    /* a session object without an access token would reach the table as an anonymous request, and the
       policies answer that with 42501 «new row violates row-level security policy» — a message that
       says nothing about the real problem. One refresh is tried first, and only then is it named. */
    if(!S.at){
      if(S.rt){ try{ await refresh(); }catch(e0){} }
      if(!S || !S.at) throw new Error('انتهت الجلسة، سجّل الدخول تاني');
    }
    if(S.exp && Date.now()>S.exp) await refresh();
    var h=headers(S.at);
    if(opts.headers){ for(var k in opts.headers) h[k]=opts.headers[k]; }
    var r, _ab=null;
    try{
      /* a request that never comes back used to hold the sync lock forever: nothing uploaded,
         nothing said. Forty-five seconds and it fails like any other network error. */
      var _ac=(typeof AbortController!=='undefined')?new AbortController():null;
      if(_ac){ _ab=setTimeout(function(){ try{ _ac.abort(); }catch(e){} },45000); }
      r=await fetch(CFG.url+path,{method:opts.method||'GET',headers:h,body:opts.body,cache:'no-store',signal:_ac?_ac.signal:undefined});
      if(_ab){ clearTimeout(_ab); _ab=null; }
    }catch(e){ if(_ab) clearTimeout(_ab); var ne=new Error('مفيش اتصال بالإنترنت'); ne.raw='network'; ne.status=0; throw ne; }
    if(r.status===401 && !retried){ await refresh(); return api(path,opts,true); }
    if(!r.ok){
      var j={}; try{ j=await r.json(); }catch(e){}
      var raw=errText(j,r.status);
      var er=new Error(friendly(raw)); er.raw=raw; er.status=r.status;   /* the raw text says what is really wrong */
      er.method=opts.method||'GET'; er.path=path;                        /* kept so the diagnostic can show what was refused */
      throw er;
    }
    if(r.status===204) return opts.wantHeaders?{body:null,headers:r.headers,status:204}:null;
    var txt=await r.text();
    var body=txt?JSON.parse(txt):null;
    return opts.wantHeaders?{body:body,headers:r.headers,status:r.status}:body;
  }

  /* the per-section permissions live in app_user.perms. A database that has not had the v6 script
     run yet has no such column, and asking for it would fail the whole sign-in check and leave every
     account read-only — so the first read tries with it and falls back without it. */
  var PERMS_COL=null;
  async function self(){
    if(!S) return null;
    var base='/rest/v1/app_user?user_id=eq.'+encodeURIComponent(S.uid)+'&limit=1';
    if(PERMS_COL!==false){
      try{
        var r=await api('/rest/v1/app_user?select=role,display_name,active,perms'+'&user_id=eq.'+encodeURIComponent(S.uid)+'&limit=1');
        PERMS_COL=true;
        return (r&&r[0])||null;
      }catch(e){ PERMS_COL=false; }
    }
    var r2=await api('/rest/v1/app_user?select=role,display_name,active'+'&user_id=eq.'+encodeURIComponent(S.uid)+'&limit=1');
    return (r2&&r2[0])||null;
  }
  function hasPermsCol(){ return PERMS_COL!==false; }

  /* ---------- case type variants ---------- */
  // The register column is generated from case_type, so an unrecognised spelling
  // would quietly file an injury as a patient. Normalise only what is provably the
  // same word, and refuse anything else.
  function normAr(s){
    return String(s==null?'':s)
      .replace(/[\u064B-\u0652\u0670\u0640]/g,'')
      .replace(/[\u0623\u0625\u0622\u0671]/g,'\u0627')
      .replace(/\u0649/g,'\u064A').replace(/\u0629/g,'\u0647')
      .replace(/[^\u0621-\u064A\s]/g,' ')
      .replace(/\s+/g,' ').trim();
  }
  var TYPE_CANON={'\u0645\u0631\u0636\u064A':'\u0645\u0631\u0636\u0649',
                  '\u0627\u062F\u0639\u0627\u0621 \u0627\u0635\u0627\u0628\u0647 \u0639\u0645\u0644':'\u0627\u062F\u0639\u0627\u0621 \u0627\u0635\u0627\u0628\u0629 \u0639\u0645\u0644',
                  '\u0645\u062D\u0627\u0648\u0644\u0647 \u062A\u0645\u0627\u0631\u0636':'\u0645\u062D\u0627\u0648\u0644\u0629 \u062A\u0645\u0627\u0631\u0636'};
  function mapCaseType(raw){
    var n=normAr(raw);
    if(!n) return {ok:true, value:'\u0645\u0631\u0636\u0649', empty:true, same:false};
    var v=TYPE_CANON[n];
    if(v) return {ok:true, value:v, empty:false, same:(String(raw).trim()===v)};
    return {ok:false, value:null, raw:String(raw)};
  }
  function typeReport(db){
    var all=(db.i||[]).concat(db.p||[]), m={}, order=[];
    all.forEach(function(r){
      var raw=(r&&r[5]==null)?'':String(r[5]);
      var k=raw;
      if(!m[k]){ m[k]={raw:k, count:0}; order.push(k); }
      m[k].count++;
    });
    return order.map(function(k){
      var e=m[k], mp=mapCaseType(e.raw);
      return {raw:e.raw, count:e.count, target:mp.value, ok:mp.ok, empty:!!mp.empty, same:!!mp.same};
    });
  }

  /* ---------- rows <-> the app's 13-field record ---------- */
  /* the "excluded from the report" column may not exist yet on an older project:
     checked once per session, and left out of every write until it does */
  /* only a real «no such column» answer switches the column off. A dropped connection, an
     expired token or a server hiccup must never make the app quietly stop writing the flag,
     because that is what leaves a mark stuck on one device. */
  var _noExcl=(function(){ try{ return localStorage.getItem('kandil_no_excl')==='1'; }catch(e){ return false; } })();
  function missingColumn(e){
    var m=String((e&&(e.raw||e.message))||'')+' '+String((e&&e.status)||'');
    return /42703|PGRST204|column .* does not exist|Could not find the .* column/i.test(m);
  }
  async function checkExcl(){
    try{
      await api('/rest/v1/clinic_case?select=excluded_from_report&limit=0');
      _noExcl=false; try{ localStorage.setItem('kandil_no_excl','0'); }catch(e){}
    }catch(e){
      if(missingColumn(e)){ _noExcl=true; try{ localStorage.setItem('kandil_no_excl','1'); }catch(_){} }
      /* anything else: keep what we knew and try again next time */
    }
    return !_noExcl;
  }
  function exclCol(){ return !_noExcl; }
  /* «معلقة»: a case registered before the hospital and leave facts were known. It is a cloud column
     so every device shows the same list; until the column exists the flag stays on the device and
     the app says so instead of pretending it is shared. */
  var _noPending=(function(){ try{ return localStorage.getItem('kandil_no_pending')==='1'; }catch(e){ return false; } })();
  function pendingCol(){ return !_noPending; }
  /* The device-only flag must never outlive the column. Once the migration has run, the app asks
     the table itself and clears the flag, so a device that went through the missing-column moment
     does not stay device-only for ever. */
  async function probePendingCol(){
    try{
      await api('/rest/v1/clinic_case?select=pending&limit=0',{cache:'no-store'});
      if(_noPending){ _noPending=false; try{ localStorage.setItem('kandil_no_pending','0'); }catch(e){} }
      return true;
    }catch(e){
      if(missingColumn(e)){ markNoPending(); return false; }
      return !_noPending;                 /* a network error proves nothing: leave the flag as it was */
    }
  }
  function markNoPending(){ _noPending=true; try{ localStorage.setItem('kandil_no_pending','1'); }catch(e){} }
  function noProcCol(){ try{ return localStorage.getItem('kandil_no_proc_col')==='1'; }catch(e){ return false; } }
  /* the three hospital columns are optional: the app asks the table once, and hides the fields
     when they are not there yet, so nothing is typed into a field that cannot be saved */
  /* the disability columns are optional like the hospital ones: the case asks the table once and
     hides «هل حصل عجز؟» until the columns exist, so nothing is typed into a field that cannot save */
  /* «حادث جسيم»: اختياره بالإيد بيغلب البنود، فبيتحفظ كعمودين على الحالة نفسها */
  var _serCols=null;
  function seriousCols(){ return _serCols===true; }
  async function probeSeriousCols(){
    if(_serCols!==null) return _serCols;
    try{
      await api('/rest/v1/clinic_case?select=serious_override,serious_note&limit=0',{cache:'no-store'});
      _serCols=true;
    }catch(e){ if(missingColumn(e)) _serCols=false; }
    return _serCols===true;
  }
  var _disCols=null;
  function disabCols(){ return _disCols===true; }
  async function probeDisabCols(){
    if(_disCols!==null) return _disCols;
    try{
      await api('/rest/v1/clinic_case?select=disability,disability_pct&limit=0',{cache:'no-store'});
      _disCols=true;
    }catch(e){ if(missingColumn(e)) _disCols=false; }
    return _disCols===true;
  }
  var _hospCols=null;
  function hospCols(){ return _hospCols===true; }
  async function probeHospCols(){
    if(_hospCols!==null) return _hospCols;
    try{
      await api('/rest/v1/clinic_case?select=hospital_diagnosis,hospital_procedure,absence_start&limit=0',{cache:'no-store'});
      _hospCols=true;
    }catch(e){
      /* only «the column is not there» means no. A dropped connection, a session that is not
         signed in yet or a server hiccup must not hide these columns for the whole session —
         that is how a case got saved on the device and never sent up. */
      if(missingColumn(e)) _hospCols=false;
    }
    return _hospCols===true;
  }
  function num(v){ var n=parseFloat(String(v==null?'':v).replace(/[^\d.\-]/g,'')); return isNaN(n)?0:n; }
  /* ---------- leave periods ----------
     Leave can be extended more than once on the same injury, so each case keeps a list of
     periods: its own first day and number of days. The table is optional - the app asks once
     and hides the extension control until the table is there, so nothing is typed into a
     field that cannot be saved. The case row keeps the total in leave_days and the first
     period's day in absence_start, so every existing screen and print still reads one number. */
  var _lpCols=null;
  function lpCols(){ return _lpCols===true; }
  async function probeLeavePeriods(force){
    if(_lpCols!==null && !force) return _lpCols;
    try{
      await api('/rest/v1/clinic_leave_period?select=id&limit=0',{cache:'no-store'});
      _lpCols=true;
    }catch(e){ _lpCols=false; }
    return _lpCols;
  }
  async function listLeavePeriods(){
    if(!await probeLeavePeriods()) return [];
    var out=[], from=0, PAGE=1000;
    for(;;){
      var chunk=await api('/rest/v1/clinic_leave_period?select=id,case_id,seq,start_date,days&deleted_at=is.null&order=case_id.asc,seq.asc',{
        headers:{'Range-Unit':'items','Range':from+'-'+(from+PAGE-1)}
      });
      if(!chunk||!chunk.length) break;
      out=out.concat(chunk);
      if(chunk.length<PAGE) break;
      from+=PAGE;
    }
    return out;
  }
  /* writes one case's whole period list: updates the ones that kept their id, inserts the new
     ones, and soft-deletes the ones he removed, so nothing is ever hard-deleted from his data */
  async function saveLeavePeriods(caseId, list){
    if(!caseId) throw new Error('الحالة لسه ما اترفعتش للسحابة');
    if(!await probeLeavePeriods()) return {unsupported:true};
    var cur=await api('/rest/v1/clinic_leave_period?select=id&case_id=eq.'+encodeURIComponent(caseId)+'&deleted_at=is.null',{cache:'no-store'});
    var byId={}; (cur||[]).forEach(function(o){ byId[o.id]=1; });
    var keep={};
    for(var i=0;i<list.length;i++){
      var p=list[i];
      var body={seq:i+1, start_date:p.start||null, days:Number(p.days||0)};
      if(p.id && byId[p.id]){
        await api('/rest/v1/clinic_leave_period?id=eq.'+encodeURIComponent(p.id),{method:'PATCH',headers:{'Prefer':'return=minimal'},body:JSON.stringify(body)});
        keep[p.id]=1; p.seq=i+1;
      }else{
        body.id=uuid(); body.case_id=caseId;
        await api('/rest/v1/clinic_leave_period',{method:'POST',headers:{'Prefer':'return=minimal'},body:JSON.stringify(body)});
        p.id=body.id; p.seq=i+1; keep[body.id]=1;
      }
    }
    var gone=Object.keys(byId).filter(function(id){ return !keep[id]; });
    for(var j=0;j<gone.length;j++){
      await api('/rest/v1/clinic_leave_period?id=eq.'+encodeURIComponent(gone[j]),{method:'PATCH',
        headers:{'Prefer':'return=minimal'},body:JSON.stringify({deleted_at:new Date().toISOString()})});
    }
    /* قراءة تأكيد واحدة بعد الحذف (قراءة بس، مفيش كتابة): الحذف ناعم، والصلاحية ممكن ترفضه في صمت.
       الـ PATCH بـ return=minimal مش بيقول حصل إيه، فالصف كان يفضل حي في السحابة ويرجع في أول سحب. */
    var stuck=0;
    if(gone.length){
      try{
        var after=await api('/rest/v1/clinic_leave_period?select=id&case_id=eq.'+encodeURIComponent(caseId)+'&deleted_at=is.null',{cache:'no-store'});
        var live={}; (after||[]).forEach(function(o2){ live[o2.id]=1; });
        stuck=gone.filter(function(id){ return live[id]; }).length;
      }catch(e){ stuck=0; }   /* القراءة نفسها فشلت: مش دليل على إن الحذف وصل، ومش دليل على العكس */
    }
    return {saved:list.length, removed:gone.length, stuck:stuck};
  }

  function wall(s){                       // "YYYY-MM-DD HH:MM" -> "YYYY-MM-DDTHH:MM:SS", no zone, no shifting
    var m=/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(String(s||''));
    return m ? (m[1]+'-'+m[2]+'-'+m[3]+'T'+m[4]+':'+m[5]+':00') : null;
  }
  function back(s){ return String(s||'').replace('T',' ').slice(0,16); }
  function toRow(r, batch){
    var o={
      person_name: String(r[0]==null?'':r[0]),
      person_code: r[1]?String(r[1]):null,
      dept: r[2]?String(r[2]):null,
      factory: r[3]?String(r[3]):null,
      occurred_at: wall(r[4]),
      case_type: (mapCaseType(r[5]).value || String(r[5]||'')),
      diagnosis: r[6]?String(r[6]):null,
      treatment: r[7]?String(r[7]):null,
      hospital: r[8]?String(r[8]):null,
      leave_days_raw: r[9]==null?'':String(r[9]),
      leave_days: num(r[9]),
      injury_details: r[10]?String(r[10]):null,
      tf_code: String(r[11]||''),
      manager_name: r[12]?String(r[12]):null,
      import_batch: batch||null
    };
    if(!noProcCol()) o.proc_note = (r[14]==null||String(r[14]).trim()==='')?null:String(r[14]);
    /* التلاتة بيتنفذوا دايمًا، والقيمة الفاضية بتتبعت null عشان تمسح اللي في السحابة — زي proc_note
       بالظبط. قبل كده كانوا جوه شرط hospCols(): لو الاستطلاع فشل أو الجلسة قالت «العمود مش موجود»،
       الحقل كان بيتشال من الرفع في صمت والسحابة تفضل شايلة القيمة القديمة، فالسحب يرجعها.
       ولو العمود مش موجود فعلًا، dropRefused بتشيلهم وتبعت الصف تاني من غيرهم. */
    o.hospital_diagnosis = (r[16]==null||String(r[16]).trim()==='')?null:String(r[16]);
    o.hospital_procedure = (r[17]==null||String(r[17]).trim()==='')?null:String(r[17]);
    o.absence_start = (r[18]==null||String(r[18]).trim()==='')?null:String(r[18]);
    if(seriousCols()){
      o.serious_override = (r[23]==='1'||r[23]==='0')?String(r[23]):null;
      o.serious_note = (r[24]==null||String(r[24]).trim()==='')?null:String(r[24]);
    }
    if(disabCols()){
      o.disability = !!r[21];
      o.disability_pct = (r[22]==null||String(r[22]).trim()==='')?null:num(r[22]);
    }
    if(exclCol()) o.excluded_from_report = !!r[15];
    if(pendingCol()) o.pending = !!r[20];
    if(r[13]) o.id=r[13];
    return o;
  }
  function toRecord(o){
    var rec=[o.person_name||'', o.person_code||'', o.dept||'', o.factory||'',
            back(o.occurred_at), o.case_type||'', o.diagnosis||'', o.treatment||'',
            o.hospital||'', o.leave_days_raw==null?'':o.leave_days_raw, o.injury_details||'',
            o.tf_code||'', o.manager_name||''];
    rec[13]=o.id||'';
    rec[14]=o.proc_note||'';
    rec[15]=o.excluded_from_report?'1':'';
    rec[20]=o.pending?'1':'';
    rec[16]=o.hospital_diagnosis||'';
    rec[17]=o.hospital_procedure||'';
    rec[18]=o.absence_start||'';
    rec[23]=(o.serious_override==='1'||o.serious_override==='0')?String(o.serious_override):'';
    rec[24]=o.serious_note||'';
    rec[21]=o.disability?'1':'';
    rec[22]=(o.disability_pct==null||o.disability_pct==='')?'':String(o.disability_pct);
    /* slot 19 is when the case was recorded, not when it happened: the report numbers cases by
       this, so the number of a case never depends on its injury date */
    rec[19]=o.created_at||'';
    return rec;
  }

  /* PostgREST builds one INSERT from the whole array, so every object in a batch must
     carry exactly the same keys. If they do not it answers "All object keys must match"
     and nothing goes up at all, which is what a hand-entered case hit. Batches are split
     by their key signature here, and the same split is applied again if one slips through. */
  function keySig(o){ return Object.keys(o).sort().join(','); }
  function splitByKeys(rows){
    var groups={}, order=[];
    rows.forEach(function(o){ var k=keySig(o); if(!groups[k]){ groups[k]=[]; order.push(k); } groups[k].push(o); });
    return order.map(function(k){ return groups[k]; });
  }
  function sameKeySet(a){
    var k=null;
    for(var i=0;i<a.length;i++){ var s=keySig(a[i]); if(k===null) k=s; else if(s!==k) return false; }
    return true;
  }
  function isDupErr(m){ return /duplicate key|23505/i.test(String(m||'')); }
  /* ids the cloud refused to insert because the row is already there: a soft-deleted case whose
     device copy is being offered back up. The caller drops that copy instead of keeping it. */
  var _dups=[];
  function takeDups(){ var a=_dups.slice(); _dups=[]; return a; }
  async function postCases(part){
    if(!part || !part.length) return;
    if(!sameKeySet(part)){
      var groups=splitByKeys(part);
      for(var g=0;g<groups.length;g++) await postCases(groups[g]);
      return;
    }
    try{
      var ins=await api('/rest/v1/clinic_case',{method:'POST',body:JSON.stringify(part),headers:{'Prefer':'return=representation'}});
      if(!Array.isArray(ins) || !ins.length) throw new Error('السحابة ما رجّعتش الصف بعد الرفع');
    }catch(e){
      var msg=String((e&&e.message)||e||'');
      if(/\bpending\b/i.test(msg) && missingColumn(e)){
        markNoPending();
        var slimP=part.map(function(o){ var c={}; for(var k in o){ if(k!=='pending') c[k]=o[k]; } return c; });
        await postCases(slimP);
        return;
      }
      if(/excluded_from_report/i.test(msg) && missingColumn(e)){
        _noExcl=true; try{ localStorage.setItem('kandil_no_excl','1'); }catch(_){}
        var slimE=part.map(function(o){ var c={}; for(var k in o){ if(k!=='excluded_from_report') c[k]=o[k]; } return c; });
        await postCases(slimE);
        return;
      }
      if(/hospital_diagnosis|hospital_procedure|absence_start/i.test(msg) && missingColumn(e)){
        _hospCols=false;
        var slimH=part.map(function(o){ var c={}; for(var k in o){ if(k!=='hospital_diagnosis'&&k!=='hospital_procedure'&&k!=='absence_start') c[k]=o[k]; } return c; });
        await postCases(slimH);
        return;
      }
      if(/proc_note/i.test(msg)){
        try{ localStorage.setItem('kandil_no_proc_col','1'); }catch(_){}
        var slim=part.map(function(o){ var c={}; for(var k in o){ if(k!=='proc_note') c[k]=o[k]; } return c; });
        await postCases(slim);
        return;
      }
      if(isDupErr(msg)){
        /* a retry met rows that are already in the cloud: send them one by one and skip those */
        for(var i=0;i<part.length;i++){
          try{ await api('/rest/v1/clinic_case',{method:'POST',body:JSON.stringify([part[i]]),headers:{'Prefer':'return=minimal'}}); }
          catch(e2){
            if(!isDupErr(String((e2&&e2.message)||e2||''))) throw e2;
            if(part[i] && part[i].id) _dups.push(String(part[i].id));
          }
        }
        return;
      }
      throw e;
    }
  }
  async function createUser(email, password){
    var r=await fetch(CFG.url+'/auth/v1/signup',{
      method:'POST',
      headers:{'apikey':CFG.key,'Content-Type':'application/json'},
      cache:'no-store',
      body:JSON.stringify({email:email,password:password})
    });
    var j={}; try{ j=await r.json(); }catch(e){}
    if(!r.ok) throw new Error(friendly(errText(j,r.status)));
    var id=(j.user&&j.user.id)||j.id||((j.data&&j.data.user&&j.data.user.id));
    if(!id) throw new Error('مش عارف أعمل الحساب');
    return id;
  }
  async function listUsers(){
    if(hasPermsCol()){
      try{ return await api('/rest/v1/app_user?select=user_id,role,display_name,active,perms&order=display_name.asc'); }
      catch(e){ PERMS_COL=false; }
    }
    return await api('/rest/v1/app_user?select=user_id,role,display_name,active&order=display_name.asc');
  }
  async function addUserRow(id, role, name, perms){
    var row={user_id:id,role:role,display_name:name,active:true};
    if(perms && hasPermsCol()) row.perms=perms;
    try{
      await api('/rest/v1/app_user',{method:'POST',headers:{'Prefer':'return=minimal'},body:JSON.stringify(row)});
    }catch(e){
      if(!perms) throw e;
      delete row.perms;   /* the column is not there yet: the account is still created, the role decides */
      PERMS_COL=false;
      await api('/rest/v1/app_user',{method:'POST',headers:{'Prefer':'return=minimal'},body:JSON.stringify(row)});
    }
  }
  async function updateUser(id, patch){
    await api('/rest/v1/app_user?user_id=eq.'+encodeURIComponent(id),{method:'PATCH',
      headers:{'Prefer':'return=minimal'},body:JSON.stringify(patch)});
  }
  /* حذف الحساب بالكامل: دالة على السيرفر بتشيل صف الحساب وسجل الدخول بتاعه في خطوة واحدة.
     الحساب المالك مرفوض فيها، وكذلك حسابك انت. */
  async function deleteUser(id){
    await api('/rest/v1/rpc/clinic_delete_user',{method:'POST',
      headers:{'Prefer':'return=minimal'},body:JSON.stringify({uid:id})});
    return true;
  }
  async function listCases(){
    var out=[], from=0;
    for(;;){
      var chunk=await api('/rest/v1/clinic_case?select=*&deleted_at=is.null&order=occurred_at.asc',{
        headers:{'Range-Unit':'items','Range':from+'-'+(from+PAGE-1)}
      });
      if(!chunk||!chunk.length) break;
      out=out.concat(chunk);
      if(chunk.length<PAGE) break;
      from+=PAGE;
    }
    return out;
  }
  /* only the rows that moved since the last pull: the whole table is downloaded once per device,
     and after that this is what comes down. updated_at is set by the database on every write. */
  async function listCasesSince(sinceIso){
    if(!sinceIso) return await listCases();
    var out=[], from=0;
    for(;;){
      var chunk=await api('/rest/v1/clinic_case?select=*&deleted_at=is.null&or=(updated_at.gt.'+encodeURIComponent(sinceIso)+',created_at.gt.'+encodeURIComponent(sinceIso)+')&order=updated_at.asc',{
        headers:{'Range-Unit':'items','Range':from+'-'+(from+PAGE-1)}
      });
      if(!chunk||!chunk.length) break;
      out=out.concat(chunk);
      if(chunk.length<PAGE) break;
      from+=PAGE;
    }
    return out;
  }
  /* the ids deleted since then: a few bytes instead of the whole bin every time */
  async function deletedSince(sinceIso){
    if(!sinceIso) return await deletedIds();
    return await api('/rest/v1/clinic_case?select=id&deleted_at=gt.'+encodeURIComponent(sinceIso)+'&order=deleted_at.asc&limit=2000');
  }
  /* one case's rows straight from the cloud — used by the matching check in الإعدادات.
     It reads the row even when deleted_at is set, so the check can say the case exists
     in the cloud but is marked deleted. */
  async function caseByCode(code){
    var c=encodeURIComponent(String(code==null?'':code).trim());
    if(!c) return [];
    var out=await api('/rest/v1/clinic_case?select=id,person_name,person_code,occurred_at,excluded_from_report,deleted_at&person_code=eq.'+c+'&order=occurred_at.asc',{cache:'no-store'});
    return out||[];
  }
  /* one row in full, by id: the copy that is brought back onto a device */
  async function caseById(id){
    if(!id) return null;
    var rows=await api('/rest/v1/clinic_case?select=*&id=eq.'+encodeURIComponent(id)+'&limit=1',{cache:'no-store'});
    return (rows&&rows[0])||null;
  }
  /* the newest rows as the cloud holds them, read-only: a peek for the settings screen */
  async function recentCases(limit){
    var rows=await api('/rest/v1/clinic_case?select=id,person_name,person_code,occurred_at,case_type,deleted_at,excluded_from_report&order=occurred_at.desc&limit='+(limit||20),{cache:'no-store'});
    return rows||[];
  }
  async function insertCases(rows){
    var done=0, groups=splitByKeys(rows||[]);
    for(var g=0;g<groups.length;g++){
      var list=groups[g];
      for(var i=0;i<list.length;i+=200){
        var part=list.slice(i,i+200);
        await postCases(part);
        done+=part.length;
      }
    }
    return done;
  }
  /* ---------- the employee directory ---------- */
  /* Supabase caps one response (1000 rows here), so a directory of 1850 arrives in two pages.
     Page through with an explicit range, ordered by code, and stop when a page comes back short.
     Returns the rows, the total the server reports, and whether every page arrived — a partial
     read must never look like a complete one. */
  /* the phone column is added by one SQL line he runs himself. Until it exists the directory has
     to keep working exactly as before, so every read and write tries with it and falls back
     without it — and PHONE_COL tells the app which of the two worlds it is in. */
  var PHONE_COL=null;   /* null: not known yet · true: the column is there · false: it is not */
  function phoneMissing(e){
    var t=String((e&&(e.raw||e.message))||'');
    return /phone/i.test(t) && /(does not exist|schema cache|column|PGRST204|42703)/i.test(t);
  }
  function stripPhone(rec){
    var c={};
    Object.keys(rec).forEach(function(k){ if(k!=='phone') c[k]=rec[k]; });
    return c;
  }
  async function listEmployees(){
    var PAGE=1000, out=[], total=null, complete=true, start=0, guard=0;
    var wantPhone=(PHONE_COL!==false);
    while(true){
      var h={'Range':start+'-'+(start+PAGE-1),'Range-Unit':'items'};
      if(start===0) h['Prefer']='count=exact';
      var res;
      try{
        res=await api('/rest/v1/employee?select=code,name_ar,manager_ar,note'+(wantPhone?',phone':'')+'&order=code.asc',{wantHeaders:true,headers:h});
      }catch(e){
        if(start===0 && wantPhone && phoneMissing(e)){ wantPhone=false; PHONE_COL=false; continue; }
        if(start===0) throw e;
        complete=false; break;
      }
      if(start===0 && wantPhone) PHONE_COL=true;
      var page=(res&&res.body)||[];
      page.forEach(function(o){
        out.push({code:String(o.code||''), name:String(o.name_ar||''), manager:String(o.manager_ar||''), note:String(o.note||''), phone:String(o.phone||'')});
      });
      if(start===0){
        var cr=(res&&res.headers&&res.headers.get('content-range'))||'';
        var m=cr.match(/\/([0-9]+)$/);
        if(m) total=parseInt(m[1],10);
      }
      if(page.length<PAGE) break;
      if(total!==null && out.length>=total) break;
      start+=PAGE;
      if(++guard>50) break;
    }
    return {rows:out, total:(total===null?out.length:total), complete:complete};
  }
  async function postEmp(part){
    var body=part;
    if(PHONE_COL===false) body=part.map(stripPhone);
    try{
      await api('/rest/v1/employee?on_conflict=code',{method:'POST',
        headers:{'Prefer':'resolution=merge-duplicates,return=minimal'},body:JSON.stringify(body)});
      if(PHONE_COL===null) PHONE_COL=true;
    }catch(e){
      if(PHONE_COL!==false && phoneMissing(e)){
        PHONE_COL=false;
        await api('/rest/v1/employee?on_conflict=code',{method:'POST',
          headers:{'Prefer':'resolution=merge-duplicates,return=minimal'},body:JSON.stringify(part.map(stripPhone))});
        return;
      }
      throw e;
    }
  }
  /* One bad batch must not swallow the other nine: each batch is tried on its own and the
     caller gets what landed, what did not, and the first reason. */
  async function putEmployees(rows, onProgress){
    var recs=(rows||[]).map(function(e){
      var rec={code:String(e.code||''), name_ar:String(e.name||''), manager_ar:String(e.manager||''), note:String(e.note||'')};
      var ph=String(e.phone||'').trim();
      if(ph && PHONE_COL!==false) rec.phone=ph;
      return rec;
    }).filter(function(e){ return e.code; });
    return await putGroups(recs, onProgress);
  }
  /* PostgREST builds one INSERT from the whole array and answers «All object keys must match»
     (PGRST102) when the objects differ, so a directory that mixes rows with a phone and rows
     without one cannot go up in one request. The rows are grouped by their exact key signature:
     each request is internally consistent, and a column a row does not carry is never sent, so a
     value already stored in the cloud stays put. Every chunk is its own request, so a failure
     names the codes that did not land instead of one blunt count. */
  async function putGroups(recs, onProgress){
    var total=(recs||[]).length, sent=0, failed=0, firstErr='', chunks=0, badCodes=[];
    var groups=splitByKeys(recs||[]);
    for(var g=0;g<groups.length;g++){
      var list=groups[g];
      for(var i=0;i<list.length;i+=200){
        var part=list.slice(i,i+200);
        try{
          await postEmp(part);
          sent+=part.length;
        }catch(e){
          failed+=part.length; chunks++;
          part.forEach(function(r){ badCodes.push(String(r.code||'')); });
          if(!firstErr) firstErr=String((e&&(e.raw||e.message))||'خطأ');
        }
        if(onProgress) onProgress(sent+failed, total);
      }
    }
    return {sent:sent, failed:failed, total:total, error:firstErr, failedChunks:chunks, badCodes:badCodes};
  }
  /* the employee import writes names and managers and never blanks a manager it does not know:
     a row without one is sent without that column, so the value already stored stays put.
     Upsert on the code, in batches, and the caller gets what landed and what did not. */
  async function putEmployeeNames(rows, onProgress){
    var recs=[];
    (rows||[]).forEach(function(e){
      var code=String(e&&e.code||'').trim(); if(!code) return;
      var rec={code:code, name_ar:String(e.name||'')};
      var mg=String(e.manager||'').trim();
      if(mg) rec.manager_ar=mg;
      var ph=String(e.phone||'').trim();
      if(ph && PHONE_COL!==false) rec.phone=ph;
      recs.push(rec);
    });
    return await putGroups(recs, onProgress);
  }
  /* the rows themselves, not just their ids: the settings screen shows what was removed in the
     last 30 days so a case deleted by mistake can be put back. Read-only. */
  async function listDeleted(limit){
    var rows=await api('/rest/v1/clinic_case?select=id,person_name,person_code,occurred_at,deleted_at&deleted_at=not.is.null&order=deleted_at.desc&limit='+(limit||200),{cache:'no-store'});
    return rows||[];
  }
  /* حالة صفوف بعينها بالـid: بيستخدمها طابور الحذف عشان يسأل عن اللي في الطابور بس بدل ما
     ينزّل السجل كله. بيرجع id و updated_at و created_at فقط. */
  async function casesByIds(ids){
    var list=(ids||[]).map(function(x){ return String(x); }).filter(Boolean);
    var out=[];
    for(var i=0;i<list.length;i+=80){
      var part=list.slice(i,i+80).map(function(id){ return '"'+id.replace(/"/g,'')+'"'; }).join(',');
      if(!part) continue;
      var rows=await api('/rest/v1/clinic_case?select=id,updated_at,created_at&id=in.('+encodeURIComponent(part)+')',{cache:'no-store'});
      if(rows && rows.length) out=out.concat(rows);
    }
    return out;
  }
  /* ids the cloud has marked deleted: a delete on another device has to win here too */
  async function deletedIds(){
    var rows=await api('/rest/v1/clinic_case?select=id&deleted_at=not.is.null');
    return (rows||[]).map(function(o){ return o.id; });
  }
  async function countCases(){
    if(!S) throw new Error('سجّل الدخول الأول');
    if(!S.at){
      if(S.rt){ try{ await refresh(); }catch(e0){} }
      if(!S || !S.at) throw new Error('انتهت الجلسة، سجّل الدخول تاني');
    }
    if(S.exp && Date.now()>S.exp) await refresh();
    var h=headers(S.at);
    h['Prefer']='count=exact'; h['Range']='0-0'; h['Range-Unit']='items';
    var r=await fetch(CFG.url+'/rest/v1/clinic_case?select=id&deleted_at=is.null',{headers:h,cache:'no-store'});
    if(!r.ok){
      var j={}; try{ j=await r.json(); }catch(e){}
      throw new Error(friendly(errText(j,r.status)));
    }
    var cr=r.headers.get('content-range')||'';
    var m=cr.match(/([0-9]+)$/);
    if(m) return parseInt(m[1],10);
    var all=await listCases();
    return all.length;
  }
  async function putTranslations(names, terms, uid){
    function rows(obj){ return Object.keys(obj||{}).map(function(k){ return {ar:k, en:obj[k]}; }); }
    var n=rows(names).map(function(x){ return {name_ar:x.ar, name_en:x.en, updated_by:uid||null}; });
    var t=rows(terms).map(function(x){ return {term_ar:x.ar, term_en:x.en, updated_by:uid||null}; });
    if(n.length) await api('/rest/v1/name_translation?on_conflict=name_ar',{method:'POST',headers:{'Prefer':'resolution=merge-duplicates,return=minimal'},body:JSON.stringify(n)});
    if(t.length) await api('/rest/v1/term_translation?on_conflict=term_ar',{method:'POST',headers:{'Prefer':'resolution=merge-duplicates,return=minimal'},body:JSON.stringify(t)});
    return {names:n.length, terms:t.length};
  }

  /* ---------- the one-time move from the phone ---------- */
  async function preview(db){
    return {
      inj:(db.i||[]).length, pat:(db.p||[]).length,
      emps:(db.emps||[]).length,
      names:Object.keys((db.en&&db.en.n)||{}).length,
      terms:Object.keys((db.en&&db.en.t)||{}).length,
      types:typeReport(db)
    };
  }
  function lastBatch(){ try{ return JSON.parse(localStorage.getItem('kandil_last_batch')||'null'); }catch(e){ return null; } }
  function setLastBatch(x){ try{ if(x) localStorage.setItem('kandil_last_batch',JSON.stringify(x)); else localStorage.removeItem('kandil_last_batch'); }catch(e){} }

  async function migrate(db, onProgress){
    var bad=typeReport(db).filter(function(t){ return !t.ok; });
    if(bad.length){
      var e=new Error('\u0623\u0646\u0648\u0627\u0639 \u062D\u0627\u0644\u0627\u062A \u0645\u0634 \u0645\u0639\u0631\u0648\u0641\u0629');
      e.unmapped=bad; throw e;
    }
    // a previous run that stopped halfway must not be left behind as duplicates
    var prev=lastBatch();
    if(prev && prev.batch && prev.sent>0){
      try{ await clearBatch(prev.batch); if(onProgress) onProgress(0, 0, '\u0628\u0646\u0634\u064A\u0644 \u0645\u062D\u0627\u0648\u0644\u0629 \u0642\u062F\u064A\u0645\u0629 \u0646\u0635\u0641 \u0645\u0643\u062A\u0645\u0644\u0629'); }catch(e){}
      setLastBatch(null);
    }
    var batch='xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g,function(c){
      var r=Math.random()*16|0, v=c==='x'?r:(r&0x3|0x8); return v.toString(16);
    });
    var all=(db.i||[]).concat(db.p||[]);
    /* a case with no date is uploaded too, with occurred_at null */
    var rows=all.map(function(r){ return toRow(r,batch); });
    var bad=0;
    var sent=0;
    setLastBatch({batch:batch, sent:0});
    for(var i=0;i<rows.length;i+=200){
      await postCases(rows.slice(i,i+200));
      sent+=Math.min(200,rows.length-i);
      setLastBatch({batch:batch, sent:sent});
      if(onProgress) onProgress(sent, rows.length);
    }
    var tr=await putTranslations((db.en&&db.en.n)||{}, (db.en&&db.en.t)||{}, S&&S.uid);
    var server=await countCases();
    if(server>=sent) setLastBatch(null);
    return {batch:batch, sent:sent, skipped:bad, server:server, names:tr.names, terms:tr.terms, ok:server>=sent};
  }
  function uuid(){
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g,function(c){
      var r=Math.random()*16|0, v=c==='x'?r:(r&0x3|0x8); return v.toString(16);
    });
  }
  function rowKey(o){ return [o.person_code||'', o.person_name||'', String(o.occurred_at||'').replace('T',' ').slice(0,16)].join('|'); }
  /* which register a case belongs to: work injuries and patient visits are kept apart everywhere
     else in the app, so they are never compared with each other */
  function regOf(o){ var t=String((o&&o.case_type)||''); return (t.indexOf('\u0627\u0635\u0627\u0628')>-1 && t.indexOf('\u062a\u0645\u0627\u0631\u0636')<0)?'inj':'pat'; }
  function recKey(r){ return [r[1]||'', r[0]||'', String(r[4]||'').slice(0,16)].join('|'); }
  async function diff(db, pre){
    /* the caller has usually pulled the same list a few lines earlier (runSync: pullCloud then
       diff): hand it over instead of downloading the whole register a second time per action */
    var cloud = pre || await listCases();
    /* The cloud keeps deleted cases as rows with deleted_at set, and they are left out of
       listCases. A device whose own copy of that case carries a different id would see it as
       «missing» and push it straight back — the deleted case would come back on every device.
       The deleted rows are therefore read too, and a local copy that matches one of them is
       reported as deleted instead of missing. */
    var deletedRows=[];
    try{ deletedRows=await listDeleted(500); }catch(e){ deletedRows=[]; }
    var delByKey={};
    deletedRows.forEach(function(o){ delByKey[rowKey(o)]=1; });
    var delLocal=[];
    var byId={}, byKey={}, byNorm={};
    cloud.forEach(function(o){
      byId[o.id]=o;
      var k=rowKey(o);
      (byKey[k]=byKey[k]||[]).push(o);
      var nk=cloudKeyOf(o);
      (byNorm[nk]=byNorm[nk]||[]).push(o);
    });
    var local=(db.i||[]).concat(db.p||[]);
    var missing=[], changed=[], localIds={}, sameIds={};
    local.forEach(function(r){
      var id=r[13];
      if(id) localIds[id]=1;
      if(!id || !byId[id]){
        // no id match: the row may still BE a cloud row (a copy carrying a different
        // local id). Only content can settle that, and it must never be offered as new.
        var mine=JSON.stringify(toRecord(toRow(r)).slice(0,13));
        var hit=(byKey[recKey(r)]||[]).filter(function(o){
          return JSON.stringify(toRecord(o).slice(0,13))===mine;
        })[0];
        if(hit){
          sameIds[hit.id]=1;
          /* the exclusion is part of the case, not decoration: a copy whose flag differs
             from the cloud's is a difference the pull has to settle, not a match */
          if((r[15]?'1':'') !== (hit.excluded_from_report?'1':'')) changed.push(r);
          return;
        }
        if(delByKey[rowKey(toRow(r))]){ delLocal.push(r); return; }   /* deleted elsewhere: never push it back */
        /* the same case under another id — one cloud row carries this code, name and minute. It is
           an update to that row, not a new case: pushing it as new is refused as a duplicate and the
           local edit is thrown away. The cloud id is adopted here so the update can land. */
        /* the same case under another id, matched on the folded name so «عطاالله» and «عطا الله»
           are one man. It is an update to that row, not a new case. */
        var sameCase=(byNorm[localKey(r)]||[]);
        if(sameCase.length===1){ r[13]=sameCase[0].id; changed.push(r); return; }
        missing.push(r); return;
      }
      var rec=toRecord(byId[id]), exp=toRecord(toRow(r));
      /* slot 19 is when the cloud recorded the case. The server writes it and the device never
         sends it, so comparing the whole record made every single row look edited: the device's
         copy came back with an empty slot 19 against the cloud's timestamp. Content is 0..18. */
      if(JSON.stringify(rec.slice(0,19))!==JSON.stringify(exp.slice(0,19)) ||
         (pendingCol() && (rec[20]||'')!==(exp[20]||''))) changed.push(r);
    });
    var cloudOnly=cloud.filter(function(o){ return !localIds[o.id] && !sameIds[o.id]; });
    // A duplicate means the SAME case stored twice: every field identical.
    // Two visits by the same person on the same day with different complaints are
    // two real cases, so they are only reported, never offered for deletion.
    var byContent={}, dups=[];
    cloud.forEach(function(o){
      var k=JSON.stringify(toRecord(o).slice(0,13));
      (byContent[k]=byContent[k]||[]).push(o);
    });
    Object.keys(byContent).forEach(function(k){ if(byContent[k].length>1) dups.push(byContent[k]); });
    /* Two visits by the same person on the same day are only ever compared inside one register:
       a patient visit and a work injury are two different records by design, and pairing them
       would tell him his own register looks duplicated when it does not. */
    var sameDay=[];
    Object.keys(byKey).forEach(function(k){
      var g=byKey[k];
      if(g.length<2) return;
      var byReg={};
      g.forEach(function(o){ (byReg[regOf(o)]=byReg[regOf(o)]||[]).push(o); });
      Object.keys(byReg).forEach(function(rk){
        var grp=byReg[rk];
        if(grp.length<2) return;
        var sig={}, n=0;
        grp.forEach(function(o){ var s=JSON.stringify(toRecord(o).slice(0,13)); if(!sig[s]){ sig[s]=1; n++; } });
        if(n>1) sameDay.push(grp);
      });
    });
    return {deletedLocal:delLocal, cloud:cloud.length, local:local.length, missing:missing, changed:changed,
            same:local.length-missing.length-changed.length,
            cloudOnly:cloudOnly, dupGroups:dups, sameDay:sameDay,
            dup:dups.reduce(function(n,g){ return n+g.length-1; },0)};
  }
  /* The cloud row for this case, found by its own content. Used when the id the device holds does
     not match a cloud row: an update addressed to the wrong id changes nothing and PostgREST still
     answers 204, which used to look like a successful upload. */
  /* Matching a local row to its cloud row cannot depend on the exact spelling of a name: «عطاالله»
     and «عطا الله» are the same man, and so are «أحمد» and «احمد». Letters are folded, spaces and
     punctuation are dropped, and the key is built from the folded name, the code and the minute. */
  function normTxt(v){
    return String(v==null?'':v)
      .replace(/[\u064B-\u0652\u0640]/g,'')
      .replace(/[أإآٱ]/g,'ا').replace(/ى/g,'ي').replace(/ة/g,'ه').replace(/ؤ/g,'و').replace(/ئ/g,'ي')
      .replace(/[^0-9A-Za-z\u0600-\u06FF]+/g,'')
      .toLowerCase();
  }
  function localKey(r){ return normTxt(r[0])+'|'+normTxt(r[1])+'|'+String(r[4]||'').slice(0,16); }
  function cloudKeyOf(o){ return normTxt(o.person_name)+'|'+normTxt(o.person_code)+'|'+String(o.occurred_at||'').replace('T',' ').slice(0,16); }
  async function findByCase(r){
    var cloud=await listCases();
    var k=localKey(r), nm=normTxt(r[0]), cd=normTxt(r[1]), mn=String(r[4]||'').slice(0,16);
    var all=cloud||[];
    function one(list){ return list.length===1?list[0]:null; }
    /* 1. folded name + code + minute */
    var hit=one(all.filter(function(o){ return cloudKeyOf(o)===k; }));
    if(hit) return hit;
    /* 2. code + minute, whatever the name says */
    if(cd){ hit=one(all.filter(function(o){ return normTxt(o.person_code)===cd && String(o.occurred_at||'').replace('T',' ').slice(0,16)===mn; })); if(hit) return hit; }
    /* 3. minute + register, when there is no code to go by */
    if(!cd){ var reg=(String(r[5]||'').indexOf('اصاب')>-1)?'inj':'pat';
      hit=one(all.filter(function(o){ var t=String(o.case_type||''); var or=(t.indexOf('اصاب')>-1)?'inj':'pat';
        return or===reg && String(o.occurred_at||'').replace('T',' ').slice(0,16)===mn; }));
      if(hit) return hit; }
    /* 4. folded name + code, any time */
    hit=one(all.filter(function(o){ return normTxt(o.person_name)===nm && normTxt(o.person_code)===cd; }));
    return hit||null;
  }
  /* the server answers «no such column» for one group: that group goes out of the payload and the
     row is sent again, instead of losing the whole update because of one unknown column */
  function dropRefused(o, msg){
    var m=String(msg||''), dropped=false;
    if(/disability/i.test(m) && _disCols!==false){ _disCols=false; delete o.disability; delete o.disability_pct; dropped=true; }
    if(/serious_override|serious_note/i.test(m) && _serCols!==false){ _serCols=false; delete o.serious_override; delete o.serious_note; dropped=true; }
    if(/hospital_diagnosis|hospital_procedure|absence_start/i.test(m) && _hospCols!==false){ _hospCols=false; delete o.hospital_diagnosis; delete o.hospital_procedure; delete o.absence_start; dropped=true; }
    if(/excluded_from_report/i.test(m)){ _noExcl=true; delete o.excluded_from_report; dropped=true; }
    if(/\bpending\b/i.test(m)){ markNoPending(); delete o.pending; dropped=true; }
    if(/\bproc_note\b/i.test(m)){ try{ localStorage.setItem('kandil_no_proc_col','1'); }catch(e){} delete o.proc_note; dropped=true; }
    return dropped;
  }
  /* atOf(id) بيرجّع وقت التعديل على الجهاز. الرفع بقى مشروط بالوقت: السحابة بتقبل الصف لو آخر
     تعديل عندها أقدم من الوقت ده (&updated_at=lt.<time>)، فالأحدث هو اللي بيكسب. الصفوف اللي
     السحابة رفضتها لأن نسختها أحدث بترجع في conflicts، واللي بيستدعي بيقرر: يا نعيد الرفع لأن
     تعديلنا أحدث، يا ناخد نسخة السحابة. */
  async function pushUpdates(rows, onProgress, atOf){
    var done=0, failed=[], conflicts=[], doneRows=[], lastErr='';
    /* with a session in hand, ask which columns the table really has before writing: a probe that
       ran before the sign-in used to answer «no» and the hospital facts were never sent up */
    try{
      if(_hospCols===null) await probeHospCols();
      if(_disCols===null) await probeDisabCols();
      if(_serCols===null) await probeSeriousCols();
    }catch(e){}
    for(var i=0;i<rows.length;i++){
      var r=rows[i], id=r[13];
      if(!id){ failed.push(r); continue; }
      var o=toRow(r,null); delete o.id; delete o.import_batch;
      var ok=false, rowErr='';
      var at=(atOf?String(atOf(id)||''):'');
      /* شرط الوقت: الصف بيتكتب بس لو نسخة السحابة أقدم من تعديلنا. من غير وقت (at فاضي)
         الرفع زي الأول، وده بيستعمل في إعادة المحاولة بعد ما نتأكد إن تعديلنا هو الأحدث. */
      var q='/rest/v1/clinic_case?id=eq.'+encodeURIComponent(id)+(at?('&updated_at=lt.'+encodeURIComponent(at)):'');
      try{
        /* the row itself comes back, so "the server changed nothing" can be told apart from
           "the server changed it": a PATCH that matches no row answers 204 all the same */
        var back=await api(q,
          {method:'PATCH',headers:{'Prefer':'return=representation'},body:JSON.stringify(o)});
        ok=Array.isArray(back)&&back.length>0;
      }catch(e){
        ok=false; rowErr=String((e&&(e.raw||e.message))||e||''); if(rowErr) lastErr=rowErr;
        /* one column the server does not know must not cost the whole update */
        if(missingColumn(e) && dropRefused(o,lastErr)){
          try{
            var back2=await api(q,
              {method:'PATCH',headers:{'Prefer':'return=representation'},body:JSON.stringify(o)});
            ok=Array.isArray(back2)&&back2.length>0;
            if(ok){ lastErr=''; rowErr=''; }
          }catch(e3){ rowErr=String((e3&&(e3.raw||e3.message))||e3||''); lastErr=rowErr; }
        }
      }
      if(!ok){
        try{
          var hit=await findByCase(r);
          if(hit && String(hit.id)!==String(id)){
            var o2=toRow(r,null); delete o2.id; delete o2.import_batch;
            var back2=await api('/rest/v1/clinic_case?id=eq.'+encodeURIComponent(hit.id),
              {method:'PATCH',headers:{'Prefer':'return=representation'},body:JSON.stringify(o2)});
            if(Array.isArray(back2)&&back2.length>0){ r[13]=String(hit.id); ok=true; }   /* the case's real cloud id */
          }
        }catch(e2){}
      }
      if(ok){ done++; doneRows.push(r); }
      else if(!rowErr && at) conflicts.push(r);   /* السحابة عندها نسخة أحدث: قرار بالوقت */
      else failed.push(r);
      if(onProgress) onProgress(done+failed.length+conflicts.length, rows.length);
    }
    return {updated:done, failed:failed, conflicts:conflicts, doneRows:doneRows, error:lastErr};
  }
  /* soft delete: the row stays in the cloud with deleted_at set, so a wrong tap can be undone.
     Every read already asks for deleted_at=is.null, so it disappears from the app at once. */
  /* Soft delete and restore go through definer functions when the clinic has them.
     A plain PATCH fails here: PostgREST always returns the row, and the read policy
     hides a deleted row, so Postgres refuses the update itself (42501). The functions
     do the update with the definer's rights and check clinic_is_writer() themselves. */
  async function rpcSoft(fn, id){
    try{
      var n=await api('/rest/v1/rpc/'+fn,{method:'POST',body:JSON.stringify({p_ids:[String(id)]})});
      return {ok:true, n:(n==null?null:Number(n))};
    }catch(e){
      var raw=String((e&&e.raw)||(e&&e.message)||'');
      if(/could not choose|ambiguous/i.test(raw)) throw new Error('دالة الحذف متكررة بأكثر من تعريف في السحابة — لازم تتشال النسخة القديمة');
      if((e&&e.status)===404 || /could not find the function|does not exist|schema cache|PGRST202/i.test(raw)) return {ok:false, missing:true};
      throw e;
    }
  }
  /* A case deleted here that the cloud never held leaves nothing to mark, so the deletion itself
     is written up there: the row goes in already deleted. Another device then finds its own copy
     of the same case in the deleted list and drops it instead of uploading it back. Without this,
     a case typed on one device and deleted on another comes straight back. */
  async function publishDeletion(r){
    if(!r || !r[13]) return false;
    /* a case with no date cannot exist in the cloud at all — the insert is refused there, so there
       is no tombstone to publish and nothing to retry for ever. It is deleted here, and that is it. */
    if(!String(r[4]||'').trim()) return false;
    var o=toRow(r, null);
    o.deleted_at=new Date().toISOString();
    try{
      await api('/rest/v1/clinic_case',{method:'POST',headers:{'Prefer':'return=minimal'},body:JSON.stringify([o])});
      return true;
    }catch(e){
      var msg=String((e&&e.message)||e||'');
      if(isDupErr(msg)){                     /* the row is already up there: mark it deleted instead */
        try{ await deleteRow(r[13]); return true; }catch(e2){ throw e2; }
      }
      throw e;
    }
  }
  async function probeSoft(){
    try{ var n=await api('/rest/v1/rpc/clinic_soft_delete',{method:'POST',body:JSON.stringify({p_ids:[]})}); return {ok:true,n:n}; }
    catch(e){ return {ok:false, raw:String((e&&e.raw)||(e&&e.message)||''), status:(e&&e.status)||0}; }
  }
  /* The rows the cloud still shows as live. The read policy hides deleted rows, so this is the
     only honest way to tell whether a delete landed: the id simply stops appearing here. */
  var _liveCache={at:0, ids:null};
  async function liveIds(fresh){
    if(!fresh && _liveCache.ids && (Date.now()-_liveCache.at)<15000) return _liveCache.ids;
    var out=[], from=0, size=1000;
    for(;;){
      var chunk=await api('/rest/v1/clinic_case?select=id&deleted_at=is.null&order=id.asc',
        {headers:{'Range-Unit':'items','Range':from+'-'+(from+size-1)}});
      if(!chunk || !chunk.length) break;
      for(var i=0;i<chunk.length;i++) out.push(chunk[i].id);
      if(chunk.length<size) break;
      from+=size;
    }
    _liveCache={at:Date.now(), ids:out};
    return out;
  }
  async function deleteRow(id){
    var sid=String(id), r=null, bad=null;
    try{ r=await rpcSoft('clinic_soft_delete', sid); }catch(e){ bad=e; }
    if(r && r.ok && r.n!==null && r.n>0){ _liveCache={at:0,ids:null}; return true; }
    if(r && !r.ok){
      try{
        await api('/rest/v1/clinic_case?id=eq.'+encodeURIComponent(sid),{method:'PATCH',
          headers:{'Prefer':'return=minimal'},body:JSON.stringify({deleted_at:new Date().toISOString()})});
        _liveCache={at:0,ids:null};
      }catch(e2){ /* refused as well: the live list decides */ }
    }
    var live=await liveIds(true);
    if(live.indexOf(sid)<0) return true;      /* gone from the live rows: the delete is done */
    throw (bad || new Error('السحابة ما أكدتش الحذف'));
  }
  /* A permanent delete erases the row's contents up there and keeps only its id, its type and the
     deleted mark: the data is gone, and the bare mark is what tells every other device that this
     case is gone, so a copy still sitting on another phone cannot come back on a later sync.
     The work is done by a definer function that checks clinic_is_writer itself. */
  async function rpcHard(id){
    try{
      var n=await api('/rest/v1/rpc/clinic_hard_delete',{method:'POST',body:JSON.stringify({p_ids:[String(id)]})});
      return {ok:true, n:(n==null?null:Number(n))};
    }catch(e){
      var raw=String((e&&e.raw)||(e&&e.message)||'');
      if(/could not choose|ambiguous/i.test(raw)) throw new Error('دالة الحذف النهائي متكررة بأكثر من تعريف في السحابة — لازم تتشال النسخة القديمة');
      if((e&&e.status)===404 || /could not find the function|does not exist|schema cache|PGRST202/i.test(raw)) return {ok:false, missing:true};
      throw e;
    }
  }
  async function hardDelete(id){
    if(!id) return {ok:true, n:0};
    var r=await rpcHard(id);
    _liveCache={at:0,ids:null};
    return r;
  }
  /* brings a soft-deleted case back, so a merge can be undone on every device too */
  async function restoreRow(id){
    var sid=String(id), r=null, bad=null;
    try{ r=await rpcSoft('clinic_soft_restore', sid); }catch(e){ bad=e; }
    if(r && r.ok && r.n!==null && r.n>0){ _liveCache={at:0,ids:null}; return true; }
    /* The function did not bring it back — a wrong argument shape, a permission refusal, or a
       count of zero. The plain update is tried whatever it answered, because the function may be
       missing under that exact name while the column update is allowed. */
    var patchErr=null;
    try{
      await api('/rest/v1/clinic_case?id=eq.'+encodeURIComponent(sid),{method:'PATCH',
        headers:{'Prefer':'return=minimal'},body:JSON.stringify({deleted_at:null})});
      _liveCache={at:0,ids:null};
    }catch(e2){ patchErr=e2; }
    var live=await liveIds(true);
    if(live.indexOf(sid)>=0) return true;
    /* nothing worked: the message names the step that refused, so the screen can say it */
    var why=(bad && (bad.raw||bad.message)) || (patchErr && (patchErr.raw||patchErr.message)) ||
            (r && r.missing ? 'PGRST202: الدالة مش موجودة بالاسم ده' : 'الدالة ردّت بصفر صفوف والفهرسة ما اتغيّرتش');
    var err=new Error('السحابة ما أكدتش الرجوع');
    err.raw=why; err.step=(bad?'rpc':((r&&r.missing)?'missing':(patchErr?'patch':'rpc0')));
    throw err;
  }
  async function pushNew(rows, onProgress){
    var bad=rows.map(function(r){ return mapCaseType(r[5]); }).filter(function(m){ return !m.ok; });
    if(bad.length) throw new Error('أنواع حالات مش معروفة');
    var batch='xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g,function(c){
      var r=Math.random()*16|0, v=c==='x'?r:(r&0x3|0x8); return v.toString(16);
    });
    /* every row carries an id, so the id key is on every object in the batch */
    rows.forEach(function(r){ if(!r[13]) r[13]=uuid(); });
    var mapped=rows.map(function(r){ return {row:r, o:toRow(r,batch)}; });
    /* A case with no date is a case: it goes up with occurred_at null and is counted in the
       all-time total only. Missing and impossible are different things — an impossible date never
       reaches here, the form refuses it. If the column itself refuses nulls, the null ones come
       back to the caller named, so the bar can say so instead of the whole upload dying. */
    var payload=mapped.map(function(x){ return x.o; });
    var skipped=[];
    if(!payload.length) return {sent:0, batch:batch, undated:skipped};
    var sent=0;
    setLastBatch({batch:batch, sent:0});
    async function sendList(list){
      var gs=splitByKeys(list);
      for(var g=0;g<gs.length;g++){
        var ls=gs[g];
        for(var i=0;i<ls.length;i+=200){
          await postCases(ls.slice(i,i+200));
          sent+=Math.min(200,ls.length-i);
          setLastBatch({batch:batch, sent:sent});
          if(onProgress) onProgress(sent, list.length);
        }
      }
    }
    try{
      await sendList(payload);
    }catch(e){
      var em=String((e&&e.message)||e||'');
      if(/occurred_at/i.test(em) && /(null|23502|not-null)/i.test(em)){
        var bad=mapped.filter(function(x){ return !x.o.occurred_at; });
        skipped=bad.map(function(x){ return {id:String(x.row[13]||''), name:String(x.row[0]||''), code:String(x.row[1]||''), row:x.row}; });
        var rest=mapped.filter(function(x){ return !!x.o.occurred_at; }).map(function(x){ return x.o; });
        if(rest.length) await sendList(rest);
      } else throw e;
    }
    if(sent) setLastBatch(null);
    return {sent:sent, batch:batch, undated:skipped};
  }
  /* the medical English table: read after sign-in, never shipped in the public bundle */
  async function medTerms(){
    var rows=await api('/rest/v1/clinic_med_term?select=ar,en&limit=5000');
    return rows||[];
  }
  /* قاموس الأسماء اللي المستخدم بيصلّحه بنفسه من نافذة الشريحة: الاسم العربي -> التهجئة الإنجليزية.
     بيتقرأ بعد الدخول عشان التهجئة اللي اتحفظت على جهاز تبان على كل الأجهزة. */
  async function nameTranslations(){
    var rows=await api('/rest/v1/name_translation?select=name_ar,name_en&limit=5000');
    return rows||[];
  }
  async function saveNameTranslations(list){
    var uid=(S&&S.uid)||null;
    var rows=(list||[]).map(function(x){
      return {name_ar:String(x.ar==null?'':x.ar).trim(), name_en:String(x.en==null?'':x.en).trim(), updated_by:uid};
    }).filter(function(x){ return x.name_ar && x.name_en; });
    if(!rows.length) return 0;
    await api('/rest/v1/name_translation?on_conflict=name_ar',{method:'POST',
      headers:{'Prefer':'resolution=merge-duplicates,return=minimal'},body:JSON.stringify(rows)});
    return rows.length;
  }
  async function wipeImported(){
    // only rows that an import created; anything entered by hand is left alone
    await api('/rest/v1/clinic_case?import_batch=not.is.null',{method:'DELETE'});
  }
  async function clearBatch(batch){
    if(!batch) throw new Error('مفيش دفعة');
    await api('/rest/v1/clinic_case?import_batch=eq.'+encodeURIComponent(batch),{method:'DELETE'});
  }

  loadSession();
  return {cfg:cfg, configured:configured, session:session, loadSession:loadSession,
          signIn:signIn, loginCheck:loginCheck, loginFail:loginFail, loginOk:loginOk, signOut:signOut, refresh:refresh, recheck:recheck, changePassword:changePassword,
          phoneSync:function(){ return PHONE_COL; },
  pendingCol:pendingCol, probePendingCol:probePendingCol, self:self, createUser:createUser, listUsers:listUsers, addUserRow:addUserRow, updateUser:updateUser, deleteUser:deleteUser, diff:diff, pushNew:pushNew, pushUpdates:pushUpdates, deleteRow:deleteRow, restoreRow:restoreRow, hardDelete:hardDelete, probeSoft:probeSoft, liveIds:liveIds, publishDeletion:publishDeletion, takeDups:takeDups, deletedIds:deletedIds, listDeleted:listDeleted, checkExcl:checkExcl, exclCol:exclCol, listEmployees:listEmployees, putEmployees:putEmployees, putEmployeeNames:putEmployeeNames, uuid:uuid, wipeImported:wipeImported, listCases:listCases, listCasesSince:listCasesSince, casesByIds:casesByIds, deletedSince:deletedSince, caseByCode:caseByCode, insertCases:insertCases, countCases:countCases, recentCases:recentCases, caseById:caseById,
          medTerms:medTerms,
          nameTranslations:nameTranslations, saveNameTranslations:saveNameTranslations,
          putTranslations:putTranslations, preview:preview, migrate:migrate, clearBatch:clearBatch,
          mapCaseType:mapCaseType, typeReport:typeReport, lastBatch:lastBatch, setLastBatch:setLastBatch,
          toRow:toRow, toRecord:toRecord, friendly:friendly,
          probeHospCols:probeHospCols, hospCols:hospCols,
          probeDisabCols:probeDisabCols, disabCols:disabCols,
          probeSeriousCols:probeSeriousCols, seriousCols:seriousCols,
          probeLeavePeriods:probeLeavePeriods, lpCols:lpCols, listLeavePeriods:listLeavePeriods, saveLeavePeriods:saveLeavePeriods};
})();
