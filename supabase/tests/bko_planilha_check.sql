-- §211 Conferência do sincronismo da planilha do BKO. DADOS FICTÍCIOS. Tudo é desfeito no rollback.
-- Rodar com execute_sql (com ok do Rafael) depois da migration 20261214150000: este arquivo inteiro.
begin;
create temp table _quem on commit drop as
select (select id from public.profiles where role = 'admin' order by created_at limit 1) adm;
grant select on _quem to authenticated;
-- os hashes 'h1'/'h2' nunca batem com o da produção (sha256), então a 1ª rodada de teste não é pulada

insert into public.producao_pedidos_neo (item_id, numero_pedido, grupo, usuario, etapa, cadastro, atualizacao, quantidade, cliente, cnpj, usuario_id)
values (990000101, '99000101', 'VOZ - Portabilidade', 'Zza', 'PORTABILIDADE EM ANDAMENTO (NEOCRM)', now(), now(), 1, 'Zz Port', '00000000000901', 990001),
       (990000102, '99000102', 'VOZ - Novo', 'Zza', 'ENTREGA (NEOCRM)', now(), now(), 2, 'Zz Entrega', '00000000000902', 990001),
       (990000103, '99000103', 'VOZ - Novo', 'Zza', 'DEVOLVIDO (NEOCRM)', now(), now(), 1, 'Zz Dev', '00000000000903', 990001);

-- 1) rodada: card da §169 vai para a etapa da planilha e trava; esteira e devolvidos casam pelo CNPJ; linha sem pedido fica no retrato
do $$ declare r jsonb; begin
  r := public.bko_planilha_sync('{
    "portabilidade": [{"razao":"Zz Port","cnpj":"00.000.000/0009-01","telefone":"11900000901","janela":"15/12/2026","status_sms":"SEM RESPOSTA DO SMS","status":"","ordem":0},
                      {"razao":"Zz Port","cnpj":"00000000000901","telefone":"11900000909","janela":"","status_sms":"RESPONDIDO SMS","status":"ANDAMENTO","ordem":1}],
    "esteira": [{"regiao":"capital","cotacao":"Q9","razao":"Zz Entrega","cnpj":"00000000000902","linhas":"2","esteira":"ENTREGA","status":"ANDAMENTO"},
                {"regiao":"interior","cotacao":"","razao":"Zz Fora do NEO","cnpj":"00000000000999","linhas":"1","esteira":"ENTREGA","status":"NOVO"}],
    "devolvidos": [{"radar":"R9","razao":"Zz Dev","cnpj":"00000000000903","setor":"BOC","status":"DEVOLVIDO","motivos":"Falta\ndocumento"}]}'::jsonb, 'h1');
  if (r->>'igual')::boolean or (r->>'clientes_portabilidade')::int <> 1 or (r->>'esteira')::int <> 1 or (r->>'devolvidos')::int <> 1 or (r->>'sem_pedido')::int <> 1
    then raise exception 'FALHOU: contagens %', r; end if;
  -- a aba mais nova (ordem 0) manda: SEM RESPOSTA, não o RESPONDIDO da aba anterior
  if (select etapa from public.portabilidade_controle where cnpj = '00000000000901' and usuario_id = 990001) <> 'sem_resposta'
    then raise exception 'FALHOU: etapa do card'; end if;
  if (select planilha_em from public.portabilidade_controle where cnpj = '00000000000901' and usuario_id = 990001) is null then raise exception 'FALHOU: não travou'; end if;
  if not exists (select 1 from public.portabilidade_historico where cnpj = '00000000000901' and user_id is null and para = 'sem_resposta') then raise exception 'FALHOU: histórico'; end if;
  if (select status_esteira || regiao || cotacao from public.bko_pedido where numero_pedido = '99000102') <> 'ANDAMENTOcapitalQ9' then raise exception 'FALHOU: esteira'; end if;
  if (select setor || status_devolvido || motivos from public.bko_pedido where numero_pedido = '99000103') <> 'BOCDEVOLVIDOFalta documento' then raise exception 'FALHOU: devolvidos'; end if;
  -- mesma planilha em seguida: não regrava
  r := public.bko_planilha_sync('{}'::jsonb, 'h1');
  if not (r->>'igual')::boolean then raise exception 'FALHOU: hash igual regravou %', r; end if;
end $$;

-- 2) no painel: etapa travada (observação livre), campo da planilha recusado, linha sem pedido aparece só leitura, telefone por número
select set_config('request.jwt.claims', json_build_object('sub', (select adm from _quem), 'role', 'authenticated')::text, true);
set local role authenticated;
do $$ declare q jsonb; e jsonb; i jsonb; begin
  begin perform public.portabilidade_registrar('00000000000901', 990001, 'confirmou'); raise exception 'FALHOU: mudou etapa travada';
  exception when others then if sqlerrm like 'FALHOU%' then raise; end if; end;
  if (public.portabilidade_registrar('00000000000901', 990001, 'sem_resposta', false, null, false, 'ligar amanhã'))->>'observacao' <> 'ligar amanhã'
    then raise exception 'FALHOU: observação na etapa travada'; end if;
  if (public.portabilidade_registrar('00000000000901', 990001, null, true))->>'etapa' <> 'sem_resposta' then raise exception 'FALHOU: reenvio moveu card travado'; end if;
  q := (select x from jsonb_array_elements(public.portabilidade_quadro(now()::date)) x where x->>'cnpj' = '00000000000901');
  if not (q->>'planilha')::boolean then raise exception 'FALHOU: quadro sem planilha %', q; end if;
  begin perform public.bko_salvar(null, '99000102', '{"status_esteira":"PORTADO"}'); raise exception 'FALHOU: salvou campo da planilha';
  exception when others then if sqlerrm like 'FALHOU%' then raise; end if; end;
  perform public.bko_salvar(null, '99000102', '{"obs":"livre"}');   -- observação não vem da planilha
  e := public.bko_esteira();
  if not exists (select 1 from jsonb_array_elements(e) x where x->>'cnpj' = '00000000000999' and (x->>'planilha')::boolean and x->>'id' is null)
    then raise exception 'FALHOU: linha sem pedido fora da esteira'; end if;
  if not exists (select 1 from jsonb_array_elements(e) x where x->>'numero_pedido' = '99000102' and (x->>'planilha')::boolean) then raise exception 'FALHOU: esteira sem trava'; end if;
  if not exists (select 1 from jsonb_array_elements(public.bko_devolvidos(now()::date)) x where x->>'numero_pedido' = '99000103' and (x->>'planilha')::boolean)
    then raise exception 'FALHOU: devolvidos sem trava'; end if;
  i := public.bko_planilha_info();
  if i->>'atualizado_em' is null or not exists (select 1 from jsonb_array_elements(i->'port') x where x->>'telefone' = '11900000901' and x->>'janela' = '15/12/2026')
    then raise exception 'FALHOU: info %', i; end if;
end $$;
reset role;

-- 3) cliente e pedido saem da planilha: destrava e fica com o último valor; serviço não roda para usuário comum
do $$ declare r jsonb; begin
  r := public.bko_planilha_sync('{"portabilidade":[],"esteira":[],"devolvidos":[]}'::jsonb, 'h2');
  if (select planilha_em from public.portabilidade_controle where cnpj = '00000000000901' and usuario_id = 990001) is not null then raise exception 'FALHOU: não destravou card'; end if;
  if (select etapa from public.portabilidade_controle where cnpj = '00000000000901' and usuario_id = 990001) <> 'sem_resposta' then raise exception 'FALHOU: perdeu etapa'; end if;
  if (select planilha_esteira_em from public.bko_pedido where numero_pedido = '99000102') is not null then raise exception 'FALHOU: não destravou esteira'; end if;
  if has_function_privilege('authenticated', 'public.bko_planilha_sync(jsonb, text)', 'execute') then raise exception 'FALHOU: authenticated roda o sync'; end if;
end $$;
select 'bko_planilha_check OK' as resultado;
rollback;
