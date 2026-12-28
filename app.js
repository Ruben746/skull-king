'use strict';
/* Un téléphone par joueur, sans serveur à nous.
   Chaque joueur écrit sa fiche (p-<id>), tout le monde partage la fiche de partie (g).
   Les fiches passent, chiffrées avec le code de la partie, par des relais MQTT publics.
   Tout l'affichage se déduit de ces fiches : aucun téléphone n'est indispensable. */
const app = document.getElementById('app');
const BROKERS = window.SK_BROKERS || [
  // port 443 : passe aussi sur les réseaux qui bloquent les autres ports
  ['wss://public.cloud.shiftr.io:443', { protocolVersion: 4, username: 'public', password: 'public' }],
  ['wss://broker.emqx.io:8084/mqtt', {}],
  ['wss://broker.hivemq.com:8884/mqtt', {}]
];
const ABC = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const rnd = n => Array.from(crypto.getRandomValues(new Uint8Array(n)), x => ABC[x % ABC.length]).join('');
const store = {
  get(k) { try { return JSON.parse(localStorage.getItem('sk-' + k)); } catch (e) { return null; } },
  set(k, v) { try { localStorage.setItem('sk-' + k, JSON.stringify(v)); } catch (e) {} }
};

let code = '', me = '', D = {}, key, topic, late = false;
// état propre à ce téléphone
let ui = {};
const resetUi = () => { ui = { sel: null, show: false, menu: false, sure: '', msg: '', ack: null, take: false, pick: '', drop: [], last: false }; };
resetUi();

/* ---------- synchronisation ---------- */
const net = [];
const text = new TextEncoder();
const sha = async s => new Uint8Array(await crypto.subtle.digest('SHA-256', text.encode(s)));
const enc = async o => {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const c = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, text.encode(JSON.stringify(o))));
  const out = new Uint8Array(12 + c.length); out.set(iv); out.set(c, 12); return out;
};
const dec = async b => JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b.slice(0, 12) }, key, b.slice(12))));
// compteur de version, puis ordre du texte : tous les téléphones tranchent pareil
const newer = (a, b) => !b || a.t > b.t || (a.t === b.t && JSON.stringify(a) > JSON.stringify(b));
const persist = () => { store.set('room-' + code, { me, D }); store.set('last', code); };

async function push(n) {
  const c = net[n];
  if (!c.ready || !c.mq.connected) return;
  for (const id of Object.keys(D)) if (newer(D[id], c.seen[id])) {
    c.seen[id] = D[id];
    const body = await enc(D[id]);
    c.mq.publish(topic + '/' + id, body, { qos: 1, retain: true, properties: { messageExpiryInterval: 172800 } });
  }
}
const pushAll = () => net.forEach((_, n) => push(n));
// les derniers réglages utilisés sur ce téléphone servent à la prochaine partie créée ici
const REGLES = ['online', 'ext', 'follow', 'clock', 'open', 'powers', 'mode'];
function write(id, patch) { D[id] = { ...D[id], ...patch, t: (D[id] ? D[id].t : 0) + 1 }; if (id === 'g') store.set('regles', Object.fromEntries(REGLES.map(k => [k, D.g[k]]))); persist(); pushAll(); draw(); }

async function open(c) {
  net.forEach(x => x.mq.end(true)); net.length = 0;
  code = c; resetUi(); late = false;
  const s = store.get('room-' + c) || {}; me = s.me || ''; D = s.D || {};
  topic = 'skullparis/' + Array.from((await sha('salon:' + c)).slice(0, 12), x => x.toString(16).padStart(2, '0')).join('');
  key = await crypto.subtle.importKey('raw', await sha('cle:' + c), 'AES-GCM', false, ['encrypt', 'decrypt']);
  if (location.hash.slice(1) !== c) history.replaceState(null, '', '#' + c);
  BROKERS.forEach(([url, opts], n) => {
    const mq = mqtt.connect(url, { protocolVersion: 5, clean: true, reconnectPeriod: 2500, connectTimeout: 12000, keepalive: 25, clientId: 'sk' + rnd(14), ...opts });
    const x = net[n] = { mq, seen: {}, ready: false };
    mq.on('connect', () => {
      x.seen = {}; x.ready = false;
      mq.subscribe(topic + '/+', { qos: 1 });
      // on laisse arriver ce que le relais a gardé avant d'envoyer ce qui lui manque
      setTimeout(() => { x.ready = true; push(n); }, 1200);
      draw();
    });
    mq.on('close', () => { x.ready = false; draw(); });
    mq.on('error', () => {});
    mq.on('message', async (tp, buf) => {
      const id = tp.slice(topic.length + 1); let d;
      try { d = await dec(new Uint8Array(buf)); } catch (e) { return; }
      if (net[n] !== x || !d || typeof d.t !== 'number') return;
      x.seen[id] = d;
      if (newer(d, D[id])) { D[id] = d; persist(); draw(); pushAll(); }
      else if (newer(D[id], d)) push(n);
    });
  });
  setTimeout(() => { late = true; draw(); }, 10000);
  draw();
}

/* ---------- règles ---------- */
const G = () => D.g, P = id => D['p-' + id];
const seq = () => {
  const g = G(), known = Object.keys(D).filter(k => k.startsWith('p-')).map(k => k.slice(2));
  if (g.started) return g.seq;
  const first = g.seq.filter(P), rest = known.filter(i => !first.includes(i)).sort((a, b) => P(a).at - P(b).at || (a < b ? -1 : 1));
  return [...first, ...rest].filter(i => !g.out.includes(i)).slice(0, 8);
};
// le capitaine a créé la partie : lui seul la règle et la relance. Partie d'avant cette règle, ou capitaine retiré : le 1er joueur arrivé
const hote = () => { const s = seq().filter(i => P(i) && !P(i).bot), h = G().hote; return s.includes(h) ? h : s.sort((a, b) => P(a).at - P(b).at || (a < b ? -1 : 1))[0]; };
const chef = () => me === hote();
const RESERVE = new Set(['up', 'kick', 'bot', 'first', 'mode', 'online', 'ext', 'follow', 'clock', 'open', 'powers', 'start', 'next', 'again', 'jump', 'dealer', 'restart', 'fresh']);
const attente = t => `<button class="go" disabled>${t}</button>`;
const N = () => seq().length, nm = i => esc((P(i) && P(i).name) || 'Joueur');
// chacun son avatar : le 1er arrivé garde celui qu'il a choisi, les autres (robots, choix en double) prennent le 1er libre
const avOk = i => Number.isInteger((P(i) || {}).av) && !!PIRATES[P(i).av];
const faces = () => {
  const s = seq(), f = {}, at = i => (P(i) || {}).at || 0, libre = a => !Object.values(f).includes(a);
  [...s].sort((a, b) => at(a) - at(b) || (a < b ? -1 : 1)).forEach(i => { if (avOk(i) && libre(P(i).av)) f[i] = P(i).av; });
  s.forEach(i => { if (!(i in f)) f[i] = PIRATES.findIndex((_, a) => libre(a)); });
  return f;
};
const face = i => faces()[i] || 0;
const rounds = () => MODES[G().mode][2];
// 70 cartes dans le paquet, 74 avec l'extension en ligne
const cards = (r = G().r) => Math.min(rounds()[r], Math.floor((G().online && G().ext ? 74 : 70) / N()));
const order = () => { const s = seq(), d = (G().first + G().r) % s.length; return s.map((_, i) => s[(d + i) % s.length]); };
const rkey = r => r + '.' + (G().tries[r] || 0);
const raw = (i, r = G().r) => { const p = P(i); return (p && p.game === G().game && p.rounds && p.rounds[rkey(r)]) || {}; };
// ce que le joueur a noté, ou en ligne ce que la table a compté pour lui
const rd = (i, r = G().r) => {
  if (!online()) return raw(i, r);
  const res = G().res && G().res[rkey(r)]; if (res) return res[i] || {};
  const s = r === G().r ? game() : null, b = raw(i, r).b;
  return !s ? { b } : s.done ? s.res[i] : { b, a: s.a[i], n: s.won[i], w: s.w[i] };
};
const has = v => typeof v === 'number';
const put = (patch, id = me) => {
  const p = P(id), g = G().game, old = p.game === g ? p.rounds : {};
  write('p-' + id, { game: g, rounds: { ...old, [rkey(G().r)]: { ...raw(id), ...patch } } });
};
const sum = (ids, f) => ids.reduce((a, i) => a + (+f(i) || 0), 0);
// 10 points, moins 10 par pli d'écart (1 d'écart = 0, 2 = -10), bonus toujours comptés
const pts = x => 10 - 10 * Math.abs(bid(x) - x.n) + (+x.x || 0);
// w = nombre de chaque carte bonus gagnée, x = total des points bonus (le reste = « autres points »)
const won = x => BONUS.map((_, k) => +(x.w && x.w[k]) || 0);
const cardPts = x => won(x).reduce((a, n, k) => a + n * BONUS[k][2] * 10, 0);
const loot = x => {
  const h = won(x).map((n, k) => n ? `<span>${ART[k]}<i>${BONUS[k][0]}${n > 1 ? ' ×' + n : ''}</i></span>` : '').join(''), o = (+x.x || 0) - cardPts(x);
  return h || o ? `<span class="loot">${h}${o ? `<i>autres points ${sg(o)}</i>` : ''}</span>` : '';
};
// exemplaires dans le jeu, comptés pour toute la table : 5 pirates + la Tigresse ; chacun des 2 butins rapporte à 2 joueurs, donc 4
const DECK = [3, 1, 2, 6, 1, 4];
const taken = (k, r) => sum(seq(), i => won(rd(i, r))[k]);
// un joueur ne peut pas non plus toucher 2 fois le même butin
const isFull = k => taken(k) >= DECK[k] || (k === 5 && won(rd(me))[5] >= 2);
const tooMany = r => DECK.map((max, k) => [k, taken(k, r), max]).filter(([, n, max]) => n > max);
// pari après Harry le Géant : a = -1 ou +1, gardé à part pour ne pas relancer la règle du dernier parieur
const bid = x => +x.b + (+x.a || 0);
const said = x => x.a ? `${x.b} → ${bid(x)} (Harry)` : bid(x);
const done = r => seq().every(i => rd(i, r).ok);
const total = i => rounds().reduce((a, _, r) => a + (done(r) ? pts(rd(i, r)) : 0), 0);
// à qui de parier : le donneur d'abord, et le dernier recommence si le total tombe pile
const turn = () => {
  const o = order(), t = o.find(i => !has(raw(i).b));
  return t || (sum(o, i => raw(i).b) === cards() ? o[o.length - 1] : '');
};
/* Faux joueurs, pour tester seul : le téléphone du premier vrai joueur joue à leur place. */
const BOTS = ['Barbe-Rousse', 'Jambe-de-Bois', 'La Murène', 'Vieux Loup', 'Rafale', 'Sabre-Fin', 'Marée Haute'];
const dice = n => Math.floor(Math.random() * (n + 1));
let botTimer = 0;
function bots() {
  clearTimeout(botTimer);
  if (!code || !G() || !G().started) return;
  const s = seq(), fake = s.filter(i => P(i) && P(i).bot), men = s.filter(i => !fake.includes(i));
  if (!fake.length || men[0] !== me) return;
  const t = turn(), c = cards();
  if (t && fake.includes(t)) botTimer = setTimeout(() => {
    const o = order(), no = t === o[o.length - 1] ? c - sum(o.filter(i => i !== t), i => rd(i).b) : -1;
    let b = online() ? mise(donne(tirage()).hands[t], s.length, no) : Math.min(c, dice(Math.ceil(c / s.length) + 1)); if (b === no) b = b ? b - 1 : 1;
    put({ b }, t);
  }, online() ? 1400 * TEMPO : 1500);
  // une fois les vrais plis entrés, ils se partagent ce qui reste
  else if (!online() && !t && men.every(i => rd(i).ok) && fake.some(i => !rd(i).ok)) botTimer = setTimeout(() => {
    let left = Math.max(0, c - sum(men, i => rd(i).n));
    fake.forEach((i, k) => { const n = k === fake.length - 1 ? left : Math.min(left, Math.max(0, rd(i).b + dice(2) - 1)); left -= n; const g = dice(5), w = BONUS.map((_, j) => +(j === g && !dice(2) && taken(g) < DECK[g])); put({ n, ok: true, w, x: cardPts({ w }) }, i); });
  }, 1200);
}
const view = () => {
  if (!code) return 'home';
  if (!G()) return 'link';
  if (!me || !P(me) || (G().started ? !G().seq.includes(me) : !seq().includes(me))) return 'join';
  if (!G().started) return 'lobby';
  if (ui.menu) return 'menu';
  if (done() && !late1()) return 'score';
  const t = turn();
  if (t) return t === me ? 'bid' : 'wait';
  return online() ? 'table' : rd(me).ok ? 'hold' : 'play';
};

/* ---------- écrans ---------- */
const pl = (n, w) => n + ' ' + w + (n > 1 ? 's' : ''), sg = n => n > 0 ? '+' + n : n < 0 ? '−' + -n : '0', mn = n => n < 0 ? '−' + -n : '' + n;
const btn = (a, t, c = 'go', x = '') => `<button class="${c}" data-a="${a}" ${x}>${t}</button>`;
const sure = (a, t, again) => btn(a, ui.sure === a ? again : t, 'txt');
const step = (a, v, l, lo, hi) => `<div class="step"><button data-a="${a}" data-d="-1" aria-label="${l} : moins" ${v <= lo ? 'disabled' : ''}>−</button><span class="num">${mn(v)}</span><button data-a="${a}" data-d="1" aria-label="${l} : plus" ${v >= hi ? 'disabled' : ''}>+</button></div>`;
// roue façon iPhone : défilement natif avec crans, no = chiffre interdit
const wheel = (max, no) => `<div class="drum"><div class="wheel" id="wheel" tabindex="0" role="slider" aria-label="Nombre de plis" aria-valuemin="0" aria-valuemax="${max}" data-no="${no}">${Array.from({ length: max + 1 }, (_, i) => `<div class="it${i === no ? ' no' : ''}" data-a="spin" data-i="${i}"><span>${i}</span></div>`).join('')}</div></div>`;
const names = a => a.length > 1 ? a.slice(0, -1).map(nm).join(', ') + ' et ' + nm(a[a.length - 1]) : a.map(nm).join('');
// réactions : une fiche à part par joueur, pour ne jamais toucher à ses paris ni à ses cartes
const REAC = ['🙂', '🤣', '😭', '😳', '🥳', '😡', '🤬', '🤫', '👀', '🖕🏼'], REACT = ['Sourire', 'Mort de rire', 'Pleurs', 'Gêné', 'Fête', 'Colère', 'Insultes', 'Chut', 'Regard', 'Doigt d’honneur'], vues = {};
function reactions() {
  if (G() && G().started) seq().forEach(i => {
    const r = D['r-' + i], k = code + i; if (!r || vues[k] === r.t) return;
    vues[k] = r.t;
    // une vieille réaction gardée par le relais ne ressort pas
    if (!REAC[+r.e] || !(Math.abs(Date.now() - r.at) < 20000)) return;
    const f = app.querySelector(`[data-j="${CSS.escape(i)}"] .flag`), c = f && f.getBoundingClientRect(), b = document.createElement('div');
    b.className = 'bulle'; b.setAttribute('role', 'status'); b.textContent = (c ? '' : ((P(i) || {}).name || 'Joueur') + ' ') + REAC[+r.e];
    b.style.left = c ? c.left + c.width / 2 + 'px' : '50%'; b.style.top = c ? c.top + c.height / 2 + 'px' : '110px';
    document.body.append(b); setTimeout(() => b.remove(), 4600);
  });
}
// à la table, le bouton est à côté de la main ; sur les autres écrans, dans la barre
const reac = () => `<div class="rz"><button class="rire" data-a="reac" aria-label="Envoyer une réaction" aria-expanded="${!!ui.reac}"><svg viewBox="0 0 32 32" width="30" height="30" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16 4c7 0 12 4.300 12 10s-5 10-12 10c-1.300 0-2.600-.2-3.800-.5L6 27l1.200-5.800C5.200 19.400 4 16.900 4 14 4 8.300 9 4 16 4z"/><path d="M11.500 15.500c2.300 3.400 6.700 3.400 9 0M12.500 10.800v.2M19.500 10.800v.2"/></svg></button>${ui.reac ? `<div class="reac">${REAC.map((e, k) => `<button data-a="envoi" data-i="${k}" aria-label="${REACT[k]}">${e}</button>`).join('')}</div>` : ''}</div>`;
const bar = (x = reac()) => `<div class="bar"><span>Manche ${G().r + 1}/${rounds().length} · ${pl(cards(), 'carte').replace(' ', '\u00a0')}</span><nav>${x}${btn('menu', 'Réglages', '')}</nav></div>`;
const link = () => location.origin + location.pathname + '#' + code;
const invite = () => { const q = qrcode(0, 'M'); q.addData(link()); q.make(); return `<div class="qr" role="img" aria-label="QR code de la partie">${q.createSvgTag({ cellSize: 4, margin: 0, scalable: true })}</div><p class="code">${code}</p><p class="dim" style="text-align:center;margin-bottom:12px">Scannez le QR code, ou entrez ce code sur la page.</p>${btn('share', 'Envoyer le lien', '')}<p role="status" class="ok" style="min-height:1.5em;text-align:center">${ui.msg}</p>`; };
const secret = () => `<button class="secret" data-a="show" aria-pressed="${ui.show}">${ui.show ? `<span class="num">${rd(me).b}</span>Toucher pour cacher` : 'Voir mon pari en secret'}</button>`;
// réglage de la partie : paris masqués (par défaut) jusqu'aux scores, ou visibles dès qu'ils sont posés
const openBids = () => !!G().open;
// yes1 : le choix « oui » est le plus proche du livret officiel, il passe en premier
const pick2 = (a, title, on, no, yes, yes1) => !chef() ? `<div class="row"><b>${title}</b><span class="dim">${(on ? yes : no)[0]}</span></div>` : `<h2>${title}</h2><div class="pick">${(yes1 ? [1, 0] : [0, 1]).map(k => [[no, yes][k], k]).map(([t, k]) => `<button data-a="${a}" data-i="${k}" aria-pressed="${on === !!k}"><b>${t[0]}</b><small>${t[1]}</small></button>`).join('')}</div>`;
const mode = () => pick2('online', 'Façon de jouer', online(), ['Avec vos cartes', 'l’app compte les paris et les points'], ['En ligne', 'l’app distribue, tout se joue ici']);
// en ligne, ce qui change les cartes se règle avant de commencer ; couleur et pouvoirs, tant que les cartes ne sont pas en jeu
const options = () => (online() ? (G().started ? '' : pick2('ext', 'Cartes d’extension', !!G().ext, ['Sans', '70 cartes'], ['Avec', 'Kraken, Baleine blanche et 2 Butins'])) + (game() ? '' : pick2('follow', 'Suivre la couleur', !!G().follow, ['Libre', 'le plus gros numéro gagne, le noir coupe'], ['Obligatoire', 'règle officielle, si tu as la couleur'], true)) + pick2('clock', 'Temps pour jouer', !!G().clock, ['Libre', 'on attend chacun'], ['30 secondes', 'ensuite une carte est jouée à ta place']) : '') + pick2('open', 'Paris des joueurs', openBids(), ['Masqués', 'révélés à la fin de la manche'], ['Visibles', 'dès que chacun a parié'], true) + (game() ? '' : pick2('powers', 'Pouvoirs des pirates', !!G().powers, ['Sans', 'le pari ne bouge plus'], ['Avec', online() ? 'les 5 pirates ont le leur' : 'Harry le Géant change son pari de 1']));
const table = f => `<div class="table">${order().filter(i => has(rd(i).b)).map(i => `<span>${flag(face(i))}<b>${nm(i)}</b> ${f(rd(i))}</span>`).join('')}</div>`;
const avPris = a => seq().some(i => i !== me && avOk(i) && face(i) === a);
const monAv = () => seq().includes(me) ? face(me) : [ui.av, store.get('avatar'), ...PIRATES.keys()].find(a => PIRATES[a] && !avPris(a));
const avatars = () => `<div class="avs" role="group" aria-label="Ton avatar">${ORDRE_AV.map(a => [AVATARS[a], a]).map(([t, a]) => `<button type="button" data-a="avatar" data-i="${a}" aria-label="${t}${avPris(a) ? ', déjà pris' : ''}" aria-pressed="${monAv() === a}" ${avPris(a) ? 'disabled' : ''}>${flag(a)}</button>`).join('')}</div>`;
const redo = () => sure('redo', 'Refaire mon pari', 'Toucher encore pour refaire mon pari');

const V = {
  home: () => hoist(8) + `<div class="in"><h1 tabindex="-1">Skull King</h1><p class="dim">Vos paris secrets, chacun sur son téléphone.</p>
<div style="display:grid;gap:10px;margin-top:26px">${store.get('last') ? btn('resume', 'Reprendre la partie ' + esc(store.get('last'))) : ''}${btn('create', 'Créer une partie', store.get('last') ? '' : 'go')}</div>
<h2>Rejoindre avec un code</h2><form data-f="code" class="seat"><input id="code" maxlength="8" autocomplete="off" autocapitalize="characters" placeholder="8 lettres ou chiffres" aria-label="Code de la partie"><button style="width:auto;padding:8px 16px;font-size:17px">Rejoindre</button></form><p role="status" class="neg">${ui.msg}</p></div>`,
  link: () => `<div class="in"><h1 tabindex="-1">Connexion à la partie ${code}</h1><p class="dim" style="margin-top:12px">${late ? 'La partie ne répond pas. Vérifie le code et ta connexion, et demande à un joueur d’ouvrir la page.' : 'Un instant…'}</p><div class="foot">${btn('leave', 'Retour à l’accueil', 'txt')}</div></div>`,
  join: () => {
    const g = G(), s = seq();
    if (g.started) return hoist(s.length) + `<div class="in"><h1 tabindex="-1">Qui es-tu ?</h1><p class="dim" style="margin:10px 0">La partie a commencé. Touche ton nom pour la reprendre sur ce téléphone.</p>${s.map(i => `<button class="row" style="width:100%;background:none;border-radius:0;text-align:left" data-a="claim" data-i="${esc(i)}">${flag(face(i))}<b>${nm(i)}</b></button>`).join('')}<div class="foot">${btn('leave', 'Retour à l’accueil', 'txt')}</div></div>`;
    if (s.length >= 8) return `<div class="in"><h1 tabindex="-1">La partie est complète</h1><p class="dim" style="margin-top:12px">Il y a déjà 8 joueurs.</p><div class="foot">${btn('leave', 'Retour à l’accueil', 'txt')}</div></div>`;
    return bigFlag(monAv()) + `<div class="in"><h1 tabindex="-1">Ton nom de pirate ?</h1><form data-f="name" style="display:grid;gap:10px;margin-top:16px"><input id="name" maxlength="16" autocomplete="off" autocapitalize="words" placeholder="Ton prénom" aria-label="Ton nom" value="${esc(ui.nom || store.get('name') || '')}">${avatars()}<button class="go">Rejoindre la partie</button></form></div>`;
  },
  lobby: () => {
    const s = seq(), g = G(), f = g.first % s.length;
    return `<div class="in"><h1 tabindex="-1" style="margin-bottom:18px">Embarquez vos amis</h1>${chef() ? mode() + '<div style="height:22px"></div>' : ''}${invite()}
<h2>À bord, dans l’ordre autour de la table</h2>${s.map((i, k) => `<div class="row">${flag(face(i))}<b>${nm(i)}${i === me || i === hote() || P(i).bot ? `<small class="dim" style="display:block">${[i === me && 'toi', i === hote() && 'capitaine', P(i).bot && (online() ? 'robot' : 'faux joueur')].filter(Boolean).join(', ')}</small>` : ''}</b>${k && chef() ? `<button data-a="up" data-i="${esc(i)}" aria-label="Monter ${nm(i)}">↑</button>` : ''}${i !== me && chef() ? `<button data-a="kick" data-i="${esc(i)}" aria-label="Retirer ${nm(i)}">×</button>` : ''}</div>`).join('')}
${s.length < 8 && chef() ? btn('bot', online() ? 'Ajouter un joueur robot' : 'Ajouter un faux joueur pour tester', 'txt') : ''}
${s.includes(me) ? `<h2>Ton avatar</h2>${avatars()}` : ''}
${chef() ? `<h2>Premier donneur</h2><div class="pick">${s.map((i, k) => `<button data-a="first" data-i="${k}" aria-pressed="${f === k}">${nm(i)}</button>`).join('')}</div>` : `<h2>Réglages choisis par ${nm(hote())}</h2>${mode()}<div class="row"><b>Premier donneur</b><span class="dim">${nm(s[f])}</span></div><div class="row"><b>Format</b><span class="dim">${MODES[g.mode][0]}</span></div>`}
${options()}
${reglageSon()}
${chef() ? `<h2>Format</h2><div class="pick">${[0, 1, 2, 3, 4].map(i => `<button data-a="mode" data-i="${i}" aria-pressed="${g.mode === i}"><b>${MODES[i][0]}</b><small>${MODES[i][1]}</small></button>`).join('')}</div>` : ''}
<div class="foot">${chef() ? btn('start', s.length < 2 ? 'En attente d’un 2e joueur' : `Commencer à ${s.length}`, 'go', s.length < 2 ? 'disabled' : '') : attente(`${nm(hote())} va lancer la partie`)}${btn('leave', 'Quitter', 'txt')}</div></div>`;
  },
  bid: () => {
    const c = cards(), o = order(), last = o[o.length - 1] === me, no = last ? c - sum(o.filter(i => i !== me), i => rd(i).b) : -1;
    return bar() + `<div class="in${online() ? ' lite' : ''}"><div class="me">${flag(face(me))}<p>${online() ? (o[0] === me ? 'Tu paries et tu joues <strong>en premier</strong>.' : `${nm(o[0])} jouera en premier.`) : o[0] === me ? `Tu distribues <strong>${pl(c, 'carte')}</strong> à chacun, tu paries en premier et tu joues en premier.` : `${nm(o[0])} a distribué ${pl(c, 'carte')}.`}</p></div><h1 tabindex="-1">À toi de parier : combien de plis ?</h1>${openBids() ? table(bid) : ''}
${online() ? mainHtml(main0()) : ''}${wheel(c, no)}<p class="say">${no >= 0 && no <= c ? `Tu paries en dernier : <strong>${no} interdit</strong>, le total ferait pile ${c}.` : ''}</p>
<div class="foot">${btn('seal', 'Sceller mon pari', 'go wax', 'id="set"')}</div></div>`;
  },
  wait: () => {
    const t = turn(), o = order(), mine = has(rd(me).b);
    return bar() + (online() ? '' : bigFlag(face(t))) + `<div class="in"><h1 tabindex="-1">C’est à ${nm(t)} de parier</h1>${online() ? mainHtml(main0()) : ''}<p class="dim" style="margin:10px 0">${online() ? `${nm(o[0])} jouera en premier.` : o[0] === t ? `${nm(t)} distribue ${pl(cards(), 'carte')} à chacun et parie en premier.` : `${nm(o[0])} a distribué et jouera en premier.`}</p>
${o.map(i => `<div class="row">${flag(face(i))}<b>${nm(i)}</b><span class="${i === t ? '' : 'dim'}">${i === t ? 'parie…' : has(rd(i).b) ? (openBids() ? `parie <b class="num">${rd(i).b}</b>` : 'a parié') : 'attend'}</span></div>`).join('')}
${mine ? `<div class="foot">${openBids() ? '' : secret()}${redo()}</div>` : ''}</div>`;
  },
  // tout ce qui sert pendant la manche tient sur un écran, sans défiler
  play: () => {
    const x = rd(me), n = +x.n || 0, c = cards(), all = sum(seq(), i => rd(i).n), first = order()[0], g = G();
    // une seule carte Harry dans le jeu : s'il a servi à un autre joueur, il est pris
    const harry = seq().find(i => i !== me && rd(i).a);
    return bar() + `<div class="in mini"><h1 tabindex="-1">${first === me ? 'Tu joues' : nm(first) + ' joue'} en premier</h1>
<div class="duo"><button class="tile" ${openBids() ? 'disabled style="opacity:1"' : `data-a="show" aria-pressed="${ui.show}"`}><small>Mon pari</small>${ui.show || openBids() ? `<span class="num">${bid(x)}</span>` : `<span class="hid">Toucher<br>pour voir</span>`}</button>
<div class="tile"><small>Mes plis gagnés</small><div class="step">${step('won', n, 'Mes plis', 0, c).replace('<div class="step">', '').replace(/<\/div>$/, '')}</div></div></div>
<p class="${all > c ? 'neg' : 'dim'} tot${openBids() ? ' near' : ''}" role="status">${all > c ? `${all} plis comptés pour ${pl(c, 'carte')} : vérifiez` : `Toute la table : ${pl(all, 'pli')} sur ${c}`}</p>${openBids() ? table(y => `${+y.n || 0}/${bid(y)}`) : ''}
<div class="bon">${BONUS.map((b, k) => { const q = won(x)[k], by = seq().filter(i => i !== me && won(rd(i))[k]), full = isFull(k); return `<div class="${q ? 'got' : ''}"><button data-a="bx" data-i="${k}" id="bx${k}" aria-label="${b[0]} ${b[1]}, plus ${b[2] * 10}, gagné ${q} fois" ${full ? 'disabled' : ''}>${ART[k]}<span><b>${b[0]}</b><small>${full && by.length ? 'à ' + names(by) : b[1]}</small></span><strong>${q ? '×' + q : '+' + b[2] * 10}</strong></button>${q ? `<button class="less" data-a="unbx" data-i="${k}" aria-label="Retirer ${b[0]}">−</button>` : ''}</div>`; }).join('')}</div>
${g.powers ? `<div class="two"><div><b>${harry ? 'Harry : ' + nm(harry) : 'Harry : mon pari'}</b><div class="step">${[-1, 1].map(d => `<button data-a="harry" data-d="${d}" aria-pressed="${x.a === d}" ${harry || x.b + d < 0 || x.b + d > c ? 'disabled' : ''}>${sg(d)}</button>`).join('')}</div></div><div><b>Autres points</b>${step('bo', (+x.x || 0) - cardPts(x), 'Autres points', -200, 300)}</div></div>` : `<div class="l"><b>Autres points</b>${step('bo', (+x.x || 0) - cardPts(x), 'Autres points', -200, 300)}</div>`}
<div class="foot">${btn('ok', `Manche finie : ${pl(n, 'pli')}${x.x ? `, ${sg(+x.x)}` : ''}`)}${ui.show || openBids() ? redo() : ''}</div></div>`;
  },
  hold: () => {
    const w = seq().filter(i => !rd(i).ok);
    return bar() + `<div class="in"><h1 tabindex="-1">On attend ${names(w)}</h1><p class="dim" style="margin:10px 0">${openBids() ? 'Les scores arrivent' : 'Les paris seront révélés'} quand tout le monde aura validé sa manche.</p>${seq().map(i => `<div class="row">${flag(face(i))}<b>${nm(i)}${loot(rd(i))}</b><span class="${rd(i).ok ? 'ok' : 'dim'}">${rd(i).ok ? 'prêt' : 'joue encore'}</span></div>`).join('')}<div class="foot">${btn('fix', 'Corriger mes plis ou bonus', 'txt')}</div></div>`;
  },
  score: () => {
    const s = seq(), g = G(), c = cards(), end = g.r + 1 >= rounds().length, k = [...s].sort((a, b) => total(b) - total(a)), win = k.filter(i => total(i) === total(k[0])), n = sum(s, i => rd(i).n);
    const past = rounds().map((_, r) => r).filter(done);
    return (end ? '' : bar()) + (end ? bigFlag(face(k[0])) : '') + `<div class="in">${end ? '<p class="dim">Partie terminée</p>' : ''}<h1 tabindex="-1">${end ? names(win) + (win.length > 1 ? ' gagnent' : ' gagne') + ' la partie' : win.length === s.length ? 'Tout le monde à égalité' : names(win) + (win.length > 1 ? ' mènent' : ' mène')}</h1>
${n !== c ? `<p class="${n > c ? 'neg' : 'dim'}" style="margin-top:10px">${pl(n, 'pli')} pour ${pl(c, 'carte')} : ${n > c ? 'quelqu’un s’est trompé.' : online() ? 'le reste a été détruit.' : 'normal si le Kraken est passé, sinon vérifiez.'}</p>` : ''}
${tooMany(g.r).map(([k, n, max]) => `<p class="neg" style="margin-top:10px">${BONUS[k][0]} : ${n} au total, le jeu n’en a que ${max}. Vérifiez.</p>`).join('')}
<div style="margin-top:12px">${k.map(i => { const x = rd(i), p = pts(x); return `<div class="row">${flag(face(i))}<b>${nm(i)}<small style="display:block;font-weight:500" class="dim">pari ${said(x)}, ${pl(+x.n, 'pli')}${x.x ? `, ${sg(+x.x)} de bonus` : ''} : <span class="${p < 0 ? 'neg' : 'ok'}">${sg(p)}</span></small>${loot(x)}</b><span class="num" style="font-size:36px">${mn(total(i))}</span></div>`; }).join('')}</div>
<details><summary>Détail par manche</summary><div class="scroll"><table><thead><tr><th>Cartes</th>${s.map(i => `<th>${nm(i)}</th>`).join('')}</tr></thead><tbody>${past.map(r => `<tr><td>${cards(r)}</td>${s.map(i => { const p = pts(rd(i, r)); return `<td class="${p < 0 ? 'neg' : ''}">${sg(p)}</td>`; }).join('')}</tr>`).join('')}</tbody></table></div>${[...past].reverse().map(r => `<h2>Manche ${r + 1}, ${pl(cards(r), 'carte')}</h2>${s.map(i => { const x = rd(i, r); return `<div class="log"><b>${nm(i)}</b> pari ${said(x)}, ${pl(+x.n, 'pli')} : <span class="${pts(x) < 0 ? 'neg' : 'ok'}">${sg(pts(x))}</span>${loot(x)}</div>`; }).join('')}`).join('')}</details>
<div class="foot">${!chef() ? attente(`${nm(hote())} ${end ? 'peut lancer la revanche' : 'lance la manche suivante'}`) : end ? btn('again', 'Revanche, mêmes joueurs') : btn('next', `Manche suivante, ${pl(cards(g.r + 1), 'carte')}`)}${online() ? '' : btn('fix', 'Corriger mes plis ou bonus', 'txt')}${end ? btn('menu', 'Réglages', 'txt') : ''}</div></div>`;
  },
  menu: () => {
    const g = G(), o = order();
    return `<div class="bar haut">${btn('close', '‹ Retour à la partie', '')}</div><div class="in"><h1 tabindex="-1">Réglages</h1>${reglageSon()}<h2>${chef() ? 'Partie, pour tout le monde' : `Partie, réglée par ${nm(hote())}`}</h2>
<div class="row"><b>Manche<small class="dim" style="display:block;font-weight:500">sur ${rounds().length}, ${pl(cards(), 'carte')}</small></b>${chef() ? step('jump', g.r + 1, 'Manche', 1, rounds().length) : `<span class="dim">${g.r + 1}</span>`}</div>
<div class="row">${flag(face(o[0]))}<b>${nm(o[0])}<small class="dim" style="display:block;font-weight:500">distribue et commence</small></b>${chef() ? btn('dealer', 'Changer', '', 'aria-label="Changer de donneur"') : ''}</div>
${options()}
${chef() ? `<div style="margin:14px 0">${sure('restart', 'Recommencer cette manche', online() ? 'Toucher encore : nouvelles cartes pour tous' : 'Toucher encore : paris et plis effacés')}${sure('fresh', 'Nouvelle partie', 'Toucher encore : tous les scores effacés')}</div>` : ''}
<h2>Reprendre sur un autre téléphone</h2>${invite()}
<div class="foot">${btn('leave', 'Quitter sur ce téléphone', 'txt')}</div></div>`;
  }
};

const H = 64;
// tout ce qui dépend de la roue se met à jour sans redessiner la page, pour ne pas casser l'élan du doigt
function live() {
  const w = document.getElementById('wheel'); if (!w) return;
  const at = w.scrollTop / H, v = Math.max(0, Math.min(w.children.length - 1, Math.round(at))), old = ui.sel, no = +w.dataset.no;
  [...w.children].forEach((e, i) => { const d = Math.max(-2.6, Math.min(2.6, i - at)), a = Math.abs(d); e.firstChild.style.transform = `perspective(420px) rotateX(${-d * 24}deg) scale(${1.12 - a * .17})`; e.firstChild.style.opacity = 1 - a * .3; });
  if (v !== old) { ui.sel = v; if (navigator.vibrate && old !== null) navigator.vibrate(6); }
  w.setAttribute('aria-valuenow', v);
  const b = document.getElementById('set'); b.disabled = v === no;
  b.textContent = v === no ? `${v} est interdit` : `Sceller : ${pl(v, 'pli')}`;
}
function place() { const w = document.getElementById('wheel'); if (!w) return; const v = ui.sel; w.scrollTop = (v === null ? (w.dataset.no === '0' ? 1 : 0) : v) * H; live(); }
app.addEventListener('scroll', e => { if (e.target.id === 'wheel') requestAnimationFrame(live); }, true);
app.addEventListener('keydown', e => {
  const k = { ArrowDown: 1, ArrowUp: -1 }[e.key]; if (!k || e.target.id !== 'wheel') return;
  e.preventDefault(); e.target.scrollTop = (ui.sel + k) * H;
});

let html = '', shown = '', round = '';
function draw() {
  bots(); rythme(); musique(); requestAnimationFrame(reactions);
  // un autre joueur a changé de manche : on oublie ce qui était en cours ici
  const now = G() ? G().game + ':' + rkey(G().r) : '';
  if (now !== round) { round = now; Object.assign(ui, { sel: null, show: false, sure: '', ack: null, take: false, pick: '', drop: [], last: false }); rythme(); }
  const v = view(), g0 = v === 'table' && game();
  document.title = v === 'bid' || (g0 && !late1() && actor(g0) === me) ? 'À toi ! Skull King' : 'Skull King';
  const off = code && !net.some(x => x.mq.connected) ? '<div class="off" role="status">Connexion en cours… ce que tu fais est gardé.</div>' : '';
  const h = off + V[v]();
  if (h === html) return;
  html = h;
  // on garde ce qui est en train d'être tapé
  const f = document.activeElement, keep = f && f.tagName === 'INPUT' ? { id: f.id, v: f.value } : null;
  const open = app.querySelector('details[open]');
  app.innerHTML = h;
  if (open && app.querySelector('details')) app.querySelector('details').open = true;
  const again = keep && document.getElementById(keep.id);
  if (again) { again.value = keep.v; again.focus({ preventScroll: true }); }
  const id = v + (G() ? G().r : '');
  if (id !== shown) { if (v === 'bid') bruit('tour'); if (v === 'score') bruit('score'); scrollTo(0, 0); if (shown && !again) app.querySelector('h1').focus({ preventScroll: true }); }
  shown = id;
  place(); distribue();
}

// en ligne, une manche pas finie est redistribuée dès que le donneur change, sinon les cartes posées n'iraient plus dans l'ordre
const neuve = r => { const g = G(); return online() && !(g.res && g.res[rkey(r)]) ? { tries: { ...g.tries, [r]: (g.tries[r] || 0) + 1 } } : {}; };
const twice = (a, f) => { if (ui.sure === a) { ui.sure = ''; f(); } else ui.sure = a; };
const A = {
  create() { const c = rnd(8); store.set('cree', c); open(c).then(() => write('g', { started: false, seq: [], out: [], mode: 4, ...store.get('regles'), first: 0, r: 0, tries: {}, game: 1 })); },
  resume() { open(store.get('last')); },
  leave() { net.forEach(x => x.mq.end()); net.length = 0; code = ''; me = ''; D = {}; resetUi(); history.replaceState(null, '', location.pathname); },
  // sur l'écran du nom, on garde ce qui est déjà tapé
  avatar(i) { const e = document.getElementById('name'); if (e) ui.nom = e.value; ui.av = +i; store.set('avatar', +i); if (me) write('p-' + me, { av: +i }); },
  reac() { ui.reac = !ui.reac; }, envoi(i) { ui.reac = false; write('r-' + me, { e: +i, at: Date.now() }); },
  claim(i) { me = i; persist(); },
  async share() {
    try { if (navigator.share) { await navigator.share({ title: 'Skull King', text: 'Monte à bord, moussaillon !', url: link() }); return; } } catch (e) { if (e.name === 'AbortError') return; }
    try { await navigator.clipboard.writeText(link()); ui.msg = 'Lien copié'; } catch (e) { ui.msg = link(); }
    draw();
  },
  up(i) { const s = seq(), k = s.indexOf(i); if (k > 0) { [s[k - 1], s[k]] = [s[k], s[k - 1]]; write('g', { seq: s }); } },
  kick(i) { write('g', { seq: seq().filter(x => x !== i), out: [...G().out, i] }); },
  bot() { const used = seq().map(i => P(i).name), name = BOTS.find(n => !used.includes(n)); write('p-' + rnd(8).toLowerCase(), { name, bot: true, at: Date.now(), game: 0, rounds: {} }); },
  open(i) { write('g', { open: i === '1' }); }, powers(i) { if (!game()) write('g', { powers: i === '1' }); },
  harry(_, d) { put({ a: rd(me).a === d ? 0 : d }); },
  first(i) { write('g', { first: +i }); }, mode(i) { write('g', { mode: +i }); },
  start() { const s = seq(); if (s.length > 1) { resetUi(); write('g', { started: true, seq: s, first: G().first % s.length, r: 0, tries: {}, res: {}, seed: rnd(16), game: G().game + 1 }); } },
  spin(i) { document.getElementById('wheel').scrollTo({ top: i * H, behavior: 'smooth' }); },
  seal() { const b = ui.sel; bruit('pari'); resetUi(); put({ b }); },
  show() { ui.show = !ui.show; },
  redo() { twice('redo', () => { resetUi(); put({ b: null, a: 0, ok: false }); }); },
  bx(k, d = 1) { if (d > 0 && isFull(k)) return; const x = rd(me), w = won(x); w[k] += d; put({ w, x: (+x.x || 0) + d * BONUS[k][2] * 10 }); },
  unbx(k) { A.bx(k, -1); },
  bo(_, d) { put({ x: (+rd(me).x || 0) + 10 * d }); },
  won(_, d) { put({ n: (+rd(me).n || 0) + d }); },
  ok() { const n = +rd(me).n || 0; resetUi(); put({ n, ok: true }); },
  fix() { put({ ok: false }); },
  next() { resetUi(); write('g', { ...snap(), r: G().r + 1 }); },
  again() { const g = G(), n = N(); resetUi(); write('g', { game: g.game + 1, first: (g.first + g.r + 1) % n, r: 0, tries: {}, res: {}, seed: rnd(16) }); },
  menu() { ui.menu = true; ui.show = false; }, close() { resetUi(); },
  jump(_, d) { const g = G(), n = N(), r = g.r + d; write('g', { ...snap(), r, first: ((g.first - d) % n + n) % n, ...neuve(r) }); },
  dealer() { write('g', { ...snap(), first: (G().first + 1) % N(), ...(done() ? {} : neuve(G().r)) }); },
  restart() { twice('restart', () => { const g = G(); resetUi(); write('g', { tries: { ...g.tries, [g.r]: (g.tries[g.r] || 0) + 1 } }); }); },
  fresh() { twice('fresh', () => { resetUi(); write('g', { started: false }); }); }
};
app.addEventListener('click', e => {
  const b = e.target.closest('[data-a]');
  if (ui.reac && !(b && /^(reac|envoi)$/.test(b.dataset.a))) { ui.reac = false; if (!b) draw(); }
  if (!b || b.disabled) return;
  const { a, i, d } = b.dataset;
  if (RESERVE.has(a) && !chef()) return;
  if (a !== ui.sure) ui.sure = '';
  A[a](i, d === undefined ? undefined : +d); draw();
  const f = app.querySelector(`[data-a="${a}"]${i ? `[data-i="${CSS.escape(i)}"]` : ''}${d ? `[data-d="${d}"]` : ''}`);
  if (f && !f.disabled) f.focus({ preventScroll: true });
});
app.addEventListener('submit', e => {
  e.preventDefault();
  if (e.target.dataset.f === 'code') {
    const c = document.getElementById('code').value.trim().toUpperCase();
    if (/^[A-Z0-9]{8}$/.test(c)) open(c); else { ui.msg = 'Le code fait 8 lettres ou chiffres.'; draw(); }
  } else {
    const name = document.getElementById('name').value.trim(); if (!name) return;
    store.set('name', name);
    const av = monAv(); me = rnd(8).toLowerCase(); write('p-' + me, { name, av, at: Date.now(), game: 0, rounds: {} });
    if (store.get('cree') === code) write('g', { hote: me });
  }
});
// téléphone reposé ou verrouillé : on recache le pari
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { ui.show = false; ui.sel = null; draw(); place(); }
  else net.forEach(x => { if (!x.mq.connected) x.mq.reconnect(); });
});
addEventListener('hashchange', () => { const c = location.hash.slice(1).toUpperCase(); if (c && c !== code) open(c); });

// une version plus récente est en ligne : on recharge tout seul, la partie est gardée
const mine = +((document.querySelector('script[src^="app.js"]').src.match(/v=(\d+)/) || [])[1] || 0);
const fresher = async () => {
  try {
    const t = await (await fetch(location.pathname, { cache: 'no-store' })).text(), v = +((t.match(/app\.js\?v=(\d+)/) || [])[1] || 0);
    if (v > mine && sessionStorage.getItem('sk-v') !== String(v)) { sessionStorage.setItem('sk-v', v); location.replace(location.pathname + '?v=' + v + location.hash); }
  } catch (e) {}
};
fresher();
document.addEventListener('visibilitychange', () => { if (!document.hidden) fresher(); });

// ancienne page en cache avec ce nouveau code : on reprend la page à jour
addEventListener('load', () => { if (!V.table && !location.search.includes('v=maj')) location.replace(location.pathname + '?v=maj' + location.hash); });
// lancé par index.html une fois table.js chargé
function demarre() {
  const from = location.hash.slice(1).toUpperCase();
  if (/^[A-Z0-9]{8}$/.test(from)) open(from); else draw();
}
