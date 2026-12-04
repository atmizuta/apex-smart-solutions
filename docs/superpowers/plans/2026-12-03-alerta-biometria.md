# §184 Alerta de Biometria — Implementation Plan

> Execução: nativa (nesta sessão), pedido do Rafael em 03/12 ("pode começar o plano e codar"). Plano enxuto
> (processo enxuto do Rafael): tarefas, arquivos, interfaces e casos de teste; o código sai direto nos commits.

**Goal:** consultor recebe alerta de tela cheia com som quando um pedido dele entra em BIOMETRIA (NEOCRM), e o botão
"Atualizar dashboard agora" (§106) sai do painel.

**Architecture:** banco calcula "pendente" na hora (`minhas_biometrias_pendentes`) cruzando etapa atual, última entrada em
biometria no histórico e ações registradas em `biometria_contatos`; painel faz polling de 30 s e mostra a tela cheia
(módulo `ba*`, padrão `vl*`/`al*`). Sync de produção a cada 5 min já no ar (parte A).

**Tech Stack:** Postgres/Supabase (plpgsql security definer), `_template.html` (JS puro), testes node + jsdom
(`renovacao_test_harness.js`), check SQL com rollback.

**Spec:** `docs/superpowers/specs/2026-12-03-alerta-biometria-design.md`

## Global Constraints

- Etapa exata: `'BIOMETRIA (NEOCRM)'`.
- Só consultor com vínculo NEO (`canSeePedidosParados() && plEstado.vinculado`; no banco `get_my_role()='consultor'` e
  `producao_dono_neo(null)` não nulo).
- Design Sinal de Ápice: classes existentes (`.btn`, `.btn-sm`, `.btn-outline`, `.card`, `.desc`), cores só por
  variável, nada no bloco `<style>` das seções 1–7; avisos por `mostrarAviso`.
- Repo público: testes só com dados fictícios (ZZ…), nenhum telefone/CNPJ real.
- `_template.html` em LF. Nada de commit sem mostrar a mensagem ao Rafael.

## Review Focus

1. Pedido sai e volta para biometria → alerta de novo (chave = `numero_pedido|entrou_em`, no banco e no painel).
2. Duas abas do painel abertas → um só bip a cada 20 s (trava em `localStorage`), ação numa aba fecha na outra.
3. Telefone com prefixo `p:` / `+55` / fixo → `ppEscolherTelefone` normaliza; sem telefone → só "Já falei".
4. Troca de usuário no meio do polling → resposta antiga descartada (geração).
5. Painel antigo no ar chama `producao_sync_agora` → só derrubar a função DEPOIS de publicar o painel novo.

---

### Task 1: Remover "Atualizar dashboard agora" (§106)

**Files:**
- Modify: `_template.html` — botão + status na Mesa (~2418–2422), barra no Dashboard (~2701–2705), bloco JS
  `syncAgora*` (~16659–16721) e a chamada `syncAgoraMostrar()` em `loadProducaoDashboard`.
- Modify: `test_sync_agora.js` — tirar as partes 2–6 (botão); manter 1 (Danilo/Gabriel no Fechamento) e 7
  (`producaoChecarNovidade`).
- Modify: `supabase/migrations/20261203170000_sync_producao_5min.sql` — cron 5 min (já no ar) + `drop function
  producao_sync_agora()` + apagar `config.producao_sync_agora_em`. Aplicar o drop só depois do painel publicado.

**Testes:** `node test_sync_agora.js` verde; `grep -c "data-sync-agora\|syncAgora" painel_clientes_apex.html` = 0.

### Task 2: Banco §184

**Files:**
- Create: `supabase/migrations/20261203180000_alerta_biometria.sql`
- Create: `supabase/tests/alerta_biometria_check.sql`

**Interfaces (produz):**
- `biometria_contatos(id, numero_pedido, consultor_id, acao ∈ {ligar, whatsapp, ja_falei}, em)`, RLS sem policy.
- `config` chave `biometria_alerta` = `{"ligado_desde": "<ISO>"}` (sem linha = desligado).
- `minhas_biometrias_pendentes()` → `setof (numero_pedido text, cliente text, cnpj text, valor numeric, entrou_em
  timestamptz, telefone text)`, ordenado por `entrou_em`.
- `registrar_biometria_contato(p_numero_pedido text, p_acao text)` → `jsonb {ok:true}`; erro 22023 ação inválida,
  42501 pedido de outro.

**Check SQL (rollback, termina em `RESULTADO: ok (§184)`):** pedido fictício em biometria aparece; contato depois
da entrada esconde; saída da etapa esconde; reentrada reaparece; pedido de outro consultor não aparece e não registra;
`ligado_desde` no futuro esconde; supervisor recebe vazio; telefone vem do lead antes do discador.

**Medir:** `explain analyze` da RPC para um consultor real (alvo < 50 ms).

### Task 3: Painel — módulo `ba*`

**Files:**
- Modify: `_template.html` — HTML da tela (`#baTela`, `#baSelo`) perto dos outros overlays; CSS do módulo fora do
  bloco Sinal de Ápice; JS do módulo depois do `vl*`; `baIniciar()` junto do `vlIniciar()` e `baResetar()` no
  `plResetar()`; prefixo do título junto do `alAtualizarTitulo`.
- Create: `test_alerta_biometria.js`

**Interfaces (produz):** `baNovos(lista, vistos)`, `baChave(p)`, `baDeveReabrir(minimizadoEm, agora)`,
`baTempo(iso, agora)`, `baPrefixoTitulo()`, `baCarregar()`, `baIniciar()`, `baResetar()`, `baMinimizar()`,
`baAbrir()`; constantes `BA_POLL_MS=30000`, `BA_REABRIR_MS=600000`, `BA_SOM_MS=20000`.

**Casos de teste:** consultor vinculado com 2 pendentes → tela visível com 2 cartões, links `tel:` e `wa.me/55…` com a
mensagem de biometria; pendente sem telefone → sem Ligar/WhatsApp e com aviso; "Já falei" chama
`registrar_biometria_contato` com `{p_numero_pedido, p_acao:'ja_falei'}` e tira o cartão; último cartão fecha a tela;
Minimizar/Esc → tela some e selo mostra "2 biometrias"; selo reabre; `baDeveReabrir` 9 min falso / 10 min verdadeiro;
mesmo pedido com `entrou_em` novo → abre de novo; erro da RPC de pendentes não abre nada; erro ao registrar devolve o
cartão e chama `mostrarAviso(...,'erro')`; supervisor e consultor sem vínculo → nenhuma chamada; título com
`(2) BIOMETRIA`.

### Task 4: Documentação e suíte

- `REGRAS_NEGOCIO.md`: §184 nova; §106 marcada como removida (03/12); §107 com o horário de 5 min.
- `python build_painel.py` + `bash run_tests.sh` (só falhas que já existem na `oficial/main`).
- Mostrar commits ao Rafael; publicar painel e aplicar banco só com ok, nesta ordem: migration §184 → painel →
  drop da `producao_sync_agora`. `ligado_desde` = hora da publicação.
