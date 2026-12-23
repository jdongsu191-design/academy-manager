# 교육청·평가원 국어/영어 모의고사 일괄 등록 (2026-12-23)

N:\개인\BMAPS 데이터\모의고사 기출\ 의 PDF(교육청_문제지/<연도>/<월>월_고N_<주관>(<월일>)/, 평가원/<학년도>학년도_<6월|9월|수능>/)를
BMAPS 국어·영어 시험지(bmaps_ko_exams)로 등록한다. 관리자 화면이 하는 것과 같은 RPC(ko_exam_upsert → 이미지 업로드 → ko_exam_save_body)와
ko_exam_meta_set(출처·연도·월·주관)을 쓴다. 회차(weekend_sessions) 행은 만들지 않는다.

- `common.py`  시험지 목록(papers)·정답 추출(parse_answers)·영역 추출(run_extract)·이미지 합성(compose)
- `patches.py` tools/ko-codex 파서 런타임 보정(저장소 파일 무수정): 물결표 ∼ 머리줄, 인천 13.5pt 묶음 머리줄, 공백 span 크기,
                 지문 속 "1." 중복 문항 제거, 쪽 머리띠(고1·국어영역) 제거
- `dry.py`     등록 없이 전부 파싱해 dry.json·samples/ 에 결과 기록 (문항 수·만점·정답 누락·중복 메모)
- `register.py [--only 라벨] [--limit N] [--go]`  --go 없으면 계획만 출력. 제목이 같고 문항이 있으면 건너뛰고, 문항 0이면 이어서 채운다.
  업로드는 4회 재시도. 실행 기록 register.log

실행: `python -X utf8 tools/mock-exams/register.py --go`  (pymupdf·Pillow 필요)
