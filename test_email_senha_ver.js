// Testa o botão Mostrar/Ocultar da senha do e-mail em Configurações (REGRAS_NEGOCIO.md §205). DADOS FICTÍCIOS.
const fs = require('fs');
const { JSDOM } = require('jsdom');
const html = fs.readFileSync('_template.html', 'utf8');
const htmlNoScript = html.replace(/<script>[\s\S]*?<\/script>/g, '');
const jsCode = html.match(/<script>([\s\S]*?)<\/script>\s*<\/body>/)[1];
const { window } = new JSDOM(htmlNoScript, { runScripts: 'outside-only', url: 'http://localhost/' });
window.supabase = { createClient: () => ({ auth: { getSession: async () => ({ data: { session: null } }), onAuthStateChange: () => {}, signOut: async () => ({}) }, from: () => ({ select: () => ({ then: r => r({ data: [], error: null }) }) }), rpc: () => Promise.resolve({ data: [], error: null }) }) };
window.XLSX = require('xlsx'); window.alert = () => {}; window.Chart = function(){}; window.TextDecoder = TextDecoder; window.fetch = async () => ({ json: async () => ({}) }); window.process = process;
const t = `(() => { let ok = 0, fail = 0; const assert = (c, m) => { if(c) ok++; else { fail++; console.log('FALHOU:', m); } };
  const i = document.getElementById('cfgEmailSenha'), b = document.getElementById('cfgEmailSenhaVer');
  assert(i && b && i.type === 'password' && b.textContent === 'Mostrar', 'começa oculta');
  b.click(); assert(i.type === 'text' && b.textContent === 'Ocultar' && b.getAttribute('aria-pressed') === 'true', 'mostra');
  b.click(); assert(i.type === 'password' && b.textContent === 'Mostrar', 'oculta de novo');
  b.click(); cfgEmailSenhaOcultar(); assert(i.type === 'password' && b.getAttribute('aria-pressed') === 'false', 'após salvar volta a ocultar');
  console.log('--- RESULTADO:', ok, 'passaram,', fail, 'falharam ---'); process.exit(fail ? 1 : 0); })();`;
window.eval(jsCode + t);
