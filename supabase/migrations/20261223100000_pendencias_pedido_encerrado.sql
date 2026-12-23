-- §240 Pendências: número da planilha do BKO sem resposta de SMS só vira pendência se o CNPJ ainda tem
-- pedido de portabilidade em aberto no NEO. Pedido concluído ou perdido com a planilha atrasada voltava todo dia.
-- Base: a pendencias_listar que estava no banco em 23/12 (MD5 do corpo 37518ffb, com o trecho da §218).
create or replace function public.pendencias_listar()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_hoje date := (now() at time zone 'America/Sao_Paulo')::date; v_res jsonb; v_imp timestamptz; v_tot integer;
begin
  if auth.uid() is null then raise exception 'não autenticado'; end if;
  select max(importado_em), count(*) into v_imp, v_tot from public.pendencias_claro;
  with dono as (
    select distinct on (regexp_replace(p.cnpj, '\D', '', 'g')) regexp_replace(p.cnpj, '\D', '', 'g') c, p.usuario_id::bigint usuario_id, p.usuario, p.cliente, p.cadastro
      from public.producao_pedidos_neo p where p.grupo = 'VOZ - Portabilidade' and p.cnpj is not null and p.usuario_id is not null
     order by regexp_replace(p.cnpj, '\D', '', 'g'), p.cadastro desc),
  -- §212: a planilha do BKO (§211, lida a cada 2 min) manda no número; o arquivo da Claro só entra para número que não está nela
  pla as (
    select distinct on (l.telefone) l.telefone, l.cnpj, l.razao, l.status_sms, l.status
      from public.bko_planilha_linha l where l.tipo = 'portabilidade' and l.telefone is not null and l.cnpj <> ''
     order by l.telefone, l.ordem, l.id),
  por as (
    select 'portabilidade'::text tipo, 'p|planilha|' || p.telefone chave,
           d.usuario_id, d.usuario consultor, coalesce(d.cliente, p.razao) cliente, p.cnpj,
           case when p.status = 'CNPJ DIFERENTES' then 'Cnpjs Diferentes' else 'Sem Resposta De Sms' end motivo,
           'Planilha BKO'::text detalhe, p.telefone linha, null::text pedido, d.cadastro desde
      from pla p join dono d on d.c = p.cnpj
     where p.status_sms = 'SEM RESPOSTA DO SMS' and p.status is distinct from 'PORTADO'
       -- §240: planilha atrasada não cobra cliente encerrado; precisa haver pedido de portabilidade em aberto no NEO
       and exists (select 1 from public.producao_pedidos_neo n
                    where n.grupo = 'VOZ - Portabilidade' and regexp_replace(n.cnpj, '\D', '', 'g') = p.cnpj
                      and coalesce(n.etapa, '') not in ('CONCLUIDO (NEOCRM)', 'VENDA PERDIDA (NEOCRM)'))
    union all
    select 'portabilidade'::text tipo, 'p|' || coalesce(c.msisdn, '') || '|' || coalesce(c.motivo_recusa, '') || '|' || coalesce(c.status_ea, '') chave,
           d.usuario_id, d.usuario consultor, coalesce(d.cliente, c.razao_social) cliente, c.cnpj,
           case when c.motivo_recusa is distinct from 'N' then initcap(lower(c.motivo_recusa)) else 'Aceitou, mas travou' end motivo,
           c.status_ea detalhe, c.msisdn linha, null::text pedido, coalesce(c.data_bilhete_ea, c.importado_em) desde
      from public.pendencias_claro c join dono d on d.c = c.cnpj
     where not exists (select 1 from pla p where p.telefone = right(regexp_replace(coalesce(c.msisdn, ''), '\D', '', 'g'), 11))
       and (c.motivo_recusa is distinct from 'N'
        or c.status_ea in ('Processo cancelamento efetivado EA', 'Ativação assinante falha parcial', 'Atualização bilhete rejeitada EA autenticada'))),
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
  -- §211: passagem aberta em VENDA PERDIDA desde 01/11, sem motivo em lugar nenhum.
  vpm as (
    select distinct on (m.numero_pedido) m.pedido_id, m.numero_pedido, m.entrou_em, m.consultor
      from public.pedido_movimentacoes m
     where m.saiu_em is null and m.etapa ilike 'VENDA PERDIDA%' and m.entrou_em >= timestamptz '2026-11-01 00:00 America/Sao_Paulo'
       and m.vp_categoria is null and m.numero_pedido is not null
       -- §218: pedido vazio (valor 0) não chega ao NEO de produção; sem ele não há venda para cobrar motivo
       and exists (select 1 from public.producao_pedidos_neo n where n.numero_pedido = m.numero_pedido)
       and not exists (select 1 from public.pedido_movimentacoes d where d.pedido_id = m.pedido_id and d.entrou_em > m.entrou_em)
       and not exists (select 1 from public.pedido_anotacoes a where a.numero_pedido = m.numero_pedido and a.vp_categoria is not null and a.atualizado_em_neo >= m.entrou_em - interval '1 minute')
       and not exists (select 1 from public.producao_atividades pa where pa.numero_pedido = m.numero_pedido and pa.categoria is not null)
       and not exists (select 1 from public.venda_perdida_auditoria va where va.numero_pedido = m.numero_pedido)
     order by m.numero_pedido, m.entrou_em desc),
  vp as (
    select 'venda_perdida'::text tipo, 'v|' || v.numero_pedido chave, coalesce(o.usuario_id, c.usuario_id) usuario_id, coalesce(o.usuario, c.usuario, v.consultor) consultor, o.cliente, o.cnpj,
           'Venda perdida sem motivo'::text motivo, null::text detalhe, null::text linha, v.numero_pedido pedido, v.entrou_em desde
      from vpm v
      left join lateral (select n.usuario_id::bigint usuario_id, n.usuario, n.cliente, regexp_replace(coalesce(n.cnpj, ''), '\D', '', 'g') cnpj
                           from public.producao_pedidos_neo n where n.numero_pedido = v.numero_pedido
                          order by n.usuario_id is null, n.atualizacao desc nulls last limit 1) o on true
      -- §217: pedido fora do producao_pedidos_neo → dono pelo nome da movimentação ("Mariana Vasconcelos" = MARIANA VASCONCELOS no NEO)
      left join lateral (select n.usuario_id::bigint usuario_id, n.usuario from public.producao_pedidos_neo n
                          where o.usuario_id is null and upper(n.usuario) = upper(btrim(v.consultor)) and n.usuario_id is not null
                          order by n.atualizacao desc nulls last limit 1) c on true),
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
    -- §211: as mesmas opções do "Motivo real" da gaveta do pedido
    'motivos_vp', coalesce((select jsonb_agg(x.c order by x.c) from (select distinct categoria c from public.producao_atividades where categoria is not null) x), '[]'::jsonb));
end $$;
