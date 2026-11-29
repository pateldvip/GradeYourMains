-- Answerfolio MVP: students, admins, and evaluators.
-- Run with `supabase db push` after linking a Supabase project.

create extension if not exists pgcrypto;

create type public.app_role as enum ('student', 'evaluator', 'admin');
create type public.answer_status as enum ('uploaded', 'ocr_processing', 'needs_review', 'ready', 'ocr_failed');

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text,
  role public.app_role not null default 'student',
  created_at timestamptz not null default now()
);

create table public.answers (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.profiles(id) on delete cascade,
  file_path text not null check (file_path like student_id::text || '/%'),
  file_name text not null,
  mime_type text not null check (mime_type in ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')),
  question_context text not null default '' check (char_length(question_context) <= 2000),
  ocr_text text,
  student_text text,
  ocr_confidence numeric(5,4),
  status public.answer_status not null default 'uploaded',
  edit_flag boolean not null default false,
  edit_flag_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.answer_revisions (
  id bigint generated always as identity primary key,
  answer_id uuid not null references public.answers(id) on delete cascade,
  editor_id uuid not null references public.profiles(id),
  revision_no integer not null,
  text text not null,
  changed_words integer not null default 0,
  created_at timestamptz not null default now(),
  unique(answer_id, revision_no)
);

create table public.evaluation_reviews (
  id uuid primary key default gen_random_uuid(),
  answer_id uuid not null unique references public.answers(id) on delete cascade,
  assigned_to uuid references public.profiles(id),
  queue_reason text not null,
  review_status text not null default 'pending' check (review_status in ('pending', 'in_progress', 'complete')),
  evaluator_notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index answers_student_created_idx on public.answers(student_id, created_at desc);
create index answers_review_queue_idx on public.answers(edit_flag, created_at desc);
create index evaluation_reviews_queue_idx on public.evaluation_reviews(review_status, created_at);

create or replace function public.is_staff()
returns boolean language sql stable security definer set search_path = public
as $$ select exists (select 1 from public.profiles where id = auth.uid() and role in ('admin','evaluator')) $$;

create or replace function public.create_profile_for_new_user()
returns trigger language plpgsql security definer set search_path = public
as $$ begin
  insert into public.profiles(id, display_name) values (new.id, coalesce(new.raw_user_meta_data->>'display_name', 'Student'));
  return new;
end $$;

create or replace function public.sanitize_new_answer()
returns trigger language plpgsql set search_path = public
as $$ begin
  new.ocr_text := null;
  new.student_text := null;
  new.ocr_confidence := null;
  new.status := 'uploaded';
  new.edit_flag := false;
  new.edit_flag_reason := null;
  return new;
end $$;

create trigger auth_user_profile after insert on auth.users
for each row execute procedure public.create_profile_for_new_user();
create trigger sanitize_answer_before_insert before insert on public.answers
for each row execute procedure public.sanitize_new_answer();

alter table public.profiles enable row level security;
alter table public.answers enable row level security;
alter table public.answer_revisions enable row level security;
alter table public.evaluation_reviews enable row level security;

grant select, update on public.profiles to authenticated;
grant select, insert, update on public.answers to authenticated;
grant select, insert on public.answer_revisions to authenticated;
grant select, insert, update on public.evaluation_reviews to authenticated;

create policy "profiles readable by self or staff" on public.profiles for select to authenticated
using (id = auth.uid() or public.is_staff());
create policy "admins manage profiles" on public.profiles for update to authenticated
using (exists (select 1 from public.profiles me where me.id = auth.uid() and me.role = 'admin'))
with check (exists (select 1 from public.profiles me where me.id = auth.uid() and me.role = 'admin'));

create policy "students and staff read answers" on public.answers for select to authenticated
using (student_id = auth.uid() or public.is_staff());
create policy "students insert own answers" on public.answers for insert to authenticated
with check (student_id = auth.uid());
create policy "staff update answers" on public.answers for update to authenticated
using (public.is_staff()) with check (public.is_staff());

create policy "answer revisions visible to owner or staff" on public.answer_revisions for select to authenticated
using (exists (select 1 from public.answers a where a.id = answer_id and (a.student_id = auth.uid() or public.is_staff())));
create policy "students add own revisions" on public.answer_revisions for insert to authenticated
with check (editor_id = auth.uid() and exists (select 1 from public.answers a where a.id = answer_id and a.student_id = auth.uid()));

create policy "reviews visible to staff or owner" on public.evaluation_reviews for select to authenticated
using (public.is_staff() or exists (select 1 from public.answers a where a.id = answer_id and a.student_id = auth.uid()));
create policy "staff manage reviews" on public.evaluation_reviews for all to authenticated
using (public.is_staff()) with check (public.is_staff());

insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values ('answer-files', 'answer-files', false, 20971520, array['image/jpeg','image/png','image/webp','application/pdf'])
on conflict (id) do update set public = false, file_size_limit = 20971520,
  allowed_mime_types = array['image/jpeg','image/png','image/webp','application/pdf'];

create policy "students upload into own folder" on storage.objects for insert to authenticated
with check (bucket_id = 'answer-files' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "students and staff read answer files" on storage.objects for select to authenticated
using (bucket_id = 'answer-files' and ((storage.foldername(name))[1] = auth.uid()::text or public.is_staff()));
create policy "students remove own files" on storage.objects for delete to authenticated
using (bucket_id = 'answer-files' and (storage.foldername(name))[1] = auth.uid()::text);
