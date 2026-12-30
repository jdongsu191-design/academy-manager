/* BMAPS 공용 — 학생 화면 미리보기(preview.html) 안에서만 동작하는 '학생으로 보기' (2026-12-23)
   · preview.html 이 iframe 으로 학생 페이지를 열 때 주소에 ?preview_as=<학생id> 를 붙인다.
   · 이 스크립트는 (1) 부모 창이 같은 도메인의 /preview.html 일 때만 그 id 를 받아 이 탭의 sessionStorage 에 두고,
     (2) 페이지가 localStorage.getItem('savedUserId') 로 읽는 저장 로그인 ID 를 그 학생 id 로 바꿔 준다.
     관리자 창의 localStorage(실제 로그인)는 전혀 건드리지 않는다. 페이지 코드는 무수정.
   · 주소에 id 만 붙여서 직접 열면(부모가 preview.html 이 아니면) 아무 일도 하지 않는다.
   · 미리보기 안에서 로그인/로그아웃을 하면 localStorage 대신 sessionStorage 의 미리보기 id 가 바뀐다.
   ⚠ 반드시 다른 스크립트보다 먼저(head 맨 앞) 실행돼야 한다. */
(function () {
  'use strict';
  var KEY = 'bmaps_preview_uid';
  var inPreview = false;
  try {
    inPreview = window.parent !== window && window.parent.location.origin === location.origin
      && /\/preview\.html$/.test(window.parent.location.pathname);
  } catch (e) { inPreview = false; }

  var q = null;
  try { q = new URLSearchParams(location.search); } catch (e) {}
  var p = q && q.get('preview_as');
  if (p != null) {
    if (inPreview && /^[0-9a-f-]{36}$/i.test(p)) { try { sessionStorage.setItem(KEY, p); } catch (e) {} }
    try {
      q.delete('preview_as');
      var s = q.toString();
      history.replaceState(null, '', location.pathname + (s ? '?' + s : '') + location.hash);
    } catch (e) {}
  }

  var uid = null;
  try { uid = sessionStorage.getItem(KEY); } catch (e) {}
  if (!uid) return;
  if (!inPreview) { try { sessionStorage.removeItem(KEY); } catch (e) {} return; }

  window.BMAPS_PREVIEW_UID = uid;
  try { document.documentElement.classList.add('bmaps-preview'); } catch (e) {}

  var proto = Storage.prototype, gi = proto.getItem, si = proto.setItem, ri = proto.removeItem;
  function isLocalSaved(self, k) { return k === 'savedUserId' && self === window.localStorage; }
  proto.getItem = function (k) { if (isLocalSaved(this, k)) return gi.call(window.sessionStorage, KEY); return gi.apply(this, arguments); };
  proto.setItem = function (k, v) { if (isLocalSaved(this, k)) return si.call(window.sessionStorage, KEY, String(v)); return si.apply(this, arguments); };
  proto.removeItem = function (k) { if (isLocalSaved(this, k)) return ri.call(window.sessionStorage, KEY); return ri.apply(this, arguments); };

  /* 미리보기 안에서 열린 새 창(window.open)은 미리보기 밖이라 관리자 계정으로 뜬다 — 부모에게 알려 안내만 한다 */
  try { window.parent.postMessage({ type: 'bmaps-preview-ready', uid: uid, href: location.href }, location.origin); } catch (e) {}
})();
