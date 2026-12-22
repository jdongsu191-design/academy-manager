"""초중등(초5~중3) 일일N제 일괄 등록 — 공유 폴더의 `_변형.pdf` 를 글자층(PyMuPDF)으로 읽어 BMAPS 에 세트·문항을 넣는다 (2026-12-22).

Codex 처리기 없이 돈다. 규칙은 nje.html 의 브라우저 파서(njMidParse)와 같다:
  - 문항 번호·요일·유형·난이도·빠른정답·해설 정답 = 글자층 (tools/ko-codex/naje_mid.inspect_mid + 빠른정답 표 파서)
  - 자르기 = 열(가운데 세로선) 기준, 위는 번호 글자 바로 위, 아래는 본문 마지막 글자 아래 첫 빈 띠(픽셀 훑기)
  - 저장 = naje_sets 1행 + naje_problems 60행 + 이미지는 공개 버킷 homework-photos 의 naje/{set_id}/{번호}.jpg (nje.html 과 같은 자리)

사용:
  python -X utf8 tools/naje/register_mid.py --dry-run --only "초5A 1주차"      # DB 안 건드리고 잘린 이미지만 out/ 에 저장
  python -X utf8 tools/naje/register_mid.py --apply --only "초5A 1주차"        # 1개 실제 등록
  python -X utf8 tools/naje/register_mid.py --apply                           # 전체 (이미 있는 세트는 건너뜀, 다시 실행해도 안전)

전제: Supabase 키는 index.html 의 SUPABASE_URL/SUPABASE_KEY(공개 키)를 읽는다. 초6의 `초6A`·`초6B` 폴더는 주차 폴더의 복사본이라 건너뛴다.
"""
import argparse, io, json, os, re, sys, time, unicodedata, urllib.request, urllib.parse, urllib.error
import pymupdf as fitz
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(HERE))
sys.path.insert(0, os.path.join(REPO, 'tools', 'ko-codex'))
from naje_mid import inspect_mid, clean, DAYS  # noqa: E402

ROOT_DEFAULT = r'N:/공유/공유받은/베스티안00/00 베스티안 공용/014 일일N제/2027년 일일N제(중등)'
ADMIN_ID = '46c806cb-16e7-4c85-ba10-287c418820dc'
BUCKET, PATH = 'homework-photos', 'naje'
SCALE = 3.0          # 렌더 배율 (브라우저는 4.0 — 용량을 생각해 3.0, 216dpi)
JPEG_Q = 88
NFC = lambda s: unicodedata.normalize('NFC', s)

# ── Supabase REST (공개 키, RLS 없음) ──────────────────────────
def load_keys():
    s = open(os.path.join(REPO, 'index.html'), encoding='utf-8').read()
    url = re.search(r"const SUPABASE_URL = '([^']+)'", s)[1]
    key = re.search(r"const SUPABASE_KEY = '([^']+)'", s)[1]
    return url, key
SB_URL, SB_KEY = load_keys()

def sb(method, path, body=None, headers=None, raw=None, retries=3):
    h = {'apikey': SB_KEY, 'Authorization': 'Bearer ' + SB_KEY}
    if headers: h.update(headers)
    data = raw if raw is not None else (json.dumps(body, ensure_ascii=False).encode('utf-8') if body is not None else None)
    if body is not None: h['Content-Type'] = 'application/json'
    for i in range(retries):
        try:
            req = urllib.request.Request(SB_URL + path, data=data, method=method, headers=h)
            with urllib.request.urlopen(req, timeout=120) as r:
                t = r.read().decode('utf-8')
                return json.loads(t) if t and r.headers.get('Content-Type', '').startswith('application/json') else t
        except urllib.error.HTTPError as e:
            msg = e.read().decode('utf-8', 'replace')
            if e.code in (409,) or i == retries - 1 or e.code < 500:
                raise RuntimeError(f'{method} {path} → {e.code} {msg[:300]}')
            time.sleep(2 * (i + 1))
        except (urllib.error.URLError, TimeoutError) as e:
            if i == retries - 1: raise
            time.sleep(2 * (i + 1))

def rest_get(table, query):
    return sb('GET', f'/rest/v1/{table}?{query}')
def rest_insert(table, rows, ret='representation'):
    return sb('POST', f'/rest/v1/{table}', rows, {'Prefer': 'return=' + ret})
def rest_patch(table, query, body):
    return sb('PATCH', f'/rest/v1/{table}?{query}', body, {'Prefer': 'return=minimal'})
def upload_jpeg(name, data):
    """새 파일만 올린다(덮어쓰기 금지 버킷). 이미 있으면 _r시각 으로."""
    for nm in (name, re.sub(r'\.jpg$', f'_r{int(time.time()*1000)}.jpg', name)):
        try:
            sb('POST', f'/storage/v1/object/{BUCKET}/{urllib.parse.quote(nm)}', raw=data, headers={'Content-Type': 'image/jpeg', 'x-upsert': 'false'})
            return f'{SB_URL}/storage/v1/object/public/{BUCKET}/{nm}'
        except RuntimeError as e:
            if '409' not in str(e) and 'exists' not in str(e).lower(): raise
    raise RuntimeError('업로드 실패: ' + name)

# ── PDF 읽기 ─────────────────────────────────────────────────
def find_pdfs(root, only=None):
    root = [os.path.join(os.path.dirname(root), d) for d in os.listdir(os.path.dirname(root)) if NFC(d) == NFC(os.path.basename(root))][0]
    out = []
    for dp, dn, fn in os.walk(root):
        dn[:] = sorted(d for d in dn if '백업' not in NFC(d) and '해설영상' not in NFC(d) and NFC(d) not in ('N제 표지', 'TEST')
                       and not re.fullmatch(r'초6[ABC]', NFC(d)))   # 초6A·초6B 는 복사본
        for f in sorted(fn):
            nf = NFC(f)
            if nf.endswith('_변형.pdf') and (not only or all(k in nf for k in only)):
                out.append(os.path.join(dp, f))
    seen, uniq = set(), []
    for p in out:
        k = NFC(os.path.basename(p))
        if k not in seen: seen.add(k); uniq.append(p)
    return uniq

def quick_answers(page):
    """빠른정답 쪽: 요일 → '문항' 번호 줄 → '정답' 답 줄 (브라우저 파서와 같은 규칙)"""
    items = []
    for b in page.get_text('dict')['blocks']:
        for l in b.get('lines', []):
            for s in l['spans']:
                t = clean(s['text'])
                if t: items.append((round(s['bbox'][1]), s['bbox'][0], t))
    items.sort(key=lambda i: (i[0], i[1]))
    quick, day, mode, qn, arow = {}, -1, '', [], []
    def flush():
        nonlocal arow
        if mode == 'a' and day >= 0 and arow:
            # 서술형의 "해설 참조" 는 한 토큰으로 (쪼개지면 뒤 문항 정답이 한 칸씩 밀린다 — 12/22 중3 41건 정정)
            toks = re.sub(r'\s*,\s*', ',', ' '.join(arow)).replace('해설 참조', '해설참조').split()
            for i, t in enumerate(toks):
                if i < len(qn): quick[day * 12 + qn[i]] = t.replace(',', ', ').replace('해설참조', '해설 참조')
        arow = []
    for y, x, s in items:
        if s in DAYS: flush(); day = DAYS.index(s); mode = ''; continue
        if s == '문항': flush(); mode = 'q'; qn = []; continue
        if s == '정답': flush(); mode = 'a'; continue
        if mode == 'q':
            if re.fullmatch(r'\d{1,2}', s): qn.append(int(s))
            continue
        if mode == 'a' and day >= 0: arow.append(s)
    flush()
    return quick

def gutter_x(img):
    """가운데 세로 구분선 — 40~60% 폭에서 어두운 픽셀이 절반 넘는 열의 중앙, 없으면 47.5%"""
    W, H = img.size; px = img.load(); hits = []
    for x in range(int(W * 0.4), int(W * 0.6)):
        n = tot = 0
        for y in range(0, H, 4):
            if px[x, y] < 200: n += 1
            tot += 1
        if n > tot / 2: hits.append(x)
    return hits[len(hits) // 2] if hits else int(W * 0.475)

def blank_band(img, x1, x2, start, end):
    """start 부터 아래로 97% 이상 흰 행이 8행 이어지는 첫 자리(그 5px 위). 없으면 end"""
    px = img.load(); m = int(20 * SCALE / 4) + 1
    L, R = x1 + m, x2 - m
    if R <= L: return end
    run = first = 0
    for y in range(start, end):
        bright = sum(1 for x in range(L, R, 2) if px[x, y] >= 240)
        if bright / ((R - L) // 2 or 1) >= 0.97:
            if run == 0: first = y
            run += 1
            if run >= 8: return max(start, first - 5)
        else: run = 0
    return end

def crop_problems(doc, mid):
    """쪽마다 좌·우 열 하나씩 문항을 잘라 {number: {img, h, flag, page}} 로"""
    inv = mid['inventory']; out = {}; flags = []
    for pn, qs in sorted(inv.items()):
        page = doc[pn - 1]
        pix = page.get_pixmap(matrix=fitz.Matrix(SCALE, SCALE), colorspace=fitz.csGRAY)
        gray = Image.frombytes('L', (pix.width, pix.height), pix.samples)
        W, H = gray.size; gx = gutter_x(gray)
        spans = [s for b in page.get_text('dict')['blocks'] for l in b.get('lines', []) for s in l['spans'] if clean(s['text'])]
        markers = [s for s in spans if s['size'] >= 18 and re.fullmatch(r'0[1-9]|1[0-2]', clean(s['text']))]
        bynum = {q['dayNo']: q for q in qs}
        for side in (0, 1):
            x1, x2 = (gx, W) if side else (0, gx)
            col_markers = [s for s in markers if x1 <= s['bbox'][0] * SCALE < x2]
            if not col_markers: continue
            if len(col_markers) > 1: flags.append(f'{pn}쪽 {"우" if side else "좌"} 번호 {len(col_markers)}개')
            mk = col_markers[0]; q = bynum[int(clean(mk['text']))]
            top = max(0, int(mk['bbox'][1] * SCALE) - 12)
            body_bottom = top
            for s in spans:
                sx, sy1 = s['bbox'][0] * SCALE, s['bbox'][3] * SCALE
                if not (x1 <= sx < x2) or s['bbox'][1] < mk['bbox'][1] - 1: continue   # 다른 열·번호 위(유형 줄·머리말)는 제외
                if sy1 > H * 0.93: continue                                            # 바닥글
                body_bottom = max(body_bottom, sy1)
            scan_from = min(H - 1, int(body_bottom) + 4)
            line_y = blank_band(gray, x1, x2, scan_from, H)
            cut = min(H, max(top + 60, (line_y if line_y < H else scan_from) + 24))
            rgb = page.get_pixmap(matrix=fitz.Matrix(SCALE, SCALE), clip=fitz.Rect(x1 / SCALE, top / SCALE, x2 / SCALE, cut / SCALE))
            img = Image.frombytes('RGB', (rgb.width, rgb.height), rgb.samples)
            h = cut - top
            flag = ''
            if line_y >= H: flag = '빈 띠 못 찾음(쪽 끝까지)'
            elif h < 80 * SCALE: flag = f'너무 짧음 {int(h / SCALE)}pt'
            elif h > 0.8 * H: flag = f'너무 김 {int(h / SCALE)}pt'
            if flag: flags.append(f'{DAYS[q["dayIdx"]]}요일 {q["dayNo"]}번({q["number"]}): {flag}')
            out[q['number']] = dict(img=img, h=h, page=pn, q=q)
    return out, flags

def quick_image(doc, mid):
    page = doc[mid['answer_pages'][0] - 1]
    pix = page.get_pixmap(matrix=fitz.Matrix(2, 2))
    img = Image.frombytes('RGB', (pix.width, pix.height), pix.samples)
    img = img.resize((800, int(img.height * 800 / img.width)))
    return to_jpeg(img, 85)

def to_jpeg(img, q=JPEG_Q):
    b = io.BytesIO(); img.save(b, 'JPEG', quality=q, optimize=True); return b.getvalue()

def parse_pdf(path):
    data = open(path, 'rb').read()
    doc = fitz.open(stream=data, filetype='pdf')
    mid = inspect_mid(doc)
    if not mid: raise ValueError('초중등 머리말을 읽지 못함')
    qa = {}
    for pn in mid['answer_pages']: qa.update(quick_answers(doc[pn - 1]))
    if set(qa) != set(range(1, 61)): raise ValueError(f'빠른정답 {len(qa)}개 (60 필요)')
    mism = [n for n, a in mid['commentary'].items() if n in qa and clean(a) != clean(qa[n])]
    if mism: raise ValueError('빠른정답↔해설 정답 불일치: ' + ', '.join(map(str, mism)))
    for pn, qs in mid['inventory'].items():          # 난이도: "중 서술형" 처럼 꼬리가 붙으면 inspect_mid 가 비워 두므로 보완
        page = doc[pn - 1]
        ss = [s for b in page.get_text('dict')['blocks'] for l in b.get('lines', []) for s in l['spans'] if clean(s['text'])]
        for s in ss:
            if s['size'] >= 18 and re.fullmatch(r'0[1-9]|1[0-2]', clean(s['text'])):
                near = clean(' '.join(t['text'] for t in ss if abs(t['bbox'][1] - s['bbox'][1]) < 25 and s['bbox'][0] - 2 <= t['bbox'][0] < s['bbox'][0] + page.rect.width * .44))
                m = re.search(r'(최상|상|중|하)\s*(서술형)?\s*$', near)
                for q in qs:
                    if q['dayNo'] == int(clean(s['text'])) and m and not q['difficulty']: q['difficulty'] = m[1]
    probs, flags = crop_problems(doc, mid)
    if set(probs) != set(range(1, 61)): raise ValueError(f'잘린 문항 {len(probs)}개 (60 필요)')
    return doc, mid, qa, probs, flags

# ── 등록 ─────────────────────────────────────────────────────
def ensure_folder(grade, name, dry):
    rows = rest_get('naje_folders', f'select=id&target_grade=eq.{urllib.parse.quote(grade)}&name=eq.{urllib.parse.quote(name)}&limit=1')
    if rows: return 'exists'
    if dry: return 'would-create'
    rest_insert('naje_folders', [{'target_grade': grade, 'name': name, 'created_by': ADMIN_ID}], 'minimal'); return 'created'

def register(path, dry, outdir, log):
    name = NFC(os.path.basename(path)); title = re.sub(r'_변형\.pdf$', '', name)
    t0 = time.time()
    doc, mid, qa, probs, flags = parse_pdf(path)
    m = mid['meta']; grade, level, week, unit = m['grade'], m['level'], m['week'], m['unit']
    folder = grade + level
    log(f'▶ {title} | {grade} {level} {week}주차 "{unit}" | 폴더 {folder} | 쪽 {len(doc)} | 경고 {len(flags)}')
    for f in flags: log('   ⚠ ' + f)
    fstat = ensure_folder(grade, folder, dry); log(f'   폴더 {folder}: {fstat}')
    exist = rest_get('naje_sets', f'select=id,total_problems&title=eq.{urllib.parse.quote(title)}&target_grade=eq.{urllib.parse.quote(grade)}&course=eq.mid&limit=1')
    have = set()
    if exist:
        set_id = exist[0]['id']
        have = {r['problem_number'] for r in rest_get('naje_problems', f'select=problem_number&set_id=eq.{set_id}')}
        if len(have) >= 60: log(f'   이미 등록됨({set_id}, 문항 {len(have)}) → 건너뜀'); return 'skip'
        log(f'   세트는 있으나 문항 {len(have)}개 → 빠진 번호만 채움')
    if dry:
        os.makedirs(outdir, exist_ok=True)
        for n, p in probs.items():
            p['img'].save(os.path.join(outdir, f'{n:02d}_{DAYS[p["q"]["dayIdx"]]}{p["q"]["dayNo"]:02d}_{qa[n]}.jpg'), 'JPEG', quality=JPEG_Q)
        open(os.path.join(outdir, 'quick_answer.jpg'), 'wb').write(quick_image(doc, mid))
        sizes = [len(to_jpeg(p['img'])) for p in probs.values()]
        log(f'   [dry-run] 이미지 60장 → {outdir} (평균 {sum(sizes)//len(sizes)//1024}KB, 최대 {max(sizes)//1024}KB, 높이 {min(p["h"] for p in probs.values())//SCALE:.0f}~{max(p["h"] for p in probs.values())//SCALE:.0f}pt)')
        return 'dry'
    if not exist:
        qa_url = upload_jpeg(f'{PATH}/quick_answer_mid_{int(time.time()*1000)}.jpg', quick_image(doc, mid))
        row = rest_insert('naje_sets', [{'title': title, 'target_grade': grade, 'folder_name': folder, 'course': 'mid', 'level': level,
                                        'week_number': week, 'subject': unit, 'teacher_id': ADMIN_ID, 'total_problems': 0, 'quick_answer_image_url': qa_url}])
        set_id = row[0]['id']
    rows = []
    for n in sorted(probs):
        if n in have: continue
        p = probs[n]; q = p['q']
        url = upload_jpeg(f'{PATH}/{set_id}/{n}.jpg', to_jpeg(p['img']))
        rows.append({'set_id': set_id, 'problem_number': n, 'level_name': DAYS[q['dayIdx']] + '요일', 'level_type': None, 'image_url': url,
                     'page_number': p['page'], 'qr_url': None, 'correct_answer': qa[n], 'answer_value': None,
                     'day_idx': q['dayIdx'], 'day_number': q['dayNo'], 'topic': q['topic'] or None, 'difficulty': q['difficulty'] or None})
    if rows: rest_insert('naje_problems', rows, 'minimal')
    rest_patch('naje_sets', f'id=eq.{set_id}', {'total_problems': 60})
    log(f'   ✅ 등록 {set_id} 문항 {len(rows)}개 ({time.time()-t0:.0f}초)')
    return 'ok'

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--root', default=ROOT_DEFAULT)
    ap.add_argument('--only', nargs='*', help='파일 이름에 전부 들어 있어야 하는 글자들 (예: 초5A 1주차)')
    ap.add_argument('--dry-run', action='store_true'); ap.add_argument('--apply', action='store_true')
    ap.add_argument('--limit', type=int, default=0)
    ap.add_argument('--out', default=os.path.join(HERE, 'out'))
    a = ap.parse_args()
    if a.dry_run == a.apply: ap.error('--dry-run 또는 --apply 중 하나')
    pdfs = find_pdfs(a.root, a.only)
    if a.limit: pdfs = pdfs[:a.limit]
    logf = open(os.path.join(HERE, 'register_mid.log'), 'a', encoding='utf-8')
    def log(s): print(s, flush=True); logf.write(time.strftime('%H:%M:%S ') + s + '\n'); logf.flush()
    log(f'=== {"DRY" if a.dry_run else "APPLY"} 대상 {len(pdfs)}개 ===')
    stat = {}
    for p in pdfs:
        try:
            r = register(p, a.dry_run, os.path.join(a.out, re.sub(r'\.pdf$', '', NFC(os.path.basename(p)))), log)
        except Exception as e:
            r = 'error'; log(f'   ❌ {NFC(os.path.basename(p))}: {e}')
        stat[r] = stat.get(r, 0) + 1
    log('=== 결과 ' + json.dumps(stat, ensure_ascii=False))

if __name__ == '__main__':
    main()
