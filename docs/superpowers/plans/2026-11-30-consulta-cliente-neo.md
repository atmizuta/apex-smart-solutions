# §181 Consulta Cliente no NEO — parte A — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Para os CNPJs que o painel conhece, saber de madrugada se já são clientes no NEO e de quem, e mostrar isso no lead (selo) e na Renovação (coluna, filtro e quadro por consultor).

**Architecture:** Tabela `cliente_neo` (fila + resultado) alimentada por uma Edge Function nova `sync-clientes-neo`, chamada pelo pg_cron de 5 em 5 min de madrugada. A vaga na Xeotech é decidida no banco pela mesma `consulta_espera_s` da §170 (que passa a contar o log novo e o `Retry-After`). O painel só lê por duas RPCs (`cliente_neo_marcas`, `cliente_neo_carteira`).

**Tech Stack:** Postgres (Supabase, pg_cron, pg_net), Edge Function Deno/TypeScript, painel HTML único (`_template.html`) com testes jsdom.

**Spec:** `docs/superpowers/specs/2026-11-30-consulta-cliente-neo-design.md` (commit 2ae9a4c)

## Global Constraints

- API: `POST https://api.xeotech.com.br/api/v1/clientes/consulta/{token}`, corpo `{"cnpjs": [...]}` com 1 a 50 CNPJs distintos de 14 dígitos; timeout 30 s.
- Limite compartilhado com as APIs de pedidos (§166/§170): 1 por estrutura ao mesmo tempo, 120 s depois de cada execução, 3 por estrutura a cada 10 min; 429 + `Retry-After`. Uma regra só: `consulta_espera_s`.
- Trava: `pg_advisory_xact_lock(hashtext('neo_pedidos_xeotech'))` (a mesma da §170).
- Token: secret `NEO_EXPORT_TOKEN` (Proprietário). Vai na URL: **nunca** em log, resposta, commit ou print. Erro de rede vira só `Falha de rede: <nome>`.
- Nunca guardar: `pessoas` (CPF, RG, nascimento, e-mail, celular), endereço completo, inscrição estadual, observação, vencimentos, contatos, login dos responsáveis. O log guarda só `HTTP <status> <codigo>`, nunca o corpo.
- Só madrugada: cron `*/5 2-9 * * *` UTC (23h–07h SP). Nenhuma chamada de dia.
- Re-consulta: cliente +7 dias; não encontrado +7 dias; CNPJ do lote fora das duas listas +1 dia; `ambiguo` +30 dias.
- Lote 50; 422/504 divide pela metade (mín. 1); volta a 50 depois de um ok.
- 401/403: não chama mais naquela noite.
- Painel: reaproveitar `.badge`, `.kpiCard`, filtros da Renovação; cores só por variável; Sinal de Ápice intocado; LF; divs balanceadas; editar só `_template.html` e rodar `python build_painel.py`.
- Produção (`mdgfboijyqfkggcrhptn`): DDL/escrita por `execute_sql` em `begin; … commit;`, **sem `drop`**; cada escrita, deploy, cron, publicação, commit e push só com ok do Rafael naquele momento.
- Repo público: testes só com dados fictícios (prefixo `Zz`, CNPJs `990000000001xx`… fictícios).
- Commit: mostrar repo/branch, arquivos e mensagem completa e esperar o Rafael; sem assinatura de IA.

## Decisões deste plano (desvios do spec)

- **Log usa `comecou_em`/`terminou_em`** (o spec diz `iniciou_em`): mesmo nome dos outros dois logs que a `consulta_espera_s` lê. Ganha também a coluna `codigo`.
- **Busca pela metade guardada no CNPJ (`lote_max`), não no log:** se ficasse só no log, a metade boa passaria, o lote voltaria a 50 e pegaria o CNPJ ruim de novo (laço). Com `lote_max` os suspeitos vão na frente em lotes menores; fecha em ~6 chamadas.
- **400 e 413 também dividem o lote** (além de 422/504): um CNPJ recusado travaria a fila a noite toda.
- **`cliente_neo_semear` roda 1x/noite por cron**, não a cada chamada; e usa `leads_cnpj_valido` (DV) para "CNPJ inválido não entra".
- **`lead_em`** na `cliente_neo`: guarda a data do lead mais novo para ordenar a 1ª carga sem cruzar tabelas a cada chamada.
- **Filtro "Dono no NEO" fica em "Mais filtros"** (select, como os outros da Renovação), não em `.filterPill`. "Meu" = o dono no NEO é o consultor da linha.

## Review Focus

1. **Responsável inativo ou sem `consultor_neo`:** o selo mostra o nome do NEO; só responsáveis com `ativo` (ou sem o campo) contam como dono. Cliente só com inativos aparece como "sem dono". Teste em Task 1 (seção 5) e Task 4 (`cnGrupo` com `donos: []`).
2. **Cliente que deixou de ser cliente:** `nao_encontrado` depois de `cliente` limpa nome e responsáveis, senão o selo antigo fica. Teste em Task 1 (seção 2).
3. **Consultor pedindo CNPJ alheio pela RPC:** volta vazio, mesmo se o CNPJ é cliente. Teste em Task 1 (seção 5).
4. **Painel aberto a noite toda:** o cache de marcas zera quando muda o dia. Teste em Task 4 (`cnEstado.dia`).
5. **Painel publicado antes do banco:** nenhuma tela quebra; só não aparece selo. Teste em Task 4 (RPC com `error`).

---

## File Structure

| Arquivo | O quê |
|---|---|
| Create `supabase/migrations/20261130130000_cliente_neo.sql` | tabelas, fila, `consulta_espera_s` nova, RPCs, grants, carga inicial da fila |
| Create `supabase/tests/cliente_neo_check.sql` | verificação no banco (termina em erro proposital = rollback) |
| Create `supabase/functions/sync-clientes-neo/clientes.ts` | funções puras: recorte, código de erro, Retry-After, texto do erro, ocultar token |
| Create `supabase/functions/sync-clientes-neo/clientes.test.ts` | testes `node --test` |
| Create `supabase/functions/sync-clientes-neo/index.ts` | a chamada: preparar → POST → salvar/falhou |
| Create `supabase/migrations/20261130130100_cliente_neo_cron.sql` | 2 crons (semear 1x/noite, lote */5) |
| Modify `_template.html` | bloco §181 (cache + selo), cartão/ficha do lead, coluna/filtro/quadro da Renovação |
| Create `test_cliente_neo.js` | jsdom |
| Modify `REGRAS_NEGOCIO.md` | `## §181` |

---

### Task 1: Banco — tabelas, fila, vaga e RPCs

**Files:**
- Create: `supabase/migrations/20261130130000_cliente_neo.sql`
- Create: `supabase/tests/cliente_neo_check.sql`

**Interfaces:**
- Produces (service_role): `cliente_neo_semear() returns int`; `cliente_neo_preparar(p_agora timestamptz default null) returns jsonb` → `{ok:false, motivo:'token'|'vaga'|'fila_vazia', espera_s?}` ou `{ok:true, log_id, cnpjs:[...]}`; `cliente_neo_salvar(p_log_id bigint, p_cnpjs text[], p_dados jsonb, p_nao_encontrados text[]) returns jsonb` → `{clientes, nao_encontrados, sem_resposta}`; `cliente_neo_falhou(p_log_id bigint, p_cnpjs text[], p_http int, p_codigo text, p_retry_after_s int, p_erro text) returns void`.
- Produces (authenticated): `cliente_neo_marcas(p_cnpjs text[])` → linhas `{cnpj, situacao, donos jsonb [{eu, profile_id, nome, equipe}], consultado_em}`; `cliente_neo_carteira()` → linhas `{eu bigint|null, profile_id uuid|null, nome, equipe, clientes int, na_renovacao int}` (linha `eu = null` = "Sem dono").
- `p_dados` (vem da Task 2): array de `{cnpj, neo_cliente_id, nome, cidade, uf, tags, classificacao, atualizado_neo_em ("2026-10-05T08:00:00", hora de SP), responsaveis:[{estrutura_usuario_id, nome, equipe, ativo}]}`.

- [ ] **Step 1: Conferir no banco o que o plano supõe (só leitura, conector Supabase)**

```sql
select table_name, column_name from information_schema.columns
 where table_schema = 'public' and (table_name, column_name) in
   (('leads','cnpj'),('leads','criado_em_lead'),('leads','dono_id'),('renovacao_carteira','cnpj_digits'),('renovacao_carteira','na_base'),
    ('renovacao_carteira','consultor_id'),('clientes','cnpj_digits'),('producao_pedidos_neo','cnpj'))
 order by 1, 2;
select pg_get_functiondef('public.consulta_espera_s(timestamptz)'::regprocedure);
select to_regclass('public.cliente_neo'), to_regclass('public.neo_cliente_sync_log');
```
Expected: as 8 colunas existem; a `consulta_espera_s` do ar é igual à da migration `20261127120000_consulta_pedido.sql` (se o ar tiver algo a mais, **juntar** no Step 3); as duas tabelas ainda não existem. Se faltar coluna, parar e ajustar a `cliente_neo_semear`.

- [ ] **Step 2: Escrever a verificação (vai falhar: as funções não existem)**

`supabase/tests/cliente_neo_check.sql`:

```sql
-- Verificação de 20261130130000_cliente_neo.sql (§181). Rodar SÓ depois da migration.
-- Termina com o erro "RESULTADO: ok (§181)" de propósito: tudo é desfeito. DADOS FICTÍCIOS.
begin;
insert into auth.users (id, instance_id, aud, role, email) values
  ('00000000-0000-0000-0000-00000000ef01', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'zz.cnadm@teste.invalid'),
  ('00000000-0000-0000-0000-00000000ef03', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'zz.cncons@teste.invalid');
insert into public.profiles (id, nome, username, role, operacao) values
  ('00000000-0000-0000-0000-00000000ef01', 'Zz CnAdm', 'zz.cnadm', 'admin', 'apex'),
  ('00000000-0000-0000-0000-00000000ef03', 'Zz CnCons', 'zz.cncons', 'consultor', 'apex')
on conflict (id) do update set nome = excluded.nome, username = excluded.username, role = excluded.role, operacao = excluded.operacao;
insert into public.consultor_neo (profile_id, neo_usuario_id) values ('00000000-0000-0000-0000-00000000ef03', 990000001)
on conflict (profile_id) do update set neo_usuario_id = excluded.neo_usuario_id;
-- fila só com os fictícios (o rollback devolve tudo)
delete from public.cliente_neo;
delete from public.neo_cliente_sync_log;

-- 1) semear: CNPJ válido entra (com máscara), DV errado não, lead mais novo vale
insert into public.leads (aba, id, criado_em_lead, full_name, phone_number, cnpj, categoria, dono_id) values
  ('JUNHO', 'zcn:1', '2026-12-20', 'Zz Cn Um', '11900000071', '99.000.000/0003-10', 'andamento', '00000000-0000-0000-0000-00000000ef03'),
  ('JUNHO', 'zcn:2', '2026-12-01', 'Zz Cn Dois', '11900000072', '99000000000230', 'andamento', null),
  ('JUNHO', 'zcn:3', '2026-12-01', 'Zz Cn Inv', '11900000073', '99000000000111', 'andamento', null);
do $$ begin
  perform public.cliente_neo_semear();
  assert (select lead_em = '2026-12-20' from public.cliente_neo where cnpj = '99000000000310'), 'semear: CNPJ com máscara entra com a data do lead';
  assert not exists (select 1 from public.cliente_neo where cnpj = '99000000000111'), 'semear: CNPJ com DV errado fica fora';
  delete from public.cliente_neo;   -- o resto usa só a fila montada à mão
end $$;

-- 2) fila, vaga, salvar (horário futuro sem log real: 05:26 UTC fica longe dos crons :03/:08/:38)
do $$
declare t timestamptz := '2027-01-05 05:26:00+00'; p jsonb; v_log bigint;
begin
  insert into public.cliente_neo (cnpj, lead_em, proxima_em) values
    ('99000000000159', null, null), ('99000000000230', '2026-12-01', null), ('99000000000310', '2026-12-20', null),
    ('99000000000400', null, t - interval '1 day'), ('99000000000582', null, t + interval '1 day');
  p := public.cliente_neo_preparar(t);
  assert (p->>'ok')::boolean, 'preparar: vaga livre ' || p::text;
  assert p->'cnpjs' = '["99000000000310","99000000000230","99000000000159","99000000000400"]'::jsonb,
    'ordem: nunca consultados (lead mais novo primeiro), depois vencidos; futuro fora: ' || (p->'cnpjs')::text;
  v_log := (p->>'log_id')::bigint;
  assert (select lote = 4 and comecou_em = t from public.neo_cliente_sync_log where id = v_log), 'log gravado antes da chamada';
  assert public.consulta_espera_s(t + interval '10 seconds') > 0, 'chamada aberta ocupa a vaga';

  update public.cliente_neo set situacao = 'cliente', nome = 'Zz Velho', responsaveis = '[{"estrutura_usuario_id":1,"nome":"Zz","ativo":true}]'
   where cnpj = '99000000000159';   -- era cliente: o "não encontrado" tem de limpar
  perform public.cliente_neo_salvar(v_log, array['99000000000310','99000000000230','99000000000159','99000000000400'],
    '[{"cnpj":"99000000000310","neo_cliente_id":1,"nome":"Zz Um","cidade":"Zz","uf":"SP","tags":"#CLIENTE","classificacao":"Cliente","atualizado_neo_em":"2026-10-05T08:00:00",
       "responsaveis":[{"estrutura_usuario_id":990000001,"nome":"Zz Nome NEO","equipe":"Zz Eq","ativo":true},{"estrutura_usuario_id":990000002,"nome":"Zz Inativo","equipe":null,"ativo":false}]},
      {"cnpj":"99000000000230","neo_cliente_id":2,"nome":"Zz Dois","responsaveis":[]}]'::jsonb,
    array['99000000000159']);
  assert (select situacao = 'cliente' and nome = 'Zz Um' and proxima_em - consultado_em = interval '7 days' and atualizado_neo_em = '2026-10-05 11:00:00+00'
            from public.cliente_neo where cnpj = '99000000000310'), 'cliente: dados, +7 dias e hora do NEO em SP';
  assert (select situacao = 'nao_encontrado' and nome is null and responsaveis = '[]'::jsonb and proxima_em - consultado_em = interval '7 days'
            from public.cliente_neo where cnpj = '99000000000159'), 'não encontrado: limpa o que era e +7 dias';
  assert (select situacao is null and consultado_em is null and proxima_em between clock_timestamp() + interval '23 hours' and clock_timestamp() + interval '25 hours'
            from public.cliente_neo where cnpj = '99000000000400'), 'fora das duas listas: +1 dia';
  assert (select ok and http = 200 and vieram = 2 and nao_encontrados = 1 and terminou_em is not null from public.neo_cliente_sync_log where id = v_log), 'log fechado';
end $$;

-- 3) vaga: Retry-After do 429, 2 chamadas em 10 min, 401/403 param a noite
do $$
declare t timestamptz := '2027-01-05 05:26:00+00'; p jsonb;
begin
  delete from public.neo_cliente_sync_log;
  assert public.consulta_espera_s(t) = 0, 'livre';
  insert into public.neo_cliente_sync_log (comecou_em, terminou_em, lote, ok, http, retry_after_s) values (t - interval '200 seconds', t - interval '190 seconds', 50, false, 429, 600);
  assert public.consulta_espera_s(t) between 400 and 420, 'Retry-After 600 s conta do fim da chamada: ' || public.consulta_espera_s(t);
  delete from public.neo_cliente_sync_log;
  insert into public.neo_cliente_sync_log (comecou_em, terminou_em, lote, ok) values
    (t - interval '400 seconds', t - interval '390 seconds', 50, true), (t - interval '200 seconds', t - interval '190 seconds', 50, true);
  assert public.consulta_espera_s(t) >= 190, '2 chamadas nos últimos 10 min: espera a 1ª sair da janela';
  delete from public.neo_cliente_sync_log;
  insert into public.neo_cliente_sync_log (comecou_em, terminou_em, lote, ok, http) values (t - interval '1 hour', t - interval '1 hour', 50, false, 401);
  p := public.cliente_neo_preparar(t);
  assert p->>'motivo' = 'token', '401: não chama mais naquela noite';
  assert (public.cliente_neo_preparar(t + interval '13 hours')->>'motivo') is distinct from 'token', 'na noite seguinte volta';
end $$;

-- 4) lote dividido: 504 → metade; CADASTRO_AMBIGUO com 1 → ambiguo +30 dias; rede não divide
do $$
declare t timestamptz := '2027-01-05 05:26:00+00'; p jsonb; c text[];
begin
  delete from public.neo_cliente_sync_log; delete from public.cliente_neo;
  insert into public.cliente_neo (cnpj) values ('99000000000159'), ('99000000000230'), ('99000000000310'), ('99000000000400');
  p := public.cliente_neo_preparar(t); c := array(select jsonb_array_elements_text(p->'cnpjs'));
  assert cardinality(c) = 4, 'lote cheio (até 50)';
  perform public.cliente_neo_falhou((p->>'log_id')::bigint, c, 504, 'TEMPO_EXCEDIDO', null, 'HTTP 504 TEMPO_EXCEDIDO');
  assert (select bool_and(lote_max = 2) from public.cliente_neo), '504: todos do lote passam a ir em lote de 2';
  delete from public.neo_cliente_sync_log;
  p := public.cliente_neo_preparar(t); c := array(select jsonb_array_elements_text(p->'cnpjs'));
  assert cardinality(c) = 2, 'próxima chamada usa metade';
  perform public.cliente_neo_falhou((p->>'log_id')::bigint, c, 422, 'CADASTRO_AMBIGUO', null, 'HTTP 422 CADASTRO_AMBIGUO');
  delete from public.neo_cliente_sync_log;
  p := public.cliente_neo_preparar(t); c := array(select jsonb_array_elements_text(p->'cnpjs'));
  assert cardinality(c) = 1, 'depois, lote de 1';
  perform public.cliente_neo_falhou((p->>'log_id')::bigint, c, 422, 'CADASTRO_AMBIGUO', null, 'HTTP 422 CADASTRO_AMBIGUO');
  assert (select situacao = 'ambiguo' and lote_max is null and proxima_em - consultado_em = interval '30 days' from public.cliente_neo where cnpj = c[1]),
    'ambíguo isolado: volta em 30 dias';
  delete from public.neo_cliente_sync_log;
  p := public.cliente_neo_preparar(t); c := array(select jsonb_array_elements_text(p->'cnpjs'));
  perform public.cliente_neo_salvar((p->>'log_id')::bigint, c, '[]'::jsonb, c);
  delete from public.neo_cliente_sync_log;
  p := public.cliente_neo_preparar(t); c := array(select jsonb_array_elements_text(p->'cnpjs'));
  assert cardinality(c) = 2 and (select bool_and(lote_max = 2) from public.cliente_neo where cnpj = any(c)), 'os 2 restantes saem juntos';
  perform public.cliente_neo_falhou((p->>'log_id')::bigint, c, null, null, null, 'Falha de rede: TypeError');
  assert (select bool_and(lote_max = 2) from public.cliente_neo where cnpj = any(c)), 'erro de rede não divide o lote';
  delete from public.neo_cliente_sync_log;
  perform public.cliente_neo_salvar((public.cliente_neo_preparar(t)->>'log_id')::bigint, c, '[]'::jsonb, c);
  delete from public.neo_cliente_sync_log;
  assert public.cliente_neo_preparar(t)->>'motivo' = 'fila_vazia', 'fila vazia';
  assert not exists (select 1 from public.neo_cliente_sync_log), 'sem log quando não chama';
end $$;

-- 5) RPCs do painel: consultor só vê CNPJ dele; inativo não é dono; carteira só p/ gestor
do $$
begin
  delete from public.cliente_neo;
  insert into public.cliente_neo (cnpj, situacao, responsaveis, consultado_em) values
    ('99000000000310', 'cliente', '[{"estrutura_usuario_id":990000001,"nome":"Zz Nome NEO","equipe":"Zz Eq","ativo":true},{"estrutura_usuario_id":990000002,"nome":"Zz Inativo","ativo":false}]', now()),
    ('99000000000230', 'cliente', '[{"estrutura_usuario_id":990000002,"nome":"Zz Inativo","ativo":false}]', now()),
    ('99000000000159', 'nao_encontrado', '[]', now());
  execute 'set local role authenticated';
  perform set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-0000-0000-00000000ef03', 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000ef03', true);
  assert (select count(*) from public.cliente_neo_marcas(array['99000000000310','99000000000230','99000000000159'])) = 1,
    'consultor: só o CNPJ do lead dele (zcn:1)';
  assert (select donos = '[{"eu":990000001,"profile_id":"00000000-0000-0000-0000-00000000ef03","nome":"Zz CnCons","equipe":"Zz Eq"}]'::jsonb
            from public.cliente_neo_marcas(array['99000000000310'])), 'dono com o nome do painel; inativo fora';
  begin perform public.cliente_neo_carteira(); assert false, 'consultor não lê a carteira'; exception when assert_failure then raise; when others then null; end;
  begin perform public.cliente_neo_marcas(array(select lpad(g::text, 14, '0') from generate_series(1, 501) g)); assert false, 'mais de 500';
  exception when assert_failure then raise; when others then null; end;
  begin perform public.cliente_neo_preparar(); assert false, 'authenticated não chama preparar';
  exception when assert_failure then raise; when insufficient_privilege then null; end;
  perform set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-0000-0000-00000000ef01', 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000ef01', true);
  assert (select count(*) from public.cliente_neo_marcas(array['99000000000310','99000000000230','99000000000159'])) = 3, 'admin vê todos';
  assert (select donos = '[]'::jsonb from public.cliente_neo_marcas(array['99000000000230'])), 'só inativo = sem dono';
  assert (select clientes = 1 and nome = 'Zz CnCons' from public.cliente_neo_carteira() where eu = 990000001), 'carteira por consultor';
  assert (select clientes = 1 and nome = 'Sem dono' from public.cliente_neo_carteira() where eu is null), 'carteira: sem dono';
  execute 'reset role';
end $$;
do $$ begin raise exception 'RESULTADO: ok (§181)'; end $$;
```

- [ ] **Step 3: Escrever a migration**

`supabase/migrations/20261130130000_cliente_neo.sql` (a `consulta_espera_s` abaixo = a da `20261127120000` + o log novo + a regra do `Retry-After`; se o Step 1 mostrou algo a mais no ar, juntar aqui):

```sql
-- §181 Consulta Cliente no NEO, parte A: base + lote noturno.
-- Spec: docs/superpowers/specs/2026-11-30-consulta-cliente-neo-design.md. Sem drop (conector Supabase).
create table if not exists public.cliente_neo (
  cnpj text primary key check (cnpj ~ '^[0-9]{14}$'),
  situacao text check (situacao in ('cliente', 'nao_encontrado', 'ambiguo')),   -- null = nunca consultado
  neo_cliente_id bigint, nome text, cidade text, uf text, tags text, classificacao text, atualizado_neo_em timestamptz,
  responsaveis jsonb not null default '[]'::jsonb,   -- [{estrutura_usuario_id, nome, equipe, ativo}]
  consultado_em timestamptz, proxima_em timestamptz,
  lead_em timestamptz,   -- lead mais novo com este CNPJ: ordena a 1ª carga
  lote_max smallint      -- depois de 400/413/422/504: este CNPJ só vai em lote deste tamanho (busca pela metade)
);
create index if not exists idx_cliente_neo_fila on public.cliente_neo (proxima_em nulls first);
alter table public.cliente_neo enable row level security;
revoke all on public.cliente_neo from anon, authenticated;

create table if not exists public.neo_cliente_sync_log (
  id bigserial primary key,
  comecou_em timestamptz not null default clock_timestamp(),
  terminou_em timestamptz,
  lote int not null, ok boolean, http int, codigo text, retry_after_s int,
  vieram int, nao_encontrados int, erro text   -- sem token, sem corpo da resposta
);
create index if not exists idx_neo_cliente_log_comecou on public.neo_cliente_sync_log (comecou_em desc);
alter table public.neo_cliente_sync_log enable row level security;
revoke all on public.neo_cliente_sync_log from anon, authenticated;

-- Vaga única na Xeotech (pedidos §166/§170 + clientes §181): fim da última + 130 s, 2 nos últimos 10 min,
-- minutos dos crons de pedidos e o Retry-After do último 429 da consulta de clientes.
create or replace function public.consulta_espera_s(p_agora timestamptz default now()) returns int
language plpgsql stable security definer set search_path = public as $$
declare v_fim timestamptz; v_2a timestamptz; v_ret timestamptz; m timestamptz; h int; mi int; espera numeric := 0;
begin
  with c as (
    select comecou_em, coalesce(terminou_em, comecou_em + interval '100 seconds') fim
      from public.neo_pedidos_sync_log where comecou_em > p_agora - interval '15 minutes'
    union all
    select comecou_em, coalesce(terminou_em, comecou_em + interval '100 seconds')
      from public.neo_consulta_log where comecou_em > p_agora - interval '15 minutes'
    union all
    select comecou_em, coalesce(terminou_em, comecou_em + interval '100 seconds')
      from public.neo_cliente_sync_log where comecou_em > p_agora - interval '15 minutes')
  select (select max(fim) from c),
         (select comecou_em from c where comecou_em > p_agora - interval '10 minutes' order by comecou_em desc offset 1 limit 1)
    into v_fim, v_2a;
  espera := greatest(espera, extract(epoch from v_fim + interval '130 seconds' - p_agora));
  espera := greatest(espera, extract(epoch from v_2a + interval '10 minutes' - p_agora));
  select max(coalesce(terminou_em, comecou_em) + make_interval(secs => retry_after_s)) into v_ret
    from public.neo_cliente_sync_log where retry_after_s > 0 and comecou_em > p_agora - interval '2 hours';
  espera := greatest(espera, extract(epoch from v_ret - p_agora));
  for m in select generate_series(date_trunc('minute', p_agora - interval '1 minute'), p_agora + interval '3 minutes', interval '1 minute') loop
    h := extract(hour from m at time zone 'UTC'); mi := extract(minute from m at time zone 'UTC');
    if (mi in (3, 8, 38) or (mi % 10 = 3 and (h <= 1 or h >= 11)))
       and m between p_agora - interval '30 seconds' and p_agora + interval '150 seconds' then
      espera := greatest(espera, extract(epoch from m + interval '160 seconds' - p_agora));
    end if;
  end loop;
  return greatest(0, ceil(espera))::int;
end $$;

-- Fila: CNPJs válidos (DV conferido) de leads, Renovação, clientes e produção. Rodada 1x/noite pelo cron.
create or replace function public.cliente_neo_semear() returns int
language sql security definer set search_path = public as $$
  with s as (
    select regexp_replace(coalesce(cnpj, ''), '[^0-9]', '', 'g') as cnpj, criado_em_lead as lead_em from public.leads
    union all select cnpj_digits, null from public.renovacao_carteira
    union all select cnpj_digits, null from public.clientes
    union all select regexp_replace(coalesce(cnpj, ''), '[^0-9]', '', 'g'), null from public.producao_pedidos_neo),
  v as (select cnpj, max(lead_em) as lead_em from s where public.leads_cnpj_valido(cnpj) group by cnpj),
  ins as (
    insert into public.cliente_neo as c (cnpj, lead_em) select cnpj, lead_em from v
    on conflict (cnpj) do update set lead_em = excluded.lead_em
      where excluded.lead_em is not null and excluded.lead_em is distinct from c.lead_em
    returning 1)
  select count(*)::int from ins;
$$;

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
    select c.cnpj, row_number() over (order by c.lote_max nulls last, c.proxima_em nulls first, c.lead_em desc nulls last, c.cnpj) as ord
      from public.cliente_neo c where c.proxima_em is null or c.proxima_em <= v_agora
     order by ord limit v_tam) x;
  if v_cnpjs is null then return jsonb_build_object('ok', false, 'motivo', 'fila_vazia'); end if;
  insert into public.neo_cliente_sync_log (comecou_em, lote) values (v_agora, cardinality(v_cnpjs)) returning id into v_log;
  return jsonb_build_object('ok', true, 'log_id', v_log, 'cnpjs', to_jsonb(v_cnpjs));
end $$;

create or replace function public.cliente_neo_salvar(p_log_id bigint, p_cnpjs text[], p_dados jsonb, p_nao_encontrados text[]) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_agora timestamptz := clock_timestamp(); v_vieram text[]; v_nao text[] := coalesce(p_nao_encontrados, '{}'); n_cli int; n_nao int; n_fora int;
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
  return jsonb_build_object('clientes', n_cli, 'nao_encontrados', n_nao, 'sem_resposta', n_fora);
end $$;

-- Falha: fecha o log; 400/413/422/504 dividem o lote (lote_max = metade); com 1 CNPJ, ambíguo volta em 30 dias e o resto amanhã.
create or replace function public.cliente_neo_falhou(p_log_id bigint, p_cnpjs text[], p_http int, p_codigo text, p_retry_after_s int, p_erro text) returns void
language plpgsql security definer set search_path = public as $$
declare v_agora timestamptz := clock_timestamp();
begin
  update public.neo_cliente_sync_log set ok = false, http = p_http, codigo = left(p_codigo, 60), retry_after_s = p_retry_after_s,
      erro = left(p_erro, 500), terminou_em = v_agora
   where id = p_log_id;
  if p_http is null or p_http not in (400, 413, 422, 504) then return; end if;
  if cardinality(p_cnpjs) <= 1 then
    update public.cliente_neo set lote_max = null,
        situacao = case when p_codigo = 'CADASTRO_AMBIGUO' then 'ambiguo' else situacao end,
        consultado_em = case when p_codigo = 'CADASTRO_AMBIGUO' then v_agora else consultado_em end,
        proxima_em = v_agora + case when p_codigo = 'CADASTRO_AMBIGUO' then interval '30 days' else interval '1 day' end
     where cnpj = any(p_cnpjs);
  else
    update public.cliente_neo set lote_max = greatest(1, cardinality(p_cnpjs) / 2) where cnpj = any(p_cnpjs);
  end if;
end $$;

-- Painel: marcas por CNPJ. Gestor vê qualquer um; consultor só CNPJ de lead ou da Renovação dele.
create or replace function public.cliente_neo_marcas(p_cnpjs text[])
returns table(cnpj text, situacao text, donos jsonb, consultado_em timestamptz)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare v_uid uuid := auth.uid(); v_gestor boolean;
begin
  if v_uid is null then raise exception 'Entre no painel.'; end if;
  if coalesce(cardinality(p_cnpjs), 0) > 500 then raise exception 'No máximo 500 CNPJs por chamada.'; end if;
  v_gestor := coalesce(public.get_my_role(), '') in ('admin', 'supervisor');
  return query
  select c.cnpj, c.situacao,
         coalesce((select jsonb_agg(jsonb_build_object('eu', (r.x->>'estrutura_usuario_id')::bigint, 'profile_id', cn.profile_id,
                     'nome', coalesce(p.nome, r.x->>'nome'), 'equipe', r.x->>'equipe') order by r.ord)
                     from jsonb_array_elements(c.responsaveis) with ordinality r(x, ord)
                     left join public.consultor_neo cn on cn.neo_usuario_id = (r.x->>'estrutura_usuario_id')::bigint
                     left join public.profiles p on p.id = cn.profile_id
                    where coalesce((r.x->>'ativo')::boolean, true)), '[]'::jsonb),
         c.consultado_em
    from public.cliente_neo c
   where c.cnpj = any(p_cnpjs)
     and (v_gestor
       or exists (select 1 from public.leads l where l.dono_id = v_uid and regexp_replace(coalesce(l.cnpj, ''), '[^0-9]', '', 'g') = c.cnpj)
       or exists (select 1 from public.renovacao_carteira rc where rc.consultor_id = v_uid and rc.cnpj_digits = c.cnpj));
end $$;

-- Painel: carteira no NEO por consultor, entre os clientes do painel; linha eu = null = sem dono ativo.
create or replace function public.cliente_neo_carteira()
returns table(eu bigint, profile_id uuid, nome text, equipe text, clientes int, na_renovacao int)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  if coalesce(public.get_my_role(), '') not in ('admin', 'supervisor') then raise exception 'Só admin e supervisor.'; end if;
  return query
  with cli as (
    select c.cnpj, c.responsaveis, exists (select 1 from public.renovacao_carteira rc where rc.cnpj_digits = c.cnpj and rc.na_base) as na_rn
      from public.cliente_neo c where c.situacao = 'cliente'),
  resp as (
    select cli.cnpj, cli.na_rn, (x->>'estrutura_usuario_id')::bigint as eu, x->>'nome' as nome_neo, x->>'equipe' as equipe
      from cli cross join lateral jsonb_array_elements(cli.responsaveis) x where coalesce((x->>'ativo')::boolean, true)),
  sem as (select cli.cnpj, cli.na_rn from cli where not exists (select 1 from resp where resp.cnpj = cli.cnpj))
  select * from (
    select resp.eu, cn.profile_id, coalesce(max(p.nome), max(resp.nome_neo)), max(resp.equipe),
           count(distinct resp.cnpj)::int, (count(distinct resp.cnpj) filter (where resp.na_rn))::int
      from resp left join public.consultor_neo cn on cn.neo_usuario_id = resp.eu left join public.profiles p on p.id = cn.profile_id
     group by resp.eu, cn.profile_id
    union all
    select null::bigint, null::uuid, 'Sem dono', null, count(*)::int, (count(*) filter (where sem.na_rn))::int from sem having count(*) > 0
  ) t order by 5 desc, 3;
end $$;

revoke all on function public.consulta_espera_s(timestamptz) from public, anon, authenticated;
revoke all on function public.cliente_neo_semear() from public, anon, authenticated;
revoke all on function public.cliente_neo_preparar(timestamptz) from public, anon, authenticated;
revoke all on function public.cliente_neo_salvar(bigint, text[], jsonb, text[]) from public, anon, authenticated;
revoke all on function public.cliente_neo_falhou(bigint, text[], int, text, int, text) from public, anon, authenticated;
grant execute on function public.cliente_neo_semear(), public.cliente_neo_preparar(timestamptz),
  public.cliente_neo_salvar(bigint, text[], jsonb, text[]), public.cliente_neo_falhou(bigint, text[], int, text, int, text) to service_role;
revoke all on function public.cliente_neo_marcas(text[]) from public, anon;
revoke all on function public.cliente_neo_carteira() from public, anon;
grant execute on function public.cliente_neo_marcas(text[]), public.cliente_neo_carteira() to authenticated;

select public.cliente_neo_semear();   -- 1ª carga da fila (~10 mil CNPJs em 30/11)
```

- [ ] **Step 4: Mostrar ao Rafael e pedir ok para aplicar em produção**

Dizer: "vou criar 2 tabelas e 6 funções, trocar a `consulta_espera_s` (mesma regra + log novo + Retry-After) e encher a fila (~10 mil CNPJs). Nada chama a Xeotech ainda." Com o ok, aplicar pelo conector (`execute_sql`) o arquivo entre `begin;` e `commit;`.
Expected: sem erro.

- [ ] **Step 5: Rodar a verificação**

Rodar `supabase/tests/cliente_neo_check.sql` inteiro pelo conector (termina em rollback).
Expected: erro `RESULTADO: ok (§181)`. Outro erro = corrigir (nova migration `create or replace`, com ok) ou corrigir a verificação se ela é que estava errada; registrar a decisão.

- [ ] **Step 6: Conferir a fila (só leitura)**

```sql
select count(*) total, count(*) filter (where lead_em is not null) de_lead from public.cliente_neo;
select public.consulta_espera_s(now());
```
Expected: total na casa de 10 mil; `consulta_espera_s` volta número ≥ 0 (a §170 segue funcionando).

- [ ] **Step 7: Commit (mostrar a mensagem e esperar o Rafael)**

```
feat(banco): §181 fila e RPCs da Consulta Cliente no NEO

cliente_neo (fila + resultado) e neo_cliente_sync_log. consulta_espera_s passa a
contar o log novo e o Retry-After. cliente_neo_preparar/salvar/falhou para a Edge
Function; cliente_neo_marcas e cliente_neo_carteira para o painel.
```
Arquivos: `supabase/migrations/20261130130000_cliente_neo.sql`, `supabase/tests/cliente_neo_check.sql`.

---

### Task 2: Edge Function `sync-clientes-neo`

**Files:**
- Create: `supabase/functions/sync-clientes-neo/clientes.ts`
- Create: `supabase/functions/sync-clientes-neo/clientes.test.ts`
- Create: `supabase/functions/sync-clientes-neo/index.ts`

**Interfaces:**
- Consumes (Task 1): `cliente_neo_preparar()`, `cliente_neo_salvar(p_log_id, p_cnpjs, p_dados, p_nao_encontrados)`, `cliente_neo_falhou(p_log_id, p_cnpjs, p_http, p_codigo, p_retry_after_s, p_erro)`.
- Produces: `recortar(j: unknown): { dados: Cliente[]; nao_encontrados: string[] } | null`; `codigoErro(corpo: string): string | null`; `segundos(h: string | null): number | null`; `textoErro(status: number, codigo: string | null, retry: string | null): string`; `ocultarToken`, `erroSeguro` (cópias da §170).
- Chamada só pelo cron, header `x-cron-secret` = secret `SYNC_CRON_SECRET` (já existe, o mesmo da `sync-pedidos-neo`).

- [ ] **Step 1: Escrever os testes (vão falhar: o arquivo não existe)**

`supabase/functions/sync-clientes-neo/clientes.test.ts`:

```ts
// Testes da sync-clientes-neo (§181). Rodar: node --experimental-strip-types --test supabase/functions/sync-clientes-neo/clientes.test.ts
// DADOS FICTÍCIOS (repo público).
import { test } from "node:test";
import assert from "node:assert/strict";
import { codigoErro, erroSeguro, ocultarToken, recortar, segundos, textoErro } from "./clientes.ts";

const RESP = {
  requestId: "zz-req", totalRegistros: 1,
  dados: [{
    id: 1001, cpfCnpj: "99000000000159", nome: "Zz Empresa", cep: "12345678", logradouro: "Rua Zz Secreta", numero: "1", complemento: null,
    bairro: "Bairro Zz", cidade: "Zz Cidade", estado: "SP", inscricaoEstadual: "IE-ZZ", tags: "#CLIENTE", observacao: "obs secreta zz",
    dataHoraAtualizacao: "2026-10-05T08:00:00", classificacao: "Cliente", enriquecido: true,
    pessoas: [{ id: 1, nome: "Zz Pessoa", cpf: "CPF-ZZ", rg: "RG-ZZ", email: "zz@teste.invalid", celular: "11900000099", nascimento: "2000-01-01", papel: "x" }],
    responsaveis: [{ id: 5, funcao: "Dono", usuarioId: 7, nome: "Zz Resp", login: "zz.login", estruturaUsuarioId: 990000001, ativo: true, equipeId: 3, equipeNome: "Zz Eq" }],
    contatos: [{ id: 1, tipo: "Celular", valor: "11900000098" }], vencimentos: [{ id: 1, dia: 10, apartir: "2026-01-01", ate: null }],
  }],
  cnpjsNaoEncontradosOuNaoAutorizados: ["99000000000230"],
};

test("recortar guarda só o básico e os responsáveis", () => {
  const r = recortar(RESP)!;
  assert.deepEqual(r.nao_encontrados, ["99000000000230"]);
  assert.deepEqual(r.dados, [{
    cnpj: "99000000000159", neo_cliente_id: 1001, nome: "Zz Empresa", cidade: "Zz Cidade", uf: "SP", tags: "#CLIENTE",
    classificacao: "Cliente", atualizado_neo_em: "2026-10-05T08:00:00",
    responsaveis: [{ estrutura_usuario_id: 990000001, nome: "Zz Resp", equipe: "Zz Eq", ativo: true }],
  }]);
  const s = JSON.stringify(r);
  for (const proibido of ["Zz Pessoa", "CPF-ZZ", "RG-ZZ", "zz@teste.invalid", "11900000099", "11900000098", "12345678", "Rua Zz Secreta",
    "Bairro Zz", "IE-ZZ", "obs secreta zz", "zz.login", "2000-01-01", "apartir"]) assert.ok(!s.includes(proibido), `não guarda ${proibido}`);
});

test("recortar: máscara, responsável vazio e lista de não encontrados ausente", () => {
  const r = recortar({ dados: [{ cpfCnpj: "99.000.000/0001-59", responsaveis: [{}] }] })!;
  assert.equal(r.dados[0].cnpj, "99000000000159");
  assert.deepEqual(r.dados[0].responsaveis, [{ estrutura_usuario_id: null, nome: null, equipe: null, ativo: true }]);
  assert.deepEqual(r.nao_encontrados, []);
});

test("recortar: sem lista dados é resposta inválida", () => {
  assert.equal(recortar({ codigo: "ERRO_INTERNO" }), null);
  assert.equal(recortar(null), null);
  assert.equal(recortar({ dados: "x" }), null);
});

test("erros: código, Retry-After e texto sem token nem corpo", () => {
  assert.equal(codigoErro('{"codigo":"LIMITE_ITENS","mensagem":"Uma coleção excedeu 5.000 itens."}'), "LIMITE_ITENS");
  assert.equal(codigoErro("<html>erro com dado</html>"), null);
  assert.equal(segundos("120"), 120);
  assert.equal(segundos(null), null);
  assert.equal(segundos("abc"), null);
  assert.equal(textoErro(429, "LIMITE_API", "120"), "HTTP 429 LIMITE_API (Retry-After 120s)");
  assert.equal(textoErro(500, null, null), "HTTP 500");
  assert.equal(ocultarToken("falhou em /consulta/tok123", "tok123"), "falhou em /consulta/***");
  const e = new TypeError("error sending request for url (https://api.xeotech.com.br/api/v1/clientes/consulta/tok123)");
  assert.equal(erroSeguro(e, "tok123"), "Falha de rede: TypeError");
});
```

- [ ] **Step 2: Rodar e ver falhar**

Run: `node --experimental-strip-types --test supabase/functions/sync-clientes-neo/clientes.test.ts`
Expected: FAIL com `Cannot find module` (`clientes.ts` não existe).

- [ ] **Step 3: Escrever `clientes.ts`**

```ts
// Funções puras da sync-clientes-neo (§181). Sem rede, testadas em clientes.test.ts.
// shortcut: ocultarToken/erroSeguro copiados de ../consulta-pedido-neo/consulta.ts porque o deploy pelo conector
// envia só esta pasta; juntar num _shared/ se o deploy passar a ser pela CLI.
export function ocultarToken(msg: string, token: string): string {
  if (!token) return String(msg);
  let out = String(msg).split(token).join("***");
  const cod = encodeURIComponent(token);
  if (cod !== token) out = out.split(cod).join("***");
  return out;
}
// Erro de rede (fetch) carrega a URL com o token: registra só o nome.
export function erroSeguro(e: unknown, token: string): string {
  const nome = (e as Error)?.name;
  if (nome === "TypeError" || nome === "TimeoutError" || nome === "AbortError") return `Falha de rede: ${nome}`;
  return ocultarToken(String((e as Error)?.message ?? e), token).slice(0, 500);
}

type Obj = Record<string, unknown>;
const o = (v: unknown): Obj => (v && typeof v === "object" ? v as Obj : {});
const txt = (v: unknown): string | null => (v === null || v === undefined || v === "" ? null : String(v));
const num = (v: unknown): number | null => (v === null || v === undefined || v === "" || isNaN(Number(v)) ? null : Number(v));
const dig = (v: unknown): string => String(v ?? "").replace(/\D/g, "");

export type Cliente = {
  cnpj: string; neo_cliente_id: number | null; nome: string | null; cidade: string | null; uf: string | null;
  tags: string | null; classificacao: string | null; atualizado_neo_em: string | null;
  responsaveis: { estrutura_usuario_id: number | null; nome: string | null; equipe: string | null; ativo: boolean }[];
};
// Recorte: pessoas, endereço, IE, observação, contatos, vencimentos e login NUNCA passam daqui.
export function recortar(j: unknown): { dados: Cliente[]; nao_encontrados: string[] } | null {
  const r = o(j);
  if (!Array.isArray(r.dados)) return null;
  return {
    dados: r.dados.map((c0) => {
      const c = o(c0);
      return {
        cnpj: dig(c.cpfCnpj), neo_cliente_id: num(c.id), nome: txt(c.nome), cidade: txt(c.cidade), uf: txt(c.estado),
        tags: txt(c.tags), classificacao: txt(c.classificacao), atualizado_neo_em: txt(c.dataHoraAtualizacao),
        responsaveis: (Array.isArray(c.responsaveis) ? c.responsaveis : []).map((x0) => {
          const x = o(x0);
          return { estrutura_usuario_id: num(x.estruturaUsuarioId), nome: txt(x.nome), equipe: txt(x.equipeNome), ativo: x.ativo !== false };
        }),
      };
    }),
    nao_encontrados: (Array.isArray(r.cnpjsNaoEncontradosOuNaoAutorizados) ? r.cnpjsNaoEncontradosOuNaoAutorizados : []).map(dig),
  };
}
export function codigoErro(corpo: string): string | null {
  try { return txt(o(JSON.parse(corpo)).codigo)?.slice(0, 60) ?? null; } catch { return null; }
}
export function segundos(h: string | null): number | null {
  if (h === null || h.trim() === "") return null;
  const n = Number(h);
  return Number.isFinite(n) && n >= 0 ? Math.ceil(n) : null;
}
// O log leva só status e código: o corpo pode ter dado do cliente.
export function textoErro(status: number, codigo: string | null, retry: string | null): string {
  return `HTTP ${status}${codigo ? " " + codigo : ""}${retry ? ` (Retry-After ${retry}s)` : ""}`;
}
```

- [ ] **Step 4: Rodar e ver passar**

Run: `node --experimental-strip-types --test supabase/functions/sync-clientes-neo/clientes.test.ts`
Expected: PASS, 4/4.

- [ ] **Step 5: Escrever `index.ts`**

```ts
// Edge Function: sync-clientes-neo — §181. Consulta Cliente da Xeotech em lote, só de madrugada (pg_cron */5 2-9 UTC).
// Spec: docs/superpowers/specs/2026-11-30-consulta-cliente-neo-design.md. Publicar com verify_jwt = false (chamada pelo cron).
// Vaga, fila e lote: RPC cliente_neo_preparar (mesma trava e mesma vaga da §170).
// Token: secret NEO_EXPORT_TOKEN (Proprietário); vai na URL, então nunca entra em log nem resposta.
import { createClient } from "npm:@supabase/supabase-js@2";
import { codigoErro, erroSeguro, recortar, segundos, textoErro } from "./clientes.ts";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
function iguais(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
type Prep = { ok?: boolean; motivo?: string; espera_s?: number; log_id?: number; cnpjs?: string[] };

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ ok: false, erro: "Método não permitido." }, 405);
  const cronSecret = Deno.env.get("SYNC_CRON_SECRET") ?? "";
  if (!cronSecret || !iguais(req.headers.get("x-cron-secret") ?? "", cronSecret)) return json({ ok: false, erro: "Não autorizado." }, 401);

  const admin = createClient(Deno.env.get("SUPABASE_URL") ?? "", Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "", { auth: { persistSession: false } });
  const { data, error } = await admin.rpc("cliente_neo_preparar");
  if (error) return json({ ok: false, erro: "preparar: " + error.message }, 500);
  const p = (data ?? {}) as Prep;
  if (!p.ok) return json({ ok: false, motivo: p.motivo, espera_s: p.espera_s });

  const token = Deno.env.get("NEO_EXPORT_TOKEN") ?? "";
  const cnpjs = p.cnpjs ?? [];
  const falhou = (http: number | null, codigo: string | null, retry: number | null, erro: string) =>
    admin.rpc("cliente_neo_falhou", { p_log_id: p.log_id, p_cnpjs: cnpjs, p_http: http, p_codigo: codigo, p_retry_after_s: retry, p_erro: erro });
  try {
    if (!token) throw new Error("Secret NEO_EXPORT_TOKEN ausente.");
    const resp = await fetch(`https://api.xeotech.com.br/api/v1/clientes/consulta/${encodeURIComponent(token)}`, {
      method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ cnpjs }), signal: AbortSignal.timeout(30_000),
    });
    const texto = await resp.text();
    const retry = resp.headers.get("Retry-After");
    if (!resp.ok) {
      const codigo = codigoErro(texto);
      await falhou(resp.status, codigo, segundos(retry), textoErro(resp.status, codigo, retry));
      return json({ ok: false, http: resp.status, codigo });
    }
    let j: unknown;
    try { j = JSON.parse(texto); } catch { throw new Error(`Resposta não é JSON (HTTP ${resp.status}).`); }
    const r = recortar(j);
    if (!r) throw new Error(`Resposta sem a lista dados (HTTP ${resp.status}).`);
    const { data: salvo, error: eSalvar } = await admin.rpc("cliente_neo_salvar", {
      p_log_id: p.log_id, p_cnpjs: cnpjs, p_dados: r.dados, p_nao_encontrados: r.nao_encontrados,
    });
    if (eSalvar) throw new Error("Erro ao gravar: " + eSalvar.message);
    return json({ ok: true, lote: cnpjs.length, ...(salvo as Record<string, unknown>) });
  } catch (e) {
    await falhou(null, null, null, erroSeguro(e, token));
    return json({ ok: false, erro: erroSeguro(e, token) });
  }
});
```

- [ ] **Step 6: Conferir que nenhum log/resposta leva o token ou a URL**

Run: `grep -n "console\.\|token" supabase/functions/sync-clientes-neo/index.ts`
Expected: nenhum `console.`; `token` só em `Deno.env.get`, no `fetch` e dentro de `erroSeguro(e, token)`.

- [ ] **Step 7: Commit (mostrar a mensagem e esperar o Rafael)**

```
feat(edge): §181 sync-clientes-neo (Consulta Cliente em lote de madrugada)

Prepara o lote no banco, chama a Consulta Cliente da Xeotech com o token
Proprietário e grava só o básico + responsáveis. Erros vão ao log só com
status e código, sem token e sem corpo.
```
Arquivos: os 3 de `supabase/functions/sync-clientes-neo/`.

---

### Task 3: Deploy, 1ª chamada real e crons

**Files:**
- Create: `supabase/migrations/20261130130100_cliente_neo_cron.sql`

**Interfaces:**
- Consumes: Edge Function da Task 2; funções da Task 1 no banco; secrets `SYNC_CRON_SECRET` e `NEO_EXPORT_TOKEN` (já existem; conferir só o nome, nunca o valor); vault `sync_producao_cron_secret` (já existe).

- [ ] **Step 1: Confirmar o perfil do token com o Rafael**

Perguntar: "O `NEO_EXPORT_TOKEN` é de usuário PROPRIETARIO (ou com CLIENTE_CARTEIRA_VER_TUDO)? Se não for, 'não encontrado' vira 'não é seu' e o selo fica errado." Só seguir com "sim".

- [ ] **Step 2: Publicar a Edge Function (com ok do Rafael)**

Conferir o `verify_jwt` da `sync-pedidos-neo` (`get_edge_function`) e usar o mesmo (esperado `false`). Com o ok, publicar `sync-clientes-neo` pelo conector (`deploy_edge_function`, arquivos `index.ts` e `clientes.ts`).
Expected: função `ACTIVE`, versão 1.

- [ ] **Step 3: Teste de segurança sem chamar a Xeotech**

```sql
select net.http_post(url := 'https://mdgfboijyqfkggcrhptn.supabase.co/functions/v1/sync-clientes-neo', body := '{}'::jsonb, timeout_milliseconds := 10000);
-- alguns segundos depois:
select status_code, content from net._http_response order by id desc limit 1;
```
Expected: `401` e `Não autorizado.`

- [ ] **Step 4: 1ª chamada real (com ok do Rafael, fora dos minutos :03/:08/:38, de preferência de madrugada)**

```sql
select net.http_post(url := 'https://mdgfboijyqfkggcrhptn.supabase.co/functions/v1/sync-clientes-neo',
  headers := jsonb_build_object('Content-Type','application/json',
    'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'sync_producao_cron_secret')),
  body := '{}'::jsonb, timeout_milliseconds := 60000);
```
Depois (sem expor CNPJ nem nome fora do chat):
```sql
select status_code, left(content, 300) from net._http_response order by id desc limit 1;
select id, lote, ok, http, codigo, vieram, nao_encontrados, erro, terminou_em - comecou_em dur from public.neo_cliente_sync_log order by id desc limit 1;
select situacao, count(*), count(*) filter (where jsonb_array_length(responsaveis) > 0) com_resp from public.cliente_neo where consultado_em is not null group by 1;
select count(*) filter (where r->>'estrutura_usuario_id' is null) sem_id, count(*) filter (where r->>'equipe' is null) sem_equipe, count(*) total
  from public.cliente_neo, jsonb_array_elements(responsaveis) r where situacao = 'cliente';
```
Expected: `ok = true`, `http = 200`, `vieram + nao_encontrados ≤ 50`; `sem_id` = 0 (se `estrutura_usuario_id` ou `equipe` vierem todos nulos, a doc errou o nome do campo: parar, ajustar o `recortar` e republicar). Conferir 1 CNPJ conhecido com o Rafael: o dono bate com o NEO?

- [ ] **Step 5: Escrever o arquivo dos crons**

`supabase/migrations/20261130130100_cliente_neo_cron.sql`:

```sql
-- §181: fila 1x/noite (22:50 SP) e lote de 5 em 5 min das 23h às 07h SP (UTC 2-9). A vaga é do banco (consulta_espera_s).
select cron.schedule('cliente-neo-semear', '50 1 * * *', $job$ select public.cliente_neo_semear(); $job$);
select cron.schedule('cliente-neo-lote', '*/5 2-9 * * *', $job$
  select net.http_post(url := 'https://mdgfboijyqfkggcrhptn.supabase.co/functions/v1/sync-clientes-neo',
    headers := jsonb_build_object('Content-Type','application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'sync_producao_cron_secret')),
    body := '{}'::jsonb, timeout_milliseconds := 60000);
$job$);
```

- [ ] **Step 6: Ligar os crons (com ok do Rafael)**

Com o ok, aplicar pelo conector entre `begin;`/`commit;`. Conferir:
```sql
select jobid, jobname, schedule, active from cron.job where jobname like 'cliente-neo-%';
```
Expected: 2 jobs ativos com os horários acima.

- [ ] **Step 7: Na manhã seguinte, conferir a 1ª noite (só leitura)**

```sql
select count(*) chamadas, count(*) filter (where ok) ok, sum(lote) cnpjs,
       string_agg(distinct coalesce(http::text, 'rede') || ' ' || coalesce(codigo, ''), ', ') filter (where not ok) erros
  from public.neo_cliente_sync_log where comecou_em > now() - interval '12 hours';
```
Expected: dezenas de chamadas, quase todas ok, ~2.500–3.000 CNPJs; os logs da §166 sem aumento de 429.

- [ ] **Step 8: Commit (mostrar a mensagem e esperar o Rafael)**

```
feat(cron): §181 fila e lote noturno da Consulta Cliente no NEO
```
Arquivo: `supabase/migrations/20261130130100_cliente_neo_cron.sql`.

---

### Task 4: Painel — selo no lead, coluna/filtro/quadro na Renovação

**Files:**
- Modify: `_template.html` (bloco novo antes de `/* ============ RENOVAÇÃO — §143`; `RN_FILTROS`, `rnFiltrosVazios`, `rnPassaFiltros`, `rnChipsHtml`, `rnLinhaHtml`, `rnRenderCarteira`, `rnCarregar`, `rnAplicarPermissao`, marcação de `#rnCarteira`; `kbCard`, `kbFichaHtml`, `kbCarregar`, `kbAbrirFicha`)
- Create: `test_cliente_neo.js`

**Interfaces:**
- Consumes (Task 1): RPC `cliente_neo_marcas({p_cnpjs})` → `[{cnpj, situacao, donos:[{eu, profile_id, nome, equipe}], consultado_em}]`; RPC `cliente_neo_carteira()` → `[{eu, profile_id, nome, equipe, clientes, na_renovacao}]`.
- Produces (painel): `cnEstado`, `cnDig(c)`, `cnCarregarMarcas(cnpjs) → Promise<boolean>` (true = trouxe algo novo), `cnMarca(c)`, `cnGrupo(m, consultorId) → 'meu'|'outro'|'sem'|'nao'|'pendente'`, `cnSeloHtml(m)`, `cnDonoTexto(m)`, `cnDataBR(iso)`; filtros `neo` e `neoDono` da Renovação; `rnNeoQuadroHtml(lista, ativo)`.

- [ ] **Step 1: Escrever o teste jsdom (vai falhar: `cnDig` não existe)**

`test_cliente_neo.js`:

```js
// Testa a §181 (Consulta Cliente no NEO, parte A): selo no lead, coluna/filtro/quadro da Renovação. DADOS FICTÍCIOS.
require('./renovacao_test_harness.js').rodar(`
  rnHoje = () => '2026-11-30'; rnHoraSP = () => '16:00';
  const K = (n) => '9900000000' + n;   // CNPJs fictícios
  const M = {
    [K('0159')]: { cnpj: K('0159'), situacao: 'cliente', donos: [{ eu: 11, profile_id: 'u-a', nome: 'Zza Teste', equipe: 'Zz Eq' }], consultado_em: '2026-11-30T05:00:00Z' },
    [K('0230')]: { cnpj: K('0230'), situacao: 'cliente', donos: [{ eu: 22, profile_id: null, nome: 'Zz Outro NEO', equipe: null }], consultado_em: '2026-11-30T05:00:00Z' },
    [K('0310')]: { cnpj: K('0310'), situacao: 'cliente', donos: [], consultado_em: '2026-11-30T05:00:00Z' },
    [K('0400')]: { cnpj: K('0400'), situacao: 'nao_encontrado', donos: [], consultado_em: '2026-11-30T05:00:00Z' },
    [K('0582')]: { cnpj: K('0582'), situacao: null, donos: [], consultado_em: null },
  };
  window.__rpcRespostas.cliente_neo_marcas = (a) => ({ data: a.p_cnpjs.map(c => M[c]).filter(Boolean), error: null });
  window.__rpcRespostas.cliente_neo_carteira = { data: [{ eu: 11, profile_id: 'u-a', nome: 'Zza Teste', equipe: 'Zz Eq', clientes: 7, na_renovacao: 1 },
    { eu: null, profile_id: null, nome: 'Sem dono', equipe: null, clientes: 3, na_renovacao: 1 }], error: null };

  // ==== funções puras ====
  eq([cnDig('99.000.000/0001-59'), cnDig('123'), cnDig(null)], [K('0159'), '', ''], 'CNPJ só com 14 dígitos');
  eq([cnGrupo(M[K('0159')], 'u-a'), cnGrupo(M[K('0159')], 'u-b'), cnGrupo(M[K('0230')], 'u-a'), cnGrupo(M[K('0310')], 'u-a'),
      cnGrupo(M[K('0400')], 'u-a'), cnGrupo(M[K('0582')], 'u-a'), cnGrupo(null, 'u-a'), cnGrupo({ situacao: 'ambiguo', donos: [] }, 'u-a')],
     ['meu', 'outro', 'outro', 'sem', 'nao', 'pendente', 'pendente', 'pendente'], 'grupos do filtro Dono no NEO');
  assert(cnSeloHtml(M[K('0159')]).includes('Cliente NEO · Zza') && cnSeloHtml(M[K('0159')]).includes('class="badge'), 'selo com o primeiro nome');
  assert(cnSeloHtml(M[K('0310')]).includes('Cliente NEO · sem dono'), 'selo sem dono');
  eq([cnSeloHtml(M[K('0400')]), cnSeloHtml(M[K('0582')]), cnSeloHtml(null)], ['', '', ''], 'não-cliente e não consultado: sem selo');
  eq([cnDonoTexto(M[K('0159')]), cnDonoTexto(M[K('0310')]), cnDonoTexto(M[K('0400')]), cnDonoTexto(M[K('0582')])], ['Zza Teste', 'Sem dono', 'Não é cliente', '—'], 'texto da coluna');
  eq(cnDataBR('2026-11-30T05:00:00Z'), '30/11', 'data em SP');

  // cache em lotes de 500; não repete; zera quando muda o dia; banco sem função não quebra
  window.__rpcCalls.length = 0;
  const muitos = Array.from({ length: 1001 }, (_, i) => String(10000000000000 + i));
  eq(await cnCarregarMarcas(muitos), true, 'trouxe marcas');
  eq(window.__rpcCalls.filter(c => c.nome === 'cliente_neo_marcas').map(c => c.args.p_cnpjs.length), [500, 500, 1], 'lotes de até 500');
  window.__rpcCalls.length = 0;
  eq([await cnCarregarMarcas(muitos.slice(0, 10)), window.__rpcCalls.length], [false, 0], 'já carregados não chamam de novo');
  cnEstado.dia = '2026-11-29';
  await cnCarregarMarcas(muitos.slice(0, 10));
  eq(window.__rpcCalls.length, 1, 'virou o dia: busca de novo');
  const salvo = window.__rpcRespostas.cliente_neo_marcas;
  window.__rpcRespostas.cliente_neo_marcas = { data: null, error: { message: 'function does not exist' } };
  cnEstado.marcas = {};
  eq([await cnCarregarMarcas([K('0159')]), cnMarca(K('0159'))], [false, null], 'banco sem a função: sem selo, sem erro');
  window.__rpcRespostas.cliente_neo_marcas = salvo;

  // ==== cartão e ficha do lead ====
  await cnCarregarMarcas(Object.keys(M));
  const LD = (cnpj) => ({ aba: 'O', lead_id: 'zcn', nome: 'Zz Lead', livre: false, categoria: 'andamento', status: 'EM NEGOCIAÇÂO', cnpj, ligacoes: 1,
    criado_em_lead: '2026-11-29T10:00:00-03:00', pego_em: '2026-11-29T10:00:00-03:00' });
  assert(kbCard(LD('99.000.000/0001-59'), Date.now()).includes('Cliente NEO · Zza'), 'cartão com selo');
  assert(!kbCard(LD(K('0400')), Date.now()).includes('Cliente NEO'), 'não-cliente sem selo no cartão');
  const fh = kbFichaHtml(Object.assign(LD(K('0159')), { telefone: '' }), { neo: cnMarca(K('0159')) });
  assert(fh.includes('Cliente NEO · Zza') && fh.includes('consultado em 30/11'), 'ficha com selo e data da consulta');
  const fn = kbFichaHtml(Object.assign(LD(K('0400')), { telefone: '' }), { neo: cnMarca(K('0400')) });
  assert(!fn.includes('Cliente NEO ·') && fn.includes('Não é cliente no NEO · consultado em 30/11'), 'ficha do não-cliente: só a linha da consulta');

  // ==== Renovação (gestor) ====
  currentUser = { id: 'u-adm', nome: 'Zzadm Teste', role: 'admin', operacao: 'apex' };
  rnAplicarPermissao();
  const L = (o) => Object.assign({ razao_social: 'Zz', nome_adm: 'Zz Adm', linhas_voz: 1, apto: 'APTO', cidade: 'Zz Cidade', ddd: '19',
    consultor_id: 'u-a', status: 0, na_base: true, a_completar: false }, o);
  window.__tabelas.renovacao_carteira = [L({ id: 1, cnpj_digits: K('0159') }), L({ id: 2, cnpj_digits: K('0230') }), L({ id: 3, cnpj_digits: K('0310') }),
    L({ id: 4, cnpj_digits: K('0400') }), L({ id: 5, cnpj_digits: K('0582') })];
  window.__tabelas.profiles = [{ id: 'u-a', nome: 'Zza Teste', equipe: 'renovacao' }];
  window.__tabelas.propostas = [];
  cnEstado.marcas = {};
  await rnCarregar(); await espera(30);
  rnTrocarAba('carteira');
  assert([...document.querySelectorAll('#rnThead th')].some(t => t.textContent === 'Dono no NEO'), 'coluna Dono no NEO');
  const linha = (id) => document.querySelector('#rnTbody tr[data-rn-id="' + id + '"]').textContent;
  assert(/Zza Teste/.test(linha(1)) && /Zz Outro NEO/.test(linha(2)) && /Sem dono/.test(linha(3)) && /Não é cliente/.test(linha(4)), 'dono na linha');
  const ids = (f) => rnFiltrar(rnEstado.lista, Object.assign(rnFiltrosVazios(), f), { data: '2026-11-30', hora: '16:00' }).map(r => r.id).sort();
  eq([ids({ neo: 'meu' }), ids({ neo: 'outro' }), ids({ neo: 'sem' }), ids({ neo: 'nao' }), ids({ neo: 'pendente' })], [[1], [2], [3], [4], [5]], 'filtro Dono no NEO');
  assert(!!document.querySelector('#rnFExtra [data-rn-f="neo"]'), 'filtro em Mais filtros');
  const q = document.getElementById('rnNeoQuadro');
  assert(!q.hidden && /Zza Teste/.test(q.textContent) && /entre os clientes do painel/.test(q.textContent), 'quadro para o gestor');
  const linhas = () => [...document.querySelectorAll('#rnTbody tr[data-rn-id]')].map(t => t.dataset.rnId);
  q.querySelector('[data-rn-neo-dono="11"]').click();
  eq(linhas(), ['1'], 'clicar no consultor filtra');
  assert(/Carteira NEO: Zza Teste/.test(document.getElementById('rnChips').textContent), 'etiqueta do quadro');
  document.getElementById('rnNeoQuadro').querySelector('[data-rn-neo-dono="-"]').click();
  eq(linhas(), ['3'], 'clicar em Sem dono filtra');
  document.querySelector('#rnChips [data-rn-limpar="neoDono"]').click();
  eq(linhas().length, 5, 'tirar a etiqueta volta tudo');

  // ==== Renovação (consultor): sem quadro, sem chamar a carteira ====
  currentUser = { id: 'u-a', nome: 'Zza Teste', role: 'consultor', equipe: 'renovacao', operacao: 'apex' };
  rnAplicarPermissao(); window.__rpcCalls.length = 0;
  await rnCarregar(); await espera(30); rnTrocarAba('carteira');
  assert(document.getElementById('rnNeoQuadro').hidden, 'consultor não vê o quadro');
  eq(window.__rpcCalls.filter(c => c.nome === 'cliente_neo_carteira').length, 0, 'consultor não chama a carteira');
  fim();
`);
```
(Se `kbFichaHtml` pedir algum campo a mais do lead fictício, completar o `LD` como em `test_meus_leads_fase3.js`, sem mudar o que o teste confere.)

- [ ] **Step 2: Rodar e ver falhar**

Run: `node test_cliente_neo.js`
Expected: FAIL (`cnDig is not defined`).

- [ ] **Step 3: Bloco §181 (antes de `/* ============ RENOVAÇÃO — §143`)**

```js
/* ============ CONSULTA CLIENTE NO NEO — §181 ============
   30/11/2026: de madrugada a sync-clientes-neo pergunta ao NEO quem já é cliente e de quem (tabela cliente_neo).
   Aqui só lê: selo "Cliente NEO · dono" no lead e coluna/filtro/quadro na Renovação. Spec: docs/superpowers/specs/2026-11-30-consulta-cliente-neo-design.md */
const cnEstado = { marcas: {}, dia: '' };   // cnpj → marca (null = sem marca para este usuário)
const CN_DATA_FMT = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit' });
function cnDig(c){ const d = onlyDigits(c); return d.length === 14 ? d : ''; }
function cnDataBR(iso){ return iso ? CN_DATA_FMT.format(new Date(iso)) : ''; }
async function cnCarregarMarcas(cnpjs){
  if(cnEstado.dia !== hojeSP()){ cnEstado.marcas = {}; cnEstado.dia = hojeSP(); }   // a base muda de madrugada
  const faltam = [...new Set((cnpjs || []).map(cnDig).filter(d => d && !(d in cnEstado.marcas)))];
  for(let i = 0; i < faltam.length; i += 500){
    const parte = faltam.slice(i, i + 500);
    const r = await ppSeguro(() => sb.rpc('cliente_neo_marcas', { p_cnpjs: parte }));
    if(!r || r.error) return false;   // banco sem a função: nenhum selo
    parte.forEach(d => { cnEstado.marcas[d] = null; });
    (r.data || []).forEach(m => { cnEstado.marcas[m.cnpj] = m; });
  }
  return faltam.length > 0;
}
function cnMarca(c){ return cnEstado.marcas[cnDig(c)] || null; }
function cnGrupo(m, consultorId){
  if(!m) return 'pendente';
  if(m.situacao === 'nao_encontrado') return 'nao';
  if(m.situacao !== 'cliente') return 'pendente';   // nunca consultado ou ambíguo
  const ds = m.donos || [];
  if(!ds.length) return 'sem';
  return consultorId && ds.some(d => d.profile_id === consultorId) ? 'meu' : 'outro';
}
function cnDonoTexto(m){
  const g = cnGrupo(m, null);
  return g === 'pendente' ? '—' : g === 'nao' ? 'Não é cliente' : g === 'sem' ? 'Sem dono' : m.donos[0].nome;
}
function cnSeloHtml(m){
  if(!m || m.situacao !== 'cliente') return '';
  const ds = m.donos || [];
  const quem = ds.length ? String(ds[0].nome || '').trim().split(/\s+/)[0] : 'sem dono';
  const tit = 'Já é cliente no NEO' + (ds.length ? ': ' + ds.map(d => d.nome).join(', ') : ', sem responsável ativo') + (m.consultado_em ? ' · consultado em ' + cnDataBR(m.consultado_em) : '');
  return `<span class="badge" title="${escapeHtml(tit)}">Cliente NEO · ${escapeHtml(quem)}</span>`;
}
```

- [ ] **Step 4: Lead — cartão, ficha e carga**

Em `kbCard`, depois de `const waSelo = …`:
```js
  const neoSelo = cnSeloHtml(cnMarca(l.cnpj));   // §181
```
No cartão de livre trocar `<div class="kbCartRodape">${waSelo}` por `<div class="kbCartRodape">${waSelo}${neoSelo}`. No cartão normal, depois de `if(waSelo) extras.push(waSelo);`:
```js
  if(neoSelo) extras.push(neoSelo);
```
Em `kbFichaHtml`, depois de `if(f.venda_neo) chips.push(…);`:
```js
  const neo = o.neo || null;   // §181
  if(neo && neo.situacao === 'cliente') chips.push(cnSeloHtml(neo));
```
e depois da linha `sub.push(\`<span>${escapeHtml(['chegou ' + …`:
```js
  if(neo && neo.consultado_em && (neo.situacao === 'cliente' || neo.situacao === 'nao_encontrado'))
    sub.push(`<span>${neo.situacao === 'cliente' ? 'NEO' : 'Não é cliente no NEO'} · consultado em ${escapeHtml(cnDataBR(neo.consultado_em))}</span>`);
```
Em `kbCarregar`, logo depois do `kbRender();` que vem após `kbEstado.leads = …`:
```js
  cnCarregarMarcas(kbEstado.leads.map(l => l.cnpj)).then(novo => { if(novo && geracao === kbEstado.geracao) kbRender(); });   // §181
```
(`kbRender` só redesenha a coluna cujo HTML mudou, então a segunda chamada só mexe onde entrou selo.)
Em `kbAbrirFicha`, logo antes de `corpo.innerHTML = f ? kbFichaHtml(…`:
```js
  if(f && cnDig(f.cnpj) && !(cnDig(f.cnpj) in cnEstado.marcas)){ await cnCarregarMarcas([f.cnpj]); if(!kbEstado.fichaAlvo || kbEstado.fichaAlvo.id !== id) return; }   // §181
```
e no objeto de opções do `kbFichaHtml` acrescentar `neo: cnMarca(f.cnpj),`.

- [ ] **Step 5: Renovação — filtro, coluna, quadro**

Em `RN_FILTROS`, nova última entrada:
```js
  ['neo', 'Dono no NEO', [['meu', 'Meu'], ['outro', 'De outro'], ['sem', 'Sem dono'], ['nao', 'Não é cliente'], ['pendente', 'Ainda não consultado']]],   // §181
```
Em `rnFiltrosVazios`, acrescentar `neo: '', neoDono: ''`.
No fim de `rnPassaFiltros`, antes de `return true;`:
```js
  const neo = cnMarca(r.cnpj_digits);   // §181: "Meu" = o dono no NEO é o consultor desta linha
  if(f.neo && cnGrupo(neo, r.consultor_id) !== f.neo) return false;
  if(f.neoDono && !(f.neoDono === '-' ? cnGrupo(neo, null) === 'sem' : cnGrupo(neo, null) === 'outro' && neo.donos.some(d => String(d.eu) === f.neoDono))) return false;
```
`rnChipsHtml` inteira:
```js
function rnChipsHtml(f){
  const nd = f.neoDono ? (((rnEstado.neoCarteira || []).find(c => (c.eu == null ? '-' : String(c.eu)) === f.neoDono) || {}).nome || f.neoDono) : '';   // §181
  return [['cidade', 'Cidade'], ['ddd', 'DDD'], ['apto', 'Aptidão'], ['prioridade', 'Prioridade'], ['fixa', 'Fixa'], ['oport', 'Oportunidade'], ['fatura', 'Fatura'], ['linhas', 'Linhas'], ['mov', 'Movimentação'], ['neo', 'Dono no NEO']].filter(([k]) => f[k])
    .map(([k, t]) => `<button type="button" class="rnChip" data-rn-limpar="${k}">${t}: ${escapeHtml(f[k])} ✕</button>`).join('')
    + (nd ? `<button type="button" class="rnChip" data-rn-limpar="neoDono">Carteira NEO: ${escapeHtml(nd)} ✕</button>` : '');
}
```
Em `rnLinhaHtml`, antes de `<td class="rnMuted">${escapeHtml(rnUltimoContato(r))}</td>`:
```js
    <td class="rnMuted">${escapeHtml(cnDonoTexto(cnMarca(r.cnpj_digits)))}</td>
```
Em `rnRenderCarteira`: no `rnThead`, `<th>Dono no NEO</th>` antes de `<th>Último contato</th>`; o `colspan` vazio vira `${gestor ? 10 : 9}`; e logo depois de `rnPreencherFiltros();`:
```js
  const nq = document.getElementById('rnNeoQuadro');   // §181
  nq.innerHTML = gestor ? rnNeoQuadroHtml(rnEstado.neoCarteira, f.neoDono) : '';
  nq.hidden = !nq.innerHTML;
```
Função nova (junto do bloco da Carteira):
```js
function rnNeoQuadroHtml(lista, ativo){   // §181: carteira no NEO por consultor
  if(!lista || !lista.length) return '';
  return '<p class="rnMuted">Carteira no NEO por consultor, entre os clientes do painel. Clique para filtrar.</p><div class="kpiGrid">'
    + lista.map(c => { const k = c.eu == null ? '-' : String(c.eu);
      return `<div class="kpiCard${ativo === k ? ' active' : ''}" role="button" tabindex="0" data-rn-neo-dono="${escapeHtml(k)}"><b class="rnN">${c.clientes}</b><span>${escapeHtml(c.nome)}</span><span class="rnMuted">${c.na_renovacao} na Renovação</span></div>`; }).join('')
    + '</div>';
}
```
Marcação, primeira linha dentro de `<div id="rnCarteira" class="rnVisao" hidden>`:
```html
        <div id="rnNeoQuadro" hidden></div>
```
Ouvinte, depois do de `rnChips`:
```js
['click', 'keydown'].forEach(ev => document.getElementById('rnNeoQuadro').addEventListener(ev, (e) => {   // §181
  const b = e.target.closest('[data-rn-neo-dono]'); if(!b || (e.type === 'keydown' && e.key !== 'Enter' && e.key !== ' ')) return;
  e.preventDefault();
  const f = rnEstado.filtros; f.neoDono = f.neoDono === b.dataset.rnNeoDono ? '' : b.dataset.rnNeoDono;
  rnEstado.pagina = 1; rnRenderCarteira();
}));
```
Em `rnCarregar`, logo depois do último `rnRender();`:
```js
  const marcas = cnCarregarMarcas(rnEstado.lista.map(r => r.cnpj_digits));   // §181: chega depois, sem segurar a carteira
  const cart = rnGestor() ? ppSeguro(() => sb.rpc('cliente_neo_carteira')) : Promise.resolve(null);
  Promise.all([marcas, cart]).then(([novo, c]) => {
    if(geracao !== rnEstado.geracao) return;
    if(c && !c.error) rnEstado.neoCarteira = c.data || [];
    if(novo || (c && !c.error)) rnRender();
  });
```
Em `rnAplicarPermissao`, no `Object.assign(rnEstado, {…})`, acrescentar `neoCarteira: null`.

- [ ] **Step 6: Rodar o teste novo e os vizinhos**

Run: `python build_painel.py && node test_cliente_neo.js && bash run_tests.sh "test_renovacao_*.js" && bash run_tests.sh "test_meus_leads_*.js"`
Expected: `test_cliente_neo.js` passa; Renovação e Meus leads sem falha nova. Se um teste antigo contar colunas da Carteira, selects de "Mais filtros" ou chaves de `rnFiltrosVazios()`, atualizar a contagem nesse teste (+1 coluna, +1 filtro) e registrar.

- [ ] **Step 7: Conferências do painel**

```bash
python - <<'EOF'
import re; s = open('_template.html', encoding='utf-8').read()
print('divs', s.count('<div'), s.count('</div>'), 'CRLF', '\r\n' in s, 'hex no bloco 173', bool(re.search(r'CONSULTA CLIENTE NO NEO[\s\S]{0,4000}#[0-9a-fA-F]{6}', s)))
EOF
git diff --stat
```
Expected: a diferença entre `<div` e `</div>` é a mesma da `oficial/main` (só entram pares completos); `CRLF False`; `hex no bloco 173 False`; o diff não toca o `<style>` nem `aside.sidebar`.

- [ ] **Step 8: Commit (mostrar a mensagem e esperar o Rafael)**

```
feat(painel): §181 selo Cliente NEO no lead e carteira NEO na Renovação

Cartão e ficha do lead mostram "Cliente NEO · dono" (ficha: data da consulta).
Renovação: coluna e filtro "Dono no NEO" e quadro por consultor para
admin/supervisor (clicar filtra). Lê cliente_neo_marcas/cliente_neo_carteira.
```
Arquivos: `_template.html`, `painel_clientes_apex.html`, `test_cliente_neo.js` (+ testes antigos ajustados, se houver).

---

### Task 5: REGRAS, suíte inteira, publicação e push

**Files:**
- Modify: `REGRAS_NEGOCIO.md`

- [ ] **Step 1: Buscar a oficial e conferir o número livre**

Run: `git fetch oficial && git log --oneline HEAD..oficial/main | head && git show oficial/main:REGRAS_NEGOCIO.md | grep -n "^## §17[3-9]"`
Expected: §181 livre. Se a oficial andou, `git merge oficial/main` (juntar; conflito no `_template.html` segue o CLAUDE.md) e repetir o Step 6 da Task 4.

- [ ] **Step 2: Escrever a §181 no fim do `REGRAS_NEGOCIO.md`**

```markdown
## §181 Consulta Cliente no NEO — parte A (base + lote noturno)

Spec: `docs/superpowers/specs/2026-11-30-consulta-cliente-neo-design.md`; plano: `docs/superpowers/plans/2026-11-30-consulta-cliente-neo.md`.

- **O quê:** de madrugada o painel pergunta ao NEO (API Consulta Cliente da Xeotech) se cada CNPJ que ele conhece já é cliente e quem são os responsáveis. Só marca: a distribuição automática (§146) não muda.
- **Fila:** `cliente_neo`, alimentada às 22:50 (SP) por `cliente_neo_semear()` com os CNPJs válidos (DV conferido) de leads, Renovação, clientes e produção. Ordem: nunca consultados (lead mais novo primeiro), depois a re-consulta mais antiga.
- **Lote:** cron `cliente-neo-lote` (`*/5 2-9 * * *` UTC = 23h–07h SP) chama a Edge Function `sync-clientes-neo` (token `NEO_EXPORT_TOKEN`, Proprietário). Até 50 CNPJs por chamada; 400/413/422/504 dividem o lote pela metade (coluna `lote_max`); um CNPJ `CADASTRO_AMBIGUO` sozinho vira `ambiguo` e volta em 30 dias.
- **Vaga:** a mesma da §170 (`consulta_espera_s`), que agora conta também `neo_cliente_sync_log` e respeita o `Retry-After` do 429. 401/403 param a consulta até a noite seguinte.
- **Re-consulta:** cliente e não encontrado em 7 dias; CNPJ que não veio em lista nenhuma no dia seguinte.
- **Guardado:** nome, cidade, UF, tags, classificação, data de atualização no NEO e responsáveis (id da estrutura, nome, equipe, ativo). **Nunca:** pessoas (CPF, RG, nascimento, e-mail, celular), endereço, IE, observação, contatos, vencimentos, login.
- **Painel:** selo "Cliente NEO · dono" no cartão e na ficha do lead (ficha: "consultado em dd/mm"; não-cliente: só a linha da consulta). Renovação: coluna e filtro "Dono no NEO" (Meu = o dono no NEO é o consultor da linha; De outro; Sem dono = nenhum responsável ativo; Não é cliente; Ainda não consultado, inclui ambíguo) e, para admin/supervisor, o quadro da carteira no NEO por consultor (entre os clientes do painel), que filtra ao clicar. Consultor só recebe marca dos CNPJs dos leads e da Renovação dele.
- **Partes B (botão "Atualizar do NEO agora") e C (contatos para ligar):** specs próprias.
```

- [ ] **Step 3: Suíte inteira**

Run: `bash run_tests.sh > "$TMP/suite_173.txt" 2>&1; tail -20 "$TMP/suite_173.txt"`
Expected: só falhas que também acontecem na `oficial/main` (conferir rodando o mesmo teste lá) e o "pulado" das planilhas reais.

- [ ] **Step 4: Publicar o painel (com ok do Rafael; só depois do banco e da Edge no ar)**

Seguir a memória "Publicação do painel": baixar o do ar e comparar com o `painel_clientes_apex.html` gerado (se o ar tiver algo que o repo não tem, juntar); com o ok, backup + envio + MD5 do ar no mesmo comando.
Expected: MD5 do ar = MD5 local.

- [ ] **Step 5: Commit da REGRAS e push (mostrar a mensagem e esperar o Rafael; push só com ok)**

```
docs(regras): §181 Consulta Cliente no NEO, parte A (no ar)
```
Push: `git fetch oficial && git push oficial HEAD:main` (sem force; se o classificador bloquear, o Rafael roda com `!`).

- [ ] **Step 6: Memória**

Atualizar a memória da §181 com MD5 do painel, commit da oficial, crons e a próxima livre (§174).
