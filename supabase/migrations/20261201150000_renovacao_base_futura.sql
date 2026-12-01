-- Renovação: BASE FUTURA — clientes da base da Claro que ficaram fora da carteira atual (não aptos sem fixa viável, já têm fixa, inativos...),
-- guardados já divididos por consultor, com o motivo de estarem fora (critério) e o tempo de base (tempo_contrato_voz, em meses).
-- O cliente só fica apto a renovar ao completar 16 meses de base. Ficam com na_base = false e base_futura = true, então NÃO entram no funil,
-- nos KPIs nem na carga normal da carteira; a aba "Base futura" lê só estes. Sem DROP.
begin;

alter table public.renovacao_carteira
  add column if not exists base_futura boolean not null default false,
  add column if not exists motivo_fora text check (motivo_fora is null or length(motivo_fora) <= 80);
create index if not exists renovacao_carteira_futura_idx on public.renovacao_carteira (consultor_id) where base_futura;

-- Se um cliente da base futura entrar na base ativa (importação normal, na_base = true), deixa de ser "futuro".
create or replace function public.renovacao_carteira_futura_sai()
 returns trigger language plpgsql set search_path to 'public'
as $$
begin
  if new.na_base and old.base_futura then new.base_futura := false; new.motivo_fora := null; end if;
  return new;
end $$;
drop trigger if exists renovacao_carteira_futura_sai on public.renovacao_carteira;
create trigger renovacao_carteira_futura_sai before update on public.renovacao_carteira
  for each row execute function public.renovacao_carteira_futura_sai();

-- Importação da base futura: só admin; só CNPJ que ainda não existe na tabela (não mexe em cliente da carteira).
create or replace function public.renovacao_importar_futura(p_linhas jsonb)
 returns jsonb language plpgsql security definer set search_path to 'public'
as $$
declare v_novos int;
begin
  if coalesce(public.get_my_role(), '') <> 'admin' then
    raise exception 'só administrador importa a base' using errcode = '42501';
  end if;
  if jsonb_typeof(p_linhas) is distinct from 'array' then raise exception 'lista inválida' using errcode = '22023'; end if;
  if exists (select 1 from jsonb_array_elements(p_linhas) e where coalesce(e->>'cnpj_digits', '') !~ '^[0-9]{14}$') then
    raise exception 'CNPJ inválido na lista' using errcode = '22023';
  end if;
  with ins as (
    insert into public.renovacao_carteira (cnpj_digits, razao_social, telefone, nome_adm, linhas_voz, apto, cidade, ddd, tempo_contrato_voz,
      classificacao, desconto_claro, dados_claro, origem, consultor_id, status, na_base, base_futura, motivo_fora, fixa_viavel, tem_fixa)
    select distinct on (x.cnpj_digits) x.cnpj_digits, x.razao_social, x.telefone, x.nome_adm, x.linhas_voz, x.apto, x.cidade, x.ddd, x.tempo_contrato_voz,
           x.classificacao, x.desconto_claro, coalesce(x.dados_claro, '{}'::jsonb), 'Base futura', x.consultor_id, 0, false, true,
           left(x.motivo_fora, 80), coalesce(x.fixa_viavel, false), coalesce(x.tem_fixa, false)
      from jsonb_to_recordset(p_linhas) as x(cnpj_digits text, razao_social text, telefone text, nome_adm text, linhas_voz int, apto text, cidade text,
             ddd text, tempo_contrato_voz int, classificacao text, desconto_claro text, dados_claro jsonb, consultor_id uuid, motivo_fora text,
             fixa_viavel boolean, tem_fixa boolean)
     where not exists (select 1 from public.renovacao_carteira c where c.cnpj_digits = x.cnpj_digits)
     order by x.cnpj_digits
    returning 1)
  select count(*) into v_novos from ins;
  return jsonb_build_object('novos', v_novos);
end $$;
revoke all on function public.renovacao_importar_futura(jsonb) from public, anon;
grant execute on function public.renovacao_importar_futura(jsonb) to authenticated;

commit;
