-- §236: junta os pares que já existem (rodar UMA vez, depois da migration 20261222120000). Fica o id da Meta.
-- Status e dono vêm do lado mais adiantado: venda > em andamento > perdido > sem contato; empate: maior receita, depois a classificação mais recente.
-- As duas linhas originais ficam inteiras em leads_historico (acao 'juntar').
do $$
declare p record; w public.leads%rowtype; m public.leads%rowtype; g public.leads%rowtype; v_wa boolean; v_aba text; v_id text;
  v_ordem text[] := array['sem_contato', 'perdido', 'andamento', 'convertido'];
begin
  perform pg_advisory_xact_lock(hashtext('leads_entrada'));
  for p in
    select distinct on (a.id) a.aba wa_aba, a.id wa_id, b.aba m_aba, b.id m_id
      from public.leads a join public.leads b
        on b.id not like 'wa:%' and b.apagado_em is null
       and b.criado_em_lead between a.criado_em_lead - interval '24 hours' and a.criado_em_lead + interval '24 hours'
       and (public.wa_chave_tel(b.phone_number) = public.wa_chave_tel(a.phone_number) or public.leads_chave_cnpj(b.cnpj) = public.leads_chave_cnpj(a.cnpj))
     where a.id like 'wa:%' and a.apagado_em is null
     order by a.id, abs(extract(epoch from b.criado_em_lead - a.criado_em_lead))
  loop
    select * into strict w from public.leads where aba = p.wa_aba and id = p.wa_id for update;
    select * into strict m from public.leads where aba = p.m_aba and id = p.m_id for update;
    v_wa := (array_position(v_ordem, w.categoria), w.receita, coalesce(w.classificado_em, '-infinity'))
          > (array_position(v_ordem, m.categoria), m.receita, coalesce(m.classificado_em, '-infinity'));
    if v_wa then g := w; v_aba := m.aba; v_id := m.id; else g := m; v_aba := w.aba; v_id := w.id; end if;   -- v_aba/v_id = lado que perdeu
    update public.vendas_marcadas set cancelada_em = now(), motivo_cancel = 'lead duplicado (§236)'
     where cancelada_em is null and lead_aba = v_aba and lead_id = v_id
       and exists (select 1 from public.vendas_marcadas x where x.cancelada_em is null and x.lead_aba = g.aba and x.lead_id = g.id);
    update public.leads_distribuicao set fechado_em = now() where fechado_em is null and lead_aba = v_aba and lead_id = v_id;
    delete from public.leads_dist_sombra where lead_aba = w.aba and lead_id = w.id
       and exists (select 1 from public.leads_dist_sombra s where s.lead_aba = m.aba and s.lead_id = m.id);
    delete from public.leads_neo_ok where lead_aba = w.aba and lead_id = w.id
       and exists (select 1 from public.leads_neo_ok s where s.lead_aba = m.aba and s.lead_id = m.id);
    perform public.leads_mover_refs(w.aba, w.id, m.aba, m.id);
    insert into public.leads_historico (lead_aba, lead_id, acao, antes, depois)
      values (m.aba, m.id, 'juntar', jsonb_build_object('whatsapp', to_jsonb(w), 'meta', to_jsonb(m)), jsonb_build_object('ficou', case when v_wa then 'whatsapp' else 'meta' end));
    delete from public.leads where aba = w.aba and id = w.id;
    update public.leads set consultor = g.consultor, dono_id = g.dono_id, pego_em = g.pego_em, status = g.status, categoria = g.categoria,
           converteu = g.converteu, receita = g.receita, classificado_em = g.classificado_em, classificado_por = g.classificado_por, retorno_em = g.retorno_em,
           obs = case when nullif(w.obs, '') is not null and nullif(m.obs, '') is not null and w.obs <> m.obs then m.obs || E'\n' || w.obs else coalesce(nullif(m.obs, ''), w.obs) end,
           cnpj = coalesce(nullif(g.cnpj, ''), nullif(w.cnpj, ''), m.cnpj), phone_number = coalesce(nullif(w.phone_number, ''), m.phone_number), atualizado_em = now()
     where aba = m.aba and id = m.id;
    perform public.leads_espelho_enfileirar(m.aba, m.id);
  end loop;
end $$;
