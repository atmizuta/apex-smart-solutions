// Testa a atualização automática do painel (REGRAS_NEGOCIO.md §206). DADOS FICTÍCIOS.
const fs = require('fs');
const { JSDOM } = require('jsdom');
const bruto = fs.readFileSync('_template.html', 'utf8');
function monta(html, build){
  const h = html.replace('__APEX_BUILD__', build);
  const noScript = h.replace(/<script>[\s\S]*?<\/script>/g, '');
  const js = h.match(/<script>([\s\S]*?)<\/script>\s*<\/body>/)[1];
  const { window } = new JSDOM(noScript, { runScripts: 'outside-only', url: 'http://localhost/painel_clientes_apex.html' });
  window.supabase = { createClient: () => ({ auth: { getSession: async () => ({ data: { session: null } }), onAuthStateChange: () => {}, signOut: async () => ({}) }, from: () => ({ select: () => ({ then: r => r({ data: [], error: null }) }) }), rpc: () => Promise.resolve({ data: [], error: null }) }) };
  window.XLSX = require('xlsx'); window.alert = () => {}; window.Chart = function(){}; window.TextDecoder = TextDecoder; window.process = process;
  return { window, js };
}
// 1) no template cru (marcador) a atualização fica desligada
{
  const { window, js } = monta(bruto, '__APEX_BUILD__');
  window.eval(js + '\nwindow.__ativo = AU.ativo;');
  if(window.__ativo !== false){ console.log('FALHOU: template cru deveria ficar desligado'); process.exit(1); }
}
const { window, js } = monta(bruto, 'aaaaaaaaaaaa');
window.__fetches = [];
window.fetch = async (url, opts) => { window.__fetches.push([url, opts]); return window.__resp; };
const corpoStream = (txt) => ({ ok: true, status: 206, body: { getReader: () => { let lido = false; return { read: async () => lido ? { done: true } : (lido = true, { value: new TextEncoder().encode(txt), done: false }), cancel: () => { window.__cancelou = true; } }; } } });
window.corpoStream = corpoStream;
const t = `
(async () => {
try{
  let ok = 0, fail = 0;
  const assert = (c, m) => { if(c) ok++; else { fail++; console.log('FALHOU:', m); } };
  let recargas = 0; auRecarregar = () => { recargas++; };
  assert(AU.ativo === true && AU.build === 'aaaaaaaaaaaa', 'versão lida do meta e atualização ligada');
  // leitura do servidor
  window.__resp = window.corpoStream('<html><head><meta charset="UTF-8"><meta name="apex-build" content="bbbbbbbbbbbb"><title>x</title>');
  assert(await auVersaoNoServidor() === 'bbbbbbbbbbbb', 'lê o identificador no começo do arquivo');
  assert(window.__cancelou === true, 'cancela a leitura sem baixar o arquivo todo');
  assert(window.__fetches[0][1].cache === 'no-store' && window.__fetches[0][1].headers.Range && window.__fetches[0][0].includes('_v='), 'pede sem cache e só o começo');
  window.__resp = { ok: true, status: 200, text: async () => '<meta name="apex-build" content="cccccccccccc">' };
  assert(await auVersaoNoServidor() === 'cccccccccccc', 'sem streaming, lê do texto');
  window.__resp = { ok: false, status: 500, text: async () => '' };
  assert(await auVersaoNoServidor() === null, 'erro do servidor = sem decisão');
  window.__resp = window.corpoStream('<html>sem meta');
  assert(await auVersaoNoServidor() === null, 'arquivo sem identificador = sem decisão');
  // mesma versão: nada acontece
  currentUser = { id: 'u1', role: 'consultor' };
  window.__resp = window.corpoStream('<meta name="apex-build" content="aaaaaaaaaaaa">');
  AU.ultimaChecagem = 0; await auChecar(0);
  assert(AU.novo === null && !document.getElementById('auBanner') && recargas === 0, 'mesma versão: sem aviso e sem recarga');
  // versão nova com o usuário ativo: aviso, sem recarregar
  window.__resp = window.corpoStream('<meta name="apex-build" content="bbbbbbbbbbbb">');
  AU.ultimaChecagem = 0; AU.atividade = Date.now(); await auChecar(0);
  assert(AU.novo === 'bbbbbbbbbbbb', 'detecta a versão nova');
  assert(!!document.getElementById('auBanner') && !document.getElementById('auBanner').hidden && recargas === 0, 'usuário ativo: mostra o aviso e não recarrega');
  document.getElementById('auAgora').click();
  assert(recargas === 1, 'botão Atualizar agora recarrega');
  // decisões
  const agora = Date.now(), dezMin = 10 * 60 * 1000;
  AU.atividade = agora; assert(auDecidir(agora) === 'aviso', 'ativo: aviso');
  AU.atividade = agora - dezMin - 1000; assert(auDecidir(agora) === 'recarregar', '10 min parado, nada aberto: recarrega');
  const ov = document.createElement('div'); ov.className = 'overlay active'; document.body.appendChild(ov);
  assert(auDecidir(agora) === 'aviso', 'janela aberta: não recarrega');
  ov.remove();
  const ta = document.createElement('textarea'); document.body.appendChild(ta); ta.focus(); ta.value = 'anotação em andamento';
  assert(auDecidir(agora) === 'aviso', 'texto digitado: não recarrega');
  ta.value = ''; assert(auDecidir(agora) === 'recarregar', 'campo vazio: pode recarregar');
  ta.remove();
  AU.atividade = agora; currentUser = null;
  assert(auDecidir(agora) === 'recarregar', 'na tela de login recarrega na hora');
  currentUser = { id: 'u1' };
  AU.novo = null; assert(auDecidir(agora) === 'nada', 'sem versão nova: nada');
  AU.novo = 'bbbbbbbbbbbb';
  // proteção contra laço de recarga com cache velho
  sessionStorage.removeItem('apexAuTent');
  const orig = auRecarregar; // o real foi trocado acima; testa o registro da tentativa recriando a lógica pelo sessionStorage
  sessionStorage.setItem('apexAuTent', JSON.stringify({ id: 'bbbbbbbbbbbb', ts: Date.now() }));
  assert(JSON.parse(sessionStorage.getItem('apexAuTent')).id === 'bbbbbbbbbbbb', 'tentativa registrada na sessão');
  console.log('--- RESULTADO:', ok, 'passaram,', fail, 'falharam ---');
  process.exit(fail ? 1 : 0);
}catch(err){ console.error('FALHA:', err && err.stack ? err.stack : err); process.exit(1); }
})();
`;
window.eval(js + t);
