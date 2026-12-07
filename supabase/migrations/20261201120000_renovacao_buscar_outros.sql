-- Renovação: o consultor pode PESQUISAR e VER (somente leitura) um cliente que está na carteira de outro consultor.
-- Não vê a carteira inteira dos outros (a RLS continua só com os próprios): a busca é por RPC, exige 3+ caracteres e devolve até 15 resultados.
-- Mexer (mover no funil, editar, passar para outro consultor) continua só com o dono; transferir de carteira só admin/supervisor (trigger renovacao_carteira_validar).
-- Sem DROP de dados.
begin;

create or replace function public.renovacao_buscar_outros(p_busca text)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $$
declare v_q text := btrim(coalesce(p_busca, '')); v_d text := regexp_replace(coalesce(p_busca, ''), '\D', '', 'g'); v_res jsonb;
begin
  if auth.uid() is null then raise exception 'não autenticado'; end if;
  if not exists (select 1 from public.profiles p where p.id = auth.uid() and (p.role in ('admin', 'supervisor') or p.equipe = 'renovacao')) then
    raise exception 'sem permissão' using errcode = '42501';
  end if;
  if length(v_q) < 3 then return '[]'::jsonb; end if;
  select coalesce(jsonb_agg(x), '[]'::jsonb) into v_res from (
    select jsonb_build_object('id', c.id, 'razao_social', c.razao_social, 'cnpj_digits', c.cnpj_digits, 'nome_adm', c.nome_adm, 'cidade', c.cidade,
             'linhas_voz', c.linhas_voz, 'apto', c.apto, 'prioridade', c.prioridade, 'status', c.status, 'consultor_id', c.consultor_id,
             'consultor', pr.nome, 'prox_acao', c.prox_acao, 'prox_retorno', c.prox_retorno, 'canal', c.canal, 'tentativas', c.tentativas,
             'produto_ofertado', c.produto_ofertado, 'concorrente', c.concorrente, 'data_contato', c.data_contato, 'observacoes', c.observacoes,
             'meu', c.consultor_id = auth.uid()) x
      from public.renovacao_carteira c left join public.profiles pr on pr.id = c.consultor_id
     where c.na_base and (c.razao_social ilike '%' || v_q || '%' or c.nome_adm ilike '%' || v_q || '%' or (length(v_d) >= 5 and c.cnpj_digits like v_d || '%'))
     order by (c.consultor_id = auth.uid()) desc, c.razao_social limit 15) t;
  return v_res;
end $$;

revoke all on function public.renovacao_buscar_outros(text) from public, anon;
grant execute on function public.renovacao_buscar_outros(text) to authenticated;

commit;
