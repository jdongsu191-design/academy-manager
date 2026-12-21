/* 청라관 스케줄 조사 — 공통 규칙 (schedule.html 학생 입력 · cheongna.html 관리자 수정/반영 이 같이 쓴다)
   하루 답안 o = { off, in, out, out_auto, lunch:[a,b], lunch_home, acad:[{from,to,subject, back(true|false|undefined), back_at}] }
   · 점심 상한 LUNCH_MAX(분), 집 식사 체크면 LUNCH_MAX_HOME (숫자는 화면에 안 보인다)
   · 등원 뒤 타학원은 복귀/미복귀 중 하나를 꼭 고른다. 복귀면 복귀 시간(타학원 끝 이후)부터 다시 공부, 미복귀면 그 타학원 시작이 곧 하원
   · 등원 전 타학원(끝 ≤ 등원)은 참고만
   · 공부 구간 = 등원~하원 − 점심 − 타학원(복귀까지), 최대 MAX_SLOTS 개 */
window.CRS = (function(){
  var LUNCH_MAX = 60, LUNCH_MAX_HOME = 90, MAX_SLOTS = 4;
  function isHM(t){ return /^([01]\d|2[0-3]):[0-5]\d$/.test(t || ''); }
  function m(t){ var p = String(t).split(':'); return (+p[0]) * 60 + (+p[1]); }
  function hm(x){ return String(Math.floor(x / 60)).padStart(2, '0') + ':' + String(x % 60).padStart(2, '0'); }
  /* 입력 중 자동 콜론: "1630" → "16:30". 자릿수 4개까지 */
  function typing(raw){ var d = String(raw || '').replace(/\D/g, '').slice(0, 4); return d.length === 4 ? d.slice(0, 2) + ':' + d.slice(2) : d; }   /* 4자리가 되면 콜론, 3자리(930)는 떠날 때 09:30 으로 */
  /* 칸을 떠날 때 정리: "930" → "09:30", "9:5" → "09:05", 못 알아보면 그대로 */
  function normalize(raw){
    var s = String(raw || '').trim(); if (!s) return '';
    if (isHM(s)) return s;
    var mm = s.match(/^(\d{1,2}):(\d{1,2})$/); if (mm) { var r = String(mm[1]).padStart(2, '0') + ':' + String(mm[2]).padStart(2, '0'); if (isHM(r)) return r; }
    var d = s.replace(/\D/g, '');
    if (d.length === 3) d = '0' + d;
    if (d.length === 4) { var r2 = d.slice(0, 2) + ':' + d.slice(2); return isHM(r2) ? r2 : s; }
    if (d.length === 1 || d.length === 2) { var r3 = d.padStart(2, '0') + ':00'; return isHM(r3) ? r3 : s; }
    return s;
  }
  /* 복귀 안 하는 첫 타학원(등원 뒤) — 하원이 여기서 정해진다 */
  function noReturn(o){
    if (!o || o.off || !isHM(o['in'])) return null;
    var ti = m(o['in']);
    var list = (o.acad || []).filter(function(x){ return isHM(x.from) && m(x.from) > ti && x.back === false; });
    list.sort(function(p, q){ return m(p.from) - m(q.from); });
    return list[0] || null;
  }
  function effOut(o){ var nr = noReturn(o); return nr ? nr.from : (o ? o.out : ''); }
  /* 오류 문구 또는 null */
  function check(o){
    if (!o || o.off) return null;
    if (!o['in']) return '등원 시간을 넣어 주세요.';
    if (!isHM(o['in'])) return '등원 시간을 16:00 처럼 넣어 주세요.';
    var acad = (o.acad || []).slice();
    for (var i0 = 0; i0 < acad.length; i0++) {
      var x0 = acad[i0], nm0 = '타학원' + (acad.length > 1 ? ' ' + (i0 + 1) : '') + (x0.subject ? '(' + x0.subject + ')' : '');
      if (!x0.from || !x0.to) return nm0 + ': 시작·끝 시간을 넣어 주세요.';
      if (!isHM(x0.from) || !isHM(x0.to)) return nm0 + ': 시간을 19:30 처럼 넣어 주세요.';
      if (!x0.subject) return nm0 + ': 과목을 적어 주세요.';
      if (m(x0.to) <= m(x0.from)) return nm0 + ': 끝이 시작보다 빠릅니다.';
      if (x0.back_at && !isHM(x0.back_at)) return nm0 + ': 복귀 시간을 21:20 처럼 넣어 주세요.';
    }
    var ti0 = m(o['in']);
    for (var i1 = 0; i1 < acad.length; i1++) { var x1 = acad[i1]; if (m(x1.from) > ti0 && m(x1.to) > ti0 && x1.back !== true && x1.back !== false) return '타학원(' + x1.subject + '): 베스티안 복귀 여부를 골라 주세요.'; }   /* 하원 검사보다 먼저 */
    var nr = noReturn(o), outT = effOut(o);
    if (!outT) return '하원 시간을 넣어 주세요.';
    if (!isHM(outT)) return '하원 시간을 22:00 처럼 넣어 주세요.';
    var ti = m(o['in']), to = m(outT);
    if (to <= ti) return nr ? '타학원 시작이 등원보다 빨라요.' : '하원이 등원보다 빠릅니다.';
    var blocks = [];
    if (o.lunch) {
      if (!o.lunch[0] || !o.lunch[1]) return '점심 시작·끝을 모두 넣거나 둘 다 비워 주세요.';
      if (!isHM(o.lunch[0]) || !isHM(o.lunch[1])) return '점심 시간을 18:00 처럼 넣어 주세요.';
      var la = m(o.lunch[0]), lb = m(o.lunch[1]);
      if (lb <= la) return '점심: 끝이 시작보다 빠릅니다.';
      if (lb - la > (o.lunch_home ? LUNCH_MAX_HOME : LUNCH_MAX)) return o.lunch_home ? '점심 시간이 너무 깁니다.' : '점심은 최대 1시간까지 넣을 수 있어요.';
      blocks.push({ a: la, b: lb, n: '점심' });
    }
    acad.sort(function(p, q){ return m(p.from) - m(q.from); });
    for (var i = 0; i < acad.length; i++) {
      var x = acad[i], nm = '타학원' + (acad.length > 1 ? ' ' + (i + 1) : '') + '(' + x.subject + ')';
      var fa = m(x.from), fb = m(x.to);
      if (fb <= ti) continue;                                   /* 등원 전 타학원 */
      if (fa <= ti) return nm + ': 등원 시간과 겹칩니다. 타학원이 끝난 뒤 시간을 등원으로 넣어 주세요.';
      if (nr && x !== nr && fa >= m(nr.from)) return nm + ': 복귀하지 않는 타학원(' + nr.subject + ') 뒤에는 더 넣을 수 없어요.';
      if (x.back !== true && x.back !== false) return nm + ': 베스티안 복귀 여부를 골라 주세요.';
      if (x.back === false) continue;                           /* 하원 = 시작 (effOut 에서 처리) */
      if (!x.back_at) return nm + ': 복귀 시간을 넣어 주세요.';
      var bk = m(x.back_at);
      if (bk < fb) return nm + ': 복귀 시간이 타학원 끝보다 빠릅니다.';
      if (bk > to) return nm + ': 복귀 시간이 하원보다 늦습니다.';
      blocks.push({ a: fa, b: bk, n: nm });
    }
    for (var j = 0; j < blocks.length; j++) { var bl = blocks[j]; if (bl.a < ti || bl.b > to) return bl.n + ': 등원~하원 사이여야 합니다.'; }
    blocks.sort(function(p, q){ return p.a - q.a; });
    for (var k = 1; k < blocks.length; k++) if (blocks[k].a < blocks[k - 1].b) return blocks[k - 1].n + '와(과) ' + blocks[k].n + ' 시간이 겹칩니다.';
    return null;
  }
  /* 공부 구간 [[HH:MM,HH:MM],...] */
  function slots(o){
    if (!o || o.off || !isHM(o['in'])) return [];
    var outT = effOut(o); if (!isHM(outT)) return [];
    var ti = m(o['in']), to = m(outT), blocks = [];
    if (o.lunch && isHM(o.lunch[0]) && isHM(o.lunch[1])) blocks.push([m(o.lunch[0]), m(o.lunch[1])]);
    (o.acad || []).forEach(function(x){
      if (!isHM(x.from) || !isHM(x.to)) return; var fa = m(x.from), fb = m(x.to);
      if (fb <= ti || fa >= to) return;
      blocks.push([fa, (x.back && isHM(x.back_at)) ? Math.max(fb, m(x.back_at)) : fb]);
    });
    blocks.sort(function(p, q){ return p[0] - q[0]; });
    var out = [], cur = ti;
    blocks.forEach(function(b){ if (b[0] > cur) out.push([cur, b[0]]); if (b[1] > cur) cur = b[1]; });
    if (to > cur) out.push([cur, to]);
    return out.slice(0, MAX_SLOTS).map(function(x){ return [hm(x[0]), hm(x[1])]; });
  }
  /* ---- 12시간 입력(오전/오후 토글) ↔ 24시간 저장 ----
     typing12: 입력 중 콜론(930→9:30, 1030→10:30). split12: 친 글자를 {h,mm} 로. from12(raw, ap): 24시간 HH:MM (13~23시를 치면 ap 무시하고 그대로).
     to12(HH:MM): {text:'9:30', ap:'am'|'pm'} */
  function typing12(raw){ var d = String(raw || '').replace(/\D/g, '').slice(0, 4); return d.length === 3 ? d[0] + ':' + d.slice(1) : (d.length === 4 ? d.slice(0, 2) + ':' + d.slice(2) : d); }
  function split12(raw){
    var t = String(raw || '').trim(); if (!t) return null; var h, mm;
    if (t.indexOf(':') !== -1) { var p = t.split(':'); if (!/^\d{1,2}$/.test(p[0]) || !/^\d{1,2}$/.test(p[1] || '0')) return { bad: true }; h = +p[0]; mm = +((p[1] || '0').length === 1 ? (p[1] || '0') + '0' : p[1]); }
    else { var d = t.replace(/\D/g, ''); if (!d || d !== t) return { bad: true }; if (d.length <= 2) { h = +d; mm = 0; } else if (d.length === 3) { h = +d[0]; mm = +d.slice(1); } else if (d.length === 4) { h = +d.slice(0, 2); mm = +d.slice(2); } else return { bad: true }; }
    if (h > 23 || mm > 59) return { bad: true };
    return { h: h, mm: mm };
  }
  function from12(raw, ap){
    var sp = split12(raw); if (!sp || sp.bad) return '';
    var h = sp.h;
    if (h >= 13) { /* 24시간으로 친 것 */ }
    else if (h === 12) h = (ap === 'am') ? 0 : 12;
    else if (h === 0) h = 0;
    else if (ap === 'pm') h += 12;
    return hm(h * 60 + sp.mm);
  }
  function to12(v){
    if (!isHM(v)) return { text: '', ap: 'pm' };
    var h = +v.slice(0, 2), ap = h >= 12 ? 'pm' : 'am', h12 = h % 12; if (h12 === 0) h12 = 12;
    return { text: h12 + ':' + v.slice(3, 5), ap: ap };
  }
  function minutes(o){ var t = 0; slots(o).forEach(function(x){ t += m(x[1]) - m(x[0]); }); return t; }
  /* 제출 직전 정리: 미복귀면 out 을 타학원 시작으로 채우고 out_auto 표시 */
  function finalize(o){
    if (!o || o.off) return o;
    var nr = noReturn(o);
    if (nr) { o.out = nr.from; o.out_auto = true; } else delete o.out_auto;
    return o;
  }
  /* 한 줄 요약(관리자 표·학생 확인용). esc 는 호출 쪽 이스케이프 함수 */
  function acadText(x, esc){ return esc(x.subject) + ' ' + esc(x.from) + '~' + esc(x.to) + (x.back === true ? ' → 복귀 ' + esc(x.back_at) : (x.back === false ? ' → 미복귀(하원)' : '')); }
  return { LUNCH_MAX: LUNCH_MAX, LUNCH_MAX_HOME: LUNCH_MAX_HOME, MAX_SLOTS: MAX_SLOTS, isHM: isHM, m: m, hm: hm, typing: typing, normalize: normalize, typing12: typing12, split12: split12, from12: from12, to12: to12,
           noReturn: noReturn, effOut: effOut, check: check, slots: slots, minutes: minutes, finalize: finalize, acadText: acadText };
})();
