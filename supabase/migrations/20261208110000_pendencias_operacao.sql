-- Pendências: acrescenta a operação (apex/campinas) do consultor a cada item de pendencias_listar().
do $$
declare d text;
begin
  select pg_get_functiondef('public.pendencias_listar()'::regprocedure) into d;
  d := replace(d, '''consultor'', v.consultor,', '''consultor'', v.consultor, ''operacao'', coalesce((select pr.operacao from public.consultor_neo cn join public.profiles pr on pr.id = cn.profile_id where cn.neo_usuario_id = v.usuario_id limit 1), ''apex''),');
  if position('''operacao''' in d) = 0 then raise exception 'patch não aplicou'; end if;
  execute d;
end $$;
