// test_biometria_legenda.js — legenda do WhatsApp da aba Biometria (§86, 15/10/2026). §194 (08/12/2026): o link do
// Serasa não entra mais na legenda, só o link curto (o fluxo completo está em test_bio_link.js). Requer: npm i jsdom
const fs = require('fs');
const { JSDOM } = require('jsdom');
const html = fs.readFileSync('painel_clientes_apex.html', 'utf8');
const jsCode = html.match(/<script>([\s\S]*?)<\/script>\s*<\/body>/)[1];
const dom = new JSDOM(html.replace(/<script>[\s\S]*?<\/script>/g, ''), { runScripts: 'outside-only', url: 'http://localhost/' });
const { window } = dom;
window.supabase = { createClient: () => ({ auth: { getSession: async () => ({ data: { session: null } }), onAuthStateChange: () => {} }, from: () => ({ select: () => ({ order: () => ({ then: () => {} }) }) }), functions: { invoke: async () => ({ data: {}, error: null }) }, rpc: async () => ({ data: null, error: null }) }) };
const t = `
let ok = 0, fail = 0;
function assert(c, m){ if(c) ok++; else { fail++; console.log('FALHOU:', m); } }
const nome = document.getElementById('bioNome'), link = document.getElementById('bioLegendaLink'), leg = document.getElementById('bioLegenda');
assert(nome && link && leg && document.getElementById('btnCopiarLegendaBio'), 'campos da legenda existem');
assert(leg.value.indexOf('[clique em "Encurtar link" no topo da página]') >= 0 && leg.value.indexOf('Olá!') === 0, 'legenda inicial sem nome/link');
nome.value = 'ADRIANO APARECIDO NAPPI'; nome.dispatchEvent(new window.Event('input'));
assert(leg.value.indexOf('Olá, Adriano!') === 0, 'usa o primeiro nome capitalizado (' + leg.value.slice(0, 20) + ')');
link.value = 'https://exemplo.claro.com.br/bio/abc123'; link.dispatchEvent(new window.Event('input'));
assert(leg.value.indexOf('exemplo.claro.com.br') < 0 && leg.value.indexOf('[clique em "Encurtar link"') >= 0, 'o link original nunca entra na legenda');
assert(!/serasa/i.test(leg.value), 'legenda sem Serasa');
assert(bioLinkValido('https://a.com/x') && bioLinkValido('http://a.com') && bioLinkValido('a.com/x') && bioNormalizarLink('claro.com.br/bio/1')==='https://claro.com.br/bio/1' && !bioLinkValido('abc') && !bioLinkValido('javascript:alert(1)') && !bioLinkValido('https://a b'), 'validacao do link');
document.getElementById('btnCopiarLegendaBio').click();
assert(document.getElementById('bioLegendaErr').style.display === 'block', 'copiar sem link curto mostra erro');
window.__res = () => ({ ok, fail });
`;
(async () => {
  window.eval(jsCode + '\n' + t);
  await new Promise(r => setTimeout(r, 50));
  const { ok, fail } = window.__res();
  console.log('RESULTADO: ' + ok + ' passaram, ' + fail + ' falharam');
  process.exit(fail ? 1 : 0); // §189 deixa setInterval no painel: sem exit o node não termina
})();
