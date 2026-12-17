-- Conferência das §219/§221 (chamados internos). Roda numa transação e termina com exceção "RESULTADO ok", que DESFAZ tudo
-- (não sobra dado de teste). Dados ZZ fictícios. Usa o Anderson (atendimento geral), um consultor de vendas e um supervisor.
do $$
declare v_and uuid; v_con uuid; v_sup uuid; v_tc int; v_dv int; v_id bigint; v_j jsonb; v_ok int := 0; v_eq text;
begin
  select id into v_and from public.profiles where nome = 'Anderson' and role = 'admin';
  select id into v_con from public.profiles where role = 'consultor' and coalesce(equipe, '') <> 'renovacao' and id <> v_and limit 1;
  select id into v_sup from public.profiles where role = 'supervisor' limit 1;
  select id into v_tc from public.chamado_tipos where nome = 'Troca de chip';
  select id into v_dv from public.chamado_tipos where nome = 'Dúvida / informação';
  if (select destino from public.chamado_tipos where id = v_tc) = 'posvenda' then v_ok := v_ok + 1; else raise exception 'troca de chip devia ir para pos-venda'; end if;
  -- consultor de vendas
  perform set_config('request.jwt.claims', json_build_object('sub', v_con, 'role', 'authenticated')::text, true);
  v_j := public.ch_config();
  if v_j->>'minha_equipe' = 'vendas' and v_j->'atendo' = '["vendas"]'::jsonb and not (v_j->>'gerir_tipos')::boolean then v_ok := v_ok + 1; else raise exception 'config consultor %', v_j; end if;
  begin perform public.ch_abrir(v_tc, '{"razao_social":"ZZ TESTE LTDA","cnpj":"11.222.333/0001-00","cep":"01310100","logradouro":"Av Zz","numero":"1000","cidade":"São Paulo","uf":"SP","linha":"11999990000"}', null);
    raise exception 'devia recusar cnpj'; exception when sqlstate '22023' then v_ok := v_ok + 1; end;
  v_id := public.ch_abrir(v_tc, '{"razao_social":"ZZ TESTE LTDA","cnpj":"11.222.333/0001-81","cep":"01310-100","logradouro":"Av Zz","numero":"1000","cidade":"São Paulo","uf":"sp","linha":"(11) 99999-0000"}', null);
  update public.chamados set lido_solicitante_em = now() - interval '1 min' where id = v_id;   -- now() é fixo na transação: simula o tempo
  if (select origem || '>' || destino from public.chamados where id = v_id) = 'vendas>posvenda' then v_ok := v_ok + 1; else raise exception 'origem/destino'; end if;
  if (select dados->>'linha' from public.chamados where id = v_id) = '11999990000' and (select dados->>'uf' from public.chamados where id = v_id) = 'SP' then v_ok := v_ok + 1; else raise exception 'normalizacao'; end if;
  begin perform public.ch_abrir(v_tc, '{"razao_social":"ZZ TESTE LTDA","cnpj":"11222333000181","cep":"01310100","logradouro":"Av Zz","numero":"1","cidade":"SP","uf":"SP","linha":"11999990000"}', null);
    raise exception 'devia recusar duplicado'; exception when sqlstate '23505' then v_ok := v_ok + 1; end;
  begin perform public.ch_abrir(v_dv, '{}', '  '); raise exception 'devia exigir descricao'; exception when sqlstate '22023' then v_ok := v_ok + 1; end;
  if jsonb_array_length(public.ch_lista('meus')) = 1 and jsonb_array_length(public.ch_lista('atender')) = 0 then v_ok := v_ok + 1; else raise exception 'lista consultor'; end if;
  begin perform public.ch_responder(v_id, null, 'resolvido'); raise exception 'consultor nao resolve'; exception when sqlstate '42501' then v_ok := v_ok + 1; end;
  begin perform public.ch_tipo_salvar('{"nome":"ZZ tipo","destino":"bko"}'); raise exception 'consultor nao cria tipo'; exception when sqlstate '42501' then v_ok := v_ok + 1; end;
  begin perform public.ch_equipe_salvar('{"nome":"ZZ equipe"}'); raise exception 'consultor nao cria equipe'; exception when sqlstate '42501' then v_ok := v_ok + 1; end;
  -- supervisor: equipe Supervisão, não vê o chamado do pós-venda
  perform set_config('request.jwt.claims', json_build_object('sub', v_sup, 'role', 'authenticated')::text, true);
  if public.ch_config()->>'minha_equipe' = 'supervisao' and jsonb_array_length(public.ch_lista('atender')) = 0 then v_ok := v_ok + 1; else raise exception 'supervisor'; end if;
  begin perform public.ch_detalhe(v_id); raise exception 'supervisor viu pos-venda'; exception when sqlstate '42501' then v_ok := v_ok + 1; end;
  -- Anderson: atendimento geral (todas as equipes)
  perform set_config('request.jwt.claims', json_build_object('sub', v_and, 'role', 'authenticated')::text, true);
  if public.ch_config()->'atendo' @> '["posvenda","bko","vendas"]'::jsonb and (public.ch_contagem()->>'atender')::int >= 1 then v_ok := v_ok + 1; else raise exception 'geral'; end if;
  v_j := public.ch_detalhe(v_id); if (v_j->>'atendo')::boolean and jsonb_array_length(v_j->'mensagens') = 1 then v_ok := v_ok + 1; else raise exception 'detalhe %', v_j; end if;
  perform public.ch_responder(v_id, 'Troca feita, chip enviado.', null);
  if (select status from public.chamados where id = v_id) = 'andamento' then v_ok := v_ok + 1; else raise exception 'andamento'; end if;
  perform public.ch_responder(v_id, null, 'resolvido');
  if (select status from public.chamados where id = v_id) = 'resolvido' and (select count(*) from public.chamado_mensagens where chamado_id = v_id) = 3 then v_ok := v_ok + 1; else raise exception 'resolvido'; end if;
  begin perform public.ch_tipo_salvar('{"nome":"ZZ sem destino"}'); raise exception 'tipo sem destino'; exception when sqlstate '22023' then v_ok := v_ok + 1; end;
  v_eq := public.ch_equipe_salvar('{"nome":"ZZ Financeiro Ação"}');
  if v_eq = 'zzfinanceiroacao' then v_ok := v_ok + 1; else raise exception 'codigo equipe %', v_eq; end if;
  if public.ch_tipo_salvar(jsonb_build_object('nome', 'ZZ Reset de linha', 'destino', v_eq, 'campos', '["linha"]'::jsonb)) is not null then v_ok := v_ok + 1; end if;
  begin perform public.ch_equipe_salvar('{"codigo":"vendas","nome":"Vendas","ativo":false}'); raise exception 'desativou vendas'; exception when sqlstate '22023' then v_ok := v_ok + 1; end;
  perform public.ch_equipe_salvar(jsonb_build_object('codigo', v_eq, 'nome', 'ZZ Financeiro Ação', 'ativo', false));
  perform set_config('request.jwt.claims', json_build_object('sub', v_con, 'role', 'authenticated')::text, true);
  if not exists (select 1 from jsonb_array_elements(public.ch_config()->'tipos') t where t->>'nome' = 'ZZ Reset de linha') then v_ok := v_ok + 1; else raise exception 'tipo de equipe inativa aparece'; end if;
  if (public.ch_contagem()->>'meus')::int = 1 and (public.ch_lista('meus')->0->>'nao_lido')::boolean then v_ok := v_ok + 1; else raise exception 'contagem meus'; end if;
  begin perform public.ch_responder(v_id, 'mais uma', null); raise exception 'encerrado'; exception when sqlstate '22023' then v_ok := v_ok + 1; end;
  perform public.ch_responder(v_id, 'Não chegou', 'aberto');
  if (select status from public.chamados where id = v_id) = 'aberto' then v_ok := v_ok + 1; else raise exception 'reabrir'; end if;
  raise exception 'RESULTADO ok: % verificações (§219/§221, transação desfeita)', v_ok;
end $$;
