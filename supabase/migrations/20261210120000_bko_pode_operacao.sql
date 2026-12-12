-- §200 revisão: supervisor de Campinas não usa o BKO (a tela já escondia o botão; agora o banco também recusa).
-- Mesmo critério de veAbasDaApex(): admin sempre; supervisor só da operação Apex.
create or replace function public.bko_pode() returns boolean
language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from public.profiles p
                  where p.id = auth.uid()
                    and (p.role = 'admin' or (p.role = 'supervisor' and coalesce(p.operacao, 'apex') = 'apex')))
$$;
