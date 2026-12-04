/* 포텐셜 — 로컬 Codex 처리기 연결 (assets/en-codex.js 의 연결부를 접두어 po 로 옮기고, 분석·결과 부분만 포텐셜용으로 바꿈)
   kind=potential: 처리기가 텍스트 레이어로 문항·배점·채점표를 읽고 수식 정답만 Codex 비전으로 읽는다. 결과는 pt-register.js(poPrepare) 가 받는다. */
(function () {
  'use strict';
  var base = 'http://127.0.0.1:8765', draft = null, running = false;
  var relayWindow = null, relayReady = false, pending = new Map(), helloTimer = null, connecting = false;
  var directToken = '', directReady = false;
  var $ = function (id) { return document.getElementById(id); };
  function requirePotential(health) {
    if (!health || !health.ok || !Array.isArray(health.capabilities) || health.capabilities.indexOf('potential') < 0) {
      throw new Error('포텐셜을 지원하지 않는 처리 프로그램입니다. 최신 프로그램(potential_pipeline.py 포함)으로 업데이트하고 기존 프로그램을 종료한 뒤 다시 실행하세요.');
    }
    return health;
  }
  function token() { return directToken || $('po-codex-token').value.trim(); }
  function disconnected() {
    directReady = false; directToken = ''; relayReady = false; connecting = false; clearInterval(helloTimer);
    pending.forEach(function (p) { clearTimeout(p.timer); p.reject(new Error('연결 창이 닫혔습니다. Codex 연결을 다시 누르세요.')); });
    pending.clear();
    $('po-codex-status').textContent = '연결 안 됨';
  }
  window.addEventListener('message', async function (event) {
    if (event.origin !== base || event.source !== relayWindow || !event.data) return;
    var m = event.data;
    if (m.type === 'bmaps-ready') {
      if (connecting === 'verifying') return;
      relayReady = true; connecting = false; clearInterval(helloTimer);
      if (typeof m.token === 'string' && /^[A-Za-z0-9_-]{40,100}$/.test(m.token)) {
        directToken = m.token; connecting = 'verifying';
        $('po-codex-status').textContent = '백그라운드 연결 확인 중';
        try {
          requirePotential(await directCall('/health')); directReady = true; connecting = false;
          relayWindow.postMessage({type:'bmaps-ack', direct:true}, base);
          $('po-codex-status').textContent = 'Codex 연결됨 · 창 닫기 가능';
          poMsg('백그라운드 연결 완료. 승인 창을 닫아도 Codex 분석을 사용할 수 있습니다.');
        } catch (e) {
          directToken = ''; directReady = false; connecting = false;
          relayWindow.postMessage({type:'bmaps-ack', direct:false}, base);
          $('po-codex-status').textContent = '팝업 연결 · 직접 연결 차단';
          poMsg(message(e) + ' · 직접 연결을 확인하지 못했습니다. 처리 프로그램과 로컬 네트워크 허용을 확인하세요.', true);
        }
      } else {
        relayWindow.postMessage({type:'bmaps-ack',direct:false}, base);
        $('po-codex-status').textContent = '팝업 연결 · 프로그램 업데이트 필요';
        poMsg('로컬 처리 프로그램을 새 버전으로 재시작해야 창을 닫고 사용할 수 있습니다.', true);
      }
    } else if (m.type === 'bmaps-window-closed') {
      relayReady = false;
      if (!directReady && connecting !== 'verifying') { disconnected(); poMsg('직접 연결 완료 전에 승인 창이 닫혔습니다.', true); }
    } else if (m.type === 'bmaps-disconnected') {
      disconnected();
      poMsg('연결이 해제됐습니다. Codex 연결 버튼으로 다시 연결하세요.', true);
    } else if (m.type === 'bmaps-response' && pending.has(m.id)) {
      var request = pending.get(m.id); pending.delete(m.id); clearTimeout(request.timer);
      if (m.error) request.reject(new Error(m.error)); else request.resolve(m.value);
    }
  });
  window.poCodexConnect = function () {
    if (running || _po.busy) return;
    if (directReady) { poCodexCheck(); return; }
    if (relayWindow && !relayWindow.closed) {
      relayWindow.focus();
      relayWindow.postMessage({type:'bmaps-connect'}, base);
      if (relayReady || connecting) return;
    }
    disconnected();
    if (!relayWindow || relayWindow.closed) relayWindow = window.open(base + '/connect', '_blank', 'popup,width=650,height=650');
    if (!relayWindow) { poMsg('팝업이 차단됐습니다. 이 사이트의 팝업을 허용한 뒤 다시 눌러 주세요.', true); return; }
    connecting = true;
    $('po-codex-status').textContent = '승인 대기 중';
    poMsg('연결 창에서 이 사이트 연결 허용을 누르세요. 창에 접속할 수 없다면 연결 프로그램을 먼저 실행하세요.');
    var attempts = 0;
    helloTimer = setInterval(function () {
      if (!relayWindow || relayWindow.closed || ++attempts > 60) {
        disconnected();
        poMsg('사이트와 연결 창의 통신이 완료되지 않았습니다. 연결 창을 확인하세요. Codex 내부 브라우저라면 일반 Chrome 또는 Edge에서 시도하세요.', true);
        return;
      }
      relayWindow.postMessage({ type:'bmaps-connect' }, base);
    }, 500);
  };
  setInterval(function () { if (relayReady && (!relayWindow || relayWindow.closed)) { relayReady = false; if (!directReady && connecting !== 'verifying') { disconnected(); poMsg('연결 창이 닫혔습니다. Codex 연결을 다시 누르세요.', true); } } }, 2000);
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
    running = on; _po.busy = on;
    ['po-codex-run', 'po-codex-resume'].forEach(function (id) { if ($(id)) $(id).disabled = on; });
    document.querySelectorAll('#po-drop input').forEach(function (el) { el.disabled = on; });
  }
  /* 처리기 결과 검증 — 번호 1~12 중복 없음, 이미지는 JPEG dataURL, 정답은 80자 이하 문자열. URL 은 디코드된 https 만 */
  function accept(result) {
    if (!result || result.kind !== 'potential' || !Array.isArray(result.problems) || !result.problems.length || !Array.isArray(result.issues)) throw new Error('포텐셜 결과 형식 오류');
    var seen = new Set();
    result.problems.forEach(function (p) {
      if (!Number.isInteger(p.number) || p.number < 1 || p.number > 12 || seen.has(p.number)) throw new Error('문항 번호 오류');
      if (!/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(p.dataUrl || '')) throw new Error(p.number + '번 문항 이미지 형식 오류');
      if (['B', 'common', 'A'].indexOf(p.level) < 0) throw new Error(p.number + '번 구분 오류');
      if (typeof p.answer !== 'string' || p.answer.length > 80) throw new Error(p.number + '번 정답 형식 오류');
      if (p.qrUrl != null && !/^https:\/\/[A-Za-z0-9.-]+\/[^\s"'<>]{0,200}$/.test(p.qrUrl)) p.qrUrl = null;
      seen.add(p.number);
    });
    if (result.grade != null && ['1', '2', '3'].indexOf(result.grade) < 0) result.grade = null;
    return result;
  }
  window.poCodexCheck = async function () {
    try { requirePotential(await call('/health')); $('po-codex-status').textContent = directReady ? 'Codex 연결됨 · 창 닫기 가능' : 'Codex 연결됨'; poMsg(directReady ? '백그라운드 연결 정상 · 승인 창을 닫아도 됩니다.' : '로컬 Codex 처리 프로그램 연결됨'); }
    catch (e) { disconnected(); poMsg(message(e), true); }
  };
  async function poll(id) {
    for (var count = 0; count < 1800; count++) {
      var job = await call('/jobs/' + encodeURIComponent(id));
      poMsg(job.message);
      if (job.status === 'failed') throw new Error(job.message);
      if (job.status === 'complete') { draft = accept(job.result); sessionStorage.removeItem('po-codex-job'); return; }
      await new Promise(function (resolve) { setTimeout(resolve, 2000); });
    }
    throw new Error('대기 시간이 길어졌습니다. 결과 다시 받기로 이어서 확인하세요.');
  }
  window.poCodexRun = async function (resume) {
    if (running || _po.busy) return;
    if (connecting === 'verifying' || (!relayReady && !token())) { poMsg(connecting ? '연결 승인과 사이트의 연결 확인을 기다려 주세요.' : 'Codex 연결 버튼으로 먼저 연결하세요. 분석 버튼은 승인 창을 다시 열지 않습니다.', true); return; }
    if (!resume && !_po.file) { poMsg('포텐셜 시험지 PDF 를 선택하세요.', true); return; }
    busy(true); draft = null;
    try {
      requirePotential(await call('/health'));
      var id = resume ? sessionStorage.getItem('po-codex-job') : null;
      if (resume && !id) throw new Error('이어받을 작업이 없습니다.');
      if (!resume) {
        if (_po.file.size > 30 * 1024 * 1024) throw new Error('30MB 이하 PDF를 사용하세요.');
        var job = await call('/jobs?kind=potential', { method:'POST', headers:{'Content-Type':'application/pdf'}, body:_po.file });
        id = job.id; sessionStorage.setItem('po-codex-job', id);
      }
      await poll(id);
      poMsg('분석 완료 · ' + draft.problems.length + '문항 · 확인 필요 ' + draft.issues.length + '건');
      if (window.poPrepare) poPrepare(draft);
    } catch (e) { poMsg(message(e), true); }
    finally { busy(false); }
  };
  window.poGetDraft = function () { return draft; };
  $('po-codex-origin').textContent = location.origin;
})();
