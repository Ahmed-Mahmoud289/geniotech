-- Apply to projects that already ran schema.sql.
alter table public.quizzes
  add constraint quizzes_options_mcq
    check (jsonb_typeof(options) = 'array' and jsonb_array_length(options) >= 2),
  add constraint quizzes_correct_index_in_range
    check (correct_index >= 0 and correct_index < jsonb_array_length(options));

drop function public.submit_quiz_answer(uuid, integer);
create function public.submit_quiz_answer(p_quiz uuid, p_choice int)
returns table (is_correct boolean)
language plpgsql security definer set search_path = public as $$
declare q record;
begin
  if public.my_role() <> 'student' then raise exception 'students only'; end if;
  select qz.*, l.course_id into q from public.quizzes qz
    join public.lessons l on l.id = qz.lesson_id where qz.id = p_quiz;
  if not found then raise exception 'quiz not found'; end if;
  if not exists (
    select 1 from public.enrollments
    where student_id = auth.uid() and course_id = q.course_id
  ) then raise exception 'not enrolled'; end if;
  if p_choice < 0 or p_choice >= jsonb_array_length(q.options) then
    raise exception 'invalid choice';
  end if;

  insert into public.quiz_attempts as existing (student_id, quiz_id, choice, is_correct)
  values (auth.uid(), p_quiz, p_choice, p_choice = q.correct_index)
  on conflict (student_id, quiz_id) do update
    set choice = excluded.choice, is_correct = excluded.is_correct, answered_at = now()
    where not existing.is_correct;
  return query select a.is_correct from public.quiz_attempts a
    where a.student_id = auth.uid() and a.quiz_id = p_quiz;
end $$;

create or replace function public.complete_lesson(p_lesson uuid)
returns table (course_done boolean)
language plpgsql security definer set search_path = public as $$
declare cid uuid; total int; done int;
begin
  if public.my_role() <> 'student' then raise exception 'students only'; end if;
  select course_id into cid from public.lessons where id = p_lesson;
  if not exists (
    select 1 from public.enrollments
    where student_id = auth.uid() and course_id = cid
  ) then raise exception 'not enrolled'; end if;
  if exists (
    select 1 from public.quizzes q
    left join public.quiz_attempts a on a.quiz_id = q.id and a.student_id = auth.uid()
    where q.lesson_id = p_lesson and coalesce(a.is_correct, false) = false
  ) then raise exception 'quizzes incomplete'; end if;
  insert into public.lesson_progress (student_id, lesson_id)
    values (auth.uid(), p_lesson) on conflict do nothing;
  select count(*) into total from public.lessons where course_id = cid;
  select count(*) into done from public.lesson_progress lp
    join public.lessons l on l.id = lp.lesson_id
    where lp.student_id = auth.uid() and l.course_id = cid;
  if done >= total then
    insert into public.certificates (student_id, course_id)
      values (auth.uid(), cid) on conflict do nothing;
  end if;
  return query select done >= total;
end $$;
