-- §207 (revisão) — Conversão da biometria: o denominador passa a ser SÓ os pedidos que chegaram à biometria de fato
-- (algum item do pedido entrou ou saiu da etapa BIOMETRIA, ou está nela agora). Pedido que nunca passou por lá
-- (venda perdida antes, proposta parada, crédito, território, fixa…) não conta como contrato nem como não convertido.
-- Numerador continua: BIOMETRIA direto para PEDIDO. Mantém o filtro de fixa da migration anterior.
-- Vale para biometria_conversao_mes, pontuacao_mes_todos (só o denominador da biometria: portabilidade, linha nova,
-- venda bruta e banda larga não mudam) e biometria_inicio. Idempotente. Sem dado de cliente.
do $mig$
declare d text; alvo text; trecho text; pos text; n int;
begin
  for alvo in select unnest(array['biometria_conversao_mes', 'pontuacao_mes_todos', 'biometria_inicio']) loop
    select pg_get_functiondef(p.oid) into d from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
     where ns.nspname = 'public' and p.proname = alvo;
    if d is null then raise exception '% nao encontrada', alvo; end if;
    if d like '%nabio%' then continue; end if;
    for trecho, pos in
      select t.b, t.c from (values
        -- biometria_conversao_mes
        ('biometria_conversao_mes', $a$), perd as ($a$, $b$), bioset as (select distinct item_id from public.producao_etapa_historico where etapa_nova ilike 'BIOMETRIA%' or etapa_anterior ilike 'BIOMETRIA%'), perd as ($b$),
        ('biometria_conversao_mes', $a$bool_or(p.etapa ilike 'BIOMETRIA%') parado$a$, $b$bool_or(p.etapa ilike 'BIOMETRIA%') parado, bool_or(p.item_id in (select item_id from bioset) or p.etapa ilike 'BIOMETRIA%') nabio$b$),
        ('biometria_conversao_mes', $a$count(*) filter (where per = 'a') contratos$a$, $b$count(*) filter (where per = 'a' and nabio) contratos$b$),
        ('biometria_conversao_mes', $a$count(*) filter (where per = 'p') contratos_ant$a$, $b$count(*) filter (where per = 'p' and nabio) contratos_ant$b$),
        -- pontuacao_mes_todos
        ('pontuacao_mes_todos', $a$), cad as ($a$, $b$), bioset as (select distinct item_id from public.producao_etapa_historico where etapa_nova ilike 'BIOMETRIA%' or etapa_anterior ilike 'BIOMETRIA%'), cad as ($b$),
        ('pontuacao_mes_todos', $a$bool_or(p.grupo = 'VOZ - Novo') novo$a$, $b$bool_or(p.grupo = 'VOZ - Novo') novo, bool_or(p.item_id in (select item_id from bioset) or p.etapa ilike 'BIOMETRIA%') nabio$b$),
        ('pontuacao_mes_todos', $a$count(*) contratos, count(*) filter (where bio) bio,$a$, $b$count(*) filter (where nabio) contratos, count(*) cad_total, count(*) filter (where bio) bio,$b$),
        ('pontuacao_mes_todos', $a$coalesce(g.contratos, 0) > 0 or$a$, $b$coalesce(g.cad_total, 0) > 0 or$b$),
        -- biometria_inicio
        ('biometria_inicio', $a$), perdx as ($a$, $b$), bioset as (select distinct item_id from public.producao_etapa_historico where etapa_nova ilike 'BIOMETRIA%' or etapa_anterior ilike 'BIOMETRIA%'), perdx as ($b$),
        ('biometria_inicio', $a$bool_or(p.etapa ilike 'BIOMETRIA%') parado$a$, $b$bool_or(p.etapa ilike 'BIOMETRIA%') parado, bool_or(p.item_id in (select item_id from bioset) or p.etapa ilike 'BIOMETRIA%') nabio$b$),
        ('biometria_inicio', $a$count(*) contratos, count(*) filter (where ok) ok$a$, $b$count(*) filter (where nabio) contratos, count(*) filter (where ok) ok$b$)
      ) t(a, b, c) where t.a = alvo
    loop
      n := (length(d) - length(replace(d, trecho, ''))) / length(trecho);
      if n <> 1 then raise exception '%: trecho "%" encontrado % vezes (esperado 1)', alvo, left(trecho, 60), n; end if;
      d := replace(d, trecho, pos);
    end loop;
    execute d;
  end loop;
end
$mig$;
