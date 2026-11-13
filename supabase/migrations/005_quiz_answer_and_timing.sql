create or replace function public.submit_quiz_answer(p_quiz uuid, p_choice int)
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

  return query select p_choice = q.correct_index;
end $$;
