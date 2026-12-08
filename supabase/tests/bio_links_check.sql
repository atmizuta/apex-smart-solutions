-- Verificação de 20261208120000_bio_links.sql (§194). Rodar SÓ depois da migration, no execute_sql.
-- Termina com o erro "RESULTADO: ok (§194)" de propósito: tudo é desfeito. DADOS FICTÍCIOS.
begin;
insert into auth.users (id, instance_id, aud, role, email) values
  ('00000000-0000-0000-0000-00000000bc01', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'zz.bicons@teste.invalid'),
  ('00000000-0000-0000-0000-00000000bc02', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'zz.bioutro@teste.invalid'),
  ('00000000-0000-0000-0000-00000000bc03', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'zz.bisup@teste.invalid');
insert into public.profiles (id, nome, username, role, operacao) values
  ('00000000-0000-0000-0000-00000000bc01', 'Zz BiCons', 'zz.bicons', 'consultor', 'apex'),
  ('00000000-0000-0000-0000-00000000bc02', 'Zz BiOutro', 'zz.bioutro', 'consultor', 'apex'),
  ('00000000-0000-0000-0000-00000000bc03', 'Zz BiSup', 'zz.bisup', 'supervisor', 'apex')
on conflict (id) do update set nome = excluded.nome, username = excluded.username, role = excluded.role, operacao = excluded.operacao;

do $$
declare c1 text; c2 text; c3 text; r jsonb; n int; falhou boolean;
begin
  -- grants: anon só pode bio_abrir; ninguém lê a tabela direto; a lista não devolve o link
  if has_function_privilege('anon', 'public.bio_link_criar(text,text,text)', 'execute') then raise exception 'anon executa bio_link_criar'; end if;
  if has_function_privilege('anon', 'public.bio_links_lista()', 'execute') then raise exception 'anon executa bio_links_lista'; end if;
  if not has_function_privilege('anon', 'public.bio_abrir(text)', 'execute') then raise exception 'anon não executa bio_abrir'; end if;
  if has_table_privilege('anon', 'public.bio_links', 'select') or has_table_privilege('authenticated', 'public.bio_links', 'select') then raise exception 'tabela legível direto'; end if;
  if pg_get_function_result('public.bio_links_lista()'::regprocedure) ~ '\mlink\M' then raise exception 'lista devolve o link'; end if;

  execute 'set local role authenticated';
  perform set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-0000-0000-00000000bc01', 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000bc01', true);

  -- formato com e sem CNPJ
  c1 := public.bio_link_criar('https://biometria.exemplo.test/v/abc', '11.222.333/0001-81', 'Cliente Teste');
  if c1 !~ '^11222333-[2-9a-km-np-z]{7}$' then raise exception 'formato com CNPJ: %', c1; end if;
  c2 := public.bio_link_criar('https://biometria.exemplo.test/v/def', '', null);
  if c2 !~ '^[2-9a-km-np-z]{7}$' then raise exception 'formato sem CNPJ: %', c2; end if;

  -- reaproveita o mesmo link + CNPJ do mesmo consultor
  c3 := public.bio_link_criar('https://biometria.exemplo.test/v/abc', '11222333000181', 'Nome Novo');
  if c3 <> c1 then raise exception 'não reaproveitou: % x %', c3, c1; end if;

  -- rejeições
  falhou := false; begin perform public.bio_link_criar('http://biometria.exemplo.test/v/x', null, null); exception when others then falhou := true; end;
  if not falhou then raise exception 'aceitou link sem https'; end if;
  falhou := false; begin perform public.bio_link_criar('https://biometria.exemplo.test/v/x', '11222333000180', null); exception when others then falhou := true; end;
  if not falhou then raise exception 'aceitou CNPJ com DV errado'; end if;

  -- abrir: ok (maiúsculas também), conta aberturas
  r := public.bio_abrir(upper(c1));
  if r->>'status' <> 'ok' or r->>'link' <> 'https://biometria.exemplo.test/v/abc' then raise exception 'abrir ok: %', r; end if;
  perform public.bio_abrir(c1);

  -- lista do dono: vê c1 com 2 aberturas e o nome novo
  select l.aberturas into n from public.bio_links_lista() l where l.codigo = c1 and l.nome_cliente = 'Nome Novo';
  if n is distinct from 2 then raise exception 'lista/aberturas: %', n; end if;

  -- outro consultor não vê; supervisor vê
  perform set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-0000-0000-00000000bc02', 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000bc02', true);
  select count(*) into n from public.bio_links_lista() l where l.codigo in (c1, c2);
  if n <> 0 then raise exception 'outro consultor vê %', n; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-0000-0000-00000000bc03', 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000bc03', true);
  select count(*) into n from public.bio_links_lista() l where l.codigo in (c1, c2) and l.consultor = 'Zz BiCons';
  if n <> 2 then raise exception 'supervisor vê %', n; end if;

  -- anon: abre, mas não cria
  execute 'set local role anon';
  perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
  perform set_config('request.jwt.claim.sub', '', true);
  falhou := false; begin perform public.bio_link_criar('https://biometria.exemplo.test/v/z', null, null); exception when others then falhou := true; end;
  if not falhou then raise exception 'anon criou link'; end if;
  if public.bio_abrir('zzzzzzz')->>'status' <> 'nao_encontrado' then raise exception 'código inexistente'; end if;
  if public.bio_abrir('abrir.html')->>'status' <> 'nao_encontrado' then raise exception 'formato inválido'; end if;
  if public.bio_abrir('../../etc')->>'status' <> 'nao_encontrado' then raise exception 'formato estranho'; end if;

  -- expirado
  execute 'reset role';
  update public.bio_links set expira_em = now() - interval '1 minute' where codigo = c2;
  if public.bio_abrir(c2)->>'status' <> 'expirado' then raise exception 'expirado'; end if;
  if (select b.aberturas from public.bio_links b where b.codigo = c2) <> 0 then raise exception 'expirado contou abertura'; end if;

  raise exception 'RESULTADO: ok (§194)';
end $$;
rollback;
