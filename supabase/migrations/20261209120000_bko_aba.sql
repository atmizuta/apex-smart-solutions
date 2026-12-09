-- §198 Aba BKO: anotações do BKO por pedido (Esteira e Devolvidos) e RPCs. Sem dado de cliente neste arquivo.
-- O vínculo com o NEO é pelo numero_pedido, SEM FK: o sync-producao apaga item que some do NEO e a anotação fica.

create table if not exists public.bko_pedido (
  id bigserial primary key,
  numero_pedido text unique,
  cnpj text,
  razao text,
  cotacao text,
  linhas int check (linhas is null or linhas between 0 and 9999),
  esteira text,
  regiao text check (regiao in ('capital', 'interior')),
  status_esteira text check (status_esteira in ('NOVO', 'ANDAMENTO', 'PORTADO')),
  radar text,
  setor text check (setor in ('REABERTO', 'CANCELADO', 'BOC')),
  status_devolvido text check (status_devolvido in ('DEVOLVIDO', 'REABERTO', 'CANCELADO', 'PARCEIRO')),
  motivos text check (motivos is null or length(motivos) <= 4000),
  obs text check (obs is null or length(obs) <= 1000),
  atualizado_por uuid default auth.uid(),
  atualizado_em timestamptz not null default now(),
  constraint bko_pedido_manual_tem_razao check (numero_pedido is not null or razao is not null)
);
create index if not exists bko_pedido_cnpj on public.bko_pedido (cnpj);
alter table public.bko_pedido enable row level security;   -- sem policy: só pelas RPCs
revoke all on public.bko_pedido from anon, authenticated;

create or replace function public.bko_pode() returns boolean
language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from public.profiles p where p.id = auth.uid() and p.role in ('admin', 'supervisor'))
$$;

create or replace function public.bko_salvar(p_id bigint, p_numero_pedido text, p_campos jsonb)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare
  c jsonb := coalesce(p_campos, '{}'::jsonb);
  v_id bigint := p_id;
  v_extra text;
  v public.bko_pedido%rowtype;
begin
  if not public.bko_pode() then raise exception 'sem permissão'; end if;
  select string_agg(k, ', ') into v_extra from jsonb_object_keys(c) k
   where k not in ('cnpj', 'razao', 'cotacao', 'linhas', 'esteira', 'regiao', 'status_esteira', 'radar', 'setor', 'status_devolvido', 'motivos', 'obs');
  if v_extra is not null then raise exception 'campo não editável: %', v_extra; end if;
  if v_id is null and nullif(btrim(p_numero_pedido), '') is not null then
    select id into v_id from public.bko_pedido where numero_pedido = btrim(p_numero_pedido);
  end if;
  if v_id is null then
    insert into public.bko_pedido (numero_pedido, cnpj, razao)
    select nullif(btrim(p_numero_pedido), ''),
           coalesce(n.cnpj, nullif(regexp_replace(coalesce(c->>'cnpj', ''), '\D', '', 'g'), '')),
           coalesce(n.cliente, nullif(btrim(regexp_replace(coalesce(c->>'razao', ''), '\s+', ' ', 'g')), ''))
      from (select 1) x
      left join lateral (select p.cnpj, p.cliente from public.producao_pedidos_neo p
                          where p.numero_pedido = btrim(p_numero_pedido) order by p.cadastro desc nulls last limit 1) n on true
    returning id into v_id;
  end if;
  update public.bko_pedido b set
    cnpj = case when c ? 'cnpj' then nullif(regexp_replace(coalesce(c->>'cnpj', ''), '\D', '', 'g'), '') else b.cnpj end,
    razao = case when c ? 'razao' then nullif(btrim(regexp_replace(coalesce(c->>'razao', ''), '\s+', ' ', 'g')), '') else b.razao end,
    cotacao = case when c ? 'cotacao' then nullif(btrim(c->>'cotacao'), '') else b.cotacao end,
    linhas = case when c ? 'linhas' then nullif(regexp_replace(coalesce(c->>'linhas', ''), '\D', '', 'g'), '')::int else b.linhas end,
    esteira = case when c ? 'esteira' then nullif(upper(btrim(c->>'esteira')), '') else b.esteira end,
    regiao = case when c ? 'regiao' then nullif(lower(btrim(c->>'regiao')), '') else b.regiao end,
    status_esteira = case when c ? 'status_esteira' then nullif(upper(btrim(c->>'status_esteira')), '') else b.status_esteira end,
    radar = case when c ? 'radar' then nullif(btrim(c->>'radar'), '') else b.radar end,
    setor = case when c ? 'setor' then nullif(upper(btrim(c->>'setor')), '') else b.setor end,
    status_devolvido = case when c ? 'status_devolvido' then nullif(upper(btrim(c->>'status_devolvido')), '') else b.status_devolvido end,
    motivos = case when c ? 'motivos' then nullif(btrim(regexp_replace(coalesce(c->>'motivos', ''), '[\r\n]+', ' ', 'g')), '') else b.motivos end,
    obs = case when c ? 'obs' then nullif(btrim(c->>'obs'), '') else b.obs end,
    atualizado_por = auth.uid(), atualizado_em = now()
  where b.id = v_id
  returning * into v;
  if v.id is null then raise exception 'registro não encontrado'; end if;
  return to_jsonb(v);
end $$;

-- SMS da Claro por número: arquivo "Portabilidade CPC" que a aba Pendências (Anderson) importa. Só leitura.
create or replace function public.bko_portab_claro() returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
begin
  if not public.bko_pode() then raise exception 'sem permissão'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('msisdn', c.msisdn, 'status_ea', c.status_ea,
                                                        'motivo_recusa', c.motivo_recusa, 'id_cotacao', c.id_cotacao))
                     from public.pendencias_claro c where coalesce(c.msisdn, '') <> ''), '[]'::jsonb);
end $$;

create or replace function public.bko_esteira() returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
begin
  if not public.bko_pode() then raise exception 'sem permissão'; end if;
  return coalesce((
    with alvo as (
      select numero_pedido from public.producao_pedidos_neo
       where etapa in ('ENTREGA (NEOCRM)', 'PORTABILIDADE EM ANDAMENTO (NEOCRM)', 'PORTABILIDADE EM TRATATIVA (NEOCRM)')
      union
      select numero_pedido from public.bko_pedido where regiao is not null and numero_pedido is not null),
    neo as (
      select p.numero_pedido, max(p.cliente) razao, max(p.cnpj) cnpj, sum(coalesce(p.quantidade, 1))::int linhas,
             (array_agg(p.etapa order by p.atualizacao desc nulls last))[1] etapa,
             (array_agg(r.raw->>'ddd' order by p.item_id) filter (where coalesce(r.raw->>'ddd', '') <> ''))[1] ddd
        from public.producao_pedidos_neo p
        left join public.producao_neo_raw r on r.item_id = p.item_id
       where p.numero_pedido in (select numero_pedido from alvo)
       group by p.numero_pedido)
    select jsonb_agg(jsonb_build_object(
             'id', b.id, 'numero_pedido', coalesce(n.numero_pedido, b.numero_pedido),
             'razao', coalesce(n.razao, b.razao), 'cnpj', coalesce(n.cnpj, b.cnpj),
             'linhas', coalesce(n.linhas, b.linhas),
             'esteira', coalesce(regexp_replace(n.etapa, '\s*\(NEOCRM\)\s*$', ''), b.esteira),
             'regiao', b.regiao,
             'regiao_sugerida', case when n.ddd is null then null when n.ddd = '11' then 'capital' else 'interior' end,
             'cotacao', b.cotacao, 'status_esteira', b.status_esteira, 'obs', b.obs)
           order by coalesce(n.razao, b.razao))
      from neo n
      full join public.bko_pedido b on b.numero_pedido = n.numero_pedido
     where n.numero_pedido is not null or b.regiao is not null
  ), '[]'::jsonb);
end $$;

create or replace function public.bko_devolvidos(p_mes date) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare
  v_ini date := date_trunc('month', coalesce(p_mes, (now() at time zone 'America/Sao_Paulo')::date))::date;
  v_fim date := (date_trunc('month', coalesce(p_mes, (now() at time zone 'America/Sao_Paulo')::date)) + interval '1 month')::date;
begin
  if not public.bko_pode() then raise exception 'sem permissão'; end if;
  return coalesce((
    with dev as (
      select p.numero_pedido, max(p.cliente) razao, max(p.cnpj) cnpj, bool_or(p.etapa = 'DEVOLVIDO (NEOCRM)') devolvido_agora
        from public.producao_pedidos_neo p
       where p.numero_pedido in (select numero_pedido from public.producao_pedidos_neo
                                  where etapa = 'DEVOLVIDO (NEOCRM)' and cadastro >= v_ini and cadastro < v_fim)
       group by p.numero_pedido),
    mov as (
      select numero_pedido, max(entrou_em) entrou from public.pedido_movimentacoes
       where etapa ilike 'DEVOLVIDO%' group by numero_pedido)
    select jsonb_agg(jsonb_build_object(
             'id', b.id, 'numero_pedido', coalesce(d.numero_pedido, b.numero_pedido),
             'razao', coalesce(d.razao, b.razao), 'cnpj', coalesce(d.cnpj, b.cnpj),
             'radar', b.radar, 'setor', b.setor, 'status_devolvido', b.status_devolvido, 'motivos', b.motivos,
             'devolvido_agora', coalesce(d.devolvido_agora, false),
             'dias', case when m.entrou is null then null
                          else (now() at time zone 'America/Sao_Paulo')::date - (m.entrou at time zone 'America/Sao_Paulo')::date end)
           order by coalesce(d.razao, b.razao))
      from dev d
      full join public.bko_pedido b on b.numero_pedido = d.numero_pedido
      left join mov m on m.numero_pedido = coalesce(d.numero_pedido, b.numero_pedido)
     where d.numero_pedido is not null
        or (b.status_devolvido is not null and b.atualizado_em >= v_ini and b.atualizado_em < v_fim)
  ), '[]'::jsonb);
end $$;

-- Painel = DASHBOARD PORT da planilha. Portabilidade: mesmo critério da §169 (item = número, mês de cadastro).
create or replace function public.bko_painel() returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare v_mes date := date_trunc('month', (now() at time zone 'America/Sao_Paulo'))::date;
begin
  if not public.bko_pode() then raise exception 'sem permissão'; end if;
  return jsonb_build_object(
    'portabilidade', coalesce((
      select jsonb_agg(jsonb_build_object('mes', mes, 'linhas', linhas, 'portadas', portadas) order by mes)
        from (select date_trunc('month', cadastro at time zone 'America/Sao_Paulo')::date mes, count(*)::int linhas,
                     count(*) filter (where etapa ilike 'CONCLUIDO%')::int portadas
                from public.producao_pedidos_neo
               where grupo = 'VOZ - Portabilidade' and cadastro >= date '2026-06-01'   -- a planilha começa em JUN/2026
               group by 1) t), '[]'::jsonb),
    'vendas', (
      select jsonb_build_object(
               'biometria', count(distinct numero_pedido) filter (where etapa = 'BIOMETRIA (NEOCRM)'),
               'chamados', count(distinct numero_pedido) filter (where etapa = 'CHAMADOS (NEOCRM)'),
               'devolvidos', count(distinct numero_pedido) filter (where etapa = 'DEVOLVIDO (NEOCRM)'),
               'credito', count(distinct numero_pedido) filter (where etapa = 'CREDITO (NEOCRM)'))
        from public.producao_pedidos_neo
       where cadastro >= v_mes and cadastro < (v_mes + interval '1 month')));
end $$;

revoke all on function public.bko_pode(), public.bko_salvar(bigint, text, jsonb), public.bko_portab_claro(),
  public.bko_esteira(), public.bko_devolvidos(date), public.bko_painel() from public, anon;
grant execute on function public.bko_pode(), public.bko_salvar(bigint, text, jsonb), public.bko_portab_claro(),
  public.bko_esteira(), public.bko_devolvidos(date), public.bko_painel() to authenticated;
