-- §237: conferência da migration 20261222150000 (agente v27). Rodar no execute_sql depois da migration.
-- Termina com exceção de propósito: tudo é desfeito. DADOS FICTÍCIOS (DDD 00).
do $$
declare c uuid; h timestamptz; r record;
begin
  insert into public.wa_conversas (telefone, estado, primeiro_wamid) values ('550000000088', 'pronto', 'zzv27') returning id into c;
  -- 1. pedir humano guarda a hora e o estado de antes; pedido repetido sem resposta mantém a hora
  perform public.wa_salvar(c, null, null, 'precisa_humano', 'zz');
  update public.wa_conversas set humano_em = now() - interval '2 hours' where id = c returning humano_em into h;
  perform public.wa_salvar(c, null, null, 'precisa_humano', 'zz2');
  select * into r from public.wa_conversas where id = c;
  if r.humano_antes <> 'pronto' or r.humano_em <> h then raise exception 'FALHOU 1: % %', r.humano_antes, r.humano_em; end if;
  -- 2. o consultor respondeu: o painel volta a mostrar "pronto", o estado gravado não muda
  if public.wa_estado_visto(r.estado, r.humano_antes, r.humano_em, r.ultimo_consultor_em) <> 'precisa_humano' then raise exception 'FALHOU 2'; end if;
  update public.wa_conversas set ultimo_consultor_em = now() - interval '1 hour' where id = c returning * into r;
  if r.estado <> 'precisa_humano' or public.wa_estado_visto(r.estado, r.humano_antes, r.humano_em, r.ultimo_consultor_em) <> 'pronto' then raise exception 'FALHOU 2b'; end if;
  -- 3. pediu de novo depois da resposta: volta para a fila com hora nova
  perform public.wa_salvar(c, null, null, 'precisa_humano', 'zz3');
  select * into r from public.wa_conversas where id = c;
  if r.humano_em <> now() or public.wa_estado_visto(r.estado, r.humano_antes, r.humano_em, r.ultimo_consultor_em) <> 'precisa_humano' then raise exception 'FALHOU 3'; end if;
  raise exception 'OK: 1, 2 e 3 (tudo desfeito)';
end $$;
