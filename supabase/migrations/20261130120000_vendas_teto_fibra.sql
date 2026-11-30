-- §172: teto do valor por linha de R$ 400 para R$ 2.000, para aceitar a fibra 5GIGA (R$ 449,90) e 10GIGA (R$ 1.949,90)
-- no Classificar/Vendi!. Só muda a faixa; o resto da função é a definição que estava em produção em 30/11/2026.
create or replace function public.vendas_itens_normalizar(p_itens jsonb, out itens jsonb, out linhas int, out receita numeric)
 language plpgsql immutable set search_path to 'public'
as $function$
declare i jsonb; v_l int; v_v numeric; v_gb numeric; v_n int := 0;
begin
  if p_itens is null or jsonb_typeof(p_itens) <> 'array' or jsonb_array_length(p_itens) = 0 then
    raise exception 'Escolha pelo menos um plano.' using errcode = '22023';
  end if;
  if jsonb_array_length(p_itens) > 10 then raise exception 'No máximo 10 planos por pedido.' using errcode = '22023'; end if;
  itens := '[]'::jsonb; linhas := 0; receita := 0;
  for i in select e from jsonb_array_elements(p_itens) e loop
    v_n := v_n + 1;
    begin
      v_l := (i ->> 'linhas')::int;
      v_v := round((i ->> 'valor_linha')::numeric, 2);
      v_gb := nullif(i ->> 'gb', '')::numeric;
    exception when others then
      raise exception 'Plano %: linhas ou valor inválido.', v_n using errcode = '22023';
    end;
    if coalesce(i ->> 'plano_id', '') = '' then raise exception 'Plano %: escolha o plano.', v_n using errcode = '22023'; end if;
    if v_l is null or v_l < 1 or v_l > 300 then raise exception 'Plano %: linhas de 1 a 300.', v_n using errcode = '22023'; end if;
    if v_v is null or v_v < 20 or v_v > 2000 then
      raise exception 'Plano %: valor por linha fora da faixa (R$ 20 a R$ 2.000).', v_n using errcode = '22023';
    end if;
    linhas := linhas + v_l;
    receita := receita + v_l * v_v;
    itens := itens || jsonb_build_array(jsonb_build_object('plano_id', i ->> 'plano_id', 'gb', v_gb, 'valor_linha', v_v, 'linhas', v_l));
  end loop;
  if linhas > 300 then raise exception 'No máximo 300 linhas por pedido.' using errcode = '22023'; end if;
  receita := round(receita, 2);
end $function$;
