-- §235 (22/12/2026): chave de acesso do portal de parceiros da Claro para o agente conferir viabilidade de fibra.
-- O login no portal é humano (reCAPTCHA); o admin cola a chave no painel. A chave nunca sai do servidor.
-- Spec: docs/superpowers/specs/2026-12-21-viabilidade-portal-claro-design.md
begin;

create table if not exists public.portal_claro_sessao (
  id boolean primary key default true check (id),
  chave text,
  conectado_em timestamptz,
  caiu_em timestamptz,
  motivo_queda text
);
alter table public.portal_claro_sessao enable row level security;   -- sem policy: só security definer e service_role
revoke all on public.portal_claro_sessao from anon, authenticated;

create or replace function public.portal_claro_conectar(p_chave text)
returns void language plpgsql security definer set search_path = public as $$
declare v text := btrim(regexp_replace(coalesce(p_chave, ''), '^\s*(authorization:\s*)?bearer\s+', '', 'i'));
begin
  if (select role from public.profiles where id = auth.uid()) is distinct from 'admin' then raise exception 'sem permissão' using errcode = '42501'; end if;
  if length(v) < 20 or length(v) > 200 or v ~ '\s' then raise exception 'chave inválida' using errcode = '22023'; end if;
  insert into public.portal_claro_sessao (id, chave, conectado_em, caiu_em, motivo_queda) values (true, v, now(), null, null)
  on conflict (id) do update set chave = excluded.chave, conectado_em = now(), caiu_em = null, motivo_queda = null;
end $$;

create or replace function public.portal_claro_status()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if (select role from public.profiles where id = auth.uid()) is distinct from 'admin' then raise exception 'sem permissão' using errcode = '42501'; end if;
  return coalesce((select jsonb_build_object('tem_chave', s.chave is not null, 'conectado_em', s.conectado_em, 'caiu_em', s.caiu_em, 'motivo_queda', s.motivo_queda)
                     from public.portal_claro_sessao s), jsonb_build_object('tem_chave', false));
end $$;

create or replace function public.portal_claro_chave()
returns text language sql stable security definer set search_path = public as $$
  select chave from public.portal_claro_sessao where caiu_em is null;
$$;

create or replace function public.portal_claro_caiu(p_motivo text)
returns void language sql security definer set search_path = public as $$
  update public.portal_claro_sessao set caiu_em = now(), motivo_queda = left(p_motivo, 40) where caiu_em is null;
$$;

revoke all on function public.portal_claro_conectar(text), public.portal_claro_status() from public, anon;
grant execute on function public.portal_claro_conectar(text), public.portal_claro_status() to authenticated;
revoke all on function public.portal_claro_chave(), public.portal_claro_caiu(text) from public, anon, authenticated;
grant execute on function public.portal_claro_chave(), public.portal_claro_caiu(text) to service_role;

commit;
