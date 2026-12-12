-- §203 (11/12/2026, Rafael): o cliente recebe apexs.com.br/claro-empresas/<CNPJ>, sem código. bio_abrir passa a aceitar
-- os 14 dígitos do CNPJ e abre o link MAIS RECENTE ainda válido daquele CNPJ (o link vence em 24 h; quem tem o CNPJ abre
-- nesse prazo — risco aceito pelo Rafael). Links antigos apexsmart.com.br/<código> seguem iguais.
-- Não apaga nenhum objeto. Aplicar com execute_sql (begin/commit). Conferência: supabase/tests/bio_abrir_cnpj_check.sql.
begin;
create index if not exists bio_links_cnpj_idx on public.bio_links (cnpj, criado_em desc) where cnpj is not null;

create or replace function public.bio_abrir(p_codigo text)
 returns jsonb language plpgsql volatile security definer set search_path to 'public'
as $function$
declare v text := lower(trim(coalesce(p_codigo, ''))); v_link text;
begin
  if v ~ '^[0-9]{14}$' then
    -- §203: pelo CNPJ, o link mais recente ainda válido
    select b.codigo into v_link from public.bio_links b
     where b.cnpj = v and b.expira_em > now() order by b.criado_em desc limit 1;
    if v_link is null then
      if exists (select 1 from public.bio_links b where b.cnpj = v) then return jsonb_build_object('status', 'expirado'); end if;
      return jsonb_build_object('status', 'nao_encontrado');
    end if;
    v := v_link; v_link := null;
  elsif v !~ '^([0-9]{8}-[2-9a-km-np-z]{7}|[2-9a-km-np-z]{7})$' then
    return jsonb_build_object('status', 'nao_encontrado');
  end if;
  update public.bio_links b
     set aberturas = b.aberturas + 1, aberto_ultimo_em = now(), aberto_primeiro_em = coalesce(b.aberto_primeiro_em, now())
   where b.codigo = v and b.expira_em > now()
  returning b.link into v_link;
  if v_link is not null then return jsonb_build_object('status', 'ok', 'link', v_link); end if;
  if exists (select 1 from public.bio_links b where b.codigo = v) then return jsonb_build_object('status', 'expirado'); end if;
  return jsonb_build_object('status', 'nao_encontrado');
end
$function$;
revoke all on function public.bio_abrir(text) from public;
grant execute on function public.bio_abrir(text) to anon, authenticated, service_role;
commit;
