/* ═══════════════════════════════════════════════════════════════════════
   포텐셜 — 시험지(정답·배점·문항 이미지) 등록  (bety-admin.html 🎯 포텐셜 탭)
     1️⃣ 회차(weekend_sessions program='potential', 공통 회차) + 학년(1·2·3·공통)
     2️⃣ PDF 가져오기(Codex, pt-codex.js) → 표에서 정답·배점·단원·영역 확인·수정 → [저장]
        : 문항 이미지를 Storage(bety-exam/pt/<회차>/<학년>/<번호>.jpg)에 올리고 pt_omr_save_answers 로 저장,
          단원·영역·배점은 potential_question_meta 에도 upsert(성적표·분석이 그 표를 읽는다)
     3️⃣ 저장된 정답 보기·수정 / 제출 현황(pt_omr_list_submissions) · 초기화(pt_omr_reset)
   정답 수치(answer_value)는 assets/pt-eval.js 로 계산해 같이 보낸다 — 학생 제출도 같은 평가기를 쓴다.
   의존: bety-admin.html 의 db·SUPABASE_URL·_ba(관리자)·_po·poMsg·poProg / pt-codex.js 의 poGetDraft
   ═══════════════════════════════════════════════════════════════════ */
(function(){
'use strict';
var PA = { BUCKET:'bety-exam', DIR:'pt' };
var LEVEL_LABEL = { B:'B전용', common:'공통', A:'A전용' };
var _pa = { date:'', grade:'', sessions:[], dates:{}, rows:[], source:'', saved:[], busy:false, lightbox:null };
window._pa = _pa;

var $ = function(id){ return document.getElementById(id); };
var esc = function(v){ return String(v==null?'':v).replace(/[&<>"']/g, function(c){
  return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]; }); };
function msg(id, t, bad){ var el=$(id); if(!el) return; el.textContent=t||''; el.classList.toggle('err', !!bad); }
function actor(){ return window._ba && _ba.user ? _ba.user.id : null; }
async function rpc(name, args){
  var r = await db.rpc(name, args);
  if(r.error) throw new Error(r.error.message || String(r.error));
  if(r.data && r.data.error) throw new Error(r.data.error);
  return r.data;
}
function imgUrl(path){ return SUPABASE_URL + '/storage/v1/object/public/' + PA.BUCKET + '/' + path; }
function levelOf(q){ return q <= 4 ? 'B' : q <= 8 ? 'common' : 'A'; }
function num(v){ var n = parseFloat(v); return isNaN(n) ? null : n; }
function gradeLabel(g){ return g === 'all' ? '공통' : g + '학년'; }
function evalOf(a){ return (window.PtEval && a) ? PtEval.evaluate(a) : null; }
function fmtVal(v){ return v == null ? '—' : (Math.round(v * 1e6) / 1e6).toString(); }

/* ── 1️⃣ 회차·학년 ───────────────────────────────────────── */
window.paLoadSessions = async function(){
  try {
    var r = await db.from('weekend_sessions').select('session_date,round_no,is_closed,quarter').eq('program','potential');
    if(r.error) throw r.error;
    _pa.sessions = (r.data||[]).slice().sort(function(a,b){ return String(b.session_date).localeCompare(String(a.session_date)); });
    try { _pa.dates = (await rpc('pt_omr_answer_dates', { p_actor_id:actor() })) || {}; } catch(e){ _pa.dates = {}; }
    paRenderSessions();
  } catch(e){ console.error('[포텐셜 회차]', e); }
};
function paRenderSessions(){
  var sel = $('pa-session'); if(!sel) return;
  sel.innerHTML = '<option value="">회차를 선택하세요</option>' + _pa.sessions.map(function(s){
    var m = _pa.dates[s.session_date] || {}, ks = Object.keys(m);
    var mark = ks.length ? '  ● ' + ks.map(function(g){ return g === 'all' ? '공통' : g; }).sort().join('·') : '';
    return '<option value="'+esc(s.session_date)+'">'+esc(s.session_date + (s.round_no ? ('  ·  '+s.round_no+'회차') : '') + (s.quarter ? '  ('+s.quarter+')' : '') + (s.is_closed ? '  (휴강)' : '') + mark)+'</option>';
  }).join('');
  if(_pa.date) sel.value = _pa.date;
}
window.paOnPick = function(){
  _pa.date = $('pa-session').value; _pa.grade = $('pa-grade').value;
  $('pa-target').textContent = _pa.date ? (_pa.date + ' · ' + gradeLabel(_pa.grade)) : '회차를 선택하세요';
  paLoadSaved();
};

/* ── 2️⃣ Codex 결과 → 편집 표 ───────────────────────────── */
window.poPrepare = function(draft){
  if(draft.grade && $('pa-grade').value !== draft.grade){
    $('pa-grade').value = draft.grade;
    poMsg('PDF 표지에서 ' + draft.grade + '학년으로 읽혀 학년을 바꿨습니다. 회차·학년을 확인하세요.');
  }
  _pa.grade = $('pa-grade').value;
  _pa.rows = draft.problems.map(function(p){
    return { q_num:p.number, level:p.level, points_a:p.points_a, points_b:p.points_b, unit:p.unit||'', area:p.area||'',
             answer:p.answer||'', video_url:p.qrUrl||'', dataUrl:p.dataUrl, answerSource:p.answerSource||'', note:p.answerNote||'' };
  }).sort(function(a,b){ return a.q_num - b.q_num; });
  _pa.source = 'codex';
  $('pa-target').textContent = _pa.date ? (_pa.date + ' · ' + gradeLabel(_pa.grade)) : '회차를 선택하세요';
  paRenderIssues(draft.issues || []);
  paRenderEdit();
  $('pa-apply').scrollIntoView({ behavior:'smooth', block:'nearest' });
};
function paRenderIssues(issues){
  var box = $('pa-issues'); if(!box) return;
  box.innerHTML = issues.length
    ? '<div class="ko-warn"><b>확인 필요 ' + issues.length + '건</b><br>' + issues.map(esc).join('<br>') + '</div>'
    : '<div class="hint">자동 검토에서 보고된 문제 없음 · 정답·배점을 원본과 대조한 뒤 저장하세요.</div>';
}
function rowHtml(r, i){
  var v = evalOf(r.answer);
  var img = r.dataUrl ? r.dataUrl : (r.image_url ? imgUrl(r.image_url) + '?v=' + (r.updated_at ? Date.parse(r.updated_at) : 0) : '');
  var isA = r.q_num >= 5, isB = r.q_num <= 8;
  return '<tr>'
    + '<td style="font-weight:800">' + r.q_num + '</td>'
    + '<td style="white-space:nowrap"><span class="hint">' + (LEVEL_LABEL[r.level] || LEVEL_LABEL[levelOf(r.q_num)]) + '</span></td>'
    + '<td>' + (isA ? '<input data-i="'+i+'" data-f="points_a" class="inp" type="number" step="0.1" min="0" max="30" value="'+esc(r.points_a==null?'':r.points_a)+'" style="width:64px">' : '<span class="hint">—</span>') + '</td>'
    + '<td>' + (isB ? '<input data-i="'+i+'" data-f="points_b" class="inp" type="number" step="0.1" min="0" max="30" value="'+esc(r.points_b==null?'':r.points_b)+'" style="width:64px">' : '<span class="hint">—</span>') + '</td>'
    + '<td><input data-i="'+i+'" data-f="unit" class="inp" value="'+esc(r.unit)+'" style="width:120px"></td>'
    + '<td><input data-i="'+i+'" data-f="area" class="inp" value="'+esc(r.area)+'" style="width:80px"></td>'
    + '<td><input data-i="'+i+'" data-f="answer" class="inp" value="'+esc(r.answer)+'" style="width:120px;font-weight:700' + (r.answer ? '' : ';border-color:#dc2626') + '">'
    + (r.answerSource === 'codex' ? '<div class="hint" title="Codex 비전이 읽음 — 원본 대조">🤖</div>' : '') + '</td>'
    + '<td class="pa-val" data-i="'+i+'" style="color:' + (v == null ? '#b45309' : '#16a34a') + '">' + esc(fmtVal(v)) + '</td>'
    + '<td><input data-i="'+i+'" data-f="video_url" class="inp" value="'+esc(r.video_url||'')+'" placeholder="https://youtu.be/…" style="width:150px"></td>'
    + '<td>' + (img ? '<img src="' + img + '" alt="' + r.q_num + '번" style="height:54px;max-width:120px;object-fit:cover;object-position:top;border:1px solid #e2e8f0;border-radius:4px;cursor:zoom-in" onclick="paZoom(this.src)">' : '<span class="hint">없음</span>') + '</td>'
    + '</tr>';
}
var HEAD = '<thead><tr><th>번호</th><th>구분</th><th>배점 A</th><th>배점 B</th><th>단원</th><th>영역</th><th>정답</th><th>값</th><th>해설 영상</th><th>문항</th></tr></thead>';
function paRenderEdit(){
  var box = $('pa-apply'); if(!box) return;
  if(!_pa.rows.length){ box.style.display = 'none'; return; }
  box.style.display = '';
  $('pa-apply-grid').innerHTML = '<table class="qt">' + HEAD + '<tbody>' + _pa.rows.map(rowHtml).join('') + '</tbody></table>';
  paSummary();
}
function paSummary(){
  var rows = _pa.rows, missing = rows.filter(function(r){ return !String(r.answer||'').trim(); }).length;
  var noval = rows.filter(function(r){ return r.answer && evalOf(r.answer) == null; }).length;
  var sumA = rows.filter(function(r){ return r.q_num >= 5; }).reduce(function(n,r){ return n + (num(r.points_a)||0); }, 0);
  var sumB = rows.filter(function(r){ return r.q_num <= 8; }).reduce(function(n,r){ return n + (num(r.points_b)||0); }, 0);
  $('pa-apply-sum').textContent = rows.length + '문항 · A 배점합 ' + Math.round(sumA*10)/10 + ' · B 배점합 ' + Math.round(sumB*10)/10
    + (missing ? ' · 정답 없음 ' + missing : '') + (noval ? ' · 수치 평가 불가 ' + noval + '(문자열 비교만)' : '');
}
document.addEventListener('input', function(e){
  var t = e.target; if(!t || !t.dataset || !t.dataset.f || !t.closest('#pa-apply-grid')) return;
  var r = _pa.rows[+t.dataset.i]; if(!r) return;
  r[t.dataset.f] = (t.dataset.f === 'points_a' || t.dataset.f === 'points_b') ? num(t.value) : t.value;
  if(t.dataset.f === 'answer'){
    var v = evalOf(t.value), cell = document.querySelector('#pa-apply-grid .pa-val[data-i="'+t.dataset.i+'"]');
    if(cell){ cell.textContent = fmtVal(v); cell.style.color = v == null ? '#b45309' : '#16a34a'; }
    t.style.borderColor = t.value.trim() ? '' : '#dc2626';
  }
  paSummary();
});
window.paZoom = function(src){
  var ov = $('pa-zoom'); if(!ov) return;
  $('pa-zoom-img').src = src; ov.classList.add('open');
};
window.paZoomClose = function(){ var ov = $('pa-zoom'); if(ov) ov.classList.remove('open'); };

/* ── 저장 ──────────────────────────────────────────────── */
function dataUrlToBlob(u){
  var b = atob(u.split(',')[1]), a = new Uint8Array(b.length);
  for(var i=0;i<b.length;i++) a[i] = b.charCodeAt(i);
  return new Blob([a], { type:'image/jpeg' });
}
async function upload(path, blob){
  var up = await db.storage.from(PA.BUCKET).upload(path, blob, { contentType:'image/jpeg', upsert:true });
  if(up.error) throw new Error('이미지 업로드 실패: ' + (up.error.message || up.error));
  return path;
}
function validate(rows){
  var errs = [];
  rows.forEach(function(r){
    var a = String(r.answer||'').trim();
    if(!a) errs.push(r.q_num + '번 정답 없음');
    else if(a.length > 80) errs.push(r.q_num + '번 정답이 너무 깁니다');
    if(r.q_num >= 5 && num(r.points_a) == null) errs.push(r.q_num + '번 A 배점 없음');
    if(r.q_num <= 8 && num(r.points_b) == null) errs.push(r.q_num + '번 B 배점 없음');
    if(r.video_url && !/^https:\/\/[^\s"'<>]{1,200}$/.test(r.video_url)) errs.push(r.q_num + '번 영상 주소 형식 오류(https://…)');
  });
  var seen = {}; rows.forEach(function(r){ if(seen[r.q_num]) errs.push(r.q_num + '번 중복'); seen[r.q_num] = 1; });
  return errs;
}
window.paApply = async function(){
  if(_pa.busy) return;
  _pa.date = $('pa-session').value; _pa.grade = $('pa-grade').value;
  if(!_pa.date){ msg('pa-apply-msg', '회차를 먼저 고르세요', true); return; }
  if(!_pa.rows.length){ msg('pa-apply-msg', '저장할 문항이 없습니다', true); return; }
  var errs = validate(_pa.rows);
  if(errs.length){ msg('pa-apply-msg', errs.slice(0,4).join(' · ') + (errs.length > 4 ? ' 외 ' + (errs.length-4) + '건' : ''), true); return; }
  var withMeta = $('pa-with-meta').checked, n = _pa.rows.length;
  var had = (_pa.dates[_pa.date] || {})[_pa.grade];
  if(!confirm(_pa.date + ' · ' + gradeLabel(_pa.grade) + ' 포텐셜 정답 ' + n + '문항을 저장합니다.\n'
      + (had ? '⚠ 이미 저장된 정답 ' + had + '문항을 덮어씁니다.\n' : '')
      + (withMeta ? '문항 메타(단원·영역·배점)도 함께 저장합니다.\n' : '') + '계속할까요?')) return;
  _pa.busy = true;
  var btn = $('pa-apply-btn'); btn.disabled = true; btn.textContent = '저장 중...';
  try {
    var payload = [], done = 0, steps = _pa.rows.filter(function(r){ return r.dataUrl; }).length + 1;
    for(var i=0;i<_pa.rows.length;i++){
      var r = _pa.rows[i], image = r.image_url || null;
      if(r.dataUrl){
        image = await upload(PA.DIR + '/' + _pa.date + '/' + _pa.grade + '/' + r.q_num + '.jpg', dataUrlToBlob(r.dataUrl));
        done++; poProg(done/steps);
      }
      payload.push({ q_num:r.q_num, answer:String(r.answer).trim(), answer_value:evalOf(r.answer),
                     score_a:r.q_num >= 5 ? num(r.points_a) : null, score_b:r.q_num <= 8 ? num(r.points_b) : null,
                     video_url:(r.video_url||'').trim() || null, image_url:image });
    }
    var res = await rpc('pt_omr_save_answers', { p_actor_id:actor(), p_session_date:_pa.date, p_grade:_pa.grade, p_rows:payload });
    var metaNote = '';
    if(withMeta){
      var now = new Date().toISOString();
      var metaRows = _pa.rows.map(function(r){
        return { session_date:_pa.date, grade:_pa.grade, q_num:r.q_num, unit:(r.unit||'').trim() || null, area:(r.area||'').trim() || null,
                 score_a:r.q_num >= 5 ? num(r.points_a) : null, score_b:r.q_num <= 8 ? num(r.points_b) : null, updated_at:now, updated_by:actor() };
      });
      var m = await db.from('potential_question_meta').upsert(metaRows, { onConflict:'session_date,grade,q_num' });
      metaNote = m.error ? ' · ⚠ 문항 메타 저장 실패: ' + m.error.message : ' · 문항 메타 ' + metaRows.length + '행';
    }
    poProg(1);
    msg('pa-apply-msg', '✓ 저장 완료 — 정답 ' + res.saved + '문항' + metaNote);
    _pa.rows.forEach(function(r, i){ r.image_url = payload[i].image_url; r.dataUrl = null; });
    _pa.source = 'saved';
    await paLoadSessions();
    await paLoadSaved();
  } catch(e){ console.error(e); msg('pa-apply-msg', '저장 실패: ' + (e.message||e), true); }
  finally { _pa.busy = false; btn.disabled = false; btn.textContent = '💾 정답·문항 저장'; setTimeout(function(){ poProg(null); }, 800); }
};

/* ── 3️⃣ 저장된 정답 ─────────────────────────────────────── */
window.paLoadSaved = async function(){
  var box = $('pa-saved'); if(!box) return;
  if(!_pa.date){ box.innerHTML = '<div class="empty">회차를 먼저 선택해주세요</div>'; $('pa-sub-wrap').style.display = 'none'; return; }
  box.innerHTML = '<div class="empty">불러오는 중...</div>';
  try {
    _pa.saved = (await rpc('pt_omr_get_answers', { p_actor_id:actor(), p_session_date:_pa.date, p_grade:_pa.grade })) || [];
    if(!_pa.saved.length){
      var others = Object.keys(_pa.dates[_pa.date] || {}).filter(function(g){ return g !== _pa.grade; });
      box.innerHTML = '<div class="empty">' + _pa.date + ' · ' + gradeLabel(_pa.grade) + ' 에 저장된 정답이 없습니다. PDF 를 분석해 저장하세요.'
        + (others.length ? '<br><span class="hint">이 회차 다른 학년: ' + others.map(gradeLabel).join(', ') + '</span>' : '') + '</div>';
    } else {
      box.innerHTML = '<div class="row" style="margin-bottom:8px"><span class="hint">' + _pa.saved.length + '문항 · 마지막 저장 '
        + esc(String(_pa.saved[0].updated_at||'').replace('T',' ').slice(0,16)) + '</span>'
        + '<button class="btn btn-sm" onclick="paEditSaved()">✏ 표로 불러와 수정</button></div>'
        + '<div class="qt-wrap" style="max-height:420px"><table class="qt">' + HEAD + '<tbody>' + _pa.saved.map(function(k){
          var r = { q_num:k.q_num, level:levelOf(k.q_num), points_a:k.score_a, points_b:k.score_b, unit:'', area:'', answer:k.answer, video_url:k.video_url, image_url:k.image_url, updated_at:k.updated_at };
          var img = r.image_url ? imgUrl(r.image_url) + '?v=' + Date.parse(r.updated_at||0) : '';
          return '<tr><td style="font-weight:800">' + r.q_num + '</td><td style="white-space:nowrap"><span class="hint">' + LEVEL_LABEL[r.level] + '</span></td>'
            + '<td>' + (k.score_a==null?'—':k.score_a) + '</td><td>' + (k.score_b==null?'—':k.score_b) + '</td><td colspan="2" class="hint">메타 표 참고</td>'
            + '<td style="font-weight:700">' + esc(k.answer) + '</td><td>' + esc(fmtVal(k.answer_value)) + '</td>'
            + '<td>' + (k.video_url ? '<a href="' + esc(k.video_url) + '" target="_blank" rel="noopener">▶ 영상</a>' : '—') + '</td>'
            + '<td>' + (img ? '<img src="' + img + '" style="height:54px;max-width:120px;object-fit:cover;object-position:top;border:1px solid #e2e8f0;border-radius:4px;cursor:zoom-in" onclick="paZoom(this.src)">' : '—') + '</td></tr>';
        }).join('') + '</tbody></table></div>';
    }
  } catch(e){ box.innerHTML = '<div class="empty" style="color:#dc2626">불러오기 실패: ' + esc(e.message||e) + '</div>'; }
  $('pa-sub-wrap').style.display = '';
  paLoadSubs();
};
/* 저장된 정답을 편집 표로 — 이미지는 다시 올리지 않고 경로만 유지(저장 RPC 가 image_url 없으면 기존 값을 지킨다) */
window.paEditSaved = async function(){
  if(!_pa.saved.length) return;
  var meta = {};
  try {
    var m = await db.from('potential_question_meta').select('q_num,unit,area').eq('session_date', _pa.date).eq('grade', _pa.grade);
    (m.data||[]).forEach(function(x){ meta[x.q_num] = x; });
  } catch(e){}
  _pa.rows = _pa.saved.map(function(k){
    return { q_num:k.q_num, level:levelOf(k.q_num), points_a:k.score_a, points_b:k.score_b, unit:(meta[k.q_num]||{}).unit||'', area:(meta[k.q_num]||{}).area||'',
             answer:k.answer||'', video_url:k.video_url||'', dataUrl:null, image_url:k.image_url||null, updated_at:k.updated_at, answerSource:'' };
  });
  _pa.source = 'saved';
  paRenderIssues([]);
  paRenderEdit();
  $('pa-apply').scrollIntoView({ behavior:'smooth', block:'nearest' });
};

/* ── 제출 현황 ─────────────────────────────────────────── */
window.paLoadSubs = async function(){
  var t = $('pa-st'); if(!t || !_pa.date) return;
  t.innerHTML = '<tbody><tr><td class="empty">불러오는 중...</td></tr></tbody>';
  try {
    var rows = (await rpc('pt_omr_list_submissions', { p_actor_id:actor(), p_session_date:_pa.date })) || [];
    $('pa-sub-sum').textContent = '제출 ' + rows.length + '명 (전 학년)';
    if(!rows.length){ t.innerHTML = '<tbody><tr><td class="empty">아직 제출한 학생이 없습니다</td></tr></tbody>'; return; }
    t.innerHTML = '<thead><tr><th>이름</th><th>학년</th><th>레벨</th><th>점수</th><th>맞은 문항</th><th>제출 시각</th><th>초기화</th></tr></thead><tbody>'
      + rows.map(function(s){
        var at = s.submitted_at ? String(s.submitted_at).replace('T',' ').slice(0,16) : '';
        var ok = Array.isArray(s.results) ? s.results.filter(function(x){ return x && x.ok; }).length + '/' + s.results.length : '';
        return '<tr><td><b>'+esc(s.name)+'</b></td><td>'+esc(s.grade||'')+'</td><td>'+esc(s.level||'')+'</td>'
          + '<td><b>'+(s.score != null ? s.score : '')+'</b></td><td>'+ok+'</td><td>'+esc(at)+'</td>'
          + '<td><button class="btn btn-sm btn-danger" onclick="paReset(\''+s.student_id+'\',\''+esc(s.name).replace(/'/g,"\\'")+'\')">초기화</button></td></tr>';
      }).join('') + '</tbody>';
  } catch(e){ t.innerHTML = '<tbody><tr><td class="empty" style="color:#dc2626">불러오기 실패: '+esc(e.message||e)+'</td></tr></tbody>'; }
};
window.paReset = async function(studentId, name){
  if(!confirm(name + ' 학생의 ' + _pa.date + ' 제출을 초기화합니다.\n제출 기록은 무효 처리되고(삭제 아님) 다시 입력할 수 있게 됩니다. 출석부 점수는 그대로입니다. 계속할까요?')) return;
  try {
    var r = await rpc('pt_omr_reset', { p_actor_id:actor(), p_student_id:studentId, p_session_date:_pa.date });
    if(!r || r.ok === false || !r.voided){ alert('초기화할 제출 기록이 없습니다.'); return; }
    await paLoadSubs();
  } catch(e){ alert('초기화 실패: ' + (e.message||e)); }
};

/* 관리자 인증(baBoot)이 끝나면 회차를 읽는다 */
window.paInit = function(){ paLoadSessions(); };
})();
