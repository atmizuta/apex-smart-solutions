-- Ferramentas > Aparelhos (03/12/2026): tabela de preços de aparelhos (Tabela PME) consultável por marca, modelo e plano,
-- com o valor em 12x (cartão, linha nova) e 24x (portabilidade/renovação) calculado no painel.
-- Os preços NÃO ficam no repositório (público) nem no HTML: ficam nesta tabela, lida só por usuário logado.
-- Quem sobe a tabela nova (planilha .xlsx pelo painel): admin e supervisor, pela função aparelhos_importar (SECURITY DEFINER).
begin;

create table if not exists public.aparelhos_tabela (
  id bigserial primary key,
  marca text not null,
  modelo text not null,
  codigo text,
  gama text,
  preco_base numeric(12,2) not null,
  compartilhado numeric(12,2),
  planos jsonb not null default '[]'::jsonb,   -- [{"g":"Híbrido","p":"6GB","v":2999}, ...]
  ordem int not null default 0
);
create index if not exists aparelhos_tabela_marca_idx on public.aparelhos_tabela (marca, modelo);

create table if not exists public.aparelhos_info (
  id int primary key default 1 check (id = 1),
  titulo text,
  valida_desde text,
  regras jsonb not null default '[]'::jsonb,
  atualizado_em timestamptz not null default now(),
  atualizado_por uuid
);

alter table public.aparelhos_tabela enable row level security;
alter table public.aparelhos_info enable row level security;
drop policy if exists aparelhos_tabela_ler on public.aparelhos_tabela;
create policy aparelhos_tabela_ler on public.aparelhos_tabela for select to authenticated using (true);
drop policy if exists aparelhos_info_ler on public.aparelhos_info;
create policy aparelhos_info_ler on public.aparelhos_info for select to authenticated using (true);
-- sem policies de escrita: só pela função abaixo.

create or replace function public.aparelhos_importar(p_info jsonb, p_linhas jsonb)
 returns jsonb language plpgsql security definer set search_path to 'public'
as $$
declare v_n int;
begin
  if coalesce(public.get_my_role(), '') not in ('admin', 'supervisor') then
    raise exception 'só admin ou supervisor sobe a tabela de aparelhos' using errcode = '42501';
  end if;
  if p_linhas is null or jsonb_typeof(p_linhas) <> 'array' or jsonb_array_length(p_linhas) = 0 then
    raise exception 'tabela vazia' using errcode = '22023';
  end if;
  delete from public.aparelhos_tabela where true;
  insert into public.aparelhos_tabela (marca, modelo, codigo, gama, preco_base, compartilhado, planos, ordem)
  select x.marca, x.modelo, x.codigo, x.gama, x.preco_base, x.compartilhado, coalesce(x.planos, '[]'::jsonb), (row_number() over ())::int
    from jsonb_to_recordset(p_linhas) as x(marca text, modelo text, codigo text, gama text, preco_base numeric, compartilhado numeric, planos jsonb);
  get diagnostics v_n = row_count;
  insert into public.aparelhos_info as i (id, titulo, valida_desde, regras, atualizado_em, atualizado_por)
  values (1, p_info->>'titulo', p_info->>'valida_desde', coalesce(p_info->'regras', '[]'::jsonb), now(), auth.uid())
  on conflict (id) do update set titulo = excluded.titulo, valida_desde = excluded.valida_desde, regras = excluded.regras,
                                 atualizado_em = now(), atualizado_por = auth.uid();
  return jsonb_build_object('modelos', v_n);
end $$;
revoke all on function public.aparelhos_importar(jsonb, jsonb) from public, anon;
grant execute on function public.aparelhos_importar(jsonb, jsonb) to authenticated;

commit;
