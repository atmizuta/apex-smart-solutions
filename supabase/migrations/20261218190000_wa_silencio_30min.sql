-- §226.1 (18/12/2026, pedido do Rafael): o consultor pode ficar até mais tarde respondendo pelo celular.
-- 1) Resposta do consultor (eco) silencia o agente só por 30 min depois da ÚLTIMA mensagem dele, a qualquer hora
--    (antes: até o próximo expediente). Cada resposta renova os 30 min; quando ele para, o agente assume.
-- 2) Mensagem do cliente no expediente que ficou sem resposta de ninguém entra para o agente quando o expediente acaba
--    (até 24 h). A última mensagem da conversa precisa continuar sendo do cliente (o wa_tick já exige).

create or replace function public.wa_receber(p_eventos jsonb)
returns jsonb language plpgsql security definer set search_path = public as $function$
declare e jsonb; v_conv uuid; v_tel text; v_aba text; v_id text; n int; v_novas jsonb := '{}'::jsonb;
  v_exp boolean := public.wa_no_expediente_em(now());
begin
  for e in select * from jsonb_array_elements(coalesce(p_eventos, '[]'::jsonb)) loop
    v_conv := null; v_aba := null; v_id := null;
    v_tel := regexp_replace(coalesce(e ->> 'telefone', ''), '\D', '', 'g');
    continue when v_tel = '' or coalesce(e ->> 'wamid', '') = '';
    perform pg_advisory_xact_lock(hashtext('wa:' || v_tel));   -- revisão I3: duas entregas do mesmo número nova não criam 2 conversas
    continue when exists (select 1 from public.wa_mensagens m where m.wamid = e ->> 'wamid');   -- reentrega da Meta
    -- conversa aberta deste telefone; nova quando a última está pronta/encerrada há mais de 24 h
    select cv.id into v_conv from public.wa_conversas cv
     where cv.telefone = v_tel and not (cv.estado in ('pronto', 'encerrada') and cv.atualizada_em < now() - interval '24 hours')
     order by cv.criada_em desc limit 1;
    if v_conv is null then
      select l.aba, l.id into v_aba, v_id from public.leads l
       where public.wa_chave_tel(l.phone_number) = public.wa_chave_tel(v_tel) and l.apagado_em is null
       order by l.criado_em_lead desc nulls last limit 1;
      insert into public.wa_conversas (telefone, nome_perfil, lead_aba, lead_id, primeiro_wamid)
      values (v_tel, e ->> 'nome_perfil', v_aba, v_id, e ->> 'wamid') returning id into v_conv;
    end if;
    insert into public.wa_mensagens (wamid, conversa_id, autor, formato, texto, caminho, mime, nome_arquivo, em)
    values (e ->> 'wamid', v_conv, case when e ->> 'tipo' = 'eco' then 'consultor' else 'cliente' end,
            coalesce(e ->> 'formato', 'outro'), e ->> 'texto', e ->> 'caminho', e ->> 'mime', e ->> 'nome_arquivo',
            coalesce(nullif(e ->> 'em', '')::timestamptz, now()))
    on conflict (wamid) do nothing;
    get diagnostics n = row_count;
    continue when n = 0;
    if e ->> 'tipo' = 'eco' then
      -- §226.1: consultor respondeu pelo celular: o agente espera 30 min depois da última mensagem dele (renova a cada resposta)
      update public.wa_conversas set ultimo_consultor_em = now(), atualizada_em = now(),
             silencio_ate = greatest(coalesce(silencio_ate, now()), now() + interval '30 minutes')
       where id = v_conv;
    else
      update public.wa_conversas set ultimo_cliente_em = now(), atualizada_em = now(),
             nome_perfil = coalesce(e ->> 'nome_perfil', nome_perfil)
       where id = v_conv;
      if not v_exp then v_novas := v_novas || jsonb_build_object(v_conv::text, e ->> 'wamid'); end if;
    end if;
  end loop;
  return coalesce((select jsonb_agg(jsonb_build_object('conversa_id', k, 'wamid', w)) from jsonb_each_text(v_novas) x(k, w)), '[]'::jsonb);
end $function$;

create or replace function public.wa_tick()
returns jsonb language plpgsql security definer set search_path = public as $function$
declare v_exp boolean := public.wa_no_expediente_em(now());
  cfg jsonb := coalesce((select valor::jsonb from public.config where chave = 'wa_agente'), '{}'::jsonb);
  v_modo text := coalesce(cfg ->> 'modo', 'desligado'); v_pend jsonb := '[]'::jsonb; v_sem boolean;
  v_av jsonb := coalesce((select valor::jsonb from public.config where chave = 'leads_distribuicao_aviso'), '{}'::jsonb);
begin
  if v_exp then
    update public.wa_conversas set respostas_noite = 0, avisou_falha = false, falhas = 0 where respostas_noite > 0 or avisou_falha or falhas > 0;
  end if;
  -- coexistência cai se o app do celular ficar ~14 dias sem abrir: 48 h sem mensagem nenhuma (cliente ou consultor) é sinal
  v_sem := v_modo <> 'desligado' and exists (select 1 from public.wa_mensagens)
           and not exists (select 1 from public.wa_mensagens where recebida_em > now() - interval '48 hours' and autor <> 'agente');
  if v_sem and not (v_av ? 'wa_sem_mensagens') then perform public.leads_dist_aviso('wa_sem_mensagens', jsonb_build_object('em', now()));
  elsif not v_sem and (v_av ? 'wa_sem_mensagens') then perform public.leads_dist_aviso('wa_sem_mensagens', null);
  end if;
  if not v_exp and v_modo <> 'desligado' then
    select coalesce(jsonb_agg(x.id), '[]'::jsonb) into v_pend from (
      select c.id from public.wa_conversas c
       where c.ultimo_cliente_em > now() - interval '3 days'
         -- §226.1: mensagem do expediente sem resposta de ninguém também entra (até 24 h)
         and (not public.wa_no_expediente_em(c.ultimo_cliente_em) or c.ultimo_cliente_em > now() - interval '24 hours')
         and (c.silencio_ate is null or c.silencio_ate < now())
         and c.pausada_em is null   -- §226: pausada no painel
         and (c.trava_ate is null or c.trava_ate < now())
         and (c.falhou_em is null or c.falhou_em < now() - interval '10 minutes')
         and (v_modo = 'ligado' or public.wa_chave_tel(c.telefone) in
               (select public.wa_chave_tel(n) from jsonb_array_elements_text(coalesce(cfg -> 'numeros_ensaio', '[]'::jsonb)) n))
         and (select m.autor from public.wa_mensagens m where m.conversa_id = c.id and m.formato <> 'aviso' order by m.id desc limit 1) = 'cliente'
         and (select max(m.recebida_em) from public.wa_mensagens m where m.conversa_id = c.id) < now() - interval '20 seconds'
       order by c.ultimo_cliente_em limit 5) x;
  end if;
  return jsonb_build_object('no_expediente', v_exp, 'modo', v_modo, 'pendentes', v_pend);
end $function$;

-- ajuste único: conversas silenciadas pela regra antiga (eco → até o próximo expediente) passam a 30 min da última do consultor
update public.wa_conversas
   set silencio_ate = ultimo_consultor_em + interval '30 minutes'
 where silencio_ate > now() and ultimo_consultor_em is not null and coalesce(falhas, 0) < 3
   and not (estado = 'precisa_humano' and motivo_humano = 'limite de respostas da noite');
