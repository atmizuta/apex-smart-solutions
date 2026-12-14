-- §201 — rodar no execute_sql com as migrations 20261208120000, 20261210150000 e 20261214160000 coladas logo depois do begin (ou depois de aplicadas).
-- SEMPRE desfeito: termina com raise exception 'RESULTADO: ...'. Usuários e pedidos fictícios (ZZ).
-- Precisa de ok do Rafael para rodar (é escrita em produção, mesmo desfeita).
begin;
insert into auth.users (id, instance_id, aud, role, email) values
  ('00000000-0000-0000-0000-0000000ee001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'zz.rsadm@teste.invalid'),
  ('00000000-0000-0000-0000-0000000ee002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'zz.rssupa@teste.invalid'),
  ('00000000-0000-0000-0000-0000000ee003', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'zz.rssupc@teste.invalid'),
  ('00000000-0000-0000-0000-0000000ee004', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'zz.rsconsa@teste.invalid'),
  ('00000000-0000-0000-0000-0000000ee005', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'zz.rsconsc@teste.invalid');
insert into public.profiles (id, nome, username, role, operacao) values
  ('00000000-0000-0000-0000-0000000ee001', 'Zz Adm', 'zz.rsadm', 'admin', 'apex'),
  ('00000000-0000-0000-0000-0000000ee002', 'Zz SupA', 'zz.rssupa', 'supervisor', 'apex'),
  ('00000000-0000-0000-0000-0000000ee003', 'Zz SupC', 'zz.rssupc', 'supervisor', 'campinas'),
  ('00000000-0000-0000-0000-0000000ee004', 'Zz ConsA', 'zz.rsconsa', 'consultor', 'apex'),
  ('00000000-0000-0000-0000-0000000ee005', 'Zz ConsC', 'zz.rsconsc', 'consultor', 'campinas')
on conflict (id) do update set role = excluded.role, operacao = excluded.operacao;
insert into public.consultor_neo (profile_id, neo_usuario_id) values
  ('00000000-0000-0000-0000-0000000ee004', 990000941), ('00000000-0000-0000-0000-0000000ee005', 990000951);
-- semana fictícia 2030-01-07 (segunda) a 2030-01-12 (sábado), longe de dado real
-- ZZR1 Apex, devolvido, 2 itens (o mais novo é o DEVOLVIDO); ZZR2 Campinas, venda perdida; ZZR3 Apex, fora da semana
insert into public.producao_pedidos_neo (item_id, numero_pedido, usuario, usuario_id, etapa, cadastro, atualizacao, valor, quantidade, produto, cliente) values
  (990009101, 'ZZR1', 'ZZ CONS A', 990000941, 'NEGOCIACAO (NEOCRM)', '2030-01-08 10:00-03', '2030-01-08 10:00-03', 50, 1, 'Produto Teste', 'Cliente Teste 1'),
  (990009102, 'ZZR1', 'ZZ CONS A', 990000941, 'DEVOLVIDO (NEOCRM)',  '2030-01-08 10:00-03', '2030-01-09 10:00-03', 70, 1, 'Produto Teste', 'Cliente Teste 1'),
  (990009100, 'ZZR1', 'ZZ CONS A', 990000941, 'NEGOCIACAO (NEOCRM)', '2030-01-08 10:00-03', '2030-01-09 10:00-03', 0, 1, 'Produto Teste', 'Cliente Teste 1'), -- empate: vence o item_id maior
  (990009105, 'ZZR4', 'ZZ CONS A', 990000941, 'DEVOLVIDO (NEOCRM)', '2030-01-11 10:00-03', '2030-01-11 10:00-03', 15, 1, 'Produto Teste', 'Cliente Teste 4'),
  (990009103, 'ZZR2', 'ZZ CONS C', 990000951, 'VENDA PERDIDA (NEOCRM)', '2030-01-10 10:00-03', '2030-01-10 12:00-03', 30, 1, 'Produto Teste', 'Cliente Teste 2'),
  (990009104, 'ZZR3', 'ZZ CONS A', 990000941, 'DEVOLVIDO (NEOCRM)', '2030-01-14 10:00-03', '2030-01-14 10:00-03', 10, 1, 'Produto Teste', 'Cliente Teste 3'),
  (990009106, 'ZZR5', 'ZZ CONS A', 990000941, 'NEGOCIACAO (NEOCRM)', '2029-12-20 10:00-03', '2030-01-10 10:00-03', 20, 1, 'Produto Teste', 'Cliente Teste 5'); -- só entra por Atualização
insert into public.pedido_movimentacoes (pedido_id, numero_pedido, etapa_id, etapa, entrou_em, saiu_em, entrou_por, saiu_por, sla_horas, consultor, vp_categoria) values
  (99901, 'ZZR1', 1, 'NEGOCIACAO', '2030-01-08 10:00-03', '2030-01-09 10:00-03', 'ZZ CONS A', 'ZZ BKO', 24, 'ZZ CONS A', null),
  (99901, 'ZZR1', 2, 'DEVOLVIDO',  '2030-01-09 10:00-03', null, 'ZZ BKO', null, 24, 'ZZ CONS A', null),
  (99902, 'ZZR2', 3, 'VENDA PERDIDA', '2030-01-10 12:00-03', null, 'ZZ CONS C', null, null, 'ZZ CONS C', 'Restrição de Crédito');
insert into public.pedido_anotacoes (numero_pedido, atualizado_em_neo, texto, tipo) values
  ('ZZR1', '2030-01-09 09:58-03', 'Cadastro atividade', 'livre'),
  ('ZZR1', '2030-01-09 09:59-03', 'https://lvs.serasa.com.br/ZZteste', 'livre'),
  ('ZZR1', '2030-01-09 10:00-03', 'A linha não foi encontrada. Prováveis motivos: inadimplencia, fatura em aberto', 'livre'),
  ('ZZR4', '2030-01-11 10:00-03', 'Cadastro atividade', 'livre'),
  ('ZZR4', '2030-01-11 10:01-03', 'https://lvs.serasa.com.br/ZZteste4', 'livre');

do $$ declare j jsonb; n int; c int; begin
  execute 'set local role authenticated';

  -- consultor não usa a aba
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000ee004', true);
  begin perform public.reuniao_semana('2030-01-07'); raise exception 'consultor deveria ser barrado';
  exception when insufficient_privilege then null; end;
  assert public.reuniao_pedido('ZZR1') is null, 'consultor não recebe o bloco Reunião';
  begin perform public.reuniao_pendentes(); raise exception 'consultor não vê Para a supervisão';
  exception when insufficient_privilege then null; end;
  begin perform public.reuniao_pedidos_json(array['ZZR1'], 'todas'); raise exception 'montador interno não pode ser chamado de fora';
  exception when insufficient_privilege then null; end;

  -- admin: os 2 pedidos da semana, ZZR1 uma vez só, com etapa do item mais novo e fila certa
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000ee001', true);
  j := public.reuniao_semana('2030-01-07');
  select count(*) into n from jsonb_array_elements(j->'pedidos') p where p->>'numero' like 'ZZR%';
  assert n = 3, 'admin vê 3 pedidos ZZ da semana, veio ' || n;
  select count(*) into n from jsonb_array_elements(j->'pedidos') p where p->>'numero' = 'ZZR1';
  assert n = 1, 'pedido com 2 itens aparece uma vez, veio ' || n;
  assert (select p->>'etapa' from jsonb_array_elements(j->'pedidos') p where p->>'numero' = 'ZZR1') = 'DEVOLVIDO (NEOCRM)', 'etapa do item mais novo';
  assert (select p->>'fila' from jsonb_array_elements(j->'pedidos') p where p->>'numero' = 'ZZR1') = 'Inadimplência / linha não encontrada', 'fila pelo texto do BKO (link e Cadastro atividade ignorados)';
  assert (select p->>'vp_categoria' from jsonb_array_elements(j->'pedidos') p where p->>'numero' = 'ZZR2') = 'Restrição de Crédito', 'categoria da VP';
  assert (select p->>'fila' from jsonb_array_elements(j->'pedidos') p where p->>'numero' = 'ZZR2') is null, 'fila só para devolvido';
  assert (select p->>'ultimo_texto' from jsonb_array_elements(j->'pedidos') p where p->>'numero' = 'ZZR1') like 'A linha não foi encontrada%', 'último texto do BKO sem o link';
  assert jsonb_array_length(j->'cores') >= 5, 'cores da carga inicial';
  assert (select p->>'fila' from jsonb_array_elements(j->'pedidos') p where p->>'numero' = 'ZZR4') = 'Sem motivo claro', 'só link + Cadastro atividade = sem motivo claro';
  assert (select p->>'ultimo_texto' from jsonb_array_elements(j->'pedidos') p where p->>'numero' = 'ZZR4') is null, 'link e Cadastro atividade não viram último texto';

  -- §201.1 base da semana: Cadastro (padrão, igual à versão de 1 parâmetro) × Atualização
  assert public.reuniao_semana('2030-01-07', 'cadastro') = j, '1 parâmetro = Cadastro';
  assert (select p->'linhas_etapa' from jsonb_array_elements(j->'pedidos') p where p->>'numero' = 'ZZR1')
         = '{"NEGOCIACAO (NEOCRM)": 2, "DEVOLVIDO (NEOCRM)": 1}'::jsonb, 'linhas por etapa do ZZR1';
  j := public.reuniao_semana('2030-01-07', 'atualizacao');
  select count(*) into n from jsonb_array_elements(j->'pedidos') p where p->>'numero' like 'ZZR%';
  assert n = 4, 'por Atualização: ZZR1, ZZR2, ZZR4 e ZZR5 (cadastrado em 2029), veio ' || n;
  assert exists (select 1 from jsonb_array_elements(j->'pedidos') p where p->>'numero' = 'ZZR5' and p->>'etapa' = 'NEGOCIACAO (NEOCRM)'), 'ZZR5 entra por Atualização';
  begin perform public.reuniao_semana('2030-01-07', 'ativacao'); raise exception 'base inválida deveria falhar';
  exception when invalid_parameter_value then null; end;
  j := public.reuniao_semana('2030-01-07');

  -- admin marca; cor inválida recusa; histórico mantém as duas
  assert not exists (select 1 from public.reuniao_cores), 'RLS: authenticated não lê a tabela direto, só pela RPC';
  c := (select (x->>'id')::int from jsonb_array_elements(j->'cores') x where x->>'nome' = 'Perdido');
  perform public.reuniao_marcar('ZZR1', c, 'cliente não vai pagar');
  begin perform public.reuniao_marcar('ZZR1', -1, 'x'); raise exception 'cor inválida deveria falhar';
  exception when invalid_parameter_value then null; end;
  perform public.reuniao_marcar('ZZR1', c, 'segunda reunião');
  j := public.reuniao_pedido('ZZR1');
  assert jsonb_array_length(j->'marcacoes') = 2 and j->'marcacoes'->0->>'obs' = 'segunda reunião', 'histórico, mais nova primeiro';
  assert (j->>'pode_marcar')::boolean and (j->>'pode_responder')::boolean, 'admin marca e responde';
  -- §201.2 Para a supervisão: marcados sem resposta, de qualquer semana (ZZR2 é Campinas)
  perform public.reuniao_marcar('ZZR2', c, 'reverter crédito');
  j := public.reuniao_pendentes();
  select count(*) into n from jsonb_array_elements(j->'pedidos') p where p->>'numero' like 'ZZR%';
  assert n = 2, 'admin: ZZR1 e ZZR2 pendentes, veio ' || n;
  assert (select p->'marcacao'->>'obs' from jsonb_array_elements(j->'pedidos') p where p->>'numero' = 'ZZR1') = 'segunda reunião', 'pendente traz a última marcação';

  -- supervisor Apex: não marca; responde no pedido Apex; não vê nem responde o de Campinas
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000ee002', true);
  begin perform public.reuniao_marcar('ZZR1', c, 'x'); raise exception 'supervisor não deveria marcar';
  exception when insufficient_privilege then null; end;
  select count(*) into n from jsonb_array_elements(public.reuniao_pendentes()->'pedidos') p where p->>'numero' like 'ZZR%';
  assert n = 1, 'supervisor Apex: só ZZR1 pendente (ZZR2 é Campinas), veio ' || n;
  perform public.reuniao_responder('ZZR1', 'liguei, paga sexta');
  select count(*) into n from jsonb_array_elements(public.reuniao_pendentes()->'pedidos') p where p->>'numero' like 'ZZR%';
  assert n = 0, 'respondido sai de Para a supervisão, veio ' || n;
  begin perform public.reuniao_responder('ZZR2', 'x'); raise exception 'supervisor de outra operação não responde';
  exception when insufficient_privilege then null; end;
  begin perform public.reuniao_responder('ZZR1', '   '); raise exception 'resposta vazia deveria falhar';
  exception when invalid_parameter_value then null; end;
  j := public.reuniao_semana('2030-01-07');
  select count(*) into n from jsonb_array_elements(j->'pedidos') p where p->>'numero' like 'ZZR%';
  assert n = 2, 'supervisor Apex só vê ZZR1 e ZZR4, veio ' || n;
  assert (select p->'resposta'->>'texto' from jsonb_array_elements(j->'pedidos') p where p->>'numero' = 'ZZR1') = 'liguei, paga sexta', 'resposta aparece';
  assert not (public.reuniao_pedido('ZZR1')->>'pode_marcar')::boolean, 'supervisor não marca';

  -- legenda: supervisor não salva; admin renomeia e desativa; cor usada continua no histórico
  begin perform public.reuniao_cores_salvar('[]'::jsonb); raise exception 'supervisor não salva legenda';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000ee001', true);
  perform public.reuniao_cores_salvar(jsonb_build_array(jsonb_build_object('id', c, 'nome', 'Perdido de vez', 'tom', 'perdido', 'descricao', 'Não tem mais o que fazer', 'ordem', 1, 'ativo', false),
                                                       jsonb_build_object('id', null, 'nome', 'ZZ nova', 'tom', 'ganho', 'descricao', '', 'ordem', 9, 'ativo', true)));
  j := public.reuniao_semana('2030-01-07');
  assert exists (select 1 from jsonb_array_elements(j->'cores') x where (x->>'id')::int = c and x->>'nome' = 'Perdido de vez' and not (x->>'ativo')::boolean), 'renomeia e desativa';
  assert exists (select 1 from jsonb_array_elements(j->'cores') x where x->>'nome' = 'ZZ nova'), 'cria cor nova';
  begin perform public.reuniao_cores_salvar(jsonb_build_array(jsonb_build_object('id', null, 'nome', 'ZZ ruim', 'tom', 'roxo'))); raise exception 'tom fora da paleta deveria falhar';
  exception when check_violation then null; end;

  -- filas: biometria por "limite de tentativas"; sem texto = Sem motivo claro
  execute 'reset role';
  insert into public.pedido_anotacoes (numero_pedido, atualizado_em_neo, texto, tipo) values ('ZZR3', '2030-01-14 10:00-03', 'Excedido limite de tentativas', 'livre');
  assert public.reuniao_fila_de('ZZR3') = 'Biometria', 'limite de tentativas = biometria';
  assert public.reuniao_fila_de('ZZR9') = 'Sem motivo claro', 'sem anotação = sem motivo claro';
  raise exception 'RESULTADO: OK — todas as conferências da §201 (com §201.1 e §201.2) passaram';
end $$;
