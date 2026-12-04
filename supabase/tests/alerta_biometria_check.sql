-- Verificação de 20261203180000_alerta_biometria.sql (§184). Rodar SÓ depois da migration.
-- Termina com o erro "RESULTADO: ok (§184)" de propósito: tudo é desfeito. DADOS FICTÍCIOS.
begin;
insert into auth.users (id, instance_id, aud, role, email) values
  ('00000000-0000-0000-0000-00000000bb01', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'zz.baconsa@teste.invalid'),
  ('00000000-0000-0000-0000-00000000bb02', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'zz.baconsb@teste.invalid'),
  ('00000000-0000-0000-0000-00000000bb03', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'zz.basup@teste.invalid');
insert into public.profiles (id, nome, username, role, operacao) values
  ('00000000-0000-0000-0000-00000000bb01', 'Zz BaConsA', 'zz.baconsa', 'consultor', 'apex'),
  ('00000000-0000-0000-0000-00000000bb02', 'Zz BaConsB', 'zz.baconsb', 'consultor', 'apex'),
  ('00000000-0000-0000-0000-00000000bb03', 'Zz BaSup', 'zz.basup', 'supervisor', 'apex')
on conflict (id) do update set nome = excluded.nome, username = excluded.username, role = excluded.role, operacao = excluded.operacao;
insert into public.consultor_neo (profile_id, neo_usuario_id) values
  ('00000000-0000-0000-0000-00000000bb01', 990001821), ('00000000-0000-0000-0000-00000000bb02', 990001822),
  ('00000000-0000-0000-0000-00000000bb03', 990001823);
insert into public.config (chave, valor, atualizado_em) values ('biometria_alerta', json_build_object('ligado_desde', now() - interval '1 hour')::text, now())
on conflict (chave) do update set valor = excluded.valor;
-- ZZB1 (A, biometria, 2 itens, CNPJ com lead + discador) · ZZB2 (A, proposta) · ZZB3 (B, biometria) · ZZB4 (A, biometria, só discador)
-- O gatilho producao_neo_registra_etapa grava a entrada no histórico com now().
insert into public.producao_pedidos_neo (item_id, numero_pedido, usuario, usuario_id, etapa, cadastro, atualizacao, valor, quantidade, produto, cliente, cnpj) values
  (990018201, 'ZZB1', 'ZZ CONS A', 990001821, 'BIOMETRIA (NEOCRM)', now(), now(), 50, 1, 'Produto Teste', 'Cliente Teste 1', '99.000.000/0001-91'),
  (990018202, 'ZZB1', 'ZZ CONS A', 990001821, 'BIOMETRIA (NEOCRM)', now(), now(), 30, 1, 'Produto Teste', 'Cliente Teste 1', '99.000.000/0001-91'),
  (990018203, 'ZZB2', 'ZZ CONS A', 990001821, 'PROPOSTA (NEOCRM)', now(), now(), 10, 1, 'Produto Teste', 'Cliente Teste 2', '99000000000272'),
  (990018204, 'ZZB3', 'ZZ CONS B', 990001822, 'BIOMETRIA (NEOCRM)', now(), now(), 10, 1, 'Produto Teste', 'Cliente Teste 3', '99000000000353'),
  (990018205, 'ZZB4', 'ZZ CONS A', 990001821, 'BIOMETRIA (NEOCRM)', now(), now(), 10, 1, 'Produto Teste', 'Cliente Teste 4', '99000000000434');
insert into public.leads (id, aba, cnpj, phone_number, criado_em_lead) values
  ('zz-ba-lead-1', 'ZZ TESTE', '99.000.000/0001-91', 'p:+5511900000001', now());
insert into public.discador_chamadas (id, gerada_em, status, cnpj, telefone, tabulacao) values
  (990018201, now() - interval '2 hours', 'ZZ', '99000000000191', '11900000002', 'VENDA'),
  (990018202, now() - interval '3 hours', 'ZZ', '99000000000434', '11900000003', 'AGENDAMENTO'),
  (990018203, now() - interval '1 hour', 'ZZ', '99000000000434', '11900000004', 'SEM CONTATO');

do $$
declare n int; tel text; r jsonb;
begin
  execute 'set local role authenticated';
  -- consultor A
  perform set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-0000-0000-00000000bb01', 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000bb01', true);
  select count(*) into n from public.minhas_biometrias_pendentes() where numero_pedido like 'ZZB%';
  assert n = 2, 'A vê ZZB1 e ZZB4 (não a proposta nem o pedido do B): ' || n;
  assert (select valor from public.minhas_biometrias_pendentes() where numero_pedido = 'ZZB1') = 80, 'valor soma os itens';
  assert (select cnpj from public.minhas_biometrias_pendentes() where numero_pedido = 'ZZB1') = '99000000000191', 'CNPJ só dígitos';
  select telefone into tel from public.minhas_biometrias_pendentes() where numero_pedido = 'ZZB1';
  assert tel = 'p:+5511900000001', 'lead vem antes do discador: ' || coalesce(tel, 'null');
  select telefone into tel from public.minhas_biometrias_pendentes() where numero_pedido = 'ZZB4';
  assert tel = '11900000003', 'discador prefere a ligação com conversa à mais nova SEM CONTATO: ' || coalesce(tel, 'null');

  -- registrar esconde; ação inválida e pedido do outro recusam
  r := public.registrar_biometria_contato('ZZB1', 'whatsapp');
  assert (r->>'ok')::boolean, 'registrou';
  assert not exists (select 1 from public.minhas_biometrias_pendentes() where numero_pedido = 'ZZB1'), 'ação depois da entrada esconde';
  begin perform public.registrar_biometria_contato('ZZB4', 'email'); assert false, 'ação inválida passou';
  exception when sqlstate '22023' then null; end;
  begin perform public.registrar_biometria_contato('ZZB3', 'ligar'); assert false, 'registrou pedido do outro';
  exception when sqlstate '42501' then null; end;

  -- consultor B só vê o dele; supervisor não recebe alerta
  perform set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-0000-0000-00000000bb02', 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000bb02', true);
  select count(*) into n from public.minhas_biometrias_pendentes() where numero_pedido like 'ZZB%';
  assert n = 1 and exists (select 1 from public.minhas_biometrias_pendentes() where numero_pedido = 'ZZB3'), 'B vê só o ZZB3';
  perform set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-0000-0000-00000000bb03', 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000bb03', true);
  assert not exists (select 1 from public.minhas_biometrias_pendentes()), 'supervisor recebe vazio';
  execute 'reset role';
end $$;

-- reentrada (histórico com hora depois da ação) volta a alertar; saída da etapa esconde; ligado_desde no futuro esconde
insert into public.producao_etapa_historico (item_id, numero_pedido, etapa_anterior, etapa_nova, em, origem)
values (990018201, 'ZZB1', 'PROPOSTA (NEOCRM)', 'BIOMETRIA (NEOCRM)', now() + interval '1 minute', 'sync');
update public.producao_pedidos_neo set etapa = 'CONCLUIDO (NEOCRM)' where numero_pedido = 'ZZB4';
do $$
declare n int;
begin
  execute 'set local role authenticated';
  perform set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-0000-0000-00000000bb01', 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000bb01', true);
  assert exists (select 1 from public.minhas_biometrias_pendentes() where numero_pedido = 'ZZB1'), 'reentrada em biometria alerta de novo';
  assert not exists (select 1 from public.minhas_biometrias_pendentes() where numero_pedido = 'ZZB4'), 'saiu da biometria some';
  execute 'reset role';
  update public.config set valor = json_build_object('ligado_desde', now() + interval '1 hour')::text where chave = 'biometria_alerta';
  execute 'set local role authenticated';
  select count(*) into n from public.minhas_biometrias_pendentes() where numero_pedido like 'ZZB%';
  assert n = 0, 'ligado_desde no futuro esconde tudo: ' || n;
  execute 'reset role';
  delete from public.config where chave = 'biometria_alerta';
  execute 'set local role authenticated';
  assert not exists (select 1 from public.minhas_biometrias_pendentes()), 'sem a linha no config = desligado';
  execute 'reset role';
  raise exception 'RESULTADO: ok (§184)';
end $$;
rollback;
