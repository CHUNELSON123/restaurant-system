alter table public.profiles
  add column language text not null default 'en' check (language in ('en', 'fr'));

create or replace function public.set_my_language(_language text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if _language not in ('en', 'fr') then
    raise exception 'Unsupported language';
  end if;
  update public.profiles set language = _language where id = auth.uid();
end $$;

revoke execute on function public.set_my_language(text) from public, anon;
grant execute on function public.set_my_language(text) to authenticated, service_role;