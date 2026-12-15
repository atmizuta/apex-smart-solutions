// Testa a aba "E-mails" da Renovação — disparo em fila (REGRAS_NEGOCIO.md §205). DADOS FICTÍCIOS.
// Mesma técnica dos outros testes: decodifica o <script> real de _template.html, mocka o Supabase e roda num jsdom.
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
window.__invokes = [];
window.__alertas = [];
function builder(){
  const b = { select: () => b, in: () => b, is: () => b, order: () => b, limit: () => b, range: () => b, gte: () => b, lte: () => b, eq: () => b,
    maybeSingle: async () => ({ data: null, error: null }), then: (resolve) => resolve({ data: [], error: null }) };
  return b;
}
window.supabase = { createClient: comRange(() => ({
  auth: { getSession: async () => ({ data: { session: null } }), onAuthStateChange: () => {}, signInWithPassword: async () => ({ data: {}, error: null }), signOut: async () => ({}) },
  from: () => builder(),
  functions: { invoke: async (n, o) => { window.__invokes.push([n, o]); return window.__invokeResp || { data: { resultados: [{ email: 'x', ok: true }] }, error: null }; } },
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
window.fetch = async () => ({ json: async () => ({}) });
window.process = process;

const testScript = `
(async () => {
try{
  let ok = 0, fail = 0;
  function assert(cond, msg){ if(cond){ ok++; } else { fail++; console.log('FALHOU:', msg); } }
  const espera = ms => new Promise(r => setTimeout(r, ms));
  const L = (o) => Object.assign({ carteira_id: 1, cnpj_digits: '11222333000181', razao_social: 'Empresa Um', nome_adm: 'Ana', cidade: 'Campinas', linhas_voz: 3, apto: 'APTO', fixa_viavel: true, tem_fixa: false, email: 'a@empresaum.com.br', alerta: null, liberacao: null, optout: false, recebido_30d: false, na_fila: false }, o);
  const lista = [
    L({}),
    L({ carteira_id: 2, razao_social: 'Empresa Dois', email: 'contabilidade@dois.com', alerta: 'setor' }),
    L({ carteira_id: 3, razao_social: 'Empresa Tres', email: 'x@gmial.com', alerta: 'dominio' }),
    L({ carteira_id: 4, razao_social: 'Empresa Quatro', email: null, alerta: 'sem_email' }),
    L({ carteira_id: 5, razao_social: 'Empresa Cinco', email: 'cinco@c.com', liberacao: 'liberado', linhas_voz: 8, apto: 'NÃO APTO', fixa_viavel: false, tem_fixa: true, cidade: 'Jundiaí' }),
    L({ carteira_id: 6, razao_social: 'Empresa Seis', email: 'seis@c.com', liberacao: 'liberado', recebido_30d: true }),
    L({ carteira_id: 7, razao_social: 'Empresa Sete', email: 'sete@c.com', liberacao: 'bloqueado' }),
    L({ carteira_id: 8, razao_social: 'Empresa Oito', email: 'oito@c.com', optout: true }),
    L({ carteira_id: 9, razao_social: 'Empresa Nove', email: 'nove', alerta: 'formato' }),
    L({ carteira_id: 10, razao_social: 'Empresa Dez', email: 'dez@c.com', liberacao: 'liberado', linhas_voz: 12, apto: 'NÃO APTO', fixa_viavel: false }),
  ];
  window.__rpcRespostas.email_carteira_lista = { data: lista, error: null };
  window.__rpcRespostas.email_resumo = { data: [{ campanha_id: 5, tipo: 'renovacao', assunto: 'x', status: 'ativa', motivo_pausa: null, criado_em: '2026-12-10T12:00:00Z', total: 10, pendente: 6, enviado: 4, erro: 0, cancelado: 0, enviados_hoje: 4 }], error: null };
  window.__rpcRespostas.email_liberar = { data: 1, error: null };
  window.__rpcRespostas.email_criar_campanha = { data: { campanha_id: 9, enfileirados: 2, selecionados: 2 }, error: null };
  window.__rpcRespostas.email_campanha_acao = { data: null, error: null };
  currentUser = { id: 'u1', role: 'consultor', operacao: 'apex', equipe: null, nome: 'Cons A' };
  emailConfigAtual = { email: 'cons@apex.com.br', nome_exibicao: 'Fabiana', telefone: '(19) 99999-0000', ativo: true };
  emailConfigCarregada = true;

  // situações
  const sit = id => emSituacao(lista.find(r => r.carteira_id === id));
  assert(sit(1) === 'revisar' && sit(2) === 'revisar' && sit(3) === 'revisar', 'sem decisão = a revisar (inclusive com alerta)');
  assert(sit(4) === 'sem_email' && sit(9) === 'invalido', 'sem e-mail / formato inválido');
  assert(sit(5) === 'liberado' && sit(6) === 'recebido' && sit(7) === 'bloqueado' && sit(8) === 'descadastrado', 'liberado, recebido <30d, bloqueado, descadastrado');

  // modelos (§214): assunto pessoal por cliente, sem marca no assunto, sem lista com • e sem jargão de oferta
  assert(EM_MODELOS.renovacao.assunto === 'Renovação do contrato - {{cliente}}', 'assunto renovação');
  assert(EM_MODELOS.banda_larga.assunto === 'Internet fixa - {{cliente}}', 'assunto banda larga');
  assert(EM_MODELOS.incremento.assunto === 'Linhas e serviços - {{cliente}}', 'assunto incremento');
  assert(Object.values(EM_MODELOS).every(m => !/claro/i.test(m.assunto)), 'nenhum assunto cita a marca');
  assert(Object.values(EM_MODELOS).every(m => !/•|sem compromisso|condições especiais|turbin|oportunidade/i.test(m.corpo)), 'sem lista com • e sem jargão de oferta');
  assert(Object.values(EM_MODELOS).every(m => !/https?:|<[a-z]/i.test(m.corpo)), 'sem link nem HTML');
  const inc = EM_MODELOS.incremento.corpo;
  assert(['PABX em nuvem', 'Microsoft 365'].every(p => inc.includes(p)), 'incremento cita PABX em nuvem e soluções digitais');
  assert(Object.values(EM_MODELOS).every(m => m.corpo.includes('{{cliente}}') && m.corpo.includes('{{consultor}}') && m.corpo.includes('{{telefone}}')), 'modelos usam as 3 variáveis');
  // nome da empresa (mesmas regras de processar-fila-email/texto.ts)
  assert(emNomeEmpresa('PADARIA BOM PAO LTDA - ME') === 'Padaria Bom Pao', 'tira LTDA - ME e deixa só a inicial maiúscula');
  assert(emNomeEmpresa('12.345.678 JOAO DA SILVA') === 'Joao da Silva', 'tira o CNPJ do começo (MEI)');
  assert(emNomeEmpresa('XYZ COMERCIO E SERVICOS LTDA') === 'XYZ Comercio e Servicos', 'mantém sigla');
  assert(emNomeEmpresa('Padaria Bom Pão') === 'Padaria Bom Pão' && emNomeEmpresa('') === 'sua empresa', 'mantém o escrito à mão; vazio = sua empresa');
  // sem telefone, some a frase que o cita
  const cfgTel = emailConfigAtual; emailConfigAtual = Object.assign({}, cfgTel, { telefone: '' });
  const semTel = emTextoFinal(EM_MODELOS.renovacao.corpo, { razao_social: 'X' });
  assert(!semTel.includes('me chame') && !semTel.includes('{{') && semTel.includes('Qual o melhor horário'), 'sem telefone some só a frase do telefone: ' + semTel);
  emailConfigAtual = cfgTel;

  // abre a aba e carrega
  rnEstado.aba = 'email'; rnMostrarAba('email'); emRender(); await espera(40);
  const box = document.getElementById('rnEmail');
  assert(!document.getElementById('rnEmail').hidden, 'aba E-mails visível');
  assert(!!document.querySelector('#rnAbas [data-rn-aba="email"]'), 'botão da aba existe');
  assert(window.__rpcCalls.some(c => c.nome === 'email_carteira_lista') && window.__rpcCalls.some(c => c.nome === 'email_resumo'), 'carrega lista e resumo');
  const k = box.querySelector('.rnKpis').textContent;
  assert(k.includes('4/100') && k.includes('Enviados hoje'), 'KPI enviados hoje 4/100: ' + k);
  assert(box.textContent.includes('Revisar e-mails (3)'), 'botão revisar mostra 3: ' + box.querySelector('[data-em-revisar]').textContent);
  assert(box.textContent.includes('Empresa Um') && !box.textContent.includes('Empresa Cinco'), 'filtro padrão = a revisar');
  assert(box.textContent.includes('contabilidade@dois.com') && box.textContent.includes('Parece e-mail de setor'), 'alerta de setor aparece');
  assert(box.textContent.includes('Campanhas') && box.textContent.includes('4 de 10'), 'campanhas com progresso');

  // liberar na linha
  box.querySelector('[data-em-lib="a@empresaum.com.br"]').click(); await espera(20);
  let c = window.__rpcCalls.filter(x => x.nome === 'email_liberar').pop();
  assert(c && c.args.p_status === 'liberado' && c.args.p_emails[0] === 'a@empresaum.com.br', 'liberar chama a RPC');
  assert(sit(1) === 'liberado', 'situação local atualizada');

  // erro ao salvar reverte
  window.__rpcRespostas.email_liberar = { data: null, error: { message: 'falhou' } };
  await emDecidir(['x@gmial.com'], 'liberado');
  assert(sit(3) === 'revisar', 'erro na RPC reverte');
  window.__rpcRespostas.email_liberar = { data: 1, error: null };

  // modo revisão
  emAbrirRevisao();
  assert(document.getElementById('emOvRev').classList.contains('active'), 'modal de revisão abre');
  assert(emEstado.rev.itens.length === 2 && document.querySelector('#emOvRev .mBody').textContent.includes('1 de 2'), 'revisão com os 2 restantes');
  assert(document.querySelector('#emOvRev .mBody').textContent.includes('contabilidade@dois.com') && document.querySelector('#emOvRev .mBody').textContent.includes('setor'), 'mostra o alerta na revisão');
  document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowLeft' })); await espera(20);
  assert(sit(2) === 'bloqueado', '← bloqueia');
  document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowDown' })); await espera(20);
  assert(sit(3) === 'revisar' && document.querySelector('#emOvRev .mBody').textContent.includes('Revisão concluída'), '↓ pula e conclui');
  emRevFechar(); await espera(200);

  // seleção e campanha
  emEstado.filtro = 'liberados'; emRender();
  assert(box.querySelectorAll('[data-em-sel]').length === 3, 'só liberados (sem <30d) têm caixa de seleção: ' + box.querySelectorAll('[data-em-sel]').length);
  box.querySelector('[data-em-todos]').click();
  assert(emEstado.sel.size === 3, 'marcar todos os liberados');
  box.querySelector('[data-em-campanha]').click();
  assert(document.getElementById('emOvCamp').classList.contains('active') && emEstado.camp.ids.length === 3, 'campanha abre com 3 destinatários');
  const ov = document.getElementById('emOvCamp');
  assert(ov.querySelector('#emCAssunto').value === 'Renovação do contrato - {{cliente}}', 'assunto padrão');
  assert(ov.querySelector('#emCPrev').textContent.includes(EM_RODAPE), 'prévia mostra a frase de descadastro');
  assert(ov.querySelector('#emCPrev').textContent.includes('Fabiana') && ov.querySelector('#emCPrev').textContent.includes('(19) 99999-0000') && ov.querySelector('#emCPrev').textContent.includes('Empresa Um') && !ov.querySelector('#emCPrev').textContent.includes('{{'), 'prévia resolve as variáveis');
  const sel = ov.querySelector('#emCTipo'); sel.value = 'banda_larga'; sel.dispatchEvent(new window.Event('change', { bubbles: true }));
  assert(ov.querySelector('#emCAssunto').value === 'Internet fixa - {{cliente}}', 'troca de modelo troca o assunto');
  const ta = ov.querySelector('#emCCorpo'); ta.value = 'Oi {{cliente}}!'; ta.dispatchEvent(new window.Event('input', { bubbles: true }));
  assert(ov.querySelector('#emCPrev').textContent.includes('Oi Empresa Um!'), 'prévia acompanha a edição');

  // teste
  ov.querySelector('[data-em-teste]').click(); await espera(30);
  const inv = window.__invokes.pop();
  assert(inv && inv[0] === 'send-email-lote' && inv[1].body.destinatarios[0].email === 'cons@apex.com.br' && inv[1].body.assunto.startsWith('[TESTE] '), 'teste vai para o e-mail do próprio consultor');
  assert(!inv[1].body.corpoHtml && inv[1].body.textoPuro === 'Oi Empresa Um!' + String.fromCharCode(10, 10) + EM_RODAPE, 'teste vai em texto puro, igual ao envio real: ' + JSON.stringify(inv[1].body.textoPuro));
  assert(window.__alertas.some(a => a.includes('Teste enviado')), 'aviso de teste enviado');

  // enfileirar
  ov.querySelector('[data-em-enfileirar]').click(); await espera(30);
  c = window.__rpcCalls.filter(x => x.nome === 'email_criar_campanha').pop();
  assert(c && c.args.p_tipo === 'banda_larga' && c.args.p_carteira_ids.length === 3 && c.args.p_corpo === 'Oi {{cliente}}!', 'cria campanha com os argumentos');
  assert(window.__alertas.some(a => a.includes('2 e-mail(s) na fila')), 'aviso com quantos entraram');
  assert(emEstado.sel.size === 0, 'seleção limpa');

  // pausar / cancelar
  emEstado.lista = lista; emRender();
  box.querySelector('[data-em-acao="pausar"]').click(); await espera(20);
  c = window.__rpcCalls.filter(x => x.nome === 'email_campanha_acao').pop();
  assert(c && c.args.p_id === 5 && c.args.p_acao === 'pausar', 'pausar campanha');
  box.querySelector('[data-em-acao="cancelar"]').click(); await espera(20);
  c = window.__rpcCalls.filter(x => x.nome === 'email_campanha_acao').pop();
  assert(c.args.p_acao === 'cancelar', 'cancelar campanha');


  // filtros da carteira
  emEstado.lista = lista; emEstado.consultor = null; emEstado.sel.clear(); emEstado.filtro = 'todos'; emRender();
  const fx = (id, v) => { const s = document.getElementById(id); s.value = v; s.dispatchEvent(new window.Event('change', { bubbles: true })); };
  assert(['emFxLinhas', 'emFxApto', 'emFxBl', 'emFxCidade'].every(i => !!document.getElementById(i)), 'filtros de linhas, apto, banda larga e cidade existem');
  fx('emFxLinhas', '1-5'); assert(emFiltrada().length === 8 && emFiltrada().every(r => r.linhas_voz >= 1 && r.linhas_voz <= 5), 'filtro 1 a 5 linhas: ' + emFiltrada().length);
  fx('emFxLinhas', '6-10'); assert(emFiltrada().length === 1 && emFiltrada()[0].carteira_id === 5, 'filtro 6 a 10 linhas');
  fx('emFxLinhas', '11+'); assert(emFiltrada().length === 1 && emFiltrada()[0].carteira_id === 10, 'filtro 11 ou mais');
  fx('emFxLinhas', ''); fx('emFxApto', 'NÃO APTO'); assert(emFiltrada().length === 2, 'filtro apto: ' + emFiltrada().length);
  fx('emFxApto', 'APTO'); assert(emFiltrada().length === 8, 'filtro APTO exato');
  fx('emFxApto', ''); fx('emFxBl', 'viavel_sem'); assert(emFiltrada().length === 8 && emFiltrada().every(r => r.fixa_viavel && !r.tem_fixa), 'banda larga viável e sem fixa');
  fx('emFxBl', 'tem'); assert(emFiltrada().length === 1, 'já tem fixa');
  fx('emFxBl', 'inviavel'); assert(emFiltrada().length === 2, 'sem viabilidade');
  fx('emFxBl', ''); fx('emFxCidade', 'Jundiaí'); assert(emFiltrada().length === 1 && emFiltrada()[0].carteira_id === 5, 'filtro de cidade');
  fx('emFxCidade', ''); fx('emFxApto', 'NÃO APTO');
  assert(!!box.querySelector('[data-em-limpar]') && box.textContent.includes('2 cliente(s) nos filtros atuais'), 'contador e botão limpar');
  box.querySelector('[data-em-campanha]').click();
  assert(emEstado.camp.ids.length === 2 && emEstado.camp.origem === 'liberados dentro dos filtros atuais', 'campanha sem seleção usa os liberados dos filtros: ' + emEstado.camp.ids.length);
  const ovf = document.getElementById('emOvCamp');
  assert(!!ovf.querySelector('#emCFds') && !ovf.querySelector('#emCFds').checked && ovf.textContent.includes('de segunda a sexta'), 'fim de semana vem desmarcado');
  const ck = ovf.querySelector('#emCFds'); ck.checked = true; ck.dispatchEvent(new window.Event('change', { bubbles: true }));
  assert(emEstado.camp.fds === true && ovf.textContent.includes('todos os dias'), 'marcar fim de semana');
  ovf.querySelector('[data-em-enfileirar]').click(); await espera(30);
  c = window.__rpcCalls.filter(x => x.nome === 'email_criar_campanha').pop();
  assert(c.args.p_fim_de_semana === true && c.args.p_carteira_ids.length === 2, 'RPC recebe o fim de semana e os ids filtrados');
  emEstado.lista = lista; emEstado.fx = { linhas: '', apto: '', bl: '', cidade: '' }; emRender();
  box.querySelector('[data-em-limpar]') && assert(false, 'sem filtro não mostra limpar');

  // enviar agora (urgente) e alertas de volume
  emEstado.lista = lista; emEstado.consultor = null; emEstado.sel.clear(); emEstado.filtro = 'liberados'; emEstado.fx = { linhas: '', apto: '', bl: '', cidade: '' }; emRender();
  const btAgora = box.querySelector('[data-em-agora]');
  assert(!!btAgora, 'linha liberada tem botão Enviar agora');
  btAgora.click();
  const ovu = document.getElementById('emOvCamp');
  assert(emEstado.camp.urgente === true && emEstado.camp.ids.length === 1 && ovu.querySelector('#emCUrg').checked, 'Enviar agora abre a campanha urgente com 1 cliente');
  assert(ovu.textContent.includes('dentro do ritmo seguro') && ovu.textContent.includes('Envio imediato, a qualquer hora') && !ovu.querySelector('#emCFds'), 'urgente com 1: ritmo seguro, sem opção de fim de semana');
  assert(emAlertasVolume(30, true).some(a => a[0] === 'medio'), '30 e-mails no modo urgente: aviso (acima de 20/h)');
  assert(emAlertasVolume(60, true).some(a => a[0] === 'forte' && a[1].includes('Prefira a fila normal')), '60 no urgente: atenção forte');
  assert(emAlertasVolume(10, true).every(a => a[0] === 'ok'), '10 no urgente: ok');
  assert(emAlertasVolume(10, false).length === 0, 'fila normal com volume pequeno: sem alerta');
  assert(emAlertasVolume(5, true).length === 1, 'sem estourar o limite diário: 1 mensagem');
  emEstado.resumo[0].enviados_hoje = 98; assert(emAlertasVolume(5, true).some(a => a[0] === 'forte' && a[1].includes('limite diário')), 'passa de 100 no dia: atenção');
  emEstado.resumo[0].enviados_hoje = 4;
  window.__rpcCalls.length = 0; window.__invokes.length = 0;
  ovu.querySelector('[data-em-enfileirar]').click(); await espera(30);
  c = window.__rpcCalls.filter(x => x.nome === 'email_criar_campanha').pop();
  assert(c.args.p_urgente === true && c.args.p_fim_de_semana === false && c.args.p_carteira_ids.length === 1, 'RPC recebe p_urgente');
  assert(window.__invokes.some(i => i[0] === 'processar-fila-email'), 'urgente dispara o processador na hora');
  assert(window.__alertas.some(a => a.includes('saindo agora')), 'aviso: saindo agora');
  emEstado.camp.urgente = false;

  // gestor (admin/supervisor): visão só de consulta, com seletor de consultor
  currentUser = { id: 'g1', role: 'admin', operacao: 'apex', equipe: null, nome: 'Gestor' };
  rnEstado.perfis = [{ id: 'c1', nome: 'Fabiana' }, { id: 'c2', nome: 'Luria' }];
  emEstado.consultor = null; emEstado.lista = null; emEstado.resumo = []; window.__rpcCalls.length = 0;
  emailConfigAtual = { email: 'g@apex.com.br', ativo: true };
  emRender(); await espera(40);
  assert(emEstado.consultor === 'c1' && window.__rpcCalls.some(c => c.nome === 'email_carteira_lista' && c.args && c.args.p_consultor === 'c1'), 'gestor abre no primeiro consultor e passa p_consultor');
  assert(!!box.querySelector('#emConsultor') && box.querySelector('#emConsultor').options.length === 2, 'seletor de consultor');
  assert(box.textContent.includes('só consulta') && !box.querySelector('[data-em-lib]') && !box.querySelector('[data-em-bloq]') && !box.querySelector('[data-em-acao]') && !box.querySelector('[data-em-todos]'), 'gestor não vê botões de liberar, bloquear, campanha');
  assert(box.querySelector('[data-em-revisar]').hidden && box.querySelector('[data-em-campanha]').hidden, 'revisar e nova campanha escondidos');
  const sc = box.querySelector('#emConsultor'); sc.value = 'c2'; sc.dispatchEvent(new window.Event('change', { bubbles: true })); await espera(40);
  assert(window.__rpcCalls.filter(c => c.nome === 'email_resumo').pop().args.p_consultor === 'c2', 'trocar consultor recarrega');

  // sem e-mail conectado
  currentUser = { id: 'u1', role: 'consultor', operacao: 'apex', equipe: null, nome: 'Cons A' }; emEstado.consultor = null; emEstado.lista = lista; emEstado.resumo = [];
  emailConfigAtual = null; emRender();
  assert(box.textContent.includes('Conecte o seu e-mail Hostinger'), 'avisa quando não conectou o e-mail');
  const r2 = await (async () => { const fn = emEnviarTeste; emEstado.camp.ids = [1]; await fn(); return window.__alertas.pop(); })();
  assert(r2.includes('Conecte o seu e-mail'), 'teste sem e-mail conectado é recusado');
  console.log('--- RESULTADO:', ok, 'passaram,', fail, 'falharam ---');
  process.exit(fail > 0 ? 1 : 0);
}catch(err){ console.error('FALHA:', err && err.stack ? err.stack : err); process.exit(1); }
})();
`;
window.eval(jsCode + testScript);
