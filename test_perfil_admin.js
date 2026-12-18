// Admin muda o perfil de qualquer usuário na tela Usuários (REGRAS_NEGOCIO.md §211). DADOS FICTÍCIOS.
const fs = require('fs');
const { JSDOM } = require('jsdom');
const html = fs.readFileSync('_template.html', 'utf8');
const htmlNoScript = html.replace(/<script>[\s\S]*?<\/script>/g, '');
const jsCode = html.match(/<script>([\s\S]*?)<\/script>\s*<\/body>/)[1];
const PERFIS = [
  { id: 'a1', nome: 'Admin Um', username: 'adm', role: 'admin', operacao: 'apex' },
  { id: 'c1', nome: 'Consultora Um', username: 'cons1', role: 'consultor', operacao: 'campinas' },
  { id: 's1', nome: 'Super Um', username: 'sup1', role: 'supervisor', operacao: 'apex' },
  { id: 'g1', nome: 'Agencia Um', username: 'ag1', role: 'agencia', operacao: 'apex' },
];
function montar(papel, erroUpdate){
  const { window } = new JSDOM(htmlNoScript, { runScripts: 'outside-only', url: 'http://localhost/' });
  const updates = [];
  const from = (tabela) => { const st = { op: 'select', patch: null };
    const o = new Proxy(function(){}, { get(_t, k){
      if(k === 'then') return r => r(tabela === 'profiles' && st.op === 'select' ? { data: PERFIS, error: null } : (st.op === 'update' ? { data: null, error: erroUpdate ? { message: 'negado' } : null } : { data: [], error: null }));
      if(k === 'update') return (p) => { st.op = 'update'; st.patch = p; return o; };
      if(k === 'eq') return (c, v) => { if(st.op === 'update') updates.push({ tabela, patch: st.patch, c, v }); return o; };
      return () => o; } }); return o; };
  window.supabase = { createClient: () => ({ auth: { getSession: async () => ({ data: { session: null } }), onAuthStateChange: () => {}, signOut: async () => ({}) }, from, rpc: () => Promise.resolve({ data: [], error: null }) }) };
  window.XLSX = require('xlsx'); window.alert = () => {}; window.Chart = function(){}; window.TextDecoder = TextDecoder; window.fetch = async () => ({ json: async () => ({}) }); window.process = process;
  window.__updates = updates;
  window.confirm = () => true;
  return { window, papel };
}
async function rodar(papel, acao, erroUpdate){
  const { window } = montar(papel, erroUpdate);
  const t = `(async () => {
    currentUser = { id: 'a1', nome: 'Admin Um', role: '${papel}', operacao: 'apex' };
    const avisos = []; window.mostrarAviso = (m, t) => avisos.push(t + ':' + m);
    await renderUsersTable();
    const sels = [...document.querySelectorAll('select[data-role-user]')].map(s => s.dataset.roleUser);
    let r = { sels, avisos, updates: window.__updates };
    ${acao}
    r.updates = window.__updates; r.avisos = avisos;
    window.__res = r;
  })()`;
  await window.eval(jsCode + t); return window.__res;
}
(async () => {
  let ok = 0, fail = 0; const assert = (c, m) => { if(c) ok++; else { fail++; console.log('FALHOU:', m); } };
  let r = await rodar('admin', '');
  assert(JSON.stringify(r.sels.sort()) === JSON.stringify(['c1', 's1']), 'admin vê seletor em consultor e supervisor, não em si mesmo nem na agência: ' + r.sels);
  r = await rodar('supervisor', '');
  assert(r.sels.length === 0, 'supervisor não vê seletor de perfil');
  r = await rodar('admin', `const s = document.querySelector('select[data-role-user="c1"]'); s.value = 'supervisor'; s.dispatchEvent(new window.Event('change', { bubbles: true })); await new Promise(r => setTimeout(r, 20));`);
  assert(r.updates.length === 1 && r.updates[0].patch.role === 'supervisor' && r.updates[0].v === 'c1', 'grava o novo perfil do usuário certo: ' + JSON.stringify(r.updates));
  assert(r.avisos.some(a => a.startsWith('ok:') && a.includes('Consultora Um')), 'avisa que mudou');
  r = await rodar('admin', `const s = document.querySelector('select[data-role-user="s1"]'); s.value = 'consultor'; s.dispatchEvent(new window.Event('change', { bubbles: true })); await new Promise(r => setTimeout(r, 20));`, true);
  assert(r.avisos.some(a => a.startsWith('erro:')), 'erro do banco vira aviso: ' + r.avisos);
  console.log('--- RESULTADO:', ok, 'passaram,', fail, 'falharam ---'); process.exit(fail ? 1 : 0);
})();
