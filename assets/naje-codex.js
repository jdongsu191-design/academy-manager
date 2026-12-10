/* N제 extraction adapter. Keep the existing editor, preview and explicit save. */
(function () {
  'use strict';
  const base = 'http://127.0.0.1:8765', $ = id => document.getElementById(id);
  let popup = null, token = '', direct = false, relay = false, hello = null;
  let running = false, file = null, answerFile = null, reviewed = false, answerPages = [], issues = [];
  const pending = new Map();
  const legacyLoad = startNajePdfLoad, legacyAnswers = openAssignAnswerModal, legacyReset = resetNajeUpload;
  const toolbar = document.createElement('div'); toolbar.className = 'row'; toolbar.style.marginBottom = '10px';
  toolbar.innerHTML = '<select class="inp" id="njc-engine" aria-label="PDF 분석 도구"><option value="codex">Codex 분석</option><option value="legacy">기존 분석</option></select>'
    + '<button class="btn btn-sm" id="njc-connect">Codex 연결</button><span class="hint" id="njc-status">연결 안 됨</span>'
    + '<button class="btn btn-sm" id="njc-retry">분석 다시 실행</button><button class="btn btn-sm" id="njc-resume">결과 다시 받기</button>'
    + '<span class="hint" id="njc-message" role="status"></span>';
  $('admin-naje-panel-upload').before(toolbar);
  const upload = document.createElement('div');upload.id='njc-split-upload';
  upload.innerHTML='<style>#njc-upload-grid{display:grid;grid-template-columns:1fr 1fr;gap:12px}.njc-upload-card{border:2px dashed #cbd5e1;border-radius:12px;padding:22px;background:#fafcff;min-width:0}.njc-upload-card h4{margin:0 0 8px}.njc-upload-card p{font-size:13px;color:#64748b}.njc-file-name{overflow-wrap:anywhere;font-size:13px;margin:12px 0;color:#174e74}@media(max-width:640px){#njc-upload-grid{grid-template-columns:1fr}}</style>'
    +'<div id="njc-upload-grid"><section class="njc-upload-card" id="njc-question-drop"><h4>① 문항 PDF</h4><p>문항+정답 통합 파일 또는 문항만 있는 파일</p><input type="file" id="njc-question-file" accept=".pdf,application/pdf" hidden><button class="btn" id="njc-question-pick">문항 PDF 선택</button> <button class="btn btn-sm" id="njc-question-clear">제거</button><div class="njc-file-name" id="njc-question-name">선택된 파일 없음</div></section>'
    +'<section class="njc-upload-card" id="njc-answer-drop"><h4>② 정답·해설 PDF <small>(선택)</small></h4><p>정답·해설이 별도 파일일 때만 첨부하세요.</p><input type="file" id="njc-answer-file" accept=".pdf,application/pdf" hidden><button class="btn" id="njc-answer-pick">정답 PDF 선택</button> <button class="btn btn-sm" id="njc-answer-clear">제거</button><div class="njc-file-name" id="njc-answer-name">선택된 파일 없음</div></section></div>'
    +'<p class="hint" id="njc-upload-mode">통합 PDF는 왼쪽에 하나만, 분리 PDF는 양쪽에 올리세요. 각 30MB 이하 · 드래그 가능</p><button class="btn btn-primary" id="njc-start">PDF 분석 시작</button>';
  $('admin-naje-step1').append(upload);
  function splitMode(){return $('njc-engine').value==='codex' && !(typeof njIsMid==='function' && njIsMid());}
  function refreshFiles(){
    $('njc-question-name').textContent=file?file.name:'선택된 파일 없음';
    $('njc-answer-name').textContent=answerFile?answerFile.name:'선택된 파일 없음';
    $('njc-upload-mode').textContent=file?(answerFile?'문항 + 정답·해설 PDF 2개를 함께 분석합니다.':'PDF 1개를 분석합니다. 별도 정답 파일이 있다면 오른쪽에도 첨부하세요.'):(answerFile?'정답 PDF가 선택됐습니다. 왼쪽에 문항 PDF를 추가하세요.':'통합 PDF는 왼쪽에 하나만, 분리 PDF는 양쪽에 올리세요. 각 30MB 이하 · 드래그 가능');
    $('njc-start').disabled=running || !file;
  }
  function syncUpload(){
    const split=splitMode();upload.style.display=split?'':'none';
    $('admin-naje-upload-area').style.display=split?'none':'';
    $('njc-retry').textContent=split?'선택 파일 분석':'분석 다시 실행';
    refreshFiles();
  }
  function chooseFile(kind,selected){
    if(running || _nj.busy)return;
    if(selected && (!/\.pdf$/i.test(selected.name)||selected.size>30*1024*1024)){message('30MB 이하 PDF를 선택하세요.');return;}
    if(kind==='question')file=selected||null;else answerFile=selected||null;
    clearDraft();refreshFiles();message('파일 선택 후 PDF 분석 시작을 누르세요.');
  }
  ['question','answer'].forEach(kind=>{
    $('njc-'+kind+'-pick').onclick=()=>$('njc-'+kind+'-file').click();
    $('njc-'+kind+'-file').onchange=function(){chooseFile(kind,this.files[0]);this.value='';};
    $('njc-'+kind+'-clear').onclick=()=>chooseFile(kind,null);
    const zone=$('njc-'+kind+'-drop');zone.ondragover=e=>e.preventDefault();
    zone.ondrop=e=>{e.preventDefault();if(e.dataTransfer.files.length!==1){message('각 영역에는 PDF 한 개씩 올리세요.');return;}chooseFile(kind,e.dataTransfer.files[0]);};
  });
  $('njc-start').onclick=()=>analyze(false);
  $('njc-engine').onchange=()=>{if(running)return;file=answerFile=null;clearDraft();syncUpload();};
  syncUpload();
  function message(text) { $('njc-message').textContent = text; }
  function disconnected() { token = ''; direct = relay = false; $('njc-status').textContent = '연결 안 됨'; }
  async function directCall(path, options) {
    const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 30000);
    try {
      const response = await fetch(base + path, Object.assign({}, options, {
        headers: {Authorization:'Bearer ' + token, 'Content-Type':'application/pdf'}, signal:ctl.signal
      }));
      const data = await response.json(); if (!response.ok) throw Error(data.error || '로컬 처리기 오류'); return data;
    } finally { clearTimeout(timer); }
  }
  async function call(path, options = {}) {
    if (direct) return directCall(path, options);
    if (!relay || !popup || popup.closed) throw Error('Codex 연결을 먼저 허용하세요.');
    return new Promise((resolve, reject) => {
      const id = crypto.randomUUID(), timer = setTimeout(() => {pending.delete(id);reject(Error('연결 창 응답이 없습니다.'));}, 40000);
      pending.set(id, {resolve, reject, timer});
      popup.postMessage({type:'bmaps-request', id, path, method:options.method || 'GET', body:options.body}, base);
    });
  }
  function supports(health, twoFile = splitMode() && !!answerFile) {
    if (!health.capabilities || !health.capabilities.includes('naje')) throw Error('N제 지원 처리기로 업데이트한 뒤 다시 연결하세요.');
    if (twoFile && !health.capabilities.includes('naje-two-file')) throw Error('2파일 지원 Codex 처리기로 업데이트 후 다시 연결하세요.');
    if (typeof njIsMid==='function' && njIsMid() && !health.capabilities.includes('naje-mid')) throw Error('초중등 지원 Codex 처리기로 업데이트한 뒤 다시 연결하세요.');
  }
  $('njc-connect').onclick = function () {
    if (direct) {call('/health').then(h => {supports(h);message('백그라운드 연결 정상');}).catch(e => {disconnected();message(e.message);});return;}
    if (popup && !popup.closed) {popup.focus();popup.postMessage({type:'bmaps-connect'}, base);return;}
    popup = window.open(base + '/connect', '_blank', 'popup,width=650,height=650');
    if (!popup) {message('팝업을 허용하고 다시 연결하세요.');return;}
    clearInterval(hello); let tries = 0;
    $('njc-status').textContent = '승인 대기 중';
    hello = setInterval(() => {
      if (!popup || popup.closed || ++tries > 120) {clearInterval(hello);if(!direct){disconnected();message('연결 창과 처리 프로그램을 확인하세요.');}return;}
      popup.postMessage({type:'bmaps-connect'}, base);
    }, 500);
  };
  addEventListener('message', async e => {
    if (e.origin !== base || e.source !== popup || !e.data) return;
    const m = e.data;
    if (m.type === 'bmaps-response' && pending.has(m.id)) {
      const p = pending.get(m.id); pending.delete(m.id); clearTimeout(p.timer);
      if (m.error) p.reject(Error(m.error)); else p.resolve(m.value); return;
    }
    if (m.type === 'bmaps-disconnected') {disconnected();message('연결이 해제됐습니다.');return;}
    if (m.type !== 'bmaps-ready' || typeof m.token !== 'string' || !/^[\w-]{40,100}$/.test(m.token)) return;
    clearInterval(hello);token = m.token;relay = true;
    try {
      let health;
      try {health = await directCall('/health'); direct = true;}
      catch (_) {direct = false; health = await call('/health');}
      supports(health);
      popup.postMessage({type:'bmaps-ack', direct}, base);
      $('njc-status').textContent = direct ? 'Codex 연결됨 · 창 닫기 가능' : 'Codex 연결됨 · 연결 창 유지';
      message(splitMode()?'PDF를 선택하고 분석 시작을 누르세요.':(file ? '분석 다시 실행을 누르세요.' : 'PDF를 올리면 Codex로 분석합니다.'));
    } catch (err) {disconnected();message(err.message);}
  });
  // Prevent switching the target while a document is being analyzed or applied.
  ['njeOpenSet','njeOnGradeChange','njeOpenSetModal','njeDeleteSet','njeNewFolder','njeSetCourse'].forEach(name => {
    const fn = window[name]; window[name] = function () {if(running || _nj.busy){message('현재 작업이 끝난 뒤 변경하세요.');return;}const result=fn.apply(this, arguments);syncUpload();return result;};
  });
  function busy(on) {
    running = on;_nj.busy = on;
    ['njc-question-file','njc-question-pick','njc-question-clear','njc-answer-pick','njc-answer-clear','njc-start','njc-answer-file','njc-engine','njc-retry','njc-resume','nje-grade','nje-folder','admin-naje-pdf-input','admin-naje-save-btn'].forEach(id => {if($(id))$(id).disabled = on;});refreshFiles();
  }
  function clearDraft() {reviewed = false;answerPages = [];issues = [];najeExtractedProblems = [];najeAnswerMap = {};najeQuickAnswerDataUrl = null;window._pendingAnswerMap = null;sessionStorage.removeItem('najeQuickAnswerDataUrl');if($('modal-assign-answer'))$('modal-assign-answer').remove();}
  resetNajeUpload = function (mode) {if(running)return;clearDraft();file = answerFile = null;$('njc-answer-file').value='';$('njc-question-file').value='';const result=legacyReset(mode);syncUpload();return result;};
  function accept(result) {
    if (!result || result.kind !== 'naje' || !Array.isArray(result.problems) || !result.problems.length || !result.answers || !Array.isArray(result.issues)) throw Error('N제 결과 형식 오류');
    const mid = typeof njIsMid==='function' && njIsMid();
    if (mid !== (result.course==='mid')) throw Error('PDF 과정과 선택한 N제 과정이 다릅니다.');
    const seen = new Set();
    const problems = result.problems.map(p => {
      if(!Number.isInteger(p.number) || p.number<1 || p.number>9999 || seen.has(p.number) || !/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(p.dataUrl)) throw Error('문항 번호/이미지 오류');
      if(p.qrUrl && !/^https?:\/\//.test(p.qrUrl)) throw Error('QR 주소 오류');
      if(mid && (p.dayIdx!==Math.floor((p.number-1)/12) || p.dayNo!==(p.number-1)%12+1 || p.qrUrl)) throw Error('초중등 요일/번호/QR 결과 오류');
      seen.add(p.number);const level=getLevelInfoByNum(p.number);
      return Object.assign({}, p, {level_name:level.name,level_type:level.type,step:level.step});
    });
    const answers = {};
    Object.entries(result.answers).forEach(([n,a]) => {if(!/^\d+$/.test(n) || typeof a !== 'string' || a.length>300) throw Error('정답 형식 오류');if(seen.has(+n))answers[n]=a;});
    problems.forEach(p=>{if(!(p.number in answers))answers[p.number]='';});
    if(mid && (seen.size!==60 || Math.max(...seen)!==60)) throw Error('초중등 문항 60개를 확인하세요.');
    window._njMidMeta = mid ? result.midMeta : null;
    window._njMidWarn = [];
    answerPages = result.answerPages || [];
    if(!answerPages.every(s => /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(s))) throw Error('정답 원본 이미지 오류');
    najeExtractedProblems = problems;najeAnswerMap = answers;najeQuickAnswerDataUrl = answerPages[0] || null;
    issues = result.issues.slice();if(!mid && !problems.some(p=>p.qrUrl) && !Object.values(answers).some(Boolean))issues.push('정답·QR이 없습니다. 정답·해설 PDF를 오른쪽에 함께 올리세요.');reviewed = true;
    $('admin-naje-step1').style.display = 'none';$('admin-naje-step2').style.display = 'none';$('admin-naje-step3').style.display = 'block';
    showNajePreview(problems, 0);
    message('Codex 분석 완료 · '+problems.length+'문항 · 확인 필요 '+issues.length+'건. 원본 대조 후 N제에 적용하세요.');
  }
  const preview = showNajePreview;
  showNajePreview = function () {
    preview.apply(this, arguments);
    if(reviewed && issues.length){const box=document.createElement('div');box.className='chk-li warn';box.style.whiteSpace='pre-wrap';box.textContent=issues.join('\n');$('nje-check').append(box);}
  };
  async function analyze(resume) {
    if(running || _nj.busy)return;
    if(!_nj.set){message('N제를 먼저 선택하세요.');return;}
    const target = _nj.set.id;
    let saved;
    try {saved=JSON.parse(sessionStorage.getItem('naje-codex-job') || 'null');} catch (_) {}
    if(resume && (!saved || saved.setId!==target)){message('이 N제에 이어받을 작업이 없습니다.');return;}
    if(!resume && !file){message(answerFile?'정답 PDF만으로는 문항을 등록할 수 없습니다. 왼쪽에 문항 PDF를 추가하세요.':'문항 PDF를 먼저 선택하세요.');return;}
    const twoFile=resume ? !!saved.twoFile : splitMode() && !!answerFile;
    if(twoFile && typeof njIsMid==='function' && njIsMid()){message('2파일 등록은 고등 N제 전용입니다.');return;}
    if(!resume && twoFile && !answerFile){message('문제 PDF 선택 완료. 정답·해설 PDF를 선택하고 분석 다시 실행을 누르세요.');return;}
    busy(true);
    try {
      supports(await call('/health'), twoFile);
      clearDraft();$('admin-naje-step1').style.display='none';$('admin-naje-step3').style.display='none';$('admin-naje-step2').style.display='block';
      let id = resume ? saved.id : null;
      if(!resume){
        const job=await call('/jobs?kind=naje'+(twoFile?'&answers=1':''),{method:'POST',body:file});id=job.id;
        sessionStorage.setItem('naje-codex-job',JSON.stringify({id,setId:target,twoFile}));
        if(twoFile)await call('/jobs/'+encodeURIComponent(id)+'/answers',{method:'POST',body:answerFile});
      }
      for(let n=0;n<3600;n++){
        const job=await call('/jobs/'+encodeURIComponent(id));
        $('admin-naje-progress-text').textContent=job.message || '분석 중…';message(job.message || '분석 중…');
        const progress=String(job.message||'').match(/(\d+)~(\d+) \/ (\d+)쪽/);
        if(progress)$('admin-naje-progress-bar').style.width=Math.round(90*Number(progress[2])/Number(progress[3]))+'%';
        if(job.status==='waiting-answers'){if(!answerFile)throw Error('정답·해설 PDF를 선택하고 결과 다시 받기를 누르세요.');await call('/jobs/'+encodeURIComponent(id)+'/answers',{method:'POST',body:answerFile});continue;}
        if(job.status==='failed')throw Error(job.message);
        if(job.status==='complete'){
          if(!_nj.set || _nj.set.id!==target)throw Error('선택한 N제가 달라졌습니다. 원래 N제를 선택하고 결과 다시 받기를 누르세요.');
          accept(job.result);sessionStorage.removeItem('naje-codex-job');return;
        }
        await new Promise(r => setTimeout(r,2000));
      }
      throw Error('분석 대기 시간이 길어졌습니다. 결과 다시 받기로 이어서 확인하세요.');
    } catch(e){
      message(e.name==='AbortError'||e instanceof TypeError ? '로컬 연결 실패. 처리 프로그램과 브라우저 로컬 네트워크 권한을 확인하세요.' : e.message);
      $('admin-naje-step2').style.display='none';$('admin-naje-step1').style.display='block';
    } finally {busy(false);}
  }
  startNajePdfLoad = async function (selected, mode) {
    if(running || _nj.busy)return;
    if($('njc-engine').value==='legacy'){clearDraft();return legacyLoad(selected,mode);}
    if(!selected || !/\.pdf$/i.test(selected.name) || selected.size>30*1024*1024){message('30MB 이하 PDF를 선택하세요.');return;}
    _najeMode='admin';clearDraft();file=selected;refreshFiles();if(splitMode()){message('파일 선택 후 PDF 분석 시작을 누르세요.');return;}await analyze(false);
  };
  $('njc-retry').onclick = () => analyze(false);
  $('njc-resume').onclick = () => analyze(true);
  const apply = njeApply;
  njeApply = function () {
    if(reviewed && $('nje-o-ans').checked){
      const part=typeof njePartNos==='function'?njePartNos():null;   // 일부 교체면 고른 번호만 검사한다
      const missing=najeExtractedProblems.filter(p=>(!part||part.includes(p.number))&&!najeAnswerMap[p.number]);
      if(missing.length){message('정답 확인에서 '+missing.map(p=>p.number).join(', ')+'번 답을 입력하거나 정답 적용을 해제하세요. 이전 정답을 자동으로 재사용하지 않습니다.');return;}
    }
    return apply.apply(this,arguments);
  };
  openAssignAnswerModal = function (mode) {
    if(!reviewed){if($('njc-engine').value==='legacy')return legacyAnswers(mode);message('PDF를 Codex로 분석한 뒤 정답을 확인하세요.');return;}
    // Keep the existing answer review/edit modal, without a second Gemini call.
    const old=$('modal-assign-answer');if(old)old.remove();
    const modal=document.createElement('div');modal.id='modal-assign-answer';modal.className='modal-backdrop open';
    modal.innerHTML='<div class="modal" style="max-width:920px;width:96vw;max-height:92vh;overflow:auto"><h3>문항별 정답 확인 · Codex</h3><div id="assign-answer-body"></div><div class="row"><button class="btn" id="njc-answer-close">닫기</button><button class="btn btn-primary" onclick="applyAnswerMap()">정답 부여</button></div></div>';
    document.body.append(modal);window._pendingAnswerMap=Object.assign({},najeAnswerMap);renderAssignAnswerSections(window._pendingAnswerMap);
    $('njc-answer-close').onclick=()=>modal.remove();
    answerPages.forEach((src,i)=>{const b=document.createElement('button');b.className='btn btn-sm';b.textContent='정답 원본 '+(i+1);b.onclick=()=>openImgViewer(src);$('assign-answer-body').prepend(b);});
  };
})();
