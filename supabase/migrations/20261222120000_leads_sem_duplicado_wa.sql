-- §236: a mesma pessoa preenchia o formulário da Meta e chamava no WhatsApp e virava 2 leads (l:... e wa:...).
-- Causa: (1) leads_entrada2 só comparava o id, não via o lead que o agente do WhatsApp criou segundos antes;
-- (2) wa_salvar só procurava pelo telefone, e muita gente põe outro número no formulário.
begin;

alter table public.leads_historico drop constraint leads_historico_acao_check;
alter table public.leads_historico add constraint leads_historico_acao_check
  check (acao in ('pegar', 'classificar', 'redistribuir', 'devolver', 'apagar', 'restaurar', 'juntar'));

-- Linha do tempo da ficha: sem isto, 'juntar' cairia no "Devolveu aos Livres".
do $do$
declare v_def text := pg_get_functiondef('public.leads_ficha_detalhes(text,text)'::regprocedure); v_novo text;
begin
  v_novo := replace(v_def, 'case h.acao when ''pegar'' then', 'case h.acao when ''juntar'' then ''Juntou o lead do formulário com o do WhatsApp'' when ''pegar'' then');
  if v_novo = v_def then raise exception 'leads_ficha_detalhes mudou: ajustar a mão'; end if;
  execute v_novo;
end $do$;

create or replace function public.leads_chave_cnpj(p text) returns text
language sql immutable set search_path to 'public' as $function$
  select case when public.leads_cnpj_valido(c) then c end   -- lpad: a planilha come o zero da frente
    from (select case when length(d) between 11 and 14 then lpad(d, 14, '0') end as c
            from (select regexp_replace(coalesce(p, ''), '\D', '', 'g') as d) a) b
$function$;

-- Leva tudo que aponta para um lead para outro (aba, id). Quem chama garante que o destino não tem linha própria nas tabelas de 1 por lead.
create or replace function public.leads_mover_refs(p_aba text, p_id text, p_nova_aba text, p_novo_id text) returns void
language plpgsql security definer set search_path to 'public' as $function$
declare t text;
begin
  foreach t in array array['wa_conversas', 'leads_historico', 'leads_distribuicao', 'leads_dist_sombra', 'leads_contatos',
                           'leads_cnpj_trocas', 'leads_neo_ok', 'agenda_retornos', 'vendas_marcadas'] loop
    execute format('update public.%I set lead_aba = $1, lead_id = $2 where lead_aba = $3 and lead_id = $4', t)
      using p_nova_aba, p_novo_id, p_aba, p_id;
  end loop;
  update public.leads_followups set lead_id = p_novo_id where lead_id = p_id;
  delete from public.leads_espelho where lead_aba = p_aba and lead_id = p_id;   -- fila da planilha: quem chama enfileira de novo
end $function$;
revoke all on function public.leads_mover_refs(text, text, text, text) from public, anon, authenticated;
grant execute on function public.leads_mover_refs(text, text, text, text) to service_role;

CREATE OR REPLACE FUNCTION public.leads_entrada2(p_leads jsonb, p_espelho boolean, p_origem text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare r jsonb; v_ins int := 0; v_vis int := 0; n int; v_aba text; v_ts timestamptz; w public.leads%rowtype;
begin
  if coalesce(p_origem, '') not in ('planilha', 'meta', 'whatsapp') then
    raise exception 'origem inválida: %', p_origem using errcode = '22023';
  end if;
  for r in select * from jsonb_array_elements(coalesce(p_leads, '[]'::jsonb)) loop
    continue when coalesce(r ->> 'id', '') = '';
    if exists (select 1 from public.leads l where l.id = r ->> 'id') then
      -- §137: a Meta também viu um lead que já entrou (pela planilha ou por rodada anterior)
      if p_origem = 'meta' then
        update public.leads set meta_visto_em = now() where id = r ->> 'id' and meta_visto_em is null;
        get diagnostics n = row_count;
        v_vis := v_vis + n;
      end if;
      continue;
    end if;
    perform pg_advisory_xact_lock(hashtext('leads_entrada'));   -- §236: formulário e WhatsApp chegam no mesmo segundo
    continue when exists (select 1 from public.leads l where l.id = r ->> 'id');   -- entrou enquanto esperava
    v_ts := nullif(r ->> 'criado_em_lead', '')::timestamptz;
    v_aba := public.leads_mes_aba(v_ts);
    -- §236: o WhatsApp chegou antes do formulário: o lead do WhatsApp vira este (dono, status e conversa ficam)
    if p_origem <> 'whatsapp' then
      select l.* into w from public.leads l
       where l.id like 'wa:%' and l.apagado_em is null
         and l.criado_em_lead between coalesce(v_ts, now()) - interval '24 hours' and coalesce(v_ts, now()) + interval '24 hours'
         and (public.wa_chave_tel(l.phone_number) = public.wa_chave_tel(r ->> 'phone_number')
              or public.leads_chave_cnpj(l.cnpj) = public.leads_chave_cnpj(r ->> 'cnpj'))
       order by l.criado_em_lead desc limit 1 for update;
      if found then
        update public.leads set aba = v_aba, id = r ->> 'id', criado_em_lead = coalesce(v_ts, criado_em_lead),
               ad_id = r ->> 'ad_id', ad_name = r ->> 'ad_name', adset_id = r ->> 'adset_id', adset_name = r ->> 'adset_name',
               campaign_id = r ->> 'campaign_id', campaign_name = r ->> 'campaign_name', form_id = r ->> 'form_id', form_name = r ->> 'form_name',
               is_organic = coalesce((r ->> 'is_organic')::boolean, false), platform = r ->> 'platform',
               tipo_empresa = r ->> 'tipo_empresa', qtd_linhas = r ->> 'qtd_linhas', lead_status = r ->> 'lead_status',
               cnpj = coalesce(nullif(cnpj, ''), r ->> 'cnpj'), email = coalesce(nullif(email, ''), r ->> 'email'),
               city = coalesce(nullif(city, ''), r ->> 'city'), state = coalesce(nullif(state, ''), r ->> 'state'),
               atualizado_em = now(), origem_entrada = p_origem, meta_visto_em = case when p_origem = 'meta' then now() end
         where aba = w.aba and id = w.id;
        perform public.leads_mover_refs(w.aba, w.id, v_aba, r ->> 'id');
        insert into public.leads_historico (lead_aba, lead_id, acao, antes, depois) values (v_aba, r ->> 'id', 'juntar', to_jsonb(w), r);
        if p_espelho or w.dono_id is not null then perform public.leads_espelho_enfileirar(v_aba, r ->> 'id'); end if;
        v_vis := v_vis + 1;
        continue;
      end if;
    end if;
    -- planilha (cron de 10 s) e webhook da agência podem trazer o mesmo lead ao mesmo tempo
    insert into public.leads (aba, id, criado_em_lead, ad_id, ad_name, adset_id, adset_name, campaign_id, campaign_name,
                              form_id, form_name, is_organic, platform, tipo_empresa, qtd_linhas, cnpj, email, full_name,
                              city, state, phone_number, lead_status, categoria, converteu, receita, atualizado_em, primeira_sync_em,
                              origem_entrada, meta_visto_em)
    values (v_aba, r ->> 'id', v_ts, r ->> 'ad_id', r ->> 'ad_name', r ->> 'adset_id', r ->> 'adset_name',
            r ->> 'campaign_id', r ->> 'campaign_name', r ->> 'form_id', r ->> 'form_name',
            coalesce((r ->> 'is_organic')::boolean, false), r ->> 'platform', r ->> 'tipo_empresa', r ->> 'qtd_linhas',
            r ->> 'cnpj', r ->> 'email', r ->> 'full_name', r ->> 'city', r ->> 'state', r ->> 'phone_number',
            r ->> 'lead_status', 'sem_contato', false, 0, now(), now(),
            p_origem, case when p_origem = 'meta' then now() end)
    on conflict (aba, id) do nothing;
    get diagnostics n = row_count;
    if n > 0 then
      if p_espelho then perform public.leads_espelho_enfileirar(v_aba, r ->> 'id'); end if;
      v_ins := v_ins + 1;
      -- §146: distribuição automática (manual = sai na hora). Erro vira aviso; o lead fica nos Livres.
      begin
        perform public.leads_distribuir(v_aba, r ->> 'id');
      exception when others then
        -- o erro desfaz a linha da fila criada pelo motor: recria para o tick tentar de novo. Nada aqui pode derrubar a entrada.
        begin
          if coalesce(public.leads_dist_cfg() ->> 'modo', 'manual') <> 'manual' then
            insert into public.leads_distribuicao (lead_aba, lead_id) values (v_aba, r ->> 'id')
            on conflict (lead_aba, lead_id) where fechado_em is null do nothing;
          end if;
        exception when others then null;
        end;
        begin
          perform public.leads_dist_aviso('motor_erro', jsonb_build_object('em', now(), 'erro', sqlerrm));
        exception when others then null;
        end;
      end;
    end if;
  end loop;
  return jsonb_build_object('inseridos', v_ins, 'atualizados', 0, 'vistos', v_vis);
end $function$;

CREATE OR REPLACE FUNCTION public.wa_salvar(p_conversa uuid, p_ficha jsonb, p_alertas jsonb, p_estado text, p_motivo text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare c public.wa_conversas%rowtype; v_aba text; v_id text;
begin
  update public.wa_conversas set
         ficha = coalesce(p_ficha, ficha),
         alertas = coalesce(p_alertas, alertas),
         estado = coalesce(p_estado, estado),
         motivo_humano = case when p_estado = 'precisa_humano' then p_motivo else motivo_humano end,
         silencio_ate = case when p_estado = 'precisa_humano' and p_motivo = 'limite de respostas da noite'
                             then public.wa_proximo_expediente(now()) else silencio_ate end,
         atualizada_em = now()
   where id = p_conversa returning * into c;
  if not found then raise exception 'conversa não encontrada' using errcode = 'P0002'; end if;
  if c.lead_id is null and coalesce(c.ficha ->> 'nome', '') <> ''
     and (coalesce(c.ficha ->> 'cnpj', '') <> '' or jsonb_array_length(coalesce(c.ficha -> 'servicos', '[]'::jsonb)) > 0) then
    perform pg_advisory_xact_lock(hashtext('leads_entrada'));   -- §236: mesma trava da leads_entrada2
    -- §236: telefone primeiro; sem telefone igual, o CNPJ dos últimos 7 dias (formulário com outro número)
    select l.aba, l.id into v_aba, v_id from public.leads l
     where l.apagado_em is null
       and (public.wa_chave_tel(l.phone_number) = public.wa_chave_tel(c.telefone)
            or (l.criado_em_lead > now() - interval '7 days' and public.leads_chave_cnpj(l.cnpj) = public.leads_chave_cnpj(c.ficha ->> 'cnpj')))
     order by coalesce(public.wa_chave_tel(l.phone_number) = public.wa_chave_tel(c.telefone), false) desc, l.criado_em_lead desc nulls last limit 1;
    if v_id is null then
      v_id := 'wa:' || c.primeiro_wamid;
      perform public.leads_entrada2(jsonb_build_array(jsonb_build_object('id', v_id, 'criado_em_lead', now(),
               'full_name', c.ficha ->> 'nome', 'cnpj', c.ficha ->> 'cnpj', 'phone_number', c.telefone)), false, 'whatsapp');
      select l.aba into v_aba from public.leads l where l.id = v_id;
    end if;
    update public.wa_conversas set lead_aba = v_aba, lead_id = v_id where id = p_conversa;
  end if;
  return jsonb_build_object('lead_aba', coalesce(v_aba, c.lead_aba), 'lead_id', coalesce(v_id, c.lead_id));
end $function$;

commit;
