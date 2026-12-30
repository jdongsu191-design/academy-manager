/* 영어 — assets/ko-codex.js 를 접두어(ko→eo)만 바꿔 생성한 복제본(생성 스크립트: 영어 탭 작업). 로컬 처리 프로그램 kind=english · /answers?subject=english. 국어 모듈과 독립 연결. */
(function () {
  'use strict';
  var base = 'http://127.0.0.1:8765', draft = null, running = false;
  var relayWindow = null, relayReady = false, pending = new Map(), helloTimer = null, connecting = false;
  var directToken = '', directReady = false;
  var $ = function (id) { return document.getElementById(id); };
  var originalRender = eoRender, originalReset = eoReset, originalSetFile = eoSetFile;
  function requireEnglish(health) {
    if (!health || !health.ok || !Array.isArray(health.capabilities) || health.capabilities.indexOf('english') < 0) {
      throw new Error('영어를 지원하지 않는 처리 프로그램입니다. 최신 프로그램으로 업데이트하고 기존 프로그램을 종료한 뒤 다시 실행하세요.');
    }
    return health;
  }
  function token() { return directToken || $('eo-codex-token').value.trim(); }
  function disconnected() {
    directReady = false; directToken = ''; relayReady = false; connecting = false; clearInterval(helloTimer);
    pending.forEach(function (p) { clearTimeout(p.timer); p.reject(new Error('연결 창이 닫혔습니다. Codex 연결을 다시 누르세요.')); });
    pending.clear();
    $('eo-codex-status').textContent = '연결 안 됨';
  }
  window.addEventListener('message', async function (event) {
    if (event.origin !== base || event.source !== relayWindow || !event.data) return;
    var m = event.data;
    if (m.type === 'bmaps-ready') {
      if (connecting === 'verifying') return;
      relayReady = true; connecting = false; clearInterval(helloTimer);
      if (typeof m.token === 'string' && /^[A-Za-z0-9_-]{40,100}$/.test(m.token)) {
        directToken = m.token; connecting = 'verifying';
        $('eo-codex-status').textContent = '백그라운드 연결 확인 중';
        try {
          requireEnglish(await directCall('/health')); directReady = true; connecting = false;
          relayWindow.postMessage({type:'bmaps-ack', direct:true}, base);
          $('eo-codex-status').textContent = 'Codex 연결됨 · 창 닫기 가능';
          eoMsg('백그라운드 연결 완료. 승인 창을 닫아도 Codex 분석을 사용할 수 있습니다.');
        } catch (e) {
          directToken = ''; directReady = false; connecting = false;
          relayWindow.postMessage({type:'bmaps-ack', direct:false}, base);
          $('eo-codex-status').textContent = '팝업 연결 · 직접 연결 차단';
          eoMsg(message(e) + ' · 직접 연결을 확인하지 못했습니다. 처리 프로그램과 로컬 네트워크 허용을 확인하세요.', true);
        }
      } else {
        relayWindow.postMessage({type:'bmaps-ack',direct:false}, base);
        $('eo-codex-status').textContent = '팝업 연결 · 프로그램 업데이트 필요';
        eoMsg('로컬 처리 프로그램을 새 버전으로 재시작해야 창을 닫고 사용할 수 있습니다.', true);
      }
    } else if (m.type === 'bmaps-window-closed') {
      relayReady = false;
      if (!directReady && connecting !== 'verifying') { disconnected(); eoMsg('직접 연결 완료 전에 승인 창이 닫혔습니다.', true); }
    } else if (m.type === 'bmaps-disconnected') {
      disconnected();
      eoMsg('연결이 해제됐습니다. Codex 연결 버튼으로 다시 연결하세요.', true);
    } else if (m.type === 'bmaps-response' && pending.has(m.id)) {
      var request = pending.get(m.id); pending.delete(m.id); clearTimeout(request.timer);
      if (m.error) request.reject(new Error(m.error)); else request.resolve(m.value);
    }
  });
  window.eoCodexConnect = function () {
    if (running || _eo.busy) return;
    if (directReady) { eoCodexCheck(); return; }
    if (relayWindow && !relayWindow.closed) {
      relayWindow.focus();
      relayWindow.postMessage({type:'bmaps-connect'}, base);
      if (relayReady || connecting) return;
    }
    disconnected();
    if (!relayWindow || relayWindow.closed) relayWindow = window.open(base + '/connect', '_blank', 'popup,width=650,height=650');
    if (!relayWindow) { eoMsg('팝업이 차단됐습니다. 이 사이트의 팝업을 허용한 뒤 다시 눌러 주세요.', true); return; }
    connecting = true;
    $('eo-codex-status').textContent = '승인 대기 중';
    eoMsg('연결 창에서 이 사이트 연결 허용을 누르세요. 창에 접속할 수 없다면 연결 프로그램을 먼저 실행하세요.');
    var attempts = 0;
    helloTimer = setInterval(function () {
      if (!relayWindow || relayWindow.closed || ++attempts > 60) {
        disconnected();
        eoMsg('사이트와 연결 창의 통신이 완료되지 않았습니다. 연결 창을 확인하세요. Codex 내부 브라우저라면 일반 Chrome 또는 Edge에서 시도하세요.', true);
        return;
      }
      relayWindow.postMessage({ type:'bmaps-connect' }, base);
    }, 500);
  };
  setInterval(function () { if (relayReady && (!relayWindow || relayWindow.closed)) { relayReady = false; if (!directReady && connecting !== 'verifying') { disconnected(); eoMsg('연결 창이 닫혔습니다. Codex 연결을 다시 누르세요.', true); } } }, 2000);
  function relayCall(path, options) {
    return new Promise(function (resolve, reject) {
      var id = crypto.randomUUID(), opts = options || {};
      var timer = setTimeout(function () { pending.delete(id); reject(new Error('연결 창 응답이 없습니다. 연결 창을 확인하고 다시 연결하세요.')); }, 40000);
      pending.set(id, {resolve:resolve, reject:reject, timer:timer});
      relayWindow.postMessage({type:'bmaps-request', id:id, path:path, method:opts.method || 'GET', body:opts.body}, base);
    });
  }
  async function call(path, options) {
    if (directReady) return directCall(path, options);
    if (relayReady && relayWindow && !relayWindow.closed) return relayCall(path, options);
    return directCall(path, options);
  }
  async function directCall(path, options) {
    if (!token()) throw new Error('먼저 Codex 연결을 누르고 연결 창에서 허용하세요.');
    var controller = new AbortController(), timer = setTimeout(function () { controller.abort(); }, 20000);
    try {
      var opts = Object.assign({}, options || {});
      opts.headers = Object.assign({}, opts.headers || {}, { Authorization: 'Bearer ' + token() });
      opts.signal = controller.signal;
      var response = await fetch(base + path, opts), body = await response.json();
      if (!response.ok) throw new Error(body.error || ('HTTP ' + response.status));
      return body;
    } finally { clearTimeout(timer); }
  }
  function message(error) {
    return error instanceof TypeError || error.name === 'AbortError'
      ? '로컬 Codex 연결 실패. 처리 프로그램·연결 코드·브라우저 로컬 네트워크 허용을 확인하세요.' : error.message;
  }
  function busy(on) {
    running = on; _eo.busy = on;
    ['eo-codex-run', 'eo-codex-resume', 'eo-scope', 'eo-from', 'eo-to'].forEach(function (id) { $(id).disabled = on; });
    document.querySelectorAll('#eo-drop input, #eo-answer-file, #eo-answer-clear').forEach(function(el){el.disabled=on;});
    if (!on) eoScope();
  }
  function regionHtml(regions) {
    return (regions || []).map(function (r) {
      if (!/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(r.image || '')) throw new Error('원본 이미지 형식 오류');
      return '<div class="ko-fig"><img style="width:100%" src="' + r.image + '" alt="원본 영역"><div class="cap">원본 ' + Number(r.page) + '쪽</div></div>';
    }).join('');
  }
  eoRender = function () {
    if (!draft || _eo.sets !== draft.sets) return originalRender();
    var reviews = draft.codexReview || [], issues = (draft.warnings || []).concat([].concat.apply([], reviews.map(function (r) { return r.issues || []; })));
    $('eo-result').innerHTML = '<div class="ko-warn"><b>Codex 검토가 포함된 분석 초안 · 실제 배포 상태는 시험 목록에서 확인하세요.</b><br>'
      + reviews.map(function (r) { return eoEsc(r.pages.join(', ') + '쪽: ' + r.summary); }).join('<br>')
      + (issues.length ? '<br><b>확인 필요</b><br>' + issues.map(eoEsc).join('<br>') : '<br>자동 검토에서 보고된 문제 없음 · 등록 전 원본을 확인하세요.')
      + '<br><button class="btn" onclick="eoCodexDownload()">등록 초안 내려받기</button></div>'
      + draft.sets.map(function (s) {
        return '<div class="ko-set' + (!s.sourceRegions.length ? ' solo' : '') + '"><div class="ko-set-h"><span class="tag">' + eoEsc(s.range) + '번</span><span>' + eoEsc(s.area) + '</span></div><div class="ko-cols"><div class="ko-body">' + regionHtml(s.sourceRegions) + '</div><div class="ko-qs">'
          + s.qs.map(function (q) { return '<div class="ko-q">' + regionHtml(q.sourceRegions) + '</div>'; }).join('') + '</div></div></div>';
      }).join('');
  };
  eoReset = function () { if (running || _eo.busy) return; draft = null; originalReset(); if(window.eoClearAnswerFile)eoClearAnswerFile(); if(window.eoInvalidateAnswers)eoInvalidateAnswers(); };
  eoSetFile = function (file) { if (running || _eo.busy) return; draft = null; if(window.eoInvalidateAnswers)eoInvalidateAnswers(); _eo.sets = []; $('eo-result').replaceChildren(); originalSetFile(file); };
  window.eoCodexCheck = async function () {
    try { requireEnglish(await call('/health')); $('eo-codex-status').textContent = directReady ? 'Codex 연결됨 · 창 닫기 가능' : 'Codex 연결됨'; eoMsg(directReady ? '백그라운드 연결 정상 · 승인 창을 닫아도 됩니다.' : '로컬 Codex 처리 프로그램 연결됨'); }
    catch (e) { disconnected(); eoMsg(message(e), true); }
  };
  async function poll(id) {
    for (var count = 0; count < 1800; count++) {
      var job = await call('/jobs/' + encodeURIComponent(id));
      eoMsg(job.message);
      if (job.status === 'failed') throw new Error(job.message);
      if (job.status === 'complete') {
        if (!job.result || !Array.isArray(job.result.sets) || !Array.isArray(job.result.codexReview)) throw new Error('결과 형식 오류');
        draft = job.result; _eo.sets = draft.sets; _eo.imgs = []; eoRender();
        sessionStorage.removeItem('eo-codex-job'); return;
      }
      await new Promise(function (resolve) { setTimeout(resolve, 2000); });
    }
    throw new Error('대기 시간이 길어졌습니다. 결과 다시 받기로 이어서 확인하세요.');
  }
  window.eoCodexRun = async function (resume) {
    if (running || _eo.busy) return;
    if (connecting === 'verifying' || (!relayReady && !token())) { eoMsg(connecting ? '연결 승인과 사이트의 연결 확인을 기다려 주세요.' : 'Codex 연결 버튼으로 먼저 연결하세요. 분석 버튼은 승인 창을 다시 열지 않습니다.', true); return; }
    if (!resume && !_eo.file) { eoMsg('영어 문제지 PDF를 선택하세요.', true); return; }
    busy(true);
    try {
      requireEnglish(await call('/health'));
      if(window.eoInvalidateAnswers)eoInvalidateAnswers();
      var answerResult=null,answerFile=window.eoAnswerFile;
      if(answerFile){
        eoMsg('정답 PDF를 읽는 중…');
        answerResult=await call('/answers?subject=english',{method:'POST',headers:{'Content-Type':'application/pdf'},body:answerFile});
        if(!answerResult||!Array.isArray(answerResult.rows))throw new Error('정답 결과 형식 오류');
      }
      var id = resume ? sessionStorage.getItem('eo-codex-job') : null;
      if (resume && !id) throw new Error('이어받을 작업이 없습니다.');
      if (!resume) {
        if (_eo.file.size > 30 * 1024 * 1024) throw new Error('30MB 이하 PDF를 사용하세요.');
        var job = await call('/jobs?kind=english&from=' + encodeURIComponent($('eo-from').value) + '&to=' + encodeURIComponent($('eo-to').value), { method:'POST', headers:{'Content-Type':'application/pdf'}, body:_eo.file });
        id = job.id; sessionStorage.setItem('eo-codex-job', id);
      }
      await poll(id);
      if(window.eoAcceptAnswers)eoAcceptAnswers(answerResult);
      if(window.eoPrepareExam)eoPrepareExam();
      eoMsg('문제지 분석 완료'+(answerResult?' · 정답 '+answerResult.rows.length+'개 반영':' · 정답 PDF 없음: 정답을 직접 입력하세요.'));
    } catch (e) { eoMsg(message(e), true); }
    finally { busy(false); }
  };
  window.eoCodexDownload = function () {
    if (!draft) return;
    var url = URL.createObjectURL(new Blob([JSON.stringify(draft)], {type:'application/json'})), a = document.createElement('a');
    a.href = url; a.download = 'BMAPS-english-draft.json'; a.click(); setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  };
  $('eo-codex-origin').textContent = location.origin;
  window.eoGetDraft = function () { return draft && _eo.sets === draft.sets ? draft : null; };
  window.eoLocalCall = call;
  window.eoAnswerFile=null;
  function setAnswerFile(file){
    if(running||_eo.busy)return;
    if(file&&(!/\.pdf$/i.test(file.name)||file.size>10*1024*1024)){eoMsg('정답 파일은 10MB 이하 PDF를 선택하세요.',true);return;}
    window.eoAnswerFile=file||null;
    $('eo-answer-name').textContent=file?file.name:'클릭하거나 끌어다 놓으세요 · 없으면 직접 입력';
    $('eo-answer-drop').classList.toggle('set',!!file);
    if(window.eoInvalidateAnswers)eoInvalidateAnswers();
  }
  window.eoClearAnswerFile=function(){setAnswerFile(null);if($('eo-answer-file'))$('eo-answer-file').value='';};
  if($('eo-answer-file')){
    $('eo-answer-file').onchange=function(e){setAnswerFile(e.target.files[0]);};
    $('eo-answer-clear').onclick=function(e){e.preventDefault();e.stopPropagation();eoClearAnswerFile();};
    $('eo-answer-drop').ondragover=function(e){e.preventDefault();};
    $('eo-answer-drop').ondrop=function(e){e.preventDefault();setAnswerFile(e.dataTransfer.files[0]);};
  }
})();
