-- §198 Conferência da aba BKO. DADOS FICTÍCIOS. Tudo é desfeito no rollback.
-- Rodar com execute_sql (com ok do Rafael): begin; + migrações + este arquivo sem a linha "begin;".
begin;

-- quem testa (perfis reais só pelo cargo; nenhum id fica no arquivo)
create temp table _quem on commit drop as
select (select id from public.profiles where role = 'admin' order by created_at limit 1) adm,
       (select id from public.profiles where role = 'supervisor' order by created_at limit 1) sup,
       (select id from public.profiles where role = 'consultor' order by created_at limit 1) con;
grant select on _quem to authenticated;

-- fixtures do NEO (ids altos e CNPJs fictícios)
insert into public.producao_pedidos_neo (item_id, numero_pedido, grupo, usuario, etapa, cadastro, atualizacao, quantidade, cliente, cnpj, usuario_id)
values (990000001, '99000001', 'VOZ - Novo', 'Zza', 'ENTREGA (NEOCRM)', now(), now(), 2, 'Zz Entrega', '00000000000191', 990001),
       (990000002, '99000002', 'VOZ - Novo', 'Zza', 'DEVOLVIDO (NEOCRM)', now(), now(), 1, 'Zz Devolvido', '00000000000192', 990001),
       (990000003, '99000003', 'VOZ - Portabilidade', 'Zza', 'PORTABILIDADE EM ANDAMENTO (NEOCRM)', now(), now(), 1, 'Zz Port', '00000000000193', 990001);
insert into public.producao_neo_raw (item_id, raw) values (990000001, '{"ddd":"11","numeroTelefoneItem":"900000001"}'), (990000003, '{"ddd":"19","numeroTelefoneItem":"900000003"}');

-- 1) consultor não usa o BKO
select set_config('request.jwt.claims', json_build_object('sub', (select con from _quem), 'role', 'authenticated')::text, true);
set local role authenticated;
do $$ begin
  if public.bko_pode() then raise exception 'FALHOU: consultor passou no bko_pode'; end if;
  begin perform public.bko_salvar(null, '99000001', '{"regiao":"capital"}'); raise exception 'FALHOU: consultor salvou';
  exception when others then if sqlerrm like 'FALHOU%' then raise; end if; end;
  begin perform public.bko_portab_claro(); raise exception 'FALHOU: consultor leu a Claro';
  exception when others then if sqlerrm like 'FALHOU%' then raise; end if; end;
end $$;
reset role;

-- 2) supervisor usa; salvar cria pelo pedido e copia razão/CNPJ do NEO
select set_config('request.jwt.claims', json_build_object('sub', (select sup from _quem), 'role', 'authenticated')::text, true);
set local role authenticated;
do $$ declare r jsonb; begin
  if not public.bko_pode() then raise exception 'FALHOU: supervisor barrado'; end if;
  r := public.bko_salvar(null, '99000001', '{"regiao":"capital","status_esteira":"ANDAMENTO","cotacao":" Q1 "}');
  if r->>'razao' <> 'Zz Entrega' or r->>'cnpj' <> '00000000000191' or r->>'cotacao' <> 'Q1' then raise exception 'FALHOU: criação pelo pedido %', r; end if;
  r := public.bko_salvar(null, '99000001', '{"status_esteira":"PORTADO"}');
  if r->>'status_esteira' <> 'PORTADO' or r->>'regiao' <> 'capital' then raise exception 'FALHOU: update parcial %', r; end if;
  begin perform public.bko_salvar(null, '99000001', '{"status_esteira":"XYZ"}'); raise exception 'FALHOU: status inválido aceito';
  exception when others then if sqlerrm like 'FALHOU%' then raise; end if; end;
  begin perform public.bko_salvar(null, '99000001', '{"atualizado_por":null}'); raise exception 'FALHOU: campo proibido aceito';
  exception when others then if sqlerrm like 'FALHOU%' then raise; end if; end;
  begin perform public.bko_salvar(null, null, '{"regiao":"interior"}'); raise exception 'FALHOU: manual sem razão aceito';
  exception when others then if sqlerrm like 'FALHOU%' then raise; end if; end;
  r := public.bko_salvar(null, null, '{"razao":"Zz Manual","cnpj":"00.000.000/0001-94","linhas":"3","esteira":"ENTREGA","regiao":"interior"}');
  if r->>'cnpj' <> '00000000000194' or (r->>'linhas')::int <> 3 then raise exception 'FALHOU: manual %', r; end if;
  if jsonb_typeof(public.bko_portab_claro()) <> 'array' then raise exception 'FALHOU: claro não é array'; end if;
end $$;
reset role;
-- leituras diretas das tabelas só como dono (authenticated não lê bko_pedido)
do $$ begin
  if (select count(*) from public.bko_pedido where numero_pedido = '99000001') <> 1 then raise exception 'FALHOU: duplicou'; end if;
end $$;

-- Task 2: leituras
select set_config('request.jwt.claims', json_build_object('sub', (select sup from _quem), 'role', 'authenticated')::text, true);
set local role authenticated;
do $$ declare e jsonb; d jsonb; p jsonb; x jsonb; begin
  e := public.bko_esteira();
  x := (select j from jsonb_array_elements(e) j where j->>'numero_pedido' = '99000001');
  if x is null or x->>'esteira' <> 'ENTREGA' or (x->>'linhas')::int <> 2 or x->>'regiao' <> 'capital' or x->>'regiao_sugerida' <> 'capital' then
    raise exception 'FALHOU: esteira do pedido fictício %', x; end if;
  x := (select j from jsonb_array_elements(e) j where j->>'numero_pedido' = '99000003');
  if x->>'regiao_sugerida' <> 'interior' or x->>'regiao' is not null then raise exception 'FALHOU: sugestão interior %', x; end if;
  if not exists (select 1 from jsonb_array_elements(e) j where j->>'razao' = 'Zz Manual' and j->>'numero_pedido' is null) then
    raise exception 'FALHOU: item manual fora da esteira'; end if;
  d := public.bko_devolvidos(current_date);
  if not exists (select 1 from jsonb_array_elements(d) j where j->>'numero_pedido' = '99000002' and (j->>'devolvido_agora')::boolean) then
    raise exception 'FALHOU: devolvido do mês não listado'; end if;
  perform public.bko_salvar(null, '99000002', '{"radar":"1234567","setor":"REABERTO","status_devolvido":"REABERTO","motivos":"Zz\r\nfalta documento"}');
  p := public.bko_painel();
  if jsonb_typeof(p->'portabilidade') <> 'array' or (p->'vendas'->>'devolvidos')::int < 1 then raise exception 'FALHOU: painel %', p; end if;
end $$;
reset role;
-- o pedido some do NEO e a anotação continua
delete from public.producao_pedidos_neo where item_id in (990000001, 990000002);
select set_config('request.jwt.claims', json_build_object('sub', (select sup from _quem), 'role', 'authenticated')::text, true);
set local role authenticated;
do $$ begin
  if not exists (select 1 from jsonb_array_elements(public.bko_esteira()) j where j->>'numero_pedido' = '99000001' and j->>'razao' = 'Zz Entrega') then
    raise exception 'FALHOU: anotação da esteira sumiu com o pedido'; end if;
  if not exists (select 1 from jsonb_array_elements(public.bko_devolvidos(current_date)) j where j->>'numero_pedido' = '99000002' and j->>'motivos' = 'Zz falta documento') then
    raise exception 'FALHOU: devolvido anotado sumiu com o pedido'; end if;
end $$;
reset role;

-- Task 3: importação (fictícia). Precisa de admin.
insert into public.producao_pedidos_neo (item_id, numero_pedido, grupo, usuario, etapa, cadastro, atualizacao, quantidade, cliente, cnpj, usuario_id)
values (990000011, '99000011', 'VOZ - Portabilidade', 'Zza', 'PORTABILIDADE EM ANDAMENTO (NEOCRM)', now(), now(), 1, 'Zz Imp Um', '00000000000181', 990001),
       (990000012, '99000012', 'VOZ - Portabilidade', 'Zza', 'PORTABILIDADE EM ANDAMENTO (NEOCRM)', now(), now(), 1, 'Zz Imp Dois', '00000000000182', 990001),
       (990000013, '99000013', 'VOZ - Novo', 'Zza', 'ENTREGA (NEOCRM)', now(), now(), 1, 'Zz Imp Est', '00000000000183', 990001);
insert into public.portabilidade_controle (cnpj, usuario_id, etapa, observacao, atualizado_por)
values ('00000000000182', 990001, 'sms_reenviado', 'mexido pelo consultor', (select adm from _quem));
select set_config('request.jwt.claims', json_build_object('sub', (select adm from _quem), 'role', 'authenticated')::text, true);
set local role authenticated;
do $$ declare dados jsonb; r jsonb; begin
  dados := '{
    "portabilidade":[
      {"cnpj":"00.000.000/0001-81","status_sms":"SEM RESPOSTA DO SMS","status":""},
      {"cnpj":"00000000000181","status_sms":"RESPONDIDO SMS","status":"PORTADO"},
      {"cnpj":"00000000000182","status_sms":"ROTA ENTREGA","status":"CNPJ DIFERENTES"},
      {"cnpj":"00000000000199","status_sms":"SEM RESPOSTA DO SMS","status":""}],
    "esteira":[
      {"regiao":"CAPITAL","cotacao":"","razao":"Zz Imp Est\r","cnpj":"00000000000183","linhas":"1","esteira":"ENTREGA","status":""},
      {"regiao":"CAPITAL","cotacao":"","razao":"Zz Imp Est","cnpj":"00000000000183","linhas":"1","esteira":"ENTREGA","status":"ANDAMENTO"},
      {"regiao":"INTERIOR","cotacao":"","razao":"Zz Sem Pedido","cnpj":"00000000000184","linhas":"2","esteira":"PORTABILIDADE ANDAMENTO","status":"ANDAMENTO"}],
    "devolvidos":[
      {"radar":"7654321","razao":"Zz Imp Est","cnpj":"00000000000183","setor":"REABERTO","status":"REABERTO","motivos":"1*Motivo: Zz\r\n"},
      {"radar":"7654322","razao":"Zz Dev Manual","cnpj":"00000000000185","setor":"BOC","status":"PARCEIRO","motivos":"Zz"}]}';
  perform set_config('bko.dados', dados::text, true);
  r := public.bko_importar(dados, false);
  perform set_config('bko.sim', r::text, true);
end $$;
reset role;
-- simulação: confere relatório e que nada foi gravado (como dono)
do $$ declare r jsonb := current_setting('bko.sim')::jsonb; begin
  if (r->>'aplicado')::boolean or exists (select 1 from public.bko_pedido where cnpj in ('00000000000183', '00000000000184')) then
    raise exception 'FALHOU: simulação gravou %', r; end if;
  if (r->'portabilidade'->>'novos')::int <> 1 or (r->'portabilidade'->>'mantidos')::int <> 1 or (r->'portabilidade'->>'sem_cliente_neo')::int <> 1 then
    raise exception 'FALHOU: relatório portabilidade %', r->'portabilidade'; end if;
  if (r->'esteira'->>'casados')::int <> 1 or (r->'esteira'->>'manuais')::int <> 1 or (r->'devolvidos'->>'manuais')::int <> 1 then
    raise exception 'FALHOU: relatório esteira/devolvidos %', r; end if;
end $$;
-- aplicar duas vezes (a segunda não pode duplicar nem repetir observação)
select set_config('request.jwt.claims', json_build_object('sub', (select adm from _quem), 'role', 'authenticated')::text, true);
set local role authenticated;
do $$ begin
  perform public.bko_importar(current_setting('bko.dados')::jsonb, true);
  perform public.bko_importar(current_setting('bko.dados')::jsonb, true);
end $$;
reset role;
do $$ begin
  if (select etapa from public.portabilidade_controle where cnpj = '00000000000181' and usuario_id = 990001) <> 'sem_resposta' then
    raise exception 'FALHOU: card novo não ficou em sem_resposta (mais atrasado)'; end if;
  if (select etapa from public.portabilidade_controle where cnpj = '00000000000182' and usuario_id = 990001) <> 'sms_reenviado' then
    raise exception 'FALHOU: sobrescreveu card mexido'; end if;
  if (select observacao from public.portabilidade_controle where cnpj = '00000000000182' and usuario_id = 990001)
       <> 'mexido pelo consultor · Importado da planilha BKO · Rota de entrega · CNPJ diferentes' then
    raise exception 'FALHOU: observação juntada'; end if;
  if (select count(*) from public.bko_pedido where numero_pedido = '99000013') <> 1
     or (select status_esteira || '|' || regiao || '|' || radar || '|' || motivos from public.bko_pedido where numero_pedido = '99000013') <> 'ANDAMENTO|capital|7654321|1*Motivo: Zz' then
    raise exception 'FALHOU: esteira+devolvido no mesmo pedido'; end if;
  if not exists (select 1 from public.bko_pedido where numero_pedido is null and razao = 'Zz Sem Pedido' and linhas = 2 and regiao = 'interior') then
    raise exception 'FALHOU: manual da esteira'; end if;
  if (select count(*) from public.bko_pedido where cnpj in ('00000000000183', '00000000000184', '00000000000185')) <> 3 then
    raise exception 'FALHOU: segunda importação duplicou'; end if;
  if (select observacao from public.portabilidade_controle where cnpj = '00000000000182' and usuario_id = 990001) like '%BKO%BKO%' then
    raise exception 'FALHOU: observação repetida'; end if;
end $$;
reset role;
select set_config('request.jwt.claims', json_build_object('sub', (select sup from _quem), 'role', 'authenticated')::text, true);
set local role authenticated;
do $$ begin
  begin perform public.bko_importar('{}', false); raise exception 'FALHOU: supervisor importou';
  exception when others then if sqlerrm like 'FALHOU%' then raise; end if; end;
end $$;
reset role;

select 'bko_check ok (tasks 1, 2 e 3)' resultado;
rollback;
