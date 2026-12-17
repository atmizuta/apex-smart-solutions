-- Verificação de 20261217120000_validacao_wa.sql (§220). Rodar no execute_sql.
-- Termina com o erro "RESULTADO: ok (§220)" de propósito: tudo é desfeito. DADOS FICTÍCIOS.
begin;
update public.config set valor = '{"modo":"ligado","numeros_ensaio":[],"inicio":"' || (now() - interval '1 hour')::text || '"}' where chave = 'validacao_wa';
insert into public.producao_pedidos_neo (item_id, numero_pedido, cnpj, cliente, usuario) values
  (-218001, 'ZZ218A', '11.222.333/0001-81', 'PADARIA ZZ TESTE LTDA', 'ZZ USUARIO'),
  (-218002, 'ZZ218B', '11222333000262', 'ZZ SEM FONE LTDA', 'ZZ USUARIO'),
  (-218003, 'ZZ218C', '11222333000343', 'ZZ ANTIGO LTDA', 'ZZ USUARIO'),
  (-218004, 'ZZ218D', '11222333000181', 'ZZ LINK LONGO LTDA', 'ZZ USUARIO');
insert into public.discador_chamadas (id, gerada_em, status, cnpj, telefone) values
  (-218001, now(), 'zz', '11222333000181', '1133334444'),        -- fixo: ignorado
  (-218002, now() - interval '1 day', 'zz', '11222333000181', 'p:+55 (11) 90000-0218');
insert into public.pedido_anotacoes (numero_pedido, atualizado_em_neo, texto, tipo) values
  ('ZZ218A', now() - interval '10 minutes', 'Link: https://lvs.serasa.com.br/zzteste1 ok', 'livre'),
  ('ZZ218A', now() - interval '9 minutes',  'de novo https://lvs.serasa.com.br/zzteste1', 'livre'),   -- mesmo link
  ('ZZ218B', now() - interval '5 minutes',  'https://link.brsafe.com.br/zzteste2', 'livre'),
  ('ZZ218C', now() - interval '2 hours',    'https://lvs.serasa.com.br/zzteste3', 'livre');           -- antes do início

do $$
declare j jsonb; n bigint; e record;
  -- produção tem links reais na mesma janela: o teste olha só os CNPJs fictícios (11222333…)
begin
  if public.validacao_celular('p:+55 (11) 90000-0218') is distinct from '5511900000218' then raise exception 'celular com p:+55'; end if;
  if public.validacao_celular('011900000218') is distinct from '5511900000218' then raise exception 'celular com 0'; end if;
  if public.validacao_celular('1133334444') is not null then raise exception 'fixo virou celular'; end if;
  if public.validacao_celular('551133334444') is not null then raise exception 'fixo com 55 virou celular'; end if;
  if has_function_privilege('authenticated', 'public.validacao_pendentes()', 'execute') then raise exception 'authenticated executa a fila'; end if;

  j := (select coalesce(jsonb_agg(x), '[]') from jsonb_array_elements(public.validacao_pendentes()) x where x ->> 'cnpj' like '11222333%');
  if jsonb_array_length(j) <> 1 then raise exception 'esperava 1 na fila, veio %', j; end if;
  if j -> 0 ->> 'telefone' <> '5511900000218' or j -> 0 ->> 'cnpj' <> '11222333000181' then raise exception 'destino errado: %', j; end if;
  if j -> 0 ->> 'empresa' <> 'Padaria Zz Teste Ltda' then raise exception 'empresa: %', j -> 0 ->> 'empresa'; end if;
  select count(*) into n from public.validacao_envios where numero_pedido = 'ZZ218A'; if n <> 1 then raise exception 'mesmo link gerou % envios', n; end if;
  select status into e from public.validacao_envios where numero_pedido = 'ZZ218B'; if e.status <> 'sem_telefone' then raise exception 'sem fone: %', e.status; end if;
  if exists (select 1 from public.validacao_envios where numero_pedido = 'ZZ218C') then raise exception 'pegou link de antes do início'; end if;
  if (public.bio_abrir('11222333000181') ->> 'link') <> 'https://lvs.serasa.com.br/zzteste1' then raise exception 'bio_abrir não abre o link automático'; end if;
  if exists (select 1 from jsonb_array_elements(public.validacao_pendentes()) x where x ->> 'cnpj' like '11222333%') then raise exception 'reentregou o que está enviando'; end if;

  -- teto de 3 por pedido
  insert into public.pedido_anotacoes (numero_pedido, atualizado_em_neo, texto, tipo) values
    ('ZZ218A', now(), 'https://lvs.serasa.com.br/zzteste4', 'livre'), ('ZZ218A', now(), 'https://lvs.serasa.com.br/zzteste5', 'livre'),
    ('ZZ218A', now(), 'https://lvs.serasa.com.br/zzteste6', 'livre');
  perform public.validacao_pendentes();
  select count(*) into n from public.validacao_envios where numero_pedido = 'ZZ218A'; if n <> 3 then raise exception 'teto: % envios', n; end if;

  -- desligado não faz nada
  update public.config set valor = '{"modo":"desligado"}' where chave = 'validacao_wa';
  insert into public.pedido_anotacoes (numero_pedido, atualizado_em_neo, texto, tipo) values ('ZZ218B', now(), 'https://lvs.serasa.com.br/zzteste7', 'livre');
  if jsonb_array_length(public.validacao_pendentes()) <> 0 or exists (select 1 from public.validacao_envios where link like '%zzteste7') then raise exception 'desligado enviou'; end if;

  -- ensaio: marca como ensaio (ZZ218B não tem fone → sem_telefone, não entra na fila)
  update public.config set valor = '{"modo":"ensaio","numeros_ensaio":["11900000999"],"inicio":"' || (now() - interval '1 hour')::text || '"}' where chave = 'validacao_wa';
  j := (select coalesce(jsonb_agg(x), '[]') from jsonb_array_elements(public.validacao_pendentes()) x where x ->> 'cnpj' like '11222333%');
  if jsonb_array_length(j) <> 0 then raise exception 'ensaio: esperava fila vazia: %', j; end if;
  if not exists (select 1 from public.validacao_envios where link like '%zzteste7' and ensaio) then raise exception 'ensaio não marcou'; end if;

  -- link com pontuação no fim chega limpo; uma anotação que quebra (link > 2000) não trava a fila
  update public.config set valor = '{"modo":"ligado","numeros_ensaio":[],"inicio":"' || (now() - interval '1 hour')::text || '"}' where chave = 'validacao_wa';
  insert into public.pedido_anotacoes (numero_pedido, atualizado_em_neo, texto, tipo) values
    ('ZZ218D', now(), 'https://lvs.serasa.com.br/' || repeat('z', 2100), 'livre'),
    ('ZZ218B', now(), 'segue o link https://lvs.serasa.com.br/zzteste8.', 'livre');
  perform public.validacao_pendentes();
  if not exists (select 1 from public.validacao_envios where numero_pedido = 'ZZ218B' and link = 'https://lvs.serasa.com.br/zzteste8') then raise exception 'pontuação final não saiu do link'; end if;
  if not exists (select 1 from public.validacao_envios where numero_pedido = 'ZZ218D' and status = 'falhou' and erro like 'registro:%') then raise exception 'anotação ruim não virou falhou'; end if;

  -- resultado do envio, status fora de ordem, resposta com número sem o 9
  select id into n from public.validacao_envios where link = 'https://lvs.serasa.com.br/zzteste1';
  perform public.validacao_marcar(n, 'wamid.zz218', null);
  if (select status from public.validacao_envios where id = n) <> 'enviado' then raise exception 'marcar enviado'; end if;
  perform public.validacao_status('[{"wamid":"wamid.zz218","status":"read","em":"2026-12-17T15:00:00Z"}]');
  perform public.validacao_status('[{"wamid":"wamid.zz218","status":"delivered","em":"2026-12-17T14:59:00Z"}]');
  select * into e from public.validacao_envios where id = n;
  if e.status <> 'lido' or e.lido_em is null or e.entregue_em is null then raise exception 'status fora de ordem: %', e.status; end if;
  if not public.validacao_resposta('551100000218', 'não abriu', now()) then raise exception 'resposta não casou'; end if;   -- wa_id antigo sem o 9
  if (select resposta from public.validacao_envios where id = n) <> 'não abriu' then raise exception 'resposta não gravou'; end if;
  select id into n from public.validacao_envios where link = 'https://lvs.serasa.com.br/zzteste4';
  update public.validacao_envios set status = 'enviando' where id = n;
  perform public.validacao_marcar(n, null, '131026');
  if (select status || erro from public.validacao_envios where id = n) <> 'falhou131026' then raise exception 'marcar falhou'; end if;
  if has_function_privilege('authenticated', 'public.validacao_status(jsonb)', 'execute') then raise exception 'authenticated grava status'; end if;
  if not has_function_privilege('authenticated', 'public.validacao_wa_status(text[])', 'execute') then raise exception 'painel sem leitura'; end if;
  if has_function_privilege('anon', 'public.validacao_wa_status(text[])', 'execute') then raise exception 'anon lê o painel'; end if;

  raise exception 'RESULTADO: ok (§220)';
end $$;
rollback;
