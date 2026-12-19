-- §226.3 (19/12/2026): a saudação/ausência automática do app do celular chega como eco (consultor) no mesmo segundo
-- em que o cliente escreve e travava o agente. Agora vira formato 'aviso' (fora das regras de última mensagem) e não silencia.
-- Aplicada no banco em 19/12 ~13:05 junto com o ajuste único abaixo (16 conversas liberadas).

create or replace function public.wa_receber(p_eventos jsonb)
returns jsonb language plpgsql security definer set search_path = public as $function$
declare e jsonb; v_conv uuid; v_tel text; v_aba text; v_id text; n int; v_novas jsonb := '{}'::jsonb; v_auto boolean;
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
    -- §226.3: saudação/ausência automática do app do celular não é consultor respondendo
    v_auto := e ->> 'tipo' = 'eco' and coalesce(e ->> 'texto', '') ~* '(seja bem[- ]?vind[oa] a claro empresas|nosso hor[aá]rio de atendimento)';
    insert into public.wa_mensagens (wamid, conversa_id, autor, formato, texto, caminho, mime, nome_arquivo, em)
    values (e ->> 'wamid', v_conv, case when e ->> 'tipo' = 'eco' then 'consultor' else 'cliente' end,
            case when v_auto then 'aviso' else coalesce(e ->> 'formato', 'outro') end, e ->> 'texto', e ->> 'caminho', e ->> 'mime', e ->> 'nome_arquivo',
            coalesce(nullif(e ->> 'em', '')::timestamptz, now()))
    on conflict (wamid) do nothing;
    get diagnostics n = row_count;
    continue when n = 0;
    if e ->> 'tipo' = 'eco' then
      if not v_auto then
        -- §226.1: consultor respondeu pelo celular: o agente espera 30 min depois da última mensagem dele (renova a cada resposta)
        update public.wa_conversas set ultimo_consultor_em = now(), atualizada_em = now(),
               silencio_ate = greatest(coalesce(silencio_ate, now()), now() + interval '30 minutes')
         where id = v_conv;
      end if;
    else
      update public.wa_conversas set ultimo_cliente_em = now(), atualizada_em = now(),
             nome_perfil = coalesce(e ->> 'nome_perfil', nome_perfil)
       where id = v_conv;
      if not v_exp then v_novas := v_novas || jsonb_build_object(v_conv::text, e ->> 'wamid'); end if;
    end if;
  end loop;
  return coalesce((select jsonb_agg(jsonb_build_object('conversa_id', k, 'wamid', w)) from jsonb_each_text(v_novas) x(k, w)), '[]'::jsonb);
end $function$;


update public.wa_mensagens set formato = 'aviso'
 where autor = 'consultor' and formato <> 'aviso' and texto ~* '(seja bem[- ]?vind[oa] a claro empresas|nosso hor[aá]rio de atendimento)';
update public.wa_conversas c set silencio_ate = null
 where silencio_ate > now() and not exists (select 1 from public.wa_mensagens m where m.conversa_id = c.id and m.autor = 'consultor'
   and m.formato <> 'aviso' and m.em > now() - interval '30 minutes');
