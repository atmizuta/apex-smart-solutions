// Testa a Mesa do Supervisor (02/10/2026) — REGRAS_NEGOCIO.md §68.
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
window.process = process;

const testScript = `
(async () => {
try{
  let ok = 0, fail = 0;
  function assert(cond, msg){ if(cond){ ok++; } else { fail++; console.log('FALHOU:', msg); } }
  function eq(a, b, msg){ assert(JSON.stringify(a) === JSON.stringify(b), msg + ' — esperado ' + JSON.stringify(b) + ', veio ' + JSON.stringify(a)); }
  const espera = (ms) => new Promise(r => setTimeout(r, ms || 20));
  const sp = (s) => Date.parse(s + '-03:00');
  const iso = (s) => new Date(sp(s)).toISOString();
  // 08/10/2026 (§76): o padrão virou 11h–21h sem sábado; estes casos foram escritos para 08h–18h + sábado 08h–12h
  const cfg = vlCfg('{"seg_sex":["08:00","18:00"],"sabado":["08:00","12:00"]}');
  assert(JSON.stringify([vlCfg(null).seg_sex, vlCfg(null).sabado]) === JSON.stringify([['11:00', '21:00'], null]), 'padrão do relógio: seg–sex 11h–21h, sábado sem expediente');
  const AGORA = sp('2026-10-05T10:00:00'), HOJE = '2026-10-05';
  const LD = (id, extra) => Object.assign({ aba: 'OUTUBRO', lead_id: id, consultor: 'Caio', profile_id: 'p-caio', criado_em_lead: iso('2026-10-05T09:00:00'), primeira_sync_em: iso('2026-10-05T09:06:00'), categoria: 'andamento', converteu: false, primeiro_clique: null, canal_clique: null, primeira_ligacao: null }, extra || {});

  // ==== TASK 6: funções puras ====
  eq(mesaMediana([3, 1, 2]), 2, 'mediana ímpar');
  eq(mesaMediana([1, 2, 3, 4]), 2.5, 'mediana par');
  eq(mesaMediana([]), null, 'mediana vazia');
  eq(mesaDiaSP('2026-10-05T02:00:00Z'), '2026-10-04', 'dia em SP (madrugada UTC = véspera)');
  eq(mesaNivelPedido({ desde: iso('2026-09-30T10:00:00') }, HOJE), 'minimo', 'pedido: 3 dias úteis = mínimo');
  eq(mesaNivelPedido({ desde: iso('2026-10-02T10:00:00') }, HOJE), null, 'pedido: 1 dia útil = fora');

  const leads = [
    LD('rapido', { primeiro_clique: iso('2026-10-05T09:04:00') }),          // 4 min: no prazo
    LD('lento', { primeira_ligacao: iso('2026-10-05T09:40:00') }),          // 40 min: fora
    LD('esperandoVerm', { criado_em_lead: iso('2026-10-05T09:30:00') }),    // 30 min sem contato: conta como fora
    LD('esperandoVerde', { criado_em_lead: iso('2026-10-05T09:58:00') }),   // 2 min: ainda não entra no prazo
    LD('semDono', { consultor: null, profile_id: null, criado_em_lead: iso('2026-10-05T09:50:00') }),
    LD('antigo', { criado_em_lead: iso('2026-09-20T09:00:00'), categoria: 'convertido', primeiro_clique: iso('2026-09-21T09:00:00') }),
  ];
  eq(mesaNoPrazo(leads.slice(0, 4), AGORA, cfg), 1 / 3, 'no prazo: 1 de 3 (rápido; lento e esperando vermelho fora; verde ainda não conta)');
  eq(mesaNoPrazo([], AGORA, cfg), null, 'sem base: null');

  const pend = [
    { profile_id: 'p-caio', nome: 'Caio Teste', tipo: 'consultor' },
    { profile_id: 'p-luria', nome: 'Luria Teste', tipo: 'consultor' },
    { profile_id: 'p-zeca', nome: 'Zeca Teste', tipo: 'consultor' },
    { profile_id: 'p-luria', nome: 'Luria Teste', tipo: 'retorno_atrasado', ref: 'l9', titulo: 'Lead Teste 9', desde: iso('2026-10-04T00:00:00') },
    { profile_id: 'p-luria', nome: 'Luria Teste', tipo: 'proposta_parada', ref: 'pr1', titulo: 'Empresa Teste', desde: iso('2026-09-20T10:00:00') },
    { profile_id: 'p-zeca', nome: 'Zeca Teste', tipo: 'pedido_risco', ref: 'N1', titulo: 'Cliente Teste', desde: iso('2026-09-15T10:00:00'), extra: { etapa: 'ENTREGA (NEOCRM)' } },
    { profile_id: 'p-zeca', nome: 'Zeca Teste', tipo: 'pedido_risco', ref: 'N2', titulo: 'Cliente Teste 2', desde: iso('2026-10-02T10:00:00'), extra: { etapa: 'ENTREGA (NEOCRM)' } },
  ];
  const k = mesaKpis(leads, pend, AGORA, cfg, HOJE);
  eq(k.novosHoje, 5, 'KPI: leads novos hoje');
  eq(k.esperando, 3, 'KPI: esperando agora (verm, verde e sem dono)');
  eq(k.semDono, 1, 'KPI: sem dono');
  eq(k.retornosAtrasados, 1, 'KPI: retornos atrasados');
  eq(k.pedidosVermelhos, 1, 'KPI: pedidos 🔴 (N1 com 10+ dias úteis)');
  eq(k.medianaMin, 22, 'KPI: mediana até o 1º contato (4 e 40 min)');

  const lig = [{ profile_id: 'p-caio', lig_lead: 30, lig_total: 40, ultima: iso('2026-10-05T09:59:00') }, { profile_id: 'p-luria', lig_lead: 10, lig_total: 12, ultima: iso('2026-10-05T09:00:00') }];
  const vendas = [{ profile_id: 'p-caio', pedidos: 3, receita: 900 }, { profile_id: 'p-admin', pedidos: 1, receita: 100 }];
  const metas = [{ profile_id: 'p-caio', meta_receita: 3000 }];
  const sem = mesaSemaforo({ leads, pend, lig, vendas, metas }, AGORA, cfg, HOJE);
  eq(sem.map(r => r.nome), ['Caio Teste', 'Zeca Teste', 'Luria Teste'], 'ordem: vermelhos (Caio por lead 30 min; Zeca por pedido 🔴) por nº de pendências, depois amarelo');
  eq(sem.map(r => r.cor), ['vermelho', 'vermelho', 'amarelo'], 'cores das linhas');
  const caio = sem[0];
  eq(caio.esperando.length, 2, 'Caio: 2 esperando');
  eq(caio.lig.lig_lead, 30, 'Caio: ligações para lead hoje');
  eq(caio.mediaLig, 20, 'média de ligações da equipe (30 e 10)');
  eq([caio.vendas.receita, caio.meta], [900, 3000], 'Caio: vendas e meta do mês');
  assert(!sem.some(r => r.profileId === 'p-admin'), 'vendas de quem não é consultor não cria linha');
  // §90: com a equipe de leads, só os administrados (por perfil; sem login, pelo nome da planilha)
  const semEq = mesaSemaforo({ leads: leads.concat([LD('b1', { consultor: 'Beltrano', profile_id: null })]), pend, lig, vendas, metas,
    equipe: [{ nome_planilha: 'Caio', profile_id: 'p-caio', monitorar: true }, { nome_planilha: 'Beltrano', profile_id: null, monitorar: true }, { nome_planilha: 'Zeca', profile_id: 'p-zeca', monitorar: false }] }, AGORA, cfg, HOJE);
  eq(semEq.map(r => r.nome).sort(), ['Beltrano', 'Caio Teste'], 'semáforo só com os consultores administrados');

  // §90: Biometria — funções puras
  const BIO = [
    { consultor: 'Mariana', numero_pedido: 'P1', cliente: 'Empresa A', etapa: 'BIOMETRIA (NEOCRM)', desde: iso('2026-10-01T10:00:00'), valor: 100, quantidade: 2, produtos: 'Plano X', telefone: '11999990001' },
    { consultor: 'Mariana', numero_pedido: 'P2', cliente: 'Empresa B', etapa: 'AGUARDANDO ASSINATURA (NEOCRM)', desde: iso('2026-10-05T08:00:00'), valor: 50, quantidade: 1, produtos: 'Plano Y', telefone: null, cnpj: '12345678000199' },
    { consultor: 'Caio', numero_pedido: 'P3', cliente: 'Empresa C', etapa: 'BIOMETRIA (NEOCRM)', desde: iso('2026-10-03T10:00:00'), valor: 70, quantidade: 1, produtos: 'Plano Z', telefone: '(11) 98888-0002', fonte_tel: 'lead_nome' },
  ];
  eq(mesaBioDias(iso('2026-10-01T10:00:00'), HOJE), 4, 'dias na etapa');
  eq(mesaBioDias(null, HOJE), null, 'sem data: null');
  eq(mesaBioConsultores(BIO), [{ nome: 'Caio', n: 1 }, { nome: 'Mariana', n: 2 }], '§94: pílulas = quem tem pedido parado');
  eq(mesaBioLinhas(BIO, 'Mariana', HOJE).map(b => b.numero_pedido), ['P1', 'P2'], 'filtro por consultor, mais antigo primeiro');
  eq(mesaBioLinhas(BIO, '', HOJE).map(b => b.numero_pedido), ['P1', 'P3', 'P2'], 'todos, mais antigo primeiro');
  // §95: filtro de data (dia em que entrou na etapa, SP) e ordem
  eq(mesaBioLinhas(BIO, '', HOJE, 'novas').map(b => b.numero_pedido), ['P2', 'P3', 'P1'], 'mais novas primeiro');
  eq(mesaBioNoPeriodo(BIO, '2026-10-02', '').map(b => b.numero_pedido), ['P2', 'P3'], 'de 02/10 em diante');
  eq(mesaBioNoPeriodo(BIO, '', '2026-10-03').map(b => b.numero_pedido), ['P1', 'P3'], 'até 03/10');
  eq(mesaBioNoPeriodo(BIO, '2026-10-03', '2026-10-03').map(b => b.numero_pedido), ['P3'], 'um dia só');
  eq(mesaBioNoPeriodo(BIO, '', '').length, 3, 'sem datas: todos');
  eq(mesaBioNoPeriodo([{ desde: null }], '2026-10-01', '').length, 0, 'sem data de entrada fica fora quando há filtro');
  // 04/12/2026: filtro e ordem por cadastro ou atualização do pedido (campo escolhido), além da entrada na etapa
  const BIOD = [
    Object.assign({}, BIO[0], { cadastro: iso('2026-09-20T10:00:00'), atualizacao: iso('2026-10-04T10:00:00') }),
    Object.assign({}, BIO[1], { cadastro: iso('2026-10-05T09:00:00'), atualizacao: iso('2026-10-05T09:30:00') }),
    Object.assign({}, BIO[2], { cadastro: iso('2026-10-02T09:00:00'), atualizacao: iso('2026-10-02T11:00:00') }),
  ];
  eq(mesaBioNoPeriodo(BIOD, '2026-10-02', '2026-10-03', 'cadastro').map(b => b.numero_pedido), ['P3'], 'filtra pela data de cadastro');
  eq(mesaBioNoPeriodo(BIOD, '2026-10-04', '', 'atualizacao').map(b => b.numero_pedido), ['P1', 'P2'], 'filtra pela data de atualização');
  eq(mesaBioNoPeriodo(BIOD, '2026-10-04', '', 'desde').map(b => b.numero_pedido), ['P2'], 'padrão segue a entrada na etapa');
  eq(mesaBioNoPeriodo(BIOD, '2026-10-01', '', 'cadastro').map(b => b.numero_pedido), ['P2', 'P3'], 'cadastro: P1 (20/09) fica fora');
  eq(mesaBioNoPeriodo(BIO, '2026-10-01', '', 'cadastro').length, 0, 'sem a data do campo escolhido fica fora do filtro');
  eq(mesaBioLinhas(BIOD, '', HOJE, 'antigas', 'cadastro').map(b => b.numero_pedido), ['P1', 'P3', 'P2'], 'ordena pelo cadastro: mais antigo primeiro');
  eq(mesaBioLinhas(BIOD, '', HOJE, 'novas', 'atualizacao').map(b => b.numero_pedido), ['P2', 'P1', 'P3'], 'ordena pela atualização: mais nova primeiro');
  // §91: radar de ligações
  const R = (extra) => mesaBioRadar(Object.assign({ telefone: '11999990001', dias: 3, lig_etapa: 0, lig_consultor: 0, lig_total: 0, ultima_lig: null }, extra));
  eq(R({ telefone: null }).nivel, 'semtel', 'sem celular: não dá para cruzar');
  assert(R({ telefone: null }).texto.includes('sem celular'), 'texto sem celular');
  eq(R({}).nivel, 'nenhuma', 'nenhuma ligação desde a etapa');
  assert(R({}).texto === 'Nenhuma ligação' && R({ lig_total: 2 }).sub.includes('2 antes da etapa'), 'nenhuma + as de antes');
  eq(R({ dias: 0 }).nivel, 'hoje', 'entrou hoje sem ligação: ainda não é alerta');
  const r3 = R({ lig_etapa: 3, lig_consultor: 3, lig_total: 5, ultima_lig: iso('2026-10-04T16:20:00') });
  eq([r3.nivel, r3.texto], ['ok', '3 ligações'], '3 ligações do consultor');
  assert(r3.sub.includes('última 04/10 16:20') && !r3.sub.includes('outra pessoa'), 'última ligação; todas do consultor');
  const r1 = R({ lig_etapa: 2, lig_consultor: 0, lig_total: 2, ultima_lig: iso('2026-10-04T16:20:00') });
  eq([r1.texto, r1.nivel], ['2 ligações', 'outro'], 'ligações só de outra pessoa');
  assert(r1.sub.includes('nenhuma do consultor'), 'avisa que o consultor não ligou');
  eq(R({ lig_etapa: 1, lig_consultor: 1, lig_total: 1 }).texto, '1 ligação', 'singular');
  // §94: quem ligou
  const rq = R({ lig_etapa: 4, lig_consultor: 3, lig_total: 4, ultima_lig: iso('2026-10-04T16:20:00'), lig_por: [{ quem: 'Caio', proprio: true, n: 3 }, { quem: 'Isabelly', proprio: false, n: 1 }] });
  eq(rq.nivel, 'ok', 'consultor ligou: verde');
  assert(rq.sub.includes('Caio 3 (consultor)') && rq.sub.includes('Isabelly 1') && rq.sub.includes('última 04/10 16:20'), 'diz quem ligou: ' + rq.sub);
  const ro2 = R({ lig_etapa: 2, lig_consultor: 0, lig_total: 2, lig_por: [{ quem: 'Isabelly', proprio: false, n: 2 }] });
  assert(ro2.nivel === 'outro' && ro2.sub.includes('só de outra pessoa: Isabelly 2'), 'só a supervisora ligou: ' + ro2.sub);
  eq(sem.find(r => r.nome === 'Zeca Teste').pedidos.map(p => p.ref), ['N1'], 'pedido com 1 dia útil não entra');
  const luria = sem.find(r => r.nome === 'Luria Teste');
  eq(luria.cor, 'amarelo', 'retorno atrasado de ontem (1 dia) = amarelo');
  const verdeSem = mesaSemaforo({ leads: [], pend: [{ profile_id: 'p-x', nome: 'Xis Teste', tipo: 'consultor' }], lig: [], vendas: [], metas: [] }, AGORA, cfg, HOJE);
  eq([verdeSem[0].cor, verdeSem[0].nPend], ['verde', 0], 'consultor sem pendência aparece verde');
  const semLogin = mesaSemaforo({ leads: [LD('s1', { consultor: 'Beltrano', profile_id: null, criado_em_lead: iso('2026-10-05T09:00:00') })], pend: [], lig: [], vendas: [], metas: [] }, AGORA, cfg, HOJE);
  assert(semLogin[0].semLogin && semLogin[0].nome === 'Beltrano', 'nome da planilha sem perfil vira linha "sem login"');
  const retVelho = mesaSemaforo({ leads: [], pend: [{ profile_id: 'p-y', nome: 'Ypsilon Teste', tipo: 'retorno_atrasado', desde: iso('2026-10-02T00:00:00') }], lig: [], vendas: [], metas: [] }, AGORA, cfg, HOJE);
  eq(retVelho[0].cor, 'vermelho', 'retorno atrasado há 2+ dias = vermelho');

  const txt = mesaTextoCobranca(caio);
  assert(txt.startsWith('Oi, Caio!') && txt.includes('2 leads esperando') && txt.includes('30 min'), 'texto de cobrança com o pior relógio (lead das 09:30): ' + txt);
  eq(mesaTextoCobranca(verdeSem[0]), '', 'linha verde não tem cobrança');

  const vc = mesaVelocidadeConversao([
    LD('a', { primeiro_clique: iso('2026-10-05T09:03:00'), categoria: 'convertido' }),
    LD('b', { primeiro_clique: iso('2026-10-05T09:03:00') }),
    LD('c', { categoria: 'perdido' }),
    LD('d', { aba: 'SETEMBRO', primeiro_clique: iso('2026-10-05T09:03:00') }),
  ], 'OUTUBRO', cfg);
  eq(vc.map(r => r.faixa), ['ate5', '5a15', '15a60', '1a4h', 'mais4h', 'sem'], 'todas as faixas, na ordem');
  eq([vc[0].leads, vc[0].vendas, vc[0].conversao], [2, 1, 0.5], 'faixa até 5: 2 leads, 1 venda, 50%');
  eq([vc[5].leads, vc[1].conversao], [1, null], 'sem contato registrado: 1; faixa vazia: conversão null');

  eq(mesaAtrasoPlanilhaMin(leads, AGORA), 6, 'atraso da planilha: mediana de primeira_sync_em - criado_em_lead');
  eq(mesaAtrasoPlanilhaMin([LD('z', { primeira_sync_em: null })], AGORA), null, 'sem primeira_sync_em: null');

  // ==== TASK 7: aba, carga, KPIs, fila, permissões ====
  const nowReal = Date.now;
  Date.now = () => AGORA;
  window.__rpcRespostas.mesa_leads_relogio = { data: leads, error: null };
  window.__rpcRespostas.mesa_pendencias = { data: pend.concat([{ profile_id: 'p-fora', nome: 'Fora Teste', tipo: 'consultor' }]), error: null };
  window.__rpcRespostas.mesa_ligacoes_hoje = { data: lig, error: null };
  window.__rpcRespostas.mesa_vendas_mes = { data: vendas, error: null };
  window.__rpcRespostas.mesa_biometria = { data: BIO, error: null };
  window.__tabelas.leads_equipe = [{ nome_planilha: 'Mariana', profile_id: 'p-mari', monitorar: true }, { nome_planilha: 'Caio', profile_id: 'p-caio', monitorar: true },
    { nome_planilha: 'Luria', profile_id: 'p-luria', monitorar: true }, { nome_planilha: 'Zeca', profile_id: 'p-zeca', monitorar: true },
    { nome_planilha: 'Fora', profile_id: 'p-fora', monitorar: false }];
  window.__tabelas.metas_consultor = [{ profile_id: 'p-caio', mes: '2026-10-01', meta_receita: 3000 }];
  // 08/10/2026 (§76): o padrão virou 11h–21h; estes cenários foram escritos para o expediente antigo (08h–18h)
  window.__tabelas.config = [{ chave: 'velocidade_lead', valor: '{"seg_sex":["08:00","18:00"],"sabado":["08:00","12:00"]}' }];

  // consultor: sem botão, painel vazio, nenhuma RPC da Mesa
  currentUser = { id: 'c1', nome: 'Consultor Teste', username: 'cons', role: 'consultor' };
  mesaAplicarPermissao();
  assert(!kbAbasVisiveis().includes('mesa'), '§185: consultor não vê a sub-aba Mesa em Meus leads');
  window.__rpcCalls.length = 0;
  await loadMesa(true);
  assert(!window.__rpcCalls.some(c => /^mesa_/.test(c.nome)), 'consultor não dispara RPC da Mesa');
  assert(document.getElementById('mesaSemaforoTbody').innerHTML === '', 'painel vazio para o consultor');

  // supervisor (troca de login sem recarregar): botão aparece e a carga funciona
  currentUser = { id: 's1', nome: 'Supervisor Teste', username: 'sup', role: 'supervisor' };
  mesaAplicarPermissao();
  assert(kbAbasVisiveis().includes('mesa'), '§185: supervisor vê a sub-aba Mesa em Meus leads');
  assert(!document.querySelector('#tabsNav button[data-tab="mesa"]'), '§185: a Mesa saiu do menu lateral');
  document.querySelector('#tabsNav button[data-tab="meusleads"]').click();
  kbTrocarAba('mesa');
  await espera(60);
  assert(mesaVisivel() && document.getElementById('panel-mesa').style.display === '', 'sub-aba abre a Mesa dentro de Meus leads');
  const cDesde = window.__rpcCalls.find(c => c.nome === 'mesa_leads_relogio');
  eq(cDesde && cDesde.args.p_desde, '2026-09-01T00:00:00-03:00', 'busca desde o 1º dia do mês anterior (SP)');
  eq((window.__rpcCalls.find(c => c.nome === 'mesa_pendencias') || {}).args, { p_ref: HOJE }, 'pendências de hoje (SP)');
  eq((window.__rpcCalls.find(c => c.nome === 'mesa_vendas_mes') || {}).args, { p_mes: '2026-10-01' }, 'vendas do mês');
  const kTxt = document.getElementById('mesaKpis').textContent;
  assert(kTxt.includes('Leads novos hoje') && kTxt.includes('5'), 'KPI de leads novos');
  assert(kTxt.includes('33,3%'), 'KPI no prazo 7 d');
  assert(kTxt.includes('22 min'), 'KPI mediana');
  assert(!document.getElementById('mesaFila') && !document.getElementById('panel-mesa').textContent.includes('Atender agora — equipe'), '§90: card "Atender agora — equipe" removido');
  eq([...document.querySelectorAll('#mesaSemaforoTbody .mesaNome')].map(e => e.textContent).sort(), ['Caio Teste', 'Luria Teste', 'Zeca Teste'], '§90: semáforo sem o "Fora Teste" (fora da equipe de leads)');
  // §90: sub-aba Biometria
  assert(document.getElementById('mesaSubBio').style.display === 'none', 'Biometria começa escondida');
  document.querySelector('[data-mesa-sub="bio"]').click();
  assert(document.getElementById('mesaSubBio').style.display === '' && document.getElementById('mesaSubEquipe').style.display === 'none', 'pílula Biometria troca a tela');
  eq([...document.querySelectorAll('#mesaBioPills [data-mesa-bio]')].map(b => b.textContent), ['Todos (3)', 'Caio (1)', 'Mariana (2)'], '§94: pílulas de quem tem pedido parado');
  document.querySelector('[data-mesa-bio="Mariana"]').click();
  const bioTr = [...document.querySelectorAll('#mesaBioTbody tr')];
  eq(bioTr.map(tr => tr.children[0].firstChild.textContent.trim()), ['Empresa A', 'Empresa B'], 'só os pedidos da Mariana');
  assert(bioTr[0].textContent.includes('Biometria') && bioTr[1].textContent.includes('Aguardando assinatura'), 'mostra as duas etapas');
  assert(bioTr[0].querySelector('a[href^="https://wa.me/5511999990001?text="]') && bioTr[0].querySelector('[data-copiar="11999990001"]'), 'celular com copiar e WhatsApp');
  assert(decodeURIComponent(bioTr[0].querySelector('a[href^="https://wa.me/"]').href).includes('biometria facial'), 'mensagem de biometria');
  assert(bioTr[1].textContent.includes('sem celular em nenhuma base'), 'sem celular: avisa e pede para digitar');
  assert(!bioTr[0].textContent.includes('achado na planilha'), '§92: achado pelo CNPJ não mostra aviso de origem');
  assert(bioTr[0].querySelector('.mesaBioRadar') && bioTr[0].textContent.includes('Nenhuma ligação'), '§91: radar na mesma linha');
  assert(document.getElementById('mesaBioResumo').textContent.includes('1 sem nenhuma ligação'), '§91: resumo conta os sem ligação');
  assert(bioTr[0].children[2].classList.contains('mlAtraso') && bioTr[0].children[2].textContent.trim().startsWith('4 d'), '4 dias na etapa em destaque');
  assert(document.getElementById('mesaBioResumo').textContent.includes('2 pedidos') && document.getElementById('mesaBioResumo').textContent.includes('1 com celular'), 'resumo');
  document.querySelector('[data-mesa-bio="Caio"]').click();
  assert(document.getElementById('mesaBioTbody').textContent.includes('achado na planilha pelo nome'), '§92: celular achado pelo nome avisa a origem');
  assert(!document.querySelector('[data-mesa-bio="Luria"]'), '§94: quem não tem pedido parado não vira pílula');
  // §95: filtro de data na tela
  document.querySelector('[data-mesa-bio=""]').click();
  const deInp = document.getElementById('mesaBioDe');
  deInp.value = '2026-10-02'; deInp.dispatchEvent(new window.Event('change', { bubbles: true }));
  eq([...document.querySelectorAll('#mesaBioTbody tr')].length, 2, 'filtro "de" esconde o pedido de 01/10');
  assert(document.querySelector('[data-mesa-bio=""]').textContent === 'Todos (2)', 'pílulas contam só o período');
  const ordSel = document.getElementById('mesaBioOrdem');
  ordSel.value = 'novas'; ordSel.dispatchEvent(new window.Event('change', { bubbles: true }));
  eq([...document.querySelectorAll('#mesaBioTbody tr')].map(tr => tr.children[0].firstChild.textContent.trim()), ['Empresa B', 'Empresa C'], 'mais novas primeiro na tela');
  assert(document.getElementById('mesaBioResumo').textContent.includes('mais novo primeiro'), 'resumo diz a ordem');
  document.getElementById('btnMesaBioLimpar').click();
  assert(deInp.value === '' && ordSel.value === 'antigas' && document.querySelectorAll('#mesaBioTbody tr').length === 3, 'limpar volta tudo');
  // §95: celular digitado na própria linha
  document.querySelector('[data-mesa-bio="Mariana"]').click();
  const inpSem = document.querySelector('#mesaBioTbody input[data-mesa-bio-tel="12345678000199"]');
  assert(inpSem && inpSem.closest('[data-mesa-bio-form]').style.display !== 'none', 'sem celular: campo para digitar já aparece');
  const inpCom = document.querySelector('#mesaBioTbody [data-mesa-bio-corrigir]');
  assert(inpCom, 'com celular: botão "corrigir"');
  window.__rpcCalls.length = 0;
  inpSem.value = '123';
  document.querySelector('[data-mesa-bio-salvar="12345678000199"]').click();
  await espera(30);
  assert(!window.__rpcCalls.some(c => c.nome === 'mesa_bio_salvar_telefone'), 'número inválido não salva');
  window.__rpcRespostas.mesa_bio_salvar_telefone = { data: null, error: null };
  inpSem.value = '(11) 98888-7777';
  document.querySelector('[data-mesa-bio-salvar="12345678000199"]').click();
  await espera(60);
  eq((window.__rpcCalls.find(c => c.nome === 'mesa_bio_salvar_telefone') || {}).args, { p_cnpj: '12345678000199', p_telefone: '11988887777' }, 'salva só os dígitos, pelo CNPJ');
  assert(window.__rpcCalls.some(c => c.nome === 'mesa_biometria'), 'depois de salvar, recarrega a Biometria');
  // §95: origem "discador" e "digitado"
  eq(MESA_BIO_FONTE.discador.includes('discador') && MESA_BIO_FONTE.digitado.includes('digitado'), true, 'rótulos das fontes novas');
  window.__xlsx = window.__xlsx || [];
  document.querySelector('[data-mesa-bio="Mariana"]').click();
  document.querySelector('[data-mesa-sub="equipe"]').click();
  assert(document.getElementById('mesaSubEquipe').style.display === '', 'volta para Equipe');
  assert(document.getElementById('mesaAtraso').textContent.includes('6 min'), 'atraso da planilha');
  assert(!/NaN|undefined/.test(document.getElementById('panel-mesa').textContent), 'nada de NaN/undefined');

  // um bloco que falha não derruba os outros
  window.__rpcRespostas.mesa_pendencias = { data: null, error: { message: 'x' } };
  await loadMesa(true);
  assert(document.getElementById('mesaSemaforoTbody').textContent.includes('Não foi possível carregar'), 'semáforo avisa a falha');
  assert(document.getElementById('mesaKpis').textContent.includes('Leads novos hoje'), 'KPIs continuam aparecendo');
  window.__rpcRespostas.mesa_biometria = { data: null, error: { message: 'x' } };
  await loadMesa(true);
  assert(document.getElementById('mesaBioTbody').textContent.includes('Não foi possível carregar') && document.getElementById('mesaSemaforoTbody').querySelectorAll('tr').length > 0, 'falha da Biometria é isolada');
  window.__rpcRespostas.mesa_biometria = { data: BIO, error: null };
  window.__rpcRespostas.mesa_pendencias = { data: pend, error: null };

  // reset ao trocar para consultor
  currentUser = { id: 'c1', nome: 'Consultor Teste', username: 'cons', role: 'consultor' };
  mesaAplicarPermissao();
  assert(document.getElementById('mesaBioTbody').innerHTML === '' && document.getElementById('mesaKpis').innerHTML === '', 'troca para consultor limpa a Mesa (inclusive a Biometria)');
  currentUser = { id: 's1', nome: 'Supervisor Teste', username: 'sup', role: 'supervisor' };
  mesaAplicarPermissao();
  Date.now = nowReal;

  // ==== TASK 8: semáforo, expandir, cobrar, Excel, velocidade × conversão ====
  Date.now = () => AGORA;
  window.__abertos = [];
  window.open = (u) => { window.__abertos.push(u); return null; };
  window.__copiados = [];
  Object.defineProperty(window.navigator, 'clipboard', { value: { writeText: (t) => { window.__copiados.push(t); return Promise.resolve(); } }, configurable: true });
  window.__xlsx = [];
  window.XLSX.writeFile = (wb, nome) => window.__xlsx.push({ wb, nome });
  await loadMesa(true);
  const trs = [...document.querySelectorAll('#mesaSemaforoTbody tr[data-mesa-linha]')];
  eq(trs.map(t => t.querySelector('.mesaNome').textContent.trim()), ['Caio Teste', 'Zeca Teste', 'Luria Teste'], 'linhas na ordem do semáforo');
  assert(trs[0].textContent.includes('2') && trs[0].textContent.includes('30 min'), 'Caio: 2 esperando e o pior relógio (30 min)');
  assert(trs[0].textContent.includes('30') && trs[0].textContent.includes('média 20'), 'Caio: ligações hoje x média');
  assert(trs[0].textContent.includes('R$') && trs[0].textContent.includes('30,0%'), 'Caio: vendas x meta (900/3000 = 30%)');
  assert(trs[2].textContent.includes('sem meta'), 'Luria: sem meta');
  assert(document.querySelector('#mesaSemaforoTbody tr[data-mesa-linha] .retornoBadge.atrasado'), 'linha vermelha com selo atrasado');
  const zecaPedidoNivel = trs[1].querySelector('.ppNivel.maximo');
  assert(zecaPedidoNivel && zecaPedidoNivel.textContent.includes('MÁXIMO'), 'Zeca: pedido em risco com a cor do nível (ppNivel.maximo)');

  // expandir
  trs[1].click();
  await espera(20);
  const det = document.querySelector('#mesaSemaforoTbody tr.mesaDetalhe');
  assert(det && det.textContent.includes('Cliente Teste') && det.textContent.includes('MÁXIMO'), 'expandir mostra o pedido e o nível');
  // a tabela é redesenhada a cada clique: buscar a linha de novo (a referência antiga ficou fora do DOM)
  document.querySelector('#mesaSemaforoTbody tr[data-mesa-linha="p:p-zeca"]').click();
  await espera(20);
  assert(!document.querySelector('#mesaSemaforoTbody tr.mesaDetalhe'), 'clicar de novo recolhe');

  // cobrar
  document.querySelector('#mesaSemaforoTbody [data-mesa-cobrar="p:p-caio"]').click();
  await espera(20);
  assert(window.__copiados[0] && window.__copiados[0].startsWith('Oi, Caio!'), 'cobrar copia o texto');
  assert(window.__abertos[0] && window.__abertos[0].startsWith('https://wa.me/?text=Oi%2C%20Caio'), 'cobrar abre wa.me sem número');
  assert(!document.querySelector('#mesaSemaforoTbody [data-mesa-cobrar]:not([data-mesa-cobrar^="p:"])'), 'só linhas com chave válida têm Cobrar');

  // Excel
  document.getElementById('btnMesaExportar').click();
  await espera(20);
  const x = window.__xlsx.pop();
  assert(x && x.nome === 'MesaSupervisor_' + HOJE + '.xlsx', 'nome do Excel');
  eq(x.wb.SheetNames, ['Semáforo', 'Itens'], 'abas do Excel');

  // velocidade × conversão: pílulas por mês e tabela
  const pills = [...document.querySelectorAll('#mesaVelPills [data-mesa-aba]')].map(b => b.dataset.mesaAba);
  assert(pills.length >= 1 && pills[0] === 'OUTUBRO', 'pílulas por mês (mais recente primeiro)');
  assert(document.getElementById('mesaVelTabela').textContent.includes('até 5 min') && document.getElementById('mesaVelTabela').textContent.includes('sem contato registrado'), 'tabela com as faixas');
  Date.now = nowReal;

  // ==== §72: Retornos e objeções ====
  const ro = { consultores: [{ profile_id: 'p-caio', nome: 'Caio Teste', hoje: 3, atrasados: 2, feitos7: 4, total7: 5 }, { profile_id: 'p-zeca', nome: 'Zeca Teste', hoje: 0, atrasados: 0, feitos7: 0, total7: 0 }],
               objecoes: [{ objecao: 'caro', usos: 7, uteis: 5 }, { objecao: 'livre', usos: 2, uteis: 0 }] };
  const h = mesaRetObjHtml(ro);
  assert(h.tabela.includes('Caio Teste') && h.tabela.includes('80,0%') && h.tabela.includes('retornoBadge atrasado'), 'tabela: % no dia e atrasados em destaque');
  assert(h.tabela.includes('—'), 'sem retornos na semana: traço');
  assert(h.top.includes('caro') && h.top.includes('7') && h.top.includes('5 útil') && h.top.includes('Pergunta livre'), 'top objeções');
  Date.now = () => AGORA;
  window.__rpcRespostas.mesa_retornos_objecoes = { data: ro, error: null };
  await loadMesa(true); await espera(40);
  eq((window.__rpcCalls.find(c => c.nome === 'mesa_retornos_objecoes') || {}).args, { p_ref: HOJE }, 'RPC com a data de hoje');
  assert(document.getElementById('mesaRetObj').textContent.includes('Caio Teste'), 'bloco renderizado');
  window.__rpcRespostas.mesa_retornos_objecoes = { data: null, error: { message: 'x' } };
  await loadMesa(true); await espera(40);
  assert(document.getElementById('mesaRetObj').textContent.includes('Não foi possível carregar'), 'falha isolada');
  assert(document.getElementById('mesaKpis').textContent.includes('Leads novos hoje'), 'resto da Mesa continua');
  Date.now = nowReal;

  // ==== mais testes entram aqui ====

  console.log('--- RESULTADO:', ok, 'passaram,', fail, 'falharam ---');
  process.exit(fail > 0 ? 1 : 0);
}catch(err){
  console.error('FALHA:', err && err.stack ? err.stack : err);
  process.exit(1);
}
})();
`;
window.eval(jsCode + testScript);
