// Testa Mesa > CNPJs reativados (REGRAS_NEGOCIO.md §188). DADOS FICTÍCIOS.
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
  window.__consultas = { 'l:1': { situacao: 'ATIVA', situacao_desde: '2026-11-20', razao_social: 'EMPRESA A' }, 'l:2': { situacao: 'INAPTA' } };
  window.__rpcRespostas.mesa_cnpj_inaptos = { data: [
    { aba: 'NOVEMBRO', lead_id: 'l:1', cnpj: '11222333000181', cliente: 'Cli A', telefone: 'p:+5519982084433', consultor: 'Cons 1', marcado_em: '2026-11-10T12:00:00Z' },
    { aba: 'NOVEMBRO', lead_id: 'l:2', cnpj: '11222333000181', cliente: 'Cli B', telefone: '', consultor: 'Cons 2', marcado_em: '2026-11-11T12:00:00Z' },
    { aba: 'NOVEMBRO', lead_id: 'l:3', cnpj: '11222333000181', cliente: 'Cli C', telefone: '', consultor: 'Cons 2', marcado_em: '2026-11-12T12:00:00Z' } ], error: null };
  mesaSubAtivar('cnpj');
  assert(document.getElementById('mesaSubCnpj').style.display === '' && document.getElementById('mesaSubViab').style.display === 'none', 'sub-aba aparece');
  await cnpjVerificar(); await espera(50);
  assert(window.__invoke.length === 3 && window.__invoke[0][0] === 'verificar-cnpj' && window.__invoke[0][1].body.aba === 'NOVEMBRO', 'consulta cada lead pela Edge Function');
  const t = document.getElementById('cnpjTbody').textContent;
  assert(t.includes('Cons 1') && t.includes('Cli A') && t.includes('19982084433') && t.includes('Ativa na Receita') && t.includes('20/11/2026'), 'lista o reativado com consultor e celular');
  assert(!t.includes('Cli B') && !t.includes('Cli C'), 'não lista inapto nem sem resposta');
  assert(document.getElementById('cnpjTbody').innerHTML.includes('cnpjreva_solicitacao.asp') || document.getElementById('cnpjTbody').innerHTML.toLowerCase().includes('cnpjreva'), 'link da Receita');
  const r = document.getElementById('cnpjResumo').textContent;
  assert(r.includes('3 lead') && r.includes('1 ativo') && r.includes('1 ainda irregular') && r.includes('1 sem resposta'), 'resumo: ' + r);
  assert(!cnpjEstado.rodando && !document.getElementById('btnCnpjVerificar').disabled, 'botão volta');
  console.log('--- RESULTADO:', ok, 'passaram,', fail, 'falharam ---');
  process.exit(fail > 0 ? 1 : 0);
}catch(err){ console.error('FALHA:', err && err.stack ? err.stack : err); process.exit(1); }
})();
`;
window.eval(jsCode + testScript);
