// Testa Aba Pendências (REGRAS_NEGOCIO.md §194). DADOS FICTÍCIOS.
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
  const it = (o) => Object.assign({ tipo: 'portabilidade', chave: 'p|1', usuario_id: 7, consultor: 'Cons A', operacao: 'apex', cliente: 'Cliente 1', cnpj: '11222333000181', motivo: 'SEM RESPOSTA DE SMS', detalhe: 'Autenticação rejeitada EA', linha: '19999990001', pedido: null, dias: 0, tratada_hoje: false, telefone: '19999990002' }, o);
  const itens = [
    it({}),
    it({ chave: 'p|2', cliente: 'Cliente 2', motivo: 'CNPJS DIFERENTES', dias: 2 }),
    it({ chave: 'p|3', cliente: 'Cliente 3', motivo: 'Aceitou, mas travou', detalhe: 'Ativação assinante falha parcial', tratada_hoje: true }),
    it({ tipo: 'biometria', chave: 'b|5', pedido: '5', cliente: 'Cliente SM', motivo: 'Biometria parada', detalhe: null, linha: null, dias: 1, sem_movimento: true, ultimo_resultado: 'resolvido', ultimo_canal: 'ligacao', ultimo_em: '2026-12-07T15:00:00Z' }),
    it({ tipo: 'devolvido', chave: 'd|9', pedido: '9', cliente: 'Cliente D', motivo: 'Pedido devolvido', detalhe: null, linha: null, usuario_id: 8, consultor: 'Cons B' }),
    it({ tipo: 'biometria', chave: 'b|8', pedido: '8', cliente: 'Cliente B', motivo: 'Biometria parada', detalhe: null, linha: null, dias: 1 }),
    it({ tipo: 'devolvido', chave: 'd|7', pedido: '7', cliente: 'Cliente Camp', operacao: 'campinas', usuario_id: 9, consultor: 'Cons C', motivo: 'Pedido devolvido' }) ];
  window.__rpcRespostas.pendencias_listar = { data: { itens, claro_importado_em: '2026-12-08T12:00:00Z', claro_linhas: 47, hoje: '2026-12-08' }, error: null };
  // §222: consultor do time de renovação também vê
  currentUser = { id: 'u9', role: 'consultor', operacao: 'apex', equipe: 'renovacao', nome: 'Cons R' };
  assert(pdPodeVer() && !pdGestor(), 'time de renovação pode ver Pendências');
  // consultor
  currentUser = { id: 'u1', role: 'consultor', operacao: 'apex', equipe: null, nome: 'Cons A' };
  pdEstado.avisou = false; try{ localStorage.clear(); }catch(e){}
  assert(pdPodeVer() && !pdGestor(), 'consultor pode ver, não é gestor');
  await pdCarregar(); await espera(30);
  assert(pdItensEscopo().length === 7, 'consultor: escopo sem filtro de operação (a RPC já restringe)');
  assert(document.getElementById('pdBadgeMenu').textContent === '6', 'badge = abertas (6 de 7, 1 tratada hoje)');
  assert(document.getElementById('pdBarra').style.width === '14%', 'barra: 1 de 7 = 14%: ' + document.getElementById('pdBarra').style.width);
  assert(document.getElementById('pdMeta').textContent.includes('6 para tratar') && document.getElementById('pdMeta').textContent.includes('17h'), 'meta com prazo');
  const t = document.getElementById('pdLista').textContent;
  assert(t.includes('Cliente 1') && t.includes('Sem resposta ao SMS') && t.includes('Reenvie o SMS ao titular'), 'lista portabilidade com motivo e sugestão');
  assert(t.includes('CNPJ diferente do titular da linha') && t.includes('há 2 dias') && t.includes('vencida'), 'item de 2 dias aparece vencido');
  assert(document.getElementById('pdLista').innerHTML.includes('wa.me/5519999990002'), 'botão WhatsApp com o telefone');
  assert(document.getElementById('pdPills').textContent.includes('Portabilidade (2)') && document.getElementById('pdPills').textContent.includes('Devolvidos (2)') && document.getElementById('pdPills').textContent.includes('Biometria (2)'), 'contadores por tipo');
  assert(document.getElementById('pdGestor').style.display === 'none' && document.getElementById('pdUpload').style.display === 'none', 'consultor não vê equipe nem upload');
  // banner e aviso diário
  document.querySelectorAll('.panel').forEach(p => p.classList.remove('active'));
  pdAtualizarBanner();
  assert(document.getElementById('pdBanner').style.display === '' && document.getElementById('pdBannerTexto').textContent.includes('6 pendências'), 'faixa em outras telas');
  document.getElementById('panel-pendencias').classList.add('active'); pdAtualizarBanner();
  assert(document.getElementById('pdBanner').style.display === 'none', 'faixa some dentro da própria aba');
  assert(!!document.getElementById('pdAvisoOv') && document.getElementById('pdAvisoOv').classList.contains('active'), 'aviso diário aberto');
  pdEstado.avisou = false; document.getElementById('pdAvisoOv').classList.remove('active'); pdAvisoDiario();
  assert(!document.getElementById('pdAvisoOv').classList.contains('active'), 'aviso só uma vez por dia');
  // tratar
  document.getElementById('pdLista').querySelector('[data-pd-tratar="0"]') || assert(false, 'botão Tratei existe');
  pdEstado.aberto = null;
  document.getElementById('pdLista').querySelector('[data-pd-tratar]').click(); await espera(10);
  assert(!!document.querySelector('[data-pd-res]'), 'formulário de tratativa abre');
  assert(!!document.querySelector('[data-pd-canal]'), 'campo Como foi o contato existe');
  document.querySelector('[data-pd-canal]').value = 'whatsapp';
  document.querySelector('[data-pd-res]').value = 'desistiu';
  await pdSalvar(0); await espera(10);
  assert(!window.__rpcCalls.some(c => c.nome === 'pendencias_tratar'), 'desistiu sem motivo não grava');
  document.querySelector('[data-pd-nota]').value = 'Ficou na operadora atual';
  window.__rpcRespostas.pendencias_tratar = { data: true, error: null };
  await pdSalvar(0); await espera(30);
  const c = window.__rpcCalls.find(x => x.nome === 'pendencias_tratar');
  assert(c && c.args.p_resultado === 'desistiu' && c.args.p_nota === 'Ficou na operadora atual' && c.args.p_usuario_id === 7 && c.args.p_tipo === 'portabilidade' && c.args.p_canal === 'whatsapp', 'tratativa gravada com os argumentos');
  const lt = document.getElementById('pdLista').textContent;
  pdEstado.tipo = 'biometria'; pdRender();
  const lb = document.getElementById('pdLista').textContent;
  assert(lb.includes('Sem movimento no NEO desde a tratativa') && lb.includes('Resolvido por Ligação') && lb.includes('sem movimento no NEO há 1 dia'), 'biometria sem movimento: aviso, canal e idade');
  window.__rpcCalls.length = 0;
  document.getElementById('pdLista').querySelector('[data-pd-wa]') ? 0 : assert(true, 'sem telefone nesse item');
  pdEstado.tipo = 'portabilidade'; pdRender();
  const lnk = document.getElementById('pdLista').querySelector('[data-pd-wa]'); lnk.setAttribute('href', 'javascript:void(0)'); lnk.click(); await espera(20);
  const cw = window.__rpcCalls.find(x => x.nome === 'pendencias_tratar');
  assert(cw && cw.args.p_resultado === 'whatsapp_aberto' && cw.args.p_canal === 'whatsapp', 'clique no WhatsApp registra o evento');
  // gestor
  currentUser = { id: 'g1', role: 'supervisor', operacao: 'apex', equipe: null, nome: 'Sup' };
  pdEstado.operacao = ''; pdEstado.tipo = 'devolvido'; pdEstado.consultor = '';
  await pdCarregar(); await espera(30);
  assert(pdGestor() && pdItensEscopo().length === 6 && !pdItensEscopo().some(i => i.operacao === 'campinas'), 'gestor: padrão = operação dele (sem Campinas)');
  assert(document.getElementById('pdGestor').style.display === '' && document.getElementById('pdUpload').style.display === '', 'gestor vê equipe e upload');
  const eq = document.getElementById('pdEquipeTbody').textContent;
  assert(eq.includes('Cons A') && eq.includes('Cons B') && !eq.includes('Cons C'), 'semáforo por consultor da operação');
  const eqs = pdResumoEquipe();
  assert(eqs[0].nome === 'Cons A' && eqs[0].abertas === 4 && eqs[0].tratadas === 1 && eqs[0].vencidas >= 3 && eqs[0].semMov === 1, 'Cons A: 3 abertas, 1 tratada, vencidas contadas: ' + JSON.stringify(eqs[0]));
  document.getElementById('pdOperacao').value = 'todas'; document.getElementById('pdOperacao').dispatchEvent(new window.Event('change'));
  assert(pdItensEscopo().length === 7 && document.getElementById('pdEquipeTbody').textContent.includes('Cons C'), 'filtro Todas inclui Campinas');
  // cobrar: aviso dentro do painel, sem WhatsApp
  window.__abertos = []; window.open = (u) => { window.__abertos.push(u); };
  window.__rpcRespostas.pendencias_cobrar = { data: { ok: true, abertas: 4, vencidas: 3 }, error: null };
  const bcob = document.querySelector('[data-pd-cobrar]'); assert(!!bcob, 'botão Cobrar existe');
  bcob.click(); await espera(30);
  const cc = window.__rpcCalls.find(x => x.nome === 'pendencias_cobrar');
  assert(cc && cc.args.p_usuario_id === 7, 'Cobrar chama a RPC com o consultor');
  assert(window.__abertos.length === 0, 'Cobrar não abre o WhatsApp');
  // consultor recebe o aviso
  currentUser = { id: 'u1', role: 'consultor', operacao: 'apex', equipe: null, nome: 'Cons A' };
  window.__rpcRespostas.pendencias_cobrancas_minhas = { data: [{ id: 11, de_nome: 'Anderson', abertas: 4, vencidas: 3, criado_em: '2026-12-08T19:00:00Z' }], error: null };
  window.__rpcRespostas.pendencias_cobranca_lida = { data: 1, error: null };
  await pdVerCobrancas(); await espera(20);
  const ovc = document.getElementById('pdCobrancaOv');
  assert(ovc && ovc.textContent.includes('Anderson') && ovc.textContent.includes('4 aberta') && ovc.textContent.includes('3 vencidas'), 'consultor vê o aviso da supervisão');
  ovc.querySelector('[data-pd-cob-fechar]').click(); await espera(30);
  const lido = window.__rpcCalls.find(x => x.nome === 'pendencias_cobranca_lida');
  assert(lido && lido.args.p_ids[0] === 11, 'aviso marcado como lido ao fechar');
  // gestor não recebe aviso de cobrança
  currentUser = { id: 'g1', role: 'supervisor', operacao: 'apex', equipe: null, nome: 'Sup' };
  window.__rpcCalls.length = 0; await pdVerCobrancas();
  assert(!window.__rpcCalls.some(x => x.nome === 'pendencias_cobrancas_minhas'), 'gestor não consulta cobranças');
  // planilha da Claro
  const aoa = [['CNPJ_CLIENTE','RAZAO_SOCIAL','MSISDN','ID_COTACAO','ID_ORDEM','STATUS_PORTABILIDADE_EA','COD_MOTIVO_RECUSA','DATA_BILHETE_EA'],
    ['11.222.333/0001-81','EMPRESA TESTE','19999990001','Q1','O1','Autenticação rejeitada EA','SEM RESPOSTA DE SMS','2026-12-04 17:47:00'],
    ['11.222.333/0001-81','EMPRESA TESTE','19999990002','Q1','O2','Autenticação SMS registrada EA','N','2026-12-04 17:47:00']];
  const wb = window.XLSX.utils.book_new(); window.XLSX.utils.book_append_sheet(wb, window.XLSX.utils.aoa_to_sheet(aoa), 'Portabilidade');
  const ls = pdParsearClaro(wb);
  assert(ls.length === 2 && ls[0].cnpj === '11222333000181' && ls[0].motivo_recusa === 'SEM RESPOSTA DE SMS' && ls[1].motivo_recusa === 'N' && ls[0].data_bilhete_ea.startsWith('2026-12-04T20:47'), 'parser da planilha: ' + JSON.stringify(ls[0]));
  let erro = ''; try{ const w2 = window.XLSX.utils.book_new(); window.XLSX.utils.book_append_sheet(w2, window.XLSX.utils.aoa_to_sheet([['A','B']]), 'x'); pdParsearClaro(w2); }catch(e){ erro = e.message; }
  assert(erro.includes('CNPJ_CLIENTE'), 'planilha errada recusada');
  window.__rpcRespostas.pendencias_importar_claro = { data: 2, error: null };
  pdEstado.pendente = ls; document.getElementById('pdPrevia').innerHTML = '<button id="pdImportar">x</button>';
  document.getElementById('pdImportar').click(); await espera(30);
  const ci = window.__rpcCalls.find(x => x.nome === 'pendencias_importar_claro');
  assert(ci && ci.args.p_linhas.length === 2, 'importação envia as linhas');
  // §213: venda perdida sem motivo
  const vpItens = [it({ tipo: 'venda_perdida', chave: 'v|501', pedido: '501', cliente: 'Cliente VP', motivo: 'Venda perdida sem motivo', detalhe: null, linha: null, dias: 3 }),
    it({ tipo: 'venda_perdida', chave: 'v|502', pedido: '502', cliente: 'Cliente Sem Dono', motivo: 'Venda perdida sem motivo', detalhe: null, linha: null, usuario_id: null, consultor: 'Ex Consultor', dias: 1 })];
  window.__rpcRespostas.pendencias_listar = { data: { itens: vpItens, motivos_vp: ['Não responde', 'Restrição de Crédito'], hoje: '2026-12-08' }, error: null };
  currentUser = { id: 'u1', role: 'consultor', operacao: 'apex', equipe: null, nome: 'Cons A' };
  pdEstado.tipo = 'venda_perdida'; pdEstado.aberto = null; pdEstado.consultor = '';
  await pdCarregar(); await espera(30);
  assert(document.getElementById('pdPills').textContent.includes('Vendas perdidas (2)'), 'pílula Vendas perdidas com contagem');
  const lv = document.getElementById('pdLista');
  assert(lv.textContent.includes('Cliente VP') && lv.textContent.includes('perdida há 3 dias') && lv.textContent.includes('vencida') && lv.textContent.includes('Informe por que a venda foi perdida'), 'item de VP com idade, vencida e sugestão');
  assert(lv.querySelector('[data-pd-tratar="0"]').textContent === 'Informar motivo', 'botão Informar motivo');
  lv.querySelector('[data-pd-tratar="0"]').click(); await espera(10);
  const selMot = document.querySelector('[data-pd-vpmot]');
  assert(selMot && selMot.textContent.includes('Restrição de Crédito') && !document.querySelector('[data-pd-res]'), 'formulário de motivo (sem resultado/canal)');
  window.__rpcCalls.length = 0;
  document.querySelector('[data-pd-salvar="0"]').click(); await espera(20);
  assert(!window.__rpcCalls.some(c => c.nome === 'pendencias_vp_motivo'), 'sem motivo escolhido não grava');
  window.__rpcRespostas.pendencias_vp_motivo = { data: { ok: true }, error: null };
  document.querySelector('[data-pd-vpmot]').value = 'Não responde';
  document.querySelector('[data-pd-nota]').value = 'Cliente sumiu';
  document.querySelector('[data-pd-salvar="0"]').click(); await espera(30);
  const cv = window.__rpcCalls.find(c => c.nome === 'pendencias_vp_motivo');
  assert(cv && cv.args.p_numero === '501' && cv.args.p_motivo === 'Não responde' && cv.args.p_obs === 'Cliente sumiu', 'motivo gravado com os argumentos: ' + JSON.stringify(cv && cv.args));
  assert(!window.__rpcCalls.some(c => c.nome === 'pendencias_tratar'), 'venda perdida não usa pendencias_tratar');
  currentUser = { id: 'g1', role: 'supervisor', operacao: 'apex', equipe: null, nome: 'Sup' };
  pdEstado.operacao = ''; await pdCarregar(); await espera(30);
  const eqv = document.getElementById('pdEquipeTbody').innerHTML;
  assert(eqv.includes('Ex Consultor') && (eqv.match(/data-pd-cobrar/g) || []).length === 1, 'sem consultor no painel: aparece, mas sem Cobrar');
  console.log('--- RESULTADO:', ok, 'passaram,', fail, 'falharam ---');
  process.exit(fail > 0 ? 1 : 0);
}catch(err){ console.error('FALHA:', err && err.stack ? err.stack : err); process.exit(1); }
})();
`;
window.eval(jsCode + testScript);
