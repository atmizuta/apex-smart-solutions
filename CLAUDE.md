# Painel de Clientes Apex — regras para o Claude

Este repositório é o **painel de clientes (CRM) da Apex Smart Solutions**, publicado em
https://apexsmart.com.br/painel_clientes_apex.html. Documentação completa das regras de negócio:
`REGRAS_NEGOCIO.md` (documento vivo — registre nele toda mudança).

## Antes de qualquer alteração

1. **Parta sempre da `main` do repositório oficial** (`github.com/atmizuta/apex-smart-solutions`), buscada
   na hora. Confira com `git remote -v` qual remoto aponta para ele: num clone direto é `origin`; num clone
   que veio de um fork, o oficial é outro remoto (por exemplo `oficial`) e o `origin` **não** é o oficial.
   Nunca altere a partir de uma cópia antiga — de conversas anteriores, de outra pasta ou do computador.
   Foi isso que fez o design sumir do ar várias vezes em setembro/2026 (ver `REGRAS_NEGOCIO.md` seção 45).
2. Confira que está na versão com o design atual: `_template.html` tem `data-apex-visual` na tag `<html>`
   ou o menu `<aside class="sidebar">`, a barra `.barraBaixo` e a fonte Hanken Grotesk. Se não tiver, **pare e avise** — é uma versão antiga.
3. Trabalhe numa branch ou worktree criada a partir dessa `main`. Não troque de branch numa pasta que outra
   pessoa ou outra sessão esteja usando.

## Juntar com a main oficial

- A `main` oficial recebe commits várias vezes por dia. Faça `git fetch` do remoto oficial **imediatamente
  antes** de qualquer merge ou push.
- Push sempre **sem force**.
- Mantenha o `_template.html` em LF (sem CRLF).
- Conflito no `_template.html` quase sempre é a linha base64 do dashboard: decodifique as três versões
  (base, a sua e a que chegou), junte com `git merge-file`, depois rode `python dashboard_tpl.py empacotar`
  e `python build_painel.py`.
- No `REGRAS_NEGOCIO.md`, use o próximo número de seção livre conferido depois do fetch: os números já
  colidiram entre sessões.

## O design não muda sem pedido explícito

O painel segue o visual **"Pauta"** (22/12/2026, `REGRAS_NEGOCIO.md` §242; substituiu o "Sinal de Ápice"):
fundo branco, linhas finas no lugar de caixas, menu das abas vermelho, vermelho só para marca, ação e
seleção, uma fonte só (Hanken Grotesk). Ao fazer alterações de funcionalidade, **não mexa** em:

- o bloco `<style>` principal do `_template.html` ("SISTEMA VISUAL PAUTA"); os tokens ficam na seção 1 dele;
- o menu lateral (`aside.sidebar`, `nav#tabsNav`, `#sbIndicator`, grupos `.navGroupLabel`), o cabeçalho
  de página (`#pageHead`, `#pageTitle`, `#pageSub`) e a barra de baixo do celular (`.barraBaixo`);
- o módulo do celular (`celularPreparar`, `tabelaCartoes`, `filtrosPreparar`, `camadas…`), `ApexMotion`,
  `mostrarAviso` e `fecharOverlay`.

Para telas, campos ou modais novos:

- reaproveite as classes existentes: `.card`, `.kpiGrid`/`.kpiCard`, `table.tbl`, `.btn` (`.btn-sm`,
  `.btn-outline`, `.btn-danger`), `.field`, `.badge`, `.filterPill`, `.kbSeg` (abas), `.overlay`/`.modal`;
- ordem da tela: título e ações, abas, uma linha de filtros, faixa de números, conteúdo; separe com linha e espaço,
  não com caixa dentro de caixa;
- estilo por aba usa `body[data-aba="…"]`, nunca `body:has(…)` (deixa o painel lento);
- só **um** botão vermelho cheio por área (a ação principal); os outros são `.btn-outline`;
- cores, letras, espaços e raios só por variável (`var(--c-sinal)`, `var(--muted)`, `var(--fs-sm)`,
  `var(--space-3)`, `var(--radius)`) — **nunca cor fixa em hex**; o único verde é o de "ganho" (`--st-ganho`);
- ícone é SVG do sprite (`icone('id')` no JS, `<use href="#i-id">` no HTML), nunca emoji;
- celular (até 768px): modal e filtro viram folha que sobe de baixo, tabela com cabeçalho de uma linha vira
  lista com o nome da coluna (automático; tabela larga que precisa rolar usa a classe `matriz`), toque de
  44px e nada de rolagem lateral da página. Para uma barra de filtros virar folha, siga `filtrosPreparar`;
- aba nova: um `<button data-tab="…" data-sub="subtítulo">` dentro de `<nav id="tabsNav">`, no mesmo
  formato das outras (`<svg …>` + `<span class="sbLabel">Nome</span>`), no grupo certo;
- avisos ao usuário com `mostrarAviso(msg, 'ok'|'erro'|'info')`, não `alert()`; fechar modal com
  `fecharOverlay(el)`;
- **não criar service worker**: o painel é instalável só pelo manifesto (`painel.webmanifest`), de propósito,
  para não guardar dado de cliente nem prender versão antiga.

## Gerar, testar e publicar

1. Edite só o `_template.html`. O `painel_clientes_apex.html` é gerado: `python build_painel.py`
   (nunca edite o painel gerado à mão). Ícones e `painel.webmanifest` são publicados junto, na mesma pasta.
2. Rode os testes (precisam do `node_modules` com `jsdom`, `jspdf`, `jszip`, `xlsx`, `papaparse`). Durante
   um ajuste, bastam os testes da parte mexida. **Antes de publicar, rode a suíte inteira**
   (`bash run_tests.sh`). Não pode aparecer falha nova: só é aceitável a falha que já acontece na `main`
   oficial sem a sua mudança (confira rodando o mesmo teste lá) e o "pulado" de teste que depende de
   planilhas reais.
3. **Antes de publicar**, baixe o painel que está no ar e compare com o gerado aqui. Se o do ar tiver algo
   que o repositório não tem, alguém publicou por fora: **junte as duas versões, nunca sobrescreva**.
4. Depois de publicar: atualize o `REGRAS_NEGOCIO.md`, faça commit e push na `main` do repositório oficial
   (fetch antes, sem force).

## Onde fica cada coisa

- Raiz: `_template.html` (fonte), `painel_clientes_apex.html` (gerado), `build_painel.py`, `dashboard_tpl.py`,
  `run_tests.sh`, os `test_*.js` e seus apoios (`test_helper_mock.js`, `painel_teste_base.js`,
  `*_harness.js`), as `edge_function_*.ts` lidas pelos testes, `demo_local.js`/`demo_supabase.js`.
- `supabase/`: `migrations/`, `rollback/`, `tests/`, `functions/` e `manual/` (SQL já aplicada à mão em
  produção, guardada só para histórico — não vai para `migrations/`).
- `scripts/viabilidade/`: geocodificação e viabilidade por KMZ (uso pontual). `scripts/antigos/`: correções
  já aplicadas no `_template.html`, guardadas para histórico.
- `crm-fibra/`: app Next.js separado. `docs/`: specs e planos.
- Arquivo temporário, print de conferência ou cópia de pasta não entra no repositório.

## Segurança — este repositório é público

- **Nunca** coloque senha, token ou chave privada em arquivo do repositório (inclusive scripts de deploy).
  Use variáveis de ambiente ou arquivos locais listados no `.gitignore`.
- **Nunca** coloque dados de clientes ou leads (bases, planilhas, faturas reais, CPF/CNPJ, telefones).
  O `.gitignore` já bloqueia os nomes conhecidos (`base_clientes*`, `LeadsFibra*`, `deploy_*.py` etc.).
- A chave "anon" do Supabase no `build_painel.py` é pública por natureza (fica no navegador); a proteção
  dos dados é feita pelas regras de acesso (RLS) no Supabase.
