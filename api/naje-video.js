// 초중등 N제 해설영상(비공개 버킷 naje-videos) — 서명 URL 발급·목록
// POST /api/naje-video  { action:'sign', uid, problemId }   → { ok, url, expiresIn, path }   (problemId 대신 setId + no 도 됨)
// POST /api/naje-video  { action:'list', uid, prefix }      → { ok, files:[{name,size}] }  (관리자·데스크만)
// POST /api/naje-video  { action:'delete', uid, path }      → { ok, path, existed }       (관리자만 · 교체용: 지운 뒤 브라우저가 anon 으로 다시 올린다 · 2026-12-09)
// 영상 경로 규칙: {학년코드}{레벨}/w{주차2자리}/{요일idx}_{번호2자리}.mp4   예) e5A/w05/1_01.mp4 (초5A 5주차 월요일 1번)
//   학년코드 초5=e5 초6=e6 중1=m1 중2=m2 중3=m3 · 요일 0=일 1=월 2=화 3=수 4=목
// 환경변수 SUPABASE_SERVICE_KEY (Vercel 프로젝트 설정, 대시보드 API Keys 의 Secret key sb_secret_… 또는 옛 service_role) — 없으면 503
export const config = { maxDuration: 15 };

const SUPABASE_URL = 'https://qtpftloyumtffvgurvqv.supabase.co';
const BUCKET = 'naje-videos';
const SIGN_SECONDS = 3600;
const GRADE_CODE = { '초5':'e5', '초6':'e6', '중1':'m1', '중2':'m2', '중3':'m3' };
const PATH_RE = /^[em][1-6][ABC]?[12]?\/w\d{2}\/[0-4]_\d{2}\.mp4$/;   // 영상 경로 형식 (삭제 허용 범위)

export function videoPath(grade, level, week, dayIdx, dayNo){
  const g = GRADE_CODE[grade]; if(!g || week == null || dayIdx == null || dayNo == null) return null;
  return g + (level || '') + '/w' + String(week).padStart(2, '0') + '/' + dayIdx + '_' + String(dayNo).padStart(2, '0') + '.mp4';
}

async function sb(key, path, opt){
  opt = opt || {};
  /* 새 형식 키(sb_secret_…)는 apikey 헤더만, 옛 service_role JWT 는 Bearer 도 함께 */
  const auth = key.startsWith('sb_') ? { apikey: key } : { apikey: key, Authorization: 'Bearer ' + key };
  /* Content-Type 은 본문이 있을 때만 — Storage 는 본문 없는 DELETE 에 JSON 헤더가 붙으면 'Body cannot be empty' 로 거부한다 (2026-12-09) */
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
  if(!/^[0-9a-f-]{36}$/.test(uid)){ res.status(400).json({ ok:false, error:'uid' }); return; }
  try {
    const users = await sb(key, '/rest/v1/users?id=eq.' + uid + '&select=id,role,status,deleted_at');
    const user = users && users[0];
    if(!user || user.deleted_at || (user.status && !['active', 'approved'].includes(user.status))){ res.status(403).json({ ok:false, error:'계정 없음' }); return; }
    const staff = ['admin', 'desk', 'teacher', 'master'].includes(user.role);

    /* delete: 해설영상 교체의 앞단. 관리자 화면(index.html admNv*)이 [교체] 를 켠 파일만 보낸다.
       비공개 버킷은 anon 이 덮어쓰기(x-upsert)를 못 하므로 서비스 롤로 지우고, 브라우저가 insert 정책으로 새 파일을 올린다 */
    if(body.action === 'delete'){
      if(user.role !== 'admin'){ res.status(403).json({ ok:false, error:'관리자만 가능합니다' }); return; }
      const path = String(body.path || '');
      if(!PATH_RE.test(path)){ res.status(400).json({ ok:false, error:'경로 형식이 아닙니다', path }); return; }
      let existed = true;
      try { await sb(key, '/storage/v1/object/' + BUCKET + '/' + path, { method:'DELETE' }); }
      catch(e){ if(/not found|404/i.test(e.message)) existed = false; else throw e; }
      res.status(200).json({ ok:true, path, existed });
      return;
    }

    if(body.action === 'list'){
      if(!staff){ res.status(403).json({ ok:false, error:'권한 없음' }); return; }
      const prefix = String(body.prefix || '').replace(/[^0-9A-Za-z_\/.-]/g, '');
      const files = await sb(key, '/storage/v1/object/list/' + BUCKET, { method:'POST', body:{ prefix, limit:1000, offset:0, sortBy:{ column:'name', order:'asc' } } });
      res.status(200).json({ ok:true, prefix, files:(files || []).map(f => ({ name:f.name, size:f.metadata && f.metadata.size })) });
      return;
    }

    /* sign: 문항 → 세트(학년·레벨·주차) → 경로 → 서명. 문항은 problemId 또는 (setId + no: 문항 번호) 로 고른다 */
    const pid = String(body.problemId || '');
    const sid = String(body.setId || ''), no = parseInt(body.no, 10);
    let probs;
    if(pid){
      if(!/^[0-9a-f-]{36}$/.test(pid)){ res.status(400).json({ ok:false, error:'problemId' }); return; }
      probs = await sb(key, '/rest/v1/naje_problems?id=eq.' + pid + '&select=id,set_id,day_idx,day_number');
    } else {
      if(!/^[0-9a-f-]{36}$/.test(sid) || !(no >= 1 && no <= 999)){ res.status(400).json({ ok:false, error:'problemId 또는 setId+no' }); return; }
      probs = await sb(key, '/rest/v1/naje_problems?set_id=eq.' + sid + '&problem_number=eq.' + no + '&select=id,set_id,day_idx,day_number');
    }
    const p = probs && probs[0];
    if(!p || p.day_idx == null){ res.status(404).json({ ok:false, error:'초중등 문항이 아닙니다' }); return; }
    const sets = await sb(key, '/rest/v1/naje_sets?id=eq.' + p.set_id + '&select=id,course,target_grade,level,week_number');
    const s = sets && sets[0];
    if(!s || s.course !== 'mid'){ res.status(404).json({ ok:false, error:'초중등 N제가 아닙니다' }); return; }
    const path = videoPath(s.target_grade, s.level, s.week_number, p.day_idx, p.day_number);
    if(!path){ res.status(404).json({ ok:false, error:'경로를 만들 수 없습니다 (주차·레벨 확인)' }); return; }
    let signed;
    try { signed = await sb(key, '/storage/v1/object/sign/' + BUCKET + '/' + path, { method:'POST', body:{ expiresIn: SIGN_SECONDS } }); }
    catch(e){ res.status(404).json({ ok:false, error:'영상 없음', path, detail:e.message }); return; }
    res.status(200).json({ ok:true, path, expiresIn: SIGN_SECONDS, url: SUPABASE_URL + '/storage/v1' + signed.signedURL });
  } catch(e){
    res.status(500).json({ ok:false, error: e.message || String(e) });
  }
}
