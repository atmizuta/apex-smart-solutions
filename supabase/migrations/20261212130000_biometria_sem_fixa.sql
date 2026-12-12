-- §207 — Conversão da biometria: pedidos de FIXA não entram na conta (a fixa não faz biometria).
-- "Fixa" = grupos BANDA LARGA*, SVA FIXA, NET - TV e PABX. Itens de fixa saem do cálculo; pedido SÓ de fixa deixa de
-- contar como contrato; pedido misto (móvel + fixa) continua contando pelos itens móveis.
-- Vale para: dashboard "Conversão da biometria" (biometria_conversao_mes), Pontuação do vendedor (pontuacao_mes_todos)
-- e a biometria na tela inicial (biometria_inicio). Idempotente. Sem dado de cliente.

create or replace function public.neo_grupo_fixa(p_grupo text) returns boolean
language sql immutable as $$
  select coalesce(p_grupo ilike 'BANDA LARGA%' or p_grupo = 'SVA FIXA' or p_grupo ilike 'NET - TV%' or p_grupo ilike 'PABX%', false)
$$;
grant execute on function public.neo_grupo_fixa(text) to authenticated, anon, service_role;

do $mig$
declare d text; novo text; alvo text; trecho text; pos text; n int;
begin
  for alvo, trecho, pos in
    select * from (values
      ('biometria_conversao_mes', 'where (case when v_atu then p.atualizacao else p.cadastro end) >= v_pa', 'where not public.neo_grupo_fixa(p.grupo) and (case when v_atu then p.atualizacao else p.cadastro end) >= v_pa'),
      ('pontuacao_mes_todos',     'where p.cadastro >= v_a and p.cadastro < v_b and p.usuario_id in (select neo_usuario_id from u)', 'where not public.neo_grupo_fixa(p.grupo) and p.cadastro >= v_a and p.cadastro < v_b and p.usuario_id in (select neo_usuario_id from u)'),
      ('biometria_inicio',        'where p.cadastro >= v_a and p.cadastro < v_b', 'where not public.neo_grupo_fixa(p.grupo) and p.cadastro >= v_a and p.cadastro < v_b')
    ) t(a, b, c)
  loop
    select pg_get_functiondef(p.oid) into d from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
     where ns.nspname = 'public' and p.proname = alvo;
    if d is null then raise exception '% nao encontrada', alvo; end if;
    if d like '%neo_grupo_fixa%' then continue; end if;
    n := (length(d) - length(replace(d, trecho, ''))) / length(trecho);
    if n <> 1 then raise exception '%: trecho encontrado % vezes (esperado 1)', alvo, n; end if;
    execute replace(d, trecho, pos);
  end loop;
end
$mig$;
