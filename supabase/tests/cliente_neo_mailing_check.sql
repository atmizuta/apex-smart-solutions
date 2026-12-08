-- Verificação de 20261207120000_cliente_neo_mailing.sql (§181 parte C, item 1). Rodar SÓ depois da migration.
-- Termina com o erro "RESULTADO: ok (§181 mailing)" de propósito: tudo é desfeito. DADOS FICTÍCIOS.
begin;
insert into auth.users (id, instance_id, aud, role, email) values
  ('00000000-0000-0000-0000-00000000ef11', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'zz.cmsup@teste.invalid'),
  ('00000000-0000-0000-0000-00000000ef13', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'zz.cmcons@teste.invalid');
insert into public.profiles (id, nome, username, role, operacao) values
  ('00000000-0000-0000-0000-00000000ef11', 'Zz CmSup', 'zz.cmsup', 'supervisor', 'apex'),
  ('00000000-0000-0000-0000-00000000ef13', 'Zz CmCons', 'zz.cmcons', 'consultor', 'apex')
on conflict (id) do update set nome = excluded.nome, username = excluded.username, role = excluded.role, operacao = excluded.operacao;
insert into public.consultor_neo (profile_id, neo_usuario_id) values ('00000000-0000-0000-0000-00000000ef13', 990000011)
on conflict (profile_id) do update set neo_usuario_id = excluded.neo_usuario_id;
-- sem delete (o conector pede confirmação para comando destrutivo): os asserts olham só os CNPJs fictícios
insert into public.cliente_neo (cnpj, situacao, nome, cidade, uf, responsaveis, consultado_em) values
  ('99000000000159', 'cliente', 'Zz Com Tel', 'Zz Cidade', 'SP',
   '[{"estrutura_usuario_id":990000011,"nome":"Zz Nome NEO","ativo":true},{"estrutura_usuario_id":990000012,"nome":"Zz Inativo","ativo":false}]', now()),
  ('99000000000230', 'cliente', 'Zz Sem Tel', 'Zz Cidade', 'SP', '[]', now()),
  ('99000000000310', 'nao_encontrado', null, null, null, '[]', now());
insert into public.cliente_neo_telefone (cnpj, telefone, origem, tipo, nome) values
  ('99000000000159', '1130000097', 'pessoa', 'telefone2', 'Zz Pessoa'),
  ('99000000000159', '11900000098', 'contato', 'Celular', null);
insert into public.producao_pedidos_neo (item_id, numero_pedido, etapa, cadastro, cnpj) values
  (990000000001, 'ZZ1', 'CONCLUIDO (NEOCRM)', '2026-07-01 10:00-03', '99.000.000/0001-59'),
  (990000000002, 'ZZ2', 'VENDA PERDIDA (NEOCRM)', '2026-11-02 10:00-03', '99000000000159');

do $$
declare j jsonb;
begin
  execute 'set local role authenticated';
  perform set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-0000-0000-00000000ef13', 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000ef13', true);
  begin perform public.cliente_neo_mailing(); assert false, 'consultor não baixa o mailing';
  exception when assert_failure then raise; when others then null; end;

  perform set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-0000-0000-00000000ef11', 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000ef11', true);
  j := (select coalesce(jsonb_agg(x), '[]') from jsonb_array_elements(public.cliente_neo_mailing()) x where x->>'cnpj' like '990000000%');
  assert jsonb_array_length(j) = 1, 'só cliente com telefone: ' || j::text;
  assert j->0->>'cnpj' = '99000000000159' and j->0->>'nome' = 'Zz Com Tel' and j->0->>'uf' = 'SP', 'dados básicos';
  assert j->0->>'donos' = 'Zz CmCons', 'dono ativo com o nome do painel; inativo fora: ' || coalesce(j->0->>'donos', 'null');
  assert j->0->>'etapa' = 'VENDA PERDIDA (NEOCRM)', 'último pedido (CNPJ com e sem máscara)';
  assert jsonb_array_length(j->0->'telefones') = 2 and j->0->'telefones'->0->>'telefone' = '11900000098', 'contato antes de pessoa';
  execute 'reset role';
end $$;
do $$ begin raise exception 'RESULTADO: ok (§181 mailing)'; end $$;
