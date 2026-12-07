-- Mesa > CNPJs reativados: leads marcados "CNPJ INAPTO" (admin e supervisor). A reconsulta na Receita
-- é feita pelo navegador, lead a lead, com a Edge Function verificar-cnpj já existente.
create or replace function public.mesa_cnpj_inaptos()
returns table(aba text, lead_id text, cnpj text, cliente text, telefone text, consultor text, marcado_em timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if coalesce(public.get_my_role(), '') not in ('admin', 'supervisor') then
    raise exception 'sem permissão' using errcode = '42501';
  end if;
  return query
    select l.aba::text, l.id::text, l.cnpj::text, l.full_name::text, l.phone_number::text, l.consultor::text, l.atualizado_em
      from public.leads l
     where l.apagado_em is null and l.status = 'CNPJ INAPTO'
       and length(regexp_replace(coalesce(l.cnpj, ''), '\D', '', 'g')) = 14
     order by l.consultor, l.atualizado_em desc;
end $$;
revoke all on function public.mesa_cnpj_inaptos() from public, anon;
grant execute on function public.mesa_cnpj_inaptos() to authenticated;
