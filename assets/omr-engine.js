/* 베티 OMR 사진 인식 엔진 (의존성 없음, 브라우저 canvas 만 사용)
   흐름: 사진 → 회색조 축소 → 기준 마크(검정-흰-검정 정사각형) 4개 찾기 → 방향 판정(오른쪽 위만 중심점 없음)
        → 호모그래피(mm→px) → 칸마다 채움률 측정(종이 흰색·마크 검정으로 정규화) → 문항별 판정
   양식 정의는 assets/omr-forms.json (칸 중심 mm 좌표). 결과는 window.OmrEngine.analyze(img, form, opts)
   v6: form.code(코드번호 자리 1~8 → ⓪~⑨ 칸)가 있으면 결과 .code {value,digits,status} 를 더하고, quality.fitScore 로 양식 자동 판별을 돕는다
   v8 (2026-12-28): 전화번호 식별 양식 — form.phone(자리 1~8 → ⓪~⑨, 코드번호와 같은 모양)은 같은 경로로 읽어 결과 .phone 에,
       form.branch([{v:'G'|'C'|'H'|'R',x,y}] 분원 4택1)는 객관식 한 줄처럼 판정해 .branch {value,status,marks} 에 넣는다. 기존 양식 결과는 그대로
   v7.2: 스캔 전용 — 표식 해 여러 개(4점·3점·2점)를 모두 맞춰 보고 보조 표식·칸 오차로 고름(warnings 'alt')
   v7.1: 복원 쪽은 정방향·180° 둘 다 재 보고 칸 오차 작은 쪽(warnings 'flip')
   v7: opts.allow3 (스캔 PDF 전용) — 귀퉁이 표식이 3개만 온전하면(한 개가 종이 끝에서 잘리거나 없음) 평행사변형으로 네 번째를 복원한다.
       스캔은 원근 왜곡이 없어 3점이면 충분. 사진 경로(bety-omr)는 옵션을 주지 않으므로 종전과 같다. 복원하면 quality.warnings 에 code 'fid3' */
(function(){
  'use strict';

  /* ── 기본 영상 처리 ─────────────────────────────────────── */
  function toGray(src, maxSide){
    var w = src.naturalWidth || src.videoWidth || src.width, h = src.naturalHeight || src.videoHeight || src.height;
    var k = Math.min(1, maxSide / Math.max(w, h)), W = Math.round(w * k), Hh = Math.round(h * k);
    var c = document.createElement('canvas'); c.width = W; c.height = Hh;
    var ctx = c.getContext('2d', { willReadFrequently: true }); ctx.drawImage(src, 0, 0, W, Hh);
    var d = ctx.getImageData(0, 0, W, Hh).data, g = new Uint8ClampedArray(W * Hh);
    for(var i = 0, j = 0; i < d.length; i += 4, j++) g[j] = (d[i] * 299 + d[i+1] * 587 + d[i+2] * 114) / 1000;
    return { g: g, w: W, h: Hh, scale: k, canvas: c };
  }
  function integral(g, w, h){
    var S = new Float64Array((w + 1) * (h + 1));
    for(var y = 1; y <= h; y++){ var row = 0; for(var x = 1; x <= w; x++){ row += g[(y-1)*w + (x-1)]; S[y*(w+1) + x] = S[(y-1)*(w+1) + x] + row; } }
    return S;
  }
  function boxMean(S, w, x0, y0, x1, y1){   /* [x0,x1) × [y0,y1) 평균 */
    var W = w + 1; return (S[y1*W + x1] - S[y0*W + x1] - S[y1*W + x0] + S[y0*W + x0]) / ((x1 - x0) * (y1 - y0));
  }
  /* 국소 적응 이진화: 주변 평균보다 t 만큼 어두우면 1 */
  function adaptiveBinary(g, w, h, block, t){
    var S = integral(g, w, h), b = new Uint8Array(w * h), r = block >> 1;
    for(var y = 0; y < h; y++){
      var y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1);
      for(var x = 0; x < w; x++){
        var x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1);
        if(g[y*w + x] < boxMean(S, w, x0, y0, x1, y1) - t) b[y*w + x] = 1;
      }
    }
    return b;
  }
  /* 연결 성분(4방향) — 상자·면적·중심 */
  function components(b, w, h, minA, maxA){
    var lab = new Int32Array(w * h), out = [], stack = new Int32Array(w * h), n = 0;
    for(var i = 0; i < w * h; i++){
      if(!b[i] || lab[i]) continue;
      n++; var sp = 0; stack[sp++] = i; lab[i] = n;
      var area = 0, sx = 0, sy = 0, x0 = w, x1 = 0, y0 = h, y1 = 0;
      while(sp){
        var p = stack[--sp], px = p % w, py = (p - px) / w;
        area++; sx += px; sy += py; if(px < x0) x0 = px; if(px > x1) x1 = px; if(py < y0) y0 = py; if(py > y1) y1 = py;
        if(px > 0 && b[p-1] && !lab[p-1]){ lab[p-1] = n; stack[sp++] = p-1; }
        if(px < w-1 && b[p+1] && !lab[p+1]){ lab[p+1] = n; stack[sp++] = p+1; }
        if(py > 0 && b[p-w] && !lab[p-w]){ lab[p-w] = n; stack[sp++] = p-w; }
        if(py < h-1 && b[p+w] && !lab[p+w]){ lab[p+w] = n; stack[sp++] = p+w; }
        if(area > maxA) break;
      }
      if(area >= minA && area <= maxA) out.push({ area: area, cx: sx / area, cy: sy / area, x0: x0, y0: y0, x1: x1, y1: y1, w: x1 - x0 + 1, h: y1 - y0 + 1 });
    }
    return out;
  }

  /* ── 기준 마크 찾기 ────────────────────────────────────────
     바깥 검정 테두리(두께 25%) 안에 흰 정사각형(50%), 그 안에 검정 점(20%, 오른쪽 위만 없음) */
  function findFiducials(gray, opts){
    opts = opts || {};
    var g = gray.g, w = gray.w, h = gray.h, S = integral(g, w, h);
    var est = Math.max(w, h) * (7 / 297);                     /* 마크 한 변(px) 어림 — 종이가 화면을 거의 채울 때 */
    /* 패턴 점수: 바깥 테두리(검정) 대비 안쪽 사각형(흰) — 적분영상 상자 평균만 써서 끊긴 테두리·흐림에도 강하다 */
    function box(cx, cy, half){ var x0 = Math.max(0, Math.round(cx - half)), y0 = Math.max(0, Math.round(cy - half)), x1 = Math.min(w, Math.round(cx + half)), y1 = Math.min(h, Math.round(cy + half)); if(x1 - x0 < 1 || y1 - y0 < 1) return null; return { m: boxMean(S, w, x0, y0, x1, y1), a: (x1 - x0) * (y1 - y0) }; }
    function score(cx, cy, sz){
      var O = box(cx, cy, sz * 0.5), I = box(cx, cy, sz * 0.25), D = box(cx, cy, sz * 0.09), A = box(cx, cy, sz * 0.8); if(!O || !I || !D || !A) return null;
      var outer = (O.m * O.a - I.m * I.a) / Math.max(1, O.a - I.a);        /* 테두리 띠 */
      var inner = (I.m * I.a - D.m * D.a) / Math.max(1, I.a - D.a);        /* 흰 띠 */
      var paper = (A.m * A.a - O.m * O.a) / Math.max(1, A.a - O.a);        /* 둘레 종이 */
      /* 흰 띠가 테두리보다 밝고, 테두리가 둘레 종이보다 어두울수록 높은 점수 */
      var c1 = (inner - outer) / Math.max(1, inner), c2 = (paper - outer) / Math.max(1, paper);
      return { outer: outer, inner: inner, dot: D.m, paper: paper, s: 100 * (c1 + 0.5 * c2) - 30 * Math.abs(inner - paper) / Math.max(1, paper) };
    }
    /* 귀퉁이 영역마다 자리·크기를 훑어 마크다운 후보를 여럿(국소 최대) 모은 뒤, 넷의 기하(크기·비율·볼록)가 맞는 조합을 고른다 */
    var regions = [[0, 0, w * 0.45, h * 0.45], [w * 0.55, 0, w, h * 0.45], [0, h * 0.55, w * 0.45, h], [w * 0.55, h * 0.55, w, h]];
    var scales = [0.5, 0.65, 0.8, 1.0, 1.2, 1.45, 1.75].map(function(f){ return est * f; });
    function refine(c, step){
      var b2 = c, sz0 = c.size;
      [0.85, 0.92, 1, 1.08, 1.16].forEach(function(f){ var sz = sz0 * f;
        for(var y = c.cy - step; y <= c.cy + step; y++) for(var x = c.cx - step; x <= c.cx + step; x++){ var sc = score(x, y, sz); if(sc && sc.s > b2.s){ b2 = sc; b2.cx = x; b2.cy = y; b2.size = sz; } } });
      b2.hasDot = b2.dot < (b2.inner + b2.outer) / 2;
      b2.valid = (b2.inner - b2.outer > Math.max(35, b2.inner * 0.3)) && (b2.paper - b2.outer > Math.max(25, b2.paper * 0.25));
      return b2;
    }
    var lists = regions.map(function(R){
      var step = Math.max(2, Math.round(est / 6)), grid = [];
      for(var y = R[1] + est * 0.3; y < R[3] - est * 0.3; y += step) for(var x = R[0] + est * 0.3; x < R[2] - est * 0.3; x += step){
        var best = null;
        for(var si = 0; si < scales.length; si++){ var sc = score(x, y, scales[si]); if(sc && (!best || sc.s > best.s)){ best = sc; best.cx = x; best.cy = y; best.size = scales[si]; } }
        if(best && best.s > 45) grid.push(best);
      }
      grid.sort(function(p, q){ return q.s - p.s; });
      var top = [];
      for(var i = 0; i < grid.length && top.length < 6; i++){ var c = grid[i]; if(top.some(function(t){ return Math.hypot(t.cx - c.cx, t.cy - c.cy) < Math.max(t.size, c.size) * 1.5; })) continue; top.push(refine(c, step)); }
      return top.filter(function(t){ return t.valid; });
    });
    /* 조합 고르기: 크기 비슷, 볼록, 가로/세로 비율이 답안지(≈1.45)에 가깝고, 마주보는 변 길이 비슷 */
    function quadScore(tl, tr, bl, br){
      var sz = [tl.size, tr.size, bl.size, br.size], smin = Math.min.apply(null, sz), smax = Math.max.apply(null, sz); if(smax > smin * 1.3) return null;
      var top = Math.hypot(tr.cx - tl.cx, tr.cy - tl.cy), bot = Math.hypot(br.cx - bl.cx, br.cy - bl.cy), lef = Math.hypot(bl.cx - tl.cx, bl.cy - tl.cy), rig = Math.hypot(br.cx - tr.cx, br.cy - tr.cy);
      if(top / bot > 1.35 || bot / top > 1.35 || lef / rig > 1.35 || rig / lef > 1.35) return null;
      var aspect = (top + bot) / (lef + rig); if(aspect < 1.1 || aspect > 1.9) return null;
      /* 볼록성: 시계 방향 외적 부호 일치 */
      var pts = [tl, tr, br, bl], sgn = 0;
      for(var i = 0; i < 4; i++){ var p = pts[i], q2 = pts[(i+1)%4], r = pts[(i+2)%4]; var cr = (q2.cx - p.cx) * (r.cy - q2.cy) - (q2.cy - p.cy) * (r.cx - q2.cx); if(!sgn) sgn = cr > 0 ? 1 : -1; else if((cr > 0 ? 1 : -1) !== sgn) return null; }
      /* 마크 크기와 변 길이의 비(7mm : 282mm)도 맞아야 */
      var expTop = ((tl.size + tr.size) / 2) * (282 / 7); if(top / expTop > 1.45 || expTop / top > 1.45) return null;   /* 렌즈 왜곡으로 귀퉁이 마크가 작아 보일 수 있어 여유 */
      return tl.s + tr.s + bl.s + br.s - (smax / smin - 1) * 80 - Math.abs(top / expTop - 1) * 40;
    }
    /* 네 마크 → 방향 정리. 점이 없는 마크가 '오른쪽 위'. 중심 기준 각도로 시계 방향 정렬.
       synthetic(복원 마크)은 점 측정이 없으니, 실제 마크 중에 '점 없음'이 분명한 것이 있으면 그것을, 없으면 복원 마크를 오른쪽 위로 본다 */
    function orient(pick4, from3){
      var pick = pick4.slice();
      var mx = pick.reduce(function(a, c){ return a + c.cx; }, 0) / 4, my = pick.reduce(function(a, c){ return a + c.cy; }, 0) / 4;
      pick.sort(function(a, b){ return Math.atan2(a.cy - my, a.cx - mx) - Math.atan2(b.cy - my, b.cx - mx); });
      var cs = pick.map(function(c, i){ return { i: i, c: c.synthetic ? -1 : (c.dot - c.outer) / Math.max(1, c.inner - c.outer) }; }).sort(function(a, b){ return b.c - a.c; });
      var noDot = cs[0].i;
      if(from3 && cs[0].c < 0.5){
        var nSyn = pick.filter(function(c){ return c.synthetic; }).length;
        if(nSyn === 1){ for(var i = 0; i < 4; i++) if(pick[i].synthetic) noDot = i; }
        else {
          /* 복원 2개(2점 복원): 실제 마크 둘 다 점이 있으면 실제 쌍은 (BL,BR: 긴 변) 또는 (BL,TL: 짧은 변).
             시계 방향 TR→BR→BL→TL 이므로 긴 변이면 TR = 첫 실제 마크 바로 앞 복원, 짧은 변이면 TR = 마지막 실제 마크 바로 뒤 복원 */
          var firstReal = -1; for(var i2 = 0; i2 < 4; i2++){ if(!pick[i2].synthetic && pick[(i2 + 3) % 4].synthetic){ firstReal = i2; break; } }
          if(firstReal >= 0){ var lastReal = (firstReal + 1) % 4; var R0 = pick[firstReal], R1 = pick[lastReal]; var longSide = Math.abs(R1.cx - R0.cx) > Math.abs(R1.cy - R0.cy);
            noDot = longSide ? (firstReal + 3) % 4 : (lastReal + 1) % 4; }
        }
      }
      var TR = pick[noDot], BR = pick[(noDot + 1) % 4], BL = pick[(noDot + 2) % 4], TL = pick[(noDot + 3) % 4];
      [TL, TR, BR, BL].forEach(function(c){ c.ring = c.inner; });
      return { ok: true, TL: TL, TR: TR, BR: BR, BL: BL, cands: pick, rotated: !(TL.cx < TR.cx && TL.cy < BL.cy), from3: !!from3 };
    }
    function solve4(L){
      if(L.some(function(l){ return !l.length; })) return { ok: false, reason: 'fiducials', found: L.filter(function(l){ return l.length; }).length, cands: L };
      var bestQ = null;
      L[0].forEach(function(tl){ L[1].forEach(function(tr){ L[2].forEach(function(bl){ L[3].forEach(function(br){
        var qs = quadScore(tl, tr, bl, br); if(qs != null && (!bestQ || qs > bestQ.q)) bestQ = { q: qs, p: [tl, tr, bl, br] };
      }); }); }); });
      if(!bestQ) return { ok: false, reason: 'fiducials_geom', found: 4, cands: L };
      return orient(bestQ.p, false);
    }
    /* v7: 3점 복원(스캔 전용). 영역 순서 0=왼위 1=오른위 2=왼아래 3=오른아래, 빠진 귀퉁이 m 의 대각 d=3-m, 이웃 a·b → P_m = P_a + P_b − P_d.
       d 에서의 각이 직각(스캔은 직사각형)이고 크기가 비슷한 조합만, 완성한 사각형이 quadScore 를 통과해야 한다 */
    function solve3(L){
      var best = null;
      for(var m = 0; m < 4; m++){
        var d = 3 - m, nb = [0, 1, 2, 3].filter(function(i){ return i !== m && i !== d; }), a = nb[0], b = nb[1];
        L[d].forEach(function(pd){ L[a].forEach(function(pa){ L[b].forEach(function(pb){
          var sz = [pd.size, pa.size, pb.size]; if(Math.max.apply(null, sz) > Math.min.apply(null, sz) * 1.3) return;
          var ux = pa.cx - pd.cx, uy = pa.cy - pd.cy, vx = pb.cx - pd.cx, vy = pb.cy - pd.cy;
          var cosA = (ux * vx + uy * vy) / Math.max(1, Math.hypot(ux, uy) * Math.hypot(vx, vy)); if(Math.abs(cosA) > 0.08) return;
          var syn = { cx: pa.cx + pb.cx - pd.cx, cy: pa.cy + pb.cy - pd.cy, size: (pd.size + pa.size + pb.size) / 3, s: (pd.s + pa.s + pb.s) / 3,
                      outer: (pd.outer + pa.outer + pb.outer) / 3, inner: (pd.inner + pa.inner + pb.inner) / 3, paper: (pd.paper + pa.paper + pb.paper) / 3, dot: 0, hasDot: true, valid: true, synthetic: true };
          var q4 = [null, null, null, null]; q4[m] = syn; q4[d] = pd; q4[a] = pa; q4[b] = pb;
          var qs = quadScore(q4[0], q4[1], q4[2], q4[3]); if(qs == null) return;
          qs -= Math.abs(cosA) * 400;                                   /* 직각에 가까울수록 우선 */
          if(!best || qs > best.q) best = { q: qs, p: q4 };
        }); }); });
      }
      if(!best) return { ok: false, reason: 'fiducials', found: L.filter(function(l){ return l.length; }).length, cands: L };
      return orient(best.p, true);
    }
    /* v7: 2점 복원(스캔 전용) — 이웃한 두 귀퉁이만 온전할 때(아래 두 개가 종이 끝에서 잘린 스캔). 스캔은 등방 축척이라 두 점이 회전·축척을 정하고,
       나머지 두 점은 수직 방향으로 알려진 변 길이(긴 변 282 : 짧은 변 195mm)만큼. 어느 변인지는 양식 방향(가로)에서 쌍 벡터가 가로/세로인지로 안다 */
    function solve2(L){
      var pairs = [[0, 1], [2, 3], [0, 2], [1, 3]], best = null;
      pairs.forEach(function(pr){
        L[pr[0]].forEach(function(pa){ L[pr[1]].forEach(function(pb){
          if(Math.max(pa.size, pb.size) > Math.min(pa.size, pb.size) * 1.3) return;
          var vx = pb.cx - pa.cx, vy = pb.cy - pa.cy, len = Math.hypot(vx, vy), sz = (pa.size + pb.size) / 2;
          var longSide = Math.abs(vx) > Math.abs(vy), expLen = sz * ((longSide ? 282 : 195) / 7);
          if(len / expLen > 1.45 || expLen / len > 1.45) return;
          var other = longSide ? len * (195 / 282) : len * (282 / 195);
          var nx = -vy / len, ny = vx / len;                                      /* 수직 단위벡터, 화면 중심 쪽으로 */
          var mx = (pa.cx + pb.cx) / 2, my = (pa.cy + pb.cy) / 2; if(nx * (w / 2 - mx) + ny * (h / 2 - my) < 0){ nx = -nx; ny = -ny; }
          function syn(c){ return { cx: c.cx + nx * other, cy: c.cy + ny * other, size: sz, s: (pa.s + pb.s) / 2, outer: (pa.outer + pb.outer) / 2, inner: (pa.inner + pb.inner) / 2, paper: (pa.paper + pb.paper) / 2, dot: 0, hasDot: true, valid: true, synthetic: true }; }
          var q4 = [null, null, null, null], sa = syn(pa), sb = syn(pb);
          var idx = { '0,1': [2, 3], '2,3': [0, 1], '0,2': [1, 3], '1,3': [0, 2] }[pr.join(',')];
          q4[pr[0]] = pa; q4[pr[1]] = pb; q4[idx[0]] = sa; q4[idx[1]] = sb;
          var qs = quadScore(q4[0], q4[1], q4[2], q4[3]); if(qs == null) return;
          if(!best || qs > best.q) best = { q: qs, p: q4 };
        }); });
      });
      if(!best) return { ok: false, reason: 'fiducials', found: L.filter(function(l){ return l.length; }).length, cands: L };
      var r = orient(best.p, true); r.from2 = true; return r;
    }
    if(!opts.allow3) return solve4(lists);
    /* 스캔 모드: 화면 가장자리에 걸린(잘린) 마크는 중심이 밀려 있으니 빼고 4점 → 안 되면 3점 복원 → 그래도 안 되면 종전 그대로 */
    function clipped(c){ var hs = c.size * 0.5; return c.cx - hs < 0 || c.cy - hs < 0 || c.cx + hs > w - 1 || c.cy + hs > h - 1; }
    var Lc = lists.map(function(l){ return l.filter(function(c){ return !clipped(c); }); });
    /* v7.2: 4점 조합이 나와도 바로 믿지 않는다 — 답안지 안쪽 인쇄물 네 군데가 우연히 비율을 맞추면 가짜 4점이 채택되던 일(12/15 다른 PC).
       해가 되는 경로(4점·3점 복원·2점 복원·잘린 것 포함 4점)를 전부 모아 alts 로 넘기고, analyze 가 실제로 맞춰 본 뒤 보조 표식·칸 오차로 고른다 */
    var sols = [solve4(Lc), solve3(Lc), solve2(Lc), solve4(lists)].filter(function(x){ return x.ok; });
    if(!sols.length) return solve4(lists);
    var uniq = [];
    sols.forEach(function(x){ if(!uniq.some(function(u){ return ['TL','TR','BR','BL'].every(function(k){ return Math.hypot(u[k].cx - x[k].cx, u[k].cy - x[k].cy) < 3; }); })) uniq.push(x); });
    uniq[0].alts = uniq.slice(1);
    return uniq[0];
  }

  /* ── 호모그래피 (4점 DLT) ─────────────────────────────────── */
  function solve(A, b){   /* 가우스 소거 */
    var n = b.length, M = A.map(function(r, i){ return r.concat([b[i]]); });
    for(var c = 0; c < n; c++){
      var p = c; for(var r = c + 1; r < n; r++) if(Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
      var t = M[c]; M[c] = M[p]; M[p] = t;
      if(Math.abs(M[c][c]) < 1e-12) return null;
      for(var r2 = 0; r2 < n; r2++){ if(r2 === c) continue; var f = M[r2][c] / M[c][c]; for(var k = c; k <= n; k++) M[r2][k] -= f * M[c][k]; }
    }
    return M.map(function(r, i){ return r[n] / r[i]; });
  }
  function homography(src, dst){   /* src[i]=[x,y](mm) → dst[i]=[u,v](px) */
    var A = [], b = [];
    for(var i = 0; i < 4; i++){
      var x = src[i][0], y = src[i][1], u = dst[i][0], v = dst[i][1];
      A.push([x, y, 1, 0, 0, 0, -u*x, -u*y]); b.push(u);
      A.push([0, 0, 0, x, y, 1, -v*x, -v*y]); b.push(v);
    }
    var hv = solve(A, b); if(!hv) return null;
    return [hv[0], hv[1], hv[2], hv[3], hv[4], hv[5], hv[6], hv[7], 1];
  }
  function homographyLS(src, dst){   /* n≥4 점 최소제곱(정규방정식) */
    if(src.length === 4) return homography(src, dst);
    var AtA = [], Atb = []; for(var i = 0; i < 8; i++){ AtA.push([0,0,0,0,0,0,0,0]); Atb.push(0); }
    function acc(row, val){ for(var i = 0; i < 8; i++){ Atb[i] += row[i] * val; for(var j = 0; j < 8; j++) AtA[i][j] += row[i] * row[j]; } }
    for(var k = 0; k < src.length; k++){
      var x = src[k][0], y = src[k][1], u = dst[k][0], v = dst[k][1];
      acc([x, y, 1, 0, 0, 0, -u*x, -u*y], u); acc([0, 0, 0, x, y, 1, -v*x, -v*y], v);
    }
    var hv = solve(AtA, Atb); if(!hv) return homography(src.slice(0, 4), dst.slice(0, 4));
    return [hv[0], hv[1], hv[2], hv[3], hv[4], hv[5], hv[6], hv[7], 1];
  }
  function apply(H, x, y){ var d = H[6]*x + H[7]*y + H[8]; return [(H[0]*x + H[1]*y + H[2]) / d, (H[3]*x + H[4]*y + H[5]) / d]; }
  function invert3(H){
    var a=H[0],b=H[1],c=H[2],d=H[3],e=H[4],f=H[5],g=H[6],h=H[7],i=H[8];
    var A=e*i-f*h, B=-(d*i-f*g), C=d*h-e*g, det=a*A+b*B+c*C; if(Math.abs(det)<1e-12) return null;
    return [A/det, -(b*i-c*h)/det, (b*f-c*e)/det, B/det, (a*i-c*g)/det, -(a*f-c*d)/det, C/det, -(a*h-b*g)/det, (a*e-b*d)/det];
  }

  /* ── 보조 측정 ─────────────────────────────────────────── */
  function sampleDisc(g, w, h, cx, cy, r){   /* 원 안 평균 밝기 */
    var s = 0, n = 0, r2 = r * r;
    for(var y = Math.floor(cy - r); y <= Math.ceil(cy + r); y++){ if(y < 0 || y >= h) continue;
      for(var x = Math.floor(cx - r); x <= Math.ceil(cx + r); x++){ if(x < 0 || x >= w) continue;
        if((x - cx) * (x - cx) + (y - cy) * (y - cy) <= r2){ s += g[y*w + x]; n++; } } }
    return n ? s / n : 255;
  }
  function sampleRing(g, w, h, cx, cy, r0, r1, pick){   /* 고리 안 밝기 — pick='median'|'mean' */
    var vals = [], a = r0 * r0, b = r1 * r1;
    for(var y = Math.floor(cy - r1); y <= Math.ceil(cy + r1); y++){ if(y < 0 || y >= h) continue;
      for(var x = Math.floor(cx - r1); x <= Math.ceil(cx + r1); x++){ if(x < 0 || x >= w) continue;
        var d = (x - cx) * (x - cx) + (y - cy) * (y - cy); if(d >= a && d <= b) vals.push(g[y*w + x]); } }
    if(!vals.length) return 255;
    if(pick === 'mean') return vals.reduce(function(s, v){ return s + v; }, 0) / vals.length;
    vals.sort(function(p, q){ return p - q; }); return vals[Math.floor(vals.length * 0.6)];   /* 상위 쪽 중앙값: 종이 흰색 */
  }
  function blurScore(g, w, h, x0, y0, x1, y1){   /* 라플라시안 분산(큰 값 = 선명) */
    var s = 0, s2 = 0, n = 0;
    x0 = Math.floor(x0); y0 = Math.floor(y0); x1 = Math.ceil(x1); y1 = Math.ceil(y1);
    for(var y = Math.max(1, y0); y < Math.min(h - 1, y1); y += 2) for(var x = Math.max(1, x0); x < Math.min(w - 1, x1); x += 2){
      var v = 4 * g[y*w + x] - g[y*w + x - 1] - g[y*w + x + 1] - g[(y-1)*w + x] - g[(y+1)*w + x]; s += v; s2 += v * v; n++; }
    return n ? (s2 / n - (s / n) * (s / n)) : 0;
  }

  /* ── 보정 이미지(펼친 답안지) 그리기 ─────────────────────── */
  function warp(gray, H, pxPerMm, form){
    var W = Math.round(form.page_mm[0] * pxPerMm), Hh = Math.round(form.page_mm[1] * pxPerMm);
    var c = document.createElement('canvas'); c.width = W; c.height = Hh; var ctx = c.getContext('2d');
    var out = ctx.createImageData(W, Hh), o = out.data, g = gray.g, gw = gray.w, gh = gray.h;
    for(var y = 0; y < Hh; y++){ var my = y / pxPerMm;
      for(var x = 0; x < W; x++){
        var p = apply(H, x / pxPerMm, my), sx = p[0], sy = p[1], v = 255;
        if(sx >= 0 && sy >= 0 && sx < gw - 1 && sy < gh - 1){
          var ix = sx | 0, iy = sy | 0, fx = sx - ix, fy = sy - iy, i0 = iy * gw + ix;
          v = g[i0] * (1-fx) * (1-fy) + g[i0+1] * fx * (1-fy) + g[i0+gw] * (1-fx) * fy + g[i0+gw+1] * fx * fy;
        }
        var k = (y * W + x) * 4; o[k] = o[k+1] = o[k+2] = v; o[k+3] = 255;
      }
    }
    ctx.putImageData(out, 0, 0); return c;
  }

  /* ── 본 처리 ─────────────────────────────────────────── */
  /* 세로로 찍힌 사진(폰을 세워 찍었거나 카메라가 세로 기준으로 저장)을 양식 방향(가로)으로 돌린다.
     180° 는 뒤의 방향 판정(오른쪽 위 마크만 점 없음)이 처리하므로 90° 만 맞추면 된다.
     2026-10-23 갤럭시 앱 촬영이 전부 '표식 배치가 맞지 않아요' 로 떨어지던 원인 */
  function toFormOrientation(src, form){
    var w = src.naturalWidth || src.videoWidth || src.width, h = src.naturalHeight || src.videoHeight || src.height;
    var wantLandscape = !form.page_mm || form.page_mm[0] >= form.page_mm[1];
    if((w >= h) === wantLandscape) return src;
    var c = document.createElement('canvas'); c.width = h; c.height = w;
    var ctx = c.getContext('2d'); ctx.translate(h, 0); ctx.rotate(Math.PI / 2); ctx.drawImage(src, 0, 0);
    return c;
  }
  function analyze(src, form, opts){
    opts = opts || {};
    var t0 = performance.now();
    src = toFormOrientation(src, form);
    var full = toGray(src, 2400);                                   /* 측정용(세밀) */
    var small = toGray(src, 1400);                                  /* 마크 찾기용 */
    var q = { longSide: Math.max(src.naturalWidth || src.width, src.naturalHeight || src.height), warnings: [] };
    var fd = findFiducials(small, { allow3: !!opts.allow3 });
    if(!fd.ok) return { ok: false, reason: fd.reason, message: fd.reason === 'fiducials_geom' ? '네 모서리 표식의 배치가 답안지 모양과 맞지 않아요. 답안지 전체가 평평하게 보이도록 다시 찍어 주세요.' : '네 모서리의 검은 표식이 모두 보이게 찍어 주세요 (' + (fd.found || 0) + '개만 보임).', quality: q, debug: fd };
    /* v7.1: 표식을 복원한 쪽은 방향(점 없는 마크 = 오른쪽 위)을 점 하나로만 정하면 뒤집힐 수 있다
       → 정방향과 180° 를 둘 다 측정해 칸 오차(snapMeanMm)가 뚜렷이 작은 쪽을 택한다(복원하지 않은 쪽은 종전대로 한 번) */
    function measureFlip(fd){   /* 한 해를 재고, 복원 해면 180° 도 재서 나은 쪽 */
      var r1 = measure(fd);
      if(opts.allow3 && fd.from3 && r1.ok){
        var fdF = { ok: true, TL: fd.BR, TR: fd.BL, BR: fd.TL, BL: fd.TR, cands: fd.cands, rotated: !fd.rotated, from3: fd.from3, from2: fd.from2, flipped: true };
        var r2 = null; try { r2 = measure(fdF); } catch(e){ r2 = null; }
        if(r2 && r2.ok && (r2.quality.snapMeanMm || 0) < (r1.quality.snapMeanMm || 0) - 0.15){
          r2.quality.warnings.push({ code: 'flip', text: '방향을 180° 돌려 다시 맞췄어요(표식 점 판독이 흔들림). 결과를 한 번 더 확인해 주세요.' });
          r2.quality.altSnapMm = r1.quality.snapMeanMm; return r2;
        }
        r1.quality.altSnapMm = r2 && r2.ok ? r2.quality.snapMeanMm : null;
      }
      return r1;
    }
    /* v7.2(스캔 전용): 후보 해를 차례로 맞춰 보고 — 보조 표식 2개 이상 + 칸 오차 0.8mm 미만이면 그 자리에서 채택,
       아니면 끝까지 본 뒤 (보조 표식 ≥2 우선, 칸 오차 작은 순) 으로 고른다. 고른 해가 첫 해가 아니면 warnings 'alt' */
    var alts = (opts.allow3 && fd.alts) ? [fd].concat(fd.alts) : [fd], tried = [];
    for(var ai = 0; ai < alts.length; ai++){
      var ri; try { ri = measureFlip(alts[ai]); } catch(e){ ri = null; }
      if(!ri) continue;
      if(!ri.ok){ if(ai === 0 && alts.length === 1) return ri; tried.push({ i: ai, r: ri, good: false, aux: -1, snap: 99 }); continue; }
      var aux = ri.quality.auxFound || 0, snap = ri.quality.snapMeanMm || 0;
      tried.push({ i: ai, r: ri, good: aux >= 2 && snap < 0.8, aux: aux, snap: snap });
      if(aux >= 2 && snap < 0.8) break;
    }
    if(!tried.length) return measure(fd);
    tried.sort(function(a, b){ return ((b.aux >= 2) - (a.aux >= 2)) || (a.snap - b.snap); });
    var pick = tried[0];
    if(pick.i !== 0 && pick.r.ok){ pick.r.quality.warnings.push({ code: 'alt', text: '첫 번째로 찾은 표식 조합이 답안지와 맞지 않아 다른 조합으로 맞췄어요. 결과를 한 번 더 확인해 주세요.' }); pick.r.quality.altTried = tried.length; }
    return pick.r;

    function measure(fd){
    var q = { longSide: Math.max(src.naturalWidth || src.width, src.naturalHeight || src.height), warnings: [] };
    var k = full.w / small.w;                                      /* small → full 배율 */
    var F = form.fiducials, src4 = [[F.TL.cx, F.TL.cy], [F.TR.cx, F.TR.cy], [F.BR.cx, F.BR.cy], [F.BL.cx, F.BL.cy]];
    var dst4 = [fd.TL, fd.TR, fd.BR, fd.BL].map(function(c){ return [c.cx * k, c.cy * k]; });
    var H = homography(src4, dst4); if(!H) return { ok: false, reason: 'homography', message: '답안지 모양을 계산하지 못했어요. 다시 찍어 주세요.', quality: q };
    /* 보조 마크(변 가운데 3.5mm 검정 사각형)를 예측 위치 ±6mm 에서 찾아 8점 최소제곱으로 다시 맞춘다 */
    var g = full.g, w = full.w, h = full.h, Sf = integral(g, w, h);
    var mmPx0 = Math.hypot(dst4[1][0] - dst4[0][0], dst4[1][1] - dst4[0][1]) / (F.TR.cx - F.TL.cx);
    var srcN = src4.slice(), dstN = dst4.slice(), auxFound = 0;
    (form.aux_marks || []).forEach(function(a){
      var p = apply(H, a.cx, a.cy), half = 1.75 * mmPx0, best = null;
      for(var dy = -6 * mmPx0; dy <= 6 * mmPx0; dy += Math.max(1, mmPx0 * 0.5)) for(var dx = -6 * mmPx0; dx <= 6 * mmPx0; dx += Math.max(1, mmPx0 * 0.5)){
        var cx = p[0] + dx, cy = p[1] + dy;
        var x0 = Math.round(cx - half), y0 = Math.round(cy - half), x1 = Math.round(cx + half), y1 = Math.round(cy + half);
        var X0 = Math.round(cx - half * 2.2), Y0 = Math.round(cy - half * 2.2), X1 = Math.round(cx + half * 2.2), Y1 = Math.round(cy + half * 2.2);
        if(X0 < 0 || Y0 < 0 || X1 >= w || Y1 >= h || x1 - x0 < 2) continue;
        var inner = boxMean(Sf, w, x0, y0, x1, y1), outerAll = boxMean(Sf, w, X0, Y0, X1, Y1);
        var ring = (outerAll * (X1 - X0) * (Y1 - Y0) - inner * (x1 - x0) * (y1 - y0)) / Math.max(1, (X1 - X0) * (Y1 - Y0) - (x1 - x0) * (y1 - y0));
        var sc = ring - inner; if(!best || sc > best.sc) best = { sc: sc, cx: cx, cy: cy, inner: inner, ring: ring };
      }
      if(best && best.ring - best.inner > 60 && best.inner < best.ring * 0.6){ srcN.push([a.cx, a.cy]); dstN.push([best.cx, best.cy]); auxFound++; }
    });
    if(auxFound >= 2){ var H2 = homographyLS(srcN, dstN); if(H2) H = H2; }
    q.auxFound = auxFound;
    if(fd.from3) q.warnings.push({ code: 'fid3', text: fd.from2 ? '귀퉁이 표식이 2개만 온전해 나머지를 계산으로 복원했어요(아래쪽이 잘린 스캔). 결과를 한 번 더 확인해 주세요.' : '귀퉁이 표식 3개로 위치를 복원했어요(하나는 잘림). 결과를 한 번 더 확인해 주세요.' });
    /* 품질: 답안지 폭(px) · 기울기 · 선명도 · 대비 */
    var pxPerMmX = Math.hypot(dst4[1][0] - dst4[0][0], dst4[1][1] - dst4[0][1]) / (F.TR.cx - F.TL.cx);
    var pxPerMmY = Math.hypot(dst4[3][0] - dst4[0][0], dst4[3][1] - dst4[0][1]) / (F.BL.cy - F.TL.cy);
    q.sheetWidthPx = Math.round(pxPerMmX * form.page_mm[0] / (full.scale || 1));
    q.aspectSkew = Math.abs(1 - (pxPerMmX / pxPerMmY));
    var ptsX = dst4.map(function(p){ return p[0]; }), ptsY = dst4.map(function(p){ return p[1]; });
    q.blur = Math.round(blurScore(g, w, h, Math.min.apply(null, ptsX), Math.min.apply(null, ptsY), Math.max.apply(null, ptsX), Math.max.apply(null, ptsY)));
    /* 검정 기준: 마크 테두리 / 흰 기준: 마크 안쪽 흰 띠와 종이 */
    var black = 0, white = 0;
    [fd.TL, fd.TR, fd.BR, fd.BL].forEach(function(c){ black += (c.outer); white += c.ring; });
    black /= 4; white /= 4; q.contrast = Math.round(white - black);
    if(q.sheetWidthPx < 1300) q.warnings.push({ code: 'far', text: '답안지가 작게 찍혔어요. 조금 더 가까이에서 찍으면 더 정확해요.' });
    if(q.aspectSkew > 0.18) q.warnings.push({ code: 'skew', text: '많이 기울어져 찍혔어요. 정면에서 찍어 주세요.' });
    if(q.contrast < 70) q.warnings.push({ code: 'dark', text: '너무 어둡거나 빛이 반사됐어요. 더 밝은 곳에서 찍어 주세요.' });
    if(q.blur < (opts.blurMin || 120)) q.warnings.push({ code: 'blur', text: '초점이 흐려요. 잠시 멈춘 뒤 다시 찍어 주세요.' });
    if(q.sheetWidthPx < 900 || q.contrast < 45) return { ok: false, reason: 'quality', message: q.warnings.map(function(x){ return x.text; }).join(' '), quality: q, debug: fd };

    /* 칸 측정: 안쪽 원(반지름 r_mm) 평균 밝기, 바깥 고리(2.6~3.4mm) 종이 밝기 → 채움률 */
    var rIn = form.r_mm * pxPerMmX, cells = [];
    /* 인쇄된 원 테두리(검정, 반지름≈r_mm)가 있는 자리로 ±1.6mm 안에서 달라붙기: 테두리 고리는 어둡고 바로 바깥은 종이색.
       채워진 칸도 바깥 고리는 종이라 같은 식이 통한다. 문항 단위로 중앙값을 써서 한두 칸이 엉뚱한 곳에 붙는 것을 막는다 */
    var rEdge0 = (form.r_mm - 0.35) * pxPerMmX, rEdge1 = (form.r_mm + 0.45) * pxPerMmX, rOut0 = (form.r_mm + 0.9) * pxPerMmX, rOut1 = (form.r_mm + 1.7) * pxPerMmX;
    /* 고리 샘플 좌표표(한 번만) → 빠른 평균 */
    function ringOffsets(r0, r1){ var o = [], a0 = r0 * r0, a1 = r1 * r1, R = Math.ceil(r1); for(var dy = -R; dy <= R; dy++) for(var dx = -R; dx <= R; dx++){ var d = dx*dx + dy*dy; if(d >= a0 && d <= a1) o.push(dx, dy); } return o; }
    var offEdge = ringOffsets(rEdge0, rEdge1), offOut = ringOffsets(rOut0, rOut1);
    function ringMean(cx, cy, offs){ var sum = 0, n = 0, X = Math.round(cx), Y = Math.round(cy); for(var i = 0; i < offs.length; i += 2){ var x = X + offs[i], y = Y + offs[i+1]; if(x >= 0 && y >= 0 && x < w && y < h){ sum += g[y*w + x]; n++; } } return n ? sum / n : 255; }
    function edgeScore(px, py){ return ringMean(px, py, offOut) - ringMean(px, py, offEdge); }
    /* 묶음 전체(원 5개 또는 10개)의 테두리 점수 합이 가장 큰 오프셋 — 이전 묶음의 보정값 주변 ±3.2mm, 0.4mm 간격 → 0.1mm 정밀화 */
    var fitSum = 0, fitN = 0;
    var spanBlk = 3.2 * pxPerMmX, stepBlk = Math.max(1, 0.4 * pxPerMmX), prev = { dx: 0, dy: 0 }, maxAbs = 4.5 * pxPerMmX;   /* 이전 묶음 보정값 주변을 보되, 호모그래피 예측에서 4.5mm 넘게는 못 벗어남(숫자열 주기 6.6mm 별칭 방지) */
    function blockOffset(pts){
      var P = pts.map(function(o){ return apply(H, o.x, o.y); }), best = null;
      function total(dx, dy){ var t = 0; for(var i = 0; i < P.length; i++) t += edgeScore(P[i][0] + dx, P[i][1] + dy); return t; }
      var c0x = Math.max(-maxAbs + spanBlk, Math.min(maxAbs - spanBlk, prev.dx)), c0y = Math.max(-maxAbs + spanBlk, Math.min(maxAbs - spanBlk, prev.dy));
      for(var dy = c0y - spanBlk; dy <= c0y + spanBlk; dy += stepBlk) for(var dx = c0x - spanBlk; dx <= c0x + spanBlk; dx += stepBlk){ var t = total(dx, dy); if(!best || t > best.t) best = { t: t, dx: dx, dy: dy }; }
      var fine = Math.max(1, 0.12 * pxPerMmX), b2 = best;
      for(var dy2 = best.dy - stepBlk; dy2 <= best.dy + stepBlk; dy2 += fine) for(var dx2 = best.dx - stepBlk; dx2 <= best.dx + stepBlk; dx2 += fine){ var t2 = total(dx2, dy2); if(t2 > b2.t) b2 = { t: t2, dx: dx2, dy: dy2 }; }
      prev = { dx: b2.dx, dy: b2.dy };
      fitSum += b2.t / P.length; fitN++;   /* 칸당 테두리 점수 — 양식이 맞으면 크고, 다른 양식이면 0 근처(양식 자동 판별용) */
      return { P: P, dx: b2.dx, dy: b2.dy };
    }
    var spanCell = 0.7 * pxPerMmX, stepCell = Math.max(1, 0.25 * pxPerMmX);
    /* ── 1차: 모든 묶음의 보정값 수집 → 2차 다항식 면으로 맞춤(이상치 제거) ── */
    var groups = [];
    Object.keys(form.choice).forEach(function(qn){ groups.push({ pts: form.choice[qn] }); });
    Object.keys(form.short).forEach(function(qn){ ['백', '십', '일'].forEach(function(pl){ if(form.short[qn][pl]) groups.push({ pts: form.short[qn][pl] }); }); });
    var codeSrc = form.code || form.phone || null;   /* v8: 전화번호 칸은 코드번호와 같은 모양(자리 1~8 → ⓪~⑨)이라 같은 경로로 읽는다 */
    var codePos = Object.keys(codeSrc || {}).sort(function(a, b){ return +a - +b; });   /* 코드번호 자리(1~8), 양식에 있을 때만 */
    codePos.forEach(function(pos){ groups.push({ pts: codeSrc[pos] }); });
    var branchPts = Array.isArray(form.branch) && form.branch.length ? form.branch : null;   /* v8: 분원 4택1 */
    if(branchPts) groups.push({ pts: branchPts });
    groups.forEach(function(G){ var B = blockOffset(G.pts); G.cx = G.pts.reduce(function(a, o){ return a + o.x; }, 0) / G.pts.length; G.cy = G.pts.reduce(function(a, o){ return a + o.y; }, 0) / G.pts.length; G.dx = B.dx; G.dy = B.dy; G.P = B.P; });
    function fitPoly(key){   /* dx 또는 dy = a0 + a1 x + a2 y + a3 x² + a4 xy + a5 y² (x,y 는 mm/100) */
      var use = groups.slice(), coef = null;
      for(var it = 0; it < 3; it++){
        var AtA = [], Atb = []; for(var i = 0; i < 6; i++){ AtA.push([0,0,0,0,0,0]); Atb.push(0); }
        use.forEach(function(G){ var x = G.cx / 100, y = G.cy / 100, row = [1, x, y, x*x, x*y, y*y], v = G[key]; for(var i = 0; i < 6; i++){ Atb[i] += row[i] * v; for(var j = 0; j < 6; j++) AtA[i][j] += row[i] * row[j]; } });
        coef = solve(AtA, Atb); if(!coef) return null;
        var res = groups.map(function(G){ var x = G.cx / 100, y = G.cy / 100; return Math.abs(G[key] - (coef[0] + coef[1]*x + coef[2]*y + coef[3]*x*x + coef[4]*x*y + coef[5]*y*y)); });
        var keep = groups.filter(function(G, i){ return res[i] <= 1.5 * pxPerMmX; });
        if(keep.length === use.length || keep.length < 8) break; use = keep;
      }
      return coef;
    }
    var cfx = fitPoly('dx'), cfy = fitPoly('dy'), gi = 0;
    function modelAt(cf, x, y){ x /= 100; y /= 100; return cf[0] + cf[1]*x + cf[2]*y + cf[3]*x*x + cf[4]*x*y + cf[5]*y*y; }
    var outliers = 0;
    function measureGroup(pts){
      var G = groups[gi++], B = { P: G.P, dx: G.dx, dy: G.dy };
      if(cfx && cfy){ var mx = modelAt(cfx, G.cx, G.cy), my = modelAt(cfy, G.cx, G.cy); if(Math.abs(mx - G.dx) > 1.5 * pxPerMmX || Math.abs(my - G.dy) > 1.5 * pxPerMmX){ B.dx = mx; B.dy = my; outliers++; } }
      return pts.map(function(o, i){
        var bx = B.P[i][0] + B.dx, by = B.P[i][1] + B.dy, best = null;
        for(var dy = -spanCell; dy <= spanCell; dy += stepCell) for(var dx = -spanCell; dx <= spanCell; dx += stepCell){ var sc = edgeScore(bx + dx, by + dy); if(!best || sc > best.sc) best = { sc: sc, dx: dx, dy: dy }; }
        var cx = bx + best.dx, cy = by + best.dy;
        var inner = sampleDisc(g, w, h, cx, cy, rIn * 0.85), paper = ringMean(cx, cy, offOut);
        var fill = (paper - inner) / Math.max(1, paper - black);
        return { px: cx, py: cy, inner: inner, paper: paper, fill: Math.max(0, Math.min(1.2, fill)), snap: [(B.dx + best.dx) / pxPerMmX, (B.dy + best.dy) / pxPerMmX] };
      });
    }
    var answers = {};
    var FILL = opts.fillMin || 0.42, AMB = opts.ambMin || 0.16;
    /* 한 묶음(객관식 5칸 / 숫자열 10칸)의 상대 채움률 배열 → 판정. 연필처럼 연해도 혼자 뚜렷하면 '확실' */
    function judge(rel){
      var srt = rel.slice().sort(function(a, b){ return b.f - a.f; }), top = srt[0], second = srt[1] || { f: 0 };
      if(!top || top.f < AMB) return { st: 'blank', pick: null, on: [] };
      if(second.f >= FILL) return { st: 'multi', pick: top, on: srt.filter(function(r){ return r.f >= FILL; }) };
      if(second.f >= Math.max(AMB, top.f * 0.55)) return { st: 'ambiguous', pick: top, on: [top] };
      if(top.f < FILL * 0.7) return { st: 'ambiguous', pick: top, on: [top] };
      return { st: 'ok', pick: top, on: [top] };
    }      /* 연필 허용 → 채움 임계를 낮게, 모호 구간을 넓게 */
    /* ── 측정(전부) → 글자별 기준선 → 판정 ── */
    var measured = { choice: {}, short: {}, code: {} };
    Object.keys(form.choice).forEach(function(qn){ var ms = measureGroup(form.choice[qn]); measured.choice[qn] = form.choice[qn].map(function(o, i){ var m = ms[i]; m.v = o.v; m.q = +qn; m.key = 'q' + qn + ':' + o.v; cells.push(m); return m; }); });
    Object.keys(form.short).forEach(function(qn){ measured.short[qn] = {}; ['백', '십', '일'].forEach(function(pl){ if(!form.short[qn][pl]) return; var msc = measureGroup(form.short[qn][pl]); measured.short[qn][pl] = form.short[qn][pl].map(function(o, i){ var m = msc[i]; m.v = o.v; m.q = +qn; m.key = 'q' + qn + ':' + pl + ':' + o.v; cells.push(m); return m; }); }); });
    codePos.forEach(function(pos){ var msc = measureGroup(codeSrc[pos]); measured.code[pos] = codeSrc[pos].map(function(o, i){ var m = msc[i]; m.v = o.v; m.q = 'code'; m.key = 'code:' + pos + ':' + o.v; cells.push(m); return m; }); });
    var measuredBranch = branchPts ? (function(){ var msb = measureGroup(branchPts); return branchPts.map(function(o, i){ var m = msb[i]; m.v = o.v; m.q = 'branch'; m.key = 'branch:' + o.v; cells.push(m); return m; }); })() : null;
    /* 글자별 기준선: 같은 글자(①~⑤ / ⓪~⑨)의 모든 칸 중 아래 35% 지점 값 — 대부분 빈 칸이라 '그 글자의 인쇄 잉크' 가 된다 */
    function pct(arr, p){ var a = arr.slice().sort(function(x, y){ return x - y; }); return a.length ? a[Math.min(a.length - 1, Math.floor(a.length * p))] : 0; }
    var baseC = {}, baseD = {};
    [1,2,3,4,5].forEach(function(v){ var vals = []; Object.keys(measured.choice).forEach(function(qn){ measured.choice[qn].forEach(function(m){ if(m.v === v) vals.push(m.fill); }); }); baseC[v] = pct(vals, 0.35); });
    for(var dv = 0; dv <= 9; dv++){ (function(v){ var vals = []; Object.keys(measured.short).forEach(function(qn){ Object.keys(measured.short[qn]).forEach(function(pl){ measured.short[qn][pl].forEach(function(m){ if(m.v === v) vals.push(m.fill); }); }); }); codePos.forEach(function(pos){ measured.code[pos].forEach(function(m){ if(m.v === v) vals.push(m.fill); }); }); baseD[v] = pct(vals, 0.35); })(dv); }
    Object.keys(form.choice).forEach(function(qn){
      var opts5 = measured.choice[qn];
      /* 글자 잉크를 뺀 값에서 다시 이 문항의 바닥(2번째로 낮은 값)을 빼 조명 차이도 제거 */
      var r1 = opts5.map(function(m){ return m.fill - (baseC[m.v] || 0); });
      var floor = r1.slice().sort(function(a, b){ return a - b; })[1];
      var rel = opts5.map(function(m, i){ return { v: m.v, f: r1[i] - floor, raw: m.fill }; });
      var J = judge(rel);
      answers[qn] = { kind: 'choice', value: J.pick ? String(J.pick.v) : null, status: J.st, marks: J.on.map(function(r){ return r.v; }), scores: rel.map(function(r){ return +r.f.toFixed(2); }) };
      opts5.forEach(function(m){ var r = rel.find(function(x){ return x.v === m.v; }); m.rel = r.f; m.on = J.on.indexOf(r) >= 0; m.amb = !m.on && r.f >= AMB; });
    });
    /* 숫자열(⓪~⑨ 10칸) 하나의 판정 — 주관식 자리·코드번호 자리 공용 */
    function judgeDigitCol(col){
      var r1 = col.map(function(m){ return m.fill - (baseD[m.v] || 0); });
      var floor = r1.slice().sort(function(a, b){ return a - b; })[2];
      col.forEach(function(m, i){ m.rel = r1[i] - floor; });
      var J = judge(col.map(function(m){ return { v: m.v, f: m.rel, m: m }; }));
      col.forEach(function(m){ m.on = J.on.some(function(r){ return r.m === m; }); m.amb = !m.on && m.rel >= AMB; });
      return J;
    }
    Object.keys(form.short).forEach(function(qn){
      var digits = [], st = 'ok', anyAmb = false, anyMulti = false, anyBlank = false, places = ['백', '십', '일'];
      places.forEach(function(pl){
        var col = measured.short[qn][pl] || [];
        if(!col.length){ anyBlank = true; digits.push(null); return; }
        var J = judgeDigitCol(col);
        if(J.st === 'blank'){ anyBlank = true; digits.push(null); }
        else { digits.push(J.pick.v); if(J.st === 'multi') anyMulti = true; else if(J.st === 'ambiguous') anyAmb = true; }
      });
      var blanks = digits.filter(function(d){ return d == null; }).length;
      /* 앞자리(백·십)만 비고 일의 자리가 있으면 빈 칸은 0 — "7 → 일의 자리만 칠함" 을 그대로 읽는다.
         일의 자리가 비었거나 가운데가 비면(백 칠하고 십 빔) 7인지 70인지 알 수 없으니 '애매' */
      var leadingOnly = blanks > 0 && blanks < 3 && digits[2] != null && !(digits[0] != null && digits[1] == null);
      if(blanks === 3) st = 'blank'; else if(anyMulti) st = 'multi'; else if((blanks && !leadingOnly) || anyAmb) st = 'ambiguous';
      var value = (blanks === 3) ? null : String(parseInt(digits.map(function(d){ return d == null ? '0' : String(d); }).join(''), 10));
      answers[qn] = { kind: 'short', value: value, status: st, digits: digits };
    });
    /* 코드번호(학생 코드 8자리): 자리마다 한 칸, 전부 읽혀야 값이 된다. 비거나 애매하면 value=null */
    var code = null;
    if(codePos.length){
      var cd = [], cst = 'ok';
      codePos.forEach(function(pos){ var J = judgeDigitCol(measured.code[pos]); if(J.st === 'blank'){ cd.push(null); } else { cd.push(J.pick.v); } if(J.st === 'multi') cst = 'multi'; else if(J.st !== 'ok' && cst === 'ok') cst = 'ambiguous'; });
      var cb = cd.filter(function(d){ return d == null; }).length;
      if(cb === cd.length) cst = 'blank'; else if(cb && cst === 'ok') cst = 'ambiguous';
      code = { value: (cb || cst === 'multi') ? null : cd.join(''), digits: cd, status: cst, read: cd.map(function(d){ return d == null ? '·' : String(d); }).join('') };
    }
    /* 양식 표식(ident_marks, v8): 인쇄 때부터 채워 둔 검정 원 — 칸 배치가 같은 두 양식(준킬러 jk/jkp)을 가른다.
       채움률 평균이 낮으면 q.identMiss=true (이 양식의 답안지가 아님). 호출 쪽은 후보 고를 때 identMiss 인 결과를 뒤로 보낸다 */
    if(Array.isArray(form.ident_marks) && form.ident_marks.length){
      var idf = form.ident_marks.map(function(m){
        var pt = apply(H, m.x, m.y), cx = pt[0] + (cfx ? modelAt(cfx, m.x, m.y) : 0), cy = pt[1] + (cfy ? modelAt(cfy, m.x, m.y) : 0);
        var inner = sampleDisc(g, w, h, cx, cy, rIn * 0.85), paper = ringMean(cx, cy, offOut);
        return Math.max(0, Math.min(1.2, (paper - inner) / Math.max(1, paper - black)));
      });
      q.identFill = +(idf.reduce(function(a, b){ return a + b; }, 0) / idf.length).toFixed(2);
      q.identMiss = q.identFill < 0.5;
    }
    /* 분원(4택1): 인쇄 글자가 없는 빈 동그라미라 글자 기준선 없이 — 이 줄의 두 번째로 낮은 값을 바닥으로 */
    var branch = null;
    if(measuredBranch){
      var fb = measuredBranch.map(function(m){ return m.fill; }), floorB = fb.slice().sort(function(a, b){ return a - b; })[1];
      var relB = measuredBranch.map(function(m){ return { v: m.v, f: m.fill - floorB, m: m }; });
      var JB = judge(relB);
      measuredBranch.forEach(function(m){ var r = relB.find(function(x){ return x.m === m; }); m.rel = r.f; m.on = JB.on.indexOf(r) >= 0; m.amb = !m.on && r.f >= AMB; });
      branch = { value: (JB.pick && JB.st !== 'multi') ? String(JB.pick.v) : null, status: JB.st, marks: JB.on.map(function(r){ return r.v; }) };
    }
    q.fitScore = fitN ? +(fitSum / fitN / Math.max(1, white - black)).toFixed(3) : 0;
    q.snapOutliers = outliers;
    var snaps = cells.map(function(c){ return Math.hypot(c.snap[0], c.snap[1]); }); q.snapMeanMm = +(snaps.reduce(function(a, b){ return a + b; }, 0) / Math.max(1, snaps.length)).toFixed(2); q.snapMaxMm = +Math.max.apply(null, snaps.concat([0])).toFixed(2);
    /* 칸들이 평균 2mm 넘게 옮겨 붙었다면 이 양식의 답안지가 아닐 가능성이 크다(다른 양식이면 한 줄 옆 원에 달라붙어 답이 밀려 읽힌다 — 실측: 맞는 양식 0.2mm, 다른 양식 2.9mm) */
    if(q.snapMeanMm > 2.0) q.warnings.push({ code: 'form', text: '답안지 양식이 다른 것 같아요. 칸 위치가 많이 어긋났습니다 — 어느 양식인지 확인해 주세요.' });
    var warped = opts.warp === false ? null : warp(full, H, opts.pxPerMm || 5, form);
    q.ms = Math.round(performance.now() - t0);
    var counts = { ok: 0, ambiguous: 0, multi: 0, blank: 0 };
    Object.keys(answers).forEach(function(k2){ counts[answers[k2].status]++; });
    return { ok: true, H: H, Hinv: invert3(H), pxPerMm: pxPerMmX, fiducials: fd, cells: cells, answers: answers, code: form.code ? code : null, phone: form.phone ? code : null, branch: branch, counts: counts, quality: q, warped: warped, gray: full, black: black, white: white };
    }   /* measure */
  }

  window.OmrEngine = { analyze: analyze, _internal: { toGray: toGray, findFiducials: findFiducials, homography: homography, apply: apply } };
})();
