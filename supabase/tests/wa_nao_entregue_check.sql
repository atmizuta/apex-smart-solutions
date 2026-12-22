-- §239: conferência da migration 20261222170000 (mensagem não entregue). Rodar no execute_sql depois da migration.
-- Termina com exceção de propósito: tudo é desfeito. DADOS FICTÍCIOS (DDD 00).
do $$
declare c uuid; v jsonb; n int;
begin
  insert into public.wa_conversas (telefone, estado, primeiro_wamid) values ('550000000089', 'em_andamento', 'zz239') returning id into c;
  insert into public.wa_mensagens (wamid, conversa_id, autor, formato, texto, em) values
    ('zz239-ag', c, 'agente', 'texto', 'oi', now()), ('zz239-cli', c, 'cliente', 'texto', 'oi', now() - interval '1 minute');
  -- 1. marca só a mensagem nossa que falhou; a do cliente e a desconhecida não contam
  n := public.wa_falha_envio('[{"wamid":"zz239-ag","erro":"131042"},{"wamid":"zz239-cli","erro":"1"},{"wamid":"zz239-nada","erro":"1"}]');   -- separado do if: no mesmo comando, a leitura não veria a mudança
  if n <> 1 or (select falha from public.wa_mensagens where wamid = 'zz239-ag') is distinct from '131042'
     or (select falha from public.wa_mensagens where wamid = 'zz239-cli') is not null then raise exception 'FALHOU 1: %', n; end if;
  -- 2. avisa o gestor; lista vazia ou nula não faz nada
  select valor::jsonb -> 'wa_nao_entregue' into v from public.config where chave = 'leads_distribuicao_aviso';
  if v ->> 'erro' is distinct from '131042' or public.wa_falha_envio('[]') <> 0 or public.wa_falha_envio(null) <> 0 then raise exception 'FALHOU 2'; end if;
  -- 3. o painel recebe a falha (lê como admin)
  perform set_config('request.jwt.claims', json_build_object('sub', (select id from public.profiles where role = 'admin' limit 1), 'role', 'authenticated')::text, true);
  if public.wa_painel_mensagens(c) #>> '{mensagens,1,falha}' is distinct from '131042' then raise exception 'FALHOU 3'; end if;
  if (select x ->> 'ultima_falha' from jsonb_array_elements(public.wa_painel_conversas(1000)) x where x ->> 'id' = c::text) is distinct from '131042' then raise exception 'FALHOU 3b'; end if;
  raise exception 'OK: 1, 2 e 3 (tudo desfeito)';
end $$;
