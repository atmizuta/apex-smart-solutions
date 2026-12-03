-- §181 Consulta Cliente no NEO, parte A: base + lote noturno.
-- Spec: docs/superpowers/specs/2026-11-30-consulta-cliente-neo-design.md. Sem drop (conector Supabase).
create table if not exists public.cliente_neo (
  cnpj text primary key check (cnpj ~ '^[0-9]{14}$'),
  situacao text check (situacao in ('cliente', 'nao_encontrado', 'ambiguo')),   -- null = nunca consultado
  neo_cliente_id bigint, nome text, cidade text, uf text, tags text, classificacao text, atualizado_neo_em timestamptz,
  responsaveis jsonb not null default '[]'::jsonb,   -- [{estrutura_usuario_id, nome, equipe, ativo}]
  consultado_em timestamptz, proxima_em timestamptz,
  lead_em timestamptz,   -- lead mais novo com este CNPJ: ordena a 1ª carga
  lote_max smallint      -- depois de 400/413/422/504: este CNPJ só vai em lote deste tamanho (busca pela metade)
);
create index if not exists idx_cliente_neo_fila on public.cliente_neo (proxima_em nulls first);
alter table public.cliente_neo enable row level security;
revoke all on public.cliente_neo from anon, authenticated;

create table if not exists public.neo_cliente_sync_log (
  id bigserial primary key,
  comecou_em timestamptz not null default clock_timestamp(),
  terminou_em timestamptz,
  lote int not null, ok boolean, http int, codigo text, retry_after_s int,
  vieram int, nao_encontrados int, erro text   -- sem token, sem corpo da resposta
);
create index if not exists idx_neo_cliente_log_comecou on public.neo_cliente_sync_log (comecou_em desc);
alter table public.neo_cliente_sync_log enable row level security;
revoke all on public.neo_cliente_sync_log from anon, authenticated;

-- Vaga única na Xeotech (pedidos §166/§170 + clientes §181): fim da última + 130 s, 2 nos últimos 10 min,
-- minutos dos crons de pedidos e o Retry-After do último 429 da consulta de clientes.
create or replace function public.consulta_espera_s(p_agora timestamptz default now()) returns int
language plpgsql stable security definer set search_path = public as $$
declare v_fim timestamptz; v_2a timestamptz; v_ret timestamptz; m timestamptz; h int; mi int; espera numeric := 0;
begin
  with c as (
    select comecou_em, coalesce(terminou_em, comecou_em + interval '100 seconds') fim
      from public.neo_pedidos_sync_log where comecou_em > p_agora - interval '15 minutes'
    union all
    select comecou_em, coalesce(terminou_em, comecou_em + interval '100 seconds')
      from public.neo_consulta_log where comecou_em > p_agora - interval '15 minutes'
    union all
    select comecou_em, coalesce(terminou_em, comecou_em + interval '100 seconds')
      from public.neo_cliente_sync_log where comecou_em > p_agora - interval '15 minutes')
  select (select max(fim) from c),
         (select comecou_em from c where comecou_em > p_agora - interval '10 minutes' order by comecou_em desc offset 1 limit 1)
    into v_fim, v_2a;
  espera := greatest(espera, extract(epoch from v_fim + interval '130 seconds' - p_agora));
  espera := greatest(espera, extract(epoch from v_2a + interval '10 minutes' - p_agora));
  select max(coalesce(terminou_em, comecou_em) + make_interval(secs => retry_after_s)) into v_ret
    from public.neo_cliente_sync_log where retry_after_s > 0 and comecou_em > p_agora - interval '2 hours';
  espera := greatest(espera, extract(epoch from v_ret - p_agora));
  for m in select generate_series(date_trunc('minute', p_agora - interval '1 minute'), p_agora + interval '3 minutes', interval '1 minute') loop
    h := extract(hour from m at time zone 'UTC'); mi := extract(minute from m at time zone 'UTC');
    if (mi in (3, 8, 38) or (mi % 10 = 3 and (h <= 1 or h >= 11)))
       and m between p_agora - interval '30 seconds' and p_agora + interval '150 seconds' then
      espera := greatest(espera, extract(epoch from m + interval '160 seconds' - p_agora));
    end if;
  end loop;
  return greatest(0, ceil(espera))::int;
end $$;

-- Fila: CNPJs válidos (DV conferido) de leads, Renovação, clientes e produção. Rodada 1x/noite pelo cron.
create or replace function public.cliente_neo_semear() returns int
language sql security definer set search_path = public as $$
  with s as (
    select regexp_replace(coalesce(cnpj, ''), '[^0-9]', '', 'g') as cnpj, criado_em_lead as lead_em from public.leads
    union all select cnpj_digits, null from public.renovacao_carteira
    union all select cnpj_digits, null from public.clientes
    union all select regexp_replace(coalesce(cnpj, ''), '[^0-9]', '', 'g'), null from public.producao_pedidos_neo),
  v as (select cnpj, max(lead_em) as lead_em from s where public.leads_cnpj_valido(cnpj) group by cnpj),
  ins as (
    insert into public.cliente_neo as c (cnpj, lead_em) select cnpj, lead_em from v
    on conflict (cnpj) do update set lead_em = excluded.lead_em
      where excluded.lead_em is not null and excluded.lead_em is distinct from c.lead_em
    returning 1)
  select count(*)::int from ins;
$$;

create or replace function public.cliente_neo_preparar(p_agora timestamptz default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_agora timestamptz; v_espera int; v_tam int; v_cnpjs text[]; v_log bigint;
begin
  perform pg_advisory_xact_lock(hashtext('neo_pedidos_xeotech'));   -- a mesma trava da §170
  v_agora := coalesce(p_agora, clock_timestamp());
  if exists (select 1 from public.neo_cliente_sync_log where http in (401, 403) and comecou_em > v_agora - interval '12 hours') then
    return jsonb_build_object('ok', false, 'motivo', 'token');   -- token vencido/sem acesso: só na próxima noite
  end if;
  v_espera := public.consulta_espera_s(v_agora);
  if v_espera > 0 then return jsonb_build_object('ok', false, 'motivo', 'vaga', 'espera_s', v_espera); end if;
  select coalesce(min(lote_max), 50) into v_tam from public.cliente_neo
   where lote_max is not null and (proxima_em is null or proxima_em <= v_agora);
  select array_agg(x.cnpj order by x.ord) into v_cnpjs from (
    select c.cnpj, row_number() over (order by c.lote_max nulls last, c.proxima_em nulls first, c.lead_em desc nulls last, c.cnpj) as ord
      from public.cliente_neo c where c.proxima_em is null or c.proxima_em <= v_agora
     order by ord limit v_tam) x;
  if v_cnpjs is null then return jsonb_build_object('ok', false, 'motivo', 'fila_vazia'); end if;
  insert into public.neo_cliente_sync_log (comecou_em, lote) values (v_agora, cardinality(v_cnpjs)) returning id into v_log;
  return jsonb_build_object('ok', true, 'log_id', v_log, 'cnpjs', to_jsonb(v_cnpjs));
end $$;

create or replace function public.cliente_neo_salvar(p_log_id bigint, p_cnpjs text[], p_dados jsonb, p_nao_encontrados text[]) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_agora timestamptz := clock_timestamp(); v_vieram text[]; v_nao text[] := coalesce(p_nao_encontrados, '{}'); n_cli int; n_nao int; n_fora int;
begin
  v_vieram := array(select x->>'cnpj' from jsonb_array_elements(coalesce(p_dados, '[]'::jsonb)) x where x->>'cnpj' = any(p_cnpjs));
  update public.cliente_neo c set situacao = 'cliente',
      neo_cliente_id = (d.x->>'neo_cliente_id')::bigint, nome = d.x->>'nome', cidade = d.x->>'cidade', uf = d.x->>'uf',
      tags = d.x->>'tags', classificacao = d.x->>'classificacao',
      atualizado_neo_em = (d.x->>'atualizado_neo_em')::timestamp at time zone 'America/Sao_Paulo',
      responsaveis = coalesce(d.x->'responsaveis', '[]'::jsonb),
      consultado_em = v_agora, proxima_em = v_agora + interval '7 days', lote_max = null
    from (select x from jsonb_array_elements(coalesce(p_dados, '[]'::jsonb)) x) d
   where c.cnpj = d.x->>'cnpj' and c.cnpj = any(p_cnpjs);
  get diagnostics n_cli = row_count;
  update public.cliente_neo set situacao = 'nao_encontrado', neo_cliente_id = null, nome = null, cidade = null, uf = null, tags = null,
      classificacao = null, atualizado_neo_em = null, responsaveis = '[]'::jsonb,
      consultado_em = v_agora, proxima_em = v_agora + interval '7 days', lote_max = null
   where cnpj = any(p_cnpjs) and cnpj = any(v_nao) and cnpj <> all(v_vieram);
  get diagnostics n_nao = row_count;
  update public.cliente_neo set proxima_em = v_agora + interval '1 day', lote_max = null   -- não veio em lista nenhuma
   where cnpj = any(p_cnpjs) and cnpj <> all(v_vieram) and cnpj <> all(v_nao);
  get diagnostics n_fora = row_count;
  update public.neo_cliente_sync_log set ok = true, http = 200, terminou_em = v_agora, vieram = n_cli, nao_encontrados = n_nao
   where id = p_log_id;
  return jsonb_build_object('clientes', n_cli, 'nao_encontrados', n_nao, 'sem_resposta', n_fora);
end $$;

-- Falha: fecha o log; 400/413/422/504 dividem o lote (lote_max = metade); com 1 CNPJ, ambíguo volta em 30 dias e o resto amanhã.
create or replace function public.cliente_neo_falhou(p_log_id bigint, p_cnpjs text[], p_http int, p_codigo text, p_retry_after_s int, p_erro text) returns void
language plpgsql security definer set search_path = public as $$
declare v_agora timestamptz := clock_timestamp();
begin
  update public.neo_cliente_sync_log set ok = false, http = p_http, codigo = left(p_codigo, 60), retry_after_s = p_retry_after_s,
      erro = left(p_erro, 500), terminou_em = v_agora
   where id = p_log_id;
  if p_http is null or p_http not in (400, 413, 422, 504) then return; end if;
  if cardinality(p_cnpjs) <= 1 then
    update public.cliente_neo set lote_max = null,
        situacao = case when p_codigo = 'CADASTRO_AMBIGUO' then 'ambiguo' else situacao end,
        consultado_em = case when p_codigo = 'CADASTRO_AMBIGUO' then v_agora else consultado_em end,
        proxima_em = v_agora + case when p_codigo = 'CADASTRO_AMBIGUO' then interval '30 days' else interval '1 day' end
     where cnpj = any(p_cnpjs);
  else
    update public.cliente_neo set lote_max = greatest(1, cardinality(p_cnpjs) / 2) where cnpj = any(p_cnpjs);
  end if;
end $$;

-- Painel: marcas por CNPJ. Gestor vê qualquer um; consultor só CNPJ de lead ou da Renovação dele.
create or replace function public.cliente_neo_marcas(p_cnpjs text[])
returns table(cnpj text, situacao text, donos jsonb, consultado_em timestamptz)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare v_uid uuid := auth.uid(); v_gestor boolean;
begin
  if v_uid is null then raise exception 'Entre no painel.'; end if;
  if coalesce(cardinality(p_cnpjs), 0) > 500 then raise exception 'No máximo 500 CNPJs por chamada.'; end if;
  v_gestor := coalesce(public.get_my_role(), '') in ('admin', 'supervisor');
  return query
  select c.cnpj, c.situacao,
         coalesce((select jsonb_agg(jsonb_build_object('eu', (r.x->>'estrutura_usuario_id')::bigint, 'profile_id', cn.profile_id,
                     'nome', coalesce(p.nome, r.x->>'nome'), 'equipe', r.x->>'equipe') order by r.ord)
                     from jsonb_array_elements(c.responsaveis) with ordinality r(x, ord)
                     left join public.consultor_neo cn on cn.neo_usuario_id = (r.x->>'estrutura_usuario_id')::bigint
                     left join public.profiles p on p.id = cn.profile_id
                    where coalesce((r.x->>'ativo')::boolean, true)), '[]'::jsonb),
         c.consultado_em
    from public.cliente_neo c
   where c.cnpj = any(p_cnpjs)
     and (v_gestor
       or exists (select 1 from public.leads l where l.dono_id = v_uid and regexp_replace(coalesce(l.cnpj, ''), '[^0-9]', '', 'g') = c.cnpj)
       or exists (select 1 from public.renovacao_carteira rc where rc.consultor_id = v_uid and rc.cnpj_digits = c.cnpj));
end $$;

-- Painel: carteira no NEO por consultor, entre os clientes do painel; linha eu = null = sem dono ativo.
create or replace function public.cliente_neo_carteira()
returns table(eu bigint, profile_id uuid, nome text, equipe text, clientes int, na_renovacao int)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  if coalesce(public.get_my_role(), '') not in ('admin', 'supervisor') then raise exception 'Só admin e supervisor.'; end if;
  return query
  with cli as (
    select c.cnpj, c.responsaveis, exists (select 1 from public.renovacao_carteira rc where rc.cnpj_digits = c.cnpj and rc.na_base) as na_rn
      from public.cliente_neo c where c.situacao = 'cliente'),
  resp as (
    select cli.cnpj, cli.na_rn, (x->>'estrutura_usuario_id')::bigint as eu, x->>'nome' as nome_neo, x->>'equipe' as equipe
      from cli cross join lateral jsonb_array_elements(cli.responsaveis) x where coalesce((x->>'ativo')::boolean, true)),
  sem as (select cli.cnpj, cli.na_rn from cli where not exists (select 1 from resp where resp.cnpj = cli.cnpj))
  select * from (
    select resp.eu, cn.profile_id, coalesce(max(p.nome), max(resp.nome_neo)), max(resp.equipe),
           count(distinct resp.cnpj)::int, (count(distinct resp.cnpj) filter (where resp.na_rn))::int
      from resp left join public.consultor_neo cn on cn.neo_usuario_id = resp.eu left join public.profiles p on p.id = cn.profile_id
     group by resp.eu, cn.profile_id
    union all
    select null::bigint, null::uuid, 'Sem dono', null, count(*)::int, (count(*) filter (where sem.na_rn))::int from sem having count(*) > 0
  ) t order by 5 desc, 3;
end $$;

revoke all on function public.consulta_espera_s(timestamptz) from public, anon, authenticated;
revoke all on function public.cliente_neo_semear() from public, anon, authenticated;
revoke all on function public.cliente_neo_preparar(timestamptz) from public, anon, authenticated;
revoke all on function public.cliente_neo_salvar(bigint, text[], jsonb, text[]) from public, anon, authenticated;
revoke all on function public.cliente_neo_falhou(bigint, text[], int, text, int, text) from public, anon, authenticated;
grant execute on function public.cliente_neo_semear(), public.cliente_neo_preparar(timestamptz),
  public.cliente_neo_salvar(bigint, text[], jsonb, text[]), public.cliente_neo_falhou(bigint, text[], int, text, int, text) to service_role;
revoke all on function public.cliente_neo_marcas(text[]) from public, anon;
revoke all on function public.cliente_neo_carteira() from public, anon;
grant execute on function public.cliente_neo_marcas(text[]), public.cliente_neo_carteira() to authenticated;

select public.cliente_neo_semear();   -- 1ª carga da fila (~10 mil CNPJs em 30/11)
