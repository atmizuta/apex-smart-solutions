// Testa o menu por tarefa (REGRAS_NEGOCIO.md §204): grupos, itens-pai, faixa de seções, Mesa do Supervisor como item próprio. Sem dados reais.
const fs = require('fs');
const { JSDOM } = require('jsdom');
const { comRange } = require('./test_helper_mock.js');
const html = fs.readFileSync('_template.html', 'utf8');
const htmlNoScript = html.replace(/<script>[\s\S]*?<\/script>/g, '');
const jsCode = html.match(/<script>([\s\S]*?)<\/script>\s*<\/body>/)[1];
const dom = new JSDOM(htmlNoScript, { runScripts: 'outside-only', url: 'http://localhost/' });
const { window } = dom;
const vazio = () => ({ then: (r) => r({ data: [], error: null }), eq: () => vazio(), order: () => vazio(), range: () => vazio(), maybeSingle: async () => ({ data: null }), select: () => vazio(), in: () => vazio(), is: () => vazio(), gte: () => vazio(), lte: () => vazio(), limit: () => vazio() });
window.supabase = { createClient: comRange(() => ({
  auth: { getSession: async () => ({ data: { session: null } }), onAuthStateChange: () => {}, signInWithPassword: async () => ({ data: {}, error: null }), signOut: async () => ({}) },
  from: () => vazio(), rpc: () => ({ range: () => Promise.resolve({ data: [], error: null }), then: (ok, ko) => Promise.resolve({ data: [], error: null }).then(ok, ko) }),
  functions: { invoke: async () => ({ data: {}, error: null }) },
})) };
window.alert = () => {}; window.confirm = () => true; window.process = process;
const testScript = `
(async () => {
try{
  let ok = 0, fail = 0;
  const assert = (c, m) => { if(c){ ok++; } else { fail++; console.log('FALHOU:', m); } };
  const espera = (ms) => new Promise(r => setTimeout(r, ms));
  const nav = document.getElementById('tabsNav');
  const pai = (g) => nav.querySelector('.navPai[data-nav-grupo="' + g + '"]');
  const visivel = (el) => el && el.style.display !== 'none';
  const rotulosVisiveis = () => [...nav.children].filter(el => el.classList.contains('navGroupLabel') && el.style.display !== 'none').map(e => e.textContent.trim());
  const itensVisiveis = () => [...nav.children].filter(el => el.tagName === 'BUTTON' && el.style.display !== 'none').map(b => b.querySelector('.sbLabel').textContent.trim());

  // --- estrutura ---
  assert([...nav.querySelectorAll('.navGroupLabel')].map(e => e.textContent.trim()).join('|') === 'Início|Pedidos|Consultas|Gestão|Administração|Conta', 'grupos na ordem: Início, Pedidos, Consultas, Gestão, Administração, Conta');
  assert(document.getElementById('navMembros').querySelectorAll('button[data-tab]').length === 20, '20 abas reais ficam no contêiner escondido (inclui BKO, Reunião semanal e Biometria e Devolvidos)');
  assert(!!document.querySelector('#panel-pendencias > .navSubBar') && !!document.querySelector('#panel-anotacoes > .navSubBar'), 'cada tela do grupo ganha a faixa de seções');

  // --- consultor (sem Mesa, sem abas de gestão) ---
  currentUser = { id: 'c1', nome: 'Consultor Teste', role: 'consultor', operacao: 'apex', equipe: null };
  ['boletim','movpedidos','discador','tvvendas','basedados','movimentacao','consultores','mailing','fechamento'].forEach(t => { document.querySelector('#tabsNav button[data-tab="' + t + '"]').style.display = 'none'; });
  ['pendencias','pedidosparados','portabilidade'].forEach(x => { document.querySelector('#tabsNav button[data-tab="' + x + '"]').style.display = 'inline-block'; });
  navSincronizar();
  const itensC = itensVisiveis();
  assert(!itensC.includes('Mesa do supervisor') && !itensC.includes('Base e acessos') && !itensC.includes('Time ao vivo') && !itensC.includes('Boletim e movimentações'), 'consultor não vê Gestão nem Administração: ' + itensC.join(', '));
  assert(!rotulosVisiveis().includes('Gestão') && !rotulosVisiveis().includes('Administração'), 'rótulos de Gestão e Administração somem sem itens: ' + rotulosVisiveis().join(', '));
  assert(itensC.includes('Pedidos') && itensC.includes('Agenda e anotações') && itensC.includes('Buscar clientes'), 'consultor vê os itens-pai de Pedidos, Agenda e Buscar clientes');

  // --- abrir grupo, faixa de seções, lembrar a última ---
  pai('agenda').click();
  assert(document.getElementById('panel-agenda').classList.contains('active'), 'item-pai abre a primeira seção (Agenda)');
  assert(pai('agenda').classList.contains('active') && !document.querySelector('#tabsNav button[data-tab="agenda"]').classList.contains('active'), 'quem fica marcado é o item-pai, não o botão escondido');
  const faixa = document.querySelector('#panel-agenda > .navSubBar');
  assert(faixa.style.display !== 'none' && faixa.querySelectorAll('button').length === 2 && faixa.querySelector('.active').textContent === 'Agenda', 'faixa com Agenda e Anotações, Agenda ativa');
  faixa.querySelector('[data-nav-membro="anotacoes"]').click();
  assert(document.getElementById('panel-anotacoes').classList.contains('active') && !document.getElementById('panel-agenda').classList.contains('active'), 'faixa leva para Anotações');
  assert(pai('agenda').classList.contains('active'), 'o item-pai continua marcado');
  assert(document.querySelector('#panel-anotacoes > .navSubBar .active').textContent === 'Anotações', 'a faixa de Anotações marca Anotações');
  pai('clientes').click();
  pai('agenda').click();
  assert(document.getElementById('panel-anotacoes').classList.contains('active'), 'voltar ao grupo reabre a última seção');

  // --- selo somado ---
  const bp = document.querySelector('#tabsNav button[data-tab="pendencias"]');
  let bd = bp.querySelector('.kbBadge'); if(!bd){ bd = document.createElement('span'); bd.className = 'kbBadge'; bp.appendChild(bd); } bd.textContent = '3';
  navSincronizar();
  assert(pai('pedidos').querySelector('.kbBadge').textContent === '3', 'selo das pendências aparece no item Pedidos');

  // --- permissões continuam nos botões reais ---
  ['pendencias','pedidosparados','portabilidade'].forEach(t => { document.querySelector('#tabsNav button[data-tab="' + t + '"]').style.display = 'none'; });
  navSincronizar();
  assert(!visivel(pai('pedidos')), 'sem nenhuma seção visível, o item Pedidos some');
  document.querySelector('#tabsNav button[data-tab="portabilidade"]').style.display = 'inline-block';
  navSincronizar();
  assert(visivel(pai('pedidos')), 'com uma seção visível, o item reaparece');
  assert(document.querySelector('#panel-portabilidade > .navSubBar').style.display === 'none', 'com uma seção só a faixa fica escondida');

  // --- Mesa do Supervisor como item próprio ---
  currentUser = { id: 'a1', nome: 'Admin Teste', role: 'admin', operacao: 'apex', equipe: null };
  navSincronizar();
  const mesa = nav.querySelector('.navPai[data-nav-especial="mesa"]');
  assert(visivel(mesa), 'admin vê a Mesa do supervisor no menu');
  assert(rotulosVisiveis().includes('Gestão'), 'rótulo Gestão aparece para o admin');
  const meus = document.querySelector('#tabsNav button[data-tab="meusleads"]'); meus.style.display = 'inline-block';
  mesa.click();
  await espera(20);
  assert(document.getElementById('panel-meusleads').classList.contains('active') && kbEstado.aba === 'mesa', 'Mesa abre a tela de Meus leads na aba Mesa');
  assert(mesa.classList.contains('active') && !meus.classList.contains('active'), 'quem fica marcado é a Mesa, não Meus leads');
  assert(document.getElementById('panel-meusleads').classList.contains('modoMesa'), 'a barra de abas de Meus leads some enquanto está na Mesa');
  assert(document.getElementById('pageTitle').textContent === 'Mesa do supervisor', 'título da página é Mesa do supervisor (atual: ' + document.getElementById('pageTitle').textContent + ')');
  meus.click();
  await espera(20);
  assert(kbEstado.aba !== 'mesa' && !document.getElementById('panel-meusleads').classList.contains('modoMesa') && meus.classList.contains('active'), 'clicar em Meus leads sai da Mesa');
  assert(!mesa.classList.contains('active'), 'a Mesa deixa de ficar marcada');

  // --- agência: nada além de Meus leads ---
  currentUser = { id: 'g1', nome: 'Agência', role: 'agencia', operacao: 'apex', equipe: null };
  navSincronizar();
  assert(!visivel(pai('pedidos')) && !visivel(mesa) && rotulosVisiveis().length === 0, 'agência não vê itens-pai nem rótulos');

  console.log('--- RESULTADO: ' + ok + ' passaram, ' + fail + ' falharam ---');
  process.exitCode = fail ? 1 : 0;
}catch(e){ console.log('ERRO NO TESTE:', e && e.stack || e); process.exitCode = 1; }
})();
`;
try{ window.eval(jsCode + testScript); }catch(e){ console.log('ERRO:', e.stack); process.exit(1); }
