"""초중등 N제 해설영상 일괄 적재 — 공유 폴더의 mp4 를 Supabase Storage 비공개 버킷(naje-videos)에 올린다.

경로 규칙(api/naje-video.js 와 동일): {학년코드}{레벨}/w{주차2자리}/{요일idx}_{번호2자리}.mp4
  파일명 예) 초5A_5주차_월요일_01번_해설.mp4 → e5A/w05/1_01.mp4
사용:
  python tools/naje/upload_videos.py --root "N:/.../2027년 일일N제(중등)" --dry-run        # 파일 수·경로만 확인
  python tools/naje/upload_videos.py --root "N:/.../초5 완료/5주차/해설영상"                 # 실제 업로드
  python tools/naje/upload_videos.py --root ... --threads 6 --manifest uploaded.json      # 재개 가능(올린 키는 건너뜀)
anon 키 + storage insert 정책으로 올린다. 덮어쓰기(x-upsert)는 읽기 권한이 필요해 비공개 버킷에서 거부되므로 쓰지 않는다 →
이미 있는 경로(409)는 건너뛰고 매니페스트에 적는다. 후수정 영상 교체는 서비스 롤로 도는 관리자 업로드(api/naje-video.js)로 한다.
"""
import argparse, json, os, re, sys, time, threading
from concurrent.futures import ThreadPoolExecutor, as_completed
from urllib import request, error

SUPABASE_URL = 'https://qtpftloyumtffvgurvqv.supabase.co'
ANON_KEY = 'sb_publishable_XGP9n-2fuBQFuJlAA5MJ8w_R8JYIi9O'
BUCKET = 'naje-videos'
GRADE_CODE = {'초5':'e5', '초6':'e6', '중1':'m1', '중2':'m2', '중3':'m3'}
DAYS = '일월화수목'
NAME_RE = re.compile(r'^(초[56]|중[123])([ABC][12]?)?_(\d{1,2})주차_([일월화수목])요일_(\d{1,2})번')

def key_for(filename):
    m = NAME_RE.match(filename)
    if not m: return None
    grade, level, week, day, no = m.groups()
    return f"{GRADE_CODE[grade]}{level or ''}/w{int(week):02d}/{DAYS.index(day)}_{int(no):02d}.mp4"

def scan(root):
    items, bad = [], []
    for dp, _, fs in os.walk(root):
        for f in fs:
            if not f.lower().endswith('.mp4'): continue
            k = key_for(f)
            (items if k else bad).append((os.path.join(dp, f), k))
    return items, bad

def upload(path, key):
    data = open(path, 'rb').read()
    req = request.Request(f"{SUPABASE_URL}/storage/v1/object/{BUCKET}/{key}", data=data, method='POST',
        headers={'apikey': ANON_KEY, 'Content-Type': 'video/mp4', 'Cache-Control': 'max-age=3600'})
    for attempt in range(3):
        try:
            with request.urlopen(req, timeout=120) as r: return r.status, len(data)
        except error.HTTPError as e:
            body = e.read().decode('utf-8', 'replace')[:200]
            if e.code == 409 or 'already exists' in body or 'Duplicate' in body: return 'exists', len(data)
            if e.code in (400, 403): raise RuntimeError(f"{e.code} {body}")
            last = f"{e.code} {body}"
        except Exception as e: last = str(e)
        time.sleep(2 * (attempt + 1))
    raise RuntimeError(last)

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--root', required=True); ap.add_argument('--dry-run', action='store_true')
    ap.add_argument('--threads', type=int, default=6); ap.add_argument('--manifest', default='naje_videos_uploaded.json')
    a = ap.parse_args()
    items, bad = scan(a.root)
    print(f"mp4 {len(items)}개 (규칙 불일치 {len(bad)}개) · 총 {sum(os.path.getsize(p) for p,_ in items)/1e6:.0f} MB")
    for p, _ in bad[:10]: print('  규칙 불일치:', os.path.basename(p))
    dup = {}
    for p, k in items: dup.setdefault(k, []).append(p)
    for k, ps in dup.items():
        if len(ps) > 1: print('  ⚠ 같은 경로 중복:', k, [os.path.basename(x) for x in ps])
    if a.dry_run:
        for p, k in items[:5]: print('  예)', os.path.basename(p), '→', k)
        return
    done = set(json.load(open(a.manifest, encoding='utf-8'))) if os.path.exists(a.manifest) else set()
    todo = [(p, k) for p, k in items if k not in done]
    print(f"올릴 파일 {len(todo)}개 (매니페스트에 이미 {len(done)}개)")
    lock = threading.Lock(); ok = fail = skipped = 0; t0 = time.time()
    def save():
        json.dump(sorted(done), open(a.manifest, 'w', encoding='utf-8'), ensure_ascii=False, indent=0)
    with ThreadPoolExecutor(max_workers=a.threads) as ex:
        futs = {ex.submit(upload, p, k): (p, k) for p, k in todo}
        for i, f in enumerate(as_completed(futs), 1):
            p, k = futs[f]
            try:
                st, _ = f.result()
                with lock:
                    done.add(k)
                    if st == 'exists': skipped += 1
                    else: ok += 1
                if i % 20 == 0:
                    with lock: save()
                    print(f"  {i}/{len(todo)} · {time.time()-t0:.0f}초")
            except Exception as e:
                fail += 1; print('  ✘', os.path.basename(p), e)
    save()
    print(f"완료 {ok}개 · 이미 있어 건너뜀 {skipped}개 · 실패 {fail}개 · {time.time()-t0:.0f}초 · 매니페스트 {a.manifest}")

if __name__ == '__main__': main()
