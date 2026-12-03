-- Pontuação do vendedor: supervisor só enxerga a PRÓPRIA operação (Apex ou Campinas); admin vê as duas; consultor só o próprio (já valia).
-- A função de cálculo vira pontuacao_mes_todos (uso interno) e pontuacao_mes passa a filtrar por operação. Sem DROP.
begin;

do $$ begin
  if to_regprocedure('public.pontuacao_mes_todos(date)') is null then
    alter function public.pontuacao_mes(date) rename to pontuacao_mes_todos;
  end if;
end $$;
revoke all on function public.pontuacao_mes_todos(date) from public, anon, authenticated;

create or replace function public.pontuacao_mes(p_mes date default null)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $$
declare v_role text := coalesce(public.get_my_role(), ''); v_op text;
begin
  if auth.uid() is null then raise exception 'não autenticado'; end if;
  select operacao into v_op from public.profiles where id = auth.uid();
  return coalesce((select jsonb_agg(x order by x->>'nome') from jsonb_array_elements(public.pontuacao_mes_todos(p_mes)) x
                    where v_role <> 'supervisor' or x->>'operacao' is not distinct from v_op), '[]'::jsonb);
end $$;
revoke all on function public.pontuacao_mes(date) from public, anon;
grant execute on function public.pontuacao_mes(date) to authenticated;

commit;
