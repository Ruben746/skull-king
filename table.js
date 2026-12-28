'use strict';
/* Le jeu en ligne : la table vue de dessus, la main du joueur, les pouvoirs, les faux joueurs et le chrono.
   Chaque joueur écrit seulement ses cartes posées (p) et ses choix (pw) dans sa fiche ; jeu.js retrouve tout le reste.
   shortcut: les cartes de tous se déduisent de la graine partagée, un joueur qui fouille le code peut tricher ; à revoir si on joue avec des inconnus */
const online = () => !!(G() && G().online);
const tirage = () => ({ players: seq(), c: cards(), ext: !!G().ext, libre: !G().follow, seed: G().seed + '|' + G().game + '|' + rkey(G().r) });
const main0 = () => donne(tirage()).hands[me] || [];
let memo = {};
// où en est la manche, ou null tant que tout le monde n'a pas parié (ou si elle est déjà archivée)
function game() {
  const g = G();
  if (!online() || !g.started || (g.res && g.res[rkey(g.r)])) return null;
  const k = [code, g.t, ...g.seq.map(i => P(i) ? P(i).t : 0)].join();
  if (memo.k !== k) memo = { k, s: turn() ? null : rejoue({ ...tirage(), lead: order()[0], powers: !!g.powers, raw }) };
  return memo.s;
}
// une manche finie est archivée dans la fiche de partie : changer de donneur ensuite ne la touche plus
const snap = () => online() && done() ? { res: { ...G().res, [rkey(G().r)]: Object.fromEntries(seq().map(i => [i, rd(i)])) } } : {};
const late1 = () => { const s = game(); return !!s && ui.ack !== null && s.tricks.length > ui.ack; };

// toutes les cartes sont chargées d'avance, pour qu'aucune n'arrive en retard sur la table
let pile = null;
const charger = () => { pile = pile || [...new Set([...paquet(true).map(c => fichier(c)), 'Tp', 'Te'])].map(n => { const m = new Image(); m.src = src(n); return m; }); };
const ORDRE = ['P', 'T', 'K', 'S', 'X', 'W', 'B', 'F', 'n', 'v', 'j', 'm'];
// couleurs libres : vert, jaune et violet rangés ensemble par numéro, le noir reste à part
const range = h => { const o = c => ORDRE.indexOf(c[0]), g = c => G().follow ? o(c) : Math.min(o(c), ORDRE.indexOf('v')); return [...h].sort((a, b) => g(a) - g(b) || valOf(a) - valOf(b) || o(a) - o(b)); };
// act : action au toucher ; on : cartes levées ; ok : cartes jouables
function mainHtml(h, act = '', on = [], ok = h) {
  const a = range(h), rows = a.length > 8 ? [a.slice(0, Math.ceil(a.length / 2)), a.slice(Math.ceil(a.length / 2))] : [a];
  return `<div class="main" role="group" aria-label="Ma main">${rows.map(r => `<div>${r.map(c => act
    ? `<button class="hc${on.includes(c) ? ' up' : ''}" ${ok.includes(c) ? '' : 'disabled'} data-a="${act}" data-i="${c}" aria-label="${nomCarte(c)}" aria-pressed="${on.includes(c)}">${carte(c)}</button>`
    : `<span class="hc" role="img" aria-label="${nomCarte(c)}">${carte(c)}</span>`).join('')}</div>`).join('')}</div>`;
}
const EFFET = {
  P1: 'S’il gagne, tu choisis qui commence le pli suivant.', P2: 'S’il gagne, tu pioches 2 cartes et tu en jettes 2.', P3: 'S’il gagne, tu paries 0, 10 ou 20 points.',
  P4: 'S’il gagne, tu vois les cartes non distribuées.', P5: 'S’il gagne, tu peux changer ton pari de 1.', T: 'Pirate ou fuite, à toi de voir.',
  K: 'Bat tout, sauf les sirènes.', S: 'Bat le Skull King, perd contre les pirates.', F: 'Perd contre tout.', B: 'Alliance avec celui qui gagne : +20 chacun si vos 2 paris sont tenus.',
  X: 'Détruit le pli, personne ne le gagne.', W: 'Annule les cartes spéciales : le plus haut numéro gagne.'
};
const effet = c => c[0] === 'P' && !G().powers ? 'Bat tout, sauf le Skull King.' : EFFET[c] || !suitOf(c) && EFFET[c[0]] || '';
const CHRONO = 30, TEMPO = window.SK_TEMPO || 1; // TEMPO : accélère les tests
const actor = s => s.ask ? s.ask.i : s.turn;

V.table = () => {
  const s = game(), ps = seq(), n = ps.length, g = G(), old = ui.ack === null ? s.tricks.length : ui.ack, show = old < s.tricks.length ? s.tricks[old] : null;
  const plays = show ? show.plays : s.plays, last = !show && ui.last && s.tricks.length ? s.tricks[s.tricks.length - 1] : null;
  const mine = ps.indexOf(me), wonAt = i => s.tricks.slice(0, old).filter(t => t.who === i).length, now = show ? '' : actor(s), my = now === me;
  const pos = (i, rx, ry) => { const a = (90 + 360 * ((ps.indexOf(i) - mine + n) % n) / n) * Math.PI / 180; return `left:${(50 + rx * Math.cos(a)).toFixed(1)}%;top:${(50 + ry * Math.sin(a)).toFixed(1)}%`; };
  const pari = i => { const x = raw(i), b = x.b + s.a[i]; return i === me || openBids() ? `${wonAt(i)}/${b}` : pl(wonAt(i), 'pli'); };
  const led = demande(plays), T = Date.now();
  const cartes = (last ? last.plays : plays).map((p, k) => {
    const id = rkey(g.r) + ':' + (last ? 'l' : old) + ':' + p.i; if (!fresh[id]) { fresh[id] = T; if (!last) bruitCarte(p.c, p.as); }
    const age = T - fresh[id], win = (show || last) && (show || last).win === k;
    return `<div class="tc${win ? ' win' : ''}${show && ui.take ? ' take' : ''}${age < 500 && !last ? ' new' : ''}" style="${pos(p.i, 20, 20)};${(p.i === me ? pos(me, 0, 62) : pos(p.i, 38, 40)).replace('left', '--sx').replace('top', '--sy')};--r:${(ps.indexOf(p.i) * 37 + k * 11) % 17 - 8}deg;${show && ui.take && show.who ? pos(show.who, 42, 42).replace('left', '--x').replace('top', '--y') : ''}" role="img" aria-label="${nm(p.i)} : ${nomCarte(p.c, p.as)}">${carte(p.c, p.as)}</div>`;
  }).join('');
  const seen = show || last, bonus = t => [10, 20, 20, 30, 40, 0].reduce((a, v, k) => a + v * t.w[k], 0);
  const verdict = t => t.who ? `${t.who === me ? 'Tu remportes' : nm(t.who) + ' remporte'} le pli${bonus(t) ? `, +${bonus(t)}` : ''}${t.beast === 'W' ? ' grâce à la Baleine' : ''}` : t.beast === 'X' ? 'Le Kraken détruit le pli' : 'La Baleine emporte tout, pli perdu';
  const say = seen ? (last ? 'Dernier pli : ' : '') + verdict(seen)
    : s.ask ? (my ? `${NOM[s.ask.k]} : ${s.ask.k === 'P4' ? 'regarde bien' : 'à toi de choisir'}` : `${nm(s.ask.i)} utilise ${NOM[s.ask.k]}`)
    : my ? (led && g.follow ? `À toi ! Couleur demandée : ${SUIT[led]}` : s.plays.length ? 'À toi ! Joue ce que tu veux' : 'À toi de lancer le pli') : `${nm(now)} réfléchit…`;
  const hand = s.hands[me] || [], ok = my && !s.ask ? permises(hand, s.plays, g.follow) : hand, pick = my && !s.ask && ok.includes(ui.pick) ? ui.pick : '';
  const x = s.ask, ask = my && x ? x.k : '';
  const b = raw(me).b + s.a[me], big = (a, d, t, sub = '') => `<button data-a="${a}" data-d="${d}">${t}${sub ? `<small>${sub}</small>` : ''}</button>`;
  const panel = ask === 'P1' ? `<p>Qui commence le pli suivant ?</p><div class="opts">${ps.map(i => `<button data-a="rosie" data-i="${esc(i)}">${nm(i)}</button>`).join('')}</div>`
    : ask === 'P3' ? `<p>Combien paries-tu que ton pari sera tenu ? (${wonAt(me)} sur ${b})</p><div class="opts">${[0, 10, 20].map(v => big('pouvoir', v, v ? '±' + v : 'Rien')).join('')}</div>`
    : ask === 'P4' ? `<p>${s.stock.length} cartes ne sont pas en jeu :</p><div class="stock">${range(s.stock).map(c => `<span role="img" aria-label="${nomCarte(c)}">${carte(c)}</span>`).join('')}</div>${btn('pouvoir', 'C’est vu', 'go', 'data-d="1"')}`
    : ask === 'P5' ? `<p>Pari de ${raw(me).b}, déjà ${pl(wonAt(me), 'pli')} : tu changes ton pari ?</p><div class="opts">${[-1, 0, 1].map(v => `<button data-a="pouvoir" data-d="${v}" ${raw(me).b + v < 0 || raw(me).b + v > cards() ? 'disabled' : ''}>${v ? sg(v) : 'Je garde'}</button>`).join('')}</div>` : '';
  const k = ask === 'P2' ? s.drawn.length : 0, drop = k ? ui.drop.filter(c => hand.includes(c)) : [];
  const foot = k ? btn('jeter', drop.length === k ? `Jeter ${k > 1 ? 'ces 2 cartes' : 'cette carte'}` : `Choisis ${pl(k, 'carte')} à jeter`, 'go', drop.length === k ? '' : 'disabled')
    : pick === 'T' ? `<div class="opts">${btn('jouer', 'En pirate', 'go', 'data-i="p"')}${btn('jouer', 'En fuite', 'go', 'data-i="e"')}</div>`
    : pick ? btn('jouer', 'Jouer : ' + nomCarte(pick))
    : `<p class="tip">${my && !s.ask ? 'Touche une carte pour la choisir.' : ''}</p>`;
  return bar(s.tricks.length && !show ? `<button class="prev" data-a="dernier" aria-pressed="${!!last}">${last ? 'Fermer' : 'Dernier pli'}</button>` : '') + `<div class="jeu"><h1 tabindex="-1" class="vh">Table de jeu</h1>
<div class="tapis t${n}"><div class="bois"></div>${ps.filter(i => i !== me).map(i => `<div data-j="${esc(i)}" class="seat2${i === now ? ' on' : ''}" style="${pos(i, 38, 40)}">${flag(face(i))}<b>${nm(i)}</b><small>${pari(i)}</small></div>`).join('')}
${cartes || (show ? '' : `<p class="mid">Pli ${Math.min(s.tricks.length + 1, cards())} sur ${cards()}</p>`)}</div>
<div data-j="${esc(me)}" class="moi${my ? ' on' : ''}">${flag(face(me))}<b>Pari ${b}</b><b>Plis ${wonAt(me)}</b>${s.w[me].some(Boolean) ? `<b>+${[10, 20, 20, 30, 40, 0].reduce((a, v, q) => a + v * s.w[me][q], 0)}</b>` : ''}${g.clock && now ? `<span class="sec" id="sec" aria-hidden="true"></span>` : ''}${reac()}</div>
<p class="dit" role="status">${say}</p>
${panel ? `<div class="pan">${panel}</div>${ask === 'P5' && hand.length ? mainHtml(hand) : ''}` : mainHtml(hand, k ? 'garder' : 'choisir', k ? drop : [pick], ok)}
<div class="bas">${pick && effet(pick) ? `<p class="tip">${effet(pick)}</p>` : ''}${panel ? '' : foot}</div></div>`;
};
const fresh = {};

const poser = (i, [c, as]) => put({ p: [...(raw(i).p || []), [c, as]] }, i);
const user = (i, t, v) => put({ pw: { ...raw(i).pw, [t]: v } }, i);
const agir = (s, i) => s.ask ? user(i, s.ask.t, choix(s, i, raw(i).b)) : poser(i, coup(s, i, raw(i).b, G().follow));
Object.assign(A, {
  online(i) { write('g', { online: i === '1' }); }, ext(i) { write('g', { ext: i === '1' }); }, follow(i) { if (!game()) write('g', { follow: i === '1' }); }, clock(i) { write('g', { clock: i === '1' }); },
  choisir(c) { if (ui.pick === c && c !== 'T') A.jouer(); else ui.pick = c; },
  jouer(as = '') { const s = game(), c = ui.pick; if (!s || late1() || s.ask || s.turn !== me || !permises(s.hands[me], s.plays, G().follow).includes(c)) return; ui.pick = ''; ui.last = false; poser(me, [c, c === 'T' ? as : '']); },
  garder(c) { const k = game().drawn.length; ui.drop = ui.drop.includes(c) ? ui.drop.filter(x => x !== c) : [...ui.drop, c].slice(-k); },
  jeter() { const s = game(), d = ui.drop; ui.drop = []; user(me, s.ask.t, d); },
  rosie(i) { user(me, game().ask.t, i); },
  pouvoir(_, v) { user(me, game().ask.t, v); },
  dernier() { ui.last = !ui.last; }
});

/* Donne : les cartes arrivent une à une du paquet. Si l'écran se redessine entre-temps, l'animation reprend où elle en était. */
let donneK = '', donneT = 0;
function distribue() {
  const g = G(), k = online() && g.started ? code + g.game + ':' + rkey(g.r) : '';
  if (k !== donneK) { donneK = k; donneT = performance.now(); if (k) bruit('donne'); }
  const cs = k ? [...app.querySelectorAll('.in .main .hc')] : [], e = performance.now() - donneT, pas = Math.min(120, 1200 / cs.length) * TEMPO, d = 450 * TEMPO;
  if (!cs.length || e > pas * cs.length + d || matchMedia('(prefers-reduced-motion:reduce)').matches) return;
  cs.map(c => c.getBoundingClientRect()).forEach((r, n) => {
    const x = innerWidth / 2 - r.x - r.width / 2;
    cs[n].animate([{ transform: `translate(${x}px,-180px) rotate(-140deg) scale(.5)`, opacity: 0 }, { opacity: 1, offset: .35 }, { transform: 'none' }], { duration: d, delay: n * pas, fill: 'backwards', easing: 'cubic-bezier(.2,.8,.3,1)' }).currentTime = e;
  });
}

/* Rythme : chaque pli fini reste affiché, puis part chez le gagnant. Ensuite seulement on continue. */
let showT = 0, showK = '', playT = 0, t0 = 0, tk = '';
function rythme() {
  if (online()) charger();
  const s = game();
  if (!s) { clearTimeout(showT); clearTimeout(playT); showK = ''; tk = ''; return; }
  if (ui.ack === null) ui.ack = s.tricks.length;
  // téléphone revenu après plusieurs plis : on ne montre que le dernier
  if (s.tricks.length - ui.ack > 1) { ui.ack = s.tricks.length - 1; ui.take = false; }
  const k = rkey(G().r) + ui.ack + ui.take + (s.tricks.length > ui.ack);
  if (s.tricks.length > ui.ack && showK !== k) {
    showK = k; clearTimeout(showT);
    showT = setTimeout(() => { if (ui.take) { ui.take = false; ui.ack++; } else { ui.take = true; const t = s.tricks[ui.ack]; bruit(t && t.who === me ? 'gagne' : 'ramasse'); } draw(); }, (ui.take ? 600 : 2300) * TEMPO);
  }
  clearTimeout(playT);
  if (s.done || s.tricks.length > ui.ack) return;
  const i = actor(s), key2 = [rkey(G().r), s.tricks.length, s.plays.length, i, s.ask ? s.ask.k : ''].join();
  if (key2 !== tk) { tk = key2; t0 = Date.now(); if (i === me) { bruit('tour'); if (navigator.vibrate) navigator.vibrate(40); } }
  // le téléphone du 1er vrai joueur fait jouer les bots ; s'il dort, un autre prend le relais
  const rang = seq().filter(q => !P(q).bot).indexOf(me), bot = P(i) && P(i).bot;
  const at = bot ? (1300 + rang * 6000) * TEMPO : !G().clock ? 0 : i === me ? CHRONO * 1000 : (CHRONO + 4 + rang * 4) * 1000;
  if (at) playT = setTimeout(() => { const n = game(); if (n && !n.done && actor(n) === i && !late1()) agir(n, i); }, Math.max(50, t0 + at - Date.now()));
}
setInterval(() => { const e = document.getElementById('sec'); if (e) e.textContent = Math.max(0, Math.ceil(CHRONO - (Date.now() - t0) / 1000)) + ' s'; }, 250);
