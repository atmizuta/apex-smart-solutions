// Testa o card "Clientes do NEO" da aba Mailing (§181 parte C, item 1): filtros, telefones e arquivo do ProContact.
// Mesma técnica dos outros testes: roda o <script> real de _template.html num jsdom com o Supabase mockado.
// DADOS FICTÍCIOS — o repositório é público (nada de telefone, nome ou CNPJ real).
const fs = require('fs');
const { JSDOM } = require('jsdom');
const { comRange } = require('./test_helper_mock.js');

const html = fs.readFileSync('_template.html', 'utf8');
const htmlNoScript = html.replace(/<script>[\s\S]*?<\/script>/g, '');
const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>\s*<\/body>/);
if(!scriptMatch){ console.error('script nao encontrado'); process.exit(1); }

const dom = new JSDOM(htmlNoScript, { runScripts: 'outside-only', url: 'http://localhost/' });
const { window } = dom;
window.__rpcs = [];
window.__dados = [
  { cnpj: '99000000000159', nome: 'Zz Um', cidade: 'Zz Cidade', uf: 'SP', donos: 'Zz Ana, Zz Bia', etapa: 'VENDA PERDIDA (NEOCRM)',
    etapa_em: '2026-11-02T13:00:00+00:00', telefones: [{ telefone: '1130000097', nome: 'Zz Pessoa' }, { telefone: '5511900000098', nome: null }] },
  { cnpj: '99000000000230', nome: 'Zz Dois', cidade: 'Zz Outra', uf: 'RJ', donos: null, etapa: null, etapa_em: null,
    telefones: [{ telefone: '11900000098', nome: null }, { telefone: '21900000096', nome: 'Zz Contato' }] },
  { cnpj: '99000000000310', nome: 'Zz Tres', cidade: null, uf: null, donos: 'Zz Bia', etapa: 'CONCLUIDO (NEOCRM)', etapa_em: null,
    telefones: Array.from({ length: 12 }, (_, i) => ({ telefone: '119000001' + String(i).padStart(2, '0'), nome: null })) },
];
function builder(){
  const b = { select: () => b, in: () => b, is: () => b, order: () => b, limit: () => b, range: () => b, gte: () => b, lte: () => b, eq: () => b, not: () => b,
    maybeSingle: async () => ({ data: null, error: null }), then: (resolve) => resolve({ data: [], error: null }) };
  return b;
}
window.supabase = { createClient: comRange(() => ({
  auth: { getSession: async () => ({data:{session:null}}), onAuthStateChange: () => {}, signInWithPassword: async () => ({data:{},error:null}), signOut: async () => ({}) },
  from: () => builder(),
  rpc: (nome) => {
    window.__rpcs.push(nome);
    const p = Promise.resolve(nome === 'cliente_neo_mailing' ? { data: window.__dados, error: null } : { data: [], error: null });
    return { range: () => p, then: (ok, ko) => p.then(ok, ko) };
  },
  functions: { invoke: async () => ({ data: {}, error: null }) },
})) };
window.XLSX = Object.assign({}, require('xlsx'), { writeFile: () => {} });
window.alert = () => {};
window.confirm = () => true;
window.Chart = function(){ this.destroy = function(){}; return this; };
window.TextDecoder = TextDecoder;
window.process = process;

const testScript = `
(async () => {
try{
  let ok = 0, fail = 0;
  function assert(cond, msg){ if(cond){ ok++; } else { fail++; console.log('FALHOU:', msg); } }
  function eq(a, b, msg){ assert(JSON.stringify(a) === JSON.stringify(b), msg + ' — esperado ' + JSON.stringify(b) + ', veio ' + JSON.stringify(a)); }
  const espera = (ms) => new Promise(r => setTimeout(r, ms || 20));
  const avisos = [], baixados = [];
  mostrarAviso = (msg, tipo) => avisos.push([tipo, String(msg)]);
  downloadBlob = (blob, nome) => baixados.push(nome);
  const D = window.__dados;

  // telefones: 55 na frente sai, celular primeiro, cada telefone uma vez no arquivo, no máximo 10 por empresa
  let l = cnLinhas(D, {});
  eq(l.map(x => x.c.cnpj), ['99000000000159', '99000000000230', '99000000000310'], 'todos sem filtro');
  eq(l[0].fones.map(t => t.fone), ['11900000098', '1130000097'], 'tira o 55 e põe o celular antes do fixo');
  eq(l[1].fones.map(t => t.fone), ['21900000096'], 'telefone que já saiu em outra empresa não repete');
  eq(l[2].fones.length, 10, 'no máximo 10 telefones por empresa');
  eq(cnLinhas(D, { soCelular: true })[0].fones.map(t => t.fone), ['11900000098'], 'só celular tira o fixo');

  // filtros: UF, dono (qualquer um dos donos), etapa; vazio vira "Sem UF / Sem dono / Sem pedido"
  eq(cnLinhas(D, { ufs: ['RJ'] }).map(x => x.c.cnpj), ['99000000000230'], 'filtro de UF');
  eq(cnLinhas(D, { ufs: ['Sem UF'] }).map(x => x.c.cnpj), ['99000000000310'], 'UF vazia = Sem UF');
  eq(cnLinhas(D, { donos: ['Zz Bia'] }).map(x => x.c.cnpj), ['99000000000159', '99000000000310'], 'dono entre vários donos');
  eq(cnLinhas(D, { donos: ['Sem dono'] }).map(x => x.c.cnpj), ['99000000000230'], 'Sem dono');
  eq(cnLinhas(D, { etapas: ['VENDA PERDIDA'] }).map(x => x.c.cnpj), ['99000000000159'], 'etapa sem o (NEOCRM)');
  eq(cnLinhas(D, { etapas: ['Sem pedido'] }).map(x => x.c.cnpj), ['99000000000230'], 'Sem pedido');
  // com o filtro, o telefone repetido fica na empresa que sobrou
  eq(cnLinhas(D, { ufs: ['RJ'] })[0].fones.map(t => t.fone), ['11900000098', '21900000096'], 'repetido só conta dentro do filtro');

  // arquivo no layout do ProContact (20 colunas): contato no nome, razão na descrição, dono/UF/cidade nos campos, etapa na obs
  const linhas = cnCsv(cnLinhas(D, { etapas: ['VENDA PERDIDA'] })).split('\\r\\n');
  eq(linhas[0], MB_CABECALHO.join(';'), 'cabeçalho do ProContact');
  const c = linhas[1].split(';'), col = (n) => c[MB_CABECALHO.indexOf(n)];
  eq([col('nome'), col('descricao'), col('documento2'), col('fone1'), col('fone2'), col('fone3')],
    ['Zz Pessoa', 'Zz Um', '99000000000159', '11900000098', '1130000097', ''], 'contato, razão, CNPJ e telefones');
  eq([col('campo1'), col('campo2'), col('campo3'), col('obs')], ['Zz Ana, Zz Bia', 'SP', 'Zz Cidade', 'NEO: VENDA PERDIDA em 02/11/2026'],
    'dono, UF, cidade e etapa com data');
  const sem = cnCsv(cnLinhas(D, { donos: ['Sem dono'] })).split('\\r\\n')[1].split(';');
  eq([sem[MB_CABECALHO.indexOf('nome')], sem[MB_CABECALHO.indexOf('campo1')], sem[MB_CABECALHO.indexOf('obs')]],
    ['Zz Contato', 'Sem dono', 'NEO: Sem pedido'], 'sem dono e sem pedido');

  // tela: consultor não carrega; admin carrega uma vez, monta os filtros e conta
  currentUser = { id: 'c1', nome: 'Consultor Teste', username: 'cons', role: 'consultor', operacao: 'apex' };
  await cnCarregar();
  eq(window.__rpcs.filter(n => n === 'cliente_neo_mailing').length, 0, 'consultor não chama o RPC');
  currentUser = { id: 'a1', nome: 'Admin Teste', username: 'adm', role: 'admin', operacao: 'apex' };
  await cnCarregar(); await cnCarregar();
  eq(window.__rpcs.filter(n => n === 'cliente_neo_mailing').length, 1, 'admin carrega uma vez só');
  eq(Array.from(document.getElementById('cnEtapa').options).map(o => o.value), ['CONCLUIDO', 'Sem pedido', 'VENDA PERDIDA'], 'opções de etapa');
  eq(Array.from(document.getElementById('cnDono').options)[0].textContent, 'Zz Bia (2)', 'dono com a contagem, o maior primeiro');
  eq(document.getElementById('cnContagem').textContent, '3 clientes · 12 telefones', 'contagem com só celular (padrão)');
  const op = Array.from(document.getElementById('cnUf').options).find(o => o.value === 'RJ'); op.selected = true;
  document.getElementById('cnUf').dispatchEvent(new window.Event('change'));
  eq(document.getElementById('cnContagem').textContent, '1 clientes · 2 telefones', 'filtro recontado na hora');

  document.getElementById('btnCnBaixar').click();
  assert(/^NEO_clientes_\\d{4}-\\d{2}-\\d{2}\\.csv$/.test(baixados[0] || ''), 'baixa o CSV com a data: ' + baixados[0]);
  document.getElementById('cnEtapa').options[0].selected = true; // RJ + CONCLUIDO: ninguém
  document.getElementById('cnEtapa').dispatchEvent(new window.Event('change'));
  document.getElementById('btnCnBaixar').click();
  eq(avisos.pop(), ['info', 'Nenhum cliente com telefone nesse filtro.'], 'filtro vazio avisa e não baixa');
  eq(baixados.length, 1, 'não baixou arquivo vazio');

  mbAplicarPermissao();
  eq(cnEstado.dados, null, 'trocar de usuário limpa os clientes do NEO');

  console.log('--- RESULTADO:', ok, 'passaram,', fail, 'falharam ---');
  process.exit(fail > 0 ? 1 : 0);
}catch(err){
  console.error('FALHA:', err && err.stack ? err.stack : err);
  process.exit(1);
}
})();
`;
window.eval(scriptMatch[1] + testScript);
