-- §211 Planilha do BKO manda (planilha → painel, um sentido só). Sem dado de cliente neste arquivo.
-- A Edge Function bko-planilha lê a planilha a cada 2 min e chama bko_planilha_sync(p_dados, p_hash).
-- O ID da planilha fica em config.bko_planilha ({"sheet_id": "..."}), gravado à parte: nunca no repositório (repo público).
-- Campo que vem da planilha fica travado no painel (planilha_em / planilha_esteira_em / planilha_dev_em preenchidos);
-- cliente/pedido que sai da planilha destrava e fica com o último valor. Nada é apagado das tabelas do painel.
begin;

alter table public.portabilidade_controle add column if not exists planilha_em timestamptz;
alter table public.bko_pedido add column if not exists planilha_esteira_em timestamptz;
alter table public.bko_pedido add column if not exists planilha_dev_em timestamptz;
alter table public.portabilidade_historico alter column user_id drop not null;   -- mudança feita pela planilha não tem usuário

-- Retrato da última leitura da planilha (substituído a cada rodada que muda). Linha sem pedido casado aparece só daqui.
create table if not exists public.bko_planilha_linha (
  id bigint generated always as identity primary key,
  tipo text not null check (tipo in ('portabilidade', 'esteira', 'devolvidos')),
  ordem int not null default 0,          -- portabilidade: 0 = aba do mês atual, 1 = mês anterior
  cnpj text, razao text, telefone text, janela text, status_sms text, status text,
  cotacao text, linhas int, esteira text, regiao text, radar text, setor text, motivos text,
  numero_pedido text,                    -- pedido do NEO casado na rodada
  bko_id bigint                          -- ou anotação manual do BKO (sem pedido) casada pelo CNPJ
);
create index if not exists bko_planilha_linha_tipo on public.bko_planilha_linha (tipo);
alter table public.bko_planilha_linha enable row level security;   -- sem policy: só pelas RPCs
revoke all on public.bko_planilha_linha from anon, authenticated;

create or replace function public.bko_planilha_sync(p_dados jsonb, p_hash text)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare
  v_agora text := to_char(now() at time zone 'America/Sao_Paulo', 'DD/MM/YYYY HH24:MI');
  v_hash text; v_hash_em timestamptz;
  n_port int; n_hist int; n_est int; n_dev int;
begin
  select valor, atualizado_em into v_hash, v_hash_em from public.config where chave = 'bko_planilha_hash';
  -- planilha igual à da última rodada: só marca o horário. Refaz tudo a cada 15 min mesmo igual (pedido novo no NEO casa depois).
  if v_hash = p_hash and v_hash_em > now() - interval '15 minutes' then
    insert into public.config (chave, valor, atualizado_em) values ('bko_planilha_atualizado_em', v_agora, now()), ('bko_planilha_erro', '', now())
    on conflict (chave) do update set valor = excluded.valor, atualizado_em = now();
    return jsonb_build_object('igual', true);
  end if;

  delete from public.bko_planilha_linha where true;   -- pg_safeupdate recusa DELETE sem WHERE quando a chamada vem pela API
  insert into public.bko_planilha_linha (tipo, ordem, cnpj, razao, telefone, janela, status_sms, status)
  select 'portabilidade', coalesce(nullif(x->>'ordem', '')::int, 0), regexp_replace(coalesce(x->>'cnpj', ''), '\D', '', 'g'),
         nullif(btrim(regexp_replace(coalesce(x->>'razao', ''), '\s+', ' ', 'g')), ''),
         nullif(right(regexp_replace(coalesce(x->>'telefone', ''), '\D', '', 'g'), 11), ''),
         nullif(btrim(x->>'janela'), ''),
         nullif(upper(btrim(regexp_replace(coalesce(x->>'status_sms', ''), '\s+', ' ', 'g'))), ''),
         nullif(upper(btrim(regexp_replace(coalesce(x->>'status', ''), '\s+', ' ', 'g'))), '')
    from jsonb_array_elements(coalesce(p_dados->'portabilidade', '[]'::jsonb)) x;
  insert into public.bko_planilha_linha (tipo, cnpj, razao, cotacao, linhas, esteira, status, regiao)
  select 'esteira', regexp_replace(coalesce(x->>'cnpj', ''), '\D', '', 'g'),
         nullif(btrim(regexp_replace(coalesce(x->>'razao', ''), '\s+', ' ', 'g')), ''), nullif(btrim(x->>'cotacao'), ''),
         nullif(left(regexp_replace(coalesce(x->>'linhas', ''), '\D', '', 'g'), 4), '')::int,
         nullif(upper(btrim(x->>'esteira')), ''), nullif(upper(btrim(x->>'status')), ''), lower(btrim(x->>'regiao'))
    from jsonb_array_elements(coalesce(p_dados->'esteira', '[]'::jsonb)) x
   where lower(btrim(x->>'regiao')) in ('capital', 'interior');
  insert into public.bko_planilha_linha (tipo, cnpj, razao, radar, setor, status, motivos)
  select 'devolvidos', regexp_replace(coalesce(x->>'cnpj', ''), '\D', '', 'g'),
         nullif(btrim(regexp_replace(coalesce(x->>'razao', ''), '\s+', ' ', 'g')), ''), nullif(btrim(x->>'radar'), ''),
         nullif(upper(btrim(x->>'setor')), ''), nullif(upper(btrim(x->>'status')), ''),
         nullif(left(btrim(regexp_replace(coalesce(x->>'motivos', ''), '[\r\n]+', ' ', 'g')), 4000), '')
    from jsonb_array_elements(coalesce(p_dados->'devolvidos', '[]'::jsonb)) x;

  -- casar com o NEO pelo CNPJ (mesma regra da importação de 10/12, §200); sem pedido: anotação manual do mesmo CNPJ
  update public.bko_planilha_linha l set numero_pedido = (
      select p.numero_pedido from public.producao_pedidos_neo p where p.cnpj = l.cnpj
         and p.etapa in ('ENTREGA (NEOCRM)', 'PORTABILIDADE EM ANDAMENTO (NEOCRM)', 'PORTABILIDADE EM TRATATIVA (NEOCRM)', 'CONCLUIDO (NEOCRM)')
       order by p.cadastro desc nulls last limit 1)
   where l.tipo = 'esteira' and l.cnpj <> '';
  update public.bko_planilha_linha l set numero_pedido = (
      select p.numero_pedido from public.producao_pedidos_neo p where p.cnpj = l.cnpj
       order by (p.etapa = 'DEVOLVIDO (NEOCRM)') desc, p.cadastro desc nulls last limit 1)
   where l.tipo = 'devolvidos' and l.cnpj <> '';
  update public.bko_planilha_linha l set bko_id = (
      select b.id from public.bko_pedido b where b.numero_pedido is null and b.cnpj = l.cnpj
       order by (b.regiao is not distinct from l.regiao) desc, b.id limit 1)
   where l.tipo in ('esteira', 'devolvidos') and l.numero_pedido is null and l.cnpj <> '';

  -- Esteira: um alvo por pedido; status "o mais atrasado" (ANDAMENTO › NOVO › PORTADO)
  create temp table if not exists _bp_est (numero_pedido text, bko_id bigint, regiao text, cotacao text, st text) on commit drop;
  truncate _bp_est;
  insert into _bp_est
  select numero_pedido, bko_id, max(regiao), max(cotacao),
         case when bool_or(status = 'ANDAMENTO') then 'ANDAMENTO' when bool_or(status = 'NOVO') then 'NOVO' when bool_or(status = 'PORTADO') then 'PORTADO' end
    from public.bko_planilha_linha where tipo = 'esteira' and (numero_pedido is not null or bko_id is not null)
   group by numero_pedido, bko_id;
  insert into public.bko_pedido as b (numero_pedido, cnpj, razao, regiao, cotacao, status_esteira, planilha_esteira_em, atualizado_por)
  select e.numero_pedido, n.cnpj, n.cliente, e.regiao, e.cotacao, e.st, now(), null
    from _bp_est e left join lateral (select p.cnpj, p.cliente from public.producao_pedidos_neo p where p.numero_pedido = e.numero_pedido
                                       order by p.cadastro desc nulls last limit 1) n on true
   where e.numero_pedido is not null
  on conflict (numero_pedido) do update set regiao = excluded.regiao, cotacao = excluded.cotacao, status_esteira = excluded.status_esteira,
      planilha_esteira_em = coalesce(b.planilha_esteira_em, now()), atualizado_em = now(), atualizado_por = null
   where (b.regiao, b.cotacao, b.status_esteira) is distinct from (excluded.regiao, excluded.cotacao, excluded.status_esteira) or b.planilha_esteira_em is null;
  update public.bko_pedido b set regiao = e.regiao, cotacao = e.cotacao, status_esteira = e.st,
         planilha_esteira_em = coalesce(b.planilha_esteira_em, now()), atualizado_em = now(), atualizado_por = null
    from _bp_est e
   where e.numero_pedido is null and b.id = e.bko_id
     and ((b.regiao, b.cotacao, b.status_esteira) is distinct from (e.regiao, e.cotacao, e.st) or b.planilha_esteira_em is null);
  update public.bko_pedido b set planilha_esteira_em = null
   where b.planilha_esteira_em is not null
     and not exists (select 1 from public.bko_planilha_linha l where l.tipo = 'esteira' and (l.numero_pedido = b.numero_pedido or l.bko_id = b.id));
  select count(*) into n_est from _bp_est;

  -- Devolvidos: um alvo por pedido; só valores aceitos pelo painel (resto fica vazio)
  create temp table if not exists _bp_dev (numero_pedido text, bko_id bigint, radar text, setor text, st text, motivos text) on commit drop;
  truncate _bp_dev;
  insert into _bp_dev
  select numero_pedido, bko_id, max(radar), max(setor) filter (where setor in ('REABERTO', 'CANCELADO', 'BOC')),
         max(status) filter (where status in ('DEVOLVIDO', 'REABERTO', 'CANCELADO', 'PARCEIRO')), left(string_agg(distinct motivos, ' | '), 4000)
    from public.bko_planilha_linha where tipo = 'devolvidos' and (numero_pedido is not null or bko_id is not null)
   group by numero_pedido, bko_id;
  insert into public.bko_pedido as b (numero_pedido, cnpj, razao, radar, setor, status_devolvido, motivos, planilha_dev_em, atualizado_por)
  select d.numero_pedido, n.cnpj, n.cliente, d.radar, d.setor, d.st, d.motivos, now(), null
    from _bp_dev d left join lateral (select p.cnpj, p.cliente from public.producao_pedidos_neo p where p.numero_pedido = d.numero_pedido
                                       order by p.cadastro desc nulls last limit 1) n on true
   where d.numero_pedido is not null
  on conflict (numero_pedido) do update set radar = excluded.radar, setor = excluded.setor, status_devolvido = excluded.status_devolvido, motivos = excluded.motivos,
      planilha_dev_em = coalesce(b.planilha_dev_em, now()), atualizado_em = now(), atualizado_por = null
   where (b.radar, b.setor, b.status_devolvido, b.motivos) is distinct from (excluded.radar, excluded.setor, excluded.status_devolvido, excluded.motivos)
      or b.planilha_dev_em is null;
  update public.bko_pedido b set radar = d.radar, setor = d.setor, status_devolvido = d.st, motivos = d.motivos,
         planilha_dev_em = coalesce(b.planilha_dev_em, now()), atualizado_em = now(), atualizado_por = null
    from _bp_dev d
   where d.numero_pedido is null and b.id = d.bko_id
     and ((b.radar, b.setor, b.status_devolvido, b.motivos) is distinct from (d.radar, d.setor, d.st, d.motivos) or b.planilha_dev_em is null);
  update public.bko_pedido b set planilha_dev_em = null
   where b.planilha_dev_em is not null
     and not exists (select 1 from public.bko_planilha_linha l where l.tipo = 'devolvidos' and (l.numero_pedido = b.numero_pedido or l.bko_id = b.id));
  select count(*) into n_dev from _bp_dev;

  -- Portabilidade (§169): etapa do cliente pela aba mais nova em que ele aparece; dentro dela, o mais atrasado vence
  create temp table if not exists _bp_port (cnpj text, usuario_id bigint, etapa text, de text) on commit drop;
  truncate _bp_port;
  insert into _bp_port
  with l as (select cnpj, status_sms sms, status st, ordem from public.bko_planilha_linha where tipo = 'portabilidade' and cnpj <> ''),
  rec as (select cnpj, min(ordem) o from l group by cnpj),
  alvo as (
    select l.cnpj,
           case when bool_or(l.sms = 'ROTA ENTREGA') then 'aguardando_sms'
                when bool_or(l.sms = 'SEM RESPOSTA DO SMS') then 'sem_resposta'
                when bool_or(l.sms = 'RESPONDIDO SMS') then 'confirmou'
                when bool_or(l.sms = 'CANCELADO' or l.st = 'LINHA CANCELADA') then 'desistiu' end etapa
      from l join rec on rec.cnpj = l.cnpj and rec.o = l.ordem group by l.cnpj),
  cli as (   -- clientes da §169 com linha ainda aberta no NEO ("Portado" e as perdas seguem automáticas pelo NEO)
    select distinct p.cnpj, p.usuario_id::bigint usuario_id from public.producao_pedidos_neo p
     where p.grupo = 'VOZ - Portabilidade' and p.cadastro >= date '2026-09-01' and p.usuario_id is not null
       and p.etapa not ilike 'CONCLUIDO%' and p.etapa not ilike 'VENDA PERDIDA%' and p.etapa not ilike 'DEVOLVIDO%')
  select c.cnpj, c.usuario_id, a.etapa, coalesce(pc.etapa, 'aguardando_sms')
    from alvo a join cli c on c.cnpj = a.cnpj
    left join public.portabilidade_controle pc on pc.cnpj = c.cnpj and pc.usuario_id = c.usuario_id
   where a.etapa is not null;
  insert into public.portabilidade_controle as c (cnpj, usuario_id, etapa, motivo, planilha_em, atualizado_em, atualizado_por)
  select cnpj, usuario_id, etapa, case when etapa = 'desistiu' then 'Cancelado na planilha BKO' end, now(), now(), null from _bp_port
  on conflict (cnpj, usuario_id) do update set etapa = excluded.etapa,
      motivo = case when excluded.etapa = 'desistiu' then coalesce(c.motivo, excluded.motivo) end,
      planilha_em = coalesce(c.planilha_em, now()), atualizado_em = now(), atualizado_por = null
   where c.etapa is distinct from excluded.etapa or c.planilha_em is null;
  insert into public.portabilidade_historico (cnpj, usuario_id, user_id, tipo, de, para, texto)
  select cnpj, usuario_id, null, 'etapa', de, etapa, 'planilha BKO' from _bp_port where etapa is distinct from de;
  get diagnostics n_hist = row_count;
  update public.portabilidade_controle c set planilha_em = null
   where c.planilha_em is not null and not exists (select 1 from _bp_port t where t.cnpj = c.cnpj and t.usuario_id = c.usuario_id);
  select count(*) into n_port from _bp_port;

  insert into public.config (chave, valor, atualizado_em)
  values ('bko_planilha_hash', p_hash, now()), ('bko_planilha_atualizado_em', v_agora, now()), ('bko_planilha_erro', '', now())
  on conflict (chave) do update set valor = excluded.valor, atualizado_em = now();
  return jsonb_build_object('igual', false, 'clientes_portabilidade', n_port, 'mudaram_etapa', n_hist, 'esteira', n_est, 'devolvidos', n_dev,
    'sem_pedido', (select count(*) from public.bko_planilha_linha where tipo in ('esteira', 'devolvidos') and numero_pedido is null and bko_id is null));
end $$;
revoke all on function public.bko_planilha_sync(jsonb, text) from public, anon, authenticated;
grant execute on function public.bko_planilha_sync(jsonb, text) to service_role;

-- Horário da última leitura, erro e a planilha por número (BKO › Portabilidade). Telefone com 11 dígitos, como o painel casa.
create or replace function public.bko_planilha_info() returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
begin
  if not public.bko_pode() then raise exception 'sem permissão'; end if;
  return jsonb_build_object(
    'atualizado_em', (select nullif(valor, '') from public.config where chave = 'bko_planilha_atualizado_em'),
    'erro', (select nullif(valor, '') from public.config where chave = 'bko_planilha_erro'),
    'port', coalesce((select jsonb_agg(jsonb_build_object('telefone', telefone, 'janela', janela, 'status_sms', status_sms, 'status', status) order by ordem desc, id)
                        from public.bko_planilha_linha where tipo = 'portabilidade' and telefone is not null), '[]'::jsonb));
end $$;
revoke all on function public.bko_planilha_info() from public, anon;
grant execute on function public.bko_planilha_info() to authenticated;

-- §169 quadro: + 'planilha' (etapa travada). Resto igual à 20261126170000.
create or replace function public.portabilidade_quadro(p_mes date default null)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $$
declare v_ini date := coalesce(date_trunc('month', p_mes)::date, date_trunc('month', (now() at time zone 'America/Sao_Paulo'))::date); v_res jsonb;
begin
  if auth.uid() is null then raise exception 'não autenticado'; end if;
  with l as (
    select p.item_id, p.numero_pedido, p.cnpj, p.cliente, p.usuario_id, p.usuario, p.etapa, p.cadastro, p.data_portabilidade,
           r.raw->>'numeroTelefoneItem' as tel_item, r.raw->>'ddd' as ddd,
           case when p.etapa ilike 'CONCLUIDO%' then 'portada' when p.etapa ilike 'VENDA PERDIDA%' or p.etapa ilike 'DEVOLVIDO%' then 'encerrada' else 'aberta' end as situacao
      from public.producao_pedidos_neo p left join public.producao_neo_raw r on r.item_id = p.item_id
     where p.grupo = 'VOZ - Portabilidade' and p.cadastro >= v_ini and p.cadastro < (v_ini + interval '1 month')
       and p.cnpj is not null and p.usuario_id is not null and public.portab_pode(p.usuario_id::bigint)
  ), g as (
    select l.cnpj, l.usuario_id::bigint usuario_id, max(l.cliente) cliente, max(l.usuario) usuario, count(*) total,
           count(*) filter (where situacao='aberta') abertas, count(*) filter (where situacao='portada') portadas, count(*) filter (where situacao='encerrada') encerradas,
           min(l.cadastro) primeiro_cadastro,
           jsonb_agg(jsonb_build_object('item_id', l.item_id, 'pedido', l.numero_pedido, 'etapa', l.etapa, 'situacao', l.situacao,
                     'ddd', l.ddd, 'telefone', l.tel_item, 'cadastro', l.cadastro, 'data_portabilidade', l.data_portabilidade) order by l.cadastro, l.item_id) linhas
      from l group by l.cnpj, l.usuario_id)
  select coalesce(jsonb_agg(jsonb_build_object('cnpj', g.cnpj, 'usuario_id', g.usuario_id, 'cliente', g.cliente, 'usuario', g.usuario,
      'total', g.total, 'abertas', g.abertas, 'portadas', g.portadas, 'encerradas', g.encerradas, 'primeiro_cadastro', g.primeiro_cadastro, 'linhas', g.linhas,
      'etapa', case when g.abertas = 0 and g.portadas > 0 then 'portado' when g.abertas = 0 then 'desistiu' else coalesce(c.etapa, 'aguardando_sms') end,
      'origem', case when g.abertas = 0 and g.portadas = 0 then 'neo' else null end,
      'motivo', case when g.abertas = 0 and g.portadas = 0 then 'Venda perdida/devolvida no Neo' else c.motivo end,
      'planilha', c.planilha_em is not null and g.abertas > 0,
      'reenvios', coalesce(c.reenvios, 0), 'proximo_retorno', c.proximo_retorno, 'observacao', c.observacao, 'atualizado_em', c.atualizado_em) order by g.primeiro_cadastro), '[]'::jsonb)
    into v_res from g left join public.portabilidade_controle c on c.cnpj = g.cnpj and c.usuario_id = g.usuario_id;
  return v_res;
end $$;

-- §169 registrar: etapa travada quando vem da planilha (o resto da ficha segue livre). Base = versão do banco em 14/12.
create or replace function public.portabilidade_registrar(
  p_cnpj text, p_usuario bigint, p_etapa text default null, p_reenviou boolean default false,
  p_retorno date default null, p_limpar_retorno boolean default false, p_observacao text default null, p_motivo text default null)
 returns jsonb language plpgsql security definer set search_path to 'public'
as $$
declare v_old public.portabilidade_controle%rowtype; v_new public.portabilidade_controle%rowtype;
begin
  if auth.uid() is null then raise exception 'não autenticado'; end if;
  if not public.portab_pode(p_usuario) then raise exception 'sem acesso a este cliente'; end if;
  if p_etapa is not null and p_etapa not in ('aguardando_sms', 'sms_reenviado', 'sem_resposta', 'confirmou', 'desistiu') then raise exception 'etapa inválida'; end if;
  if not exists (select 1 from public.producao_pedidos_neo p where p.cnpj = p_cnpj and p.usuario_id = p_usuario and p.grupo = 'VOZ - Portabilidade') then raise exception 'cliente sem portabilidade'; end if;
  if not exists (select 1 from public.producao_pedidos_neo p where p.cnpj = p_cnpj and p.usuario_id = p_usuario and p.grupo = 'VOZ - Portabilidade'
                    and p.etapa not ilike 'CONCLUIDO%' and p.etapa not ilike 'VENDA PERDIDA%' and p.etapa not ilike 'DEVOLVIDO%') then
    raise exception 'pedido já encerrado no Neo'; end if;
  if p_etapa = 'desistiu' and nullif(btrim(coalesce(p_motivo, '')), '') is null then raise exception 'informe o motivo da desistência'; end if;
  select * into v_old from public.portabilidade_controle where cnpj = p_cnpj and usuario_id = p_usuario;
  if not found then v_old.etapa := 'aguardando_sms'; v_old.reenvios := 0; end if;
  if v_old.planilha_em is not null and p_etapa is not null and p_etapa is distinct from v_old.etapa then
    raise exception 'etapa vem da planilha BKO'; end if;
  v_new.etapa := coalesce(p_etapa, v_old.etapa);
  v_new.reenvios := v_old.reenvios + case when p_reenviou then 1 else 0 end;
  if p_reenviou and p_etapa is null and v_old.etapa = 'aguardando_sms' and v_old.planilha_em is null then v_new.etapa := 'sms_reenviado'; end if;
  v_new.motivo := case when v_new.etapa = 'desistiu' then coalesce(nullif(btrim(p_motivo), ''), v_old.motivo) else null end;
  v_new.proximo_retorno := case when p_limpar_retorno then null else coalesce(p_retorno, v_old.proximo_retorno) end;
  v_new.observacao := coalesce(nullif(btrim(p_observacao), ''), v_old.observacao);
  insert into public.portabilidade_controle as c (cnpj, usuario_id, etapa, reenvios, proximo_retorno, observacao, motivo, atualizado_em, atualizado_por)
  values (p_cnpj, p_usuario, v_new.etapa, v_new.reenvios, v_new.proximo_retorno, v_new.observacao, v_new.motivo, now(), auth.uid())
  on conflict (cnpj, usuario_id) do update set etapa = excluded.etapa, reenvios = excluded.reenvios, proximo_retorno = excluded.proximo_retorno,
        observacao = excluded.observacao, motivo = excluded.motivo, atualizado_em = now(), atualizado_por = auth.uid();
  if v_new.etapa is distinct from v_old.etapa then insert into public.portabilidade_historico (cnpj, usuario_id, tipo, de, para, texto) values (p_cnpj, p_usuario, 'etapa', v_old.etapa, v_new.etapa, v_new.motivo); end if;
  if p_reenviou then insert into public.portabilidade_historico (cnpj, usuario_id, tipo, texto) values (p_cnpj, p_usuario, 'reenvio', 'SMS reenviado (' || v_new.reenvios || 'º)'); end if;
  if v_new.proximo_retorno is distinct from v_old.proximo_retorno then insert into public.portabilidade_historico (cnpj, usuario_id, tipo, texto) values (p_cnpj, p_usuario, 'retorno', coalesce(to_char(v_new.proximo_retorno,'DD/MM/YYYY'),'removido')); end if;
  if v_new.observacao is distinct from v_old.observacao then insert into public.portabilidade_historico (cnpj, usuario_id, tipo, texto) values (p_cnpj, p_usuario, 'observacao', v_new.observacao); end if;
  return jsonb_build_object('etapa', v_new.etapa, 'reenvios', v_new.reenvios, 'proximo_retorno', v_new.proximo_retorno, 'observacao', v_new.observacao, 'motivo', v_new.motivo);
end $$;

-- histórico sem usuário = feito pela planilha. Base = versão do banco em 14/12.
create or replace function public.portabilidade_historico_cliente(p_cnpj text, p_usuario bigint)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $$ begin
  if not public.portab_pode(p_usuario) then raise exception 'sem acesso a este cliente'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('tipo', h.tipo, 'de', h.de, 'para', h.para, 'texto', h.texto, 'criado_em', h.criado_em,
                     'quem', coalesce(pr.nome, case when h.user_id is null then 'Planilha BKO' else '—' end)) order by h.criado_em desc)
                    from public.portabilidade_historico h left join public.profiles pr on pr.id = h.user_id where h.cnpj = p_cnpj and h.usuario_id = p_usuario), '[]'::jsonb);
end $$;

-- §200 bko_salvar: recusa campo que vem da planilha. Resto igual à 20261209120000.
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
  if v_id is not null and exists (select 1 from public.bko_pedido b where b.id = v_id
       and ((b.planilha_esteira_em is not null and c ?| array['regiao', 'cotacao', 'status_esteira'])
         or (b.planilha_dev_em is not null and c ?| array['radar', 'setor', 'status_devolvido', 'motivos']))) then
    raise exception 'campo vem da planilha BKO';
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

-- §200 Esteira: + 'planilha' e as linhas da planilha sem pedido (só leitura). Resto igual à 20261209120000.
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
       group by p.numero_pedido),
    tudo as (
      select jsonb_build_object(
               'id', b.id, 'numero_pedido', coalesce(n.numero_pedido, b.numero_pedido),
               'razao', coalesce(n.razao, b.razao), 'cnpj', coalesce(n.cnpj, b.cnpj),
               'linhas', coalesce(n.linhas, b.linhas),
               'esteira', coalesce(regexp_replace(n.etapa, '\s*\(NEOCRM\)\s*$', ''), b.esteira),
               'regiao', b.regiao,
               'regiao_sugerida', case when n.ddd is null then null when n.ddd = '11' then 'capital' else 'interior' end,
               'cotacao', b.cotacao, 'status_esteira', b.status_esteira, 'obs', b.obs,
               'planilha', b.planilha_esteira_em is not null) x
        from neo n
        full join public.bko_pedido b on b.numero_pedido = n.numero_pedido
       where n.numero_pedido is not null or b.regiao is not null
      union all
      select jsonb_build_object('id', null, 'numero_pedido', null, 'razao', coalesce(l.razao, l.cnpj), 'cnpj', l.cnpj, 'linhas', l.linhas,
               'esteira', l.esteira, 'regiao', l.regiao, 'regiao_sugerida', null, 'cotacao', l.cotacao,
               'status_esteira', case when l.status in ('NOVO', 'ANDAMENTO', 'PORTADO') then l.status end, 'obs', null, 'planilha', true)
        from public.bko_planilha_linha l where l.tipo = 'esteira' and l.numero_pedido is null and l.bko_id is null)
    select jsonb_agg(x order by x->>'razao') from tudo
  ), '[]'::jsonb);
end $$;

-- §200 Devolvidos: + 'planilha' e, no mês atual, as linhas da planilha sem pedido (só leitura). Resto igual à 20261209120000.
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
       where etapa ilike 'DEVOLVIDO%' group by numero_pedido),
    tudo as (
      select jsonb_build_object(
               'id', b.id, 'numero_pedido', coalesce(d.numero_pedido, b.numero_pedido),
               'razao', coalesce(d.razao, b.razao), 'cnpj', coalesce(d.cnpj, b.cnpj),
               'radar', b.radar, 'setor', b.setor, 'status_devolvido', b.status_devolvido, 'motivos', b.motivos,
               'devolvido_agora', coalesce(d.devolvido_agora, false),
               'dias', case when m.entrou is null then null
                            else (now() at time zone 'America/Sao_Paulo')::date - (m.entrou at time zone 'America/Sao_Paulo')::date end,
               'planilha', b.planilha_dev_em is not null) x
        from dev d
        full join public.bko_pedido b on b.numero_pedido = d.numero_pedido
        left join mov m on m.numero_pedido = coalesce(d.numero_pedido, b.numero_pedido)
       where d.numero_pedido is not null
          or (b.status_devolvido is not null and b.atualizado_em >= v_ini and b.atualizado_em < v_fim)
      union all
      select jsonb_build_object('id', null, 'numero_pedido', null, 'razao', coalesce(l.razao, l.cnpj), 'cnpj', l.cnpj, 'radar', l.radar,
               'setor', case when l.setor in ('REABERTO', 'CANCELADO', 'BOC') then l.setor end,
               'status_devolvido', case when l.status in ('DEVOLVIDO', 'REABERTO', 'CANCELADO', 'PARCEIRO') then l.status end,
               'motivos', l.motivos, 'devolvido_agora', false, 'dias', null, 'planilha', true)
        from public.bko_planilha_linha l
       where l.tipo = 'devolvidos' and l.numero_pedido is null and l.bko_id is null
         and v_ini = date_trunc('month', (now() at time zone 'America/Sao_Paulo'))::date)
    select jsonb_agg(x order by x->>'razao') from tudo
  ), '[]'::jsonb);
end $$;

-- Cron: a cada 2 min das 7h às 21h (SP = UTC-3). Mesmo segredo do vault que a planilha-espelho usa.
do $$ begin
  if not exists (select 1 from cron.job where jobname = 'bko-planilha') then
    perform cron.schedule('bko-planilha', '*/2 10-23 * * *', $cmd$
  select net.http_post(
    url := 'https://mdgfboijyqfkggcrhptn.supabase.co/functions/v1/bko-planilha',
    headers := jsonb_build_object('Content-Type','application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'sync_producao_cron_secret')),
    body := '{}'::jsonb, timeout_milliseconds := 30000);
$cmd$);
  end if;
end $$;

commit;
