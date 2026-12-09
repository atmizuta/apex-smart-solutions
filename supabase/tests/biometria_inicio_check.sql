-- Verificação de 20261209120000_biometria_inicio.sql (§197). Rodar SÓ depois da migration.
-- Termina com o erro "RESULTADO: ok (§197)" de propósito: tudo é desfeito. DADOS FICTÍCIOS.
begin;
insert into auth.users (id, instance_id, aud, role, email) values
  ('00000000-0000-0000-0000-00000000bc01', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'zz.bicona@teste.invalid'),
  ('00000000-0000-0000-0000-00000000bc02', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'zz.biconb@teste.invalid'),
  ('00000000-0000-0000-0000-00000000bc03', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'zz.bisup@teste.invalid'),
  ('00000000-0000-0000-0000-00000000bc04', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'zz.bicamp@teste.invalid');
insert into public.profiles (id, nome, username, role, operacao) values
  ('00000000-0000-0000-0000-00000000bc01', 'Zz BiConA', 'zz.bicona', 'consultor', 'apex'),
  ('00000000-0000-0000-0000-00000000bc02', 'Zz BiConB', 'zz.biconb', 'consultor', 'apex'),
  ('00000000-0000-0000-0000-00000000bc03', 'Zz BiSup', 'zz.bisup', 'supervisor', 'apex'),
  ('00000000-0000-0000-0000-00000000bc04', 'Zz BiCamp', 'zz.bicamp', 'consultor', 'campinas')
on conflict (id) do update set nome = excluded.nome, username = excluded.username, role = excluded.role, operacao = excluded.operacao;
insert into public.consultor_neo (profile_id, neo_usuario_id) values
  ('00000000-0000-0000-0000-00000000bc01', 990001941), ('00000000-0000-0000-0000-00000000bc02', 990001942),
  ('00000000-0000-0000-0000-00000000bc04', 990001944);
-- A: ZZC1 converteu (biometria → pedido), ZZC2 parado (última entrada há 26 h), ZZC3 em proposta. B: ZZC4 e ZZC5.
insert into public.producao_pedidos_neo (item_id, numero_pedido, usuario, usuario_id, etapa, cadastro, atualizacao, valor, quantidade, produto, cliente, cnpj) values
  (990019401, 'ZZC1', 'ZZ CONS A', 990001941, 'PEDIDO (NEOCRM)', now(), now(), 50, 1, 'Produto Teste', 'ZZ CLIENTE UM', '99000000000191'),
  (990019402, 'ZZC2', 'ZZ CONS A', 990001941, 'BIOMETRIA (NEOCRM)', now(), now(), 30, 1, 'Produto Teste', 'ZZ CLIENTE DOIS', '99000000000272'),
  (990019403, 'ZZC3', 'ZZ CONS A', 990001941, 'PROPOSTA (NEOCRM)', now(), now(), 10, 1, 'Produto Teste', 'ZZ CLIENTE TRES', '99000000000353'),
  (990019404, 'ZZC4', 'ZZ CONS B', 990001942, 'BIOMETRIA (NEOCRM)', now(), now(), 10, 1, 'Produto Teste', 'ZZ CLIENTE QUATRO', '99000000000434'),
  (990019405, 'ZZC5', 'ZZ CONS B', 990001942, 'PROPOSTA (NEOCRM)', now(), now(), 10, 1, 'Produto Teste', 'ZZ CLIENTE CINCO', '99000000000515'),
  (990019406, 'ZZC6', 'ZZ CONS CAMP', 990001944, 'BIOMETRIA (NEOCRM)', now(), now(), 10, 1, 'Produto Teste', 'ZZ CLIENTE SEIS', '99000000000604');
insert into public.producao_etapa_historico (item_id, numero_pedido, etapa_anterior, etapa_nova, em, origem) values
  (990019401, 'ZZC1', 'BIOMETRIA (NEOCRM)', 'PEDIDO (NEOCRM)', now(), 'sync');
-- o gatilho gravou a entrada do ZZC2 com now(): a primeira entrada vira 30 h atrás e uma reentrada fica em 26 h
update public.producao_etapa_historico set em = now() - interval '30 hours' where numero_pedido = 'ZZC2' and etapa_nova = 'BIOMETRIA (NEOCRM)';
insert into public.producao_etapa_historico (item_id, numero_pedido, etapa_anterior, etapa_nova, em, origem) values
  (990019402, 'ZZC2', 'NEGOCIACAO (NEOCRM)', 'BIOMETRIA (NEOCRM)', now() - interval '26 hours', 'sync');

do $$
declare r jsonb; r2 jsonb; rf jsonb; rs jsonb; bio jsonb; ref numeric;
begin
  execute 'set local role authenticated';
  perform set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-0000-0000-00000000bc01', 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000bc01', true);
  r := public.biometria_inicio('{}');
  assert r->>'papel' = 'consultor', 'papel consultor';
  assert (r->'eu'->>'contratos')::int = 3 and (r->'eu'->>'ok')::int = 1 and (r->'eu'->>'parado')::int = 1, 'eu de A: ' || (r->'eu')::text;
  bio := (select x from jsonb_array_elements(public.biometria_conversao_mes()) x where (x->>'neo_usuario_id')::bigint = 990001941);
  assert (bio->>'contratos')::int = 3 and (bio->>'ok')::int = 1, 'mesma regra da biometria_conversao_mes: ' || coalesce(bio::text, 'null');
  assert jsonb_array_length(r->'equipe') = 0 and position('BiConB' in r::text) = 0, 'consultor não recebe colegas';
  assert jsonb_array_length(r->'curva') = 4, 'curva com 4 faixas';
  assert jsonb_array_length(r->'parados') = 1 and r->'parados'->0->>'numero_pedido' = 'ZZC2', 'parado de A';
  assert abs(extract(epoch from (now() - (r->'parados'->0->>'entrou_em')::timestamptz)) / 3600 - 26) < 0.1, 'idade pela última entrada (26 h)';
  -- consultor não escolhe o p_fora (senão [] − [B] revelaria os números do B)
  rf := public.biometria_inicio(array[990001942]::bigint[]);
  assert rf->'media' = r->'media', 'p_fora do consultor é ignorado: ' || (r->'media')::text || ' x ' || (rf->'media')::text;
  -- a média do consultor apex não inclui o consultor de campinas
  assert position('ZZC6' in r::text) = 0, 'campinas fora';
  -- curva: chance da faixa 24–72 h = dos que ainda estavam em biometria com 24 h (não saíram antes), quantos passaram
  -- (conta de referência com o papel padrão: a RLS não deixa o authenticated ler o histórico direto)
  execute 'reset role';
  select round(100.0 * count(passou) / count(*), 1) into ref from (
    select e.entrou,
           (select min(h.em) from public.producao_etapa_historico h where h.numero_pedido = e.numero_pedido and h.etapa_anterior ilike 'BIOMETRIA%' and h.em >= e.entrou) saiu,
           (select min(h.em) from public.producao_etapa_historico h where h.numero_pedido = e.numero_pedido and h.etapa_anterior ilike 'BIOMETRIA%' and h.etapa_nova ilike 'PEDIDO%' and h.em >= e.entrou) passou
      from (select numero_pedido, min(em) entrou from public.producao_etapa_historico
             where etapa_nova ilike 'BIOMETRIA%' and em >= now() - interval '90 days' and em < now() - interval '3 days' group by 1) e) x
   where saiu is null or saiu - entrou >= interval '24 hours';
  assert (r->'curva'->2->>'chance')::numeric is not distinct from ref, 'curva 24–72 h ignora quem já saiu: ' || (r->'curva'->2)::text || ' x ' || coalesce(ref::text, 'null');
  execute 'reset role';

  execute 'set local role authenticated';
  perform set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-0000-0000-00000000bc03', 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000bc03', true);
  rs := public.biometria_inicio('{}');
  assert rs->>'papel' = 'gestor' and rs->'eu' = 'null'::jsonb and jsonb_array_length(rs->'parados') = 0, 'gestor sem eu/parados';
  assert (rs->'media'->>'contratos')::int = (r->'media'->>'contratos')::int, 'supervisor apex vê a mesma média do consultor apex';
  r2 := (select x from jsonb_array_elements(rs->'equipe') x where (x->>'neo_usuario_id')::bigint = 990001941);
  assert r2->>'nome' = 'Zz BiConA' and (r2->>'mais_24h')::int = 1 and (r2->>'parado')::int = 1, 'equipe: A com 1 parado há mais de 24 h: ' || coalesce(r2::text, 'null');
  assert not exists (select 1 from jsonb_array_elements(rs->'equipe') x where (x->>'neo_usuario_id')::bigint = 990001944), 'supervisor apex não vê o consultor de campinas';
  -- gestor pode tirar gente da média (não vaza nada: ele já vê a equipe)
  rf := public.biometria_inicio(array[990001942]::bigint[]);
  assert (rs->'media'->>'contratos')::int - (rf->'media'->>'contratos')::int = 2, 'p_fora do gestor tira B da média';
  execute 'reset role';
  raise exception 'RESULTADO: ok (§197)';
end $$;
rollback;
