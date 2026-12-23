// test_apex_motion.js (25/09/2026): módulo de animação do redesign.
const fs = require('fs');
const { JSDOM } = require('jsdom');

const html = fs.readFileSync('painel_clientes_apex.html', 'utf8');
const htmlNoScript = html.replace(/<script>[\s\S]*?<\/script>/g, '');
const jsCode = html.match(/<script>([\s\S]*?)<\/script>\s*<\/body>/)[1];

let ok = 0, fail = 0;
function assert(cond, msg){ if(cond){ ok++; } else { fail++; console.log('FALHOU:', msg); } }

const dom = new JSDOM(htmlNoScript, { runScripts: 'outside-only', url: 'http://localhost/', pretendToBeVisual: true });
const w = dom.window;
const alerts = [];
w.alert = (m) => alerts.push(m);
const b = new Proxy({}, { get: (_, p) => p === 'then' ? (res) => res({ data: [], error: null }) : () => b });
w.supabase = { createClient: () => ({ auth: { getSession: async () => ({ data: { session: null } }), onAuthStateChange: () => {} }, from: () => b, rpc: (n) => n === 'leads_digital_admin' ? b : Promise.resolve({ data: null, error: null }), functions: { invoke: async () => ({}) } }) };
w.eval(jsCode);
const d = w.document;
const M = w.ApexMotion;

(async () => {
  assert(!!M, 'ApexMotion exposto em window');
  if(!M){ console.log(`--- RESULTADO: ${ok} passaram, ${fail} falharam ---`); process.exitCode = 1; return; }
  assert(M.enabled === false, 'ApexMotion desligado em jsdom (testes leem o HTML final na hora)');

  // §242: números e listas aparecem prontos, sem contagem animada nem cascata
  assert(!M.countUp && !M.enter && !M.parseNumero, 'contagem animada e cascata saíram do módulo');
  const css = (html.match(/<style>([\s\S]*?)<\/style>/) || [])[1] || '';
  assert(/@media \(prefers-reduced-motion:reduce\)/.test(css.replace(/: /g, ':')), 'CSS respeita "reduzir movimento"');

  // reduced-motion desliga
  const mmOriginal = w.matchMedia;
  w.matchMedia = () => ({ matches: true, addEventListener(){}, addListener(){} });
  assert(M.detectarHabilitado() === false, 'prefers-reduced-motion: reduce desliga as animações');
  w.matchMedia = mmOriginal;

  // carregador
  M.loader.show('Enviando base...');
  const ld = d.getElementById('apexLoader');
  assert(ld && ld.classList.contains('on') && ld.textContent.includes('Enviando base...'), 'loader aparece com a mensagem');
  M.loader.hide();
  assert(ld && !ld.classList.contains('on'), 'loader some');
  let terminou = false;
  await M.comCarregador('X', async () => { throw new Error('falhou'); }).catch(() => { terminou = true; });
  assert(terminou && !ld.classList.contains('on'), 'comCarregador esconde o loader mesmo quando a operação falha');

  // esqueletos
  const alvo = d.createElement('div'); alvo.innerHTML = '<p>conteúdo</p>'; d.body.appendChild(alvo);
  M.enabled = false; M.skeleton(alvo, 'kpis');
  assert(alvo.innerHTML === '<p>conteúdo</p>', 'skeleton não mexe em nada com o movimento desligado (testes)');
  M.enabled = true; M.skeleton(alvo, 'kpis');
  assert(alvo.querySelectorAll('.apxSkel').length >= 4 && alvo.getAttribute('aria-busy') === 'true', 'skeleton de KPIs desenha os blocos e marca aria-busy');
  M.skeleton(alvo, 'tabela');
  assert(alvo.querySelectorAll('.apxSkel').length >= 6, 'skeleton de tabela desenha as linhas');

  // avisos: em jsdom caem no alert (comportamento antigo)
  M.enabled = false;
  w.mostrarAviso('Senha redefinida com sucesso.', 'ok');
  assert(alerts.includes('Senha redefinida com sucesso.'), 'mostrarAviso usa alert quando o movimento está desligado');
  M.enabled = true;
  w.mostrarAviso('Proposta salva', 'ok');
  assert(!!d.querySelector('#apexToasts .apxToast'), 'mostrarAviso cria um toast quando o movimento está ligado');

  // fecharOverlay: sem movimento fecha na hora
  const ov = d.createElement('div'); ov.className = 'overlay active'; d.body.appendChild(ov);
  M.enabled = false; w.fecharOverlay(ov);
  assert(!ov.classList.contains('active'), 'fecharOverlay fecha na hora com o movimento desligado');

  // alert() só no fallback do mostrarAviso e no aviso de monitoramento (esse precisa bloquear)
  const alertsNoCodigo = (jsCode.match(/\balert\(/g) || []).length;
  assert(alertsNoCodigo === 2, 'alert() só no fallback e no aviso de monitoramento (achou ' + alertsNoCodigo + ')');
  assert(/window\.alert\('Aviso: o uso desta plataforma é monitorado/.test(jsCode), 'aviso "uso monitorado" continua bloqueante (alert), não some num toast');

  // §242 celular: barra de baixo no lugar do menu lateral
  assert(!!d.querySelector('nav.barraBaixo'), 'barra de baixo existe');
  assert(!!d.querySelector('.barraBaixo #btnMobileNav'), 'o Menu fica na barra de baixo');

  // esqueleto não fica preso quando a consulta dá erro; carregador da entrada não trava a tela
  const dom2 = new JSDOM(htmlNoScript, { runScripts: 'outside-only', url: 'http://localhost/', pretendToBeVisual: true });
  const w2 = dom2.window;
  w2.alert = () => {};
  const comErro = new Proxy({}, { get: (_, p) => p === 'then' ? (res) => res({ data: null, error: { message: 'falha simulada' } }) : () => comErro });
  w2.supabase = { createClient: () => ({ auth: { getSession: async () => ({ data: { session: null } }), onAuthStateChange: () => {} }, from: () => comErro, rpc: () => comErro, functions: { invoke: async () => ({}) } }) };
  w2.console.error = () => {};
  w2.eval(jsCode + `
    ;window.__rodarErros = async function(){
      currentUser = { id: 'u1', nome: 'Admin', username: 'admin', role: 'admin' };
      ApexMotion.enabled = true;
      await loadConversaoVendas();
      await loadFechamento();
      let lancou = false;
      currentUser = null;
      try { enterApp(); } catch(e){ lancou = true; }
      return lancou;
    };`);
  const lancou = await w2.__rodarErros();
  const d2 = w2.document;
  ['conversaoResumoCards', 'fechamentoRanking'].forEach(id => {
    const el = d2.getElementById(id);
    assert(el && !el.querySelector('.apxSkel') && el.getAttribute('aria-busy') !== 'true', `esqueleto de #${id} some quando a consulta falha`);
  });
  assert(lancou && !d2.getElementById('apexLoader').classList.contains('on'), 'erro dentro de enterApp não deixa o carregador de tela cheia travado');

  console.log(`--- RESULTADO: ${ok} passaram, ${fail} falharam ---`);
  if(fail) process.exitCode = 1;
})().catch(e => { console.log('ERRO FATAL:', e.stack); process.exitCode = 1; });
