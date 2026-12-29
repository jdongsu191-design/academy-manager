# -*- coding: utf-8 -*-
"""청라관 출결(cheongna*.html, schedule.html) → 개봉관 출결(gaebong*.html, schedule-gaebong.html) 복제기 (2026-12-28)

데이터는 분원별로 완전 분리(표 접두어 cr_ → gb_).
⚠ 은퇴(2026-12-29): gaebong-admin.html v0.9-gb · gaebong.html v1.1-gb 부터 개봉관 전용 수정(등원 체크만·유형 3종 스케줄·
   외출/하원 버튼 숨김)이 들어가 더 이상 이 스크립트로 덮어쓰면 안 된다. 공통 수정은 사용자에게 두 쪽 적용 여부를 확인한 뒤
   cheongna*.html 과 gaebong*.html 에 각각 손으로 반영한다. 마지막 실행: 2026-12-29(v0.8 공통 3건 반영 직후).
사용(기록용): python -X utf8 tools/cheongna/clone_gaebong.py   (저장소 루트에서)
"""
import re, sys, os
if '--force' not in sys.argv: sys.exit('이 복제기는 2026-12-29 에 은퇴했습니다(개봉관 전용 수정이 들어감). 정말 덮어쓰려면 --force')
os.chdir(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..'))

GB_BRANCH_IDS = "['95f6de68-7cc2-4dd6-b47b-d4126e3da473', '9a5d7926-9af2-4bf3-8bae-0a7b6c679c7d']"   # branches.개봉 고등 · 개봉 중등

def rd(p):
    b = open(p, 'rb').read(); assert b'\r\n' not in b, p + ' CRLF?'
    return b.decode('utf-8')
def wr(p, s):
    open(p, 'wb').write(s.encode('utf-8'))
def rep1(s, old, new, label):
    n = s.count(old); assert n == 1, '%s: %r 매칭 %d개' % (label, old[:50], n)
    return s.replace(old, new)

def common(s, name):
    """세 파일 공통 치환: 표·RPC 접두어, 분원 이름, 파일 이름, 버전 변수"""
    n_tbl = len(re.findall(r'\bcr_(members|schedules|attendance|survey_responses|settings|survey_get|survey_submit)\b', s))
    s = re.sub(r'\bcr_(members|schedules|attendance|survey_responses|settings|survey_get|survey_submit)\b', r'gb_\1', s)
    s = s.replace("'cr-live'", "'gb-live'").replace('/cr_|schema cache/', '/gb_|schema cache/').replace('cr_ 표가 아직 없습니다. migrations/20261203_cheongna_attendance.sql', 'gb_ 표가 아직 없습니다. migrations/20261228_gaebong_attendance.sql')
    n_br = s.count('청라관'); s = s.replace('청라관', '개봉관')
    s = s.replace('CHEONGNA_VERSION', 'GAEBONG_VERSION')
    s = s.replace('/cheongna-admin.html', '/gaebong-admin.html').replace('/cheongna.html', '/gaebong.html')
    s = s.replace('cheongna-admin.html', 'gaebong-admin.html').replace('cheongna.html', 'gaebong.html')
    s = s.replace("'schedule.html?k='", "'schedule-gaebong.html?k='")
    print('%-22s cr_표/RPC %d곳 → gb_, 청라관 %d곳 → 개봉관' % (name, n_tbl, n_br))
    return s

# 1) 관리 화면
s = common(rd('cheongna-admin.html'), 'cheongna-admin.html')
s = rep1(s, "var CR_BRANCH_ID = '79a12fae-74a0-45ae-854d-103caff9c0cc';   /* branches.개봉관 — 학생 등록 목록 기본 범위 */",
            "var GB_BRANCH_IDS = " + GB_BRANCH_IDS + ";   /* branches.개봉 고등·개봉 중등 — 학생 등록 목록 기본 범위 + 데스크 접근 판정 */", '분원 상수')
s = rep1(s, "if (!all) q = q.eq('branch_id', CR_BRANCH_ID);", "if (!all) q = q.in('branch_id', GB_BRANCH_IDS);", '학생 범위')
# 접근: 관리자 + 담당 분원이 개봉 고등/중등으로만 된 데스크(개봉관 데스크). 다른 분원이 섞인 데스크는 차단
s = rep1(s, "<h3>🔒 관리자 인증</h3>\n    <p>개봉관 출결 관리는 <b>관리자 계정</b>만 사용할 수 있습니다.<br>BMAPS 에 관리자로 로그인되어 있어야 합니다.</p>",
            "<h3>🔒 계정 확인</h3>\n    <p>개봉관 출결 관리는 <b>관리자</b> 또는 <b>개봉관 데스크</b> 계정만 사용할 수 있습니다.<br>BMAPS 에 로그인되어 있어야 합니다.</p>", '인증 문구')
s = rep1(s, '<button onclick="crCheckAuth()">관리자 확인</button>', '<button onclick="crCheckAuth()">계정 확인</button>', '인증 버튼')
s = rep1(s, "var res = await bmapsFetchUser(db, id, 'id,name,role,is_master');", "var res = await bmapsFetchUser(db, id, 'id,name,role,is_master,branch_ids');", '인증 select')
s = rep1(s, "if (res.data.role !== 'admin') { el.textContent = '관리자 계정만 사용할 수 있습니다.'; return; }",
            "if (!gbCanManage(res.data)) { el.textContent = '관리자 또는 개봉관 데스크 계정만 사용할 수 있습니다.'; return; }", '인증 판정')
s = rep1(s, "function crOpenAdmin(){", "/* 관리자, 또는 담당 분원이 개봉 고등·중등으로만 된 데스크(개봉관 데스크). 다른 분원이 섞인 데스크는 못 연다 */\nfunction gbCanManage(u){ if (!u) return false; if (u.role === 'admin') return true; if (u.role !== 'desk') return false; var b = Array.isArray(u.branch_ids) ? u.branch_ids : []; return b.length > 0 && b.every(function(x){ return GB_BRANCH_IDS.indexOf(x) !== -1; }); }\nfunction crOpenAdmin(){", '판정 함수')
s = rep1(s, "/* 관리 전용. 키오스크는 gaebong.html(별도 파일) */", "/* 관리 전용. 키오스크는 gaebong.html(별도 파일). ⚠ 이 파일은 tools/cheongna/clone_gaebong.py 가 cheongna-admin.html 에서 찍어 낸 복제본 */", '복제 표시')
wr('gaebong-admin.html', s)

# 2) 키오스크
s = common(rd('cheongna.html'), 'cheongna.html')
s = rep1(s, "/* 키오스크 전용. 관리 화면은 gaebong-admin.html(별도 파일, 관리자 인증) */", "/* 키오스크 전용. 관리 화면은 gaebong-admin.html(별도 파일). ⚠ tools/cheongna/clone_gaebong.py 가 cheongna.html 에서 찍어 낸 복제본 */", '복제 표시')
wr('gaebong.html', s)

# 3) 학생 스케줄 조사
s = common(rd('schedule.html'), 'schedule.html')
wr('schedule-gaebong.html', s)

# 4) SQL — 두 마이그레이션을 이어 붙여 접두어만 바꾼다(실시간 발행 추가 포함)
sql = rd('migrations/20261203_cheongna_attendance.sql') + '\n\n' + rd('migrations/20261221_cheongna_survey.sql')
sql = re.sub(r'\bcr_', 'gb_', sql).replace('청라관', '개봉관').replace('cheongna.html', 'gaebong.html').replace('schedule.html', 'schedule-gaebong.html')
sql = ('-- 개봉관 출결 — 청라관(cr_) 표·RPC 를 접두어 gb_ 로 복제 (2026-12-28, tools/cheongna/clone_gaebong.py 생성)\n'
       '-- 데이터는 분원별 완전 분리. 아래는 20261203_cheongna_attendance.sql + 20261221_cheongna_survey.sql 의 치환본\n\n' + sql
       + '\n\n-- 키오스크 실시간 현황(관리 화면 LIVE 카드) — 청라관과 같이 발행 목록에 추가\nalter publication supabase_realtime add table public.gb_attendance;\n')
wr('migrations/20261228_gaebong_attendance.sql', sql)
print('done')
