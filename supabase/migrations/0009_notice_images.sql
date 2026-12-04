-- 0009: 공지에 사진 붙이기
--
-- - 사진 파일은 Supabase Storage의 비공개 저장소(notice-images)에 두고,
--   공지에는 파일 경로만 적어요 (최대 4장).
-- - 파일 경로: {매장 id}/{임의 이름}.jpg  → 경로 첫 칸으로 어느 매장 사진인지 알아요.
-- - 보기: 같은 매장 승인 멤버만 / 올리기·지우기: 그 매장 점주만
-- - 링크가 공개되지 않아요. 앱이 잠깐(1시간) 쓸 수 있는 서명된 주소를 받아서 보여줘요.
-- 이 파일은 여러 번 실행해도 괜찮아요.

alter table public.notices
  add column if not exists images text[] not null default '{}';

alter table public.notices drop constraint if exists notices_images_max;
alter table public.notices
  add constraint notices_images_max check (cardinality(images) <= 4);

-- 비공개 저장소 (한 장 최대 5MB, 사진 형식만)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('notice-images', 'notice-images', false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- 경로 첫 칸(매장 id)을 안전하게 꺼내요. 형식이 틀리면 null → 권한 없음
create or replace function public.notice_image_store(p_name text)
returns uuid
language plpgsql immutable set search_path = ''
as $$
declare
  v_first text := split_part(p_name, '/', 1);
begin
  if v_first ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return v_first::uuid;
  end if;
  return null;
end;
$$;

drop policy if exists "멤버는 공지 사진 보기" on storage.objects;
drop policy if exists "점주는 공지 사진 올리기" on storage.objects;
drop policy if exists "점주는 공지 사진 지우기" on storage.objects;

create policy "멤버는 공지 사진 보기" on storage.objects for select
  to authenticated
  using (bucket_id = 'notice-images' and public.is_store_member(public.notice_image_store(name)));

create policy "점주는 공지 사진 올리기" on storage.objects for insert
  to authenticated
  with check (bucket_id = 'notice-images' and public.is_store_owner(public.notice_image_store(name)));

create policy "점주는 공지 사진 지우기" on storage.objects for delete
  to authenticated
  using (bucket_id = 'notice-images' and public.is_store_owner(public.notice_image_store(name)));
