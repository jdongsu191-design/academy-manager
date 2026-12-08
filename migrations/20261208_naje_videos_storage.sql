-- 2026-12-08 초중등 N제 해설영상 비공개 버킷(naje-videos) Storage 정책
-- 사전: 대시보드 Storage 에서 버킷 naje-videos 를 Public OFF 로 생성한 뒤 실행
-- 원칙: anon 은 올리기(insert/update)만, 읽기(select) 정책 없음 → 목록·다운로드·서명 전부 불가
--       재생용 서명 URL 은 Vercel 함수(api/naje-video.js)가 서비스 롤 키로만 발급

drop policy if exists naje_videos_anon_insert on storage.objects;
create policy naje_videos_anon_insert on storage.objects
  for insert to anon, authenticated
  with check (bucket_id = 'naje-videos');

-- 덮어쓰기(x-upsert) 는 update 권한도 필요
drop policy if exists naje_videos_anon_update on storage.objects;
create policy naje_videos_anon_update on storage.objects
  for update to anon, authenticated
  using (bucket_id = 'naje-videos')
  with check (bucket_id = 'naje-videos');

-- 확인: 두 정책이 보이면 완료
select policyname, cmd, roles from pg_policies
 where schemaname = 'storage' and tablename = 'objects' and policyname like 'naje_videos%';
