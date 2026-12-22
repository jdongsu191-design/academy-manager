/* 포텐셜 정답 수치 평가기 — 관리자(정답 저장)와 학생(제출) 양쪽이 같은 코드로 값을 구하고 서버(pt_omr_submit)는 비교만 한다.
   입력: '192π', '110/3π', '32cm²', '400π-600', '56/9', '2√3', '3^2', '(1+2)×4', '90°', '21명' …
   출력: 유한한 수 또는 null(평가 불가 — 문자 포함·형식 오류·여러 답). 값이 null 이면 서버는 정규화 문자열(pt_norm)만 비교한다.
   우선순위: ^ > 단항 -, √ > 곱셈(명시·생략 동일, 왼쪽부터) · 나눗셈 > 덧셈·뺄셈.  '110/3π' = (110/3)·π (교과서 관례). */
(function (root) {
  'use strict';
  var UNIT = /(cm|mm|km|m|kg|g|ml|mL|l|L|ℓ|명|개|마리|자루|권|장|원|시간|시|분|초|°|도|회|번|배|칸|줄|%)[²³]?$/;
  function normalize(s) {
    s = String(s == null ? '' : s);
    s = s.replace(/[\s ]+/g, '');
    s = s.replace(/[（]/g, '(').replace(/[）]/g, ')');
    s = s.replace(/[０-９]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xff10 + 48); });
    s = s.replace(/[＋]/g, '+').replace(/[－−–—]/g, '-').replace(/[×·∙＊*]/g, '*').replace(/[／÷]/g, '/');
    s = s.replace(/파이|pi|ㅠ|Π/gi, 'π');
    s = s.replace(/sqrt|루트/gi, '√');
    if (s.indexOf('=') >= 0) s = s.slice(s.lastIndexOf('=') + 1);   // 'x=3' → '3'
    s = s.replace(UNIT, '');
    return s;
  }
  function tokenize(s) {
    var out = [], i = 0, m;
    while (i < s.length) {
      var c = s[i];
      if ((m = /^\d+(\.\d+)?|^\.\d+/.exec(s.slice(i)))) { out.push({ t: 'n', v: parseFloat(m[0]) }); i += m[0].length; continue; }
      if (c === 'π') { out.push({ t: 'n', v: Math.PI }); i++; continue; }
      if (c === '²' || c === '³') { out.push({ t: '^' }); out.push({ t: 'n', v: c === '²' ? 2 : 3 }); i++; continue; }
      if ('+-*/^√()'.indexOf(c) >= 0) { out.push({ t: c }); i++; continue; }
      return null;   // 문자·쉼표·기타 → 평가 불가
    }
    return out;
  }
  function parse(tokens) {
    var pos = 0;
    function peek() { return tokens[pos]; }
    function next() { return tokens[pos++]; }
    function startsPrimary(tk) { return tk && (tk.t === 'n' || tk.t === '(' || tk.t === '√'); }
    function expr() {
      var v = term(), tk;
      while ((tk = peek()) && (tk.t === '+' || tk.t === '-')) { next(); var r = term(); v = tk.t === '+' ? v + r : v - r; }
      return v;
    }
    function term() {
      var v = unary(), tk;
      while ((tk = peek())) {
        if (tk.t === '*' || tk.t === '/') { next(); var r = unary(); v = tk.t === '*' ? v * r : v / r; }
        else if (startsPrimary(tk)) { v = v * unary(); }      // 생략된 곱셈: 2π, 3√2, 2(1+1)
        else break;
      }
      return v;
    }
    function unary() {
      var tk = peek();
      if (tk && tk.t === '-') { next(); return -unary(); }
      if (tk && tk.t === '√') { next(); var inner = unary(); if (inner < 0) throw 0; return Math.sqrt(inner); }
      return power();
    }
    function power() {
      var v = primary(), tk = peek();
      if (tk && tk.t === '^') { next(); return Math.pow(v, unary()); }
      return v;
    }
    function primary() {
      var tk = next();
      if (!tk) throw 0;
      if (tk.t === 'n') return tk.v;
      if (tk.t === '(') { var v = expr(); var c = next(); if (!c || c.t !== ')') throw 0; return v; }
      throw 0;
    }
    var v = expr();
    if (pos !== tokens.length) throw 0;
    return v;
  }
  function evaluate(s) {
    var n = normalize(s);
    if (!n || n.length > 80) return null;
    var tokens = tokenize(n);
    if (!tokens || !tokens.length) return null;
    try { var v = parse(tokens); return (typeof v === 'number' && isFinite(v)) ? v : null; }
    catch (e) { return null; }
  }
  var api = { normalize: normalize, evaluate: evaluate };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.PtEval = api;
})(typeof window !== 'undefined' ? window : this);
