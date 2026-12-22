-- §236: conferência da migration 20261222120000. Rodar no execute_sql. Termina com exceção de propósito: tudo é desfeito. DADOS FICTÍCIOS (DDD 00).
do $$
declare v jsonb; c uuid; c2 uuid; n int;
begin
  -- 1. WhatsApp primeiro, formulário depois (mesmo telefone): um lead só, com o id da Meta e a conversa junto
  insert into public.wa_conversas (telefone, primeiro_wamid) values ('5500900000001', 'zzd1') returning id into c;
  perform public.wa_salvar(c, '{"nome":"Zz Um","cnpj":"11222333000181"}'::jsonb, '[]'::jsonb, null, null);
  v := public.leads_entrada2(jsonb_build_array(jsonb_build_object('id', 'l:zzd1', 'criado_em_lead', now(), 'full_name', 'Zz Um', 'phone_number', '+5500900000001')), false, 'meta');
  select count(*) into n from public.leads where id in ('wa:zzd1', 'l:zzd1');
  if n <> 1 or not exists (select 1 from public.wa_conversas where id = c and lead_id = 'l:zzd1') then raise exception 'FALHOU 1: % %', n, v; end if;
  perform public.leads_entrada2(jsonb_build_array(jsonb_build_object('id', 'l:zzd1', 'criado_em_lead', now())), true, 'planilha');
  if (select count(*) from public.leads where id in ('wa:zzd1', 'l:zzd1')) <> 1 then raise exception 'FALHOU 1b'; end if;
  -- 2. formulário primeiro com outro telefone, WhatsApp depois: liga pelo CNPJ
  perform public.leads_entrada2(jsonb_build_array(jsonb_build_object('id', 'l:zzd2', 'criado_em_lead', now(), 'full_name', 'Zz Dois', 'phone_number', '+5500900000002', 'cnpj', '11444777000161')), false, 'meta');
  insert into public.wa_conversas (telefone, primeiro_wamid) values ('5500900000003', 'zzd2') returning id into c2;
  v := public.wa_salvar(c2, '{"nome":"Zz Dois","cnpj":"11.444.777/0001-61"}'::jsonb, '[]'::jsonb, null, null);
  if v ->> 'lead_id' <> 'l:zzd2' or exists (select 1 from public.leads where id = 'wa:zzd2') then raise exception 'FALHOU 2: %', v; end if;
  raise exception 'TUDO OK (desfeito de proposito)';
end $$;
