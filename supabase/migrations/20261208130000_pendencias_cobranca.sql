-- Pendências: "Cobrar" avisa o consultor dentro do painel (sem WhatsApp). Admin/supervisor cobram; o consultor recebe o aviso ao abrir o painel
-- (ou em até 1 minuto, se já estiver com ele aberto) e marca como lido.
create table if not exists public.pendencias_cobrancas (
  id bigserial primary key,
  usuario_id bigint not null,
  de uuid not null,
  de_nome text,
  abertas integer not null,
  vencidas integer not null,
  criado_em timestamptz not null default now(),
  lida_em timestamptz
);
create index if not exists pendencias_cobrancas_usuario on public.pendencias_cobrancas (usuario_id, lida_em);
alter table public.pendencias_cobrancas enable row level security;
revoke all on public.pendencias_cobrancas from anon, authenticated;

create or replace function public.pendencias_cobrar(p_usuario_id bigint)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_ab integer; v_ve integer; v_nome text; v_tarde boolean := extract(hour from (now() at time zone 'America/Sao_Paulo')) >= 17;
begin
  if not public.portab_gestor() then raise exception 'sem permissão' using errcode = '42501'; end if;
  if exists (select 1 from public.pendencias_cobrancas where usuario_id = p_usuario_id and lida_em is null and criado_em > now() - interval '30 minutes') then
    return jsonb_build_object('ok', false, 'motivo', 'ja_cobrado');
  end if;
  select count(*) filter (where not (x->>'tratada_hoje')::boolean),
         count(*) filter (where not (x->>'tratada_hoje')::boolean and ((x->>'dias')::int >= 1 or v_tarde))
    into v_ab, v_ve
    from jsonb_array_elements(public.pendencias_listar()->'itens') x where (x->>'usuario_id')::bigint = p_usuario_id;
  if coalesce(v_ab, 0) = 0 then return jsonb_build_object('ok', false, 'motivo', 'sem_pendencias'); end if;
  select nome into v_nome from public.profiles where id = auth.uid();
  insert into public.pendencias_cobrancas (usuario_id, de, de_nome, abertas, vencidas) values (p_usuario_id, auth.uid(), v_nome, v_ab, coalesce(v_ve, 0));
  return jsonb_build_object('ok', true, 'abertas', v_ab, 'vencidas', coalesce(v_ve, 0));
end $$;

create or replace function public.pendencias_cobrancas_minhas()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'de_nome', c.de_nome, 'abertas', c.abertas, 'vencidas', c.vencidas, 'criado_em', c.criado_em) order by c.criado_em), '[]'::jsonb)
    from public.pendencias_cobrancas c
   where c.lida_em is null and c.criado_em > now() - interval '2 days'
     and exists (select 1 from public.consultor_neo n where n.profile_id = auth.uid() and n.neo_usuario_id = c.usuario_id)
$$;

create or replace function public.pendencias_cobranca_lida(p_ids bigint[])
returns integer language plpgsql security definer set search_path = public as $$
declare v_n integer;
begin
  if auth.uid() is null then raise exception 'não autenticado'; end if;
  update public.pendencias_cobrancas c set lida_em = now()
   where c.id = any(p_ids) and c.lida_em is null
     and exists (select 1 from public.consultor_neo n where n.profile_id = auth.uid() and n.neo_usuario_id = c.usuario_id);
  get diagnostics v_n = row_count;
  return v_n;
end $$;

revoke all on function public.pendencias_cobrar(bigint), public.pendencias_cobrancas_minhas(), public.pendencias_cobranca_lida(bigint[]) from public, anon;
grant execute on function public.pendencias_cobrar(bigint), public.pendencias_cobrancas_minhas(), public.pendencias_cobranca_lida(bigint[]) to authenticated;
