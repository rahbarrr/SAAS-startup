begin;

create function public.validate_versioned_checklist_answer()
returns trigger language plpgsql set search_path = pg_catalog, pg_temp
as $$
begin
  if new.question_key ~ '^[0-9a-f]{32}_[0-9]+$' and new.completed_at is not null
    and (case new.answer_type
      when 'boolean' then jsonb_typeof(new.answer_value) is distinct from 'boolean'
      when 'number' then jsonb_typeof(new.answer_value) is distinct from 'number'
      when 'text' then jsonb_typeof(new.answer_value) is distinct from 'string'
        or coalesce(length(trim(new.answer_value #>> '{}')), 0) = 0
      else true
    end)
  then
    raise exception 'A completed checklist item needs a valid answer' using errcode = '22023';
  end if;
  return new;
end;
$$;

revoke all on function public.validate_versioned_checklist_answer() from public, anon, authenticated;
create trigger validate_versioned_checklist_answer before insert or update on public.visit_checklist_items
for each row execute function public.validate_versioned_checklist_answer();

commit;
