-- Verificação de 20261211120000_bio_abrir_cnpj.sql (§203). Rodar no execute_sql.
-- Termina com o erro "RESULTADO: ok (§203)" de propósito: tudo é desfeito. DADOS FICTÍCIOS.
begin;
insert into auth.users (id, instance_id, aud, role, email) values
  ('00000000-0000-0000-0000-00000000bd01', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'zz.bicnpj@teste.invalid'),
  ('00000000-0000-0000-0000-00000000bd02', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'zz.bicnpj2@teste.invalid');
insert into public.profiles (id, nome, username, role, operacao) values
  ('00000000-0000-0000-0000-00000000bd01', 'Zz BiCnpj', 'zz.bicnpj', 'consultor', 'apex'),
  ('00000000-0000-0000-0000-00000000bd02', 'Zz BiCnpj2', 'zz.bicnpj2', 'consultor', 'apex')
on conflict (id) do update set nome = excluded.nome, username = excluded.username, role = excluded.role, operacao = excluded.operacao;

do $$
declare c1 text; c2 text; r jsonb; n int;
begin
  if not has_function_privilege('anon', 'public.bio_abrir(text)', 'execute') then raise exception 'anon não executa bio_abrir'; end if;

  execute 'set local role authenticated';
  perform set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-0000-0000-00000000bd01', 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000bd01', true);
  c1 := public.bio_link_criar('https://biometria.exemplo.test/v/primeiro', '11.222.333/0001-81', 'Cliente Teste');
  execute 'reset role';
  -- o segundo consultor manda um link mais novo para o mesmo CNPJ
  update public.bio_links set criado_em = now() - interval '1 hour' where codigo = c1;
  execute 'set local role authenticated';
  perform set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-0000-0000-00000000bd02', 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000bd02', true);
  c2 := public.bio_link_criar('https://biometria.exemplo.test/v/segundo', '11222333000181', 'Cliente Teste');
  execute 'reset role';

  execute 'set local role anon';
  r := public.bio_abrir('11222333000181');
  if r->>'status' <> 'ok' or r->>'link' <> 'https://biometria.exemplo.test/v/segundo' then raise exception 'CNPJ abre o mais recente: %', r; end if;
  r := public.bio_abrir(' 11222333000181 ');
  if r->>'status' <> 'ok' then raise exception 'CNPJ com espaços: %', r; end if;
  r := public.bio_abrir(c1);
  if r->>'status' <> 'ok' or r->>'link' <> 'https://biometria.exemplo.test/v/primeiro' then raise exception 'código antigo segue: %', r; end if;
  r := public.bio_abrir('99888777000166');
  if r->>'status' <> 'nao_encontrado' then raise exception 'CNPJ sem link: %', r; end if;
  r := public.bio_abrir('1122233300018');
  if r->>'status' <> 'nao_encontrado' then raise exception '13 dígitos: %', r; end if;
  execute 'reset role';

  select aberturas into n from public.bio_links where codigo = c2;
  if n <> 2 then raise exception 'aberturas pelo CNPJ contam no link mais recente: %', n; end if;

  -- o mais novo vence: cai para o anterior ainda válido
  update public.bio_links set expira_em = now() - interval '1 minute' where codigo = c2;
  execute 'set local role anon';
  r := public.bio_abrir('11222333000181');
  if r->>'link' <> 'https://biometria.exemplo.test/v/primeiro' then raise exception 'vencido o mais novo, abre o anterior válido: %', r; end if;
  execute 'reset role';
  -- todos vencidos
  update public.bio_links set expira_em = now() - interval '1 minute' where codigo = c1;
  execute 'set local role anon';
  r := public.bio_abrir('11222333000181');
  if r->>'status' <> 'expirado' then raise exception 'todos vencidos = expirado: %', r; end if;
  execute 'reset role';
  raise exception 'RESULTADO: ok (§203)';
end $$;
rollback;
