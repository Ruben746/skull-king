'use strict';
/* Musique de fond et bruitages. Chaque téléphone garde ses propres réglages.
   Musique : « Drunken Sailor », air traditionnel du domaine public. Bruitages : CC0 (Kenney, OpenGameArt). Détails dans README.md */
const VOL = { musique: .11, pose1: .5, pose2: .5, pose3: .5, donne: .5, ramasse: .4, gagne: .5, tour: .16, pari: .5, pirate: .22, roi: .5, kraken: .55, vague: .4, score: .4 };
const BOUCLE = [.3, 92.215]; // début et fin de la boucle dans musique.mp3, en secondes
let ac = null, piste = null; const sons = {};
// autour d'une même table, une seule musique : par défaut, elle joue sur le téléphone qui a créé la partie
const sonOn = k => { const v = (store.get('son') || {})[k]; return v === undefined ? k === 'bruits' || store.get('cree') === code : v; };
const charge = n => sons[n] = sons[n] || fetch(`sons/${n}.mp3?v=2`).then(r => { if (!r.ok) throw r.status; return r.arrayBuffer(); }).then(b => new Promise((ok, non) => ac.decodeAudioData(b, ok, non))).catch(() => { delete sons[n]; });
const branche = (b, n) => { const s = ac.createBufferSource(), g = ac.createGain(); s.buffer = b; g.gain.value = VOL[n]; s.connect(g); g.connect(ac.destination); return { s, g }; };
function bruit(n) {
  if (!ac || ac.state !== 'running' || document.hidden || !sonOn('bruits')) return;
  charge(n).then(b => { if (b && ac) branche(b, n).s.start(); });
}
const CRI = { P: 'pirate', K: 'roi', X: 'kraken', W: 'vague', S: 'vague' };
function bruitCarte(c, as) { bruit('pose' + (1 + Math.floor(Math.random() * 3))); const n = CRI[kind(c, as)]; if (n) bruit(n); }
// lance ou arrête la musique selon les réglages
function musique() {
  const on = !!(ac && code && G() && sonOn('musique'));
  if (on && !piste) { const moi = piste = {}; charge('musique').then(b => { if (piste !== moi) return; if (!b) { piste = null; return; } Object.assign(moi, branche(b, 'musique')); moi.s.loop = true; [moi.s.loopStart, moi.s.loopEnd] = BOUCLE; moi.s.start(); }); }
  if (!on && piste) { if (piste.s) piste.s.stop(); piste = null; }
}
// les navigateurs n'autorisent le son qu'après un toucher ; iPhone le coupe aussi après un appel
const relance = () => { if (ac && !document.hidden && ac.state !== 'running') ac.resume().catch(() => {}); };
function reveil() {
  const C = window.AudioContext || window.webkitAudioContext; if (!C) return;
  if (!ac) { if (navigator.audioSession) navigator.audioSession.type = 'ambient'; ac = new C(); ac.onstatechange = relance; Object.keys(VOL).filter(n => n !== 'musique').forEach(charge); }
  relance(); musique();
  // après une veille ou un appel, le son peut rester bloqué : si son horloge n'avance pas, on repart à neuf au toucher suivant
  const moi = ac, t = ac.currentTime;
  setTimeout(() => { if (ac === moi && !document.hidden && ac.currentTime === t) { ac.onstatechange = null; ac.close(); ac = piste = null; } }, 700);
}
['touchend', 'click', 'keydown'].forEach(e => document.addEventListener(e, reveil, true));
document.addEventListener('visibilitychange', () => { if (ac && document.hidden) ac.suspend(); else relance(); });
const reglageSon = () => `<h2>Son, sur ce téléphone</h2><div class="pick">${[['musique', 'Musique', 'en marche, tout bas', 'coupée'], ['bruits', 'Bruitages', 'en marche', 'coupés']].map(([k, t, oui, non]) => `<button data-a="son" data-i="${k}" aria-pressed="${sonOn(k)}"><b>${t}</b><small>${sonOn(k) ? oui : non}</small></button>`).join('')}</div>`;
A.son = k => store.set('son', { ...store.get('son'), [k]: !sonOn(k) });
