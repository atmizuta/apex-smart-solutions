-- Verificação de 20261130130000_cliente_neo.sql (§181). Rodar SÓ depois da migration.
-- Termina com o erro "RESULTADO: ok (§181)" de propósito: tudo é desfeito. DADOS FICTÍCIOS.
begin;
insert into auth.users (id, instance_id, aud, role, email) values
  ('00000000-0000-0000-0000-00000000ef01', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'zz.cnadm@teste.invalid'),
  ('00000000-0000-0000-0000-00000000ef03', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'zz.cncons@teste.invalid');
insert into public.profiles (id, nome, username, role, operacao) values
  ('00000000-0000-0000-0000-00000000ef01', 'Zz CnAdm', 'zz.cnadm', 'admin', 'apex'),
  ('00000000-0000-0000-0000-00000000ef03', 'Zz CnCons', 'zz.cncons', 'consultor', 'apex')
on conflict (id) do update set nome = excluded.nome, username = excluded.username, role = excluded.role, operacao = excluded.operacao;
insert into public.consultor_neo (profile_id, neo_usuario_id) values ('00000000-0000-0000-0000-00000000ef03', 990000001)
on conflict (profile_id) do update set neo_usuario_id = excluded.neo_usuario_id;
-- fila só com os fictícios (o rollback devolve tudo)
delete from public.cliente_neo;
delete from public.neo_cliente_sync_log;

-- 1) semear: CNPJ válido entra (com máscara), DV errado não, lead mais novo vale
insert into public.leads (aba, id, criado_em_lead, full_name, phone_number, cnpj, categoria, dono_id) values
  ('JUNHO', 'zcn:1', '2026-12-20', 'Zz Cn Um', '11900000071', '99.000.000/0003-10', 'andamento', '00000000-0000-0000-0000-00000000ef03'),
  ('JUNHO', 'zcn:2', '2026-12-01', 'Zz Cn Dois', '11900000072', '99000000000230', 'andamento', null),
  ('JUNHO', 'zcn:3', '2026-12-01', 'Zz Cn Inv', '11900000073', '99000000000111', 'andamento', null);
do $$ begin
  perform public.cliente_neo_semear();
  assert (select lead_em = '2026-12-20' from public.cliente_neo where cnpj = '99000000000310'), 'semear: CNPJ com máscara entra com a data do lead';
  assert not exists (select 1 from public.cliente_neo where cnpj = '99000000000111'), 'semear: CNPJ com DV errado fica fora';
  delete from public.cliente_neo;   -- o resto usa só a fila montada à mão
end $$;

-- 2) fila, vaga, salvar (horário 2h à frente, minuto :26 (longe dos crons :03/:08/:38))
do $$
declare t timestamptz := date_trunc('hour', now()) + interval '2 hours 26 minutes'; p jsonb; v_log bigint;
begin
  insert into public.cliente_neo (cnpj, lead_em, proxima_em) values
    ('99000000000159', null, null), ('99000000000230', '2026-12-01', null), ('99000000000310', '2026-12-20', null),
    ('99000000000400', null, t - interval '1 day'), ('99000000000582', null, t + interval '1 day');
  p := public.cliente_neo_preparar(t);
  assert (p->>'ok')::boolean, 'preparar: vaga livre ' || p::text;
  assert p->'cnpjs' = '["99000000000310","99000000000230","99000000000159","99000000000400"]'::jsonb,
    'ordem: nunca consultados (lead mais novo primeiro), depois vencidos; futuro fora: ' || (p->'cnpjs')::text;
  v_log := (p->>'log_id')::bigint;
  assert (select lote = 4 and comecou_em = t from public.neo_cliente_sync_log where id = v_log), 'log gravado antes da chamada';
  assert public.consulta_espera_s(t + interval '10 seconds') > 0, 'chamada aberta ocupa a vaga';

  update public.cliente_neo set situacao = 'cliente', nome = 'Zz Velho', responsaveis = '[{"estrutura_usuario_id":1,"nome":"Zz","ativo":true}]'
   where cnpj = '99000000000159';   -- era cliente: o "não encontrado" tem de limpar
  perform public.cliente_neo_salvar(v_log, array['99000000000310','99000000000230','99000000000159','99000000000400'],
    '[{"cnpj":"99000000000310","neo_cliente_id":1,"nome":"Zz Um","cidade":"Zz","uf":"SP","tags":"#CLIENTE","classificacao":"Cliente","atualizado_neo_em":"2026-10-05T08:00:00",
       "responsaveis":[{"estrutura_usuario_id":990000001,"nome":"Zz Nome NEO","equipe":"Zz Eq","ativo":true},{"estrutura_usuario_id":990000002,"nome":"Zz Inativo","equipe":null,"ativo":false}]},
      {"cnpj":"99000000000230","neo_cliente_id":2,"nome":"Zz Dois","responsaveis":[]}]'::jsonb,
    array['99000000000159']);
  assert (select situacao = 'cliente' and nome = 'Zz Um' and proxima_em - consultado_em = interval '7 days' and atualizado_neo_em = '2026-10-05 11:00:00+00'
            from public.cliente_neo where cnpj = '99000000000310'), 'cliente: dados, +7 dias e hora do NEO em SP';
  assert (select situacao = 'nao_encontrado' and nome is null and responsaveis = '[]'::jsonb and proxima_em - consultado_em = interval '7 days'
            from public.cliente_neo where cnpj = '99000000000159'), 'não encontrado: limpa o que era e +7 dias';
  assert (select situacao is null and consultado_em is null and proxima_em between clock_timestamp() + interval '23 hours' and clock_timestamp() + interval '25 hours'
            from public.cliente_neo where cnpj = '99000000000400'), 'fora das duas listas: +1 dia';
  assert (select ok and http = 200 and vieram = 2 and nao_encontrados = 1 and terminou_em is not null from public.neo_cliente_sync_log where id = v_log), 'log fechado';
end $$;

-- 3) vaga: Retry-After do 429, 2 chamadas em 10 min, 401/403 param a noite
do $$
declare t timestamptz := date_trunc('hour', now()) + interval '2 hours 26 minutes'; p jsonb;
begin
  delete from public.neo_cliente_sync_log;
  assert public.consulta_espera_s(t) = 0, 'livre';
  insert into public.neo_cliente_sync_log (comecou_em, terminou_em, lote, ok, http, retry_after_s) values (t - interval '200 seconds', t - interval '190 seconds', 50, false, 429, 600);
  assert public.consulta_espera_s(t) between 400 and 420, 'Retry-After 600 s conta do fim da chamada: ' || public.consulta_espera_s(t);
  delete from public.neo_cliente_sync_log;
  insert into public.neo_cliente_sync_log (comecou_em, terminou_em, lote, ok) values
    (t - interval '400 seconds', t - interval '390 seconds', 50, true), (t - interval '200 seconds', t - interval '190 seconds', 50, true);
  assert public.consulta_espera_s(t) >= 190, '2 chamadas nos últimos 10 min: espera a 1ª sair da janela';
  delete from public.neo_cliente_sync_log;
  insert into public.neo_cliente_sync_log (comecou_em, terminou_em, lote, ok, http) values (t - interval '1 hour', t - interval '1 hour', 50, false, 401);
  p := public.cliente_neo_preparar(t);
  assert p->>'motivo' = 'token', '401: não chama mais naquela noite';
  assert (public.cliente_neo_preparar(t + interval '13 hours')->>'motivo') is distinct from 'token', 'na noite seguinte volta';
end $$;

-- 4) lote dividido: 504 → metade; CADASTRO_AMBIGUO com 1 → ambiguo +30 dias; rede não divide
do $$
declare t timestamptz := date_trunc('hour', now()) + interval '2 hours 26 minutes'; p jsonb; c text[];
begin
  delete from public.neo_cliente_sync_log; delete from public.cliente_neo;
  insert into public.cliente_neo (cnpj) values ('99000000000159'), ('99000000000230'), ('99000000000310'), ('99000000000400');
  p := public.cliente_neo_preparar(t); c := array(select jsonb_array_elements_text(p->'cnpjs'));
  assert cardinality(c) = 4, 'lote cheio (até 50)';
  perform public.cliente_neo_falhou((p->>'log_id')::bigint, c, 504, 'TEMPO_EXCEDIDO', null, 'HTTP 504 TEMPO_EXCEDIDO');
  assert (select bool_and(lote_max = 2) from public.cliente_neo), '504: todos do lote passam a ir em lote de 2';
  delete from public.neo_cliente_sync_log;
  p := public.cliente_neo_preparar(t); c := array(select jsonb_array_elements_text(p->'cnpjs'));
  assert cardinality(c) = 2, 'próxima chamada usa metade';
  perform public.cliente_neo_falhou((p->>'log_id')::bigint, c, 422, 'CADASTRO_AMBIGUO', null, 'HTTP 422 CADASTRO_AMBIGUO');
  delete from public.neo_cliente_sync_log;
  p := public.cliente_neo_preparar(t); c := array(select jsonb_array_elements_text(p->'cnpjs'));
  assert cardinality(c) = 1, 'depois, lote de 1';
  perform public.cliente_neo_falhou((p->>'log_id')::bigint, c, 422, 'CADASTRO_AMBIGUO', null, 'HTTP 422 CADASTRO_AMBIGUO');
  assert (select situacao = 'ambiguo' and lote_max is null and proxima_em - consultado_em = interval '30 days' from public.cliente_neo where cnpj = c[1]),
    'ambíguo isolado: volta em 30 dias';
  delete from public.neo_cliente_sync_log;
  p := public.cliente_neo_preparar(t); c := array(select jsonb_array_elements_text(p->'cnpjs'));
  perform public.cliente_neo_salvar((p->>'log_id')::bigint, c, '[]'::jsonb, c);
  delete from public.neo_cliente_sync_log;
  p := public.cliente_neo_preparar(t); c := array(select jsonb_array_elements_text(p->'cnpjs'));
  assert cardinality(c) = 2 and (select bool_and(lote_max = 2) from public.cliente_neo where cnpj = any(c)), 'os 2 restantes saem juntos';
  perform public.cliente_neo_falhou((p->>'log_id')::bigint, c, null, null, null, 'Falha de rede: TypeError');
  assert (select bool_and(lote_max = 2) from public.cliente_neo where cnpj = any(c)), 'erro de rede não divide o lote';
  delete from public.neo_cliente_sync_log;
  perform public.cliente_neo_salvar((public.cliente_neo_preparar(t)->>'log_id')::bigint, c, '[]'::jsonb, c);
  delete from public.neo_cliente_sync_log;
  assert public.cliente_neo_preparar(t)->>'motivo' = 'fila_vazia', 'fila vazia';
  assert not exists (select 1 from public.neo_cliente_sync_log), 'sem log quando não chama';
end $$;

-- 5) RPCs do painel: consultor só vê CNPJ dele; inativo não é dono; carteira só p/ gestor
do $$
begin
  delete from public.cliente_neo;
  insert into public.cliente_neo (cnpj, situacao, responsaveis, consultado_em) values
    ('99000000000310', 'cliente', '[{"estrutura_usuario_id":990000001,"nome":"Zz Nome NEO","equipe":"Zz Eq","ativo":true},{"estrutura_usuario_id":990000002,"nome":"Zz Inativo","ativo":false}]', now()),
    ('99000000000230', 'cliente', '[{"estrutura_usuario_id":990000002,"nome":"Zz Inativo","ativo":false}]', now()),
    ('99000000000159', 'nao_encontrado', '[]', now());
  execute 'set local role authenticated';
  perform set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-0000-0000-00000000ef03', 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000ef03', true);
  assert (select count(*) from public.cliente_neo_marcas(array['99000000000310','99000000000230','99000000000159'])) = 1,
    'consultor: só o CNPJ do lead dele (zcn:1)';
  assert (select donos = '[{"eu":990000001,"profile_id":"00000000-0000-0000-0000-00000000ef03","nome":"Zz CnCons","equipe":"Zz Eq"}]'::jsonb
            from public.cliente_neo_marcas(array['99000000000310'])), 'dono com o nome do painel; inativo fora';
  begin perform public.cliente_neo_carteira(); assert false, 'consultor não lê a carteira'; exception when assert_failure then raise; when others then null; end;
  begin perform public.cliente_neo_marcas(array(select lpad(g::text, 14, '0') from generate_series(1, 501) g)); assert false, 'mais de 500';
  exception when assert_failure then raise; when others then null; end;
  begin perform public.cliente_neo_preparar(); assert false, 'authenticated não chama preparar';
  exception when assert_failure then raise; when insufficient_privilege then null; end;
  perform set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-0000-0000-00000000ef01', 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000ef01', true);
  assert (select count(*) from public.cliente_neo_marcas(array['99000000000310','99000000000230','99000000000159'])) = 3, 'admin vê todos';
  assert (select donos = '[]'::jsonb from public.cliente_neo_marcas(array['99000000000230'])), 'só inativo = sem dono';
  assert (select clientes = 1 and nome = 'Zz CnCons' from public.cliente_neo_carteira() where eu = 990000001), 'carteira por consultor';
  assert (select clientes = 1 and nome = 'Sem dono' from public.cliente_neo_carteira() where eu is null), 'carteira: sem dono';
  execute 'reset role';
end $$;
do $$ begin raise exception 'RESULTADO: ok (§181)'; end $$;
