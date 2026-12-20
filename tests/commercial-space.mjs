// Espace commercial AgriRéseau : code COM affiché, lien d'affiliation (front),
// rattachement recruited_by, code invalide refusé, inscriptions validées,
// aucune commission/Premium, rapports CSV, cloisonnement entre commerciaux.
// Routes Express réelles, base factice en mémoire. Jamais db.js ni la production.
// Run: node --experimental-vm-modules tests/commercial-space.mjs
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import bcrypt from 'bcryptjs';
import { TOGO_REGIONS } from '../public/reference-data.js';
import { applyCommercialVisibility } from '../public/commercial-ui.js';
import { mountPasswordRecovery } from '../security/password-recovery.js';

const hash = bcrypt.hashSync('FixturePasswordOnly123', 4);
const users = [
  {id:1, email:'admin@example.test', password_hash:hash, is_admin:true, status:'active', name:'Admin'},
  {id:2, email:'alpha@example.test', phone:'+22890000002', password_hash:hash, is_commercial:true, commercial_code:'COM-ALPHA-1111', status:'active', name:'Alpha', region:'Maritime'},
  {id:3, email:'beta@example.test', password_hash:hash, is_commercial:true, commercial_code:'COM-BETA-2222', status:'active', name:'Beta', region:'Kara'},
  {id:4, email:'r1@example.test', password_hash:hash, status:'active', name:'Recrue Active', region:'Maritime', role:'producteur', recruited_by:2, created_at:new Date()},
  {id:5, email:'r2@example.test', password_hash:hash, status:'blocked', name:'Recrue Bloquee', region:'Maritime', role:'producteur', recruited_by:2, created_at:new Date()},
  {id:6, email:'r3@example.test', password_hash:hash, status:'active', name:'Recrue Beta', region:'Kara', role:'producteur', recruited_by:3, created_at:new Date()},
];
const actors = [{id:11, owner_id:4, recruited_by:2, name:'Fiche recrue'}];
const recruitsOf = id => users.filter(u => u.recruited_by === id)
  .map(u => ({...u, actors_count: actors.filter(a => a.owner_id === u.id).length}));

const db = {
  async getOne(sql, params = []) {
    if (sql.includes('UPPER(commercial_code)')) {
      return users.find(u => u.is_commercial && u.status !== 'blocked'
        && (u.commercial_code || '').toUpperCase() === params[0]) || null;
    }
    if (sql.includes('COUNT(*) as count FROM users WHERE recruited_by=$1 AND')) {
      return {count: users.filter(u => u.recruited_by === params[0] && (u.status || 'active') === 'active').length};
    }
    if (sql.includes('COUNT(*) as count FROM users WHERE recruited_by=$1')) {
      return {count: users.filter(u => u.recruited_by === params[0]).length};
    }
    if (sql.includes('COUNT(*) as count FROM actors WHERE recruited_by=$1')) {
      return {count: actors.filter(a => a.recruited_by === params[0]).length};
    }
    if (sql.includes('FROM users WHERE email=$1')) return users.find(u => u.email === params[0]) || null;
    if (sql.includes('FROM users WHERE phone=$1')) return users.find(u => u.phone === params[0]) || null;
    if (sql.includes('FROM users WHERE commercial_code=$1')) return users.find(u => u.commercial_code === params[0]) || null;
    if (sql.includes('FROM users WHERE id=$1')) return users.find(u => u.id === params[0]) || null;
    throw new Error('Unexpected read: ' + sql);
  },
  async getAll(sql, params = []) {
    if (sql.includes('validated_recruits') && sql.includes('GROUP BY')) {
      return users.filter(u => u.is_commercial).map(c => ({
        id:c.id, name:c.name, commercial_code:c.commercial_code, region:c.region, created_at:new Date(),
        total_recruits: recruitsOf(c.id).length,
        total_actors: actors.filter(a => a.recruited_by === c.id).length,
        validated_recruits: recruitsOf(c.id).filter(u => (u.status || 'active') === 'active').length,
      }));
    }
    if (sql.includes('validated_recruits')) {
      return users.filter(u => u.is_commercial).map(c => ({
        ...c, total_recruits: recruitsOf(c.id).length,
        total_actors: actors.filter(a => a.recruited_by === c.id).length,
        validated_recruits: recruitsOf(c.id).filter(u => (u.status || 'active') === 'active').length,
      }));
    }
    if (sql.includes('FROM actors a')) return actors.filter(a => a.recruited_by === params[0]);
    if (sql.includes('FROM users u')) return recruitsOf(params[0]);
    throw new Error('Unexpected list: ' + sql);
  },
  async insertOne(sql, params) {
    const columns = sql.match(/\(([^)]+)\)/)[1].split(',').map(c => c.trim());
    const row = {id: Math.max(...users.map(u => u.id)) + 1, status:'active',
      ...Object.fromEntries(columns.map((c, i) => [c, params[i]]))};
    users.push(row);
    return {...row};
  },
  async query(sql) {
    if (sql.startsWith('INSERT INTO subscriptions')) return {rows: []};
    throw new Error('Unexpected mutation: ' + sql);
  },
};

const source = (await readFile(new URL('../server.js', import.meta.url), 'utf8'))
  .replace(/app\.listen\(PORT, '0\.0\.0\.0',[\s\S]*?;\s*$/, 'export default app;');
assert.ok(source.endsWith('export default app;'));
const context = vm.createContext({console, process:{env:{SESSION_SECRET:'isolated-commercial-test-only'}}, Buffer, setTimeout, clearTimeout});
const main = new vm.SourceTextModule(source, {context, initializeImportMeta(m) { m.url = new URL('../server.js', import.meta.url).href; }});
await main.link(async specifier => {
  let exports;
  if (specifier === './db.js') exports = {default: db};
  else if (specifier === './public/reference-data.js') exports = {TOGO_REGIONS};
  else if (specifier === './security/password-recovery.js') exports = {mountPasswordRecovery};
  else if (specifier === './analytics/actor-views.js') exports = await import('../analytics/actor-views.js');
  else exports = await import(specifier);
  return new vm.SyntheticModule(Object.keys(exports), function () {
    for (const k of Object.keys(exports)) this.setExport(k, exports[k]);
  }, {context});
});
await main.evaluate();
const server = main.namespace.default.listen(0, '127.0.0.1');
await new Promise(r => server.once('listening', r));
const base = `http://127.0.0.1:${server.address().port}`;
async function request(path, method = 'GET', body, cookie = '') {
  const res = await fetch(base + path, {method, headers:{'Content-Type':'application/json', Cookie:cookie},
    ...(body ? {body: JSON.stringify(body)} : {})});
  const text = await res.text();
  let parsed = null; try { parsed = JSON.parse(text); } catch {}
  return {status: res.status, body: parsed, text,
    cookie: (res.headers.get('set-cookie') || cookie).split(';')[0]};
}
async function login(email) {
  const r = await request('/api/auth/login', 'POST', {email, password:'FixturePasswordOnly123'});
  assert.equal(r.status, 200, `login ${email}`);
  return r;
}

try {
  // Connexion commercial : le code COM est dans la session et /api/auth/me
  const alpha = await login('alpha@example.test');
  assert.equal(alpha.body.commercial_code, 'COM-ALPHA-1111');
  const me = await request('/api/auth/me', 'GET', null, alpha.cookie);
  assert.equal(me.body.commercial_code, 'COM-ALPHA-1111', 'code affiché après connexion');
  assert.equal(me.body.is_commercial, true);

  // Dashboard : inscriptions validées, aucun champ commission/Premium, cloisonnement
  const stats = await request('/api/commercial/stats', 'GET', null, alpha.cookie);
  assert.equal(stats.status, 200);
  assert.equal(stats.body.commercial_code, 'COM-ALPHA-1111');
  assert.equal(stats.body.totalUsers, 2);
  assert.equal(stats.body.validatedUsers, 1, 'seule la recrue active est validée');
  assert.equal(stats.body.totalActors, 1);
  assert.ok(!('premiumUsers' in stats.body));
  assert.ok(!/commission|premium/i.test(JSON.stringify(stats.body)), 'aucune commission/Premium');
  assert.deepEqual(stats.body.recentUsers.map(u => u.name).sort(), ['Recrue Active', 'Recrue Bloquee'],
    'cloisonnement : pas la recrue de Beta');

  const recruits = await request('/api/commercial/recruits', 'GET', null, alpha.cookie);
  assert.equal(recruits.body.length, 2);

  // Rapport CSV personnel
  const report = await request('/api/commercial/report', 'GET', null, alpha.cookie);
  assert.equal(report.status, 200);
  assert.match(report.text, /Inscription validée/);
  assert.match(report.text, /Recrue Active.*Oui/);
  assert.match(report.text, /Recrue Bloquee.*Non/);
  assert.ok(!/commission|premium|Plan/i.test(report.text), 'CSV sans commission/Premium/plan');
  assert.ok(!report.text.includes('Recrue Beta'), 'CSV cloisonné');

  // Non-commercial et anonyme refusés
  const plain = await login('r1@example.test');
  assert.equal((await request('/api/commercial/stats', 'GET', null, plain.cookie)).status, 403);
  assert.equal((await request('/api/commercial/report', 'GET', null, plain.cookie)).status, 403);
  assert.equal((await request('/api/commercial/stats')).status, 401);
  assert.equal((await request('/api/admin/commercials', 'GET', null, alpha.cookie)).status, 403);

  // Code invalide : refus explicite, aucun compte créé
  const before = users.length;
  const bad = await request('/api/auth/register', 'POST',
    {name:'X', email:'x@example.test', password:'FixturePasswordOnly123', region:'Maritime', commercial_code:'COM-FAUX-9999'});
  assert.equal(bad.status, 400);
  assert.equal(bad.body.error, 'invalid_commercial_code');
  assert.match(bad.body.message, /introuvable/);
  assert.equal(users.length, before, 'aucune inscription silencieuse sans rattachement');

  // Code valide en minuscules : rattachement recruited_by
  const good = await request('/api/auth/register', 'POST',
    {name:'Nouvelle Recrue', email:'new@example.test', password:'FixturePasswordOnly123', region:'Kara', commercial_code:' com-beta-2222 '});
  assert.equal(good.status, 201);
  assert.equal(users.find(u => u.email === 'new@example.test').recruited_by, 3);

  // Sans code : inscription libre toujours possible
  const free = await request('/api/auth/register', 'POST',
    {name:'Libre', email:'libre@example.test', password:'FixturePasswordOnly123', region:'Kara'});
  assert.equal(free.status, 201);
  assert.equal(users.find(u => u.email === 'libre@example.test').recruited_by, null);

  // Admin : liste + rapport consolidé en inscriptions validées, sans commission
  const admin = await login('admin@example.test');
  const list = await request('/api/admin/commercials', 'GET', null, admin.cookie);
  assert.equal(list.status, 200);
  const alphaRow = list.body.find(c => c.commercial_code === 'COM-ALPHA-1111');
  assert.equal(alphaRow.validated_recruits, 1);
  assert.ok(!('premium_recruits' in alphaRow));
  const consolidated = await request('/api/admin/commercials/reports/consolidated', 'GET', null, admin.cookie);
  assert.match(consolidated.text, /Inscriptions validées/);
  assert.ok(!/commission|premium/i.test(consolidated.text));
  const adminReport = await request('/api/admin/commercials/2/report', 'GET', null, admin.cookie);
  assert.match(adminReport.text, /Inscription validée/);
  assert.ok(!adminReport.text.includes('Recrue Beta'));

  // Front : code + lien d'affiliation affichés, pré-remplissage, aucun Premium/commission affiché
  const [indexHtml, appJs, guide] = await Promise.all([
    readFile(new URL('../public/index.html', import.meta.url), 'utf8'),
    readFile(new URL('../public/app.js', import.meta.url), 'utf8'),
    readFile(new URL('../FORMATION_COMMERCIAUX.md', import.meta.url), 'utf8'),
  ]);
  assert.match(indexHtml, /commercialLinkDisplay/);
  assert.match(indexHtml, /Inscriptions validées/);
  assert.match(indexHtml, /aucune commission à payer/);
  assert.ok(!/Clients Premium|commercialPremiumUsers/.test(indexHtml));
  assert.match(appJs, /\?code=\$\{encodeURIComponent\(code\)\}/, 'lien d’affiliation construit');
  assert.match(appJs, /URLSearchParams\(window\.location\.search\)\.get\('code'\)/, 'code pré-rempli depuis le lien');
  assert.match(appJs, /if\(applyCommercialVisibility\(document, ME\)\)\{\n    loadCommercialStats\(\);/, 'dashboard chargé dès la connexion');
  assert.ok(!appJs.includes('_commercialLinkHandled = true'), 'connexion rouverte après déconnexion sur /commercial');
  assert.ok(!/premium_recruits|premiumUsers|Clients Premium/.test(appJs));
  assert.ok(appJs.includes("/^\\/commercial\\/?$/"), 'lien direct /commercial reconnu');
  assert.ok(appJs.includes("history.replaceState(null,'','/commercial')"), 'URL /commercial sur onglet Performance');
  assert.match(guide, /aucune commission/i);
  assert.match(guide, /inscriptions validées/i);
  assert.ok(!/1 000 FCFA|commission estimée|passer Premium|activer Premium/i.test(guide), 'guide sans Premium/commission');

  // Déconnexion depuis le tableau de bord commercial (friction 20 déc. 2026) :
  // section fermée, code/lien/recrues purgés, onglets publics restaurés,
  // retour à l'onglet Acteurs — sans rechargement. Faux DOM minimal.
  const fakeEl = () => {
    const classes = new Set();
    return {style: {}, textContent: '', value: '', innerHTML: '',
      classList: {add: c => classes.add(c), remove: c => classes.delete(c), contains: c => classes.has(c)}};
  };
  const byId = {}; const tabButtons = {}; const sections = {};
  for (const id of ['commercialTab', 'btnAddActor', 'budgetTab', 'costingTab', 'statsTab', 'settingsTab',
    'commercialTotalUsers', 'commercialTotalActors', 'commercialValidatedUsers',
    'commercialCodeDisplay', 'commercialLinkDisplay', 'commercialRecruitsList']) byId[id] = fakeEl();
  for (const tab of ['actors', 'map', 'logistics', 'budget', 'costing', 'stats', 'settings', 'admin', 'commercial']) {
    tabButtons[tab] = fakeEl(); sections[tab] = fakeEl(); byId[tab] = sections[tab];
  }
  const fakeDoc = {
    getElementById: id => byId[id] || null,
    querySelector: sel => tabButtons[sel.match(/data-tab="(\w+)"/)[1]] || null,
    querySelectorAll: sel => sel === '.tabs button' ? Object.values(tabButtons) : Object.values(sections),
  };
  // Arrivée connecté commercial, données chargées
  sections.actors.classList.add('active'); tabButtons.actors.classList.add('active');
  assert.equal(applyCommercialVisibility(fakeDoc, {is_commercial: true}), true);
  byId.commercialCodeDisplay.value = 'COM-ALPHA-1111';
  byId.commercialLinkDisplay.value = 'https://agrireseau.online/?code=COM-ALPHA-1111';
  byId.commercialRecruitsList.innerHTML = '<tr><td>Recrue Active</td></tr>';
  byId.commercialTotalUsers.textContent = '2';
  assert.equal(tabButtons.actors.style.display, 'none', 'onglets publics masqués pour le commercial');
  assert.equal(tabButtons.map.style.display, 'none');
  assert.equal(byId.budgetTab.style.display, 'none');
  assert.equal(byId.btnAddActor.style.display, 'none');
  assert.ok(sections.commercial.classList.contains('active'), 'Performance affichée');
  assert.ok(!sections.actors.classList.contains('active'));
  // Déconnexion : tout est purgé et restauré, sans rechargement
  assert.equal(applyCommercialVisibility(fakeDoc, null), false);
  assert.ok(!sections.commercial.classList.contains('active'), 'section Commercial fermée après déconnexion');
  assert.ok(sections.actors.classList.contains('active'), 'retour à l’onglet public Acteurs');
  assert.ok(tabButtons.actors.classList.contains('active'));
  assert.equal(byId.commercialCodeDisplay.value, '', 'code purgé');
  assert.equal(byId.commercialLinkDisplay.value, '', 'lien purgé');
  assert.ok(!byId.commercialRecruitsList.innerHTML.includes('Recrue Active'), 'recrues purgées');
  assert.equal(byId.commercialTotalUsers.textContent, '0', 'compteurs remis à zéro');
  assert.equal(tabButtons.actors.style.display, '', 'onglets publics restaurés');
  assert.equal(tabButtons.logistics.style.display, '');
  assert.equal(byId.btnAddActor.style.display, '', 'bouton Ajouter un acteur restauré');
  assert.equal(byId.commercialTab.style.display, 'none');
  assert.equal(byId.budgetTab.style.display, 'none', 'onglets membres masqués déconnecté');
  // Reconnexion compte normal puis commercial : états cohérents
  assert.equal(applyCommercialVisibility(fakeDoc, {is_commercial: false}), false);
  assert.equal(byId.budgetTab.style.display, 'inline-block', 'onglets membres restaurés pour un compte normal');
  assert.equal(applyCommercialVisibility(fakeDoc, {is_commercial: true}), true);
  assert.ok(sections.commercial.classList.contains('active'), 'Performance réaffichée à la reconnexion commerciale');

  console.log('PASS: espace commercial — code affiché, lien d’affiliation, rattachement, code invalide refusé, inscriptions validées, zéro commission/Premium, CSV, cloisonnement et déconnexion propre (section fermée, données purgées, onglets restaurés)');
} finally {
  server.closeAllConnections();
  await new Promise(r => server.close(r));
}
