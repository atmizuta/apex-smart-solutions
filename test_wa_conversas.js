// Testa a §226: aba WhatsApp (conversas do 97617, pausar o assistente) e a Ficha do WhatsApp com os campos da §225.
// DADOS FICTÍCIOS (repo público).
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
window.__invokes = [];
window.__rpcRespostas = {};
window.__tabelas = {};
function builder(tabela){
  const b = {
    select: () => b, in: () => b, is: () => b, order: () => b, limit: () => b, gte: () => b, lte: () => b, eq: () => b,
    upsert: () => Promise.resolve({ error: null }), insert: () => Promise.resolve({ error: null }),
    update: () => ({ eq: () => Promise.resolve({ error: null }) }),
    maybeSingle: async () => ({ data: (window.__tabelas[tabela] || [])[0] || null, error: null }),
    then: (resolve) => resolve({ data: window.__tabelas[tabela] || [], error: null }),
  };
  return b;
}
window.supabase = { createClient: comRange(() => ({
  auth: { getSession: async () => ({ data: { session: null } }), onAuthStateChange: () => {}, signInWithPassword: async () => ({ data: {}, error: null }), signOut: async () => ({}) },
  from: (t) => builder(t),
  functions: { invoke: async (n, o) => { window.__invokes.push([n, o && o.body]); return window.__invokeResp || { data: { ok: true }, error: null }; } },
  storage: { from: (b) => ({ createSignedUrl: async (c, s) => { window.__assinados.push([b, c, s]); return { data: { signedUrl: 'https://zz.invalid/doc' }, error: null }; } }) },
  rpc: (nome, args) => {
    window.__rpcCalls.push({ nome, args });
    const r = window.__rpcRespostas[nome];
    const res = typeof r === 'function' ? r(args) : (r || { data: [], error: null });
    return { range: () => Promise.resolve(res), then: (ok, ko) => Promise.resolve(res).then(ok, ko) };
  },
})) };
window.XLSX = Object.assign({}, require('xlsx'), { writeFile: () => {} });
window.__alertas = [];
window.__assinados = []; window.__abertos = []; window.open = (u) => { window.__abertos.push(u); return null; };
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
  const divs = (h) => [(h.match(/<div\\b/g) || []).length, (h.match(/<\\/div>/g) || []).length];
  const agora = new Date().toISOString();

  // ==== funções puras ====
  eq([waTel('5500900000001'), waTel('0000000001'), waTel('123')], ['(00) 90000-0001', '(00) 0000-0001', '123'], 'telefone formatado');
  assert(/^\\d{2}\\/\\d{2} \\d{2}:\\d{2}$/.test(waHora('2026-12-18T19:25:00Z', true)), 'hora completa dd/mm hh:mm');
  eq(waHora(null), '', 'sem hora');
  const L = [
    { id: 'a', nome: 'Zz Alfa', telefone: '5500900000001', estado: 'em_andamento', ultima_autor: 'agente', ultima_texto: 'Qual velocidade?', ultima_em: agora, pausada: false },
    { id: 'b', nome: 'Zz Beta', telefone: '5500900000002', estado: 'precisa_humano', ultima_autor: 'cliente', ultima_texto: 'chegou o chip', ultima_em: agora, pausada: true, dono: 'Zzkcon' },
  ];
  eq(waFiltrar(L, 'todas', '').map(c => c.id), ['a', 'b'], 'filtro todas');
  eq(waFiltrar(L, 'agente', '').map(c => c.id), ['a'], 'filtro assistente respondeu');
  eq(waFiltrar(L, 'humano', '').map(c => c.id), ['b'], 'filtro precisa de humano');
  eq(waFiltrar(L, 'pausadas', '').map(c => c.id), ['b'], 'filtro pausadas');
  eq(waFiltrar(L, 'todas', 'beta').map(c => c.id), ['b'], 'busca por nome');
  eq(waFiltrar(L, 'todas', '0002').map(c => c.id), ['b'], 'busca por telefone');
  const haMin = (n) => new Date(Date.now() - n * 60000 - 1000).toISOString();
  eq(waFiltrar([{ id: 'n', estado: 'precisa_humano' }, { id: 'novo', estado: 'precisa_humano', humano_em: haMin(5) }, { id: 'p', estado: 'pronto' }, { id: 'velho', estado: 'precisa_humano', humano_em: haMin(600) }], 'humano', '').map(c => c.id),
    ['velho', 'novo', 'n'], '§237 precisa de humano: quem espera há mais tempo primeiro');
  eq([5, 125, 60 * 50].map(n => waEspera(haMin(n))).concat(waEspera(null), waEspera(undefined)), [' · há 5 min', ' · há 2 h', ' · há 2 dias', '', ''], '§237 tempo de espera');
  assert(waItemHtml({ id: 'y', estado: 'precisa_humano', humano_em: haMin(125) }).includes('Precisa de humano · há 2 h'), '§237 selo mostra a espera');
  const it = waItemHtml({ id: 'x', nome: '<img src=x>', ultima_autor: 'cliente', ultima_texto: '<b>oi</b>', estado: 'precisa_humano', pausada: true }, true);
  assert(!it.includes('<img') && !it.includes('<b>oi') && it.includes('Cliente: &lt;b&gt;oi'), 'item escapado com quem falou');
  assert(it.includes('waItem sel waAguarda') && it.includes('Precisa de humano') && it.includes('Assistente pausado'), 'item com seleção, aguardando e selos');

  const bAg = waBalaoHtml({ autor: 'agente', formato: 'texto', texto: 'Qual *velocidade*?\\n[600 Mega] [800 Mega] [1 Giga]', em: agora, origem: 'conversa' });
  assert(bAg.includes('wa-agente') && bAg.includes('<strong>velocidade</strong>') && !bAg.includes('[600 Mega]'), 'balão do assistente com negrito, sem colchetes');
  eq((bAg.match(/class="waOpcao"/g) || []).length, 3, 'botões oferecidos viram 3 chips');
  const bHi = waBalaoHtml({ autor: 'consultor', formato: 'texto', texto: 'oi', em: agora, origem: 'historico' });
  assert(bHi.includes('waHist') && bHi.includes('Histórico do celular · Consultor'), 'histórico do celular marcado');
  const bDoc = waBalaoHtml({ autor: 'cliente', formato: 'documento', texto: null, caminho: 'm/zz1.pdf', nome_arquivo: 'fatura.pdf', em: agora, origem: 'conversa' });
  assert(bDoc.includes('data-kb-wa-doc="m/zz1.pdf"') && bDoc.includes('fatura.pdf'), 'anexo vira botão');
  const bAu = waBalaoHtml({ autor: 'cliente', formato: 'audio', texto: 'quero duas linhas', caminho: 'm/zz9.ogg', em: agora, origem: 'conversa' });
  assert(bAu.includes('Cliente · áudio transcrito') && bAu.includes('quero duas linhas') && bAu.includes('Ouvir áudio'), '§238 áudio com a transcrição e o botão de ouvir');
  assert(!waBalaoHtml({ autor: 'cliente', formato: 'audio', texto: null, caminho: 'm/zz9.ogg', em: agora }).includes('transcrito'), '§238 áudio sem transcrição');
  const bFa = waBalaoHtml({ autor: 'agente', formato: 'texto', texto: 'Oi', em: agora, falha: '131042' });
  assert(bFa.includes('Não entregue: problema no pagamento da conta da Meta'), '§239 balão mostra que não foi entregue e o motivo');
  assert(waBalaoHtml({ autor: 'agente', formato: 'texto', texto: 'Oi', em: agora, falha: '<b>9' }).includes('erro &lt;b&gt;9 da Meta'), '§239 código desconhecido aparece escapado');
  assert(!waBalaoHtml({ autor: 'agente', formato: 'texto', texto: 'Oi', em: agora, falha: null }).includes('Não entregue'), '§239 sem falha não tem selo');
  assert(waItemHtml({ id: 'z', ultima_falha: '131042' }).includes('Não entregue') && !waItemHtml({ id: 'z' }).includes('Não entregue'), '§239 selo na lista só com falha');
  const bEsc = waBalaoHtml({ autor: 'cliente', formato: 'texto', texto: '<script>x</script>', em: agora });
  assert(!bEsc.includes('<script>'), 'texto do cliente escapado');
  const bCli = waBalaoHtml({ autor: 'cliente', formato: 'texto', texto: 'quero\\n[isso]', em: agora });
  assert(bCli.includes('[isso]') && !bCli.includes('waOpcao'), 'colchete do cliente não vira botão');

  const D = { conversa: { id: 'b', telefone: '5500900000002', estado: 'precisa_humano', motivo: 'recebeu o chip', pausada: true, pausada_por: 'Zz Gestor', pausada_em: agora,
      silencio_ate: null, alertas: [], ficha: { nome: 'Zz Beta Silva', email: 'zz@teste.invalid' }, documentos: [] },
    mensagens: [{ autor: 'cliente', formato: 'texto', texto: 'chegou o chip', em: agora, origem: 'conversa' }] };
  const cg = waConversaHtml(D, L[1], true);
  assert(cg.includes('data-wa-pausar="0"') && cg.includes('Retomar assistente'), 'gestor vê retomar quando pausada');
  assert(cg.includes('Assistente pausado por Zz Gestor') && cg.includes('Precisa de humano: recebeu o chip'), 'avisos de pausa e humano');
  assert(cg.includes('consultor: Zzkcon') && cg.includes('Ficha do pedido') && cg.includes('zz@teste.invalid'), 'cabeçalho com consultor e ficha recolhível');
  eq(divs(cg)[0], divs(cg)[1], 'conversa com divs balanceadas');
  assert(!waConversaHtml(D, L[1], false).includes('data-wa-pausar'), 'consultor não vê pausar');
  const sil = waConversaHtml({ conversa: { id: 'a', estado: 'em_andamento', silencio_ate: agora, ficha: {} }, mensagens: [] }, L[0], true);
  assert(sil.includes('Assistente em silêncio até') && sil.includes('Pausar assistente') && sil.includes('Sem mensagens'), 'silêncio do consultor e conversa vazia');

  // ==== ficha do WhatsApp com os campos novos ====
  const fw = kbWaFichaHtml({ estado: 'em_andamento', alertas: [], documentos: [{ tipo: 'comprovante_residencia', caminho: 'm/zz2.jpg' }],
    ficha: { nome: 'Zz', email: 'zz@teste.invalid', telefone_contato: '00900000009', servicos: ['moveis', 'fibra'], entrega_receita: false,
      endereco_receita: 'Rua Receita, 10', cep: '00000000', numero_endereco: '5', endereco: 'Rua Zz, Centro', cep_fibra: '00000001', numero_fibra: '20', endereco_fibra: 'Av Zz' } });
  ['E-mail', 'zz@teste.invalid', 'Telefone', '00900000009', 'Outro endereço', 'CEP 00000000, nº 5 — Rua Zz, Centro', 'Fibra', 'CEP 00000001, nº 20 — Av Zz', 'Comprovante de residência']
    .forEach(t => assert(fw.includes(t), 'ficha mostra: ' + t));
  const fr = kbWaFichaHtml({ estado: 'pronto', alertas: [], documentos: [], ficha: { entrega_receita: true, endereco_receita: 'Rua Receita, 10', fibra_mesmo_endereco: true } });
  assert(fr.includes('Endereço da Receita: Rua Receita, 10') && fr.includes('No mesmo endereço da entrega'), 'entrega na Receita e fibra no mesmo endereço');
  const fi = kbWaFichaHtml({ estado: 'pronto', alertas: ['Endereço da Receita sem rua/número: confirmar com o cliente'], documentos: [],
    ficha: { entrega_receita: true, endereco_receita: 'ZZ BAIRRO, CIDADE ZZ/ZZ', receita_incompleta: true, rua_receita: 'Rua Zz', numero_receita: '230' } });
  assert(fi.includes('rua e nº informados pelo cliente: Rua Zz, 230') && fi.includes('⚠ Endereço da Receita sem rua/número'), 'Receita incompleta: rua do cliente e alerta');

  // ==== permissão do menu ====
  currentUser = { id: 'u-adm', nome: 'Zz Gestor', role: 'admin' }; waAplicarPermissao();
  eq(document.getElementById('tabBtnWhatsapp').style.display, 'inline-block', 'admin vê a aba');
  currentUser = { id: 'u-ag', nome: 'Zz Agência', role: 'agencia' }; waAplicarPermissao();
  eq(document.getElementById('tabBtnWhatsapp').style.display, 'none', 'agência não vê a aba');
  currentUser = { id: 'u-c', nome: 'Zz Consultor', role: 'consultor' }; waAplicarPermissao();
  eq(document.getElementById('tabBtnWhatsapp').style.display, 'inline-block', 'consultor vê a aba (só os leads dele, pelo banco)');

  // ==== aba de verdade: lista, filtro, abrir conversa, documento, pausar ====
  currentUser = { id: 'u-adm', nome: 'Zz Gestor', role: 'admin' }; waAplicarPermissao();
  window.__rpcRespostas.wa_painel_conversas = { data: L, error: null };
  window.__rpcRespostas.wa_painel_mensagens = (a) => ({ data: Object.assign({}, D, { conversa: Object.assign({}, D.conversa, { id: a.p_conversa }),
    mensagens: D.mensagens.concat([{ autor: 'cliente', formato: 'imagem', caminho: 'm/zz3.jpg', em: agora, origem: 'conversa' }]) }), error: null });
  window.__rpcRespostas.wa_painel_pausar = { data: { pausada: false }, error: null };
  await waAbrir();
  const p = document.getElementById('panel-whatsapp');
  eq(p.querySelectorAll('.waItem').length, 2, 'lista com 2 conversas');
  p.querySelector('[data-wa-filtro="humano"]').click();
  eq(p.querySelectorAll('.waItem').length, 1, 'filtro humano deixa 1');
  assert(p.querySelector('[data-wa-filtro="humano"]').classList.contains('active'), 'filtro marcado');
  p.querySelector('[data-wa-filtro="todas"]').click();
  p.querySelector('[data-wa-conv="b"]').click();
  await espera(40);
  const chamadas = window.__rpcCalls.filter(c => c.nome === 'wa_painel_mensagens');
  eq(chamadas.length ? chamadas[chamadas.length - 1].args : null, { p_conversa: 'b' }, 'abre a conversa certa');
  assert(p.querySelector('.waItem.sel[data-wa-conv="b"]'), 'item selecionado na lista');
  eq(p.querySelectorAll('#waMsgs .waBalao').length, 2, 'balões da conversa');
  p.querySelector('#waMsgs [data-kb-wa-doc="m/zz3.jpg"]').click();
  await espera(30);
  eq(window.__assinados[window.__assinados.length - 1], ['wa-documentos', 'm/zz3.jpg', 300], 'foto abre por link temporário');
  p.querySelector('[data-wa-pausar]').click();
  await espera(40);
  const pz = window.__rpcCalls.filter(c => c.nome === 'wa_painel_pausar');
  eq(pz.length ? pz[pz.length - 1].args : null, { p_conversa: 'b', p_pausar: false }, 'retomar chama o banco com a conversa');

  // ==== §226.2: responder pelo painel ====
  const form = p.querySelector('[data-wa-enviar]');
  assert(form, 'gestor vê o campo de envio (cliente escreveu há pouco)');
  assert(p.querySelectorAll('.waDia').length >= 1 && p.querySelector('.waBalao .waRot').textContent.includes('💬'), 'separador de dia e ícone no balão');
  p.querySelector('#waTexto').value = '  Oi, tudo bem?  ';
  form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
  await espera(40);
  eq(window.__invokes[window.__invokes.length - 1], ['wa-enviar', { conversa: 'b', texto: 'Oi, tudo bem?' }], 'envia pela função com a conversa e o texto');
  const velha = new Date(Date.now() - 30 * 3600 * 1000).toISOString();
  const fechada = waConversaHtml({ conversa: { id: 'b', estado: 'em_andamento', ficha: {} }, mensagens: [{ autor: 'cliente', formato: 'texto', texto: 'oi', em: velha, origem: 'conversa' }] }, L[1], true);
  assert(!fechada.includes('data-wa-enviar') && fechada.includes('Janela de 24 h fechada'), 'janela de 24 h fechada: sem campo, com aviso');
  assert(!waConversaHtml(D, L[1], false).includes('data-wa-enviar'), 'consultor não vê o campo de envio');

  // ==== §229: celular igual ao app (avatar, voltar pelo histórico, menu ⋮, ficha em painel de baixo, botão com ícone) ====
  eq(waIniciais('Zz Beta Silva'), 'ZS', 'iniciais: primeira e última palavra');
  eq(waIniciais('ágata'), 'A', 'iniciais: acento e uma palavra');
  eq(waIniciais(''), '#', 'sem nome: #');
  assert(waItemHtml(L[0], false).includes('class="waAv"'), 'item da lista tem avatar');
  const sd = waBalaoHtml({ autor: 'consultor', formato: 'aviso', texto: 'Olá, seja bem vindo', em: agora });
  assert(sd.includes('Saudação automática') && !sd.includes('Assistente'), 'saudação automática do celular com rótulo próprio (não "Assistente")');
  assert(waBalaoHtml({ autor: 'agente', formato: 'aviso', texto: 'Tive um problema', em: agora }).includes('Assistente'), 'aviso de falha do agente segue como Assistente');
  const naoResp = waBalaoHtml({ autor: 'agente', formato: 'silencio', texto: '(sem resposta: resposta automática)', em: agora });
  assert(naoResp.includes('Assistente não respondeu: resposta automática') && !naoResp.includes('waBalao'), '§231: "não respondi" vira nota, não balão');
  eq(p.querySelector('[data-wa-enviar] .waEnviarTxt') && p.querySelector('[data-wa-enviar] .waEnviarTxt').textContent, 'Enviar', 'botão volta a "Enviar" (texto do celular preservado com o ícone)');
  assert(p.querySelector('[data-wa-enviar] .waEnviarIco'), 'botão de enviar tem o ícone de seta');
  waSelecionar(null);
  window.matchMedia = () => ({ matches: true });   // finge celular
  window.history.replaceState(null, '');
  const hist0 = window.history.length;
  p.querySelector('[data-wa-conv="b"]').click();
  await espera(40);
  assert(window.history.state && window.history.state.wa, 'celular: abrir a conversa empilha o histórico');
  assert(p.querySelector('.waArea').classList.contains('waAberta'), 'celular: conversa em tela cheia');
  await waCarregarConversa('b');
  p.querySelector('[data-wa-conv="a"]').click();
  await espera(40);
  eq(window.history.length, hist0 + 1, 'atualização de 10 s e troca de conversa não empilham de novo');
  p.querySelector('[data-wa-menu]').click();
  assert(p.querySelector('.waTopo').classList.contains('waMenuAberto'), 'menu ⋮ abre');
  await waCarregarConversa('a');
  assert(p.querySelector('.waTopo').classList.contains('waMenuAberto'), 'menu ⋮ continua aberto depois da atualização');
  p.querySelector('[data-wa-ver-ficha]').click();
  assert(p.querySelector('.waFicha').open && !p.querySelector('.waTopo').classList.contains('waMenuAberto'), '"Ver ficha" abre a ficha e fecha o menu');
  p.querySelector('[data-wa-ficha-fechar]').click();
  assert(!p.querySelector('.waFicha').open, 'toque fora fecha a ficha');
  p.querySelector('[data-wa-voltar]').click();
  await espera(60);
  eq(waEstado.sel, null, '‹ volta pelo histórico: conversa fechada');
  assert(!p.querySelector('.waArea').classList.contains('waAberta'), '‹ volta para a lista');
  window.matchMedia = () => ({ matches: false });   // computador: não mexe no histórico
  const hist1 = window.history.length;
  p.querySelector('[data-wa-conv="b"]').click();
  await espera(40);
  eq(window.history.length, hist1, 'computador: abrir conversa não mexe no histórico');
  p.querySelector('[data-wa-voltar]').click();
  eq(waEstado.sel, null, 'computador: ‹ fecha direto');

  // ==== §230: computador com cara de WhatsApp Web (estado vazio, ficha lateral, caixa que cresce) ====
  assert(document.getElementById('waConversa').querySelector('.waEscolha'), 'sem conversa: estado vazio "Escolha uma conversa"');
  p.querySelector('[data-wa-conv="b"]').click();
  await espera(40);
  p.querySelector('[data-wa-ver-ficha]').click();
  assert(p.querySelector('.waFicha').open, 'computador: botão Ficha abre o painel lateral');
  await waCarregarConversa('b');
  assert(p.querySelector('.waFicha').open, 'ficha lateral continua aberta depois da atualização de 10 s');
  p.querySelector('[data-wa-ver-ficha]').click();
  assert(!p.querySelector('.waFicha').open, 'computador: botão Ficha fecha o painel');
  const tx = p.querySelector('#waTexto');
  Object.defineProperty(tx, 'scrollHeight', { configurable: true, get: () => 300 }); waAjustarTexto(tx);
  eq([tx.style.height, tx.style.overflowY], ['156px', 'auto'], 'computador: caixa cresce até ~6 linhas e depois rola');
  Object.defineProperty(tx, 'scrollHeight', { configurable: true, get: () => 70 }); waAjustarTexto(tx);
  eq([tx.style.height, tx.style.overflowY], ['70px', 'hidden'], 'computador: caixa acompanha o texto');

  // ==== erro no banco não quebra a tela ====
  waAplicarPermissao();
  window.__rpcRespostas.wa_painel_conversas = { data: null, error: { message: 'x' } };
  await waAbrir();
  assert(document.getElementById('waLista').textContent.includes('Não foi possível carregar'), 'erro vira mensagem amigável');

  console.log('--- RESULTADO:', ok, 'passaram,', fail, 'falharam ---');
  process.exit(fail > 0 ? 1 : 0);
}catch(err){
  console.error('FALHA:', err && err.stack ? err.stack : err);
  process.exit(1);
}
})();
`;
window.eval(jsCode + testScript);
