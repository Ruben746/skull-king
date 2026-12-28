'use strict';
/* Moteur du jeu en ligne, sans affichage. Tout se rejoue à partir de la graine et des cartes posées par chacun,
   donc chaque téléphone retrouve exactement la même partie.
   Cartes : v1..v14 vert, m violet, j jaune, n noir (atout) ; F1-5 fuite, P1-5 pirates, T tigresse, K Skull King,
   S1-2 sirènes, X kraken, W baleine, B1-2 butin. Une carte posée = { i: joueur, c: carte, as: 'p' ou 'e' (tigresse) }. */
const paquet = ext => [
  ...['v', 'm', 'j', 'n'].flatMap(s => Array.from({ length: 14 }, (_, k) => s + (k + 1))),
  'F1', 'F2', 'F3', 'F4', 'F5', 'P1', 'P2', 'P3', 'P4', 'P5', 'T', 'K', 'S1', 'S2', ...(ext ? ['X', 'W', 'B1', 'B2'] : [])
];
const suitOf = c => /^[vmjn]\d/.test(c) ? c[0] : '', valOf = c => +c.slice(1);
// N numéro, E fuite (ou butin, ou tigresse en fuite), P pirate, S sirène, K, X kraken, W baleine
const kind = (c, as) => suitOf(c) ? 'N' : c === 'T' ? (as === 'p' ? 'P' : 'E') : c[0] === 'F' || c[0] === 'B' ? 'E' : c[0];

function melange(cards, seed) {
  let h = 1779033703;
  for (const ch of seed) { h = Math.imul(h ^ ch.charCodeAt(0), 3432918353); h = h << 13 | h >>> 19; }
  const next = () => { h = h + 0x6D2B79F5 | 0; let t = Math.imul(h ^ h >>> 15, 1 | h); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  const a = [...cards];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(next() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

// couleur du pli : la 1re carte qui n'est pas une fuite décide (sert seulement quand il faut suivre la couleur)
const demande = plays => { const p = plays.find(x => kind(x.c, x.as) !== 'E'); return p ? suitOf(p.c) : ''; };
// cartes jouables : toutes, sauf si la partie oblige à suivre la couleur (les spéciales restent permises)
const permises = (hand, plays, suivre) => { const d = suivre && demande(plays); return d && hand.some(c => suitOf(c) === d) ? hand.filter(c => !suitOf(c) || suitOf(c) === d) : hand; };

// qui gagne sans monstre : renvoie la place dans plays. libre : le plus gros numéro gagne, toutes couleurs confondues (égalité : le 1er posé)
function meilleur(plays, libre) {
  const ks = plays.map(p => kind(p.c, p.as)), at = k => ks.indexOf(k);
  if (at('S') >= 0 && at('K') >= 0) return at('S');
  for (const k of ['K', 'P', 'S']) if (at(k) >= 0) return at(k);
  const first = at('N'); if (first < 0) return 0;
  const led = suitOf(plays[first].c), force = p => { const s = suitOf(p.c); return s === 'n' ? 100 + valOf(p.c) : libre || s === led ? valOf(p.c) : 0; };
  return plays.reduce((b, p, k) => force(p) > force(plays[b]) ? k : b, first);
}
/* win = place du gagnant (-1 : pli détruit), next = qui commence ensuite, w = bonus gagnés (ordre de BONUS), allies = butins */
function juge(plays, libre) {
  const ks = plays.map(p => kind(p.c, p.as)), x = ks.indexOf('X'), b = ks.indexOf('W');
  const beast = x < 0 && b < 0 ? '' : x > b ? 'X' : 'W', w = [0, 0, 0, 0, 0, 0], count = f => plays.filter(f).length;
  let win = meilleur(plays, libre);
  if (beast === 'X') return { win: -1, next: plays[win].i, beast, w, allies: [] };
  if (beast === 'W') {
    win = plays.reduce((m, p, k) => ks[k] === 'N' && (m < 0 || valOf(p.c) > valOf(plays[m].c)) ? k : m, -1);
    if (win < 0) return { win, next: plays[b].i, beast, w, allies: [] };
  }
  w[0] = count(p => ['v14', 'm14', 'j14'].includes(p.c)); w[1] = count(p => p.c === 'n14');
  const allies = [];
  if (!beast) {
    const k = ks[win], n = t => ks.filter(y => y === t).length;
    if (k === 'P') w[2] = n('S'); if (k === 'K') w[3] = n('P'); if (k === 'S') w[4] = n('K');
    plays.forEach(p => { if (p.c[0] === 'B' && p.i !== plays[win].i) allies.push([p.i, plays[win].i]); });
  }
  return { win, next: plays[win].i, beast, w, allies };
}

function donne({ players, c, ext, seed }) {
  const d = melange(paquet(ext), seed), hands = {};
  players.forEach((i, k) => { hands[i] = d.slice(k * c, (k + 1) * c); });
  return { hands, stock: d.slice(players.length * c) };
}
/* raw(i) = { b: pari, p: [[carte, as], …], pw: { n° du pli: choix du pouvoir, h: Harry } }
   Renvoie où en est la manche : turn (qui joue), ask (qui doit utiliser son pouvoir), ou done + res. */
function rejoue({ players, lead, c, ext, seed, powers, libre, raw }) {
  const { hands, stock } = donne({ players, c, ext, seed }), z = v => Object.fromEntries(players.map(i => [i, v()]));
  const s = { hands, stock, tricks: [], plays: [], lead, turn: '', ask: null, won: z(() => 0), w: z(() => [0, 0, 0, 0, 0, 0]), a: z(() => 0), done: false, res: null, bet: null };
  const allies = []; let harry = '';
  for (let t = 0; t < c; t++) {
    const at = players.indexOf(s.lead), o = players.map((_, k) => players[(at + k) % players.length]);
    s.plays = [];
    for (const i of o) {
      const q = (raw(i).p || [])[t];
      if (!q || !hands[i].includes(q[0])) { s.turn = i; return s; }
      hands[i] = hands[i].filter(x => x !== q[0]); s.plays.push({ i, c: q[0], as: q[1] || '' });
    }
    const j = juge(s.plays, libre), who = j.win < 0 ? '' : s.plays[j.win].i, card = who && s.plays[j.win].c;
    s.tricks.push({ ...j, who, plays: s.plays }); s.plays = []; s.lead = j.next;
    if (!who) continue;
    s.won[who]++; j.w.forEach((n, k) => { s.w[who][k] += n; }); allies.push(...j.allies);
    if (!powers || card[0] !== 'P' || j.beast) continue;
    if (card === 'P5') { harry = who; continue; }
    // au dernier pli, seuls Rascal et Harry servent encore à quelque chose
    if (card !== 'P3' && (t === c - 1 || (card !== 'P1' && !stock.length))) continue;
    if (card === 'P2') { s.drawn = stock.splice(0, 2); hands[who].push(...s.drawn); }
    const v = (raw(who).pw || {})[t];
    if (v === undefined) { s.ask = { i: who, k: card, t }; return s; }
    if (card === 'P1' && players.includes(v)) s.lead = v;
    if (card === 'P2') { hands[who] = hands[who].filter(x => !v.includes(x)); s.drawn = null; }
    if (card === 'P3') s.bet = { i: who, v: +v || 0 };
  }
  if (harry) {
    const v = (raw(harry).pw || {}).h;
    if (v === undefined) { s.ask = { i: harry, k: 'P5', t: 'h' }; return s; }
    s.a[harry] = +v || 0;
  }
  const juste = i => raw(i).b + s.a[i] === s.won[i];
  allies.forEach(([i, j]) => { if (juste(i) && juste(j)) { s.w[i][5]++; s.w[j][5]++; } });
  s.done = true;
  s.res = Object.fromEntries(players.map(i => [i, { b: raw(i).b, a: s.a[i], n: s.won[i], w: s.w[i],
    x: [10, 20, 20, 30, 40, 20].reduce((m, v, k) => m + v * s.w[i][k], 0) + (s.bet && s.bet.i === i ? (juste(i) ? 1 : -1) * s.bet.v : 0), ok: true }]));
  return s;
}

/* Faux joueurs et temps écoulé : toujours le même choix pour la même situation, quel que soit le téléphone qui joue. */
const force = (c, as) => ({ N: suitOf(c) === 'n' ? 14 + valOf(c) : valOf(c), E: 0, X: 20, W: 19, S: 30, P: 31, K: 33 })[kind(c, as)];
function coup(s, i, b, suivre) {
  const need = b - s.won[i], end = s.plays.length === Object.keys(s.hands).length - 1;
  const opts = permises(s.hands[i], s.plays, suivre).flatMap(c => c === 'T' ? [[c, 'p'], [c, 'e']] : [[c, '']]).sort((x, y) => force(...x) - force(...y) || (x[0] < y[0] ? -1 : 1));
  const wins = opts.filter(([c, as]) => { const all = [...s.plays, { i, c, as }]; return juge(all, !suivre).win === all.length - 1; }), lose = opts.filter(o => !wins.includes(o));
  if (need > 0) return wins.length ? wins[end ? 0 : wins.length - 1] : opts[0];
  return lose.length ? lose[lose.length - 1] : opts[0];
}
function mise(hand, n, no) {
  const p = c => ({ K: .95, P: .8, S: .6, E: c === 'T' ? .8 : 0, X: 0, W: 0, N: suitOf(c) === 'n' ? (valOf(c) > 9 ? .85 : valOf(c) > 4 ? .5 : .2) : Math.max(0, valOf(c) - 10) * .15 })[kind(c)];
  const b = Math.min(hand.length, Math.round(hand.reduce((a, c) => a + p(c), 0) * Math.min(1, 4.5 / (n + 1))));
  return b === no ? (b ? b - 1 : 1) : b;
}
function choix(s, i, b) {
  const { k } = s.ask, need = b - s.won[i], left = [...s.hands[i]].sort((x, y) => force(x) - force(y) || (x < y ? -1 : 1));
  if (k === 'P1') return i;
  if (k === 'P2') return need > 0 ? left.slice(0, s.drawn.length) : left.slice(-s.drawn.length);
  if (k === 'P3') return need >= 0 && need <= 1 ? 10 : 0;
  if (k === 'P5') { const total = Object.values(s.won).reduce((x, y) => x + y, 0), d = Math.sign(-need); return b + d < 0 || b + d > Math.max(total, b) ? 0 : d; }
  return 1;
}
