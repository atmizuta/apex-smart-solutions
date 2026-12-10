-- Aba Pendências (REGRAS_NEGOCIO.md §194): portabilidade (planilha da Claro), devolvidos e biometria (NEO), por consultor.
-- Tudo passa pelas RPCs abaixo (SECURITY DEFINER); as tabelas ficam fechadas para leitura direta.
create table if not exists public.pendencias_claro (
  id bigserial primary key,
  cnpj text not null,
  razao_social text,
  msisdn text,
  id_cotacao text,
  id_ordem text,
  status_ea text,
  motivo_recusa text,
  data_bilhete_ea timestamptz,
  importado_em timestamptz not null default now(),
  importado_por uuid
);
create index if not exists pendencias_claro_cnpj on public.pendencias_claro (cnpj);
alter table public.pendencias_claro enable row level security;
revoke all on public.pendencias_claro from anon, authenticated;

create table if not exists public.pendencias_tratativas (
  id bigserial primary key,
  tipo text not null check (tipo in ('portabilidade', 'devolvido', 'biometria')),
  chave text not null,
  usuario_id bigint,
  resultado text not null check (resultado in ('contatou', 'reenviou_sms', 'sem_retorno', 'resolvido', 'desistiu')),
  nota text,
  tratado_por uuid,
  tratado_em timestamptz not null default now()
);
create index if not exists pendencias_tratativas_chave on public.pendencias_tratativas (tipo, chave, tratado_em desc);
alter table public.pendencias_tratativas enable row level security;
revoke all on public.pendencias_tratativas from anon, authenticated;

-- Admin/supervisor sobem a planilha do dia: ela substitui a anterior (é uma foto da situação).
create or replace function public.pendencias_importar_claro(p_linhas jsonb)
returns integer language plpgsql security definer set search_path = public as $$
declare v_n integer;
begin
  if not public.portab_gestor() then raise exception 'sem permissão' using errcode = '42501'; end if;
  if jsonb_typeof(p_linhas) <> 'array' or jsonb_array_length(p_linhas) > 5000 then raise exception 'planilha inválida'; end if;
  delete from public.pendencias_claro where true;
  insert into public.pendencias_claro (cnpj, razao_social, msisdn, id_cotacao, id_ordem, status_ea, motivo_recusa, data_bilhete_ea, importado_por)
  select regexp_replace(coalesce(x->>'cnpj', ''), '\D', '', 'g'), nullif(btrim(x->>'razao_social'), ''), regexp_replace(coalesce(x->>'msisdn', ''), '\D', '', 'g'),
         nullif(btrim(x->>'id_cotacao'), ''), nullif(btrim(x->>'id_ordem'), ''), nullif(btrim(x->>'status_ea'), ''), nullif(btrim(x->>'motivo_recusa'), ''),
         nullif(x->>'data_bilhete_ea', '')::timestamptz, auth.uid()
    from jsonb_array_elements(p_linhas) x
   where length(regexp_replace(coalesce(x->>'cnpj', ''), '\D', '', 'g')) = 14;
  get diagnostics v_n = row_count;
  return v_n;
end $$;

-- Lista as pendências que o chamador pode ver (consultor: as dele; admin/supervisor: todas).
create or replace function public.pendencias_listar()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_hoje date := (now() at time zone 'America/Sao_Paulo')::date; v_res jsonb; v_imp timestamptz; v_tot integer;
begin
  if auth.uid() is null then raise exception 'não autenticado'; end if;
  select max(importado_em), count(*) into v_imp, v_tot from public.pendencias_claro;
  with dono as (
    select distinct on (regexp_replace(p.cnpj, '\D', '', 'g')) regexp_replace(p.cnpj, '\D', '', 'g') c, p.usuario_id::bigint usuario_id, p.usuario, p.cliente
      from public.producao_pedidos_neo p where p.grupo = 'VOZ - Portabilidade' and p.cnpj is not null and p.usuario_id is not null
     order by regexp_replace(p.cnpj, '\D', '', 'g'), p.cadastro desc),
  por as (
    select 'portabilidade'::text tipo, 'p|' || coalesce(c.msisdn, '') || '|' || coalesce(c.motivo_recusa, '') || '|' || coalesce(c.status_ea, '') chave,
           d.usuario_id, d.usuario consultor, coalesce(d.cliente, c.razao_social) cliente, c.cnpj,
           case when c.motivo_recusa is distinct from 'N' then initcap(lower(c.motivo_recusa)) else 'Aceitou, mas travou' end motivo,
           c.status_ea detalhe, c.msisdn linha, null::text pedido, coalesce(c.data_bilhete_ea, c.importado_em) desde
      from public.pendencias_claro c join dono d on d.c = c.cnpj
     where c.motivo_recusa is distinct from 'N'
        or c.status_ea in ('Processo cancelamento efetivado EA', 'Ativação assinante falha parcial', 'Atualização bilhete rejeitada EA autenticada')),
  neo as (
    select distinct on (n.numero_pedido) n.numero_pedido, n.usuario_id::bigint usuario_id, n.usuario, n.cliente, regexp_replace(coalesce(n.cnpj, ''), '\D', '', 'g') cnpj, n.etapa, n.atualizacao
      from public.producao_pedidos_neo n where n.grupo like 'VOZ%' and n.numero_pedido is not null and n.usuario_id is not null and n.cadastro >= now() - interval '60 days'
     order by n.numero_pedido, n.atualizacao desc),
  oth as (
    select case when etapa = 'BIOMETRIA (NEOCRM)' then 'biometria' else 'devolvido' end tipo,
           case when etapa = 'BIOMETRIA (NEOCRM)' then 'b|' else 'd|' end || numero_pedido chave,
           usuario_id, usuario consultor, cliente, cnpj,
           case when etapa = 'BIOMETRIA (NEOCRM)' then 'Biometria parada' else 'Pedido devolvido' end motivo,
           null::text detalhe, null::text linha, numero_pedido pedido, atualizacao desde
      from neo where etapa = 'BIOMETRIA (NEOCRM)' or (etapa = 'DEVOLVIDO (NEOCRM)' and atualizacao >= now() - interval '7 days')),
  todas as (select * from por union all select * from oth),
  vis as (select t.* from todas t where public.portab_pode(t.usuario_id)),
  trat as (
    select v.tipo, v.chave,
      bool_or(x.resultado in ('resolvido', 'desistiu')) fechada,
      bool_or((x.tratado_em at time zone 'America/Sao_Paulo')::date = v_hoje) tratada_hoje,
      (array_agg(x.resultado order by x.tratado_em desc))[1] ultimo_resultado,
      (array_agg(x.nota order by x.tratado_em desc))[1] ultima_nota,
      max(x.tratado_em) ultimo_em
    from vis v join public.pendencias_tratativas x on x.tipo = v.tipo and x.chave = v.chave group by v.tipo, v.chave)
  select coalesce(jsonb_agg(jsonb_build_object('tipo', v.tipo, 'chave', v.chave, 'usuario_id', v.usuario_id, 'consultor', v.consultor, 'cliente', v.cliente, 'cnpj', v.cnpj,
      'motivo', v.motivo, 'detalhe', v.detalhe, 'linha', v.linha, 'pedido', v.pedido, 'desde', v.desde,
      'dias', greatest(0, v_hoje - (v.desde at time zone 'America/Sao_Paulo')::date),
      'tratada_hoje', coalesce(t.tratada_hoje, false), 'ultimo_resultado', t.ultimo_resultado, 'ultima_nota', t.ultima_nota, 'ultimo_em', t.ultimo_em,
      'telefone', (select coalesce(nullif(cl.telefone_contato, ''), nullif(cl.tel1, '')) from public.clientes cl where cl.cnpj_digits = v.cnpj limit 1))
      order by v.desde), '[]'::jsonb)
    into v_res
    from vis v left join trat t on t.tipo = v.tipo and t.chave = v.chave
   where coalesce(t.fechada, false) = false;
  return jsonb_build_object('itens', v_res, 'claro_importado_em', v_imp, 'claro_linhas', v_tot, 'hoje', v_hoje);
end $$;

create or replace function public.pendencias_tratar(p_tipo text, p_chave text, p_usuario_id bigint, p_resultado text, p_nota text default null)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'não autenticado'; end if;
  if not public.portab_pode(p_usuario_id) then raise exception 'sem acesso a esta pendência' using errcode = '42501'; end if;
  if p_tipo not in ('portabilidade', 'devolvido', 'biometria') then raise exception 'tipo inválido'; end if;
  if p_resultado not in ('contatou', 'reenviou_sms', 'sem_retorno', 'resolvido', 'desistiu') then raise exception 'resultado inválido'; end if;
  if p_resultado = 'desistiu' and nullif(btrim(coalesce(p_nota, '')), '') is null then raise exception 'informe o motivo'; end if;
  insert into public.pendencias_tratativas (tipo, chave, usuario_id, resultado, nota, tratado_por) values (p_tipo, p_chave, p_usuario_id, p_resultado, nullif(btrim(p_nota), ''), auth.uid());
  return true;
end $$;

revoke all on function public.pendencias_importar_claro(jsonb), public.pendencias_listar(), public.pendencias_tratar(text, text, bigint, text, text) from public, anon;
grant execute on function public.pendencias_importar_claro(jsonb), public.pendencias_listar(), public.pendencias_tratar(text, text, bigint, text, text) to authenticated;
