// Visibilité de l'espace commercial AgriRéseau selon l'état de connexion.
//
// Corrige la friction vérifiée le 20 déc. 2026 : après déconnexion depuis le
// tableau de bord commercial, la section Commercial restait affichée avec le
// code, le lien d'affiliation et les recrues chargés jusqu'au rechargement,
// les onglets masqués n'étaient pas restaurés et la connexion ne se rouvrait
// pas sur /commercial. boot() (app.js) appelle applyCommercialVisibility à
// chaque changement d'état (arrivée, connexion, déconnexion) ; la logique est
// isolée ici pour être testée sans navigateur (tests/commercial-space.mjs).

// Onglets publics : visibles par tous, sauf par un compte commercial qui ne
// voit que son tableau de bord Performance. Ces boutons n'ont pas d'id dans
// index.html : on les retrouve par leur data-tab (l'ancien code cherchait des
// ids actorsTab/mapTab/logisticsTab inexistants et ne masquait rien).
const PUBLIC_TABS = ['actors', 'map', 'logistics'];
// Onglets réservés aux comptes connectés non commerciaux (ids présents).
const MEMBER_TABS = ['budgetTab', 'costingTab', 'statsTab', 'settingsTab'];

// Vide le tableau de bord commercial : compteurs, code, lien et recrues ne
// doivent jamais rester affichés après une déconnexion.
export function clearCommercialDashboard(doc) {
  for (const id of ['commercialTotalUsers', 'commercialTotalActors', 'commercialValidatedUsers']) {
    const el = doc.getElementById(id);
    if (el) el.textContent = '0';
  }
  for (const id of ['commercialCodeDisplay', 'commercialLinkDisplay']) {
    const el = doc.getElementById(id);
    if (el) el.value = '';
  }
  const recruits = doc.getElementById('commercialRecruitsList');
  if (recruits) {
    recruits.innerHTML = '<tr><td colspan="8" class="muted" style="text-align:center;padding:20px;">Chargement...</td></tr>';
  }
}

// Applique l'état d'interface correspondant à `me` (null si déconnecté).
// Retourne true si le compte est commercial (l'appelant charge alors les
// statistiques), false sinon.
export function applyCommercialVisibility(doc, me) {
  const isCommercial = Boolean(me && me.is_commercial);
  const commercialTab = doc.getElementById('commercialTab');
  const commercialSection = doc.getElementById('commercial');

  for (const tab of PUBLIC_TABS) {
    const button = doc.querySelector(`[data-tab="${tab}"]`);
    if (button) button.style.display = isCommercial ? 'none' : '';
  }
  for (const id of MEMBER_TABS) {
    const button = doc.getElementById(id);
    if (button) button.style.display = me && !isCommercial ? 'inline-block' : 'none';
  }
  if (commercialTab) commercialTab.style.display = isCommercial ? 'inline-block' : 'none';

  const addActorBtn = doc.getElementById('btnAddActor');
  if (addActorBtn) addActorBtn.style.display = isCommercial ? 'none' : '';

  if (isCommercial) {
    // Le commercial ne voit que son tableau de bord Performance.
    doc.querySelectorAll('.tabs button').forEach(b => b.classList.remove('active'));
    doc.querySelectorAll('.tab').forEach(s => s.classList.remove('active'));
    if (commercialTab) commercialTab.classList.add('active');
    if (commercialSection) commercialSection.classList.add('active');
    return true;
  }

  // Déconnecté ou compte normal : purger les données commerciales, fermer la
  // section Commercial et revenir à l'onglet public par défaut si plus
  // aucune section n'est active (cas de la déconnexion depuis Performance).
  clearCommercialDashboard(doc);
  if (commercialTab) commercialTab.classList.remove('active');
  if (commercialSection) commercialSection.classList.remove('active');
  const sections = [...doc.querySelectorAll('.tab')];
  if (!sections.some(s => s.classList.contains('active'))) {
    const actorsTab = doc.querySelector('[data-tab="actors"]');
    if (actorsTab) actorsTab.classList.add('active');
    const actorsSection = doc.getElementById('actors');
    if (actorsSection) actorsSection.classList.add('active');
  }
  return false;
}
