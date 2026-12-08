-- Pendências: canal do contato, clique no WhatsApp registrado (não conta como tratativa) e validação pelo NEO.
-- Devolvido e biometria não fecham só porque o consultor disse que tratou: no dia seguinte o NEO precisa ter movimentado
-- o pedido (nova atividade ou troca de fila). Sem isso, a pendência volta marcada "sem movimento no NEO".
alter table public.pendencias_tratativas add column if not exists canal text;
alter table public.pendencias_tratativas drop constraint if exists pendencias_tratativas_resultado_check;
alter table public.pendencias_tratativas add constraint pendencias_tratativas_resultado_check
  check (resultado in ('contatou', 'reenviou_sms', 'sem_retorno', 'resolvido', 'desistiu', 'whatsapp_aberto'));
alter table public.pendencias_tratativas drop constraint if exists pendencias_tratativas_canal_check;
alter table public.pendencias_tratativas add constraint pendencias_tratativas_canal_check
  check (canal is null or canal in ('ligacao', 'whatsapp', 'sms', 'email', 'outro'));

drop function if exists public.pendencias_tratar(text, text, bigint, text, text);
create or replace function public.pendencias_tratar(p_tipo text, p_chave text, p_usuario_id bigint, p_resultado text, p_nota text default null, p_canal text default null)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'não autenticado'; end if;
  if not public.portab_pode(p_usuario_id) then raise exception 'sem acesso a esta pendência' using errcode = '42501'; end if;
  if p_tipo not in ('portabilidade', 'devolvido', 'biometria') then raise exception 'tipo inválido'; end if;
  if p_resultado not in ('contatou', 'reenviou_sms', 'sem_retorno', 'resolvido', 'desistiu', 'whatsapp_aberto') then raise exception 'resultado inválido'; end if;
  if p_canal is not null and p_canal not in ('ligacao', 'whatsapp', 'sms', 'email', 'outro') then raise exception 'canal inválido'; end if;
  if p_resultado = 'desistiu' and nullif(btrim(coalesce(p_nota, '')), '') is null then raise exception 'informe o motivo'; end if;
  if p_resultado <> 'whatsapp_aberto' and p_canal is null then raise exception 'informe como foi o contato'; end if;
  insert into public.pendencias_tratativas (tipo, chave, usuario_id, resultado, nota, canal, tratado_por)
  values (p_tipo, p_chave, p_usuario_id, p_resultado, nullif(btrim(p_nota), ''), case when p_resultado = 'whatsapp_aberto' then 'whatsapp' else p_canal end, auth.uid());
  return true;
end $$;
revoke all on function public.pendencias_tratar(text, text, bigint, text, text, text) from public, anon;
grant execute on function public.pendencias_tratar(text, text, bigint, text, text, text) to authenticated;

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
  return jsonb_build_object('itens', v_res, 'claro_importado_em', v_imp, 'claro_linhas', v_tot, 'hoje', v_hoje);
end $$;
