"""Strict text inventory and Codex visual extraction for weekday N제. No QR."""
import re

DAYS = '일월화수목'

def clean(text):
    text = re.sub(r'[\ue000-\uf8ff]', '', text)
    return re.sub(r'\s+', ' ', re.sub(r'[\x00-\x1f]', ' ', text)).strip()

def spans(page):
    return [s for b in page.get_text('dict')['blocks'] for l in b.get('lines', []) for s in l['spans'] if clean(s['text'])]

def inspect_mid(doc):
    header = clean(doc[0].get_text())
    match = re.match(r'(초[56]|중[123])\s*([ABC][12]?)\s*(\d+)주차\s*(.*?)\s*베티', header)
    if not match:
        return None
    meta = dict(zip(('grade', 'level', 'week', 'unit'), match.groups()))
    meta['week'] = int(meta['week'])
    inventory, answer_pages, commentary, day, seen = {}, [], {}, -1, set()
    for pn, page in enumerate(doc, 1):
        text = clean(page.get_text())
        if '빠른정답' in text:
            answer_pages.append(pn)
            continue
        if re.search(r'정답\s*및\s*해설', text):
            current = None
            for m in re.finditer(r'([일월화수목])요일\s*정답\s*및\s*해설|(\d{1,2})\s*[|｜]\s*정답\s*([①-⑤](?:\s*,\s*[①-⑤])*)', text):
                if m[1]: current = DAYS.index(m[1])
                elif current is not None:
                    n = current*12+int(m[2]); answer = re.sub(r'\s*,\s*', ', ', m[3])
                    if n in commentary and commentary[n] != answer: raise ValueError('해설 정답 충돌')
                    commentary[n] = answer
            continue
        ss = spans(page)
        markers = sorted([s for s in ss if s['size'] >= 18 and re.fullmatch(r'0[1-9]|1[0-2]', clean(s['text']))], key=lambda s:s['bbox'][0])
        if not markers: continue
        banners = [clean(s['text']) for s in ss if s['size'] >= 12 and clean(s['text']) in DAYS]
        if banners: day = DAYS.index(banners[0])
        if day < 0: raise ValueError('초중등 요일 배너를 읽지 못했습니다.')
        qs = []
        for s in markers:
            no = int(clean(s['text'])); n = day*12+no
            if n in seen: raise ValueError(f'초중등 요일/번호 중복: {DAYS[day]} {no}')
            seen.add(n)
            near = clean(' '.join(t['text'] for t in ss if abs(t['bbox'][1]-s['bbox'][1])<25 and s['bbox'][0]-2 <= t['bbox'][0] < s['bbox'][0]+page.rect.width*.44))
            topic = re.search(r'[|｜]\s*(.*?)\s*[|｜]', near)
            difficulty = re.search(r'(최상|상|중|하)\s*$', near)
            qs.append(dict(number=n, dayNo=no, dayIdx=day, topic=topic[1] if topic else '', difficulty=difficulty[1] if difficulty else ''))
        inventory[pn] = qs
    if seen != set(range(1,61)) or not answer_pages:
        raise ValueError('초중등은 일~목 각 12문항과 빠른정답이 필요합니다. 누락/요일/번호를 확인하세요.')
    return dict(meta=meta, inventory=inventory, answer_pages=answer_pages, commentary=commentary)

def extract_mid(doc, mid, folder, codex, progress, ask, build_result, source_hash):
    inventory = mid['inventory']; targets = sorted(set(inventory) | set(mid['answer_pages']))
    pages = []
    for start in range(0,len(targets),4):
        batch = targets[start:start+4]
        progress(f'Codex 초중등 원본 분석 {batch[0]}~{batch[-1]} / {len(doc)}쪽')
        context = {pn: [{'day': DAYS[q['dayIdx']], 'printedNumber':q['dayNo']} for q in inventory.get(pn,[])] for pn in batch}
        result = ask(codex, folder, batch, doc, progress, context=context)
        for item in result:
            pn = item['page']
            if pn in inventory:
                mapping = {q['dayNo']:q for q in inventory[pn]}
                if item['kind'] != 'questions' or sorted(q['number'] for q in item['questions']) != sorted(mapping):
                    raise ValueError(f'{pn}쪽 Codex 문항 번호가 원본 글자층과 다릅니다.')
                if item['answers']: raise ValueError('문제 페이지에서 정답을 생성할 수 없습니다.')
                for q in item['questions']:
                    q['number'] = mapping[q['number']]['number']; q['qrRect'] = None
            elif item['kind'] != 'answers' or item['questions']:
                raise ValueError(f'{pn}쪽 빠른정답 분류 오류')
        pages += result
    result = build_result(doc, pages, source_hash)
    if set(map(int,result['answers'])) != set(range(1,61)):
        raise ValueError('초중등 빠른정답 60개를 읽지 못했습니다.')
    for n,a in result['answers'].items():
        a = re.sub(r'\s*,\s*', ', ', a); result['answers'][n] = a
        other = mid['commentary'].get(int(n))
        if other and other != a:
            result['answers'][n] = ''
            result['issues'].append(f'{DAYS[(int(n)-1)//12]}요일 {(int(n)-1)%12+1}번 빠른정답/해설 불일치: {a} / {other}. 원본 확인 필요')
    metadata = {q['number']:q for qs in inventory.values() for q in qs}
    for p in result['problems']:
        p.update(metadata[p['number']]); p['qrUrl'] = None
    result.update(course='mid', midMeta=mid['meta'])
    return result
