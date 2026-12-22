# §235 Viabilidade de fibra pelo portal Claro — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** o agente do WhatsApp responde na hora se tem fibra Claro no CEP do cliente, consultando a API do portal de parceiros com a chave que o Rafael cola no painel.

**Architecture:** função pura `portal.ts` (consulta + leitura da resposta) chamada pela ferramenta nova `consultar_viabilidade` do agente; `index.ts` liga a ferramenta ao banco (chave numa tabela só do servidor), ao ViaCEP e ao `fetch`. Painel: cartão de admin para colar a chave e linha "Viabilidade" na ficha do WhatsApp. Sem fila, sem robô.

**Tech Stack:** Supabase (Postgres + Edge Function Deno/TypeScript), `node --test` para a função, jsdom para o painel (`_template.html` → `build_painel.py`).

**Spec:** `docs/superpowers/specs/2026-12-21-viabilidade-portal-claro-design.md`

## Global Constraints

- Repo público: nenhum CEP real de cliente, endereço, CNPJ, telefone ou chave em código, testes ou logs. Testes usam CEP `00000-000`/`11111-111` e cidades inventadas.
- A chave nunca volta ao navegador nem aparece em log; só `portal_claro_chave()` (service_role) a lê.
- Login do portal é humano. Nada tenta passar ou contornar captcha: captcha ligado = cair na reserva.
- API: `GET https://api.conexaoclarobrasil.com.br/vendas/api/viabilidade/endereco/net?cep=00000-000&cidade=<codigo>`; headers `Authorization: Bearer <chave>`, `X-Usuario-Canal: AGENTE_AUTORIZADO`, `g-recaptcha-response: null`, `x-flag-captcha: false`, `Origin: https://app.conexaoclarobrasil.com.br`. Resposta `200 { enderecos: [...] }`: com item = tem; `[]` = não tem.
- Cidades: `GET https://api.conexaoclarobrasil.com.br/localizacao/api/viabilidade/cidades?uf=SP` → `[{ codigo: "6129", nome: "SANTO ANDRE", uf: "SP", ... }]` (mesmos headers).
- Painel: design "Sinal de Ápice" intocado; só classes existentes (`.card`, `.field`, `.btn`, `.desc`); avisos com `mostrarAviso`; editar só `_template.html` e gerar com `python build_painel.py`; LF.
- Produção (migration, deploy, publicação, push) só com ok do Rafael na hora; commit só depois de mostrar a mensagem (sem assinatura de IA).
- Testes da função: `NODE_PATH=/c/Users/acer1/Downloads/apex-smart-solutions/.worktrees/consulta-socios/node_modules node --test supabase/functions/whatsapp-webhook/*.test.ts` (rodar na raiz do worktree).

## Review Focus

1. Cliente com acento/caixa diferente no nome da cidade (ViaCEP "São Paulo" × portal "SAO PAULO") → acha a cidade. Teste em Task 2.
2. CEP vindo da ficha só com 8 dígitos → vai para a API com traço (`00000-000`); sem isso todo CEP viraria "não tem". Teste em Task 2.
3. Fibra no mesmo endereço da entrega dos chips pela Receita → o CEP sai de `endereco_receita` ("…, CEP 00000-000"). Teste em Task 1.
4. Portal pede captcha ou a chave caiu → resposta de reserva e nenhuma nova tentativa com a chave morta (`portal_claro_chave` devolve null depois de `caiu`). Testes em Tasks 2 e 3; SQL em Task 4.
5. Admin cola "Bearer xxxx" inteiro em vez de só o código → o banco guarda só o código. SQL em Task 4; teste do painel em Task 5.

---

### Task 1: `cepDaFibra` e campos novos na ficha

**Files:**
- Modify: `supabase/functions/whatsapp-webhook/ficha.ts` (tipo `Ficha`, nova função depois de `temEntregaChip`)
- Test: `supabase/functions/whatsapp-webhook/ficha.test.ts`

**Interfaces:**
- Produces: `cepDaFibra(f: Ficha): string | null` (8 dígitos ou null); `Ficha.viab_resultado?: "tem" | "nao_tem" | "nao_consultado"`, `Ficha.viab_cep?: string`.

- [ ] **Step 1: Teste que falha** — acrescentar `cepDaFibra` ao import de `./ficha.ts` e, no fim do arquivo:

```ts
test("§235 cepDaFibra: qual CEP consultar", () => {
  const chip = { servicos: ["moveis", "fibra"], moveis: { total: 1, partes: [{ modalidade: "nova", quantidade: 1 }] } } as Ficha;
  assert.equal(cepDaFibra({ servicos: ["moveis"] } as Ficha), null, "sem fibra");
  assert.equal(cepDaFibra({ servicos: ["fibra"], cep: "00000000" } as Ficha), "00000000", "só fibra: CEP da instalação");
  assert.equal(cepDaFibra({ ...chip, cep_fibra: "11111111" }), null, "chips sem saber se é o mesmo endereço: ainda não");
  assert.equal(cepDaFibra({ ...chip, fibra_mesmo_endereco: false, cep_fibra: "11111111" }), "11111111", "outro endereço");
  assert.equal(cepDaFibra({ ...chip, fibra_mesmo_endereco: true, entrega_receita: false, cep: "22222222" }), "22222222", "mesmo endereço, entrega em outro endereço");
  assert.equal(cepDaFibra({ ...chip, fibra_mesmo_endereco: true, entrega_receita: true, endereco_receita: "Rua Zz, 10, Centro, Cidade Zz/ZZ, CEP 33333-333" }), "33333333", "mesmo endereço da Receita");
  assert.equal(cepDaFibra({ ...chip, fibra_mesmo_endereco: true, entrega_receita: true, endereco_receita: "Rua Zz, 10" }), null, "Receita sem CEP");
});
```

- [ ] **Step 2: Rodar e ver falhar** — comando dos testes (Global Constraints). Esperado: FAIL, `cepDaFibra` não exportado.

- [ ] **Step 3: Implementar** — no tipo `Ficha`, depois de `documentos?: Documento[];`:

```ts
  viab_resultado?: "tem" | "nao_tem" | "nao_consultado";   // §235: viabilidade de fibra no portal Claro (servidor preenche)
  viab_cep?: string;                                       // §235: CEP que foi consultado
```

Depois de `temEntregaChip`:

```ts
// §235: CEP do endereço da fibra, na ordem em que a ficha decide o endereço; null = ainda não dá para consultar
export function cepDaFibra(f: Ficha): string | null {
  if (!(f.servicos ?? []).includes("fibra")) return null;
  if (!temEntregaChip(f)) return f.cep ?? null;
  if (f.fibra_mesmo_endereco === false) return f.cep_fibra ?? null;
  if (f.fibra_mesmo_endereco !== true) return null;
  if (f.entrega_receita === false) return f.cep ?? null;
  const m = (f.endereco_receita ?? "").match(/CEP (\d{5})-?(\d{3})/);
  return f.entrega_receita === true && m ? m[1] + m[2] : null;
}
```

- [ ] **Step 4: Rodar e ver passar.** Esperado: PASS (os 88 anteriores continuam passando).

- [ ] **Step 5: Commit** (mostrar a mensagem ao Rafael antes) — `feat(§235): cepDaFibra e campos de viabilidade na ficha`.

---

### Task 2: `portal.ts` — consulta ao portal

**Files:**
- Create: `supabase/functions/whatsapp-webhook/portal.ts`
- Test: `supabase/functions/whatsapp-webhook/portal.test.ts`

**Interfaces:**
- Produces:
  - `type Viab = { tem: boolean } | { erro: "sem_chave" | "expirou" | "captcha" | "fora_do_ar" | "cidade" }`
  - `type Buscar = (url: string, headers: Record<string, string>) => Promise<{ status: number; corpo: unknown }>` (lança em timeout/rede)
  - `normalizarCidade(s: string): string`
  - `consultarViabilidade(buscar: Buscar, chave: string | null, uf: string, cidade: string, cep8: string): Promise<Viab>`

- [ ] **Step 1: Teste que falha** — `portal.test.ts`:

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { consultarViabilidade, normalizarCidade } from "./portal.ts";
import type { Buscar } from "./portal.ts";

const CIDADES = [{ codigo: "9001", nome: "CIDADE ZZ", uf: "ZZ" }, { codigo: "9002", nome: "SAO ZZ", uf: "ZZ" }];
function falso(resp: (url: string) => { status: number; corpo: unknown }) {
  const urls: string[] = []; const heads: Record<string, string>[] = [];
  const b: Buscar = async (url, h) => { urls.push(url); heads.push(h); return resp(url); };
  return { b, urls, heads };
}
const ok = (enderecos: unknown[]) => (url: string) => url.includes("/cidades") ? { status: 200, corpo: CIDADES } : { status: 200, corpo: { cep: null, enderecos } };

test("normalizarCidade: sem acento, maiúsculo, espaços", () => {
  assert.equal(normalizarCidade("  São Zz "), "SAO ZZ");
});

test("tem / não tem; CEP com traço; código da cidade; headers", async () => {
  const a = falso(ok([{ logradouro: "RUA ZZ" }]));
  assert.deepEqual(await consultarViabilidade(a.b, "k", "ZZ", "São Zz", "00000000"), { tem: true });
  assert.match(a.urls[0], /\/localizacao\/api\/viabilidade\/cidades\?uf=ZZ$/);
  assert.match(a.urls[1], /\/vendas\/api\/viabilidade\/endereco\/net\?cep=00000-000&cidade=9002$/);
  assert.equal(a.heads[1].Authorization, "Bearer k");
  assert.equal(a.heads[1]["X-Usuario-Canal"], "AGENTE_AUTORIZADO");
  assert.equal(a.heads[1]["x-flag-captcha"], "false");
  const n = falso(ok([]));
  assert.deepEqual(await consultarViabilidade(n.b, "k", "ZZ", "Cidade Zz", "11111111"), { tem: false });
});

test("erros: sem chave, 401, captcha, 500, rede, cidade", async () => {
  const nada = falso(ok([]));
  assert.deepEqual(await consultarViabilidade(nada.b, null, "ZZ", "Cidade Zz", "00000000"), { erro: "sem_chave" });
  assert.equal(nada.urls.length, 0, "sem chave não chama o portal");
  assert.deepEqual(await consultarViabilidade(falso(() => ({ status: 401, corpo: null })).b, "k", "ZY", "Cidade Zz", "00000000"), { erro: "expirou" });
  const cap = (url: string) => url.includes("/cidades") ? { status: 200, corpo: CIDADES } : { status: 400, corpo: { message: "Captcha inválido" } };
  assert.deepEqual(await consultarViabilidade(falso(cap).b, "k", "ZZ", "Cidade Zz", "00000000"), { erro: "captcha" });
  const e500 = (url: string) => url.includes("/cidades") ? { status: 200, corpo: CIDADES } : { status: 500, corpo: null };
  assert.deepEqual(await consultarViabilidade(falso(e500).b, "k", "ZZ", "Cidade Zz", "00000000"), { erro: "fora_do_ar" });
  const rede: Buscar = async () => { throw new Error("timeout"); };
  assert.deepEqual(await consultarViabilidade(rede, "k", "ZX", "Cidade Zz", "00000000"), { erro: "fora_do_ar" });
  assert.deepEqual(await consultarViabilidade(falso(ok([])).b, "k", "ZZ", "Outra", "00000000"), { erro: "cidade" });
});
```

- [ ] **Step 2: Rodar e ver falhar.** Esperado: FAIL, módulo `./portal.ts` não existe.

- [ ] **Step 3: Implementar** — `portal.ts`:

```ts
// §235: viabilidade de fibra pela API do portal de parceiros da Claro. Puro: a rede chega por `buscar`.
// Spec: docs/superpowers/specs/2026-12-21-viabilidade-portal-claro-design.md. O login é humano (captcha): aqui só se usa a chave.
const API = "https://api.conexaoclarobrasil.com.br";

export type Viab = { tem: boolean } | { erro: "sem_chave" | "expirou" | "captcha" | "fora_do_ar" | "cidade" };
export type Buscar = (url: string, headers: Record<string, string>) => Promise<{ status: number; corpo: unknown }>;

export const normalizarCidade = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toUpperCase();

const cidades = new Map<string, { codigo: string; nome: string }[]>();   // por UF; a lista do portal muda raramente

export async function consultarViabilidade(buscar: Buscar, chave: string | null, uf: string, cidade: string, cep8: string): Promise<Viab> {
  if (!chave) return { erro: "sem_chave" };
  const h = { Authorization: `Bearer ${chave}`, "X-Usuario-Canal": "AGENTE_AUTORIZADO", "g-recaptcha-response": "null",
    "x-flag-captcha": "false", Origin: "https://app.conexaoclarobrasil.com.br", Accept: "application/json" };
  const erroHttp = (r: { status: number; corpo: unknown }): Viab =>
    r.status === 401 || r.status === 403 ? { erro: "expirou" }
      : /captcha/i.test(JSON.stringify(r.corpo ?? "")) ? { erro: "captcha" } : { erro: "fora_do_ar" };
  try {
    let lista = cidades.get(uf);
    if (!lista) {
      const r = await buscar(`${API}/localizacao/api/viabilidade/cidades?uf=${uf}`, h);
      if (r.status !== 200 || !Array.isArray(r.corpo)) return erroHttp(r);
      lista = r.corpo as { codigo: string; nome: string }[];
      cidades.set(uf, lista);
    }
    const alvo = normalizarCidade(cidade);
    const c = lista.find((x) => normalizarCidade(String(x.nome)) === alvo);
    if (!c) return { erro: "cidade" };
    const r = await buscar(`${API}/vendas/api/viabilidade/endereco/net?cep=${cep8.slice(0, 5)}-${cep8.slice(5)}&cidade=${c.codigo}`, h);
    if (r.status !== 200) return erroHttp(r);
    const e = (r.corpo as { enderecos?: unknown[] } | null)?.enderecos;
    return Array.isArray(e) ? { tem: e.length > 0 } : { erro: "fora_do_ar" };
  } catch {
    return { erro: "fora_do_ar" };
  }
}
```

(Os testes usam UFs diferentes — `ZZ`, `ZY`, `ZX` — onde o cache por UF poderia mascarar o caso.)

- [ ] **Step 4: Rodar e ver passar.**

- [ ] **Step 5: Commit** — `feat(§235): portal.ts consulta a viabilidade na API do portal Claro`.

---

### Task 3: ferramenta `consultar_viabilidade` no agente

**Files:**
- Modify: `supabase/functions/whatsapp-webhook/agente.ts` (`DepsAgente`, `FERRAMENTAS` depois de `consultar_pedido`, `executar` depois do `case "consultar_pedido"`)
- Modify: `supabase/functions/whatsapp-webhook/prompt.ts` (uma linha nas regras de fibra)
- Test: `supabase/functions/whatsapp-webhook/agente.test.ts`

**Interfaces:**
- Consumes: `cepDaFibra` (Task 1), `Viab` (Task 2).
- Produces: `DepsAgente.viabilidade(cep: string): Promise<Viab>`; ferramenta `consultar_viabilidade` sem parâmetros; grava `viab_resultado`/`viab_cep` na ficha.

- [ ] **Step 1: Teste que falha** — em `agente.test.ts`:
  - na fixture `montar`, depois de `statusPedido`: `async viabilidade() { return { tem: true }; },`
  - na lista do teste de nomes (linha ~72), acrescentar `"consultar_viabilidade"` logo depois de `"consultar_pedido"`;
  - no fim:

```ts
test("§235 consultar_viabilidade: tem, não tem, erro e sem CEP", async () => {
  const FIBRA = { servicos: ["fibra"], cep: "00000000" };
  const a = montar({ conversa: { ficha: FIBRA }, roteiro: [ferramenta("consultar_viabilidade", {}), texto("Tem fibra aí!")] });
  assert.equal(await atender("c1", a.d), "respondeu");
  assert.match((a.log.pedidos[1] as Record<string, any>).messages.at(-1).content[0].content, /Tem fibra Claro/);
  assert.equal(a.log.salvos.at(-1)?.ficha?.viab_resultado, "tem");
  assert.equal(a.log.salvos.at(-1)?.ficha?.viab_cep, "00000000");
  const b = montar({ conversa: { ficha: FIBRA }, roteiro: [ferramenta("consultar_viabilidade", {}), texto("ok")] });
  b.d.viabilidade = async () => ({ tem: false });
  await atender("c1", b.d);
  assert.match((b.log.pedidos[1] as Record<string, any>).messages.at(-1).content[0].content, /Não tem fibra/);
  assert.equal(b.log.salvos.at(-1)?.ficha?.viab_resultado, "nao_tem");
  const c = montar({ conversa: { ficha: FIBRA }, roteiro: [ferramenta("consultar_viabilidade", {}), texto("ok")] });
  c.d.viabilidade = async () => { throw new Error("rede"); };
  await atender("c1", c.d);
  assert.match((c.log.pedidos[1] as Record<string, any>).messages.at(-1).content[0].content, /consultor confirma/);
  assert.equal(c.log.salvos.at(-1)?.ficha?.viab_resultado, "nao_consultado");
  const e = montar({ conversa: { ficha: { servicos: ["fibra"] } }, roteiro: [ferramenta("consultar_viabilidade", {}), texto("Qual o CEP?")] });
  let chamou = false; e.d.viabilidade = async () => { chamou = true; return { tem: true }; };
  await atender("c1", e.d);
  assert.equal(chamou, false, "sem CEP não consulta");
  assert.match((e.log.pedidos[1] as Record<string, any>).messages.at(-1).content[0].content, /Peça o CEP/);
});
```

- [ ] **Step 2: Rodar e ver falhar.** Esperado: FAIL na lista de ferramentas e no teste novo.

- [ ] **Step 3: Implementar**
  - `agente.ts` imports: `cepDaFibra` no import de `./ficha.ts`; `import type { Viab } from "./portal.ts";`
  - `DepsAgente`, depois de `statusPedido`:

```ts
  viabilidade(cep: string): Promise<Viab>;   // §235: fibra no portal Claro pelo CEP (8 dígitos)
```

  - `FERRAMENTAS`, depois de `consultar_pedido`:

```ts
  { name: "consultar_viabilidade", description: "Confere no sistema da Claro se tem fibra no endereço da instalação. Use quando o cliente quer fibra e o CEP desse endereço já está salvo na ficha. Uma vez por endereço.",
    input_schema: { type: "object", properties: {} } },
```

  - `executar`, depois do `case "consultar_pedido"`:

```ts
    case "consultar_viabilidade": {
      const cep = cepDaFibra(ficha);
      if (!cep) return { ficha, conteudo: "Ainda não sei o CEP do endereço da fibra. Peça o CEP e o número e salve com salvar_ficha antes de consultar.", erro: true };
      const r = await d.viabilidade(cep).catch((): Viab => ({ erro: "fora_do_ar" }));
      const f: Ficha = { ...ficha, viab_cep: cep, viab_resultado: "tem" in r ? (r.tem ? "tem" : "nao_tem") : "nao_consultado" };
      await d.salvar(conversa, { ficha: f, alertas: alertas(f) });
      if (!("tem" in r)) return { ficha: f, conteudo: "Não deu para conferir agora. Diga que o consultor confirma a cobertura da fibra e siga a conversa normalmente." };
      return { ficha: f, conteudo: r.tem
        ? "Tem fibra Claro nesse endereço. Diga isso ao cliente e siga a venda da fibra."
        : "Não tem fibra nesse endereço. Diga com cuidado e, se fizer sentido, ofereça as linhas móveis." };
    }
```

  - `prompt.ts`: na parte de fibra do `SISTEMA`, acrescentar a frase "Quando o cliente quer fibra e o CEP da instalação já está na ficha, chame consultar_viabilidade uma vez; antes disso não prometa que tem cobertura." (localizar com `grep -n "fibra" supabase/functions/whatsapp-webhook/prompt.ts` e pôr junto da regra de endereço da fibra).

- [ ] **Step 4: Rodar e ver passar** (todos os testes da função).

- [ ] **Step 5: Commit** — `feat(§235): ferramenta consultar_viabilidade no agente`.

---

### Task 4: banco e ligação na Edge Function

**Files:**
- Create: `supabase/migrations/20261222120000_portal_claro_viabilidade.sql`
- Modify: `supabase/functions/whatsapp-webhook/index.ts` (import e deps, perto de `statusPedido`, linha ~119)

**Interfaces:**
- Produces (SQL): `portal_claro_conectar(p_chave text) returns void` (admin), `portal_claro_status() returns jsonb` (admin: `tem_chave, conectado_em, caiu_em, motivo_queda`), `portal_claro_chave() returns text` (service_role; null se caiu), `portal_claro_caiu(p_motivo text) returns void` (service_role).
- Consumes: `consultarViabilidade`, `Buscar` (Task 2).

- [ ] **Step 1: Migration**

```sql
-- §235 (22/12/2026): chave de acesso do portal de parceiros da Claro para o agente conferir viabilidade de fibra.
-- O login no portal é humano (reCAPTCHA); o admin cola a chave no painel. A chave nunca sai do servidor.
-- Spec: docs/superpowers/specs/2026-12-21-viabilidade-portal-claro-design.md
begin;

create table if not exists public.portal_claro_sessao (
  id boolean primary key default true check (id),
  chave text,
  conectado_em timestamptz,
  caiu_em timestamptz,
  motivo_queda text
);
alter table public.portal_claro_sessao enable row level security;   -- sem policy: só security definer e service_role
revoke all on public.portal_claro_sessao from anon, authenticated;

create or replace function public.portal_claro_conectar(p_chave text)
returns void language plpgsql security definer set search_path = public as $$
declare v text := btrim(regexp_replace(coalesce(p_chave, ''), '^\s*(authorization:\s*)?bearer\s+', '', 'i'));
begin
  if (select role from public.profiles where id = auth.uid()) is distinct from 'admin' then raise exception 'sem permissão' using errcode = '42501'; end if;
  if length(v) < 20 or length(v) > 200 or v ~ '\s' then raise exception 'chave inválida' using errcode = '22023'; end if;
  insert into public.portal_claro_sessao (id, chave, conectado_em, caiu_em, motivo_queda) values (true, v, now(), null, null)
  on conflict (id) do update set chave = excluded.chave, conectado_em = now(), caiu_em = null, motivo_queda = null;
end $$;

create or replace function public.portal_claro_status()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if (select role from public.profiles where id = auth.uid()) is distinct from 'admin' then raise exception 'sem permissão' using errcode = '42501'; end if;
  return coalesce((select jsonb_build_object('tem_chave', s.chave is not null, 'conectado_em', s.conectado_em, 'caiu_em', s.caiu_em, 'motivo_queda', s.motivo_queda)
                     from public.portal_claro_sessao s), jsonb_build_object('tem_chave', false));
end $$;

create or replace function public.portal_claro_chave()
returns text language sql stable security definer set search_path = public as $$
  select chave from public.portal_claro_sessao where caiu_em is null;
$$;

create or replace function public.portal_claro_caiu(p_motivo text)
returns void language sql security definer set search_path = public as $$
  update public.portal_claro_sessao set caiu_em = now(), motivo_queda = left(p_motivo, 40) where caiu_em is null;
$$;

revoke all on function public.portal_claro_conectar(text), public.portal_claro_status() from public, anon;
grant execute on function public.portal_claro_conectar(text), public.portal_claro_status() to authenticated;
revoke all on function public.portal_claro_chave(), public.portal_claro_caiu(text) from public, anon, authenticated;
grant execute on function public.portal_claro_chave(), public.portal_claro_caiu(text) to service_role;

commit;
```

- [ ] **Step 2: `index.ts`** — import `import { consultarViabilidade } from "./portal.ts";` e `import type { Buscar } from "./portal.ts";`; acima do objeto de deps:

```ts
const buscarPortal: Buscar = async (url, headers) => {   // §235: 8 s; erro de rede/tempo vira "fora_do_ar" em portal.ts
  const r = await fetch(url, { headers, signal: AbortSignal.timeout(8000) });
  return { status: r.status, corpo: await r.json().catch(() => null) };
};
```

  e no objeto de deps, depois de `statusPedido`:

```ts
    viabilidade: async (cep) => {   // §235: ViaCEP dá UF/cidade; a chave vem do banco; chave morta → marca a queda
      const v = await buscarJson(`https://viacep.com.br/ws/${cep}/json/`, 6000).catch(() => null);
      const w = (v?.status === 200 ? v.corpo : null) as Record<string, string> | null;
      const chave = await rpc<string | null>("portal_claro_chave").catch(() => null);
      const r = !w || w.erro ? { erro: "cidade" as const } : await consultarViabilidade(buscarPortal, chave, w.uf, w.localidade, cep);
      if ("erro" in r && (r.erro === "expirou" || r.erro === "captcha")) await rpc("portal_claro_caiu", { p_motivo: r.erro }).catch(() => {});
      log(`viabilidade: ${"tem" in r ? (r.tem ? "tem" : "nao_tem") : r.erro}`);   // sem CEP nem chave no log (repo público)
      return r;
    },
```

- [ ] **Step 3: Conferir** — testes da função passam (index.ts não tem teste; revisar à mão que só o tipo do resultado vai para o log). `grep -n "viabilidade" supabase/functions/whatsapp-webhook/index.ts`.

- [ ] **Step 4: Commit** — `feat(§235): tabela e RPCs do portal Claro; função liga a viabilidade`.

---

### Task 5: painel — cartão "Portal Claro" e linha na ficha

**Files:**
- Modify: `_template.html` — cartão novo dentro de `<section class="panel" id="panel-config">` (depois do cartão "Meu e-mail", linha ~2645); chamada no clique da aba (linha ~5343, `if(btn.dataset.tab === 'config') ...`); funções novas perto de `carregarEmailConfigStatus` (linha ~13948); linha nova em `kbWaFichaHtml` depois da linha "Fibra" (linha ~10482).
- Test: `test_wa_ficha.js`

**Interfaces:**
- Consumes: RPCs `portal_claro_status`, `portal_claro_conectar` (Task 4); campos `viab_resultado`, `viab_cep` (Task 1).
- Produces: `pcCarregarStatus(): Promise<void>`, `pcConectar(): Promise<void>`; `PC_VIAB` (rótulos).

- [ ] **Step 1: Teste que falha** — em `test_wa_ficha.js`, antes do bloco "outra aba continua no lugar":

```js
  // ==== §235 viabilidade na ficha e cartão Portal Claro ====
  const hv = kbWaFichaHtml({ estado: 'em_andamento', ficha: { servicos: ['fibra'], cep: '00000000', viab_resultado: 'nao_tem', viab_cep: '00000000' }, documentos: [], alertas: [] });
  assert(hv.includes('Sem fibra (portal Claro)'), 'ficha mostra o resultado do portal');
  assert(!kbWaFichaHtml({ estado: 'em_andamento', ficha: { servicos: ['fibra'] } }).includes('Viabilidade'), 'sem consulta, sem linha');
  window.__rpcRespostas.portal_claro_status = { data: { tem_chave: true, conectado_em: '2026-12-22T15:00:00Z', caiu_em: null }, error: null };
  await pcCarregarStatus();
  assert(document.getElementById('cfgPortalStatus').textContent.includes('Conectado'), 'status conectado');
  window.__rpcRespostas.portal_claro_status = { data: { tem_chave: true, conectado_em: '2026-12-22T15:00:00Z', caiu_em: '2026-12-22T18:00:00Z', motivo_queda: 'expirou' }, error: null };
  await pcCarregarStatus();
  assert(document.getElementById('cfgPortalStatus').textContent.includes('Desconectado'), 'status caiu');
  document.getElementById('cfgPortalChave').value = 'Bearer 00000000-0000-0000-0000-000000000000';
  window.__rpcRespostas.portal_claro_conectar = { data: null, error: null };
  await pcConectar();
  const chamada = window.__rpcCalls.filter(c => c.nome === 'portal_claro_conectar').at(-1);
  eq(chamada && chamada.args, { p_chave: 'Bearer 00000000-0000-0000-0000-000000000000' }, 'manda o que foi colado (o banco tira o Bearer)');
  eq(document.getElementById('cfgPortalChave').value, '', 'campo limpo depois de enviar');
```

- [ ] **Step 2: Rodar e ver falhar** — `NODE_PATH=... node test_wa_ficha.js`. Esperado: FAIL (`pcCarregarStatus` não definido).

- [ ] **Step 3: Implementar**
  - Cartão (depois do `</div>` que fecha o cartão "Meu e-mail", ainda dentro da `section`):

```html
      <!-- §235: chave do portal de parceiros da Claro para o agente do WhatsApp conferir fibra. Só admin. A chave não volta ao navegador. -->
      <div class="card" id="cfgPortalCard" style="max-width:560px;display:none;margin-top:var(--space-4)">
        <h3>Portal Claro (viabilidade de fibra)</h3>
        <p class="desc">Entre no portal de parceiros, copie a chave da linha <strong>authorization</strong> (só o código depois de <em>Bearer</em>) no DevTools e cole aqui. O assistente do WhatsApp usa para conferir se tem fibra. Quem entrar com o mesmo usuário derruba a chave: aí é só colar outra.</p>
        <div class="field"><label>Chave de acesso</label><input type="password" id="cfgPortalChave" autocomplete="off" placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"></div>
        <button class="btn" id="btnPortalConectar" style="width:auto">Conectar</button>
        <div id="cfgPortalStatus" style="margin-top:14px;font-size:13px;color:var(--muted)"></div>
      </div>
```

  - Clique da aba (linha ~5343): trocar por
    `if(btn.dataset.tab === 'config'){ carregarEmailConfigStatus(); if(currentUser && currentUser.role === 'admin') pcCarregarStatus(); }`
  - Funções (perto de `carregarEmailConfigStatus`):

```js
// §235: cartão Portal Claro (admin). O status nunca traz a chave.
async function pcCarregarStatus(){
  const card = document.getElementById('cfgPortalCard'), st = document.getElementById('cfgPortalStatus');
  if(!card || !st) return;
  card.style.display = '';
  const r = await ppSeguro(() => sb.rpc('portal_claro_status'));
  const s = r && !r.error ? r.data : null;
  const quando = (t) => new Date(t).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  st.textContent = !s ? 'Não deu para ler o status agora.'
    : !s.tem_chave ? 'Desconectado: nenhuma chave colada ainda.'
    : s.caiu_em ? `Desconectado desde ${quando(s.caiu_em)} (${s.motivo_queda === 'captcha' ? 'o portal pediu captcha' : 'a chave caiu'}). Cole uma chave nova.`
    : `Conectado desde ${quando(s.conectado_em)}.`;
}
async function pcConectar(){
  const el = document.getElementById('cfgPortalChave');
  const v = (el.value || '').trim();
  if(!v){ mostrarAviso('Cole a chave do portal antes de conectar.', 'erro'); return; }
  const r = await ppSeguro(() => sb.rpc('portal_claro_conectar', { p_chave: v }));
  el.value = '';
  if(!r || r.error){ mostrarAviso('Não conectou: confira se colou só o código da chave.', 'erro'); return; }
  mostrarAviso('Portal Claro conectado.', 'ok');
  await pcCarregarStatus();
}
document.getElementById('btnPortalConectar')?.addEventListener('click', pcConectar);
```

  - `kbWaFichaHtml`, logo depois da linha `else if(f.cep_fibra || f.numero_fibra) ...`:

```js
  if(f.viab_resultado) linhas.push(linha('Viabilidade', (PC_VIAB[f.viab_resultado] || f.viab_resultado) + (f.viab_cep ? ` · CEP ${f.viab_cep}` : '')));
```

    e junto das constantes `WA_*` (linha ~10458):

```js
const PC_VIAB = { tem: 'Tem fibra (portal Claro)', nao_tem: 'Sem fibra (portal Claro)', nao_consultado: 'Não consultado — confirmar no portal' };   // §235
```

- [ ] **Step 4: Rodar e ver passar** — `node test_wa_ficha.js` e `node test_wa_conversas.js`; contar `<div`/`</div>` do cartão novo (memória: divs balanceadas); `python build_painel.py`.

- [ ] **Step 5: Commit** — `feat(§235): painel com cartão Portal Claro e viabilidade na ficha`.

---

### Task 6: REGRAS_NEGOCIO §235 e suíte

**Files:**
- Modify: `REGRAS_NEGOCIO.md` (nova `## §235` depois da §234; conferir depois do `git fetch oficial` que a §235 continua livre)

- [ ] **Step 1:** `git fetch oficial` e `grep -n "^## §23[5-9]" REGRAS_NEGOCIO.md` na `oficial/main`. Se a §235 tiver sido usada, pegar a próxima livre e trocar o número nos comentários (`grep -rln "§235"`).
- [ ] **Step 2:** escrever a seção (o que faz, regra tem/não tem, login humano + chave no painel, reserva = consultor, onde fica cada peça, riscos).
- [ ] **Step 3:** suíte do painel `bash run_tests.sh` (base = 40 falhas que já existiam; nenhuma nova) + testes da função.
- [ ] **Step 4: Commit** — `docs(§235): viabilidade de fibra pelo portal Claro`.

---

### Task 7: produção (cada passo só com ok do Rafael na hora)

- [ ] **Step 1 (ok):** aplicar a migration no Supabase `mdgfboijyqfkggcrhptn` (execute_sql com begin/commit — apply_migration falha no conector). Conferir: `select proname from pg_proc where proname like 'portal_claro%'` → 4.
- [ ] **Step 2 (ok):** `npx --no-install supabase functions deploy whatsapp-webhook --project-ref mdgfboijyqfkggcrhptn --no-verify-jwt --use-api --yes` → v27.
- [ ] **Step 3 (ok):** publicar o painel (backup, MD5 do ar conferido no mesmo comando do envio, vigia `-Aceitar`).
- [ ] **Step 4 (Rafael):** entrar no portal, colar a chave em Configurações → Portal Claro → Conectar; ver "Conectado".
- [ ] **Step 5 (Rafael + Claude):** na conversa de teste, pedir fibra com o CEP com fibra e depois com o CEP sem fibra; conferir as respostas, a linha "Viabilidade" na ficha e o log `viabilidade: tem|nao_tem`. Se vier `expirou` logo na primeira, o portal recusa chave de outro IP: parar e voltar à conversa.
- [ ] **Step 6 (ok):** `git fetch oficial`, merge sem force e push na main oficial; atualizar memória.
