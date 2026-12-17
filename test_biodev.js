// Testa Pedidos > Biometria e Devolvidos (REGRAS_NEGOCIO.md §215). DADOS FICTÍCIOS.
// Mesma técnica dos outros testes: decodifica o <script> real de _template.html, mocka o Supabase e roda num jsdom.
// DADOS FICTÍCIOS — o repositório é público (nada de telefone, nome ou CNPJ real).
const fs = require('fs');
const { JSDOM } = require('jsdom');
const { comRange } = require('./test_helper_mock.js');

const html = fs.readFileSync('_template.html', 'utf8');
const htmlNoScript = html.replace(/<script>[\s\S]*?<\/script>/g, '');
const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>\s*<\/body>/);
if(!scriptMatch){ console.error('script nao encontrado'); process.exit(1); }
const jsCode = scriptMatch[1];

const dom = new JSDOM(htmlNoScript, { runScripts: 'outside-only', url: 'http://localhost/' });
const { window } = dom;

window.__rpcCalls = [];
window.__rpcRespostas = {};
window.__tabelas = {};
window.__escritas = [];
window.__lidas = [];
window.__alertas = [];
function builder(tabela){
  const linhasFiltradas = () => { const f = b.__eq || {}; return (window.__tabelas[tabela] || []).filter(l => Object.keys(f).every(c => l[c] === undefined || l[c] === f[c])); };
  const b = {
    select: () => b, in: () => b, is: () => b, order: () => b, limit: () => b, range: () => b, gte: () => b, lte: () => b,
    eq: (c, v) => { b.__eq = Object.assign(b.__eq || {}, { [c]: v }); return b; },
    upsert: (rows, opts) => { window.__escritas.push({ tabela, op: 'upsert', rows, opts }); return Promise.resolve({ error: null }); },
    insert: (rows) => { window.__escritas.push({ tabela, op: 'insert', rows }); return Promise.resolve({ error: null }); },
    update: (patch) => ({ eq: (c, v) => { window.__escritas.push({ tabela, op: 'update', patch, filtro: { [c]: v } }); return Promise.resolve({ error: null }); } }),
    delete: () => ({ eq: (c, v) => { window.__escritas.push({ tabela, op: 'delete', filtro: { [c]: v } }); return Promise.resolve({ error: null }); } }),
    maybeSingle: async () => ({ data: linhasFiltradas()[0] || null, error: null }),
    then: (resolve) => resolve({ data: linhasFiltradas(), error: null }),
  };
  return b;
}
window.supabase = { createClient: comRange(() => ({
  auth: { getSession: async () => ({data:{session:null}}), onAuthStateChange: () => {}, signInWithPassword: async () => ({data:{},error:null}), signOut: async () => ({}) },
  from: (t) => { window.__lidas.push(t); return builder(t); },
  functions: { invoke: async (n, o) => { window.__invoke = (window.__invoke || []).concat([[n, o]]); const r = (window.__consultas || {})[o.body.lead_id]; return r ? { data: { ok: true, consulta: r }, error: null } : { data: null, error: { context: { status: 503 } } }; } },
  rpc: (nome, args) => {
    window.__rpcCalls.push({ nome, args });
    const r = window.__rpcRespostas[nome];
    const res = typeof r === 'function' ? r(args) : (r || { data: [], error: null });
    return { range: () => Promise.resolve(res), then: (ok, ko) => Promise.resolve(res).then(ok, ko) };
  },
})) };
window.XLSX = Object.assign({}, require('xlsx'), { writeFile: () => {} });
window.alert = (m) => window.__alertas.push(String(m));
window.confirm = () => true;
window.Chart = function(){ this.destroy = function(){}; return this; };
window.TextDecoder = TextDecoder;
window.fetch = async (url) => ({ json: async () => {
  const cep = decodeURIComponent(url).includes('14010-160');
  return { status: 'OK', results: [{ formatted_address: 'X', geometry: { location: cep ? { lat: -21.1700, lng: -47.8100 } : { lat: -22.3000, lng: -49.0600 } },
    address_components: [{ types: ['locality'], long_name: cep ? 'Ribeirão Preto' : 'Bauru' }] }] }; } });
window.process = process;




const testScript = `
(async () => {
try{
  let ok = 0, fail = 0;
  function assert(cond, msg){ if(cond){ ok++; } else { fail++; console.log('FALHOU:', msg); } }
  const espera = ms => new Promise(r => setTimeout(r, ms));
  const it = (o) => Object.assign({ pedido: '100', tipo: 'biometria', usuario_id: 7, consultor: 'Cons A', cliente: 'Cliente 1', operacao: 'apex', desde: '2026-12-14T12:00:00Z', dias: 1, nota: null, nota_em: null }, o);
  const itens = [it({}), it({ pedido: '101', cliente: 'Cliente 2', dias: 0 }),
    it({ pedido: '200', tipo: 'devolvido', cliente: 'Cliente Dev', dias: 3, nota: 'Documento ilegível', nota_em: '2026-12-12T15:00:00Z' }),
    it({ pedido: '300', tipo: 'devolvido', cliente: 'Cliente Velho', dias: 45, usuario_id: 8, consultor: 'Cons B' })];
  // consultor
  window.__rpcRespostas.bd_lista = { data: { gestor: false, itens: itens.slice(0, 3) }, error: null };
  currentUser = { id: 'u1', role: 'consultor', operacao: 'apex', equipe: null, nome: 'Cons A' };
  bdAplicarPermissao();
  assert(document.getElementById('tabBtnBioDev').style.display === 'inline-block', 'consultor vê a sub-aba');
  assert(NAV_GRUPOS.pedidos.membros.some(m => m[0] === 'biodev'), 'sub-aba no grupo Pedidos');
  await bdEntrar(); await espera(30);
  assert(window.__rpcCalls.some(c => c.nome === 'bd_registrar' && c.args.p_evento === 'entrou'), 'entrada registrada');
  assert(document.getElementById('bdAviso').style.display === '' && document.getElementById('bdAviso').textContent.includes('supervisão acompanha'), 'consultor vê o aviso');
  assert(document.getElementById('bdAcomp').style.display === 'none' && document.getElementById('bdConsultor').style.display === 'none', 'consultor não vê acompanhamento nem filtro');
  assert(!window.__rpcCalls.some(c => c.nome === 'bd_acompanhamento'), 'consultor não chama o acompanhamento');
  const pills = document.getElementById('bdPills').textContent;
  assert(pills.includes('Biometria (2)') && pills.includes('Devolvidos até 30 dias (1)') && pills.includes('mais de 30 dias (0)'), 'contadores: ' + pills);
  let tb = document.getElementById('bdTbody');
  assert(tb.textContent.includes('Cliente 1') && tb.textContent.includes('há 1 dia') && tb.textContent.includes('desde hoje') && !tb.textContent.includes('Cliente Dev'), 'lista da biometria');
  assert(!document.getElementById('bdThead').textContent.includes('Consultor'), 'consultor não vê coluna Consultor');
  document.querySelector('[data-bd-filtro="dev30"]').click(); await espera(10);
  tb = document.getElementById('bdTbody');
  assert(tb.textContent.includes('Cliente Dev') && tb.textContent.includes('Documento ilegível'), 'devolvido com a última anotação do NEO');
  window.__rpcCalls.length = 0;
  tb.querySelector('[data-bd-abrir]').click(); await espera(30);
  assert(window.__rpcCalls.some(c => c.nome === 'bd_registrar' && c.args.p_evento === 'abriu' && c.args.p_numero === '200'), 'abertura registrada com o pedido');
  assert(window.__rpcCalls.some(c => c.nome === 'pedido_linha_do_tempo' && c.args.p_numero === '200'), 'abre a linha do tempo do pedido (§166)');
  window.__rpcRespostas.validacao_wa_status = () => ({ data: [{ numero_pedido: '100', status: 'entregue', ensaio: false, entregue_em: '2026-12-14T13:05:00Z' }], error: null });
  await bdCarregar(); await espera(10);
  document.querySelector('[data-bd-filtro="biometria"]').click(); await espera(10);
  assert(document.getElementById('bdThead').textContent.includes('WhatsApp'), 'coluna WhatsApp');
  assert(document.getElementById('bdTbody').textContent.includes('entregue ao cliente às 10:05'), 'situação na linha: ' + document.getElementById('bdTbody').textContent);
  assert(JSON.stringify(window.__rpcCalls.filter(c => c.nome === 'validacao_wa_status').at(-1).args.p_pedidos) === JSON.stringify(['100', '101']), 'só pedidos em biometria');
  // supervisor
  window.__rpcRespostas.bd_lista = { data: { gestor: true, itens }, error: null };
  window.__rpcRespostas.bd_acompanhamento = { data: { dias: 7,
    pessoas: [{ id: 'p1', nome: 'Cons A', role: 'consultor', ultimo_acesso: '2026-12-15T13:00:00Z', entradas: 2, abertos: 2, mexeu: 1, sem_acao: 1, aguardando: 0, parados: 3, nunca_abriu: false },
              { id: 'p2', nome: 'Cons B', role: 'consultor', ultimo_acesso: null, entradas: 0, abertos: 0, mexeu: 0, sem_acao: 0, aguardando: 0, parados: 1, nunca_abriu: true }],
    aberturas: [{ user_id: 'p1', pedido: '200', etapa: 'DEVOLVIDO (NEOCRM)', em: '2026-12-14T13:00:00Z', status: 'mexeu', cliente: 'Cliente Dev' },
                { user_id: 'p1', pedido: '100', etapa: 'BIOMETRIA (NEOCRM)', em: '2026-12-13T13:00:00Z', status: 'sem_acao', cliente: 'Cliente 1' }] }, error: null };
  currentUser = { id: 'g1', role: 'supervisor', operacao: 'apex', equipe: null, nome: 'Sup' };
  bdAplicarPermissao(); window.__rpcCalls.length = 0;
  await bdEntrar(); await espera(30);
  assert(document.getElementById('bdAviso').style.display === 'none' && document.getElementById('bdAcomp').style.display === '', 'supervisor vê acompanhamento, sem aviso');
  assert(window.__rpcCalls.some(c => c.nome === 'bd_acompanhamento' && c.args.p_dias === 7), 'acompanhamento de 7 dias');
  assert(document.getElementById('bdThead').textContent.includes('Consultor'), 'coluna Consultor para a supervisão');
  document.querySelector('[data-bd-filtro="devvelhos"]').click(); await espera(10);
  assert(document.getElementById('bdTbody').textContent.includes('Cliente Velho'), 'devolvido antigo na pílula própria');
  const sel = document.getElementById('bdConsultor');
  assert(sel.textContent.includes('Cons A') && sel.textContent.includes('Cons B'), 'filtro de consultor');
  sel.value = 'Cons A'; sel.dispatchEvent(new window.Event('change')); await espera(10);
  assert(document.getElementById('bdPills').textContent.includes('mais de 30 dias (0)'), 'filtro por consultor muda os contadores');
  const at = document.getElementById('bdAcompTbody');
  assert(at.textContent.includes('Cons B') && at.textContent.includes('não abriu nenhum'), 'destaca quem tem parado e não abriu');
  at.querySelector('[data-bd-pessoa="p1"]').click(); await espera(10);
  const det = document.getElementById('bdAcompDet').textContent;
  assert(det.includes('Pedidos abertos por Cons A') && det.includes('Mexeu no NEO depois') && det.includes('Sem ação em 24 h') && det.includes('DEVOLVIDO') && !det.includes('NEOCRM'), 'detalhe da pessoa: ' + det.slice(0, 200));
  window.__rpcCalls.length = 0;
  const dias = document.getElementById('bdDias'); dias.value = '30'; dias.dispatchEvent(new window.Event('change')); await espera(20);
  assert(window.__rpcCalls.some(c => c.nome === 'bd_acompanhamento' && c.args.p_dias === 30), 'troca para 30 dias');
  // §216: regional (supervisor vê só a dele, então o filtro fica escondido; admin com as duas vê e filtra)
  assert(document.getElementById('bdRegional').style.display === 'none', 'supervisor (uma regional) não vê filtro de regional');
  const itensAdm = itens.concat([it({ pedido: '400', cliente: 'Cliente Camp', consultor: 'Cons C', usuario_id: 9, operacao: 'campinas' })]);
  window.__rpcRespostas.bd_lista = { data: { gestor: true, itens: itensAdm }, error: null };
  currentUser = { id: 'a1', role: 'admin', operacao: 'apex', equipe: null, nome: 'Adm' };
  bdAplicarPermissao(); bdEstado.filtro = 'biometria';
  await bdEntrar(); await espera(30);
  const selR = document.getElementById('bdRegional');
  assert(selR.style.display === '' && selR.textContent.includes('Regional São Paulo') && selR.textContent.includes('Regional Campinas'), 'admin vê filtro de regional: ' + selR.textContent);
  assert(document.getElementById('bdPills').textContent.includes('Biometria (3)'), 'todas as regionais: 3 em biometria');
  selR.value = 'campinas'; selR.dispatchEvent(new window.Event('change')); await espera(10);
  assert(document.getElementById('bdPills').textContent.includes('Biometria (1)') && document.getElementById('bdTbody').textContent.includes('Cliente Camp') && !document.getElementById('bdTbody').textContent.includes('Cliente 1'), 'filtro Campinas');
  const selC = document.getElementById('bdConsultor');
  assert(selC.textContent.includes('Cons C') && !selC.textContent.includes('Cons A'), 'consultores só da regional escolhida');
  selC.value = 'Cons C'; selC.dispatchEvent(new window.Event('change')); await espera(10);
  selR.value = 'apex'; selR.dispatchEvent(new window.Event('change')); await espera(10);
  assert(selC.value === '' && document.getElementById('bdPills').textContent.includes('Biometria (2)'), 'trocar regional limpa consultor de outra regional');
  // equipe da Renovação não vê
  currentUser = { id: 'r1', role: 'consultor', operacao: 'apex', equipe: 'renovacao', nome: 'Ren' };
  bdAplicarPermissao();
  assert(document.getElementById('tabBtnBioDev').style.display === 'none', 'equipe da Renovação não vê a sub-aba');
  console.log('--- RESULTADO:', ok, 'passaram,', fail, 'falharam ---');
  process.exit(fail > 0 ? 1 : 0);
}catch(err){ console.error('FALHA:', err && err.stack ? err.stack : err); process.exit(1); }
})();
`;
window.eval(jsCode + testScript);
