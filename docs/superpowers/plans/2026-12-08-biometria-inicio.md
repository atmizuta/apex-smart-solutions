# §194 Biometria na tela inicial — plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Card "Biometria" no topo da Pontuação, com a conversão do mês, o "você × média do time", a previsão e os
parados com relógio; visão "precisam de atenção" para o gestor; e o alerta de tela cheia mudando conforme a idade
do pedido.

**Architecture:** Uma RPC só de leitura, `biometria_inicio(p_fora)`, devolve tudo em um jsonb: a regra da
`biometria_conversao_mes`, a média do time sem nomes, a curva de chance por idade, os parados do consultor e a equipe
para o gestor. No `_template.html`, o módulo `biIni*` desenha o card. O `baRender` (§184) usa `biIniIdadeH`,
`biIniFaixa` e `biIniChance` para ordenar os cartões e mostrar o selo de idade.

**Tech Stack:** Postgres (Supabase, plpgsql `security definer`); painel em arquivo único `_template.html` →
`python build_painel.py`; testes node + jsdom (`renovacao_test_harness.js`); NODE_PATH `../alterar-cnpj/node_modules`.

**Spec:** `docs/superpowers/specs/2026-12-08-biometria-inicio-design.md`

## Global Constraints

- Conversão = contratos **cadastrados no mês** (SP) que passaram de `BIOMETRIA%` para `PEDIDO%` ÷ contratos cadastrados no mês; contrato = `coalesce(numero_pedido, 'i' || item_id)`.
- Média do time = soma dos convertidos ÷ soma dos contratos, só de `role = 'consultor'` com `consultor_neo`, da mesma operação (admin: todas), sem `p_fora`.
- Consultor **nunca** recebe nome nem número de colega (`equipe = []`).
- Curva: entradas em biometria entre 90 e 3 dias atrás; faixas `0–2`, `2–24`, `24–72` e `72+` h; chance `null` com menos de 30 pedidos.
- Faixas de idade no painel: até 2 h `quente` (`--st-ganho`), de 2 h a 24 h `morno` (`--st-andamento`), 24 h ou mais `frio` (`--st-perdido`).
- Cores só por variável (`--st-*`, `--st-*-bg`, `--muted`, `--c-*`), nunca hex; não mexer no `<style>` Sinal de Ápice (seções 1–7).
- Card do consultor enxuto: no máximo 3 parados, frase-guia só com parado há 2 h ou mais, Ligar e WhatsApp só no alerta.
- O alerta **não muda** o som, o intervalo de 10 min, a notificação nem a gravação das ações.
- `_template.html` em LF; o painel gerado só por `python build_painel.py`.
- Repo público: testes e checks só com dados fictícios (`ZZ…`, CNPJ `99…`).
- Commit, migration em produção, publicação e push: **só com ok do Rafael na hora**. Mostrar a mensagem de commit e esperar.

## Review Focus

1. **Consultor sem contrato no mês, mas com parado** (pedido de mês anterior voltou para biometria): os parados vêm só do mês, então o card mostra "Média do time" e nada mais. O alerta continua cobrindo o pedido antigo. Teste na Task 2.
2. **Curva com faixa `null`**, quando a amostra é pequena (operação nova): a previsão conta 0 para aquele parado e o selo do alerta diz só "esfriou", sem "%null". Teste nas Tasks 2 e 3.
3. **Média nula** (time sem contratos no mês, dia 1º): sem selo acima/abaixo e sem `NaN`. Teste na Task 2.
4. **Gestor com equipe vazia** ou todos acima da média sem pendência: mostra "Todos na média ou acima, sem biometria esfriando". Teste na Task 2.
5. **Alerta aberto antes de o card carregar** (`biIniEstado.dados` nulo): o selo aparece sem %, e nada quebra. Teste na Task 3.

---

### Task 1: RPC `biometria_inicio` + check no banco

**Files:**
- Create: `supabase/migrations/20261208120000_biometria_inicio.sql`
- Create: `supabase/tests/biometria_inicio_check.sql`

**Interfaces:**
- Produces: `public.biometria_inicio(p_fora bigint[] default '{}') returns jsonb` com
  `{mes:'YYYY-MM', papel:'consultor'|'gestor', eu:{contratos,ok,perdeu,parado}|null, media:{contratos,ok,pct|null},
  curva:[{de_h,ate_h|null,chance|null}×4], parados:[{numero_pedido,cliente,entrou_em}], equipe:[{neo_usuario_id,nome,contratos,ok,parado,mais_24h}]}`.

- [ ] **Step 1: Escrever a migration**

```sql
-- §194 (08/12/2026): Biometria na tela inicial. Só leitura. Regra = biometria_conversao_mes (contratos cadastrados no
-- mês que passaram de BIOMETRIA para PEDIDO ÷ contratos do mês). Consultor recebe só os números dele + a média do
-- time (sem nomes); gestor (admin; supervisor só da operação dele) recebe a equipe. p_fora = §189 (fora do Dashboard).
create or replace function public.biometria_inicio(p_fora bigint[] default '{}')
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $$
declare
  v_uid uuid := auth.uid();
  v_role text; v_op text; v_neo bigint; v_gestor boolean;
  v_ini date := date_trunc('month', (now() at time zone 'America/Sao_Paulo'))::date;
  v_a timestamptz; v_b timestamptz; v_res jsonb;
begin
  if v_uid is null then raise exception 'não autenticado' using errcode = '42501'; end if;
  select role, operacao into v_role, v_op from public.profiles where id = v_uid;
  v_gestor := coalesce(v_role in ('admin', 'supervisor'), false);
  if not v_gestor and v_role is distinct from 'consultor' then raise exception 'sem acesso' using errcode = '42501'; end if;
  select c.neo_usuario_id into v_neo from public.consultor_neo c where c.profile_id = v_uid limit 1;
  v_a := v_ini::timestamp at time zone 'America/Sao_Paulo';
  v_b := (v_ini + interval '1 month')::timestamp at time zone 'America/Sao_Paulo';

  with u as (
    select c.neo_usuario_id, pr.nome
      from public.consultor_neo c join public.profiles pr on pr.id = c.profile_id
     where pr.role = 'consultor' and not (c.neo_usuario_id = any(coalesce(p_fora, '{}'::bigint[])))
       and (v_role = 'admin' or pr.operacao is not distinct from v_op)
  ), okx as (
    select distinct item_id from public.producao_etapa_historico where etapa_anterior ilike 'BIOMETRIA%' and etapa_nova ilike 'PEDIDO%'
  ), perdx as (
    select distinct item_id from public.producao_etapa_historico
     where etapa_anterior ilike 'BIOMETRIA%' and (etapa_nova ilike 'VENDA PERDIDA%' or etapa_nova ilike 'DEVOLVIDO%')
  ), c as (
    select p.usuario_id, coalesce(p.numero_pedido, 'i' || p.item_id) ped, max(p.cliente) cliente, min(p.cadastro) cadastro,
           bool_or(p.item_id in (select item_id from okx)) ok, bool_or(p.item_id in (select item_id from perdx)) perd,
           bool_or(p.etapa ilike 'BIOMETRIA%') parado
      from public.producao_pedidos_neo p
     where p.cadastro >= v_a and p.cadastro < v_b
       and (p.usuario_id in (select neo_usuario_id from u) or p.usuario_id = v_neo)
     group by 1, 2
  ), g as (
    select usuario_id, count(*) contratos, count(*) filter (where ok) ok, count(*) filter (where perd and not ok) perdeu,
           count(*) filter (where parado and not ok) parado
      from c group by 1
  ), par as (
    select c.usuario_id, c.ped, c.cliente,
           coalesce((select max(h.em) from public.producao_etapa_historico h
                      where h.numero_pedido = c.ped and h.etapa_nova ilike 'BIOMETRIA%'), c.cadastro) entrou
      from c where c.parado and not c.ok
  ), ent as (
    select numero_pedido, min(em) entrou from public.producao_etapa_historico
     where etapa_nova ilike 'BIOMETRIA%' and em >= now() - interval '90 days' and em < now() - interval '3 days'
     group by 1
  ), s as (
    select e.entrou, (select min(h.em) from public.producao_etapa_historico h
                       where h.numero_pedido = e.numero_pedido and h.etapa_anterior ilike 'BIOMETRIA%'
                         and h.etapa_nova ilike 'PEDIDO%' and h.em >= e.entrou) passou
      from ent e
  ), fx(de_h, ate_h) as (values (0, 2), (2, 24), (24, 72), (72, null::int)), cv as (
    select fx.de_h, fx.ate_h, count(s.entrou) n, count(s.passou) passou
      from fx left join s on (s.passou is null or s.passou - s.entrou >= make_interval(hours => fx.de_h))
     group by 1, 2
  )
  select jsonb_build_object(
    'mes', to_char(v_ini, 'YYYY-MM'),
    'papel', case when v_gestor then 'gestor' else 'consultor' end,
    'eu', case when v_gestor or v_neo is null then null else
            (select jsonb_build_object('contratos', coalesce(sum(contratos), 0), 'ok', coalesce(sum(ok), 0),
                                       'perdeu', coalesce(sum(perdeu), 0), 'parado', coalesce(sum(parado), 0))
               from g where usuario_id = v_neo) end,
    'media', (select jsonb_build_object('contratos', coalesce(sum(contratos), 0), 'ok', coalesce(sum(ok), 0),
                       'pct', case when sum(contratos) > 0 then round(100.0 * sum(ok) / sum(contratos), 1) end)
                from g where usuario_id in (select neo_usuario_id from u)),
    'curva', (select jsonb_agg(jsonb_build_object('de_h', de_h, 'ate_h', ate_h,
                       'chance', case when n >= 30 then round(100.0 * passou / n, 1) end) order by de_h) from cv),
    'parados', case when v_gestor or v_neo is null then '[]'::jsonb else
            coalesce((select jsonb_agg(jsonb_build_object('numero_pedido', ped, 'cliente', cliente, 'entrou_em', entrou) order by entrou)
                        from par where usuario_id = v_neo), '[]'::jsonb) end,
    'equipe', case when not v_gestor then '[]'::jsonb else
            coalesce((select jsonb_agg(jsonb_build_object('neo_usuario_id', g.usuario_id, 'nome', u.nome, 'contratos', g.contratos,
                                 'ok', g.ok, 'parado', g.parado,
                                 'mais_24h', (select count(*) from par where par.usuario_id = g.usuario_id and par.entrou < now() - interval '24 hours'))
                                 order by u.nome)
                        from g join u on u.neo_usuario_id = g.usuario_id where g.contratos > 0), '[]'::jsonb) end
  ) into v_res;
  return v_res;
end $$;

revoke all on function public.biometria_inicio(bigint[]) from public, anon;
grant execute on function public.biometria_inicio(bigint[]) to authenticated;
```

- [ ] **Step 2: Escrever o check (dados fictícios, termina com rollback)**

```sql
-- Verificação de 20261208120000_biometria_inicio.sql (§194). Rodar SÓ depois da migration.
-- Termina com o erro "RESULTADO: ok (§194)" de propósito: tudo é desfeito. DADOS FICTÍCIOS.
begin;
insert into auth.users (id, instance_id, aud, role, email) values
  ('00000000-0000-0000-0000-00000000bc01', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'zz.bicona@teste.invalid'),
  ('00000000-0000-0000-0000-00000000bc02', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'zz.biconb@teste.invalid'),
  ('00000000-0000-0000-0000-00000000bc03', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'zz.bisup@teste.invalid');
insert into public.profiles (id, nome, username, role, operacao) values
  ('00000000-0000-0000-0000-00000000bc01', 'Zz BiConA', 'zz.bicona', 'consultor', 'apex'),
  ('00000000-0000-0000-0000-00000000bc02', 'Zz BiConB', 'zz.biconb', 'consultor', 'apex'),
  ('00000000-0000-0000-0000-00000000bc03', 'Zz BiSup', 'zz.bisup', 'supervisor', 'apex')
on conflict (id) do update set nome = excluded.nome, username = excluded.username, role = excluded.role, operacao = excluded.operacao;
insert into public.consultor_neo (profile_id, neo_usuario_id) values
  ('00000000-0000-0000-0000-00000000bc01', 990001941), ('00000000-0000-0000-0000-00000000bc02', 990001942);
-- A: ZZC1 converteu (biometria → pedido), ZZC2 parado (última entrada há 26 h), ZZC3 em proposta. B: ZZC4 e ZZC5.
insert into public.producao_pedidos_neo (item_id, numero_pedido, usuario, usuario_id, etapa, cadastro, atualizacao, valor, quantidade, produto, cliente, cnpj) values
  (990019401, 'ZZC1', 'ZZ CONS A', 990001941, 'PEDIDO (NEOCRM)', now(), now(), 50, 1, 'Produto Teste', 'ZZ CLIENTE UM', '99000000000191'),
  (990019402, 'ZZC2', 'ZZ CONS A', 990001941, 'BIOMETRIA (NEOCRM)', now(), now(), 30, 1, 'Produto Teste', 'ZZ CLIENTE DOIS', '99000000000272'),
  (990019403, 'ZZC3', 'ZZ CONS A', 990001941, 'PROPOSTA (NEOCRM)', now(), now(), 10, 1, 'Produto Teste', 'ZZ CLIENTE TRES', '99000000000353'),
  (990019404, 'ZZC4', 'ZZ CONS B', 990001942, 'BIOMETRIA (NEOCRM)', now(), now(), 10, 1, 'Produto Teste', 'ZZ CLIENTE QUATRO', '99000000000434'),
  (990019405, 'ZZC5', 'ZZ CONS B', 990001942, 'PROPOSTA (NEOCRM)', now(), now(), 10, 1, 'Produto Teste', 'ZZ CLIENTE CINCO', '99000000000515');
insert into public.producao_etapa_historico (item_id, numero_pedido, etapa_anterior, etapa_nova, em, origem) values
  (990019401, 'ZZC1', 'BIOMETRIA (NEOCRM)', 'PEDIDO (NEOCRM)', now(), 'sync');
-- o gatilho gravou a entrada do ZZC2 com now(): a primeira entrada vira 30 h atrás e uma reentrada fica em 26 h
update public.producao_etapa_historico set em = now() - interval '30 hours' where numero_pedido = 'ZZC2' and etapa_nova = 'BIOMETRIA (NEOCRM)';
insert into public.producao_etapa_historico (item_id, numero_pedido, etapa_anterior, etapa_nova, em, origem) values
  (990019402, 'ZZC2', 'NEGOCIACAO (NEOCRM)', 'BIOMETRIA (NEOCRM)', now() - interval '26 hours', 'sync');

do $$
declare r jsonb; r2 jsonb; rf jsonb; rs jsonb; bio jsonb;
begin
  execute 'set local role authenticated';
  perform set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-0000-0000-00000000bc01', 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000bc01', true);
  r := public.biometria_inicio('{}');
  assert r->>'papel' = 'consultor', 'papel consultor';
  assert (r->'eu'->>'contratos')::int = 3 and (r->'eu'->>'ok')::int = 1 and (r->'eu'->>'parado')::int = 1, 'eu de A: ' || (r->'eu')::text;
  bio := (select x from jsonb_array_elements(public.biometria_conversao_mes()) x where (x->>'neo_usuario_id')::bigint = 990001941);
  assert (bio->>'contratos')::int = 3 and (bio->>'ok')::int = 1, 'mesma regra da biometria_conversao_mes: ' || coalesce(bio::text, 'null');
  assert jsonb_array_length(r->'equipe') = 0 and position('BiConB' in r::text) = 0, 'consultor não recebe colegas';
  assert jsonb_array_length(r->'curva') = 4, 'curva com 4 faixas';
  assert jsonb_array_length(r->'parados') = 1 and r->'parados'->0->>'numero_pedido' = 'ZZC2', 'parado de A';
  assert abs(extract(epoch from (now() - (r->'parados'->0->>'entrou_em')::timestamptz)) / 3600 - 26) < 0.1, 'idade pela última entrada (26 h)';
  -- média: excluir B pelo p_fora tira os 2 contratos dele
  rf := public.biometria_inicio(array[990001942]::bigint[]);
  assert (r->'media'->>'contratos')::int - (rf->'media'->>'contratos')::int = 2, 'p_fora tira B da média';
  execute 'reset role';

  execute 'set local role authenticated';
  perform set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-0000-0000-00000000bc03', 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000bc03', true);
  rs := public.biometria_inicio('{}');
  assert rs->>'papel' = 'gestor' and rs->'eu' = 'null'::jsonb and jsonb_array_length(rs->'parados') = 0, 'gestor sem eu/parados';
  assert (rs->'media'->>'contratos')::int = (r->'media'->>'contratos')::int, 'supervisor apex vê a mesma média do consultor apex';
  r2 := (select x from jsonb_array_elements(rs->'equipe') x where (x->>'neo_usuario_id')::bigint = 990001941);
  assert r2->>'nome' = 'Zz BiConA' and (r2->>'mais_24h')::int = 1 and (r2->>'parado')::int = 1, 'equipe: A com 1 parado há mais de 24 h: ' || coalesce(r2::text, 'null');
  execute 'reset role';
  raise exception 'RESULTADO: ok (§194)';
end $$;
rollback;
```

- [ ] **Step 3: Pedir ok ao Rafael para aplicar a migration em produção** (projeto `mdgfboijyqfkggcrhptn`). Com o ok, rodar o arquivo inteiro via `execute_sql` entre `begin; … commit;`. Não usar `apply_migration`, que falha no conector (memória `supabase-mcp-sql-grande`).

- [ ] **Step 4: Rodar o check**

Rodar `supabase/tests/biometria_inicio_check.sql` via `execute_sql`.
Esperado: erro `RESULTADO: ok (§194)`. Qualquer outra mensagem é falha; corrigir a migration (com novo ok) e rodar de novo.
Depois, conferir que o rollback funcionou: `select count(*) from producao_pedidos_neo where numero_pedido like 'ZZC%'` precisa dar 0.

- [ ] **Step 5: Medir o tempo** com um usuário real só lendo: `explain analyze` não funciona com `auth.uid()`, então medir `select clock_timestamp()` antes e depois, no mesmo `do`, com `request.jwt.claim.sub` de um consultor real. Esperado: menos de 500 ms. Se passar disso, o gargalo provável é `ok`/`perdx` lendo o histórico inteiro; restringir a `item_id in (select item_id from producao_pedidos_neo where cadastro >= v_a)`.

---

### Task 2: Card "Biometria" (consultor e gestor)

**Files:**
- Modify: `_template.html`:
  - CSS logo depois da linha `#bioCard .bioKp{…}` (~518);
  - HTML dentro de `<div data-dash-area="pontuacao">`, antes do comentário `<!-- Pontuação do vendedor (§180)`;
  - JS logo depois de `function bioSeguirOperacao(op){…}` (~20906);
  - `ntAbrir` (~20907), `dashAbasLista` e o `MutationObserver` do §189 (~20940–20985).
- Create: `test_biometria_inicio.js`

**Interfaces:**
- Consumes: RPC `biometria_inicio` (Task 1); `NEO_IDS_FORA_DO_DASHBOARD`, `ppSeguro`, `sb`, `escapeHtml`, `ntMesRotulo`, `baAbrir`, `bioEstado`, `bioRender`, `dashAbas`, `dashAbasMostrar` (já existem).
- Produces (usado na Task 3): `biIniEstado = {geracao, dados, timer}`, `BI_INI_MORNO_H = 2`, `BI_INI_FRIO_H = 24`,
  `biIniIdadeH(iso, agoraMs) → horas`, `biIniFaixa(h) → 'quente'|'morno'|'frio'`, `biIniChance(curva, h) → número 0–100 | null`,
  `biIniNum(n) → texto com vírgula`.

- [ ] **Step 1: Escrever o teste que falha**

```js
// Testa a §194 — card Biometria na tela inicial (Pontuação). DADOS FICTÍCIOS.
require('./renovacao_test_harness.js').rodar(`
  const q = (s) => document.querySelector(s);
  const clicar = (el) => el.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  const chamadas = (n) => window.__rpcCalls.filter(c => c.nome === n);
  const agora = Date.now(), iso = (h) => new Date(agora - h * 3600000).toISOString();
  const CURVA = [{ de_h: 0, ate_h: 2, chance: 67 }, { de_h: 2, ate_h: 24, chance: 56 }, { de_h: 24, ate_h: 72, chance: 28 }, { de_h: 72, ate_h: null, chance: 15 }];
  let resp;
  window.__rpcRespostas.biometria_inicio = () => ({ data: resp, error: null });
  const carregar = async () => { await biIniCarregar(); await espera(); };
  const corpo = () => q('#biIniCorpo').textContent.replace(/\\s+/g, ' ');

  // funções puras
  eq(biIniFaixa(1.9), 'quente', 'até 2 h quente'); eq(biIniFaixa(2), 'morno', '2 h morno'); eq(biIniFaixa(24), 'frio', '24 h frio');
  eq(biIniChance(CURVA, 0.5), 67, 'chance 0–2 h'); eq(biIniChance(CURVA, 30), 28, 'chance 24–72 h'); eq(biIniChance(CURVA, 500), 15, 'chance 72+');
  eq(biIniChance(null, 3), null, 'sem curva = null');
  eq(biIniChance([{ de_h: 0, ate_h: 2, chance: null }], 1), null, 'faixa com amostra pequena = null');
  eq(biIniPrevisao(31, 50, [67, 56, 28, null]), 65, 'previsão = (31 + 0,67 + 0,56 + 0,28 + 0) ÷ 50 = 65,0');
  eq(biIniPrevisao(0, 0, []), null, 'sem contratos, sem previsão');
  eq(biIniSelo(62, 68).classe, 'abaixo', 'abaixo'); eq(biIniSelo(70, 68).classe, 'acima', 'acima'); eq(biIniSelo(68.5, 68).classe, 'na', 'diferença < 1 p.p. = na média');
  eq(biIniSelo(62, null), null, 'sem média, sem selo');
  eq(biIniTempo(0.5), 'há 30 min', 'tempo min'); eq(biIniTempo(5.2), 'há 5 h', 'tempo h'); eq(biIniTempo(50), 'há 2 dias', 'tempo dias');

  // consultor abaixo da média, 4 parados (mostra 3 + "+1", o mais antigo primeiro)
  currentUser = { id: 'u-c', nome: 'Zzc Consultor', role: 'consultor' };
  resp = { mes: '2026-12', papel: 'consultor', eu: { contratos: 50, ok: 31, perdeu: 5, parado: 4 }, media: { contratos: 800, ok: 544, pct: 68 }, curva: CURVA,
    parados: [{ numero_pedido: 'ZZ1', cliente: 'ZZ NOVO', entrou_em: iso(0.5) }, { numero_pedido: 'ZZ2', cliente: 'ZZ VELHO', entrou_em: iso(50) },
              { numero_pedido: 'ZZ3', cliente: 'ZZ MEIO', entrou_em: iso(5) }, { numero_pedido: 'ZZ4', cliente: 'ZZ MEIO2', entrou_em: iso(3) }], equipe: [] };
  await carregar();
  eq(JSON.stringify(chamadas('biometria_inicio').slice(-1)[0].args.p_fora.slice().sort()), JSON.stringify([...NEO_IDS_FORA_DO_DASHBOARD].sort()), 'envia p_fora (§189)');
  assert(q('#biIniCard').style.display !== 'none', 'card aparece');
  assert(/62%/.test(corpo()) && /6 p\\.p\\. abaixo da média/.test(corpo()), 'conversão 62% e 6 p.p. abaixo: ' + corpo());
  assert(q('#biIniCorpo .biIniSelo.abaixo'), 'selo abaixo');
  assert(/Previsão do mês: 66,1%/.test(corpo()), 'previsão (31 + .67 + .28 + .56 + .56) ÷ 50 = 66,1: ' + corpo());
  const chips = [...q('#biIniCorpo').querySelectorAll('[data-bi-ini-abrir].biIniPar')];
  eq(chips.length, 3, 'no máximo 3 parados');
  assert(/ZZ VELHO/.test(chips[0].textContent) && /há 2 dias/.test(chips[0].textContent) && chips[0].classList.contains('frio'), 'o mais antigo primeiro, frio');
  assert(q('#biIniCorpo .biIniMais') && /\\+1/.test(q('#biIniCorpo .biIniMais').textContent), '+1');
  assert(/2h converte 2× mais/.test(corpo()), 'frase-guia com parado há mais de 2 h');
  assert(!/Ligar|WhatsApp/.test(corpo()), 'sem botões de ação no card');
  let abriu = 0; const abrirOrig = baAbrir; baAbrir = () => { abriu++; };
  clicar(chips[0]); clicar(q('#biIniCorpo .biIniMais'));
  eq(abriu, 2, 'clicar no parado e no +N abre o alerta');
  baAbrir = abrirOrig;

  // acima da média, só parado novo → sem frase-guia
  resp = Object.assign({}, resp, { eu: { contratos: 10, ok: 8, perdeu: 0, parado: 1 }, parados: [{ numero_pedido: 'ZZ1', cliente: 'ZZ NOVO', entrou_em: iso(0.5) }] });
  await carregar();
  assert(q('#biIniCorpo .biIniSelo.acima') && /12 p\\.p\\. acima/.test(corpo()), 'acima da média: ' + corpo());
  assert(!/converte 2× mais/.test(corpo()), 'sem frase-guia quando nada passou de 2 h');
  assert(q('#biIniCorpo .biIniPar.quente'), 'parado quente');

  // sem parados
  resp = Object.assign({}, resp, { parados: [] });
  await carregar();
  assert(/Nenhuma biometria parada/.test(corpo()), 'sem parados');

  // sem contrato no mês (Review Focus 1) e média nula (Review Focus 3)
  resp = Object.assign({}, resp, { eu: { contratos: 0, ok: 0, perdeu: 0, parado: 0 } });
  await carregar();
  assert(/Média do time: 68%/.test(corpo()) && !/Previsão/.test(corpo()), 'sem contratos: só a média');
  resp = Object.assign({}, resp, { eu: { contratos: 10, ok: 6, perdeu: 0, parado: 0 }, media: { contratos: 0, ok: 0, pct: null } });
  await carregar();
  assert(!q('#biIniCorpo .biIniSelo') && !/NaN|null|undefined/.test(corpo()), 'média nula: sem selo, sem NaN: ' + corpo());

  // gestor: precisam de atenção
  currentUser = { id: 'u-s', nome: 'Zz Sup', role: 'supervisor' };
  resp = { mes: '2026-12', papel: 'gestor', eu: null, media: { contratos: 100, ok: 60, pct: 60 }, curva: CURVA, parados: [],
    equipe: [{ neo_usuario_id: 1, nome: 'ZZ ACIMA', contratos: 20, ok: 16, parado: 0, mais_24h: 0 },
             { neo_usuario_id: 2, nome: 'ZZ ABAIXO', contratos: 20, ok: 8, parado: 1, mais_24h: 0 },
             { neo_usuario_id: 3, nome: 'ZZ ESFRIANDO', contratos: 20, ok: 14, parado: 3, mais_24h: 2 }] };
  await carregar();
  const linhas = [...q('#biIniCorpo').querySelectorAll('[data-bi-ini-vend]')];
  eq(linhas.map(l => l.dataset.biIniVend), ['3', '2'], 'só quem precisa, o mais esfriado primeiro');
  assert(/2 com mais de 24 h/.test(linhas[0].textContent), 'mostra quantos com mais de 24 h');
  assert(/60%/.test(corpo()) && /Previsão do mês: 61,7%/.test(corpo()), 'time: 60% e previsão (60 + 2×0,56 + 2×0,28) ÷ 100: ' + corpo());
  clicar(linhas[0]);
  eq(String(bioEstado.sel), '3', 'clique seleciona o consultor na Conversão da biometria');
  eq(dashAbas.atual, 'biometria', 'e abre a sub-aba');
  resp = Object.assign({}, resp, { equipe: [resp.equipe[0]] });
  await carregar();
  assert(/Todos na média ou acima, sem biometria esfriando/.test(corpo()), 'gestor sem ninguém para atenção (Review Focus 4)');

  // erro na RPC: card some
  window.__rpcRespostas.biometria_inicio = () => ({ data: null, error: { message: 'x' } });
  await carregar();
  eq(q('#biIniCard').style.display, 'none', 'erro esconde o card');
  fim();
`);
```

- [ ] **Step 2: Rodar e ver falhar**

Run: `export NODE_PATH=$(cd ../alterar-cnpj/node_modules && pwd); node test_biometria_inicio.js`
Expected: FAIL (`biIniFaixa is not defined`).

- [ ] **Step 3: HTML do card** (dentro de `<div data-dash-area="pontuacao">`, antes de `<!-- Pontuação do vendedor (§180)`)

```html
      <!-- §194 (08/12/2026): Biometria na tela inicial — conversão do mês, você × média do time, previsão e parados (biIni*) -->
      <div class="dashFunil" id="biIniCard" style="display:none">
        <div class="dfHead"><h3 id="biIniTitulo">Biometria</h3></div>
        <div id="biIniCorpo"></div>
      </div>
```

- [ ] **Step 4: CSS** (logo depois da linha `#bioCard .bioKp{…}`)

```css
  /* §194 card Biometria na tela inicial */
  #biIniCard .biIniTopo{display:flex;flex-wrap:wrap;align-items:center;gap:var(--space-2) var(--space-4);}
  #biIniCard .biIniPct{font-size:var(--fs-kpi);font-weight:700;line-height:1;color:var(--c-grafite);}
  #biIniCard .biIniSelo{font-size:var(--fs-sm);font-weight:700;padding:4px 12px;border-radius:999px;}
  #biIniCard .biIniSelo.acima{background:var(--st-ganho-bg);color:var(--st-ganho);}
  #biIniCard .biIniSelo.abaixo{background:var(--st-perdido-bg);color:var(--st-perdido);}
  #biIniCard .biIniSelo.na{background:var(--st-neutro-bg);color:var(--st-neutro);}
  #biIniCard .biIniLinha{margin:var(--space-2) 0 0;color:var(--muted);font-size:var(--fs-sm);}
  #biIniCard .biIniPars{display:flex;flex-wrap:wrap;gap:var(--space-2);margin-top:var(--space-3);}
  #biIniCard .biIniPar,#biIniCard .biIniMais{display:inline-flex;align-items:center;gap:6px;border:1px solid var(--c-linha);background:var(--c-branco);border-radius:999px;padding:4px 12px;font-size:var(--fs-sm);color:var(--c-grafite);cursor:pointer;font-family:inherit;}
  #biIniCard .biIniPar::before{content:'';width:8px;height:8px;border-radius:50%;background:var(--muted);}
  #biIniCard .biIniPar.quente::before{background:var(--st-ganho);}
  #biIniCard .biIniPar.morno::before{background:var(--st-andamento);}
  #biIniCard .biIniPar.frio::before{background:var(--st-perdido);}
  #biIniCard .biIniPar:hover,#biIniCard .biIniMais:hover{border-color:var(--c-sinal);}
  #biIniCard .biIniGuia{margin:var(--space-3) 0 0;font-size:var(--fs-sm);font-weight:600;color:var(--c-bordo);}
  #biIniCard .biIniAtencao{margin-top:var(--space-4);display:flex;flex-direction:column;gap:var(--space-2);}
  #biIniCard .biIniAtencao h4{margin:0;font-size:var(--fs-sm);text-transform:uppercase;color:var(--muted);}
  #biIniCard .biIniVend{display:flex;flex-wrap:wrap;justify-content:space-between;gap:var(--space-2);text-align:left;border:1px solid var(--c-linha);background:var(--c-branco);border-radius:var(--radius-sm);padding:var(--space-2) var(--space-3);cursor:pointer;font-family:inherit;font-size:var(--fs-sm);color:var(--c-grafite);}
  #biIniCard .biIniVend:hover{border-color:var(--c-sinal);}
  #biIniCard .biIniVend small{color:var(--muted);}
```

- [ ] **Step 5: JS do módulo** (logo depois de `function bioSeguirOperacao(op){…}`)

```js
/* ============ §194 Biometria na tela inicial (08/12/2026) ============
   Topo da Pontuação: conversão do mês (regra da biometria_conversao_mes), você × média do time (sem nomes para o
   consultor), previsão (convertidos + chance de cada parado pela idade) e até 3 parados com relógio. Gestor vê o time
   e "precisam de atenção". A RPC biometria_inicio traz tudo; aqui só desenha. O alerta (§184) usa biIniFaixa/biIniChance. */
const biIniEstado = { geracao: 0, dados: null, timer: null };
const BI_INI_MORNO_H = 2, BI_INI_FRIO_H = 24, BI_INI_MAX_PARADOS = 3;
const biIniNum = (n) => String(n).replace('.', ',');
function biIniIdadeH(iso, agora){ return Math.max(0, (agora - new Date(iso).getTime()) / 3600000); }
function biIniFaixa(h){ return h < BI_INI_MORNO_H ? 'quente' : h < BI_INI_FRIO_H ? 'morno' : 'frio'; }
function biIniChance(curva, h){
  const f = (curva || []).find(c => h >= c.de_h && (c.ate_h == null || h < c.ate_h));
  return f && f.chance != null ? Number(f.chance) : null;
}
function biIniPct(ok, contratos){ return contratos > 0 ? Math.round(ok / contratos * 1000) / 10 : null; }
function biIniPrevisao(ok, contratos, chances){
  if(!(contratos > 0)) return null;
  return Math.round((ok + chances.reduce((s, c) => s + (Number(c) || 0) / 100, 0)) / contratos * 1000) / 10;
}
function biIniSelo(pct, media){
  if(pct == null || media == null) return null;
  const d = Math.round((pct - media) * 10) / 10;
  if(Math.abs(d) < 1) return { classe: 'na', texto: 'na média do time' };
  return d > 0 ? { classe: 'acima', texto: '▲ ' + biIniNum(d) + ' p.p. acima da média' } : { classe: 'abaixo', texto: '▼ ' + biIniNum(-d) + ' p.p. abaixo da média' };
}
function biIniTempo(h){
  if(h < 1) return 'há ' + Math.max(1, Math.round(h * 60)) + ' min';
  if(h < 24) return 'há ' + Math.floor(h) + ' h';
  const d = Math.floor(h / 24);
  return 'há ' + d + (d === 1 ? ' dia' : ' dias');
}
function biIniTopoHtml(pct, media, prev){
  const selo = biIniSelo(pct, media);
  return `<div class="biIniTopo"><span class="biIniPct">${biIniNum(pct)}%</span>`
    + (selo ? `<span class="biIniSelo ${selo.classe}">${escapeHtml(selo.texto)}</span>` : '') + `</div>`
    + (prev != null ? `<p class="biIniLinha">Previsão do mês: <b>${biIniNum(prev)}%</b></p>` : '');
}
function biIniConsultorHtml(d, agora){
  const eu = d.eu, media = d.media ? d.media.pct : null;
  if(!eu || !(eu.contratos > 0)) return `<p class="biIniLinha">Média do time: <b>${media == null ? '—' : biIniNum(media) + '%'}</b></p>`;
  const pars = (d.parados || []).map(p => Object.assign({}, p, { h: biIniIdadeH(p.entrou_em, agora) })).sort((a, b) => b.h - a.h);
  const pct = biIniPct(eu.ok, eu.contratos), prev = biIniPrevisao(eu.ok, eu.contratos, pars.map(p => biIniChance(d.curva, p.h)));
  const vis = pars.slice(0, BI_INI_MAX_PARADOS), resto = pars.length - vis.length;
  const lista = pars.length
    ? `<div class="biIniPars">${vis.map(p => `<button type="button" class="biIniPar ${biIniFaixa(p.h)}" data-bi-ini-abrir>${escapeHtml(p.cliente || 'Pedido ' + p.numero_pedido)} · ${biIniTempo(p.h)}</button>`).join('')}`
      + (resto > 0 ? `<button type="button" class="biIniMais" data-bi-ini-abrir>+${resto}</button>` : '') + `</div>`
      + (pars.some(p => p.h >= BI_INI_MORNO_H) ? '<p class="biIniGuia">Biometria feita em até 2h converte 2× mais.</p>' : '')
    : '<p class="biIniLinha">Nenhuma biometria parada.</p>';
  return biIniTopoHtml(pct, media, prev) + lista;
}
function biIniGestorHtml(d){
  const m = d.media || {}, eq = d.equipe || [], pct = biIniPct(m.ok, m.contratos);
  if(pct == null) return '<p class="biIniLinha">Sem contratos no mês.</p>';
  const cMorno = biIniChance(d.curva, BI_INI_MORNO_H), cFrio = biIniChance(d.curva, BI_INI_FRIO_H);
  const chances = eq.flatMap(l => [...Array(Math.max(0, l.parado - l.mais_24h)).fill(cMorno), ...Array(Math.max(0, l.mais_24h)).fill(cFrio)]);
  const atencao = eq.map(l => Object.assign({}, l, { pct: biIniPct(l.ok, l.contratos) }))
    .filter(l => l.mais_24h > 0 || (l.pct != null && l.pct < pct))
    .sort((a, b) => b.mais_24h - a.mais_24h || a.pct - b.pct);
  const linhas = atencao.length
    ? atencao.map(l => { const dif = Math.round((l.pct - pct) * 10) / 10;
        return `<button type="button" class="biIniVend" data-bi-ini-vend="${escapeHtml(l.neo_usuario_id)}"><span><b>${escapeHtml(l.nome)}</b> · ${biIniNum(l.pct)}% <small>(${dif >= 0 ? '+' : ''}${biIniNum(dif)} p.p.)</small></span>`
          + (l.mais_24h > 0 ? `<small>${l.mais_24h} com mais de 24 h</small>` : '') + `</button>`; }).join('')
    : '<p class="biIniLinha">Todos na média ou acima, sem biometria esfriando.</p>';
  return biIniTopoHtml(pct, null, biIniPrevisao(m.ok, m.contratos, chances)) + `<div class="biIniAtencao"><h4>Precisam de atenção</h4>${linhas}</div>`;
}
function biIniRelogio(ligar){
  if(ligar && !biIniEstado.timer) biIniEstado.timer = setInterval(() => { if(document.visibilityState !== 'hidden') biIniRender(); }, 60000);
  else if(!ligar && biIniEstado.timer){ clearInterval(biIniEstado.timer); biIniEstado.timer = null; }
}
function biIniRender(){
  const card = document.getElementById('biIniCard'), box = document.getElementById('biIniCorpo'), d = biIniEstado.dados;
  if(!card || !box) return;
  if(!d || !currentUser){ card.style.display = 'none'; box.innerHTML = ''; biIniRelogio(false); return; }
  card.style.display = 'block';
  document.getElementById('biIniTitulo').textContent = 'Biometria · ' + ntMesRotulo(d.mes);
  box.innerHTML = d.papel === 'gestor' ? biIniGestorHtml(d) : biIniConsultorHtml(d, Date.now());
  biIniRelogio(d.papel !== 'gestor' && (d.parados || []).length > 0);
}
async function biIniCarregar(){
  const g = ++biIniEstado.geracao;
  const r = await ppSeguro(() => sb.rpc('biometria_inicio', { p_fora: [...NEO_IDS_FORA_DO_DASHBOARD] }));
  if(g !== biIniEstado.geracao) return;
  if(r && r.error) console.error('biometria_inicio:', r.error);
  biIniEstado.dados = r && !r.error && r.data ? r.data : null;
  biIniRender();
}
document.getElementById('biIniCard').addEventListener('click', (e) => {
  if(e.target.closest('[data-bi-ini-abrir]')){ baAbrir(); return; }
  const v = e.target.closest('[data-bi-ini-vend]');
  if(!v) return;
  bioEstado.sel = v.dataset.biIniVend;
  dashAbas.atual = 'biometria'; dashAbas.escolhida = true;
  dashAbasMostrar();
  if(bioEstado.rows.length) bioRender();
});
```

- [ ] **Step 6: Ligar no fluxo** (em `ntAbrir`, `dashAbasLista` e `MutationObserver`)

Em `ntAbrir`, trocar:
```js
  if(!currentUser || !['consultor', 'supervisor', 'admin'].includes(currentUser.role)){ ntEstado.linhas = []; ntRender(); return; }
```
por:
```js
  if(!currentUser || !['consultor', 'supervisor', 'admin'].includes(currentUser.role)){ ntEstado.linhas = []; ntRender(); biIniEstado.dados = null; biIniRender(); return; }
```
e `  ntCarregar(); bioCarregar();` por `  ntCarregar(); bioCarregar(); biIniCarregar();`.

Em `dashAbasLista`, trocar `if(vis('notaCard') || vis('meuDiaCard'))` por `if(vis('notaCard') || vis('meuDiaCard') || vis('biIniCard'))`.

No `MutationObserver` do §189, trocar `['notaCard', 'bioCard', 'meuDiaCard']` por `['notaCard', 'bioCard', 'meuDiaCard', 'biIniCard']`.

- [ ] **Step 7: Gerar e rodar**

Run: `python build_painel.py && node test_biometria_inicio.js && node test_alerta_biometria.js`
Expected: `RESULTADO: N passaram, 0 falharam` nos dois.

- [ ] **Step 8: Checar as divs** (memória `feedback-html-divs-balanceadas`)

Run: `python -c "import re;s=open('_template.html',encoding='utf-8').read();print(len(re.findall(r'<div\b',s)), s.count('</div>'))"`
Expected: a diferença entre os dois números é a mesma da `oficial/main` (rodar igual em `git show oficial/main:_template.html`).

- [ ] **Step 9: Commit** (mostrar a mensagem ao Rafael e esperar o ok)

```bash
git add _template.html painel_clientes_apex.html test_biometria_inicio.js
git commit -m "feat(§194): card Biometria na tela inicial (conversão, você × média, previsão e parados)"
```

---

### Task 3: Alerta que esquenta

**Files:**
- Modify: `_template.html`:
  - `baRender` (~19353);
  - CSS do alerta, depois de `.baInfo{…}` (~757).
- Modify: `test_biometria_inicio.js` (acrescentar o bloco antes do `fim();`)

**Interfaces:**
- Consumes: `biIniIdadeH`, `biIniFaixa`, `biIniChance`, `biIniNum`, `biIniEstado` (Task 2); `baEstado`, `baPendentes`, `baChave` (§184).
- Produces: cartão `.baCartao` com `<span class="baIdade baIdade-{quente|morno|frio}">`; `#baTitulo` com "ESFRIANDO" quando houver frio.

- [ ] **Step 1: Teste que falha** (acrescentar em `test_biometria_inicio.js`, antes do `fim();`)

```js
  // §194 alerta que esquenta
  currentUser = { id: 'u-c', nome: 'Zzc Consultor', role: 'consultor' };
  biIniEstado.dados = null;                      // Review Focus 5: alerta antes do card carregar
  baEstado.lista = [{ numero_pedido: 'ZZA', cliente: 'ZZ NOVO', entrou_em: iso(0.5), telefone: null },
                    { numero_pedido: 'ZZB', cliente: 'ZZ VELHO', entrou_em: iso(30), telefone: null },
                    { numero_pedido: 'ZZC', cliente: 'ZZ MEIO', entrou_em: iso(5), telefone: null }];
  baEstado.registrados = new Set(); baEstado.aberto = true;
  baRender();
  const cs = [...q('#baLista').querySelectorAll('.baCartao')];
  eq(cs.map(c => c.querySelector('h3').textContent), ['ZZ VELHO', 'ZZ MEIO', 'ZZ NOVO'], 'alerta: o mais antigo primeiro');
  assert(cs[0].querySelector('.baIdade-frio') && /esfriou/.test(cs[0].textContent) && !/null|%/.test(cs[0].querySelector('.baIdade').textContent), 'frio sem curva: só "esfriou"');
  assert(cs[1].querySelector('.baIdade-morno') && /esfriando/.test(cs[1].textContent), 'morno');
  assert(cs[2].querySelector('.baIdade-quente') && /melhor hora/.test(cs[2].textContent), 'quente');
  assert(/ESFRIANDO/.test(q('#baTitulo').textContent), 'título muda com pedido frio');
  biIniEstado.dados = { curva: CURVA };
  baRender();
  assert(/chance caiu para 28%/.test(q('#baLista .baCartao').textContent), 'frio com curva mostra a chance');
  baEstado.lista = [baEstado.lista[0]];
  baRender();
  assert(!/ESFRIANDO/.test(q('#baTitulo').textContent) && /LIGUE AGORA/.test(q('#baTitulo').textContent), 'sem frio, título normal');
  baEstado.lista = []; baEstado.aberto = false; baRender();
```

- [ ] **Step 2: Rodar e ver falhar**

Run: `node test_biometria_inicio.js`
Expected: FAIL em "alerta: o mais antigo primeiro".

- [ ] **Step 3: CSS** (logo depois de `.baInfo{…}`)

```css
  .baIdade{display:inline-block;margin-left:var(--space-2);padding:2px 10px;border-radius:999px;font-size:var(--fs-xs);font-weight:700;vertical-align:middle;}
  .baIdade-quente{background:var(--st-ganho-bg);color:var(--st-ganho);}
  .baIdade-morno{background:var(--st-andamento-bg);color:var(--st-andamento);}
  .baIdade-frio{background:var(--st-perdido-bg);color:var(--st-perdido);}
```

- [ ] **Step 4: `baRender`**: ordenar, mostrar o selo e mudar o título

Trocar a primeira linha:
```js
  const pend = baPendentes(), agora = Date.now();
```
por:
```js
  // §194: do mais antigo para o mais novo, com selo de idade (quente/morno/frio)
  const agora = Date.now(), curva = biIniEstado.dados && biIniEstado.dados.curva;
  const pend = baPendentes().slice().sort((a, b) => new Date(a.entrou_em) - new Date(b.entrou_em));
  const frio = pend.some(p => biIniFaixa(biIniIdadeH(p.entrou_em, agora)) === 'frio');
  document.getElementById('baTitulo').innerHTML = frio ? 'BIOMETRIA ESFRIANDO <span>— LIGUE AGORA</span>' : 'BIOMETRIA <span>— LIGUE AGORA</span>';
  const idadeHtml = (p) => {
    const h = biIniIdadeH(p.entrou_em, agora), fx = biIniFaixa(h), ch = biIniChance(curva, h);
    const t = fx === 'quente' ? 'agora é a melhor hora' : fx === 'morno' ? 'esfriando' : (ch != null ? 'esfriou: chance caiu para ' + biIniNum(ch) + '%' : 'esfriou');
    return `<span class="baIdade baIdade-${fx}">${escapeHtml(t)}</span>`;
  };
```
E, no cartão, trocar `<h3>${escapeHtml(p.cliente || '(sem nome)')}</h3>` por
`<h3>${escapeHtml(p.cliente || '(sem nome)')}</h3>${idadeHtml(p)}`.

- [ ] **Step 5: Gerar e rodar**

Run: `python build_painel.py && node test_biometria_inicio.js && node test_alerta_biometria.js`
Expected: 0 falhas nos dois. O `test_alerta_biometria` confere a ordem dos cartões: P1 entrou há 3 min e P2 há 90 min, então a ordem nova põe o P2 primeiro. Se alguma verificação de ordem quebrar, ajustar só a expectativa de ordem nesse teste, com o comentário `// §194: o mais antigo primeiro`.

- [ ] **Step 6: Commit** (mostrar a mensagem e esperar o ok)

```bash
git add _template.html painel_clientes_apex.html test_biometria_inicio.js test_alerta_biometria.js
git commit -m "feat(§194): alerta de biometria esquenta com a idade do pedido (ordem, selo e título)"
```

---

### Task 4: Prévia, suíte, publicação, REGRAS e push

**Files:**
- Modify: `REGRAS_NEGOCIO.md` (seção nova §194 no fim; conferir depois do fetch que ainda está livre)

- [ ] **Step 1: Prévia local** com dados fictícios para o Rafael ver o card do consultor e o do gestor. Usar a técnica de `previa_detalhe.js` no scratchpad: script que carrega o `_template.html` no navegador com as RPCs simuladas, ou captura com chrome-devtools a 1200 px e a 420 px.
- [ ] **Step 2: Suíte inteira** `bash run_tests.sh` (em segundo plano). Falhas aceitas: só as que também falham na `oficial/main`. Conferir rodando essas mesmas numa worktree `--detach` da oficial.
- [ ] **Step 3: Com o ok do Rafael, publicar:** `git fetch oficial`; se a oficial andou, fazer merge e rebuild. Baixar o ar e comparar com a `oficial/main`. No **mesmo comando**: MD5 do ar igual ao esperado → backup em `~/deploy_backups/…antes194` → `scp` para `.novo` → `mv`. Depois, `curl` para conferir o MD5 e `vigia/vigia_painel.ps1 -Aceitar`.
- [ ] **Step 4: REGRAS §194:** o que é, a regra, a curva, a RPC, o card, o gestor, o alerta, os testes e o status NO AR (MD5 e horário).
- [ ] **Step 5: Commit e push** (mostrar a mensagem e esperar o ok): `git fetch oficial` → `git push oficial HEAD:main`, sem force.
- [ ] **Step 6: Memória:** atualizar a linha do REGRAS no `MEMORY.md` (§194 no ar e próxima livre).
