/* ═══════════════════════════════════════════════════════════════════════
   📚 모의고사 시험지 관리 (국어·영어) — 카탈로그 표
     · 한 줄 = 시험지 하나. 과목·연도·월·학년·출처·선택과목·상태·공개 시작/마감·공개범위·대상·응시·평균
     · 행 클릭 → 상세 모달: [발행 설정] [응시 현황·결과] [문항 편집으로 이동]
     · 여러 줄 체크 → 발행 설정 일괄 적용(ko_exam_meta_set)
   서버: ko_admin_catalog / ko_admin_exam_stats / ko_exam_meta_set / ko_sub_reset (migrations/20261223_ko_exam_catalog.sql)
   의존: bety-admin.html 의 db·_ba(관리자) / ko-register.js(kaLoadExams·kaOpenExam) / en-register.js(eaLoadExams·eaOpenExam)
   ═══════════════════════════════════════════════════════════════════ */
(function(){
'use strict';
var _xc = { data:null, exams:[], branches:[], sel:{}, f:{subject:'',grade:'',year:'',source:'',status:'',q:''},
            sort:{k:'default',d:1}, cur:null, stats:null, tab:'pub', sfilter:{branch:'',st:''} };
window._xc = _xc;
var $ = function(id){ return document.getElementById(id); };
var esc = function(v){ return String(v==null?'':v).replace(/[&<>"']/g, function(c){
  return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]; }); };
function actor(){ return window._ba && _ba.user ? _ba.user.id : null; }
async function rpc(name, args){
  var r = await db.rpc(name, args);
  if(r.error) throw new Error(r.error.message || String(r.error));
  if(r.data && r.data.error) throw new Error(r.data.error);
  return r.data;
}
var SUBJ = { korean:'국어', english:'영어' };
function pad(n){ return (n<10?'0':'')+n; }
function fmtDT(v){ if(!v) return ''; var d=new Date(v); if(isNaN(d)) return ''; return (d.getFullYear()%100)+'.'+pad(d.getMonth()+1)+'.'+pad(d.getDate())+' '+pad(d.getHours())+':'+pad(d.getMinutes()); }
function toLocalInput(v){ if(!v) return ''; var d=new Date(v); if(isNaN(d)) return ''; return d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate())+'T'+pad(d.getHours())+':'+pad(d.getMinutes()); }
function fromLocalInput(v){ if(!v) return null; var d=new Date(v); return isNaN(d) ? null : d.toISOString(); }
function status(e){
  var now = Date.now();
  if(!e.published) return {k:'draft', t:'미발행'};
  if(e.opens_at && Date.parse(e.opens_at) > now) return {k:'sched', t:'예약'};
  if(e.closes_at && Date.parse(e.closes_at) < now) return {k:'closed', t:'마감'};
  return {k:'open', t:'공개중'};
}
function brName(id){ var b=_xc.branches.find(function(x){ return x.id===id; }); return b ? b.name : '?'; }
function scopeText(e){
  var g = e.grade ? '고'+e.grade : (e.school_level==='high' ? '고등 전체' : e.school_level==='middle' ? '중등 전체' : '전체');
  var br = e.branch_ids && e.branch_ids.length ? e.branch_ids.map(brName).join('·') : '전 분원';
  var st = e.student_ids && e.student_ids.length ? ' · 지정 '+e.student_ids.length+'명' : '';
  var mt = e.mentoring_only ? ' · 멘토링만' : '';
  return g+' / '+br+mt+st;
}
function shortTitle(e){
  // 제목에서 "YYYY M월 고N " 앞부분을 떼고 뒤쪽(학평(서울) 국어 화법과 작문)만
  return String(e.title||'').replace(/^\d{4}\s*\S*\s*고\d\s*/, '');
}

/* ── 로드 ── */
window.xcInit = function(){ if(!_xc.data) xcLoad(); };
window.xcLoad = async function(){
  var box = $('xc-table'); if(box) box.innerHTML = '<div class="empty">불러오는 중...</div>';
  try {
    var d = await rpc('ko_admin_catalog', { p_actor_id:actor() });
    _xc.data = d; _xc.exams = d.exams || []; _xc.branches = d.branches || [];
    var keep = {}; _xc.exams.forEach(function(e){ if(_xc.sel[e.id]) keep[e.id]=true; }); _xc.sel = keep;
    xcFillYears(); xcRender();
    if(_xc.cur){ var c=_xc.exams.find(function(e){ return e.id===_xc.cur.id; }); if(c){ _xc.cur=c; xcRenderHead(); } }
  } catch(e){ if(box) box.innerHTML = '<div class="empty" style="color:#dc2626">불러오기 실패: '+esc(e.message||e)+'</div>'; }
};
function xcFillYears(){
  var sel = $('xc-f-year'); if(!sel) return; var cur = sel.value;
  var ys = {}; _xc.exams.forEach(function(e){ if(e.exam_year) ys[e.exam_year]=1; });
  sel.innerHTML = '<option value="">연도 전체</option>' + Object.keys(ys).sort().reverse().map(function(y){ return '<option value="'+y+'">'+y+'</option>'; }).join('');
  sel.value = cur;
}
window.xcFilter = function(){
  ['subject','grade','year','source','status'].forEach(function(k){ var el=$('xc-f-'+k); if(el) _xc.f[k]=el.value; });
  _xc.f.q = ($('xc-f-q') ? $('xc-f-q').value : '').trim();
  xcRender();
};
window.xcSort = function(k){ if(_xc.sort.k===k) _xc.sort.d = -_xc.sort.d; else { _xc.sort.k=k; _xc.sort.d=1; } xcRender(); };
function visible(){
  var f=_xc.f;
  var rows = _xc.exams.filter(function(e){
    if(f.subject && e.subject!==f.subject) return false;
    if(f.grade && String(e.grade)!==f.grade) return false;
    if(f.year && String(e.exam_year)!==f.year) return false;
    if(f.source && (e.source||'')!==f.source) return false;
    if(f.status && status(e).k!==f.status) return false;
    if(f.q && String(e.title||'').indexOf(f.q)<0 && (e.org||'').indexOf(f.q)<0) return false;
    return true;
  });
  var k=_xc.sort.k, d=_xc.sort.d;
  if(k!=='default'){
    rows.sort(function(a,b){
      var x=a[k], y=b[k];
      if(k==='status'){ x=status(a).t; y=status(b).t; }
      if(x==null && y==null) return 0; if(x==null) return 1; if(y==null) return -1;
      if(typeof x==='number' && typeof y==='number') return (x-y)*d;
      return String(x).localeCompare(String(y))*d;
    });
  }
  return rows;
}
function xcRender(){
  var box = $('xc-table'); if(!box) return;
  var rows = visible();
  var cnt = {all:_xc.exams.length, vis:rows.length, open:0, sched:0, draft:0, closed:0};
  _xc.exams.forEach(function(e){ cnt[status(e).k]++; });
  $('xc-sum').innerHTML = '전체 <b>'+cnt.all+'</b>개 · 공개중 <b style="color:#15803d">'+cnt.open+'</b> · 예약 <b style="color:#1d4ed8">'+cnt.sched+'</b> · 마감 <b style="color:#64748b">'+cnt.closed+'</b> · 미발행 <b style="color:#92400e">'+cnt.draft+'</b>'
    + (cnt.vis!==cnt.all ? ' · 표시 <b>'+cnt.vis+'</b>개' : '');
  var nsel = Object.keys(_xc.sel).length;
  $('xc-selbar').style.display = nsel ? '' : 'none';
  $('xc-selcnt').textContent = nsel;
  if(!rows.length){ box.innerHTML = '<div class="empty">조건에 맞는 시험지가 없습니다</div>'; return; }
  var allChecked = rows.length && rows.every(function(e){ return _xc.sel[e.id]; });
  var th = function(k,label,w){ var arrow = _xc.sort.k===k ? (_xc.sort.d>0?' ▲':' ▼') : ''; return '<th'+(w?' style="width:'+w+'"':'')+' onclick="xcSort(\''+k+'\')" class="xc-th">'+label+arrow+'</th>'; };
  var h = '<table class="xc"><thead><tr>'
    + '<th style="width:28px"><input type="checkbox" '+(allChecked?'checked':'')+' onclick="xcCheckAll(this.checked)"></th>'
    + th('subject','과목','44px') + th('exam_year','연도','50px') + th('exam_month','월','40px') + th('grade','학년','44px')
    + th('source','출처·주관','90px') + th('title','시험지') + th('question_count','문항/만점','74px')
    + th('status','상태','60px') + th('opens_at','공개 시작','96px') + th('closes_at','마감','96px') + '<th>공개범위</th>'
    + th('target_cnt','대상','48px') + th('submit_cnt','응시','64px') + th('avg_score','평균','52px') + th('max_score','최고','48px') + '<th style="width:60px"></th>'
    + '</tr></thead><tbody>';
  h += rows.map(function(e){
    var s = status(e);
    var sub = e.submit_cnt||0, prog = e.in_progress_cnt||0, tgt = e.target_cnt||0;
    var rate = tgt ? Math.round(100*sub/tgt) : 0;
    return '<tr class="'+(_xc.sel[e.id]?'sel':'')+(_xc.cur&&_xc.cur.id===e.id?' cur':'')+'" onclick="xcOpen(\''+e.id+'\')">'
      + '<td onclick="event.stopPropagation()"><input type="checkbox" '+(_xc.sel[e.id]?'checked':'')+' onchange="xcCheck(\''+e.id+'\',this.checked)"></td>'
      + '<td><span class="xc-subj '+e.subject+'">'+(SUBJ[e.subject]||e.subject)+'</span></td>'
      + '<td>'+(e.exam_year||'')+'</td><td>'+(e.exam_month? e.exam_month+'월':'')+'</td><td>'+(e.grade?'고'+e.grade:'')+'</td>'
      + '<td class="l">'+esc(e.source||'')+(e.org?' <span class="hint">'+esc(e.org)+'</span>':'')+'</td>'
      + '<td class="l"><b>'+esc(shortTitle(e))+'</b>'+(e.question_count?'':' <span class="ex-badge bg-warn">문항 없음</span>')+'<div class="hint">'+esc(e.session_date||'')+' · '+e.duration_min+'분</div></td>'
      + '<td>'+e.question_count+' / '+e.total_score+'</td>'
      + '<td><span class="xc-st '+s.k+'">'+s.t+'</span></td>'
      + '<td class="dt">'+(fmtDT(e.opens_at)||'<span class="hint">즉시</span>')+'</td><td class="dt">'+(fmtDT(e.closes_at)||'<span class="hint">없음</span>')+'</td>'
      + '<td class="l hint">'+esc(scopeText(e))+'</td>'
      + '<td>'+tgt+'</td>'
      + '<td><b>'+sub+'</b>'+(tgt?'<span class="hint"> ('+rate+'%)</span>':'')+(prog?'<div class="hint" style="color:#b91c1c">진행 '+prog+'</div>':'')+'</td>'
      + '<td>'+(e.avg_score!=null?e.avg_score:'')+'</td><td>'+(e.max_score!=null?e.max_score:'')+'</td>'
      + '<td onclick="event.stopPropagation()"><button class="btn btn-sm" onclick="xcOpen(\''+e.id+'\')">상세</button></td>'
      + '</tr>';
  }).join('');
  box.innerHTML = h + '</tbody></table>';
}
window.xcCheck = function(id, on){ if(on) _xc.sel[id]=true; else delete _xc.sel[id]; xcRender(); };
window.xcCheckAll = function(on){ visible().forEach(function(e){ if(on) _xc.sel[e.id]=true; else delete _xc.sel[e.id]; }); xcRender(); };
window.xcClearSel = function(){ _xc.sel = {}; xcRender(); };

/* ── 발행 설정 폼(단건·일괄 공용) ── */
function pubForm(e, bulk){
  var brs = _xc.branches.map(function(b){
    var on = e && e.branch_ids && e.branch_ids.indexOf(b.id)>=0;
    return '<label class="xc-chk"><input type="checkbox" class="xc-br" value="'+b.id+'" '+(on?'checked':'')+'> '+esc(b.name)+'</label>';
  }).join('');
  var allBr = !e || !e.branch_ids || !e.branch_ids.length;
  return ''
    + (bulk ? '<div class="hint" style="margin-bottom:8px">체크한 항목만 바뀝니다. 체크하지 않은 항목은 시험지마다 지금 값이 유지됩니다.</div>' : '')
    + '<div class="frow">'+(bulk?'<input type="checkbox" class="xc-ap" data-k="published">':'')+'<label>발행</label>'
    + '<select class="inp" id="xc-p-pub"><option value="true" '+(e&&e.published?'selected':'')+'>발행 (학생에게 보임)</option><option value="false" '+(!e||!e.published?'selected':'')+'>미발행</option></select></div>'
    + '<div class="frow">'+(bulk?'<input type="checkbox" class="xc-ap" data-k="opens_at">':'')+'<label>공개 시작</label>'
    + '<input type="datetime-local" class="inp" id="xc-p-open" value="'+(e?toLocalInput(e.opens_at):'')+'"><button class="btn btn-sm" onclick="document.getElementById(\'xc-p-open\').value=\'\'">비움=즉시</button></div>'
    + '<div class="frow">'+(bulk?'<input type="checkbox" class="xc-ap" data-k="closes_at">':'')+'<label>마감</label>'
    + '<input type="datetime-local" class="inp" id="xc-p-close" value="'+(e?toLocalInput(e.closes_at):'')+'"><button class="btn btn-sm" onclick="document.getElementById(\'xc-p-close\').value=\'\'">비움=없음</button></div>'
    + '<div class="frow">'+(bulk?'<input type="checkbox" class="xc-ap" data-k="duration_min">':'')+'<label>제한시간</label>'
    + '<input type="number" class="inp" id="xc-p-dur" min="1" max="240" value="'+(e?e.duration_min:'')+'" style="max-width:100px"> <span class="hint">분</span></div>'
    + '<div class="frow" style="align-items:flex-start">'+(bulk?'<input type="checkbox" class="xc-ap" data-k="branch_ids">':'')+'<label>공개 분원</label>'
    + '<div style="flex:1"><label class="xc-chk"><input type="checkbox" id="xc-br-all" '+(allBr?'checked':'')+' onchange="xcBrAll(this.checked)"> <b>전 분원</b></label>'
    + '<div class="xc-brs" id="xc-brs" style="'+(allBr?'opacity:.45':'')+'">'+brs+'</div></div></div>'
    + '<div class="frow">'+(bulk?'<input type="checkbox" class="xc-ap" data-k="mentoring_only">':'')+'<label>참여 조건</label>'
    + '<label class="xc-chk" style="white-space:nowrap"><input type="checkbox" id="xc-p-mentor" '+(e&&e.mentoring_only?'checked':'')+'> 멘토링(독서실) 참여 학생만</label>'
    + '<span class="hint">학생 본인 또는 연결된 독서실 계정이 현역이면 참여로 봄</span></div>'
    + (bulk ? '' : '<div class="frow"><label>제목</label><input class="inp" id="xc-p-title" value="'+esc(e.title)+'"></div>')
    + '<div class="hint" style="margin:4px 0 8px">학년·학교급은 시험지 정보(문항 편집 화면)에서 바꿉니다. 대상 = 베티 참여 학생 중 학년이 맞고 공개 분원에 속한 학생(멘토링만 켜면 그중 멘토링 참여자).</div>';
}
window.xcBrAll = function(on){ var g=$('xc-brs'); if(g) g.style.opacity = on ? .45 : 1; if(on) Array.prototype.forEach.call(document.querySelectorAll('.xc-br'), function(c){ c.checked=false; }); };
function readPubForm(bulk){
  var meta = {}, want = function(k){ if(!bulk) return true; var c=document.querySelector('.xc-ap[data-k="'+k+'"]'); return c && c.checked; };
  if(want('published')) meta.published = $('xc-p-pub').value==='true';
  if(want('opens_at')) meta.opens_at = fromLocalInput($('xc-p-open').value);
  if(want('closes_at')) meta.closes_at = fromLocalInput($('xc-p-close').value);
  if(want('duration_min')){ var d=parseInt($('xc-p-dur').value,10); if(!d||d<1||d>240) throw new Error('제한시간은 1~240분'); meta.duration_min=d; }
  if(want('branch_ids')){ meta.branch_ids = $('xc-br-all').checked ? [] : Array.prototype.filter.call(document.querySelectorAll('.xc-br'), function(c){ return c.checked; }).map(function(c){ return c.value; }); if(!$('xc-br-all').checked && !meta.branch_ids.length) throw new Error('공개 분원을 하나 이상 고르거나 전 분원을 켜세요'); }
  if(want('mentoring_only')) meta.mentoring_only = !!$('xc-p-mentor').checked;
  if(!bulk){ var t=$('xc-p-title').value.trim(); if(!t) throw new Error('제목을 입력하세요'); meta.title=t; }
  if(meta.opens_at && meta.closes_at && Date.parse(meta.closes_at) <= Date.parse(meta.opens_at)) throw new Error('마감이 공개 시작보다 빠릅니다');
  return meta;
}
document.addEventListener('change', function(ev){ if(ev.target && ev.target.classList && ev.target.classList.contains('xc-br') && ev.target.checked){ var a=$('xc-br-all'); if(a){ a.checked=false; xcBrAll(false); } } });

/* ── 일괄 ── */
window.xcBulkOpen = function(){
  var ids = Object.keys(_xc.sel); if(!ids.length) return;
  $('xc-bulk-body').innerHTML = pubForm(null, true);
  $('xc-bulk-n').textContent = ids.length;
  $('xc-bulk-list').innerHTML = ids.map(function(id){ var e=_xc.exams.find(function(x){ return x.id===id; }); return e ? '<div>· '+esc(e.title)+'</div>' : ''; }).join('');
  $('xc-bulk-msg').textContent=''; $('xc-bulk-ov').classList.add('open');
};
window.xcBulkClose = function(){ $('xc-bulk-ov').classList.remove('open'); };
window.xcBulkSave = async function(){
  var ids = Object.keys(_xc.sel), m=$('xc-bulk-msg');
  try {
    var meta = readPubForm(true);
    if(!Object.keys(meta).length) throw new Error('바꿀 항목을 체크하세요');
    var r = await rpc('ko_exam_meta_set', { p_actor_id:actor(), p_exam_ids:ids, p_meta:meta });
    xcBulkClose(); await xcLoad();
    xcToast('✓ '+(r.updated||ids.length)+'개 시험지에 적용했습니다');
  } catch(e){ m.textContent = e.message||e; m.className='msg err'; }
};
window.xcBulkDelete = async function(){
  var ids = Object.keys(_xc.sel); if(!ids.length) return;
  var withSubs = ids.filter(function(id){ var e=_xc.exams.find(function(x){ return x.id===id; }); return e && (e.submit_cnt||e.in_progress_cnt); });
  if(!confirm(ids.length+'개 시험지를 삭제합니다.'+(withSubs.length?'\n⚠ 응시 기록이 있는 시험지 '+withSubs.length+'개의 기록도 함께 지워집니다.':'')+'\n계속할까요?')) return;
  if(!confirm('정말 삭제할까요? 되돌릴 수 없습니다.')) return;
  var fail=0;
  for(var i=0;i<ids.length;i++){ try { await rpc('ko_exam_delete', { p_actor_id:actor(), p_exam_id:ids[i] }); } catch(e){ fail++; } }
  _xc.sel={}; await xcLoad(); xcToast('삭제 '+(ids.length-fail)+'개'+(fail?' · 실패 '+fail:''));
};
function xcToast(t){ var el=$('xc-toast'); if(!el) return; el.textContent=t; el.style.display=''; clearTimeout(el._t); el._t=setTimeout(function(){ el.style.display='none'; }, 3500); }

/* ── 상세 모달 ── */
window.xcOpen = async function(id){
  var e = _xc.exams.find(function(x){ return x.id===id; }); if(!e) return;
  _xc.cur = e; _xc.stats = null; _xc.sfilter={branch:'',st:''};
  xcRenderHead(); xcTab(_xc.tab||'pub');
  $('xc-ov').classList.add('open'); xcRender();
};
window.xcClose = function(){ $('xc-ov').classList.remove('open'); _xc.cur=null; xcRender(); };
function xcRenderHead(){
  var e=_xc.cur, s=status(e);
  $('xc-d-title').innerHTML = '<span class="xc-subj '+e.subject+'">'+SUBJ[e.subject]+'</span> '+esc(e.title);
  $('xc-d-sub').innerHTML = '<span class="xc-st '+s.k+'">'+s.t+'</span> · 시험일 '+esc(e.session_date||'')+' · 문항 '+e.question_count+' · 만점 '+e.total_score+' · '+e.duration_min+'분 · 대상 '+(e.target_cnt||0)+'명 · 응시 '+(e.submit_cnt||0)+'명'
    + (e.opens_at ? ' · 공개 '+fmtDT(e.opens_at) : '') + (e.closes_at ? ' · 마감 '+fmtDT(e.closes_at) : '');
}
window.xcTab = function(t){
  _xc.tab = t;
  ['pub','stat'].forEach(function(k){ $('xc-tab-'+k).classList.toggle('on', k===t); $('xc-pane-'+k).style.display = k===t ? '' : 'none'; });
  if(t==='pub'){ $('xc-pane-pub').innerHTML = pubForm(_xc.cur, false) + '<div class="msg" id="xc-p-msg"></div><div class="row"><button class="btn btn-primary" onclick="xcPubSave()">저장</button><button class="btn" onclick="xcGotoEditor()">✏ 문항·정답 편집으로 이동</button><button class="btn btn-danger" onclick="xcDeleteOne()">🗑 삭제</button></div>'; }
  if(t==='stat') xcLoadStats();
};
window.xcPubSave = async function(){
  var m=$('xc-p-msg');
  try {
    var meta = readPubForm(false);
    await rpc('ko_exam_meta_set', { p_actor_id:actor(), p_exam_ids:[_xc.cur.id], p_meta:meta });
    await xcLoad(); m.className='msg'; m.textContent='✓ 저장했습니다';
  } catch(e){ m.className='msg err'; m.textContent = e.message||e; }
};
window.xcDeleteOne = async function(){
  var e=_xc.cur;
  if(!confirm(e.title+' 시험지를 삭제합니다.\n응시 기록 '+(e.submit_cnt||0)+'건도 함께 지워집니다. 계속할까요?')) return;
  try { await rpc('ko_exam_delete', { p_actor_id:actor(), p_exam_id:e.id }); xcClose(); await xcLoad(); } catch(err){ alert('삭제 실패: '+(err.message||err)); }
};
window.xcGotoEditor = async function(){
  var e=_xc.cur; if(!e) return; xcClose();
  if(e.subject==='english'){ koSubj('e'); $('ea-date').value = e.session_date; await eaLoadExams(); await eaOpenExam(e.id); }
  else { koSubj('k'); $('ka-date').value = e.session_date; await kaLoadExams(); await kaOpenExam(e.id); }
  window.scrollTo({ top:0, behavior:'smooth' });
};

/* ── 응시 현황·결과 ── */
window.xcLoadStats = async function(){
  var box=$('xc-pane-stat'); box.innerHTML='<div class="empty">불러오는 중...</div>';
  try { _xc.stats = await rpc('ko_admin_exam_stats', { p_actor_id:actor(), p_exam_id:_xc.cur.id }); if(!_xc.stats.ok) throw new Error(_xc.stats.reason||'조회 실패'); xcRenderStats(); }
  catch(e){ box.innerHTML='<div class="empty" style="color:#dc2626">'+esc(e.message||e)+'</div>'; }
};
window.xcSFilter = function(){ _xc.sfilter.branch=$('xc-s-br').value; _xc.sfilter.st=$('xc-s-st').value; xcRenderStats(); };
function xcRenderStats(){
  var st=_xc.stats, e=_xc.cur, box=$('xc-pane-stat');
  var all = st.students||[], tg = all.filter(function(s){ return s.is_target; });
  var sub = all.filter(function(s){ return s.submitted_at; }), prog = all.filter(function(s){ return s.started_at && !s.submitted_at; });
  var notyet = tg.filter(function(s){ return !s.started_at; });
  var scores = sub.map(function(s){ return Number(s.score); }).filter(function(x){ return !isNaN(x); });
  var avg = scores.length ? (scores.reduce(function(a,b){ return a+b; },0)/scores.length).toFixed(1) : '-';
  var mx = scores.length ? Math.max.apply(null,scores) : '-', mn = scores.length ? Math.min.apply(null,scores) : '-';
  var brs = {}; all.forEach(function(s){ if(s.branch) brs[s.branch]=1; });
  var h = '<div class="xc-kpis">'
    + '<div><b>'+tg.length+'</b><span>대상</span></div><div><b style="color:#15803d">'+sub.length+'</b><span>응시 완료'+(tg.length?' ('+Math.round(100*sub.length/tg.length)+'%)':'')+'</span></div>'
    + '<div><b style="color:#b91c1c">'+prog.length+'</b><span>진행 중</span></div><div><b style="color:#92400e">'+notyet.length+'</b><span>미응시</span></div>'
    + '<div><b>'+avg+'</b><span>평균 / '+e.total_score+'</span></div><div><b>'+mx+'</b><span>최고</span></div><div><b>'+mn+'</b><span>최저</span></div></div>';
  // 점수 분포
  if(scores.length){
    var step = e.total_score>=90 ? 10 : 10, buckets = [], maxB=0;
    for(var b=0;b<=e.total_score;b+=step){ var c=scores.filter(function(x){ return x>=b && (x<b+step || (b+step>e.total_score && x<=e.total_score)); }).length; buckets.push([b,c]); if(c>maxB) maxB=c; }
    h += '<div class="xc-dist">'+buckets.map(function(bc){ return '<div class="bar" title="'+bc[0]+'~'+(bc[0]+step-1)+'점 '+bc[1]+'명"><div style="height:'+(maxB?Math.round(100*bc[1]/maxB):0)+'%"></div><span>'+bc[0]+'</span><em>'+(bc[1]||'')+'</em></div>'; }).join('')+'</div>';
  }
  // 분원별 요약
  var byBr = {}; tg.forEach(function(s){ var k=s.branch||'(없음)'; byBr[k]=byBr[k]||{t:0,s:0,sum:0}; byBr[k].t++; if(s.submitted_at){ byBr[k].s++; byBr[k].sum+=Number(s.score)||0; } });
  h += '<table class="xc mini"><thead><tr><th>분원</th><th>대상</th><th>응시</th><th>응시율</th><th>평균</th></tr></thead><tbody>'
    + Object.keys(byBr).sort().map(function(k){ var v=byBr[k]; return '<tr><td class="l">'+esc(k)+'</td><td>'+v.t+'</td><td>'+v.s+'</td><td>'+(v.t?Math.round(100*v.s/v.t):0)+'%</td><td>'+(v.s?(v.sum/v.s).toFixed(1):'-')+'</td></tr>'; }).join('')
    + '</tbody></table>';
  // 문항별 정답률
  var pq = st.per_q||[];
  if(pq.length){
    h += '<div class="card-t" style="margin-top:14px">문항별 정답률 <span class="hint">(응시 '+sub.length+'명 · 50% 미만 빨강)</span></div><div class="xc-pq">'
      + pq.map(function(q){ var r=q.rate==null?null:Number(q.rate); var cls = r==null?'':(r<50?'bad':(r<70?'mid':'')); var ch = q.choices||{}; var tip = Object.keys(ch).sort().map(function(k){ return k+'번 '+ch[k]+'명'; }).join(', ');
          return '<div class="q '+cls+'" title="정답 '+esc(q.answer||'')+' · '+esc(tip)+'"><b>'+q.no+'</b><span>'+(r==null?'-':r+'%')+'</span><em>'+q.points+'점·답'+esc(q.answer||'')+'</em></div>'; }).join('')
      + '</div>';
  }
  // 학생 표
  var fb=_xc.sfilter.branch, fs=_xc.sfilter.st;
  var rows = all.filter(function(s){ if(fb && (s.branch||'')!==fb) return false; var k = s.submitted_at?'sub':(s.started_at?'prog':'none'); if(fs && k!==fs) return false; return true; });
  h += '<div class="row" style="margin:14px 0 6px"><b>학생 명단</b> <select class="inp" id="xc-s-br" onchange="xcSFilter()"><option value="">분원 전체</option>'+Object.keys(brs).sort().map(function(b){ return '<option '+(fb===b?'selected':'')+'>'+esc(b)+'</option>'; }).join('')+'</select>'
    + '<select class="inp" id="xc-s-st" onchange="xcSFilter()"><option value="">상태 전체</option><option value="sub" '+(fs==='sub'?'selected':'')+'>응시 완료</option><option value="prog" '+(fs==='prog'?'selected':'')+'>진행 중</option><option value="none" '+(fs==='none'?'selected':'')+'>미응시</option></select>'
    + '<span class="hint">'+rows.length+'명</span><button class="btn btn-sm" onclick="xcCsv()">⬇ CSV</button><button class="btn btn-sm" onclick="xcLoadStats()">🔄</button></div>';
  h += '<div class="xc-wrap"><table class="xc"><thead><tr><th>이름</th><th>분원</th><th>학교</th><th>학년</th><th>상태</th><th>점수</th><th>맞은 문항</th><th>제출 시각</th><th>이탈</th><th></th></tr></thead><tbody>'
    + rows.map(function(s){
        var stt = s.submitted_at ? '<span class="xc-st open">'+(s.auto_submitted?'자동 제출':'제출')+'</span>' : s.started_at ? '<span class="xc-st closed" style="background:#fee2e2;color:#b91c1c">응시 중</span>' : '<span class="xc-st draft">미응시</span>';
        return '<tr'+(s.is_target?'':' style="opacity:.6"')+'><td class="l"><b>'+esc(s.name)+'</b>'+(s.is_target?'':' <span class="hint">(대상 아님)</span>')+'</td><td>'+esc(s.branch||'')+'</td><td class="l">'+esc(s.school||'')+'</td><td>'+esc(s.grade||'')+'</td><td>'+stt+'</td>'
          + '<td><b>'+(s.score!=null?s.score:'')+'</b></td><td>'+(s.correct_count!=null?s.correct_count:'')+'</td><td class="dt">'+fmtDT(s.submitted_at)+'</td><td>'+(s.away_count||0)+'</td>'
          + '<td>'+(s.started_at?'<button class="btn btn-sm btn-danger" onclick="xcReset(\''+s.student_id+'\',\''+esc(s.name).replace(/'/g,"\\'")+'\')">초기화</button>':'')+'</td></tr>';
      }).join('') + '</tbody></table></div>';
  box.innerHTML = h;
}
window.xcReset = async function(sid, name){
  var reason = prompt(name+' 학생의 응시를 초기화합니다.\n사유를 입력하세요 (기록에 남습니다)'); if(reason===null) return;
  try { var r = await rpc('ko_sub_reset', { p_actor_id:actor(), p_exam_id:_xc.cur.id, p_student_id:sid, p_reason:reason }); if(!r||r.ok===false){ alert('초기화할 응시 기록이 없습니다.'); return; } await xcLoadStats(); await xcLoad(); }
  catch(e){ alert('초기화 실패: '+(e.message||e)); }
};
window.xcCsv = function(){
  var st=_xc.stats, e=_xc.cur; if(!st) return;
  var rows=[['이름','분원','학교','학년','대상','상태','점수','맞은 문항','제출 시각','이탈']];
  (st.students||[]).forEach(function(s){ rows.push([s.name,s.branch||'',s.school||'',s.grade||'',s.is_target?'O':'X',s.submitted_at?(s.auto_submitted?'자동 제출':'제출'):(s.started_at?'응시 중':'미응시'),s.score!=null?s.score:'',s.correct_count!=null?s.correct_count:'',fmtDT(s.submitted_at),s.away_count||0]); });
  rows.push([]); rows.push(['문항','배점','정답','응시','정답수','정답률']);
  (st.per_q||[]).forEach(function(q){ rows.push([q.no,q.points,q.answer||'',q.n,q.correct,q.rate!=null?q.rate+'%':'']); });
  var csv = '\ufeff'+rows.map(function(r){ return r.map(function(v){ v=String(v==null?'':v); return /[",\n]/.test(v)?'"'+v.replace(/"/g,'""')+'"':v; }).join(','); }).join('\r\n');
  var a=document.createElement('a'); a.href=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'})); a.download=(e.title||'시험지')+'_응시현황.csv'; a.click(); setTimeout(function(){ URL.revokeObjectURL(a.href); },2000);
};
})();
