// §242: painel no celular (barra de baixo, tabela em cartões e filtros). DADOS FICTÍCIOS (repo público).
const { rodar } = require('./tv_vendas_harness.js');
rodar(`
  const nav = (t, ver) => { navBtn(t).style.display = ver ? '' : 'none'; };
  const destinos = () => [...document.querySelectorAll('#barraBaixo [data-barra]')].map(b => b.dataset.barra);
  BARRA_ORDEM.forEach(([t]) => nav(t, true));
  document.getElementById('btnVendi').style.display = ''; barraSincronizar();
  eq(destinos(), ['meusleads', 'whatsapp', 'renovacao'], 'barra: três destinos e o Vendi! no meio');
  eq(document.querySelectorAll('#barraBaixo button').length, 5, 'barra nunca passa de 5 botões');
  assert(document.querySelectorAll('#barraBaixo button')[2].hasAttribute('data-barra-vendi'), 'Vendi! fica no meio');
  // permissão: aba escondida no menu não aparece na barra
  nav('whatsapp', false); nav('renovacao', false); barraSincronizar();
  assert(!destinos().includes('whatsapp') && !destinos().includes('renovacao'), 'aba sem permissão não aparece na barra');
  document.getElementById('btnVendi').style.display = 'none'; barraSincronizar();
  assert(!document.querySelector('[data-barra-vendi]'), 'quem não vende não vê o Vendi! na barra');

  // tabela em cartões: cada valor leva o nome da coluna; matriz e cabeçalho ainda vazio ficam de fora
  const casa = document.createElement('div'); document.getElementById('appMain').append(casa);
  casa.innerHTML = '<table class="tbl"><thead><tr><th>Cliente</th><th>Linhas</th><th>Valor</th></tr></thead><tbody><tr><td>Zz Teste</td><td>3</td><td>R$ 10,00</td></tr></tbody></table><table class="tbl"><thead></thead><tbody><tr><td>x</td></tr></tbody></table>';
  const [t1, t2] = casa.querySelectorAll('table'); tabelaCartoes(t1); tabelaCartoes(t2);
  eq([...t1.querySelectorAll('td')].slice(1).map(td => td.dataset.l + '=' + td.textContent), ['Linhas=3', 'Valor=R$ 10,00'], 'valor com o nome da coluna');
  assert(!t2.classList.contains('matriz') && !t2.classList.contains('cartoes'), 'tabela sem cabeçalho espera os dados');
  casa.remove();

  // instalável, sem cache de dados de cliente
  assert(document.querySelector('link[rel=manifest]'), 'tem manifesto');
  const fonte = [...document.scripts].map(s => s.textContent).join('');
  assert(!/serviceWorker\\s*\\.\\s*register/.test(fonte), 'sem service worker: nada de cliente guardado offline e nenhuma versão presa');
`);
