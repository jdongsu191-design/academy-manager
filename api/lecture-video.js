// 강의 영상(비공개 버킷 lecture-videos, 표 lecture_videos) — 서명 URL·삭제·목록 (2026-12-16)
// POST /api/lecture-video { action:'sign',   uid, videoId }  → { ok, url, expiresIn }   (관리자: 미리보기 · 학생 열람은 다음 단계에서 권한 검사 추가)
// POST /api/lecture-video { action:'delete', uid, videoId }  → { ok, existed }          (관리자만 · 교체 앞단 또는 영상 삭제. 파일만 지우고 표는 브라우저가 처리)
// POST /api/lecture-video { action:'list',   uid, prefix }   → { ok, files:[{name,size}] } (관리자만 · 표와 버킷 대조용)
// POST /api/lecture-video { action:'cleanup', uid }          → { ok, total, removed:[] }     (관리자만 · 표에 없는 파일 삭제)
// 파일 경로 = lecture_videos.storage_path ({영상 id}.mp4) — 브라우저가 보낸 경로를 믿지 않고 표에서 다시 읽는다
// 환경변수 SUPABASE_SERVICE_KEY (api/naje-video.js 와 같은 키) — 없으면 503
export const config = { maxDuration: 15 };

const SUPABASE_URL = 'https://qtpftloyumtffvgurvqv.supabase.co';
const BUCKET = 'lecture-videos';
const SIGN_SECONDS = 3600;
const UUID_RE = /^[0-9a-f-]{36}$/;

async function sb(key, path, opt){
  opt = opt || {};
  const auth = key.startsWith('sb_') ? { apikey: key } : { apikey: key, Authorization: 'Bearer ' + key };
  const r = await fetch(SUPABASE_URL + path, { method: opt.method || 'GET', body: opt.body ? JSON.stringify(opt.body) : undefined,
    headers: Object.assign(auth, opt.body ? { 'Content-Type': 'application/json' } : {}, opt.headers || {}) });
  const text = await r.text(); let data = null; try { data = text ? JSON.parse(text) : null; } catch(e){ data = text; }
  if(!r.ok) throw new Error((data && (data.message || data.error)) || ('HTTP ' + r.status));
  return data;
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
    const users = await sb(key, '/rest/v1/users?id=eq.' + uid + '&select=id,role,status,deleted_at');
    const user = users && users[0];
    if(!user || user.deleted_at || (user.status && !['active', 'approved'].includes(user.status))){ res.status(403).json({ ok:false, error:'계정 없음' }); return; }
    const isAdmin = user.role === 'admin';

    if(body.action === 'list'){
      if(!isAdmin){ res.status(403).json({ ok:false, error:'관리자만 가능합니다' }); return; }
      const prefix = String(body.prefix || '').replace(/[^0-9A-Za-z_\/.-]/g, '');
      const files = await sb(key, '/storage/v1/object/list/' + BUCKET, { method:'POST', body:{ prefix, limit:1000, offset:0, sortBy:{ column:'name', order:'asc' } } });
      res.status(200).json({ ok:true, files:(files || []).map(f => ({ name:f.name, size:f.metadata && f.metadata.size })) });
      return;
    }

    /* cleanup: 표에 없는 파일 삭제 (관리자만). 올리다 끊긴 파일·기록 실패 잔여물 정리 */
    if(body.action === 'cleanup'){
      if(!isAdmin){ res.status(403).json({ ok:false, error:'관리자만 가능합니다' }); return; }
      const files = await sb(key, '/storage/v1/object/list/' + BUCKET, { method:'POST', body:{ prefix:'', limit:1000, offset:0 } });
      const rows = await sb(key, '/rest/v1/lecture_videos?select=storage_path');
      const keep = new Set((rows || []).map(r => r.storage_path));
      const orphans = (files || []).map(f => f.name).filter(n => n && !keep.has(n));
      if(orphans.length) await sb(key, '/storage/v1/object/' + BUCKET, { method:'DELETE', body:{ prefixes: orphans } });
      res.status(200).json({ ok:true, total:(files || []).length, removed: orphans });
      return;
    }

    /* sign · delete: 영상 id → 표에서 경로를 읽는다 */
    const vid = String(body.videoId || '');
    if(!UUID_RE.test(vid)){ res.status(400).json({ ok:false, error:'videoId' }); return; }
    const rows = await sb(key, '/rest/v1/lecture_videos?id=eq.' + vid + '&select=id,storage_path');
    const v = rows && rows[0];
    if(!v){ res.status(404).json({ ok:false, error:'영상 없음(표)' }); return; }

    if(body.action === 'delete'){
      if(!isAdmin){ res.status(403).json({ ok:false, error:'관리자만 가능합니다' }); return; }
      let existed = true;
      try { await sb(key, '/storage/v1/object/' + BUCKET + '/' + v.storage_path, { method:'DELETE' }); }
      catch(e){ if(/not found|404/i.test(e.message)) existed = false; else throw e; }
      res.status(200).json({ ok:true, existed });
      return;
    }

    if(body.action === 'sign'){
      /* 1단계: 관리자만. 학생 열람은 공개 범위 표가 생기면 여기서 검사한다 */
      if(!isAdmin){ res.status(403).json({ ok:false, error:'관리자만 가능합니다' }); return; }
      let signed;
      try { signed = await sb(key, '/storage/v1/object/sign/' + BUCKET + '/' + v.storage_path, { method:'POST', body:{ expiresIn: SIGN_SECONDS } }); }
      catch(e){ res.status(404).json({ ok:false, error:'파일 없음', detail:e.message }); return; }
      res.status(200).json({ ok:true, expiresIn: SIGN_SECONDS, url: SUPABASE_URL + '/storage/v1' + signed.signedURL });
      return;
    }
    res.status(400).json({ ok:false, error:'action' });
  } catch(e){
    res.status(500).json({ ok:false, error: e.message || String(e) });
  }
}
