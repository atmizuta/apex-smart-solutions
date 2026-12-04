-- Ferramentas > Aparelhos > Cores e códigos (03/12/2026, §183): catálogo modelo → memória → cor → código do aparelho,
-- lido do "Estoque de aparelhos diário" (só as abas com "Cod Aparelho"/"Aparelho"; a aba de reservas, com CNPJ, não entra).
-- Só catálogo, sem quantidade. Leitura: usuário logado. Escrita: admin/supervisor pela função aparelhos_cores_importar.
begin;

create table if not exists public.aparelhos_cores (
  codigo text primary key,
  marca text not null,
  modelo text not null,
  memoria text,
  cor text,
  descricao text,
  importado_em timestamptz not null default now(),
  importado_por uuid
);

alter table public.aparelhos_cores enable row level security;
drop policy if exists aparelhos_cores_ler on public.aparelhos_cores;
create policy aparelhos_cores_ler on public.aparelhos_cores for select to authenticated using (true);
-- sem policies de escrita: só pela função abaixo.

create or replace function public.aparelhos_cores_importar(p_linhas jsonb)
 returns jsonb language plpgsql security definer set search_path to 'public'
as $$
declare v_n int;
begin
  if coalesce(public.get_my_role(), '') not in ('admin', 'supervisor') then
    raise exception 'só admin ou supervisor sobe a lista de cores' using errcode = '42501';
  end if;
  if p_linhas is null or jsonb_typeof(p_linhas) <> 'array' or jsonb_array_length(p_linhas) = 0 then
    raise exception 'lista vazia' using errcode = '22023';
  end if;
  delete from public.aparelhos_cores where true;
  insert into public.aparelhos_cores (codigo, marca, modelo, memoria, cor, descricao, importado_em, importado_por)
  select distinct on (x.codigo) x.codigo, x.marca, x.modelo, x.memoria, x.cor, x.descricao, now(), auth.uid()
    from jsonb_to_recordset(p_linhas) as x(codigo text, marca text, modelo text, memoria text, cor text, descricao text)
   where coalesce(x.codigo, '') <> '' and coalesce(x.marca, '') <> '' and coalesce(x.modelo, '') <> '';
  get diagnostics v_n = row_count;
  return jsonb_build_object('codigos', v_n);
end $$;
revoke all on function public.aparelhos_cores_importar(jsonb) from public, anon;
grant execute on function public.aparelhos_cores_importar(jsonb) to authenticated;

commit;
