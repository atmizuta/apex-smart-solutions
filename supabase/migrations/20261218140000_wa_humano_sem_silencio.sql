-- §225: pedir humano não silencia mais o agente — o cliente que volta a escrever é respondido (pedido do Rafael, 18/12).
-- O silêncio até o próximo expediente fica só para o limite de respostas da noite (proteção de custo).
-- Resto da função igual à de produção (lida em 18/12, = 20261124120000).
create or replace function public.wa_salvar(p_conversa uuid, p_ficha jsonb, p_alertas jsonb, p_estado text, p_motivo text)
 returns jsonb language plpgsql security definer set search_path to 'public'
as $function$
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
    select l.aba, l.id into v_aba, v_id from public.leads l
     where public.wa_chave_tel(l.phone_number) = public.wa_chave_tel(c.telefone) and l.apagado_em is null
     order by l.criado_em_lead desc nulls last limit 1;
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
