// §192: o analítico do Dashboard (clique em Ganho, Devolvido, Em andamento...) vira uma lista por cliente (CNPJ).
// Mesma técnica de test_projecao_ganho.js: roda o template embutido de verdade num jsdom. DADOS FICTÍCIOS.
const fs = require('fs');
const { JSDOM } = require('jsdom');

const outerHtml = fs.readFileSync('_template.html', 'utf8');
const m = outerHtml.match(/PRODUCAO_DASHBOARD_TPL_B64\s*=\s*["']([^"']+)["']/);
if(!m){ console.error('PRODUCAO_DASHBOARD_TPL_B64 nao encontrado'); process.exit(1); }
const tplRaw = Buffer.from(m[1], 'base64').toString('utf8');
const htmlNoScript = tplRaw.replace(/<script>[\s\S]*?<\/script>/g, '');
const jsOriginal = tplRaw.match(/<script>([\s\S]*?)<\/script>\s*<\/body>/)[1];

let ok = 0, fail = 0;
function assert(cond, msg){ if(cond){ ok++; } else { fail++; console.log('FALHOU:', msg); } }
const txt = s => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();

function ped(over){ return Object.assign({
  numero_pedido: 'P', grupo: 'VOZ - Novo', usuario: 'ANA TESTE', etapa: 'CONCLUIDO (NEOCRM)',
  cadastro: '2026-12-01T03:00:00+00:00', atualizacao: '2026-12-05T10:00:00-03:00', criado_em: null,
  valor: 10, quantidade: 1, produto: null, cliente: 'EMPRESA FICTICIA LTDA', cnpj: null, tag: null, operacao: 'apex',
}, over); }
const DADOS = [
  // cliente A: 2 pedidos, um deles com 2 linhas iguais
  ped({ numero_pedido: 'Z1', grupo: 'VOZ - Portabilidade', cnpj: '99.000.000/0001-91', cliente: '99.000.000 ZZ CLIENTE A', valor: 54.99, atualizacao: '2026-12-07T10:23:00-03:00', tag: '#ESIM' }),
  ped({ numero_pedido: 'Z1', grupo: 'VOZ - Portabilidade', cnpj: '99000000000191', cliente: '99.000.000 ZZ CLIENTE A', valor: 54.99, atualizacao: '2026-12-07T10:23:00-03:00' }),
  ped({ numero_pedido: 'Z2', grupo: 'SVA MÓVEL', cnpj: '99000000000191', cliente: '99.000.000 ZZ CLIENTE A', valor: 5, etapa: 'ENTREGA (NEOCRM)' }),
  // cliente B: 1 pedido, maior valor, mais antigo
  ped({ numero_pedido: 'Z3', cnpj: '99000000000272', cliente: 'ZZ CLIENTE B LTDA', usuario: 'BRUNO TESTE', valor: 300, atualizacao: '2026-12-02T09:00:00-03:00' }),
];

function montar(adminMode){
  const dom = new JSDOM(htmlNoScript.replace('__ADMIN_BADGE__', '').replace('__APEX_B64__', '').replace('__CLARO_B64__', '')
    .replace('__UPDATED_AT__', '07/12/2026'), { runScripts: 'outside-only', url: 'http://localhost/' });
  const w = dom.window;
  w.alert = () => {};
  w.eval(jsOriginal.replace('let DATA = __DATA__;', 'let DATA = ' + JSON.stringify(DADOS) + ';')
    .replace('__ADMIN_MODE__', adminMode ? 'true' : 'false').replace('__OPERACAO__', '"apex"'));
  return w;
}

// --- admin: um cartão por CNPJ ---
const blocoAdmin = (async () => { // §193: async porque o Excel espera as movimentações
  const w = montar(true), d = w.document;
  w.openDrilldown(DADOS, 'Apex Smart — Ganho');
  const cards = [...d.querySelectorAll('#drilldownLista .dd-cli')];
  assert(d.getElementById('drilldownOverlay').classList.contains('open'), 'modal abre');
  assert(!d.getElementById('drilldownTable'), 'a tabela larga saiu');
  assert(cards.length === 2, 'um cartão por CNPJ (pontuação diferente no CNPJ não separa): ' + cards.length);
  assert(txt(d.getElementById('drilldownContagem').textContent) === '2 clientes', 'contagem de clientes');
  assert(/^4 linha\(s\)/.test(d.getElementById('drilldownSub').textContent), 'subtítulo continua contando linhas');
  const a = cards[0];
  assert(txt(a.querySelector('.dd-cli-id b').textContent) === 'ZZ CLIENTE A', 'mais recente primeiro, nome sem o número do MEI na frente');
  assert(a.querySelector('.dd-cli-id span').textContent.includes('99.000.000/0001-91'), 'CNPJ formatado');
  assert(a.dataset.linhas === '3' && /3 linhas · 2 pedidos/.test(a.textContent), 'resumo com linhas e pedidos');
  assert(a.querySelector('.dd-cli-num b').textContent.includes('114,98'), 'total do cliente: ' + a.querySelector('.dd-cli-num b').textContent);
  assert(a.querySelectorAll('.dd-ped').length === 2, 'um bloco por pedido');
  const z1 = a.querySelectorAll('.dd-ped')[0];
  assert(z1.querySelectorAll('.dd-itens tr').length === 1 && txt(z1.querySelector('.dd-qtd').textContent) === '2×', 'linhas iguais somadas em "2×"');
  assert(z1.textContent.includes('109,98'), 'total do produto somado');
  const lnk = z1.querySelector('.dd-ped-top a[data-mp-pedido]');
  assert(lnk && lnk.textContent === lnk.getAttribute('data-mp-pedido'), '§193: número do pedido é link para a linha do tempo');
  assert(a.querySelectorAll('.dd-etapas .dd-etapa').length === 2, 'etapas do cliente sem repetir');
  assert(!a.open && !cards[1].open, 'com vários clientes, os cartões começam fechados');

  // ordenar por maior valor
  const sel = d.getElementById('drilldownOrdem');
  sel.value = 'valor'; sel.dispatchEvent(new w.Event('change'));
  assert(txt(d.querySelector('#drilldownLista .dd-cli .dd-cli-id b').textContent) === 'ZZ CLIENTE B LTDA', 'maior valor primeiro');
  let planilha = null;
  w.XLSX = { utils: { json_to_sheet: rows => { planilha = rows; return {}; }, book_new: () => ({}), book_append_sheet(){} }, writeFile(){} };
  await w.exportDrilldownExcel();
  assert(planilha && JSON.stringify(planilha.map(r => r.Pedido)) === JSON.stringify(['Z3', 'Z1', 'Z1', 'Z2']), 'Excel sai linha por linha na ordem da lista: ' + JSON.stringify(planilha && planilha.map(r => r.Pedido)));

  // abrir todos
  d.getElementById('drilldownAbrirTodos').click();
  assert([...d.querySelectorAll('#drilldownLista .dd-cli')].every(c => c.open), 'Abrir todos abre os cartões');
  assert(d.getElementById('drilldownAbrirTodos').textContent === 'Fechar todos', 'botão vira Fechar todos');

  // reabrir volta ao padrão
  w.openDrilldown(DADOS.slice(3), 'Só um');
  assert(d.getElementById('drilldownOrdem').value === 'atualizacao', 'reabrir volta para Mais recente');
  assert(d.querySelector('#drilldownLista .dd-cli').open, 'um cliente só já abre aberto');
  w.openDrilldown([], 'Vazio');
  assert(d.querySelector('#drilldownLista .dd-vazio'), 'lista vazia avisa');
})();

// --- consultor (sem CNPJ no JSON): agrupa por pedido e não mostra CNPJ ---
{
  const semDoc = DADOS.map(r => Object.assign({}, r, { cnpj: undefined, cliente: undefined }));
  const w = montar(false), d = w.document;
  w.openDrilldown(semDoc, 'Ganho');
  const cards = [...d.querySelectorAll('#drilldownLista .dd-cli')];
  assert(cards.length === 3 && txt(d.getElementById('drilldownContagem').textContent) === '3 pedidos', 'consultor: um cartão por pedido');
  assert(cards.some(c => txt(c.querySelector('.dd-cli-id b').textContent) === 'Pedido Z1'), 'título do cartão é o pedido');
  assert(!/99\.000|99000/.test(d.getElementById('drilldownLista').textContent), 'consultor não vê CNPJ');
}

blocoAdmin.catch(e => { fail++; console.log('FALHOU:', e && e.stack || e); }).then(() => {
  console.log(`--- RESULTADO: ${ok} passaram, ${fail} falharam ---`);
  process.exit(fail ? 1 : 0);
});
