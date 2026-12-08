-- §181 parte C (enxuta): telefones do NEO (contatos + pessoas) guardados por CNPJ, e prioridade na fila.
-- Decisões do Rafael em 03/12/2026: todos do painel veem; contatos E pessoas; guardar no banco (também para mailing).
-- Das pessoas só nome/papel/telefone: CPF, RG, e-mail e nascimento continuam fora (o recorte da Edge já descarta).
create table if not exists public.cliente_neo_telefone (
  cnpj text not null references public.cliente_neo(cnpj) on delete cascade,
  telefone text not null check (telefone ~ '^[0-9]{10,13}$'),
  origem text not null check (origem in ('contato', 'pessoa')),
  tipo text, nome text, papel text, whats boolean, verificado text,
  atualizado_em timestamptz not null default now(),
  primary key (cnpj, telefone)
);
alter table public.cliente_neo_telefone enable row level security;
revoke all on public.cliente_neo_telefone from anon, authenticated;

alter table public.cliente_neo add column if not exists prioridade smallint not null default 0;   -- > 0 vai na frente da fila

create or replace function public.cliente_neo_preparar(p_agora timestamptz default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_agora timestamptz; v_espera int; v_tam int; v_cnpjs text[]; v_log bigint;
begin
  perform pg_advisory_xact_lock(hashtext('neo_pedidos_xeotech'));   -- a mesma trava da §170
  v_agora := coalesce(p_agora, clock_timestamp());
  if exists (select 1 from public.neo_cliente_sync_log where http in (401, 403) and comecou_em > v_agora - interval '12 hours') then
    return jsonb_build_object('ok', false, 'motivo', 'token');   -- token vencido/sem acesso: só na próxima noite
  end if;
  v_espera := public.consulta_espera_s(v_agora);
  if v_espera > 0 then return jsonb_build_object('ok', false, 'motivo', 'vaga', 'espera_s', v_espera); end if;
  select coalesce(min(lote_max), 50) into v_tam from public.cliente_neo
   where lote_max is not null and (proxima_em is null or proxima_em <= v_agora);
  select array_agg(x.cnpj order by x.ord) into v_cnpjs from (
    select c.cnpj, row_number() over (order by c.lote_max nulls last, c.prioridade desc, c.proxima_em nulls first, c.lead_em desc nulls last, c.cnpj) as ord
      from public.cliente_neo c where c.proxima_em is null or c.proxima_em <= v_agora
     order by ord limit v_tam) x;
  if v_cnpjs is null then return jsonb_build_object('ok', false, 'motivo', 'fila_vazia'); end if;
  insert into public.neo_cliente_sync_log (comecou_em, lote) values (v_agora, cardinality(v_cnpjs)) returning id into v_log;
  return jsonb_build_object('ok', true, 'log_id', v_log, 'cnpjs', to_jsonb(v_cnpjs));
end $$;

-- Igual à da 20261130130000 + telefones: quem veio troca a lista inteira; não encontrado perde os telefones.
create or replace function public.cliente_neo_salvar(p_log_id bigint, p_cnpjs text[], p_dados jsonb, p_nao_encontrados text[]) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_agora timestamptz := clock_timestamp(); v_vieram text[]; v_nao text[] := coalesce(p_nao_encontrados, '{}'); n_cli int; n_nao int; n_fora int; n_tel int;
begin
  v_vieram := array(select x->>'cnpj' from jsonb_array_elements(coalesce(p_dados, '[]'::jsonb)) x where x->>'cnpj' = any(p_cnpjs));
  update public.cliente_neo c set situacao = 'cliente',
      neo_cliente_id = (d.x->>'neo_cliente_id')::bigint, nome = d.x->>'nome', cidade = d.x->>'cidade', uf = d.x->>'uf',
      tags = d.x->>'tags', classificacao = d.x->>'classificacao',
      atualizado_neo_em = (d.x->>'atualizado_neo_em')::timestamp at time zone 'America/Sao_Paulo',
      responsaveis = coalesce(d.x->'responsaveis', '[]'::jsonb),
      consultado_em = v_agora, proxima_em = v_agora + interval '7 days', lote_max = null
    from (select x from jsonb_array_elements(coalesce(p_dados, '[]'::jsonb)) x) d
   where c.cnpj = d.x->>'cnpj' and c.cnpj = any(p_cnpjs);
  get diagnostics n_cli = row_count;
  delete from public.cliente_neo_telefone where cnpj = any(v_vieram) or (cnpj = any(p_cnpjs) and cnpj = any(v_nao));
  insert into public.cliente_neo_telefone (cnpj, telefone, origem, tipo, nome, papel, whats, verificado, atualizado_em)
  select distinct on (d.x->>'cnpj', t->>'telefone') d.x->>'cnpj', t->>'telefone', t->>'origem', t->>'tipo', t->>'nome', t->>'papel',
         (t->>'whats')::boolean, t->>'verificado', v_agora
    from jsonb_array_elements(coalesce(p_dados, '[]'::jsonb)) d(x)
   cross join lateral jsonb_array_elements(coalesce(d.x->'telefones', '[]'::jsonb)) t
   where d.x->>'cnpj' = any(p_cnpjs) and t->>'telefone' ~ '^[0-9]{10,13}$' and t->>'origem' in ('contato', 'pessoa');
  get diagnostics n_tel = row_count;
  update public.cliente_neo set situacao = 'nao_encontrado', neo_cliente_id = null, nome = null, cidade = null, uf = null, tags = null,
      classificacao = null, atualizado_neo_em = null, responsaveis = '[]'::jsonb,
      consultado_em = v_agora, proxima_em = v_agora + interval '7 days', lote_max = null
   where cnpj = any(p_cnpjs) and cnpj = any(v_nao) and cnpj <> all(v_vieram);
  get diagnostics n_nao = row_count;
  update public.cliente_neo set proxima_em = v_agora + interval '1 day', lote_max = null   -- não veio em lista nenhuma
   where cnpj = any(p_cnpjs) and cnpj <> all(v_vieram) and cnpj <> all(v_nao);
  get diagnostics n_fora = row_count;
  update public.neo_cliente_sync_log set ok = true, http = 200, terminou_em = v_agora, vieram = n_cli, nao_encontrados = n_nao
   where id = p_log_id;
  return jsonb_build_object('clientes', n_cli, 'nao_encontrados', n_nao, 'sem_resposta', n_fora, 'telefones', n_tel);
end $$;

revoke all on function public.cliente_neo_preparar(timestamptz) from public, anon, authenticated;
revoke all on function public.cliente_neo_salvar(bigint, text[], jsonb, text[]) from public, anon, authenticated;
grant execute on function public.cliente_neo_preparar(timestamptz), public.cliente_neo_salvar(bigint, text[], jsonb, text[]) to service_role;
