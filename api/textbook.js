// 교재 아카이브(비공개 버킷 textbooks, 표 textbooks·textbook_files·textbook_uses·textbook_downloads) — 2026-12-16
// POST /api/textbook { action:'sign',   uid, fileId }      → { ok, url, fileName }  (교직원: 본인 교재·관리자는 바로, 그 외는 사용 신청(textbook_uses)이 있어야. 본인·관리자가 아니면 다운로드 기록을 남긴다)
// POST /api/textbook { action:'delete', uid, fileId }      → { ok, existed }        (교재 주인·관리자: 파일만 지움. 표는 브라우저가 처리 — 교체 앞단에도 씀)
// POST /api/textbook { action:'delete_textbook', uid, textbookId } → { ok, files }  (교재 주인·관리자: 신청 기록이 없을 때만. 파일 전부 + 표 행 삭제)
// POST /api/textbook { action:'cleanup', uid }             → { ok, total, removed } (관리자: 표에 없는 파일 삭제)
// 교재 신청서 첨부(비공개 버킷 textbook-orders, 표 textbook_order_files) — 2026-12-16
// POST { action:'order_sign', uid, fileId }        → { ok, url, fileName }  (접수자·관리자·신청 분원(신청자 또는 같은 분원))
// POST { action:'order_file_delete', uid, fileId } → { ok }                 (관리자 언제나 · 신청자는 신청 상태에서만)
// POST { action:'order_delete', uid, orderId }     → { ok, files }          (화면 odCanDelete 와 같은 규칙, 첨부 파일까지 삭제)
// POST /api/textbook { action:'delete_cover', uid, textbookId, path? } → { ok } (교재 주인·관리자: path 가 있으면 그 옛 표지 파일만(교체 뒤 정리), 없으면 현재 표지 파일 삭제 + cover_path null)
// 환경변수 SUPABASE_SERVICE_KEY (api/lecture-video.js 와 같은 키)
export const config = { maxDuration: 15 };

const SUPABASE_URL = 'https://qtpftloyumtffvgurvqv.supabase.co';
const BUCKET = 'textbooks';
const COVER_BUCKET = 'textbook-covers';   // 공개 버킷(표지 이미지, 교재당 1장)
const ORD_BUCKET = 'textbook-orders';     // 비공개 버킷(신청서 첨부: 교재·표지 hwp/pdf)
const SIGN_SECONDS = 600;
const UUID_RE = /^[0-9a-f-]{36}$/;
const STAFF = ['teacher', 'vice_director', 'admin'];

async function sb(key, path, opt){
  opt = opt || {};
  const auth = key.startsWith('sb_') ? { apikey: key } : { apikey: key, Authorization: 'Bearer ' + key };
  const r = await fetch(SUPABASE_URL + path, { method: opt.method || 'GET', body: opt.body ? JSON.stringify(opt.body) : undefined,
    headers: Object.assign(auth, opt.body ? { 'Content-Type': 'application/json' } : {}, opt.headers || {}) });
  const text = await r.text(); let data = null; try { data = text ? JSON.parse(text) : null; } catch(e){ data = text; }
  if(!r.ok) throw new Error((data && (data.message || data.error)) || ('HTTP ' + r.status));
  return data;
}
async function removeObjects(key, paths){
  if(!paths.length) return;
  await sb(key, '/storage/v1/object/' + BUCKET, { method:'DELETE', body:{ prefixes: paths } });
}
async function listAll(key){ /* 버킷 전체 파일 경로 (폴더 = 교재 id) */
  const out = [];
  const tops = await sb(key, '/storage/v1/object/list/' + BUCKET, { method:'POST', body:{ prefix:'', limit:1000, offset:0 } });
  for(const t of (tops || [])){
    if(t.id){ out.push(t.name); continue; }               // 최상위 파일
    const inner = await sb(key, '/storage/v1/object/list/' + BUCKET, { method:'POST', body:{ prefix: t.name + '/', limit:1000, offset:0 } });
    (inner || []).forEach(f => { if(f.id) out.push(t.name + '/' + f.name); });
  }
  return out;
}

export default async function handler(req, res){
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  if(req.method === 'OPTIONS'){ res.status(204).end(); return; }
  if(req.method !== 'POST'){ res.status(405).json({ ok:false, error:'POST only' }); return; }
  const key = process.env.SUPABASE_SERVICE_KEY;
  if(!key){ res.status(503).json({ ok:false, error:'SUPABASE_SERVICE_KEY 가 설정되지 않았습니다' }); return; }
  const body = (typeof req.body === 'string') ? JSON.parse(req.body || '{}') : (req.body || {});
  const uid = String(body.uid || '');
  if(!UUID_RE.test(uid)){ res.status(400).json({ ok:false, error:'uid' }); return; }
  try {
    const users = await sb(key, '/rest/v1/users?id=eq.' + uid + '&select=id,role,status,deleted_at,branch_id,permissions');
    const user = users && users[0];
    if(!user || user.deleted_at || (user.status && !['active', 'approved'].includes(user.status))){ res.status(403).json({ ok:false, error:'계정 없음' }); return; }
    if(!STAFF.includes(user.role)){ res.status(403).json({ ok:false, error:'선생님·관리자만 사용할 수 있습니다' }); return; }
    const isAdmin = user.role === 'admin';

    if(body.action === 'cleanup'){
      if(!isAdmin){ res.status(403).json({ ok:false, error:'관리자만 가능합니다' }); return; }
      const files = await listAll(key);
      const rows = await sb(key, '/rest/v1/textbook_files?select=storage_path');
      const keep = new Set((rows || []).map(r => r.storage_path));
      const orphans = files.filter(n => !keep.has(n));
      await removeObjects(key, orphans);
      res.status(200).json({ ok:true, total: files.length, removed: orphans });
      return;
    }

    if(body.action === 'delete_textbook'){
      const tid = String(body.textbookId || '');
      if(!UUID_RE.test(tid)){ res.status(400).json({ ok:false, error:'textbookId' }); return; }
      const tb = (await sb(key, '/rest/v1/textbooks?id=eq.' + tid + '&select=id,owner_id,cover_path'))[0];
      if(!tb){ res.status(404).json({ ok:false, error:'교재 없음' }); return; }
      if(!isAdmin && tb.owner_id !== uid){ res.status(403).json({ ok:false, error:'본인 교재만 지울 수 있습니다' }); return; }
      const uses = await sb(key, '/rest/v1/textbook_uses?textbook_id=eq.' + tid + '&select=user_id&limit=1');
      if(uses && uses.length){ res.status(409).json({ ok:false, error:'사용 신청 기록이 있는 교재는 지울 수 없습니다. 숨김으로 바꿔 주세요.' }); return; }
      const files = await sb(key, '/rest/v1/textbook_files?textbook_id=eq.' + tid + '&select=storage_path');
      await removeObjects(key, (files || []).map(f => f.storage_path));
      if(tb.cover_path){ try { await sb(key, '/storage/v1/object/' + COVER_BUCKET + '/' + tb.cover_path, { method:'DELETE' }); } catch(e){ /* 표지가 이미 없어도 교재 삭제는 진행 */ } }
      await sb(key, '/rest/v1/textbooks?id=eq.' + tid, { method:'DELETE' });   // files 행은 cascade
      res.status(200).json({ ok:true, files:(files || []).length });
      return;
    }

    if(body.action === 'delete_cover'){
      const tid = String(body.textbookId || '');
      if(!UUID_RE.test(tid)){ res.status(400).json({ ok:false, error:'textbookId' }); return; }
      const tb = (await sb(key, '/rest/v1/textbooks?id=eq.' + tid + '&select=id,owner_id,cover_path'))[0];
      if(!tb){ res.status(404).json({ ok:false, error:'교재 없음' }); return; }
      if(!isAdmin && tb.owner_id !== uid){ res.status(403).json({ ok:false, error:'본인 교재만 가능합니다' }); return; }
      const old = body.path ? String(body.path) : '';
      if(old){   /* 교체 뒤 옛 파일 정리 — 그 교재 폴더 안 파일만, 현재 표지는 건드리지 않는다 */
        if(old.indexOf(tid + '/') !== 0 || old.indexOf('..') >= 0){ res.status(400).json({ ok:false, error:'path' }); return; }
        if(old === tb.cover_path){ res.status(409).json({ ok:false, error:'현재 표지입니다' }); return; }
        try { await sb(key, '/storage/v1/object/' + COVER_BUCKET + '/' + old, { method:'DELETE' }); } catch(e){ if(!/not found|404/i.test(e.message)) throw e; }
        res.status(200).json({ ok:true }); return;
      }
      if(tb.cover_path){ try { await sb(key, '/storage/v1/object/' + COVER_BUCKET + '/' + tb.cover_path, { method:'DELETE' }); } catch(e){ if(!/not found|404/i.test(e.message)) throw e; } }
      await sb(key, '/rest/v1/textbooks?id=eq.' + tid, { method:'PATCH', body:{ cover_path: null, updated_at: new Date().toISOString() }, headers:{ Prefer:'return=minimal' } });
      res.status(200).json({ ok:true }); return;
    }

    /* ── 교재 신청서 첨부 ── */
    const isReceiver = isAdmin || !!(user.permissions && user.permissions.textbook_receiver);
    const orderMine = (o) => o.requested_by === uid || (o.branch_id && o.branch_id === user.branch_id);
    if(body.action === 'order_sign' || body.action === 'order_file_delete'){
      const ofid = String(body.fileId || '');
      if(!UUID_RE.test(ofid)){ res.status(400).json({ ok:false, error:'fileId' }); return; }
      const of = (await sb(key, '/rest/v1/textbook_order_files?id=eq.' + ofid + '&select=id,order_id,storage_path,file_name'))[0];
      if(!of){ res.status(404).json({ ok:false, error:'첨부 없음(표)' }); return; }
      const od = (await sb(key, '/rest/v1/textbook_orders?id=eq.' + of.order_id + '&select=id,requested_by,branch_id,status'))[0];
      if(!od){ res.status(404).json({ ok:false, error:'신청서 없음' }); return; }
      if(body.action === 'order_sign'){
        if(!(isReceiver || orderMine(od))){ res.status(403).json({ ok:false, error:'접수자·관리자·신청 분원만 내려받을 수 있습니다' }); return; }
        let signed;
        try { signed = await sb(key, '/storage/v1/object/sign/' + ORD_BUCKET + '/' + of.storage_path, { method:'POST', body:{ expiresIn: SIGN_SECONDS } }); }
        catch(e){ res.status(404).json({ ok:false, error:'파일 없음', detail:e.message }); return; }
        res.status(200).json({ ok:true, fileName: of.file_name, url: SUPABASE_URL + '/storage/v1' + signed.signedURL + '&download=' + encodeURIComponent(of.file_name) });
        return;
      }
      if(!(isAdmin || (od.requested_by === uid && od.status === 'requested'))){ res.status(403).json({ ok:false, error:'신청자가 신청 상태에서만 지울 수 있습니다' }); return; }
      try { await sb(key, '/storage/v1/object/' + ORD_BUCKET + '/' + of.storage_path, { method:'DELETE' }); } catch(e){ if(!/not found|404/i.test(e.message)) throw e; }
      await sb(key, '/rest/v1/textbook_order_files?id=eq.' + ofid, { method:'DELETE' });
      res.status(200).json({ ok:true }); return;
    }
    if(body.action === 'order_delete'){
      const oid = String(body.orderId || '');
      if(!UUID_RE.test(oid)){ res.status(400).json({ ok:false, error:'orderId' }); return; }
      const od = (await sb(key, '/rest/v1/textbook_orders?id=eq.' + oid + '&select=id,requested_by,branch_id,status'))[0];
      if(!od){ res.status(404).json({ ok:false, error:'신청서 없음' }); return; }
      const can = isAdmin || (orderMine(od) && (od.status === 'requested' || od.status === 'rejected')) || (isReceiver && (od.status === 'rejected' || od.status === 'received'));
      if(!can){ res.status(403).json({ ok:false, error:'지울 수 없는 상태입니다' }); return; }
      const ofs = await sb(key, '/rest/v1/textbook_order_files?order_id=eq.' + oid + '&select=storage_path');
      if(ofs && ofs.length) await sb(key, '/storage/v1/object/' + ORD_BUCKET, { method:'DELETE', body:{ prefixes: ofs.map(f => f.storage_path) } });
      await sb(key, '/rest/v1/textbook_orders?id=eq.' + oid, { method:'DELETE' });   // items·files 행은 cascade
      res.status(200).json({ ok:true, files:(ofs || []).length }); return;
    }

    /* sign · delete: 파일 id → 표에서 경로·교재를 읽는다 */
    const fid = String(body.fileId || '');
    if(!UUID_RE.test(fid)){ res.status(400).json({ ok:false, error:'fileId' }); return; }
    const f = (await sb(key, '/rest/v1/textbook_files?id=eq.' + fid + '&select=id,textbook_id,storage_path,file_name'))[0];
    if(!f){ res.status(404).json({ ok:false, error:'파일 없음(표)' }); return; }
    const tb = (await sb(key, '/rest/v1/textbooks?id=eq.' + f.textbook_id + '&select=id,owner_id,status'))[0];
    if(!tb){ res.status(404).json({ ok:false, error:'교재 없음' }); return; }
    const isOwner = tb.owner_id === uid;

    if(body.action === 'delete'){
      if(!isAdmin && !isOwner){ res.status(403).json({ ok:false, error:'본인 교재만 가능합니다' }); return; }
      let existed = true;
      try { await sb(key, '/storage/v1/object/' + BUCKET + '/' + f.storage_path, { method:'DELETE' }); }
      catch(e){ if(/not found|404/i.test(e.message)) existed = false; else throw e; }
      res.status(200).json({ ok:true, existed });
      return;
    }

    if(body.action === 'sign'){
      if(!isAdmin && !isOwner){
        if(tb.status !== 'active'){ res.status(403).json({ ok:false, error:'숨김 처리된 교재입니다' }); return; }
        const uses = await sb(key, '/rest/v1/textbook_uses?textbook_id=eq.' + tb.id + '&user_id=eq.' + uid + '&select=user_id');
        if(!uses || !uses.length){ res.status(403).json({ ok:false, error:'먼저 [사용 신청]을 눌러 주세요' }); return; }
      }
      let signed;
      try { signed = await sb(key, '/storage/v1/object/sign/' + BUCKET + '/' + f.storage_path, { method:'POST', body:{ expiresIn: SIGN_SECONDS } }); }
      catch(e){ res.status(404).json({ ok:false, error:'파일 없음', detail:e.message }); return; }
      if(!isAdmin && !isOwner){   /* 다운로드 기록 — 수수료 산정 근거. 본인·관리자 미리보기는 세지 않는다 */
        await sb(key, '/rest/v1/textbook_downloads', { method:'POST', body:{ textbook_id: tb.id, file_id: f.id, user_id: uid, branch_id: user.branch_id || null }, headers:{ Prefer:'return=minimal' } });
      }
      res.status(200).json({ ok:true, fileName: f.file_name, counted: !isAdmin && !isOwner, url: SUPABASE_URL + '/storage/v1' + signed.signedURL + '&download=' + encodeURIComponent(f.file_name) });
      return;
    }
    res.status(400).json({ ok:false, error:'action' });
  } catch(e){
    res.status(500).json({ ok:false, error: e.message || String(e) });
  }
}
