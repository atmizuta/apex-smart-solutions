-- §213 Pendências: venda perdida sem motivo (15/12/2026, pedido do Rafael).
-- Todo pedido que entrou em VENDA PERDIDA a partir de 01/11/2026, continua lá e não tem motivo vira pendência do consultor
-- até ele informar o motivo. "Sem motivo" = mesma regra da auditoria das vendas perdidas (§166): sem categoria na passagem,
-- na anotação de venda perdida nem na atividade do NEO, e sem "motivo real" em venda_perdida_auditoria.
-- O motivo informado vai para venda_perdida_auditoria (o mesmo campo da gaveta do pedido); a supervisão pode trocar depois.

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
  -- §213: passagem aberta em VENDA PERDIDA desde 01/11, sem motivo em lugar nenhum.
  vpm as (
    select distinct on (m.numero_pedido) m.pedido_id, m.numero_pedido, m.entrou_em, m.consultor
      from public.pedido_movimentacoes m
     where m.saiu_em is null and m.etapa ilike 'VENDA PERDIDA%' and m.entrou_em >= timestamptz '2026-11-01 00:00 America/Sao_Paulo'
       and m.vp_categoria is null and m.numero_pedido is not null
       and not exists (select 1 from public.pedido_movimentacoes d where d.pedido_id = m.pedido_id and d.entrou_em > m.entrou_em)
       and not exists (select 1 from public.pedido_anotacoes a where a.numero_pedido = m.numero_pedido and a.vp_categoria is not null and a.atualizado_em_neo >= m.entrou_em - interval '1 minute')
       and not exists (select 1 from public.producao_atividades pa where pa.numero_pedido = m.numero_pedido and pa.categoria is not null)
       and not exists (select 1 from public.venda_perdida_auditoria va where va.numero_pedido = m.numero_pedido)
     order by m.numero_pedido, m.entrou_em desc),
  vp as (
    select 'venda_perdida'::text tipo, 'v|' || v.numero_pedido chave, o.usuario_id, coalesce(o.usuario, v.consultor) consultor, o.cliente, o.cnpj,
           'Venda perdida sem motivo'::text motivo, null::text detalhe, null::text linha, v.numero_pedido pedido, v.entrou_em desde
      from vpm v
      left join lateral (select n.usuario_id::bigint usuario_id, n.usuario, n.cliente, regexp_replace(coalesce(n.cnpj, ''), '\D', '', 'g') cnpj
                           from public.producao_pedidos_neo n where n.numero_pedido = v.numero_pedido
                          order by n.usuario_id is null, n.atualizacao desc nulls last limit 1) o on true),
  todas as (select * from por union all select * from oth union all select * from vp),
  vis as (select t.* from todas t where public.portab_pode(t.usuario_id)),
  trat as (
    select v.tipo, v.chave,
      bool_or(x.resultado in ('resolvido', 'desistiu') and v.tipo = 'portabilidade') fechada,
      bool_or(x.resultado <> 'whatsapp_aberto' and (x.tratado_em at time zone 'America/Sao_Paulo')::date = v_hoje) tratada_hoje,
      max(x.tratado_em) filter (where x.resultado <> 'whatsapp_aberto') ultimo_em,
      (array_agg(x.resultado order by x.tratado_em desc) filter (where x.resultado <> 'whatsapp_aberto'))[1] ultimo_resultado,
      (array_agg(x.nota order by x.tratado_em desc) filter (where x.resultado <> 'whatsapp_aberto'))[1] ultima_nota,
      (array_agg(x.canal order by x.tratado_em desc) filter (where x.resultado <> 'whatsapp_aberto'))[1] ultimo_canal,
      max(x.tratado_em) filter (where x.resultado = 'whatsapp_aberto' and (x.tratado_em at time zone 'America/Sao_Paulo')::date = v_hoje) whatsapp_em
    from vis v join public.pendencias_tratativas x on x.tipo = v.tipo and x.chave = v.chave group by v.tipo, v.chave)
  select coalesce(jsonb_agg(jsonb_build_object('tipo', v.tipo, 'chave', v.chave, 'usuario_id', v.usuario_id, 'consultor', v.consultor,
      'operacao', coalesce((select pr.operacao from public.consultor_neo cn join public.profiles pr on pr.id = cn.profile_id where cn.neo_usuario_id = v.usuario_id limit 1), 'apex'),
      'cliente', v.cliente, 'cnpj', v.cnpj, 'motivo', v.motivo, 'detalhe', v.detalhe, 'linha', v.linha, 'pedido', v.pedido, 'desde', v.desde,
      'dias', greatest(0, v_hoje - (v.desde at time zone 'America/Sao_Paulo')::date),
      'tratada_hoje', coalesce(t.tratada_hoje, false), 'ultimo_resultado', t.ultimo_resultado, 'ultima_nota', t.ultima_nota, 'ultimo_canal', t.ultimo_canal, 'ultimo_em', t.ultimo_em,
      'whatsapp_em', t.whatsapp_em,
      'sem_movimento', (v.tipo in ('devolvido', 'biometria') and t.ultimo_em is not null and not coalesce(t.tratada_hoje, false) and v.desde <= t.ultimo_em),
      'telefone', (select coalesce(nullif(cl.telefone_contato, ''), nullif(cl.tel1, '')) from public.clientes cl where cl.cnpj_digits = v.cnpj limit 1))
      order by v.desde), '[]'::jsonb)
    into v_res
    from vis v left join trat t on t.tipo = v.tipo and t.chave = v.chave
   where coalesce(t.fechada, false) = false;
  return jsonb_build_object('itens', v_res, 'claro_importado_em', v_imp, 'claro_linhas', v_tot, 'hoje', v_hoje,
    -- §213: as mesmas opções do "Motivo real" da gaveta do pedido
    'motivos_vp', coalesce((select jsonb_agg(x.c order by x.c) from (select distinct categoria c from public.producao_atividades where categoria is not null) x), '[]'::jsonb));
end $$;

-- §213: o consultor dono (ou a supervisão do escopo) informa o motivo. Só grava se ainda não houver motivo real:
-- a decisão da supervisão na gaveta nunca é sobrescrita por aqui.
create or replace function public.pendencias_vp_motivo(p_numero text, p_motivo text, p_obs text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_m text := nullif(btrim(coalesce(p_motivo, '')), '');
begin
  if auth.uid() is null then raise exception 'não autenticado'; end if;
  if not coalesce(public.pedido_pode_ver(p_numero), false) then raise exception 'sem permissão' using errcode = '42501'; end if;
  if v_m is null then raise exception 'escolha o motivo' using errcode = '22023'; end if;
  if not exists (select 1 from public.producao_atividades where categoria = v_m) then raise exception 'motivo inválido' using errcode = '22023'; end if;
  insert into public.venda_perdida_auditoria (numero_pedido, motivo_real, obs, decidido_por, decidido_em)
  values (p_numero, v_m, nullif(left(btrim(coalesce(p_obs, '')), 500), ''), auth.uid(), now())
  on conflict (numero_pedido) do nothing;
  if not found then return jsonb_build_object('ok', false, 'motivo', 'ja_definido'); end if;
  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.pendencias_vp_motivo(text, text, text) from public, anon;
grant execute on function public.pendencias_vp_motivo(text, text, text) to authenticated;
