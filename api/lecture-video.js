// 강의 영상(비공개 버킷 lecture-videos, 표 lecture_videos) — 서명 URL·삭제·목록 (2026-12-16)
// POST /api/lecture-video { action:'sign',   uid, videoId }  → { ok, url, expiresIn }   (관리자: 미리보기 · 학생: 공개 범위(lecture_access)에 든 영상만)
// POST /api/lecture-video { action:'my',     uid }           → { ok, videos:[{id,title,folder,duration_sec,size_bytes,created_at,last_pos_sec,max_pos_sec}] } (학생: 열람 가능한 영상 목록, 2026-12-16 2단계)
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
const CLASS_SLOTS = ['class_id','class_id2','class_id3','class_id4','class_id5','class_id6'];   // 학생↔반 슬롯 6개 (index.html CLASS_SLOTS 와 같다)

/* 오늘 날짜(한국) YYYY-MM-DD — open_from/open_until 판정용 */
function todayKST(){ return new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10); }

/* 학생이 볼 수 있는 영상 목록 계산. 폴더 권한은 하위 폴더·영상에 상속, 영상 권한은 추가. 반 소속은 슬롯 6개 전부.
   → [{ id, title, folder(경로 문자열), folder_id, duration_sec, size_bytes, created_at }] */
async function visibleVideos(key, uid){
  const u = (await sb(key, '/rest/v1/users?id=eq.' + uid + '&select=' + CLASS_SLOTS.join(',')))[0] || {};
  const myClasses = new Set(CLASS_SLOTS.map(k => u[k]).filter(Boolean));
  const today = todayKST();
  const acc = (await sb(key, '/rest/v1/lecture_access?select=folder_id,video_id,class_id,student_id,open_from,open_until'))
    .filter(a => (a.student_id === uid || (a.class_id && myClasses.has(a.class_id))) && (!a.open_from || a.open_from <= today) && (!a.open_until || a.open_until >= today));
  if(!acc.length) return [];
  const okFolders = new Set(acc.map(a => a.folder_id).filter(Boolean)), okVideos = new Set(acc.map(a => a.video_id).filter(Boolean));
  const folders = await sb(key, '/rest/v1/lecture_folders?select=id,parent_id,name');
  const fmap = new Map(folders.map(f => [f.id, f]));
  function chain(fid){ const out = []; let g = 0; while(fid && g++ < 50){ const f = fmap.get(fid); if(!f) break; out.push(f); fid = f.parent_id; } return out; }   // 자기 → 조상 순
  const videos = await sb(key, '/rest/v1/lecture_videos?select=id,folder_id,title,duration_sec,size_bytes,created_at&order=created_at.desc');
  return videos.filter(v => okVideos.has(v.id) || chain(v.folder_id).some(f => okFolders.has(f.id)))
    .map(v => ({ id:v.id, folder_id:v.folder_id, title:v.title, duration_sec:v.duration_sec, size_bytes:v.size_bytes, created_at:v.created_at,
      folder: chain(v.folder_id).reverse().map(f => f.name).join(' / ') }));
}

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

    /* my: 학생이 볼 수 있는 영상 목록 + 내 시청 기록 (관리자도 호출 가능하지만 자기 반이 없으니 보통 빈 목록) */
    if(body.action === 'my'){
      const vids = await visibleVideos(key, uid);
      const views = vids.length ? await sb(key, '/rest/v1/lecture_views?student_id=eq.' + uid + '&select=video_id,last_pos_sec,max_pos_sec,play_count') : [];
      const vm = new Map((views || []).map(x => [x.video_id, x]));
      res.status(200).json({ ok:true, videos: vids.map(v => { const w = vm.get(v.id); return Object.assign(v, { last_pos_sec: w ? w.last_pos_sec : 0, max_pos_sec: w ? w.max_pos_sec : 0, play_count: w ? w.play_count : 0 }); }) });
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
      /* 관리자는 전부, 학생은 공개 범위(lecture_access) 에 든 영상만 — 목록(my) 과 같은 판정 함수 */
      if(!isAdmin){
        if(user.role !== 'student'){ res.status(403).json({ ok:false, error:'권한 없음' }); return; }
        const ok = (await visibleVideos(key, uid)).some(x => x.id === vid);
        if(!ok){ res.status(403).json({ ok:false, error:'열람 권한이 없는 영상입니다' }); return; }
      }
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
