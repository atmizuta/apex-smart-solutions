// Testa Mesa > Viabilidade (REGRAS_NEGOCIO.md §186). DADOS FICTÍCIOS.
// Spec: docs/superpowers/specs/2026-10-02-velocidade-lead-mesa-supervisor-design.md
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
  functions: { invoke: async () => ({ data: {}, error: null }) },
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
  window.__tabelas.config = [{ chave: 'google_maps_api_key', valor: 'K' }];
  window.__tabelas.cobertura_kmz = [
    { cidade: 'RIBEIRAO PRETO', pontos: [[-21.1700, -47.8105, 'HFC']] },
    { cidade: 'BAURU', pontos: [[-22.3500, -49.0600, 'GPON']] } ];
  window.__rpcRespostas.mesa_viabilidade_enderecos = { data: [
    { numero_pedido: '1', cliente: 'Cliente A', cnpj: '1', consultor: 'Vend 1', etapa: 'PEDIDO', cep: '14010160', numero: '525', logradouro: 'R X', bairro: 'Centro', cidade: 'Ribeirao Preto', uf: 'SP' },
    { numero_pedido: '2', cliente: 'Cliente B', cnpj: '2', consultor: 'Vend 2', etapa: 'ANTIFRAUDE', cep: '17026812', numero: '626', logradouro: 'R Y', bairro: 'Jd', cidade: 'Bauru', uf: 'SP' },
    { numero_pedido: '3', cliente: 'Cliente C', cnpj: '3', consultor: 'Vend 2', etapa: 'PEDIDO', cep: '06223140', numero: '236', logradouro: 'R Z', bairro: 'B', cidade: 'Osasco', uf: 'SP' } ], error: null };
  document.getElementById('viabDe').value = '2026-12-02'; document.getElementById('viabAte').value = '2026-12-02';
  mesaSubAtivar('viab');
  assert(document.getElementById('mesaSubViab').style.display === '' && document.getElementById('mesaSubBio').style.display === 'none', 'sub-aba Viabilidade aparece');
  await viabVerificar(); await espera(50);
  const c = window.__rpcCalls.find(x => x.nome === 'mesa_viabilidade_enderecos');
  assert(c && c.args.p_de === '2026-12-02' && c.args.p_ate === '2026-12-02', 'RPC com o período');
  assert(viabEstado.res['1'].status === 'coberto' && viabEstado.res['1'].rede === 'HFC', 'Ribeirão: coberto');
  assert(viabEstado.res['2'].status === 'sem_cobertura' && viabEstado.res['2'].dist > 1000, 'Bauru: longe do ponto');
  assert(viabEstado.res['3'].status === 'sem_kmz', 'Osasco: sem KMZ, sem geocodificar');
  const t = document.getElementById('viabTbody').textContent;
  assert(t.includes('Vend 1') && t.includes('Provável cobertura') && t.includes('Sem cobertura próxima') && t.includes('Sem KMZ da cidade'), 'tabela mostra os 3 resultados');
  assert(document.getElementById('viabPills').textContent.includes('Provável cobertura (1)'), 'contadores');
  viabEstado.filtro = 'sem_kmz'; viabRender();
  assert(document.getElementById('viabTbody').textContent.includes('Cliente C') && !document.getElementById('viabTbody').textContent.includes('Cliente A'), 'filtro');
  window.__rpcRespostas.mesa_viabilidade_enderecos = { data: null, error: { message: 'x' } };
  await viabVerificar(); await espera(30);
  assert(window.__alertas.length >= 0 && !viabEstado.rodando, 'falha da RPC não trava');
  console.log('--- RESULTADO:', ok, 'passaram,', fail, 'falharam ---');
  process.exit(fail > 0 ? 1 : 0);
}catch(err){ console.error('FALHA:', err && err.stack ? err.stack : err); process.exit(1); }
})();
`;
window.eval(jsCode + testScript);
