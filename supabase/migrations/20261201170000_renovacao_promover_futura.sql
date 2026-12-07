-- Renovação: leva ao funil os clientes da Base futura que já têm 16+ meses de base, divididos igualmente entre os consultores escolhidos
-- (somando o que cada um já tem na carteira, para fechar iguais em clientes e linhas). Só admin. p_aplicar = false só SIMULA e devolve os números.
-- O apto oficial da Claro não é alterado; o cliente entra como oportunidade "Renovação", origem "Base futura (16+ meses)" e etiqueta "16+ meses de base".
begin;

create or replace function public.renovacao_promover_futura(p_consultores uuid[], p_aplicar boolean default false)
 returns jsonb language plpgsql security definer set search_path to 'public'
as $$
declare v_ids uuid[] := coalesce(p_consultores, '{}'); v_n int := coalesce(array_length(p_consultores, 1), 0);
        r record; k int; v_lin numeric[]; v_cli int[]; v_antes jsonb; v_depois jsonb; v_cands int := 0; v_media numeric; v_a numeric; v_b int;
begin
  if coalesce(public.get_my_role(), '') <> 'admin' then raise exception 'só administrador leva a base futura ao funil' using errcode = '42501'; end if;
  if v_n < 1 or v_n > 8 then raise exception 'escolha de 1 a 8 consultores' using errcode = '22023'; end if;
  create temp table if not exists pf_sel (id bigint primary key, dest uuid) on commit drop;
  delete from pf_sel;
  insert into pf_sel (id) select c.id from public.renovacao_carteira c
    where c.base_futura and not c.na_base and coalesce(c.tempo_contrato_voz, 0) >= 16 and coalesce(c.motivo_fora, '') <> 'Inativo';
  select count(*) into v_cands from pf_sel;
  v_lin := array_fill(0::numeric, array[v_n]); v_cli := array_fill(0, array[v_n]);
  for k in 1..v_n loop
    select coalesce(sum(linhas_voz), 0), count(*) into v_a, v_b from public.renovacao_carteira where na_base and consultor_id = v_ids[k];
    v_lin[k] := v_a; v_cli[k] := v_b;
  end loop;
  select coalesce(jsonb_agg(jsonb_build_object('consultor', v_ids[g], 'clientes', v_cli[g], 'linhas', v_lin[g]) order by g), '[]'::jsonb) into v_antes from generate_series(1, v_n) g;
  select coalesce(avg(nullif(linhas_voz, 0)), 4) into v_media from public.renovacao_carteira c join pf_sel s on s.id = c.id;
  -- maiores primeiro; cada um vai para quem estiver "mais atrás" (linhas + clientes x média de linhas por cliente)
  for r in select c.id, coalesce(c.linhas_voz, 0) l from public.renovacao_carteira c join pf_sel s on s.id = c.id order by coalesce(c.linhas_voz, 0) desc, c.id loop
    k := 1;
    for g in 2..v_n loop if v_lin[g] + v_cli[g] * v_media < v_lin[k] + v_cli[k] * v_media then k := g; end if; end loop;
    v_lin[k] := v_lin[k] + r.l; v_cli[k] := v_cli[k] + 1;
    update pf_sel set dest = v_ids[k] where id = r.id;
  end loop;
  select coalesce(jsonb_agg(jsonb_build_object('consultor', v_ids[g], 'clientes', v_cli[g], 'linhas', v_lin[g]) order by g), '[]'::jsonb) into v_depois from generate_series(1, v_n) g;
  if p_aplicar and v_cands > 0 then
    update public.renovacao_carteira c set na_base = true, base_futura = false, motivo_fora = null, consultor_id = s.dest,
           origem = 'Base futura (16+ meses)', oportunidade = 'Renovação', status = 0,
           etiquetas = case when '16+ meses de base' = any(c.etiquetas) then c.etiquetas else array_append(c.etiquetas, '16+ meses de base') end,
           importado_em = now()
      from pf_sel s where s.id = c.id;
  end if;
  return jsonb_build_object('candidatos', v_cands, 'aplicado', p_aplicar and v_cands > 0, 'antes', v_antes, 'depois', v_depois);
end $$;
revoke all on function public.renovacao_promover_futura(uuid[], boolean) from public, anon;
grant execute on function public.renovacao_promover_futura(uuid[], boolean) to authenticated;

commit;
