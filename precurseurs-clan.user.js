// ==UserScript==
// @name         Merlin
// @namespace    precurseurs.wikingdom
// @version      0.11.5
// @description  Script du clan Les Précurseurs, compagnon du bot Merlin : relais des quêtes vers le bot Discord, cote des cartes visibles, « ne jamais vendre » (bouton sur la fiche, mots-clés, Radar), musée du clan et rangement en album. Aucune vente ni enchère automatique : le clic final reste le tien.
// @author       Morricette
// @match        https://wikingdom.com/*
// @run-at       document-idle
// @grant        none
// @inject-into  page
// @updateURL    https://raw.githubusercontent.com/Morricette/precurseurs-script/main/precurseurs-clan.user.js
// @downloadURL  https://raw.githubusercontent.com/Morricette/precurseurs-script/main/precurseurs-clan.user.js
// ==/UserScript==

(() => {
  'use strict';

  // ───────────────────────── Réglages ─────────────────────────
  const STORE_KEY = 'precurseurs.settings.v1';   // clé à part : ne touche plus aux réglages d'un autre script
  const CACHE_KEY = 'wkAssist.cotes.v2';
  const PENDING_KEY = 'wkAssist.pending.v1';
  const DEFAULTS = {
    badges: true,
    sellButton: true,
    startRatio: 0.9,          // prix de départ = cote × ratio (valeur générale)
    ratioByRarity: { C: 0.9, PC: 0.9, R: 0.9, SR: 0.9, UR: 0.95, L: 1.0 },   // ratio par rareté (module 10)
    duration: '24 h',
    cacheHours: 24,
    delayMs: 1500,            // pause entre deux cartes : à peu près le temps d'ouvrir une fiche à la main
    dealRatio: 0.7,           // bon plan = prix à payer ≤ 70 % de la cote
    // Modules optionnels (chacun débrayable)
    modRelist: true,          // 3. « Remettre en vente » les ventes expirées sans offre
    modAlbum: true,           // 5. « manque à l'album » sur les badges du marché (1 requête de plus par carte vue)
    modPacks: true,           // 7. cote des cartes à l'ouverture d'un paquet
    mobileSell: true,         // 1. bouton Vendre toujours visible sur écran tactile
    hideMineCollection: false, // masquer mes cartes en vente dans la collection
    hideMineMarket: false,     // masquer mes ventes au marché
    modTri: true,              // tri intelligent (défausse préparée)
    triCote: 10,               // cote estimée < X crowns
    triViewsByRarity: { C: 30, PC: 100, R: 400, SR: 2000, UR: 0, L: 0 },   // lectures < N par rareté ; 0 = rareté exclue
    triMinAgeDays: 0,          // jamais les cartes acquises depuis moins de N jours (0 = pas de limite)
    triSkipAlbum: true,        // jamais les cartes qui manquent à un de tes albums
    unsoldDiscount: 0.10,      // décote par vente échue sans offre
    unsoldDiscountMax: 0.40,   // plafond cumulé
    lossAfter: 0,              // autoriser la vente sous le prix d'achat après N invendus (0 = jamais)
    neverSellKeywords: '',     // mots-clés « ne jamais vendre » (titre + description)
    neverSellIds: [],          // cartes marquées à la main
    neverSellRadar: true,      // reprendre aussi les mots-clés du Radar du jeu (cache 24 h)
    modChain: true,            // onglet Vendre en chaîne
    chainRarities: { C: false, PC: true, R: true, SR: true, UR: true, L: false },
    chainMinCote: 10,          // ne pas proposer sous X crowns de cote
    fabPos: null,              // position du bouton WK { right, bottom }
    fillPrice: true,
    fabLock: false,            // bouton verrouillé (ne se déplace plus)
    tabVentes: true,           // onglet « Mes ventes »
    tabPaquets: true,          // onglet « Paquets » (statistiques de drop)
    packPeriod: 'tout',
    modMusee: true,            // onglet « Musée » : quête de la semaine, tes cartes pour le musée, relais vers Merlin
    museeKeyword: 'Musée',     // mot-clé du titre de ton album de réserve (« Musée du clan », « Mon musée »…)
    museePopup: false,         // encadré « Pour le musée » à l'ouverture d'un paquet (décoché par défaut)
    modRanger: true,           // onglet « Albums » : tes cartes proposées pour le bon album (règles du script perso)
  };
  const RARITIES = ['C', 'PC', 'R', 'SR', 'UR', 'L'];
  const RARITY_LABEL = { C: 'Commune', PC: 'Peu commune', R: 'Rare', SR: 'Super rare', UR: 'Ultra rare', L: 'Légendaire' };
  const DURATIONS = ['10 min', '30 min', '1 h', '3 h', '6 h', '12 h', '24 h', '3 jours'];
  const VIEW_BANDS = { C: [1, 50], PC: [50, 250], R: [250, 1000], SR: [1000, 5000], UR: [5000, 20000], L: [20000, 200000] };

  const loadJSON = (store, key, fallback) => { try { return JSON.parse(store.getItem(key)) ?? fallback; } catch { return fallback; } };
  const saveJSON = (store, key, v) => { try { store.setItem(key, JSON.stringify(v)); } catch {} };
  // Édition clan : seulement la cote et « ne jamais vendre ». Le reste (dont les Invendues) est coupé d'office.
  const CLAN_OFF = { sellButton: false, modChain: false, modTri: false, modAlbum: false, modRelist: false, unsoldDiscount: 0, lossAfter: 0, hideMineCollection: false, hideMineMarket: false, delayMs: 1500 };
  let saved = loadJSON(localStorage, STORE_KEY, null);
  if (!saved) {   // premier lancement : on reprend de l'ancienne clé commune seulement ce qui concerne le clan
    const old = loadJSON(localStorage, 'wkAssist.settings.v2', {}) || {};
    saved = {}; for (const k of ['badges', 'modPacks', 'neverSellKeywords', 'neverSellIds', 'neverSellRadar', 'fabPos', 'fabLock']) if (old[k] !== undefined) saved[k] = old[k];
  }
  let settings = { ...DEFAULTS, ...saved, ...CLAN_OFF };

  // ───────────────────────── Utilitaires ─────────────────────────
  const fmt = n => Number(n).toLocaleString('fr-FR');
  const norm = s => (s || '').toString().normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  // Mots-clés « ne jamais vendre » : les tiens + ceux du Radar du jeu (lecture seule, cache 24 h)
  const RADAR_KEY = 'wkAssist.radar.v1';
  let radarWords = (loadJSON(localStorage, RADAR_KEY, null) || {}).words || [];
  let radarIds = new Set((loadJSON(localStorage, RADAR_KEY, null) || {}).ids || []);
  async function refreshRadar(force = false) {
    const c = loadJSON(localStorage, RADAR_KEY, null);
    if (!force && c && Date.now() - c.at < settings.cacheHours * 3600e3) return;
    try {
      const d = await getJSON('/api/radar');
      const words = new Set(), ids = new Set();
      // Forme exacte inconnue : on ramasse toute chaîne courte dans les champs plausibles, et tout page_id
      const walk = (v, key) => {
        if (v == null) return;
        if (Array.isArray(v)) { v.forEach(x => walk(x, key)); return; }
        if (typeof v === 'object') { for (const [k, x] of Object.entries(v)) { if (/^(page_id|pageId)$/.test(k) && Number(x)) ids.add(Number(x)); else walk(x, k); } return; }
        if (typeof v === 'string' && /^(keyword|keywords|word|words|term|terms|query|q|label|name|title|text|mot|mots)$/i.test(key || '') && v.trim().length >= 2 && v.length <= 60) words.add(v.trim());
      };
      walk(d, '');
      radarWords = [...words]; radarIds = ids;
      saveJSON(localStorage, RADAR_KEY, { at: Date.now(), words: radarWords, ids: [...ids], raw: JSON.stringify(d).slice(0, 2000) });
    } catch {}
  }
  // Racine : « acteur » couvre acteurs/actrice/actrices ; « serie » couvre série/séries
  // Variantes de genre et de nombre : acteur → acteur, acteurs, actrice, actrices ; chanteur → chanteuse(s) ; comédien → comédienne(s) ; série → séries
  const variants = w => {
    w = norm(w); const out = new Set([w, w + 's']);
    const pairs = [[/teur$/, ['trice', 'teuse']], [/trice$/, ['teur']], [/teuse$/, ['teur']], [/eur$/, ['euse', 'rice']], [/euse$/, ['eur']], [/ien$/, ['ienne']], [/ienne$/, ['ien']], [/ier$/, ['iere']], [/iere$/, ['ier']], [/if$/, ['ive']], [/ive$/, ['if']], [/eau$/, ['eaux']]];
    for (const [re, reps] of pairs) if (re.test(w)) for (const r of reps) { const v = w.replace(re, r); out.add(v); out.add(v + 's'); }
    if (w.endsWith('s')) out.add(w.slice(0, -1));
    return [...out];
  };
  const neverKeywords = () => {
    const mine = (settings.neverSellKeywords || '').split(/[,;\n]/).map(k => k.trim()).filter(Boolean);
    const all = settings.neverSellRadar ? mine.concat(radarWords) : mine;
    return all.map(k => ({ full: norm(k), forms: variants(k) })).filter(k => k.full.length >= 2);
  };
  // Carte exclusive de parrainage : ni vendue, ni échangée, ni défaussée (art. 8). Champ exact inconnu : on repère tout indicateur plausible.
  function isReferral(card) {
    if (!card) return false;
    if (/parrain|referral|sponsor/i.test(String(card.acquisition_type || card.source || ''))) return true;
    for (const [k, v] of Object.entries(card)) if (/parrain|referral|sponsor|exclusi/i.test(k) && v) return true;
    return false;
  }
  function neverSell(card) {
    if (!card) return false;
    if (isReferral(card)) return true;
    if ((settings.neverSellIds || []).includes(card.page_id)) return true;
    if (settings.neverSellRadar && radarIds.has(card.page_id)) return true;
    const hay = norm(card.title) + ' ' + norm(card.description) + ' ' + norm(card.intro);
    const words = hay.split(/[^a-z0-9]+/).filter(Boolean);
    return neverKeywords().some(k => hay.includes(k.full) || k.forms.some(f => words.includes(f)));
  }
  const median = arr => { const a = arr.filter(x => x != null).sort((x, y) => x - y); if (!a.length) return null; const m = a.length >> 1; return a.length % 2 ? a[m] : Math.round((a[m - 1] + a[m]) / 2); };
  // Observe les appels du jeu (sans les modifier) : activité réseau, et liste du marché affichée (tri/filtres)
  let gameInflight = 0, lastGameActivity = 0;
  let lastMarketUrl = null;
  let marketFeed = { at: 0, byKey: new Map() };
  const _fetch = window.fetch;
  window.fetch = function (input, init) {
    let u = '';
    try { u = typeof input === 'string' ? input : input.url; } catch {}
    const isFeed = /\/api\/market\/feed/.test(u);           // long-polling permanent : ne compte pas comme activité
    if (!isFeed) { gameInflight++; lastGameActivity = Date.now(); }
    try {
      if (/\/api\/market\/auctions\?/.test(u) && !/page_id=/.test(u) && !u.includes('__wk')) document.documentElement.toggleAttribute('data-wk-mkt-mine', /scope=mine/.test(u));
      if (/\/api\/market\/auctions\?/.test(u) && !/scope=mine|page_id=/.test(u)) { const p = new URL(u, location.origin); const next = p.pathname + p.search; if (next !== lastMarketUrl) { lastMarketUrl = next; marketFeed.at = 0; } }
    } catch {}
    const done = () => { if (!isFeed) { gameInflight = Math.max(0, gameInflight - 1); lastGameActivity = Date.now(); } };
    return _fetch.apply(this, arguments).then(r => {
      done();
      // Ouverture d'un paquet ou du tirage quotidien : on compte les raretés (un seul lot, sur cet appareil)
      try { if (/\/api\/(packs|daily)\/open\b/.test(u) && r.ok) r.clone().json().then(recordPack).catch(() => {}); } catch {}
      return r;
    }, e => { done(); throw e; });
  };

  // ───────────────────────── Statistiques de drop (paquets + tirage quotidien, cet appareil) ─────────────────────────
  const PACK_KEY = 'precurseurs.packStats.v1';   // compteur propre au script du clan (part de zéro)
  function packLog() { try { return JSON.parse(localStorage.getItem(PACK_KEY)) || []; } catch { return []; } }
  function recordPack(json) {
    const cards = [], seen = new Set();
    const walk = (o, depth) => {
      if (!o || typeof o !== 'object' || depth > 6) return;
      if (Array.isArray(o)) { o.forEach(x => walk(x, depth + 1)); return; }
      if (typeof o.rarity === 'string' && (o.page_id || o.id || o.title)) {
        const k = o.copy || o.instance_id || o.copy_id || `${o.page_id}|${cards.length}`;
        if (!seen.has(k)) { seen.add(k); cards.push(o); }
        return;
      }
      for (const v of Object.values(o)) walk(v, depth + 1);
    };
    walk(json, 0);
    if (!cards.length) return;
    try { window.__wkLastPack = { at: Date.now(), cards: cards.filter(c => c.page_id).map(c => ({ page_id: Number(c.page_id), title: c.title, rarity: c.rarity })) }; } catch {}
    const log = packLog();
    log.push({ t: Date.now(), r: cards.map(c => c.rarity).join(','), s: cards.filter(c => c.shiny).length, u: cards.filter(c => c.ultime).length });
    while (log.length > 30000) log.shift();
    try { localStorage.setItem(PACK_KEY, JSON.stringify(log)); } catch {}
  }

  // Une seule requête du script à la fois, et seulement quand le jeu n'est pas lui-même en train de charger
  // (le navigateur limite les connexions par site : on laisse toujours la priorité à la page).
  let chain = Promise.resolve();
  async function waitForQuietNetwork() {
    for (let i = 0; i < 100; i++) {
      if (gameInflight === 0 && Date.now() - lastGameActivity > 400 && !document.hidden) return;
      await sleep(150);
    }
  }
  function getJSON(url) {
    const run = async () => {
      await waitForQuietNetwork();
      const r = await _fetch.call(window, url, { credentials: 'same-origin', headers: { accept: 'application/json' }, priority: 'low' });
      if (!r.ok) throw new Error(`${r.status} ${url}`);
      return r.json();
    };
    const p = chain.then(run, run);
    chain = p.catch(() => {});
    return p;
  }

  // ───────────────────────── Données (lecture seule) ─────────────────────────
  const mem = { medians: null, mediansAt: 0, collection: null, collectionAt: 0, mine: null, mineAt: 0 };
  const cotes = loadJSON(localStorage, CACHE_KEY, {});   // page_id → { at, hist, open }
  let persistTimer = null;
  const persistCotes = () => {   // écriture groupée, au plus toutes les 2 s
    if (persistTimer) return;
    persistTimer = setTimeout(() => { persistTimer = null; const cutoff = Date.now() - settings.cacheHours * 3600e3; for (const k of Object.keys(cotes)) if (cotes[k].at < cutoff) delete cotes[k]; saveJSON(localStorage, CACHE_KEY, cotes); }, 2000);
  };

  async function getMedians() {
    if (mem.medians && Date.now() - mem.mediansAt < 10 * 60e3) return mem.medians;
    const d = await getJSON('/api/market/data/medians?weeks=12');
    const out = {};
    for (const r of d.rarities || []) {
      const weekly = (r.medians || []).filter(x => x != null);
      const daily = (r.daily || []).filter(x => x != null);
      out[r.rarity] = median(daily.slice(-7)) || (weekly.length ? weekly[weekly.length - 1] : 1);
    }
    mem.medians = out; mem.mediansAt = Date.now();
    return out;
  }

  const COLL_KEY = 'wkAssist.collection.v1';
  async function getCollection(force = false) {
    if (!force && mem.collection && Date.now() - mem.collectionAt < 30 * 60e3) return mem.collection;
    if (!force && !mem.collection) { const c = loadJSON(sessionStorage, COLL_KEY, null); if (c && Date.now() - c.at < 30 * 60e3) { mem.collection = c.stacks; mem.collectionAt = c.at; return c.stacks; } }
    let stacks = [], after = null, guard = 0;
    do {
      const d = await getJSON('/api/collection/stacks?sort=recent' + (after ? `&after=${encodeURIComponent(after)}` : ''));
      stacks = stacks.concat(d.stacks || []);
      after = d.next || null;
      if (!d.stacks || !d.stacks.length) break;
    } while (after && ++guard < 400);   // jusqu'à ~19 000 cartes (avant : 4 800)
    mem.collection = stacks; mem.collectionAt = Date.now();
    // copie allégée en session (titre, description, rareté, lectures, compteurs) pour les autres pages
    try { sessionStorage.setItem(COLL_KEY, JSON.stringify({ at: Date.now(), stacks: stacks.map(c => ({ page_id: c.page_id, title: c.title, description: c.description, best_rarity: c.best_rarity, pageviews: c.pageviews, copies: c.copies, on_market: c.on_market, held_copies: c.held_copies, favorite: c.favorite, last_acquired_at: c.last_acquired_at })) })); } catch {}
    return stacks;
  }

  // Historique + offres en cours d'une carte : 2 requêtes, mises en cache
  async function fetchCote(pageId, rarity) {
    const c = cotes[pageId];
    if (c && !c.partial && Date.now() - c.at < settings.cacheHours * 3600e3) return c;
    let hist = null, open = [];
    try {
      const s = await getJSON(`/api/market/cards/${pageId}/summary`);
      const r = (s.rarities || []).find(x => x.rarity === rarity) || (s.rarities || [])[0];
      if (r) hist = { sales: r.sales, median: r.median, last: r.last_price, lastAt: r.last_at };
    } catch {}
    try {
      const a = await getJSON(`/api/market/auctions?page_id=${pageId}&scope=all&sort=ending`);
      open = (a.auctions || []).filter(x => x.status === 'active' && x.rarity === rarity)
        .map(x => ({ price: x.current_bid || x.starting_price, bids: x.bid_count || 0, mine: !!x.is_mine, ends: x.expires_at }));
    } catch {}
    // Prix payé pour ton (tes) exemplaire(s) : plancher du prix de départ
    let paid = null, paidHow = null;
    try {
      const d = await getJSON(`/api/collection/cards/${pageId}`);
      const mine = (d.instances || []).filter(i => i.rarity === rarity);
      const prices = mine.map(i => i.purchase_price).filter(p => p != null);
      if (prices.length) { paid = Math.max(...prices); paidHow = 'achat'; }
      else {
        // pas de prix direct : dernier prix connu dans la provenance (ex. dernière vente avant import/échange)
        const prov = mine.flatMap(i => i.provenance || []).filter(p => p.price != null).sort((a, b) => new Date(b.at) - new Date(a.at));
        if (prov.length) { paid = prov[0].price; paidHow = prov[0].is_me ? 'achat' : 'dernier prix'; }
      }
    } catch {}
    cotes[pageId] = { at: Date.now(), hist, open, paid, paidHow };
    persistCotes();
    return cotes[pageId];
  }

  // Mes ventes + Bilan : historique complet lu page par page au rythme réglé, gardé 24 h (ou jusqu'au bouton « Actualiser »)
  const MINE_KEY = 'wkAssist.mine.v1';
  let mineLoading = null;
  function getMineCached() { return loadJSON(localStorage, MINE_KEY, null); }
  function mineIsFresh(c) { return c && Date.now() - c.at < settings.cacheHours * 3600e3; }
  async function getMySales(force = false, onProgress) {
    const cached = getMineCached();
    if (!force && mineIsFresh(cached)) return cached;
    if (mineLoading) return mineLoading;
    mineLoading = (async () => {
      let auctions = [], after = null, guard = 0, serverTime = null;
      do {
        const d = await getJSON('/api/market/auctions?scope=mine&sort=newest' + (after ? `&after=${encodeURIComponent(after)}` : ''));
        serverTime = serverTime || d.server_time;
        const batch = d.auctions || [];
        auctions = auctions.concat(batch);
        onProgress && onProgress(auctions.length);
        after = d.next || null;
        if (!batch.length) break;
        // Les pages sont triées des plus récentes aux plus anciennes : dès qu'on dépasse 7 jours de ventes finies, on arrête
        const oldest = batch[batch.length - 1];
        if (oldest && oldest.status !== 'active' && Date.now() - new Date(oldest.expires_at).getTime() > 7 * 86400e3) break;
        if (after) await sleep(settings.delayMs);
      } while (after && ++guard < 60);
      const keep = ['id', 'page_id', 'title', 'rarity', 'status', 'starting_price', 'current_bid', 'min_next_bid', 'bid_count', 'final_price', 'winner_is_me', 'is_mine', 'created_at', 'expires_at', 'closed_at', 'pageviews'];
      const slim = auctions.map(a => Object.fromEntries(keep.filter(k => a[k] !== undefined).map(k => [k, a[k]])));
      const out = { auctions: slim, serverTime, at: Date.now() };
      saveJSON(localStorage, MINE_KEY, out);
      return out;
    })();
    try { return await mineLoading; } finally { mineLoading = null; }
  }
  const sinceStr = at => { const m = Math.round((Date.now() - at) / 60e3); return m < 1 ? "à l'instant" : m < 60 ? `il y a ${m} min` : m < 1440 ? `il y a ${Math.floor(m / 60)} h` : `il y a ${Math.floor(m / 1440)} j`; };
  function refreshBar(body, at, tab) {
    const bar = document.createElement('p'); bar.className = 'wk-muted wk-refresh';
    bar.innerHTML = `Calculé ${sinceStr(at)} · se recalcule tout seul après ${settings.cacheHours} h (tes ventes faites entre-temps n'y sont pas encore) <button class="wk-mini" type="button">Actualiser maintenant</button>`;
    bar.querySelector('button').onclick = async () => {
      body.innerHTML = `<p class="wk-muted">Lecture de l'historique au rythme réglé (${settings.delayMs} ms par page)… <span id="wk-prog">0</span> vente(s) lues.</p>`;
      const prog = () => body.querySelector('#wk-prog');
      await getMySales(true, n => { const el = prog(); if (el) el.textContent = n; });
      if (document.body.contains(body)) openPanel(tab);
    };
    body.prepend(bar);
  }

  // ───────────────────────── Estimation ─────────────────────────
  function viewsFactor(rarity, views) {
    const [lo, hi] = VIEW_BANDS[rarity] || [1, 100];
    const v = Math.max(views || 1, 1);
    const pos = (Math.log(v) - Math.log(lo)) / (Math.log(hi) - Math.log(lo));
    return 0.8 + 0.5 * Math.min(1, Math.max(0, pos));
  }

  /**
   * Ordre de priorité :
   *  1. historique de la carte (médiane pondérée vers la dernière vente) ;
   *  2. offres en cours sur la même carte (on ne se met pas au-dessus d'un exemplaire concurrent sans offre) ;
   *  3. médiane de la rareté × facteur lectures, en dernier recours.
   */
  function unsoldCount(pageId) {
    const c = getMineCached(); if (!c) return 0;
    const now = Date.now();
    return (c.auctions || []).filter(a => a.page_id === pageId && a.status !== 'active' && !a.final_price && new Date(a.expires_at).getTime() <= now).length;
  }
  function estimate(card, medians, cote) {
    const rarity = card.rarity || card.best_rarity;
    const rarMed = medians[rarity] || 1;
    const fallback = Math.round(rarMed * viewsFactor(rarity, card.pageviews));
    let est, basis, detail;
    const h = cote?.hist;
    if (h && h.sales >= 2 && h.median) {
      est = Math.round((h.median * 2 + (h.last || h.median)) / 3);
      basis = `${h.sales} ventes`; detail = `Historique : médiane ${fmt(h.median)}, dernière ${fmt(h.last)} (${h.sales} ventes)`;
    } else if (h && h.sales === 1 && h.last) {
      est = Math.round((h.last + fallback) / 2);
      basis = '1 vente'; detail = `1 vente connue à ${fmt(h.last)}, moyennée avec la médiane ${RARITY_LABEL[rarity].toLowerCase()} (${fmt(fallback)})`;
    } else {
      est = fallback;
      basis = 'rareté'; detail = `Aucune vente connue : médiane ${RARITY_LABEL[rarity].toLowerCase()} ${fmt(rarMed)} × lectures ${viewsFactor(rarity, card.pageviews).toFixed(2)}`;
    }
    const others = (cote?.open || []).filter(o => !o.mine);
    let openNote = '';
    if (others.length) {
      const cheapest = Math.min(...others.map(o => o.price));
      openNote = ` · ${others.length} offre(s) en cours, la moins chère à ${fmt(cheapest)}`;
      if (cheapest < est) { est = Math.max(1, Math.round((est + cheapest) / 2)); detail += `. Ramenée vers l'exemplaire concurrent à ${fmt(cheapest)}`; }
      basis += ` · ${others.length} en vente`;
    }
    est = Math.max(1, est);
    // Décote d'invendu : chaque vente échue sans offre sur cette carte baisse la proposition
    const fails = card.page_id ? unsoldCount(card.page_id) : 0;
    let failNote = '';
    if (fails > 0 && settings.unsoldDiscount > 0) {
      const disc = Math.min(settings.unsoldDiscountMax, fails * settings.unsoldDiscount);
      est = Math.max(1, Math.round(est * (1 - disc)));
      failNote = ` · ${fails} invendu(s) : −${Math.round(disc * 100)} %`;
    }
    const ratio = (settings.ratioByRarity && settings.ratioByRarity[rarity]) || settings.startRatio;
    let start = Math.max(1, Math.round(est * ratio));
    // Planchers : jamais sous le dernier prix de vente de la carte, ni sous ce que tu as payé
    let floorNote = '';
    const floors = [];
    if (h && h.last && fails === 0) floors.push({ v: h.last, why: `dernière vente ${fmt(h.last)}` });   // après un invendu, la dernière vente n'est plus un plancher
    const lossAllowed = settings.lossAfter > 0 && fails >= settings.lossAfter;
    if (cote?.paid && !lossAllowed) floors.push({ v: cote.paid, why: `${cote.paidHow === 'achat' ? 'ton achat' : 'dernier prix'} ${fmt(cote.paid)}` });
    if (cote?.paid && lossAllowed) failNote += ` · vente à perte autorisée (${fails} invendus)`;
    const top = floors.sort((a, b) => b.v - a.v)[0];
    if (top && start < top.v) { start = top.v; floorNote = ` · plancher : ${top.why}`; if (est < top.v) est = top.v; }
    return { estimate: est, start, basis, detail: detail + openNote + failNote + floorNote, open: others.length, floored: !!floorNote, fails };
  }

  // ───────────────────────── Styles ─────────────────────────
  const css = `
  .wk-badge{position:absolute;z-index:5;left:8px;bottom:8px;background:#0b1a2e;color:#f5d36b;border:1px solid #f5d36b66;border-radius:999px;padding:2px 8px;font:600 12px/1.4 system-ui,sans-serif;pointer-events:none;box-shadow:0 1px 4px #0008;max-width:70%;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .wk-badge[data-tone=good]{color:#7be3a6;border-color:#7be3a666}
  .wk-badge[data-tone=high]{color:#ff8a8a;border-color:#ff8a8a66}
  .wk-badge[data-tone=maybe]{color:#ffc46b;border-color:#ffc46b66}
  .wk-toast{position:fixed;left:50%;bottom:90px;transform:translateX(-50%);z-index:10001;background:#0f2140;color:#e8e3d6;border:1px solid #f5d36b66;border-radius:12px;padding:8px 14px;font:13px system-ui,sans-serif;box-shadow:0 6px 20px #000a}
  .wk-badge[data-tone=album]{color:#a6d4fa;border-color:#a6d4fa66}
  html[data-wk-hide-coll] li.pfc-tile[data-wk-mine]{display:none !important}
  html[data-wk-hide-market]:not([data-wk-mkt-mine]) li.pfm-lot[data-wk-mine],
  html[data-wk-hide-market]:not([data-wk-mkt-mine]) li.pfm-lot:has(.pfm-lot__state[data-kind=mine]){display:none !important}
  .wk-fab{touch-action:none;user-select:none}
  .wk-fab[data-dragging]{opacity:.8;cursor:grabbing}
  .wk-tri-pick{outline:2px solid #ff8a8a;outline-offset:-2px}
  li.pfm-lot .wk-badge{max-width:92%}
  .wk-badge[data-tone=loading]{opacity:.6}
  .wk-badge small{opacity:.75;font-weight:400}
  .wk-sell{position:absolute;z-index:6;right:8px;bottom:8px;background:#f5d36b;color:#0b1a2e;border:0;border-radius:999px;padding:3px 10px;font:800 12px/1.4 system-ui,sans-serif;cursor:pointer;box-shadow:0 1px 4px #0008;opacity:0;transition:opacity .15s}
  li.pfc-tile:hover .wk-sell,.wk-sell:focus{opacity:1}
  html[data-wk-touch] .wk-sell{opacity:1}
  @media (max-width:900px){
    .wk-fab{right:12px;bottom:84px;width:42px;height:42px}
    .wk-panel{left:0 !important;right:0 !important;bottom:0 !important;top:auto;width:100vw !important;max-width:100vw !important;max-height:88vh;border-radius:16px 16px 0 0;box-sizing:border-box}
    .wk-panel header{flex-wrap:wrap}
    .wk-row{grid-template-columns:1fr auto;row-gap:2px}
    .wk-row .n{text-align:left}
    .wk-badge{font-size:11px;padding:1px 6px}
    .wk-review{top:auto;bottom:0;left:0;transform:none;max-width:100vw;border-radius:14px 14px 0 0;flex-wrap:wrap}
  }
  .wk-sell[disabled]{opacity:.4;cursor:default}
  .wk-note{margin:8px 0 0;padding:8px 10px;border-radius:10px;background:#f5d36b14;border:1px solid #f5d36b44;color:#e8e3d6;font:13px/1.45 system-ui,sans-serif}
  .wk-note b{color:#f5d36b}
  .wk-note button{margin-left:8px;background:#f5d36b;color:#0b1a2e;border:0;border-radius:8px;padding:3px 8px;font-weight:700;cursor:pointer}
  .wk-fab{position:fixed;right:18px;bottom:18px;z-index:9999;width:46px;height:46px;border-radius:50%;background:#f5d36b;color:#0b1a2e;border:0;font:800 15px system-ui,sans-serif;box-shadow:0 4px 14px #0008;cursor:pointer}
  .wk-panel{position:fixed;right:18px;bottom:74px;z-index:9999;width:min(560px,calc(100vw - 36px));max-height:min(78vh,760px);display:flex;flex-direction:column;background:#0f2140;color:#e8e3d6;border:1px solid #ffffff22;border-radius:16px;box-shadow:0 10px 40px #000a;font:14px/1.45 system-ui,sans-serif}
  .wk-panel header{display:flex;gap:6px;padding:10px 12px;border-bottom:1px solid #ffffff14;align-items:center}
  .wk-panel header button{background:transparent;color:#e8e3d6;border:1px solid #ffffff22;border-radius:999px;padding:5px 11px;cursor:pointer}
  .wk-panel header button[aria-pressed=true]{background:#f5d36b;color:#0b1a2e;border-color:#f5d36b;font-weight:700}
  .wk-panel header .wk-x{margin-left:auto;border:0;font-size:18px}
  .wk-body{overflow:auto;padding:12px}
  .wk-row{display:grid;grid-template-columns:1fr auto auto auto;gap:10px;align-items:center;padding:7px 4px;border-bottom:1px solid #ffffff10}
  .wk-row .t{font-weight:600}.wk-row .d{opacity:.65;font-size:12px}.wk-row .n{text-align:right;white-space:nowrap}
  .wk-row a{color:#f5d36b;text-decoration:none;white-space:nowrap}
  .wk-pill{display:inline-block;font-size:11px;padding:1px 7px;border-radius:999px;background:#ffffff14;margin-right:6px}
  .wk-pill[data-r=C]{background:#2ec27e33;color:#9be6c0}.wk-pill[data-r=PC]{background:#3fa7f533;color:#a6d4fa}.wk-pill[data-r=R]{background:#9b6bff33;color:#cdb7ff}.wk-pill[data-r=SR]{background:#ff5fa233;color:#ffb3d3}.wk-pill[data-r=UR]{background:#ff9f2e33;color:#ffd199}.wk-pill[data-r=L]{background:#f5d36b33;color:#f5d36b}
  .wk-set label{display:block;margin:8px 0}
  .wk-set input[type=number],.wk-set select{background:#0b1a2e;color:#e8e3d6;border:1px solid #ffffff22;border-radius:8px;padding:6px}
  .wk-set .chk{display:flex;gap:6px;align-items:center;margin:6px 0}
  .wk-btn{background:#f5d36b;color:#0b1a2e;border:0;border-radius:10px;padding:8px 14px;font-weight:700;cursor:pointer}
  .wk-btn.line{background:transparent;color:#e8e3d6;border:1px solid #ffffff33}
  .wk-muted{opacity:.7;font-size:12px}
  .wk-stats{display:flex;gap:14px;flex-wrap:wrap;margin:4px 0 12px}
  .wk-stats div{background:#ffffff0c;border-radius:10px;padding:8px 12px}
  .wk-stats b{display:block;font-size:18px;color:#f5d36b}
  .wk-bars{display:flex;gap:4px;align-items:flex-end;height:90px;margin:6px 0 10px}
  .wk-bars div{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:flex-end;height:100%;font-size:9px;opacity:.85}
  .wk-bars i{display:block;width:100%;min-height:2px;background:#f5d36b;border-radius:3px 3px 0 0}
  .wk-bars span{margin-top:3px;white-space:nowrap}
  .wk-ratios{display:flex;flex-wrap:wrap;gap:8px}
  .wk-ratios label{display:inline-flex;align-items:center;gap:4px;margin:0}
  .wk-ratios input{width:64px}
  .wk-refresh{margin:0 0 8px;padding:6px 8px;border-radius:8px;background:#ffffff0a;display:flex;gap:8px;align-items:center;flex-wrap:wrap}
  details.wk-af{border-top:1px solid #ffffff14;padding:4px 0}
  details.wk-af summary{cursor:pointer;padding:4px 0}
  .wk-panel h4{margin:14px 0 6px;color:#f5d36b;font-size:13px;text-transform:uppercase;letter-spacing:.04em}
  `;
  const style = document.createElement('style'); style.textContent = css; document.head.appendChild(style);

  // ───────────────────────── Cartes visibles : badge + bouton Vendre ─────────────────────────
  let collectionByPage = new Map();
  let titleToCard = new Map();
  const queue = [];           // tuiles visibles en attente de cote détaillée
  let pumping = false;

  const io = new IntersectionObserver(entries => {
    for (const en of entries) {
      if (!en.isIntersecting) continue;
      io.unobserve(en.target);
      queue.push(en.target);
    }
    pump();
  }, { rootMargin: '200px' });

  async function pump() {
    if (pumping) return; pumping = true;
    try {
      const medians = await getMedians();
      while (queue.length) {
        const li = queue.shift();
        if (!document.body.contains(li)) continue;
        const id = Number(li.dataset.page);
        const rarity = li.querySelector('[data-rarity]')?.dataset.rarity;
        const card = collectionByPage.get(id) || tileCard(li);
        const fresh = cotes[id] && !cotes[id].partial && Date.now() - cotes[id].at < settings.cacheHours * 3600e3;
        const cote = await fetchCote(id, rarity);
        paintTile(li, estimate(card, medians, cote));
        if (!fresh) await sleep(settings.delayMs);
      }
    } catch {} finally { pumping = false; if (queue.length) pump(); }
  }

  function tileCard(li) {
    return {
      page_id: Number(li.dataset.page),
      best_rarity: li.querySelector('[data-rarity]')?.dataset.rarity,
      pageviews: Number((li.querySelector('.pfc-views strong')?.textContent || '0').replace(/\D/g, '')),
      title: li.querySelector('.ec-name')?.textContent?.trim(),
    };
  }

  function paintTile(li, e) {
    const b = li.querySelector('.wk-badge'); if (!b) return;
    b.dataset.tone = e.open ? 'good' : 'neutral';
    b.innerHTML = `≈ ${fmt(e.estimate)} <small>cr · ${e.basis}${e.floored ? ' · plancher' : ''}</small>`;
    b.title = e.detail;
    li.dataset.wkStart = e.start;
    li.dataset.wkEst = e.estimate;
    li.dataset.wkEstimate = JSON.stringify(e);
    const s = li.querySelector('.wk-sell'); if (s) { s.disabled = false; s.textContent = `Vendre ${fmt(e.start)}`; }
  }

  async function decorateTiles() {
    const medians = await getMedians().catch(() => null);
    if (!medians) return;

    for (const li of document.querySelectorAll('li.pfc-tile[data-page]:not([data-wk])')) {
      li.setAttribute('data-wk', '1');
      const id = Number(li.dataset.page);
      const card = collectionByPage.get(id) || tileCard(li);
      const host = li.querySelector('.pfc-tile__hit') || li;
      if (getComputedStyle(host).position === 'static') host.style.position = 'relative';
      if (settings.badges) {
        const b = document.createElement('span');
        b.className = 'wk-badge'; b.dataset.tone = 'loading';
        const quick = estimate(card, medians, cotes[id]);
        b.innerHTML = `≈ ${fmt(quick.estimate)} <small>cr · ${cotes[id] ? quick.basis : '…'}</small>`;
        b.title = quick.detail;
        host.appendChild(b);
      }
      const onMarket = (collectionByPage.get(id)?.on_market || 0) > 0 || /En vente/.test(li.querySelector('.pfc-tile__info')?.textContent || '');
      if (onMarket) li.setAttribute('data-wk-mine', '1');
      const protectedCard = neverSell(collectionByPage.get(id) || card);
      if (protectedCard) li.setAttribute('data-wk-never', '1');
      if (settings.sellButton && !onMarket && !protectedCard) {
        const s = document.createElement('button');
        s.type = 'button'; s.className = 'wk-sell'; s.textContent = 'Vendre…'; s.disabled = !cotes[id];
        s.title = 'Ouvre la fiche avec le formulaire de vente prêt (prix et durée remplis). Le clic « Mettre en vente » reste à toi.';
        s.addEventListener('click', ev => { ev.preventDefault(); ev.stopPropagation(); let e = null; try { e = JSON.parse(li.dataset.wkEstimate || 'null'); } catch {} prepareSale(id, Number(li.dataset.wkStart) || null, e); });
        li.appendChild(s);
      }
      io.observe(li);
    }

    // Marché : li.pfm-lot — bons plans d'achat (analyse des cartes visibles, au rythme réglé)
    for (const li of document.querySelectorAll('li.pfm-lot:not([data-wk])')) {
      li.setAttribute('data-wk', '1');
      if (li.querySelector('.pfm-lot__state[data-kind=mine]')) li.setAttribute('data-wk-mine', '1');
      if (!settings.badges) continue;
      const host = li.querySelector('.pfm-lot__card') || li;
      if (getComputedStyle(host).position === 'static') host.style.position = 'relative';
      const b = document.createElement('span'); b.className = 'wk-badge'; b.dataset.tone = 'loading';
      b.innerHTML = `<small>…</small>`;
      host.appendChild(b);
      ioMarket.observe(li);
    }
  }

  // ───────────────────────── Marché : bons plans ─────────────────────────
  const marketQueue = []; let marketPumping = false;

  // Lots du marché retrouvés par titre + rareté. On fusionne toutes les pages lues (la liste du jeu se charge
  // par morceaux en défilant) ; si une tuile reste introuvable, on feuillette la liste affichée (8 pages max).
  const lotPay = a => a.current_bid != null ? (a.min_next_bid || a.current_bid) : a.starting_price;
  function addLots(list) {
    for (const a of list || []) {
      const k = norm(a.title) + '|' + a.rarity;
      const prev = marketFeed.byKey.get(k);
      // plusieurs exemplaires de la même carte : on garde le moins cher à payer maintenant
      if (!prev || prev.__at < Date.now() - 60e3 || lotPay(a) < lotPay(prev)) marketFeed.byKey.set(k, Object.assign(a, { __at: Date.now() }));
    }
  }
  const nextCursor = d => d && (d.next || d.next_cursor || d.cursor || (d.page && d.page.next)) || null;
  function withCursor(url, cur) {
    const u = new URL(url, location.origin);
    u.searchParams.delete('after'); u.searchParams.delete('cursor');
    if (cur) u.searchParams.set('after', cur);
    return u.pathname + u.search;
  }
  async function getMarketFeed() {
    if (Date.now() - marketFeed.at < 60e3) return marketFeed.byKey;
    marketFeed.at = Date.now();
    try { addLots((await getJSON(withCursor(lastMarketUrl || '/api/market/auctions?scope=all&sort=newest', null))).auctions); mktDiag.err = ''; } catch (e) { mktDiag.err = String(e && e.message || e).split(' ')[0]; }
    return marketFeed.byKey;
  }
  const searched = new Set();
  const mktDiag = { err: '' };   // pourquoi une cote manque (affiché en petit sur le badge)
  async function findLot(title, rarity) {
    const k = norm(title) + '|' + rarity;
    let a = (await getMarketFeed()).get(k);
    if (a) return a;
    const bases = [...new Set([lastMarketUrl, '/api/market/auctions?scope=all&sort=newest', '/api/market/auctions?scope=all&sort=ending'].filter(Boolean))];
    for (const base of bases) {
      const key = base + '|' + Math.floor(Date.now() / 120e3);   // une même liste n'est feuilletée qu'une fois toutes les 2 min
      if (searched.has(key)) continue;
      searched.add(key);
      let cur = null;
      for (let i = 0; i < 8; i++) {
        let d; try { d = await getJSON(withCursor(base, cur)); } catch (e) { mktDiag.err = String(e && e.message || e).split(' ')[0]; break; }
        addLots(d.auctions);
        if ((a = marketFeed.byKey.get(k))) return a;
        cur = nextCursor(d);
        if (!cur || !(d.auctions || []).length) break;
        await sleep(settings.delayMs);
      }
    }
    return marketFeed.byKey.get(k) || null;
  }

  const ioMarket = new IntersectionObserver(entries => {
    for (const en of entries) { if (!en.isIntersecting) continue; ioMarket.unobserve(en.target); marketQueue.push(en.target); }
    pumpMarket();
  }, { rootMargin: '100px' });

  async function pumpMarket() {
    if (marketPumping) return; marketPumping = true;
    try {
      const medians = await getMedians();
      while (marketQueue.length) {
        const li = marketQueue.shift();
        if (!document.body.contains(li)) continue;
        const rarity = li.querySelector('[data-rarity]')?.dataset.rarity;
        const title = li.querySelector('.ec-name')?.textContent?.trim();
        const a = title && rarity ? await findLot(title, rarity) : null;
        const b = li.querySelector('.wk-badge'); if (!b) continue;
        if (!a) {
          const why = !title ? 'nom ?' : !rarity ? 'rareté ?' : mktDiag.err ? 'err ' + mktDiag.err : `${marketFeed.byKey.size} lots${lastMarketUrl ? '' : ' · liste ?'}`;
          b.dataset.tone = 'neutral'; b.innerHTML = `<small>cote indisponible · ${why}</small>`; continue;
        }
        if (a.is_mine) li.setAttribute('data-wk-mine', '1');
        const fresh = cotes[a.page_id] && Date.now() - cotes[a.page_id].at < settings.cacheHours * 3600e3;
        const cote = await fetchMarketCote(a.page_id, rarity);
        const e = estimate({ ...a, rarity }, medians, cote);
        e.detail = e.detail.replace(/ · plancher : [^·]*$/, '');   // côté achat, pas de plancher
        const albumNames = (settings.modAlbum && !a.owned) ? await albumsMissing(a.page_id) : [];
        paintLot(li, a, e, albumNames);
        if (!fresh) await sleep(settings.delayMs);
      }
    } catch {} finally { marketPumping = false; if (marketQueue.length) pumpMarket(); }
  }

  // Côté achat, seul l'historique compte (pas de prix d'achat, pas de plancher) : 1 requête par carte
  async function fetchMarketCote(pageId, rarity) {
    const c = cotes[pageId];
    if (c && Date.now() - c.at < settings.cacheHours * 3600e3) return { hist: c.hist, open: [] };
    let hist = null;
    try {
      const s = await getJSON(`/api/market/cards/${pageId}/summary`);
      const r = (s.rarities || []).find(x => x.rarity === rarity) || (s.rarities || [])[0];
      if (r) hist = { sales: r.sales, median: r.median, last: r.last_price, lastAt: r.last_at };
    } catch {}
    cotes[pageId] = { at: Date.now(), hist, open: [], paid: null, paidHow: null, partial: true };
    persistCotes();
    return { hist, open: [] };
  }

  // Module 5 : la carte manque-t-elle à un de tes albums ? (cache 24 h, 1 requête, seulement si activé)
  const albumCache = loadJSON(localStorage, 'wkAssist.albums.v1', {});
  async function albumsMissing(pageId) {
    const c = albumCache[pageId];
    if (c && Date.now() - c.at < settings.cacheHours * 3600e3) return c.names;
    let names = [];
    try {
      const d = await getJSON('/api/albums/by-card?page_ids=' + pageId);
      // l'API renvoie les albums qui contiennent la carte (déjà rangée) ou l'attendent (« waiting »)
      names = ((d.cards && d.cards[pageId]) || []).filter(a => a.waiting).map(a => a.title);
      var all = ((d.cards && d.cards[pageId]) || []).map(a => a.title);
    } catch {}
    albumCache[pageId] = { at: Date.now(), names, all: all || [] };
    saveJSON(localStorage, 'wkAssist.albums.v1', albumCache);
    return names;
  }
  // Même chose par lots de 100 (une requête par lot, au rythme réglé) ; onProgress(fait, total)
  async function albumsForMany(pageIds, onProgress) {
    const fresh = id => albumCache[id] && albumCache[id].all && Date.now() - albumCache[id].at < settings.cacheHours * 3600e3;
    const missing = pageIds.filter(id => !fresh(id));
    for (let i = 0; i < missing.length; i += 100) {
      const chunk = missing.slice(i, i + 100);
      try {
        const d = await getJSON('/api/albums/by-card?page_ids=' + chunk.join(','));
        for (const id of chunk) { const list = (d.cards && d.cards[id]) || []; albumCache[id] = { at: Date.now(), names: list.filter(a => a.waiting).map(a => a.title), all: list.map(a => a.title) }; }
      } catch { for (const id of chunk) albumCache[id] = { at: Date.now(), names: [], all: [] }; }
      saveJSON(localStorage, 'wkAssist.albums.v1', albumCache);
      onProgress && onProgress(Math.min(i + 100, missing.length), missing.length);
      if (i + 100 < missing.length) await sleep(settings.delayMs);
    }
  }
  const inAnyAlbum = id => !!((albumCache[id] || {}).all || []).length || !!((albumCache[id] || {}).names || []).length;

  // Module 6 : mémoire des lots analysés à l'écran (pas de balayage), pour l'onglet Bons plans
  const seenDeals = new Map();   // auction id → { a, e, pay, ratio, at }

  function paintLot(li, a, e, albumNames = []) {
    const b = li.querySelector('.wk-badge'); if (!b) return;
    const pay = a.current_bid != null ? (a.min_next_bid || a.current_bid) : a.starting_price;
    seenDeals.set(a.id, { a, e, pay, ratio: pay / e.estimate, albumNames, at: Date.now() });
    const ratio = pay / e.estimate;
    const pct = Math.round((1 - ratio) * 100);
    const margin = e.estimate - pay;
    const reliable = !/rareté/.test(e.basis);
    const minsLeft = Math.round((new Date(a.expires_at).getTime() - Date.now()) / 60e3);
    let tone = 'neutral', label;
    if (ratio <= settings.dealRatio && reliable) { tone = 'good'; label = `Bon plan −${pct}%`; }
    else if (ratio <= settings.dealRatio) { tone = 'maybe'; label = `−${pct}% ?`; }
    else if (ratio > 1.5) { tone = 'high'; label = `+${Math.round((ratio - 1) * 100)}%`; }
    else label = `cote ${fmt(e.estimate)}`;
    const flags = [];
    if (a.owned) flags.push('déjà possédée');
    if (a.is_mine) flags.push('ta vente');
    if (albumNames.length) flags.push(`manque à « ${albumNames[0]} »${albumNames.length > 1 ? ` +${albumNames.length - 1}` : ''}`);
    if (settings.modMusee && museeNeeded().has(a.page_id)) { flags.push('🏛️ manque au musée'); if (tone === 'neutral') tone = 'album'; }
    if (minsLeft >= 0 && minsLeft <= 10 && !a.bid_count) flags.push(`finit dans ${minsLeft} min`);
    if (albumNames.length && tone === 'neutral') tone = 'album';
    b.dataset.tone = tone;
    b.innerHTML = `${label} <small>· cote ${fmt(e.estimate)}${margin > 0 ? ` · +${fmt(margin)}` : ''}${flags.length ? ' · ' + flags.join(' · ') : ''}</small>`;
    b.title = `À payer maintenant : ${fmt(pay)} crowns${a.bid_count ? ` (${a.bid_count} offre(s))` : ' (prix de départ)'} · cote ${fmt(e.estimate)} (${e.basis}${reliable ? '' : ' — peu fiable'}) · ${e.detail}`;
  }

  // ───────────────────────── Préparer une vente (tu valides) ─────────────────────────
  function prepareSale(pageId, start, e) {
    saveJSON(sessionStorage, PENDING_KEY, { pageId, start, e: e || null, at: Date.now() });
    const onCard = Number(new URLSearchParams(location.search).get('carte')) === pageId;
    if (onCard) { openSellFormOrSkip(); return; }
    // Ouvre la fiche via le bouton du jeu (navigation interne, pas de rechargement) ; sinon par l'URL
    const hit = document.querySelector(`li.pfc-tile[data-page="${pageId}"] .pfc-tile__hit`);
    if (hit) { hit.click(); openSellFormOrSkip(); } else { location.href = `/collection?carte=${pageId}`; }
  }

  async function openSellForm() {
    for (let i = 0; i < 40; i++) {
      if (document.querySelector('form.pff-sell')) return true;
      const btn = [...document.querySelectorAll('button')].find(b => /Vendre cet exemplaire/i.test(b.textContent));
      if (btn && !btn.disabled && btn.getAttribute('aria-disabled') !== 'true') { btn.click(); return true; }
      await sleep(150);
    }
    return false;
  }
  // Pendant une chaîne : si la carte ne peut pas être mise en vente (pas de bouton au bout de ~6 s), on passe à la suivante
  async function openSellFormOrSkip() {
    const ok = await openSellForm();
    if (!ok && loadJSON(sessionStorage, REVIEW_KEY, null)) { toast('Cette carte ne peut pas être mise en vente : carte suivante.'); chainAdvance('kept'); }
  }
  function toast(msg) {
    const t = document.createElement('div'); t.className = 'wk-toast'; t.textContent = msg; document.body.appendChild(t);
    setTimeout(() => t.remove(), 3500);
  }

  function setReactInput(input, value) {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(input, String(value));
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }

  // Carte à vendre : d'abord la copie gardée de la collection, sinon la 1re page (cartes obtenues récemment),
  // sinon la fiche de la carte demandée directement au jeu (grosse collection, carte ancienne)
  async function findOwnedCard(pageId) {
    if (!pageId) return null;
    const coll = mem.collection || (await getCollection());
    let card = coll.find(c => c.page_id === pageId);
    if (card) return card;
    try { const d = await getJSON('/api/collection/stacks?sort=recent'); card = (d.stacks || []).find(c => c.page_id === pageId); if (card) { coll.unshift(card); return card; } } catch {}
    try {
      const j = await getJSON('/api/collection/cards/' + pageId);
      if (j && j.card) {
        const inst = j.instances || [];
        const best = inst.reduce((b, i) => RARITIES.indexOf(i.rarity) > RARITIES.indexOf(b) ? i.rarity : b, inst[0] ? inst[0].rarity : j.card.rarity);
        return { ...j.card, best_rarity: best || j.card.rarity, copies: inst.length };
      }
    } catch {}
    return null;
  }

  async function decorateSellForm(form) {
    if (form.dataset.wk) return;
    form.dataset.wk = '1';
    const input = form.querySelector('input[placeholder="Ton prix"], .pff-stepper input');
    if (!input) return;
    const pageId = Number(new URLSearchParams(location.search).get('carte')) || null;
    const rarityTxt = (form.getAttribute('aria-label') || '').match(/exemplaire (.+)$/)?.[1];
    const rarity = RARITIES.find(r => norm(RARITY_LABEL[r]) === norm(rarityTxt)) || null;
    const pending = loadJSON(sessionStorage, PENDING_KEY, null);
    const fromButton = pending && pending.pageId === pageId && Date.now() - pending.at < 60e3;
    if (fromButton) sessionStorage.removeItem(PENDING_KEY);

    const note = document.createElement('div');
    note.className = 'wk-note'; note.textContent = 'Calcul de la cote…';
    form.querySelector('.pff-field')?.appendChild(note);

    // Durée
    if (fromButton) {
      const seg = form.querySelector('.pf-seg');
      const b = seg && [...seg.querySelectorAll('button')].find(x => x.textContent.trim() === settings.duration);
      if (b && b.getAttribute('aria-pressed') !== 'true') b.click();
    }

    try {
      let e;
      if (fromButton && pending.e) {
        e = pending.e;   // prix déjà calculé dans la liste : aucune requête
      } else {
        const medians = await getMedians();
        const card = await findOwnedCard(pageId);
        if (!card) { note.textContent = 'Carte introuvable dans ta collection.'; return; }
        const cote = await fetchCote(pageId, rarity || card.best_rarity);
        e = estimate({ ...card, rarity: rarity || card.best_rarity }, medians, cote);
      }
      const mineHist = (getMineCached()?.auctions || []).filter(a => a.page_id === pageId && a.status !== 'active').sort((x, y) => new Date(y.expires_at) - new Date(x.expires_at)).slice(0, 6);
      const soldStr = mineHist.filter(a => a.final_price).map(a => fmt(a.final_price)).join(', ');
      const unsoldStr = mineHist.filter(a => !a.final_price).map(a => fmt(a.starting_price)).join(', ');
      const histLine = (soldStr || unsoldStr) ? `<br><span class="wk-muted">Tes ventes de cette carte : ${soldStr ? `vendue ${soldStr}` : 'jamais vendue'}${unsoldStr ? ` · invendue à ${unsoldStr}` : ''}.</span>` : '';
      const isNever = (settings.neverSellIds || []).includes(pageId);
      note.innerHTML = `Cote <b>${fmt(e.estimate)} crowns</b> (${e.basis}) · départ conseillé <b>${fmt(e.start)}</b> <button type="button" data-act="apply">Appliquer</button> <button type="button" data-act="never" class="wk-btn line" style="padding:3px 8px;font-size:12px">${isNever ? 'Autoriser la vente' : 'Ne jamais vendre'}</button><br><span class="wk-muted">${e.detail}. Relis, puis clique « Mettre en vente ».</span>${histLine}`;
      const apply = () => setReactInput(input, e.start);
      note.querySelector('[data-act=apply]').addEventListener('click', apply);
      note.querySelector('[data-act=never]').addEventListener('click', () => {
        const ids = new Set(settings.neverSellIds || []); const adding = !ids.has(pageId);
        adding ? ids.add(pageId) : ids.delete(pageId); settings.neverSellIds = [...ids]; saveJSON(localStorage, STORE_KEY, settings);
        // En pleine chaîne (Vendre en chaîne / Invendues) : marquer « ne jamais vendre » fait passer à la carte suivante
        if (adding && loadJSON(sessionStorage, REVIEW_KEY, null)) { [...form.querySelectorAll('button')].find(x => x.textContent.trim() === 'Annuler')?.click(); chainAdvance('kept'); return; }
        form.dataset.wk = ''; note.remove(); decorateSellForm(form);
      });
      if ((settings.fillPrice || fromButton) && !input.value) apply();
      if (fromButton) form.querySelector('button[type=submit]')?.focus();
    } catch (err) {
      note.textContent = 'Cote indisponible (' + err.message + ').';
    }
  }

  // ───────────────────────── Panneau : Mes ventes / Réglages ─────────────────────────
  let panel = null, activeTab = 'invendues';

  function openPanel(tab) {
    activeTab = tab || activeTab;
    const tabs = [];
    if (settings.tabVentes) tabs.push(['ventes', 'Mes ventes']);
    if (settings.modRelist) tabs.push(['invendues', 'Invendues']);
    if (settings.tabPaquets) tabs.push(['paquets', 'Paquets']);
    if (settings.modMusee) tabs.push(['musee', 'Musée']);
    if (settings.modRanger) tabs.push(['albums', 'Albums']);
    tabs.push(['reglages', 'Réglages']);
    if (window.__merlinClan && window.__merlinClan.ok()) tabs.unshift(['clan', 'Clan']);
    if (!panel) {
      panel = document.createElement('div'); panel.className = 'wk-panel';
      panel.innerHTML = `<header></header><div class="wk-body"></div>`;
      if (settings.fabPos && innerWidth > 900) { panel.style.right = Math.max(8, Math.min(innerWidth - 580, settings.fabPos.right)) + 'px'; panel.style.bottom = Math.max(8, Math.min(innerHeight - 260, settings.fabPos.bottom + 56)) + 'px'; }
      document.body.appendChild(panel);
    }
    const header = panel.querySelector('header');
    header.innerHTML = tabs.map(([k, l]) => `<button data-tab="${k}">${l}</button>`).join('') + `<button class="wk-x" title="Fermer">×</button>`;
    header.querySelector('.wk-x').onclick = () => { panel.remove(); panel = null; };
    header.querySelectorAll('[data-tab]').forEach(b => b.onclick = () => openPanel(b.dataset.tab));
    if (!tabs.some(([k]) => k === activeTab)) activeTab = tabs[0][0];
    header.querySelectorAll('[data-tab]').forEach(b => b.setAttribute('aria-pressed', b.dataset.tab === activeTab));
    const body = panel.querySelector('.wk-body');
    body.innerHTML = '<p class="wk-muted">Chargement…</p>';
    ({ ventes: renderVentes, invendues: renderUnsold, paquets: renderPackStats, musee: renderMusee, albums: renderAlbums, chaine: renderChain, tri: renderTri, clan: b => window.__merlinClan.render(b), reglages: renderReglages })[activeTab](body).catch(err => { body.innerHTML = `<p>Erreur : ${err.message}</p>`; });
  }

  async function renderPackStats(body) {
    const per = settings.packPeriod || 'tout';
    const since = { tout: 0, mois: Date.now() - 30 * 864e5, semaine: Date.now() - 7 * 864e5, jour: new Date().setHours(0, 0, 0, 0) }[per] || 0;
    const log = packLog(), list = log.filter(e => e.t >= since);
    const rar = {}; let n = 0, sh = 0, ul = 0;
    for (const e of list) { for (const x of e.r.split(',')) { if (!x) continue; rar[x] = (rar[x] || 0) + 1; n++; } sh += e.s || 0; ul += e.u || 0; }
    const pct = (k, tot) => { const p = k / tot; const err = 1.96 * Math.sqrt(p * (1 - p) / tot); const f = v => (v * 100).toLocaleString('fr-FR', { maximumFractionDigits: v < 0.01 ? 2 : 1 }); return `${f(p)} % <span class="wk-muted">± ${f(err)}</span>`; };
    const keys = [...RARITIES, ...Object.keys(rar).filter(k => !RARITIES.includes(k))];
    const line = (lbl, c) => `<div class="wk-row" style="grid-template-columns:1fr auto auto">${lbl}<span class="n">${c.toLocaleString('fr-FR')}</span><span class="n">${pct(c, n)}</span></div>`;
    body.innerHTML = `<p class="wk-muted" style="color:#f5d36b">📱💻 Statistiques de <b>cet appareil uniquement</b> (cet ordinateur ou ce téléphone) : un paquet ouvert sur un autre appareil n'est pas compté ici. Rien n'est envoyé à Merlin.</p>
      <p>Période : <select id="wk-pk-per">${[['jour', "Aujourd'hui"], ['semaine', '7 derniers jours'], ['mois', '30 derniers jours'], ['tout', 'Tout']].map(([k, l]) => `<option value="${k}" ${k === per ? 'selected' : ''}>${l}</option>`).join('')}</select>
      <span class="wk-muted">${log[0] ? ` · comptage depuis le ${new Date(log[0].t).toLocaleDateString('fr-FR')}` : ' · rien encore : ouvre un paquet ou ton tirage quotidien'}</span></p>
      ${n ? `<h4>📦 Paquets et tirage quotidien — ${list.length.toLocaleString('fr-FR')} ouverture(s), ${n.toLocaleString('fr-FR')} cartes</h4>` +
        keys.map(k => line(`<span><span class="wk-pill" data-r="${k}">${k}</span> ${RARITY_LABEL[k] || k}</span>`, rar[k] || 0)).join('') +
        line('<span>✨ Brillantes</span>', sh) + line('<span>🌟 Ultimes</span>', ul)
      : '<p class="wk-muted">Aucune ouverture enregistrée sur cette période.</p>'}
      <p class="wk-muted">± = marge d'erreur (95 %) : plus il y a d'ouvertures, plus elle se resserre.</p>
      <p><button class="wk-mini" id="wk-pk-reset">Remettre à zéro</button> <span id="wk-pk-confirm"></span></p>`;
    body.querySelector('#wk-pk-per').onchange = e => { settings.packPeriod = e.target.value; saveJSON(localStorage, STORE_KEY, settings); renderPackStats(body); };
    body.querySelector('#wk-pk-reset').onclick = () => {
      const c = body.querySelector('#wk-pk-confirm');
      c.innerHTML = 'Tout effacer ? <button class="wk-mini" id="wk-pk-yes">Oui, effacer</button>';
      c.querySelector('#wk-pk-yes').onclick = () => { localStorage.removeItem(PACK_KEY); renderPackStats(body); };
    };
  }

  const leftStr = (a, now) => { const m = Math.max(0, Math.round((new Date(a.expires_at).getTime() - now) / 60e3)); return m < 60 ? `${m} min` : m < 1440 ? `${Math.floor(m / 60)} h ${m % 60}` : `${Math.floor(m / 1440)} j`; };

  // Ventes en cours seulement : le jeu les donne en premier, on s'arrête à la première vente terminée
  // (2 ou 3 requêtes au lieu de relire tout l'historique).
  let activeMem = null;
  async function getActiveSales(force) {
    if (!force && activeMem && Date.now() - activeMem.at < 60e3) return activeMem;
    const list = []; let after = null, guard = 0;
    do {
      const d = await getJSON('/api/market/auctions?scope=mine&sort=ending' + (after ? '&after=' + encodeURIComponent(after) : ''));
      const page = d.auctions || [];
      const act = page.filter(a => a.status === 'active');
      list.push(...act);
      if (!page.length || act.length < page.length) break;   // une vente terminée : les suivantes le sont aussi
      after = d.next || null;
      if (after) await sleep(settings.delayMs);
    } while (after && ++guard < 20);
    return (activeMem = { auctions: list, at: Date.now() });
  }

  async function renderVentes(body) {
    if (!activeMem) body.innerHTML = '<p class="wk-muted">Lecture de tes ventes en cours…</p>';
    const [{ auctions, at }, medians] = await Promise.all([getActiveSales(false), getMedians()]);
    if (!document.body.contains(body)) return;
    const now = Date.now();
    const active = auctions.filter(a => a.status === 'active' && new Date(a.expires_at).getTime() > now);
    const soon = active.filter(a => new Date(a.expires_at).getTime() - now < 3600e3).sort((a, b) => new Date(a.expires_at) - new Date(b.expires_at));
    const noBid = active.filter(a => !a.bid_count).sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
    const withBid = active.filter(a => a.bid_count);
    const engaged = withBid.reduce((s, a) => s + (a.current_bid || 0), 0);
    const hint = a => { const c = estimate(a, medians, cotes[a.page_id]).estimate; return a.starting_price > c * 1.5 ? `<span class="d" style="color:#ff8a8a">cote ≈ ${fmt(c)} · trop cher ?</span>` : `<span class="d">cote ≈ ${fmt(c)}</span>`; };
    const row = a => `<div class="wk-row"><div><span class="wk-pill" data-r="${a.rarity}">${a.rarity}</span><span class="t">${a.title}</span></div>
      <div class="n">${a.bid_count ? `<b>${fmt(a.current_bid)}</b> <span class="d">${a.bid_count} offre(s)</span>` : `<span class="wk-muted">départ ${fmt(a.starting_price)}</span><br>${hint(a)}`}</div>
      <div class="n wk-muted">${leftStr(a, now)}</div><a href="/marche?vente=${a.id}">Voir ›</a></div>`;
    body.innerHTML = `<div class="wk-stats"><div><b>${active.length}</b>ventes en cours</div><div><b>${withBid.length}</b>avec offre</div><div><b>${noBid.length}</b>sans offre</div><div><b>${fmt(engaged)}</b>crowns en offres reçues</div><div><b>${soon.length}</b>finissent dans l'heure</div></div>
      <h4>Finissent dans l'heure</h4>${soon.map(row).join('') || '<p class="wk-muted">Aucune.</p>'}
      <h4>Sans offre (plus anciennes d'abord)</h4>${noBid.slice(0, 60).map(row).join('') || '<p class="wk-muted">Aucune.</p>'}`;
    { const bar = document.createElement('p'); bar.className = 'wk-muted wk-refresh'; bar.innerHTML = `Ventes en cours lues ${sinceStr(at)} <button class="wk-mini" type="button">Actualiser</button>`; bar.querySelector('button').onclick = async () => { body.innerHTML = '<p class="wk-muted">Lecture de tes ventes en cours…</p>'; await getActiveSales(true); if (document.body.contains(body)) openPanel('ventes'); }; body.prepend(bar); }
  }

  // Onglet Invendues : ventes échues sans acheteur (7 jours), une ligne par carte, bouton « Remettre en vente »
  // → fiche + formulaire prêts (prix décoté, durée), focus sur « Mettre en vente » : tu appuies sur Entrée.
  // Après la mise en vente, la carte sort de la liste et la suivante s'ouvre (« Passer » pour la garder).
  const RELISTED_KEY = 'wkAssist.relisted.v1';   // page_id → date de remise en vente (sortie immédiate de la liste)
  const relisted = loadJSON(localStorage, RELISTED_KEY, {});
  function unsoldList(auctions, coll) {
    const now = Date.now();
    const byPage = new Map();
    for (const a of auctions) {
      if (a.status === 'active' || a.final_price || a.winner_is_me) continue;
      if (new Date(a.expires_at).getTime() > now || now - new Date(a.expires_at).getTime() > 7 * 86400e3) continue;
      if (relisted[a.page_id] && relisted[a.page_id] > new Date(a.expires_at).getTime()) continue;   // remise en vente depuis
      const active = auctions.some(x => x.page_id === a.page_id && x.status === 'active');
      if (active) continue;
      const c = coll && coll.find(x => x.page_id === a.page_id);
      if (c && ((c.copies || 0) - (c.on_market || 0) - (c.held_copies || 0) <= 0 || c.favorite || neverSell(c))) continue;
      if (!c && coll) continue;   // plus dans la collection
      const prev = byPage.get(a.page_id);
      if (!prev || new Date(a.expires_at) > new Date(prev.expires_at)) byPage.set(a.page_id, a);
    }
    return [...byPage.values()].sort((x, y) => new Date(y.expires_at) - new Date(x.expires_at));
  }
  async function renderUnsold(body) {
    if (!mineIsFresh(getMineCached())) body.innerHTML = `<p class="wk-muted">Lecture de tes ventes récentes au rythme réglé… <span id="wk-prog">0</span> lue(s).</p>`;
    const [{ auctions, at }, medians] = await Promise.all([getMySales(false, n => { const el = body.querySelector('#wk-prog'); if (el) el.textContent = n; }), getMedians()]);
    const coll = await getCollection(true).catch(() => mem.collection || null);   // collection fraîche : ne pas reproposer une carte déjà remise en vente
    if (!document.body.contains(body)) return;
    const list = unsoldList(auctions, coll);
    const estById = new Map(list.map(a => { const c = (coll || []).find(x => x.page_id === a.page_id) || a; return [a.page_id, estimate({ ...c, page_id: a.page_id, rarity: a.rarity }, medians, cotes[a.page_id])]; }));
    const row = a => { const e = estById.get(a.page_id);
      return `<div class="wk-row" data-unsold="${a.page_id}"><div><span class="wk-pill" data-r="${a.rarity}">${a.rarity}</span><span class="t">${a.title}</span><div class="d">était à ${fmt(a.starting_price)} · ${e.fails} échec(s) · cote ≈ ${fmt(e.estimate)}${e.floored ? ' · plancher' : ''}</div></div>
      <div class="n"><b>${fmt(e.start)}</b><div class="d">proposé</div></div><div class="n wk-muted">${new Date(a.expires_at).toLocaleDateString('fr-FR')}</div>
      <button class="wk-mini" data-relist="${a.page_id}" data-price="${e.start}" title="Fiche + formulaire prêts ; tu appuies sur Entrée pour mettre en vente. La carte suivante s'ouvre ensuite.">Remettre en vente</button></div>`; };
    body.innerHTML = `<p class="wk-muted">${list.length} carte(s) revenue(s) sans acheteur ces 7 jours. Prix proposé : cote décotée de ${Math.round(settings.unsoldDiscount * 100)} % par échec (max ${Math.round(settings.unsoldDiscountMax * 100)} %)${settings.lossAfter ? `, vente à perte autorisée après ${settings.lossAfter} échecs` : ', jamais sous ton prix d\'achat'}.</p>
      ${list.length > 1 ? `<p><button class="wk-btn" id="wk-unsold-chain">Enchaîner toutes (${list.length})</button> <span class="wk-muted">une touche Entrée par carte ; « Passer » pour garder.</span></p>` : ''}
      ${list.map(row).join('') || '<p class="wk-muted">Aucune.</p>'}`;
    const startChain = (ids) => { saveJSON(sessionStorage, REVIEW_KEY, { queue: ids.map(id => ({ id, e: estById.get(id) || null })), index: 0, done: 0, kept: 0 }); if (panel) { panel.remove(); panel = null; } chainNext(); };
    body.querySelectorAll('[data-relist]').forEach(b => b.onclick = () => startChain([Number(b.dataset.relist)]));
    body.querySelector('#wk-unsold-chain')?.addEventListener('click', () => startChain(list.map(a => a.page_id)));
    refreshBar(body, at, 'invendues');
  }
  const REVIEW_KEY = 'wkAssist.chain.v1';
  function chainNext() {
    const r = loadJSON(sessionStorage, REVIEW_KEY, null); if (!r) return;
    const item = r.queue[r.index];
    const id = item == null ? null : (typeof item === 'object' ? item.id : item);
    if (id == null) { sessionStorage.removeItem(REVIEW_KEY); document.querySelector('.wk-review')?.remove(); if (r.queue.length > 1) alert(`Terminé : ${r.done} remise(s) en vente, ${r.kept} gardée(s).`); return; }
    prepareSale(id, item && item.e ? item.e.start : null, item && item.e ? item.e : null);
    renderChainBar();
  }
  function chainAdvance(kind) {
    const r = loadJSON(sessionStorage, REVIEW_KEY, null); if (!r) return;
    if (kind === 'done') r.done++; else r.kept++;
    r.index++; saveJSON(sessionStorage, REVIEW_KEY, r);
    document.querySelector('.wk-review')?.remove();
    setTimeout(chainNext, kind === 'done' ? 800 : 0);
  }
  function renderChainBar() {
    document.querySelector('.wk-review')?.remove();
    const r = loadJSON(sessionStorage, REVIEW_KEY, null); if (!r || r.queue.length < 2) return;
    const bar = document.createElement('div'); bar.className = 'wk-review';
    bar.innerHTML = `<span class="wk-review__pos">${r.index + 1}/${r.queue.length}</span><span class="wk-review__title">${r.label || 'Invendues'} : Entrée pour mettre en vente, ou</span><button class="wk-btn" data-act="skip">Passer</button><button class="wk-btn line" data-act="stop">Arrêter</button>`;
    bar.querySelector('[data-act=skip]').onclick = () => chainAdvance('kept');
    bar.querySelector('[data-act=stop]').onclick = () => { sessionStorage.removeItem(REVIEW_KEY); bar.remove(); };
    document.body.appendChild(bar);
  }
  // Mise en vente détectée (soumission du formulaire du jeu puis disparition) → sortie immédiate d'Invendues, et suite
  document.addEventListener('submit', ev => {
    const form = ev.target; if (!(form instanceof HTMLFormElement) || !form.matches('form.pff-sell')) return;
    const pageId = Number(new URLSearchParams(location.search).get('carte')) || null;
    (async () => { for (let i = 0; i < 40; i++) { await sleep(250); if (!document.body.contains(form)) { if (pageId) { relisted[pageId] = Date.now(); saveJSON(localStorage, RELISTED_KEY, relisted); const c = (mem.collection || []).find(x => x.page_id === pageId); if (c) c.on_market = (c.on_market || 0) + 1; mem.collectionAt = 0; } if (loadJSON(sessionStorage, REVIEW_KEY, null)) chainAdvance('done'); return; } } })();
  }, true);


  // Onglet Vendre en chaîne : tes cartes vendables, hors favorites, mots-clés « ne jamais vendre » et albums.
  // Cotes chargées au rythme réglé (interruptible, gardées en cache) ; puis Entrée par carte, « Passer » pour garder.
  let chainAbort = false;
  async function renderChain(body) {
    chainAbort = false;
    body.innerHTML = `<p class="wk-muted">Lecture de ta collection à jour…</p>`;
    if (settings.neverSellRadar) await refreshRadar();
    const [medians, coll, mineData] = await Promise.all([getMedians(), getCollection(true), getMySales().catch(() => null)]);   // collection fraîche : l'état « en vente » doit être exact
    if (!document.body.contains(body)) return;
    const sel = RARITIES.filter(r => settings.chainRarities[r]);
    const activeIds = new Set((mineData?.auctions || []).filter(a => a.status === 'active' && new Date(a.expires_at).getTime() > Date.now()).map(a => a.page_id));
    const avail = c => (c.copies || 0) - (c.on_market || 0) - (c.held_copies || 0) > 0 && !(c.on_market > 0) && !activeIds.has(c.page_id);
    let cands = coll.filter(c => avail(c) && !c.favorite && !neverSell(c) && sel.includes(c.best_rarity) && !relisted[c.page_id]);
    const total = cands.length;
    const head = () => `<div class="wk-chain-head"><div class="wk-muted">Raretés : ${RARITIES.map(r => `<span class="chk" style="display:inline-flex;margin-right:8px"><input type="checkbox" data-ch-r="${r}" ${settings.chainRarities[r] ? 'checked' : ''}> ${r}</span>`).join('')} · cote ≥ <input type="number" id="wk-ch-min" min="0" value="${settings.chainMinCote}" style="width:60px;background:#0b1a2e;color:#e8e3d6;border:1px solid #ffffff22;border-radius:6px;padding:3px"> crowns <button class="wk-mini" id="wk-ch-apply">Appliquer</button></div></div>`;
    body.innerHTML = head() + `<p class="wk-muted" id="wk-ch-status">${total} carte(s) vendable(s) hors favorites et mots-clés. Vérification des albums…</p><p><button class="wk-btn line" id="wk-ch-stop">Interrompre</button></p>`;
    const status = () => body.querySelector('#wk-ch-status');
    body.querySelector('#wk-ch-stop').onclick = () => { chainAbort = true; };
    const bindHead = () => { body.querySelector('#wk-ch-apply').onclick = () => { RARITIES.forEach(r => settings.chainRarities[r] = body.querySelector(`[data-ch-r="${r}"]`).checked); settings.chainMinCote = Math.max(0, Number(body.querySelector('#wk-ch-min').value) || 0); saveJSON(localStorage, STORE_KEY, settings); openPanel('chaine'); }; };
    bindHead();
    // 1) albums, par lots
    await albumsForMany(cands.map(c => c.page_id), (done, n) => { const el = status(); if (el) el.textContent = `Vérification des albums : ${done}/${n} carte(s)…`; });
    if (!document.body.contains(body)) return;
    cands = cands.filter(c => !inAnyAlbum(c.page_id));
    const inAlbums = total - cands.length;
    // 2) cotes, une carte à la fois, au rythme réglé ; la liste se dessine au fur et à mesure
    const rows = new Map();
    const list = document.createElement('div'); list.id = 'wk-ch-list';
    body.appendChild(list);
    const draw = () => {
      const arr = [...rows.values()].filter(r => r.e.estimate >= settings.chainMinCote).sort((a, b) => b.e.estimate - a.e.estimate);
      const btn = body.querySelector('#wk-ch-all');
      list.innerHTML = `<p><button class="wk-btn" id="wk-ch-all" ${arr.length ? '' : 'disabled'}>Enchaîner toutes (${arr.length})</button> <span class="wk-muted">Entrée pour mettre en vente, « Passer » pour garder.</span></p>` +
        arr.slice(0, 300).map(({ c, e }) => `<div class="wk-row"><div><span class="wk-pill" data-r="${c.best_rarity}">${c.best_rarity}</span><span class="t">${c.title}</span><div class="d">${c.description || ''}</div></div><div class="n"><b>≈ ${fmt(e.estimate)}</b><div class="d">départ ${fmt(e.start)} · ${e.basis}${e.floored ? ' · plancher' : ''}</div></div><div class="n wk-muted">${fmt(c.pageviews || 0)} lect.</div><button class="wk-mini" data-ch="${c.page_id}">Préparer</button></div>`).join('') + (arr.length > 300 ? `<p class="wk-muted">… et ${arr.length - 300} de plus.</p>` : '');
      const start = ids => { saveJSON(sessionStorage, REVIEW_KEY, { queue: ids.map(id => ({ id, e: rows.get(id)?.e || null })), index: 0, done: 0, kept: 0, label: 'Vendre en chaîne' }); chainAbort = true; if (panel) { panel.remove(); panel = null; } chainNext(); };
      list.querySelector('#wk-ch-all')?.addEventListener('click', () => start(arr.map(r => r.c.page_id)));
      list.querySelectorAll('[data-ch]').forEach(b => b.onclick = () => start([Number(b.dataset.ch)]));
    };
    let n = 0;
    for (const c of cands) {
      if (chainAbort || !document.body.contains(body)) break;
      const fresh = cotes[c.page_id] && !cotes[c.page_id].partial && Date.now() - cotes[c.page_id].at < settings.cacheHours * 3600e3;
      const cote = await fetchCote(c.page_id, c.best_rarity);
      rows.set(c.page_id, { c, e: estimate(c, medians, cote) });
      n++;
      const el = status(); if (el) el.textContent = `${inAlbums} carte(s) dans un album écartée(s). Cotes : ${n}/${cands.length}${fresh ? '' : ' (chargement au rythme réglé)'}…`;
      if (n % 5 === 0 || n === cands.length) draw();
      if (!fresh) await sleep(settings.delayMs);
    }
    draw();
    const el = status(); if (el) el.textContent = `${inAlbums} carte(s) dans un album écartée(s) · ${n}/${cands.length} cote(s) ${chainAbort ? 'chargées (interrompu — les cotes déjà chargées restent utilisables)' : 'à jour'}.`;
    body.querySelector('#wk-ch-stop')?.remove();
  }

  // Tri intelligent : défausse préparée (lectures ET cote), à partir des cotes déjà en cache — aucune requête.
  // Le script ne défausse jamais : il coche les cartes, tu utilises l'action groupée du jeu.
  async function renderTri(body) {
    const [medians, coll] = await Promise.all([getMedians(), getCollection(true)]);
    const rates = { C: 1, PC: 2, R: 5, SR: 15, UR: 40, L: 100 };
    const th = settings.triViewsByRarity || {};
    const sel = RARITIES.filter(r => (th[r] || 0) > 0);
    const minAge = (settings.triMinAgeDays || 0) * 86400e3;
    const eligible = coll.filter(c => sel.includes(c.best_rarity) && !c.favorite && !neverSell(c) && (c.copies || 0) - (c.on_market || 0) - (c.held_copies || 0) > 0 && (!minAge || !c.last_acquired_at || Date.now() - new Date(c.last_acquired_at).getTime() >= minAge));
    let lowViews = eligible.filter(c => (c.pageviews || 0) < th[c.best_rarity]);
    if (settings.triSkipAlbum) lowViews = lowViews.filter(c => !((albumCache[c.page_id] || {}).names || []).length);
    const known = lowViews.filter(c => cotes[c.page_id]);
    const unknown = lowViews.length - known.length;
    const rows = known.map(c => ({ c, e: estimate(c, medians, cotes[c.page_id]) }));
    const toDiscard = rows.filter(r => r.e.estimate < settings.triCote);
    const keepSell = rows.filter(r => r.e.estimate >= settings.triCote).sort((a, b) => b.e.estimate - a.e.estimate);
    const crowns = toDiscard.reduce((s, r) => s + (rates[r.c.best_rarity] || 0), 0);
    const onScreen = toDiscard.filter(r => document.querySelector(`li.pfc-tile[data-page="${r.c.page_id}"] input[type=checkbox]`)).length;
    const row = r => `<div class="wk-row"><div><span class="wk-pill" data-r="${r.c.best_rarity}">${r.c.best_rarity}</span><span class="t">${r.c.title}</span><div class="d">${fmt(r.c.pageviews || 0)} lectures · défausse ${rates[r.c.best_rarity]}</div></div><div class="n"><b>≈ ${fmt(r.e.estimate)}</b><div class="d">${r.e.basis}</div></div><a href="/collection?carte=${r.c.page_id}">Ouvrir ›</a></div>`;
    body.innerHTML = `<p class="wk-muted">Critères (Réglages) : lectures &lt; ${sel.map(r => `${r} ${th[r]}`).join(', ') || '—'} ; cote &lt; ${settings.triCote} crowns${settings.triMinAgeDays ? ` ; acquises depuis ≥ ${settings.triMinAgeDays} j` : ''}${settings.triSkipAlbum ? ' ; jamais celles qui manquent à un album (parmi celles déjà vérifiées)' : ''}. Favorites, « ne jamais vendre », cartes en vente ou en échange exclues. Seules les cartes dont la cote est déjà connue sont évaluées${unknown ? ` — ${unknown} carte(s) peu lues n'ont pas encore de cote : fais-les défiler dans la collection pour les évaluer` : ''}.</p>
      <div class="wk-stats"><div><b>${toDiscard.length}</b>à défausser</div><div><b>${fmt(crowns)}</b>crowns récupérés</div><div><b>${keepSell.length}</b>peu lues mais à vendre plutôt</div></div>
      <p><button class="wk-btn" id="wk-tri-check" ${onScreen ? '' : 'disabled'}>Cocher les ${onScreen} visibles à l'écran</button> <button class="wk-btn line" id="wk-tri-uncheck">Tout décocher</button></p>
      <p class="wk-muted">Après cochage, utilise l'action groupée du jeu (en haut de la collection) : c'est toi qui cliques « Défausser ». Les cartes cochées restent surlignées en rouge. Vérifie la liste avant.</p>
      ${keepSell.length ? `<h4>Peu lues mais cotées ≥ ${settings.triCote} : à vendre, pas à défausser</h4>${keepSell.slice(0, 40).map(row).join('')}` : ''}
      <h4>À défausser (${toDiscard.length})</h4>${toDiscard.slice(0, 150).map(row).join('') || '<p class="wk-muted">Aucune.</p>'}${toDiscard.length > 150 ? `<p class="wk-muted">… et ${toDiscard.length - 150} de plus.</p>` : ''}`;
    const setChecked = (li, on) => { const cb = li.querySelector('input[type=checkbox]'); if (!cb || cb.checked === on) return; cb.click(); li.classList.toggle('wk-tri-pick', on); };
    body.querySelector('#wk-tri-check').onclick = () => { toDiscard.forEach(r => { const li = document.querySelector(`li.pfc-tile[data-page="${r.c.page_id}"]`); if (li) setChecked(li, true); }); };
    body.querySelector('#wk-tri-uncheck').onclick = () => { document.querySelectorAll('li.pfc-tile').forEach(li => setChecked(li, false)); };
  }

  async function renderReglages(body) {
    body.innerHTML = `<div class="wk-set">
      <h4>Fonctions</h4>
      <label class="chk"><input type="checkbox" id="wk-badges" ${settings.badges ? 'checked' : ''}> <b>Cotes</b> : badge de cote sur les cartes visibles (collection, marché)</label>
      <label class="chk" style="margin-left:24px"><input type="checkbox" id="wk-packs" ${settings.modPacks ? 'checked' : ''}> … et sur les cartes tirées d'un paquet</label>
      <h4>Onglets</h4>
      <label class="chk"><input type="checkbox" id="wk-tab-ventes" ${settings.tabVentes ? 'checked' : ''}> Onglet <b>Mes ventes</b> (ventes en cours, offres, celles qui finissent dans l'heure)</label>
      <label class="chk"><input type="checkbox" id="wk-tab-paquets" ${settings.tabPaquets ? 'checked' : ''}> Onglet <b>Paquets</b> (statistiques de drop de cet appareil)</label>
      <label class="chk"><input type="checkbox" id="wk-musee" ${settings.modMusee ? 'checked' : ''}> Onglet <b>Musée</b> (quête de la semaine, tes cartes qui manquent au musée, réserve, envoi à Merlin)</label>
      <label class="chk" style="margin-left:24px"><input type="checkbox" id="wk-musee-pop" ${settings.museePopup ? 'checked' : ''}> … et encadré « Pour le musée » à l'ouverture d'un paquet</label>
      <label style="margin-left:24px">Mot-clé de ton album de réserve : <input type="text" id="wk-musee-kw" value="${esc(settings.museeKeyword || 'Musée')}" style="width:120px;background:#0b1a2e;color:#e8e3d6;border:1px solid #ffffff22;border-radius:8px;padding:4px"> <span class="wk-muted">(il suffit qu'il soit dans le titre)</span></label>
      <label class="chk"><input type="checkbox" id="wk-ranger" ${settings.modRanger ? 'checked' : ''}> Onglet <b>Albums</b> (tes cartes proposées pour le bon album, « Tout ajouter », progression)</label>
      <h4>Bouton</h4>
      <label class="chk"><input type="checkbox" id="wk-lock" ${settings.fabLock ? 'checked' : ''}> Verrouiller le bouton à sa place (on ne peut plus le déplacer)</label>
      <p><button class="wk-mini" type="button" id="wk-fab-reset">Remettre le bouton en bas à droite</button> <span class="wk-muted">Il reste toujours visible, même si tu redimensionnes la fenêtre.</span></p>
      <h4>Ne jamais vendre</h4>
      <label>Mots-clés (titre + description, séparés par des virgules) : ces cartes sont marquées « ne jamais vendre »<br><textarea id="wk-never" rows="2" style="width:100%;box-sizing:border-box;background:#0b1a2e;color:#e8e3d6;border:1px solid #ffffff22;border-radius:8px;padding:6px">${settings.neverSellKeywords || ''}</textarea></label>
      <label class="chk"><input type="checkbox" id="wk-radar" ${settings.neverSellRadar ? 'checked' : ''}> Reprendre aussi les mots-clés de mon Radar du marché <button class="wk-mini" type="button" id="wk-radar-refresh">Relire le Radar</button></label>
      <p class="wk-muted">Lu dans le Radar : ${radarWords.length ? radarWords.map(w => `<span class="wk-pill">${w}</span>`).join(' ') : '<i>rien pour l\'instant</i>'}${radarIds.size ? ` · ${radarIds.size} carte(s) précise(s)` : ''}.</p>
      <p class="wk-muted">${(settings.neverSellIds || []).length} carte(s) marquée(s) avec le bouton « Ne jamais vendre » de leur fiche. <button class="wk-mini" type="button" id="wk-never-clear">Tout démarquer</button></p>
      <p><button class="wk-btn" id="wk-save">Enregistrer</button> <button class="wk-btn line" id="wk-clear">Vider le cache des cotes</button></p>
      <p class="wk-muted">${Object.keys(cotes).length} cote(s) en cache. Le script ne vend et n'enchérit jamais à ta place.</p></div>`;
    // Onglets : enregistrés dès qu'on coche
    const tabSave = () => { const q = id => body.querySelector('#' + id).checked; settings.tabVentes = q('wk-tab-ventes'); settings.tabPaquets = q('wk-tab-paquets'); settings.modMusee = q('wk-musee'); settings.museePopup = q('wk-musee-pop') && settings.modMusee; settings.modRanger = q('wk-ranger'); saveJSON(localStorage, STORE_KEY, settings); if (!settings.museePopup) renderMuseeBox(); openPanel('reglages'); };
    ['wk-tab-ventes', 'wk-tab-paquets', 'wk-musee', 'wk-musee-pop', 'wk-ranger'].forEach(id => body.querySelector('#' + id).onchange = tabSave);
    body.querySelector('#wk-save').onclick = () => {
      const chk = id => body.querySelector('#' + id).checked;
      settings.tabVentes = chk('wk-tab-ventes'); settings.tabPaquets = chk('wk-tab-paquets');
      settings.fabLock = chk('wk-lock'); settings.badges = chk('wk-badges'); settings.modPacks = chk('wk-packs') && settings.badges;
      settings.neverSellKeywords = body.querySelector('#wk-never').value; settings.neverSellRadar = chk('wk-radar');
      settings.modMusee = chk('wk-musee'); settings.museePopup = chk('wk-musee-pop') && settings.modMusee; settings.modRanger = chk('wk-ranger');
      settings.museeKeyword = body.querySelector('#wk-musee-kw').value.trim() || 'Musée';
      Object.assign(settings, CLAN_OFF);
      saveJSON(localStorage, STORE_KEY, settings);
      applyTouchFlag(); applyHideFlags();
      openPanel('reglages');
    };
    body.querySelector('#wk-fab-reset').onclick = () => { settings.fabPos = null; saveJSON(localStorage, STORE_KEY, settings); document.querySelector('.wk-fab')?.wkApply?.(); };
    body.querySelector('#wk-clear').onclick = () => { for (const k of Object.keys(cotes)) delete cotes[k]; persistCotes(); openPanel('reglages'); };
    body.querySelector('#wk-radar-refresh').onclick = async () => { await refreshRadar(true); openPanel('reglages'); };
    body.querySelector('#wk-never-clear').onclick = () => { settings.neverSellIds = []; saveJSON(localStorage, STORE_KEY, settings); openPanel('reglages'); };
  }

  // Module 7 : cartes tirées d'un paquet (page /paquets) — cote, nouvelle / déjà possédée, albums
  let packBusy = false;
  async function decoratePackCards() {
    if (packBusy || !settings.modPacks || !location.pathname.startsWith('/paquets')) return;
    packBusy = true;
    try { await decoratePackCardsNow(); } finally { packBusy = false; }
  }
  async function decoratePackCardsNow() {
    // Le jeu réutilise les mêmes cartes d'un paquet à l'autre (et les prépare cachées) : on ne regarde que les cartes
    // visibles, et on repeint dès que le nom ou la rareté affichés changent.
    const visible = el => { const r = el.getBoundingClientRect(); return r.width > 20 && r.height > 20 && r.bottom > 0 && r.top < innerHeight && getComputedStyle(el).visibility !== 'hidden'; };
    const cards = [...document.querySelectorAll('.ec-card[data-rarity]')].filter(c => !c.closest('li.pfc-tile, li.pfm-lot'))
      .map(c => ({ c, title: c.querySelector('.ec-name')?.textContent?.trim(), rarity: c.dataset.rarity }))
      .filter(x => x.title && x.title !== 'Wikingdom' && visible(x.c) && x.c.dataset.wkKey !== x.title + '|' + x.rarity);   // « Wikingdom » = dos de carte
    if (!cards.length) return;
    const medians = await getMedians().catch(() => null); if (!medians) return;
    // Les cartes qu'on vient de tirer sont en tête de la collection « récentes » : une seule page suffit
    let recent = [];
    try { recent = (await getJSON('/api/collection/stacks?sort=recent')).stacks || []; } catch {}
    const coll = recent.length ? null : await getCollection().catch(() => null);
    const byTitle = new Map([...(coll || []), ...recent].map(c => [norm(c.title) + '|' + c.best_rarity, c]));
    const byTitleAny = new Map([...(coll || []), ...recent].map(c => [norm(c.title), c]));
    for (const { c, title, rarity } of cards) {
      const key = title + '|' + rarity;
      c.dataset.wkKey = key; c.setAttribute('data-wk', '1');
      const known = byTitle.get(norm(title) + '|' + rarity) || byTitleAny.get(norm(title));
      const host = c.querySelector('.ec-front') || c; if (getComputedStyle(host).position === 'static') host.style.position = 'relative';
      let b = host.querySelector(':scope > .wk-badge');
      if (!b) { b = document.createElement('span'); b.className = 'wk-badge'; host.appendChild(b); }
      b.dataset.tone = 'loading'; b.innerHTML = `<small>…</small>`;
      const card = known || { best_rarity: rarity, pageviews: null, title };
      const paint = () => {   // « Nouvelle » est déjà affiché par le jeu : le badge ne montre que la cote
        if (c.dataset.wkKey !== key) return;   // la carte a changé entre-temps
        const e = estimate({ ...card, rarity }, medians, known ? cotes[known.page_id] : null);
        b.dataset.tone = 'good';
        b.innerHTML = `≈ ${fmt(e.estimate)} <small>cr · ${e.basis}</small>`;
        b.title = e.detail;
      };
      paint();
      if (known && known.page_id) packQueue.push({ id: known.page_id, rarity, paint, live: () => c.dataset.wkKey === key });
    }
    runPackQueue();   // la vraie cote (ventes passées) arrive ensuite, sans bloquer l'affichage du paquet suivant
  }
  const packQueue = [];
  let packQueueRunning = false;
  async function runPackQueue() {
    if (packQueueRunning) return;
    packQueueRunning = true;
    try {
      while (packQueue.length) {
        const t = packQueue.shift();
        if (!t.live()) continue;   // carte déjà remplacée par le paquet suivant
        try { await fetchCote(t.id, t.rarity); t.paint(); } catch {}
        await sleep(settings.delayMs);
      }
    } finally { packQueueRunning = false; }
  }


  function applyHideFlags() {
    document.documentElement.toggleAttribute('data-wk-hide-coll', !!settings.hideMineCollection);
    document.documentElement.toggleAttribute('data-wk-hide-market', !!settings.hideMineMarket);
  }
  function makeDraggable(btn) {
    // Toujours ramené dans la fenêtre, même après un redimensionnement
    const clamp = pos => {
      const w = btn.offsetWidth || 46, h = btn.offsetHeight || 46;
      return { right: Math.max(4, Math.min(innerWidth - w - 4, pos.right)), bottom: Math.max(4, Math.min(innerHeight - h - 4, pos.bottom)) };
    };
    const apply = pos => {
      if (!pos) { btn.style.right = ''; btn.style.bottom = ''; return; }
      const c = clamp(pos); btn.style.right = c.right + 'px'; btn.style.bottom = c.bottom + 'px';
    };
    btn.wkApply = () => apply(settings.fabPos);
    requestAnimationFrame(() => apply(settings.fabPos));
    let rz; addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(() => apply(settings.fabPos), 100); });
    let start = null, moved = false;
    btn.addEventListener('pointerdown', ev => { if (settings.fabLock) return; start = { x: ev.clientX, y: ev.clientY, r: parseFloat(getComputedStyle(btn).right), b: parseFloat(getComputedStyle(btn).bottom) }; moved = false; btn.setPointerCapture(ev.pointerId); });
    btn.addEventListener('pointermove', ev => { if (!start) return; const dx = ev.clientX - start.x, dy = ev.clientY - start.y; if (!moved && Math.hypot(dx, dy) < 6) return; moved = true; btn.setAttribute('data-dragging', '1');
      const r = Math.max(4, Math.min(innerWidth - btn.offsetWidth - 4, start.r - dx)), b = Math.max(4, Math.min(innerHeight - btn.offsetHeight - 4, start.b - dy)); btn.style.right = r + 'px'; btn.style.bottom = b + 'px'; });
    const end = () => { if (!start) return; start = null; btn.removeAttribute('data-dragging'); if (moved) { settings.fabPos = { right: parseFloat(btn.style.right), bottom: parseFloat(btn.style.bottom) }; saveJSON(localStorage, STORE_KEY, settings); setTimeout(() => { moved = false; }, 0); } };
    btn.addEventListener('pointerup', end); btn.addEventListener('pointercancel', end);
    btn.addEventListener('click', ev => { if (moved) { ev.stopImmediatePropagation(); ev.preventDefault(); } }, true);
    btn.title = settings.fabLock ? 'Les Précurseurs' : 'Les Précurseurs — glisser pour déplacer';
  }
  function applyTouchFlag() {
    const touch = settings.mobileSell && (matchMedia('(hover: none)').matches || matchMedia('(max-width: 900px)').matches);
    document.documentElement.toggleAttribute('data-wk-touch', touch);
  }

  // ───────────────────────── Musée du clan ─────────────────────────
  // Lecture seule du musée (le jeu donne, case par case : la carte, vide/posée, qui l'a posée et quand).
  // Le script ne pose jamais de carte au musée : il te montre lesquelles tu as, et range en réserve sur ton clic.
  const MUSEE_KEY = 'precurseurs.musee.v1';
  const esc = t => String(t == null ? '' : t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
  let musee = loadJSON(localStorage, MUSEE_KEY, null);   // { at, slug, semaine, albums: [{ key, title, slots, filled }], cases: [{ page_id, title, rarity, album, key, state, by, at }] }
  let museeLoading = null;
  async function clanSlug() {
    const me = await getJSON('/api/me/clan');
    return me && me.clan && me.clan.slug;
  }
  async function loadMusee(force = false, onProgress) {
    if (!force && musee && Date.now() - musee.at < 30 * 60e3) return musee;
    if (museeLoading) return museeLoading;
    museeLoading = (async () => {
      const slug = await clanSlug();
      if (!slug) throw new Error('pas de clan');
      const root = await getJSON(`/api/clans/${encodeURIComponent(slug)}/musee`);
      const albums = (root.albums || []).map(a => ({ key: a.key, title: a.title, slots: a.slots, filled: a.filled, posees: a.posees || 0 }));
      const cases = [];
      for (let i = 0; i < albums.length; i++) {
        const a = albums[i];
        try {
          const d = await getJSON(`/api/clans/${encodeURIComponent(slug)}/musee/${encodeURIComponent(a.key)}`);
          for (const c of d.cases || []) cases.push({ page_id: c.page_id, title: c.title, rarity: c.rarity, album: a.title, key: a.key, state: c.state, by: c.by || null, at: c.at || null });
        } catch {}
        onProgress && onProgress(i + 1, albums.length);
        if (i + 1 < albums.length) await sleep(settings.delayMs);
      }
      musee = { at: Date.now(), slug, semaine: root.semaine || null, albums, cases };
      saveJSON(localStorage, MUSEE_KEY, musee);
      museeNeededCache = null;
      return musee;
    })().finally(() => { museeLoading = null; });
    return museeLoading;
  }
  // Cases encore vides : page_id → [albums]
  let museeNeededCache = null;
  function museeNeeded() {
    if (museeNeededCache) return museeNeededCache;
    const m = new Map();
    for (const c of (musee && musee.cases) || []) if (c.state !== 'posee') { if (!m.has(c.page_id)) m.set(c.page_id, []); m.get(c.page_id).push(c.album); }
    return (museeNeededCache = m);
  }
  // Début de la semaine du Championnat (lundi 0 h)
  function weekStart() { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return d.getTime(); }
  function poseesThisWeek() {
    const since = weekStart(), by = new Map();
    for (const c of (musee && musee.cases) || []) {
      if (c.state !== 'posee' || !c.by || !c.at || new Date(c.at).getTime() < since) continue;
      if (!by.has(c.by)) by.set(c.by, []);
      by.get(c.by).push(c);
    }
    return by;
  }

  // Albums perso (les tiens) : même façon de ranger que ton script perso (POST /api/albums/{id}/cards)
  const MYALB_KEY = 'precurseurs.myAlbums.v2';
  let myAlbums = loadJSON(localStorage, MYALB_KEY, null);   // { at, full, list: [{ id, title, key, ids: [page_id], miss: [page_id] }] }
  let myAlbumsLoading = null;
  // full = false : seulement la liste (titres) ; full = true : aussi le contenu de chaque album (onglet Albums), au rythme réglé
  // Lecture gardée 24 h. Quand on relit, seuls les albums qui ont changé (date de mise à jour, nombre de cases ou de cartes
  // possédées) sont rouverts, au rythme réglé : les autres reprennent ce qui était déjà lu (1 seule requête si rien n'a bougé).
  const albSig = a => [a.updated_at || '', a.slots ?? '', a.owned ?? ''].join('|');
  async function loadMyAlbums(force = false, onProgress, full = false) {
    if (!force && myAlbums && Date.now() - myAlbums.at < 24 * 3600e3 && (!full || myAlbums.full)) return myAlbums;
    if (myAlbumsLoading) return myAlbumsLoading;
    myAlbumsLoading = (async () => {
      const d = await getJSON('/api/albums');
      const albums = d.albums || [], list = [];
      const prev = new Map(((myAlbums && myAlbums.list) || []).map(a => [a.id, a]));
      const wasFull = !!(myAlbums && myAlbums.full);
      const toRead = full ? albums.filter(a => { const p = prev.get(a.id); return !wasFull || !p || p.sig !== albSig(a); }) : [];
      const read = new Set(toRead.map(a => a.id));
      let n = 0;
      for (const a of albums) {
        const p = prev.get(a.id) || {};
        let ids = p.ids || [], miss = p.miss || [];
        if (read.has(a.id)) {
          try { const sl = (await getJSON('/api/albums/' + a.id)).slots || []; ids = sl.map(x => x.page_id); miss = sl.filter(x => !x.owned).map(x => x.page_id); } catch {}
          n++; onProgress && onProgress(n, toRead.length);
          if (n < toRead.length) await sleep(settings.delayMs);
        }
        list.push({ id: a.id, title: a.title, key: ruleKey(a.title), ids, miss, sig: full || wasFull ? albSig(a) : p.sig });
      }
      myAlbums = { at: Date.now(), full: full || wasFull, list, relus: toRead.length };
      saveJSON(localStorage, MYALB_KEY, myAlbums);
      return myAlbums;
    })().finally(() => { myAlbumsLoading = null; });
    return myAlbumsLoading;
  }
  // En arrière-plan, à l'ouverture du jeu : remet les albums à jour (seulement ceux qui ont changé), pour que l'onglet
  // Albums s'ouvre tout de suite. Une fois par heure au plus ; le script laisse toujours la priorité aux chargements du jeu.
  function albumsBackground() {
    if (!settings.modRanger) return;
    if (myAlbums && myAlbums.full && Date.now() - myAlbums.at < 3600e3) return;
    loadMyAlbums(true, null, true).catch(() => {});
  }

  // ── Règles de rangement : reprises telles quelles du script perso (onglet « Albums ») ──
  // Règles par album (sur la description de la carte, ou son intro si elle n'en a pas) + albums nommés d'après
  // une série/un film (« Saison 3 de Friends » → album « Friends »). On ne propose que les albums qui ne
  // contiennent pas déjà la carte. L'ajout se fait uniquement au clic sur « Ajouter » (même requête que le jeu).
  const descOf = c => (c.description || (c.intro || '').slice(0, 220) || '');
  const ADULT = /pornograph|films? (pour adultes|x\b)/i;
  const isPerso = d => /personnage|duo de personnages/i.test(d);
  const isSeason = c => /^saison \d+|^liste des épisodes/i.test(c.title || '') || /^saison|épisode/i.test(c.description || '');
  const ALBUM_RULES = {
    'film': c => { const d = descOf(c); return !isPerso(d) && !ADULT.test(d) && /^(film|téléfilm|court[- ]métrage|long[- ]métrage)\b|\bfilm (américain|français|britannique|italien|allemand|japonais|espagnol|coréen|indien|réalisé|de |d['’])|^\S.* est un (film|téléfilm)\b/i.test(d); },
    'serie': c => { const d = descOf(c); return !isPerso(d) && !isSeason(c) && /(série télévisée|série de télévision|sitcom|feuilleton télévisé|série d'animation|série animée|web-série)/i.test(d); },
    'acteurs francais': c => { const d = c.description || ''; return !ADULT.test(d) && /(acteur|actrice|comédien|comédienne|doubleur|doubleuse|humoriste|réalisateur|réalisatrice|cinéaste)/i.test(d) && /(français|française|franco-)/i.test(d); },
    'acteurs internationaux': c => { const d = c.description || ''; return !ADULT.test(d) && /(acteur|actrice|comédien|comédienne|doubleur|doubleuse|humoriste)/i.test(d) && !/(français|française|franco-)/i.test(d) && !/^(chanteu|rappeu|auteur-compositeur|auteure compositrice)/i.test(d); },
    'realisateurs': c => { const d = c.description || ''; return !ADULT.test(d) && !isPerso(d) && /(réalisateur|réalisatrice|cinéaste|metteur en scène)/i.test(d) && !/^(film|téléfilm|série|court)/i.test(d); },
    'chanteurs et musiciens': c => { const d = c.description || ''; return !isPerso(d) && !/^(album|chanson|single|compilation)/i.test(d) && (/^(chanteu|rappeu|auteur-compositeur|auteure compositrice|musicien|compositeur|compositrice|guitariste|pianiste|violoniste|batteu|dj\b|artiste lyrique)/i.test(d) || /^(duo|groupe|trio)\b.*(musique|musical|rock|pop|rap|m[ée]tal|punk|jazz|reggae|\bDJ\b|électro|soul|folk|chanteu)/i.test(d) || (!/(acteur|actrice)/i.test(d) && /(chanteu|rappeu|musicien|groupe de musique|groupe de rock|groupe de pop|compositeu|\bDJ\b|guitariste|batteu|pianiste|bassiste|violoniste)/i.test(d))); },
    'albums et chansons': c => { const d = c.description || ''; return /^(album|chanson|single|compilation)\b/i.test(d) && !/bande dessinée|série corto/i.test(d); },
    'personnages de series': c => { const d = descOf(c); return isPerso(d) && /(série|sitcom|feuilleton|animé)/i.test(d) && !/série de films|saga/i.test(d); },
    'personnages de films': c => { const d = descOf(c); return isPerso(d) && /(film|saga|cinéma)/i.test(d); },
  };
  const CATEGORY_BY_SERIES = new Set(['serie', 'personnages de series']);
  const EXCLUSIVE = [['acteurs francais', 'acteurs internationaux']];   // une carte déjà rangée dans l'un n'est pas proposée pour l'autre
  function ruleKey(t) { return norm(t).replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim(); }
  const ruleName = k => ALBUM_RULES[k] ? k : ALBUM_RULES[k.replace(/s$/, '')] ? k.replace(/s$/, '') : null;
  const cardKeys = card => ({ t: ruleKey(card.title), d: ' ' + ruleKey(card.description || '') + ' ', raw: norm(card.title).trim() });
  const namedMatch = (ck, a) => {
    const key = a.key, x = albIdx(a);
    if (!x.named) return false;
    if (ck.t === key || (ck.raw.startsWith(key) && /^\s*[(:,]/.test(ck.raw.slice(key.length)))) return true;
    if (/^(saison|saisons|liste des episodes|episodes|personnages|univers|film|films)\b/.test(ck.t) && x.kre.test(ck.t)) return true;
    return x.dre.test(ck.d) && /(personnage|saison|episode|acteur|actrice|serie|film|saga)/.test(ck.d);
  };
  const albIdxMap = new WeakMap();
  function albIdx(a) {
    let x = albIdxMap.get(a);
    if (x && x.nIds === a.ids.length && x.nMiss === (a.miss || []).length) return x;
    const e = (a.key || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const rn = ruleName(a.key || '');
    x = { ids: new Set(a.ids), miss: new Set(a.miss || []), nIds: a.ids.length, nMiss: (a.miss || []).length, rn,
      named: !rn && (a.key || '').length >= 4,
      kre: new RegExp('(^|\\b)' + e + '(\\b|$)'),
      dre: new RegExp(' (serie|serie televisee|serie de television|saga|franchise|film|films|sitcom|anime|manga|univers|de|du|des|d) ' + e + ' ') };
    albIdxMap.set(a, x);
    return x;
  }
  // Cartes écartées des propositions (croix ✕)
  const IGNORE_KEY = 'precurseurs.albumIgnore.v1';
  let ignoreSet = null;
  const ignored = () => ignoreSet || (ignoreSet = new Set(loadJSON(localStorage, IGNORE_KEY, [])));
  function ignoreForAlbums(pageId) { const s = new Set(loadJSON(localStorage, IGNORE_KEY, [])); s.add(pageId); saveJSON(localStorage, IGNORE_KEY, [...s]); ignoreSet = s; }
  // Albums (de toi) où la carte pourrait aller et où elle n'est pas encore (l'album de réserve du musée est géré à part)
  function albumFits(card) {
    if (!myAlbums || !card || !card.page_id) return [];
    if (ignored().has(card.page_id)) return [];
    const pid = card.page_id, ck = cardKeys(card), ra = reserveAlbum();
    const named = [], cat = [];
    let inNamed = false;
    for (const a of myAlbums.list) {
      if (ra && a.id === ra.id) continue;
      const x = albIdx(a);
      if (x.ids.has(pid)) { if (x.named && !inNamed && namedMatch(ck, a)) inNamed = true; continue; }
      const rule = x.rn && ALBUM_RULES[x.rn];
      if (rule) { try { if (rule(card) && !EXCLUSIVE.some(g => g.includes(x.rn) && myAlbums.list.some(o => o !== a && g.includes(albIdx(o).rn) && albIdx(o).ids.has(pid)))) cat.push({ a, key: x.rn }); } catch {} continue; }
      if (namedMatch(ck, a)) named.push(a);
    }
    const out = named.slice();
    for (const x of cat) { if ((named.length || inNamed) && CATEGORY_BY_SERIES.has(x.key)) continue; out.push(x.a); }
    return out.filter((a, k, arr) => arr.indexOf(a) === k);
  }
  const reserveAlbum = () => {
    const kw = norm(settings.museeKeyword || 'Musée').trim();
    const src = albumList || myAlbums;
    return kw && src ? src.list.find(a => norm(a.title).includes(kw)) : null;
  };
  const RESERVE_KEY = 'precurseurs.reserve.v1';
  let reserve = loadJSON(localStorage, RESERVE_KEY, null);   // { at, albumId, ids: [page_id] }
  // Liste légère de tes albums (titres seulement, 1 requête) : ne dépend jamais de la grande lecture de l'onglet Albums,
  // qui peut durer plusieurs minutes en fond (avant : l'onglet Musée l'attendait, d'où un chargement sans fin)
  let albumList = null;   // { at, list: [{ id, title }] }
  async function loadAlbumList(force = false) {
    if (!force && albumList && Date.now() - albumList.at < 30 * 60e3) return albumList;
    if (!force && myAlbums && Date.now() - myAlbums.at < 30 * 60e3) return (albumList = { at: myAlbums.at, list: myAlbums.list.map(a => ({ id: a.id, title: a.title })) });
    const d = await getJSON('/api/albums');
    return (albumList = { at: Date.now(), list: (d.albums || []).map(a => ({ id: a.id, title: a.title })) });
  }
  async function loadReserve(force = false) {
    await loadAlbumList(force);
    const a = reserveAlbum();
    if (!a) { reserve = null; return null; }
    if (!force && reserve && reserve.albumId === a.id && Date.now() - reserve.at < 30 * 60e3) return reserve;
    let ids = [];
    try { ids = ((await getJSON('/api/albums/' + a.id)).slots || []).map(x => x.page_id); } catch {}
    reserve = { at: Date.now(), albumId: a.id, ids };
    saveJSON(localStorage, RESERVE_KEY, reserve);
    return reserve;
  }
  async function addToAlbum(albumId, pageIds) {
    const r = await _fetch.call(window, `/api/albums/${albumId}/cards`, { method: 'POST', credentials: 'same-origin', headers: { 'Accept': 'application/json', 'Content-Type': 'application/json', 'X-Wikingdom-CSRF': '1' }, body: JSON.stringify({ page_ids: pageIds }) });
    if (!r.ok) throw new Error('ajout refusé (' + r.status + ')');
    if (reserve && reserve.albumId === albumId) { for (const id of pageIds) if (!reserve.ids.includes(id)) reserve.ids.push(id); saveJSON(localStorage, RESERVE_KEY, reserve); }
  }
  const reserveHelp = () => `<div class="wk-note"><b>Pas encore d'album de réserve.</b> Pour mettre de côté les cartes du musée (et ne jamais les vendre par erreur) :<br>
    1. Va dans <b>Collection → Albums</b> et crée un nouvel album.<br>
    2. Mets le mot <b>« ${esc(settings.museeKeyword || 'Musée')} »</b> dans son titre (par exemple « ${esc(settings.museeKeyword || 'Musée')} du clan » ou « Mon ${esc(norm(settings.museeKeyword || 'Musée'))} ») : le reste du titre est libre.<br>
    3. Reviens ici et clique « Actualiser » : le script le retrouve tout seul, et les boutons « + Réserve » apparaissent.<br>
    <span class="wk-muted">Le mot-clé se change dans Réglages.</span></div>`;

  // Ce que le script envoie à Merlin (si le relais est en place) : ta semaine, qui a posé quoi, et ta réserve
  // La quête du musée est active quand le jeu donne un plafond de cartes pour la semaine (3 aujourd'hui)
  const museeQuestActive = () => !!(musee && musee.semaine && Number(musee.semaine.plafond) > 0);
  async function relayMusee() {
    if (!settings.modMusee || !window.__merlinRelay || !musee) return;
    const r = reserve ? reserve.ids : [];
    const need = museeNeeded();
    const actif = museeQuestActive();
    const poses = [];   // plus envoyé : seul le score de quête du jeu (« 2 sur 3 ») compte, pas les cartes posées avant la quête
    // Score de quête de tout le clan, lu dans la liste des membres du jeu (petit logo musée : cartes posées pour la quête)
    let membres = [];
    if (actif) { try { const j = await getJSON(`/api/clans/${encodeURIComponent(musee.slug)}`); membres = (j.members || []).map(m => ({ pseudo: m.username, n: Number(m.musee) || 0 })); } catch {} }
    const sig = JSON.stringify([actif && musee.semaine, poses.length, r.length, membres.map(m => m.n)]);
    const last = loadJSON(localStorage, 'precurseurs.museeRelay.v1', {});
    if (last.sig === sig && Date.now() - (last.at || 0) < 30 * 60e3) return;
    const res = await window.__merlinRelay('/api/musee', {
      semaine: actif ? { miennes: musee.semaine.miennes, plafond: musee.semaine.plafond } : null,   // pas de quête active : aucun rapport
      poses,
      membres,   // le relevé d'un seul script suffit pour tout le clan
      reserve: r.filter(id => need.has(id)).map(id => { const c = musee.cases.find(x => x.page_id === id); return { page_id: id, title: c ? c.title : '', albums: need.get(id) }; }),
    });
    if (res && res.ok) saveJSON(localStorage, 'precurseurs.museeRelay.v1', { sig, at: Date.now() });
  }

  async function renderMusee(body) {
    if (!musee) body.innerHTML = '<p class="wk-muted">Lecture du musée du clan au rythme réglé…</p>';
    const m = await loadMusee(false, (i, n) => { const el = body.querySelector('#wk-mu-prog'); if (el) el.textContent = `${i}/${n}`; else body.innerHTML = `<p class="wk-muted">Lecture du musée du clan : <span id="wk-mu-prog">${i}/${n}</span> albums…</p>`; });
    const step = t => { if (document.body.contains(body)) body.innerHTML = `<p class="wk-muted">${t}</p>`; };
    step('Lecture de ton album de réserve…');
    await loadReserve().catch(() => null);
    if (!mem.collection) step('Lecture de ta collection (une fois toutes les 30 min)…');
    const coll = mem.collection || await getCollection().catch(() => null);
    if (!document.body.contains(body)) return;
    step('Question à Merlin (file d\'attente, réserves du clan)…');
    const need = museeNeeded();
    const ra = reserveAlbum();
    const inReserve = new Set(reserve && ra && reserve.albumId === ra.id ? reserve.ids : []);
    const mine = (coll || []).filter(c => need.has(c.page_id));
    const s = m.semaine || {};
    const done = s.miennes != null && s.plafond != null && s.miennes >= s.plafond;
    const row = c => `<div class="wk-row" style="grid-template-columns:1fr auto auto"><div><span class="wk-pill" data-r="${esc(c.best_rarity)}">${esc(c.best_rarity)}</span><span class="t">${esc(c.title)}</span><div class="d">manque à : ${need.get(c.page_id).map(esc).join(', ')}</div></div>
      ${ra ? (inReserve.has(c.page_id) ? '<span class="wk-muted">✓ en réserve</span>' : `<button class="wk-mini" data-res="${c.page_id}" title="Ranger dans « ${esc(ra.title)} »">+ Réserve</button>`) : '<span></span>'}
      <a href="/clans/${encodeURIComponent(m.slug)}?onglet=musee&salle=${encodeURIComponent((m.cases.find(x => x.page_id === c.page_id && x.state !== 'posee') || {}).key || '')}">Poser ›</a></div>`;
    const actif = museeQuestActive();
    // Ce que Merlin sait : qui a quoi en réserve (toujours), file d'attente (pendant la quête)
    const etat = window.__merlinRelay ? await window.__merlinRelay('/api/musee/etat', {}).catch(() => null) : null;
    if (!document.body.contains(body)) return;
    const ok = etat && etat.ok;
    const albumOpts = '<option value="">n\'importe quel album (pour finir la quête)</option>' + m.albums.map(a => `<option value="${esc(a.title)}">${esc(a.title)}</option>`).join('');
    const myReserve = mine.filter(c => inReserve.has(c.page_id));
    const demandes = `<h4>Demandes à Merlin (#musée-du-clan)</h4>
      ${!ok ? `<p class="wk-muted">Merlin ne répond pas${etat && etat.erreur ? ` (${esc(etat.erreur)})` : ''} : les demandes reviendront quand il sera joignable.</p>` : !etat.lie ? '<p class="wk-muted">Ton pseudo n\'est pas lié à Discord : tape <b>/lier</b> dans Discord pour faire des demandes.</p>' : `
      ${actif ? `<p><button class="wk-btn${etat.inscrit ? ' line' : ''}" id="wk-mu-file">${etat.inscrit ? 'Me retirer de la file d\'attente' : '🙋 Je veux faire la quête'}</button></p>` : ''}
      <p>🔎 Je cherche une carte : <select id="wk-mu-alb" style="background:#0b1a2e;color:#e8e3d6;border:1px solid #ffffff22;border-radius:6px;padding:3px;max-width:190px">${albumOpts}</select> <button class="wk-mini" id="wk-mu-cherche">Demander</button></p>
      ${myReserve.length ? `<p>🎁 J'ai une carte à donner : <select id="wk-mu-don" style="background:#0b1a2e;color:#e8e3d6;border:1px solid #ffffff22;border-radius:6px;padding:3px;max-width:190px">${myReserve.map(c => `<option value="${c.page_id}">${esc(c.title)}</option>`).join('')}</select> <button class="wk-mini" id="wk-mu-donner">Annoncer</button></p>` : '<p class="wk-muted">🎁 Pour annoncer une carte à donner, range-la d\'abord dans ta réserve (« + Réserve »).</p>'}
      <p class="wk-muted" id="wk-mu-msg"></p>`}
      ${ok && actif ? `<h4>🙋 File d'attente (${etat.file.length})</h4>${etat.file.map((f, i) => `<div class="wk-row" style="grid-template-columns:auto 1fr"><span class="n">${i + 1}.</span><span class="t">${esc(f.nom)}${f.moi ? ' <span class="wk-muted">(toi)</span>' : ''}</span></div>`).join('') || '<p class="wk-muted">Personne.</p>'}` : ''}`;
    const quiAQuoi = !ok ? '' : `<h4>🎁 Qui a quoi en réserve pour le musée</h4>
      ${etat.reserves.map(r => `<div class="wk-row" style="grid-template-columns:1fr auto"><div><span class="t">${esc(r.pseudo)}</span><div class="d">${r.cartes.map(c => `${esc(c.title)} <span class="wk-muted">(${(c.albums || []).map(esc).join(', ')})</span>`).join(' · ')}</div></div><span class="n">${r.cartes.length}</span></div>`).join('') || '<p class="wk-muted">Personne n\'a encore de carte en réserve (ou n\'a la version 0.10 du script).</p>'}`;
    body.innerHTML = (actif ? `<div class="wk-stats"><div><b>${s.miennes != null ? `${s.miennes}/${s.plafond}` : '?'}</b>tes cartes posées cette semaine</div><div><b>${s.cases != null ? s.cases : '?'}</b>cases remplies par le clan</div><div><b>${s.points != null ? fmt(s.points) : '?'}</b>points au Championnat</div></div>
      ${done ? '<p class="wk-muted">✅ Ta quête du musée est faite pour cette semaine.</p>' : ''}` : '<p class="wk-muted">Pas de quête du musée en ce moment.</p>') + `
      ${ra ? `<p class="wk-muted">Album de réserve : <b>${esc(ra.title)}</b> (${inReserve.size} carte(s)).</p>` : reserveHelp()}
      ${demandes}
      ${quiAQuoi}
      <h4>Tes cartes qui manquent au musée (${mine.length})</h4>
      ${coll ? (mine.map(row).join('') || '<p class="wk-muted">Aucune pour l\'instant.</p>') : '<p class="wk-muted">Collection indisponible.</p>'}
      ${actif && ok ? `<h4>Quête du musée de la semaine</h4>
      ${(etat.compteurs || []).map(r => `<div class="wk-row" style="grid-template-columns:1fr auto"><span class="t">${esc(r.pseudo)}</span><span class="n">${r.n >= (s.plafond || 3) ? '✅' : '⏳'} ${Math.min(r.n, s.plafond || 3)}/${s.plafond || 3}</span></div>`).join('') || '<p class="wk-muted">Personne pour l\'instant.</p>'}
      <p class="wk-muted">Score de quête lu dans la liste des membres du jeu : un seul script à jour suffit pour tout le clan.</p>` : ''}
      <p class="wk-muted">Le script ne pose jamais de carte au musée à ta place : « Poser › » ouvre la bonne salle, c'est toi qui cliques.</p>`;
    const bar = document.createElement('p'); bar.className = 'wk-muted wk-refresh';
    bar.innerHTML = `Musée lu ${sinceStr(m.at)} <button class="wk-mini" type="button">Actualiser</button>`;
    bar.querySelector('button').onclick = async () => { body.innerHTML = '<p class="wk-muted">Lecture du musée du clan…</p>'; await loadMusee(true).catch(() => {}); await loadReserve(true).catch(() => {}); if (document.body.contains(body)) openPanel('musee'); };
    body.prepend(bar);
    body.querySelectorAll('[data-res]').forEach(b => b.onclick = async () => {
      b.disabled = true; b.textContent = '…';
      try { await addToAlbum(ra.id, [Number(b.dataset.res)]); b.replaceWith(Object.assign(document.createElement('span'), { className: 'wk-muted', textContent: '✓ en réserve' })); relayMusee().catch(() => {}); }
      catch (e) { b.textContent = '⚠ ' + e.message; }
    });
    // Demandes envoyées à Merlin, qui les publie dans #musée-du-clan
    const say = t => { const el = body.querySelector('#wk-mu-msg'); if (el) el.textContent = t; };
    const act = async (btn, data, okMsg) => {
      btn.disabled = true;
      const r = await window.__merlinRelay('/api/musee/action', data).catch(() => null);
      btn.disabled = false;
      say(r && r.ok ? okMsg(r) : '⚠ ' + ((r && r.erreur) || 'Merlin ne répond pas'));
      return r;
    };
    body.querySelector('#wk-mu-file')?.addEventListener('click', async e => {
      const r = await act(e.target, { action: 'file' }, r => r.inscrit ? `Tu es dans la file d'attente, position ${r.position}.` : 'Tu es retiré(e) de la file d\'attente.');
      if (r && r.ok) setTimeout(() => document.body.contains(body) && openPanel('musee'), 1200);
    });
    body.querySelector('#wk-mu-cherche')?.addEventListener('click', e => {
      const album = body.querySelector('#wk-mu-alb').value;
      act(e.target, { action: 'cherche', album }, () => `Demande publiée dans #musée-du-clan : ${album ? `une carte de « ${album} »` : 'n\'importe quelle carte pour la quête'}.`);
    });
    body.querySelector('#wk-mu-donner')?.addEventListener('click', e => {
      const id = Number(body.querySelector('#wk-mu-don').value);
      const c = myReserve.find(x => x.page_id === id);
      act(e.target, { action: 'don', carte: c ? c.title : '', album: c ? (need.get(id) || []).join(', ') : '' }, () => `Annonce publiée dans #musée-du-clan : ${c ? c.title : ''}.`);
    });
    relayMusee().catch(() => {});
  }

  // Onglet « Albums » (repris du script perso) : toute la collection, chaque carte proposée pour le bon album,
  // groupée par album, avec « Ajouter », « Tout ajouter », ✕ (ne plus proposer) et la progression de chaque album.
  // Les cartes qui manquent au musée sont proposées pour l'album de réserve. Rien n'est ajouté sans ton clic.
  async function renderAlbums(body) {
    body.innerHTML = '<p class="wk-muted" id="wk-af-st">Lecture de tes albums…</p>';
    const st = () => body.querySelector('#wk-af-st');
    await loadMyAlbums(false, (d, t) => { if (st()) st().textContent = `Lecture des albums nouveaux ou modifiés, au rythme réglé… ${d}/${t}`; }, true);
    if (settings.modMusee) { await loadMusee().catch(() => null); await loadReserve().catch(() => null); }
    if (st()) st().textContent = 'Lecture de ta collection…';
    const coll = await getCollection();
    if (!document.body.contains(body)) return;
    const ra = settings.modMusee ? reserveAlbum() : null;
    const need = settings.modMusee ? museeNeeded() : new Map();
    const inReserve = new Set(ra && reserve && reserve.albumId === ra.id ? reserve.ids : []);
    const groups = new Map();
    const museeGroup = ra ? { a: ra, cards: [], musee: true } : null;
    for (const c of coll) {
      if (museeGroup && need.has(c.page_id) && !inReserve.has(c.page_id) && !ignored().has(c.page_id)) museeGroup.cards.push(c);
      for (const a of albumFits(c)) { if (!groups.has(a.id)) groups.set(a.id, { a, cards: [] }); groups.get(a.id).cards.push(c); }
    }
    const order = RARITIES.slice().reverse();
    const list = [...groups.values()].sort((x, y) => y.cards.length - x.cards.length);
    if (museeGroup && museeGroup.cards.length) list.unshift(museeGroup);
    const prog = a => a && Array.isArray(a.ids) ? { have: Math.max(0, a.ids.length - (a.miss || []).length), tot: a.ids.length } : null;
    const progStr = a => { const p = prog(a); return p && p.tot ? ` <span class="wk-muted">(${p.have} sur ${p.tot})</span>` : ''; };
    const progAll = () => { const l = myAlbums.list.filter(a => a.ids.length).map(a => ({ a, ...prog(a) })).sort((x, y) => y.have / y.tot - x.have / x.tot);
      return l.length ? `<details class="wk-af"><summary><b>📊 Progression de tes albums</b> · ${l.length}</summary>` + l.map(x => `<div class="wk-row" style="grid-template-columns:1fr auto"><div>${esc(x.a.title)}<div style="height:4px;border-radius:4px;background:#ffffff14;margin-top:3px"><div style="height:4px;border-radius:4px;background:#f5d36b;width:${Math.round(100 * x.have / x.tot)}%"></div></div></div><div class="n">${x.have} sur ${x.tot}</div></div>`).join('') + '</details>' : ''; };
    const relire = `<button class="wk-mini" id="wk-af-re">Relire mes albums</button>`;
    const museeHelp = settings.modMusee && !ra ? '<p class="wk-muted">🏛️ Crée ton album de réserve du musée (voir l\'onglet Musée) pour que les cartes du musée y soient proposées.</p>' : '';
    if (!list.length) {
      body.innerHTML = `<p>Aucune carte à ranger : tes albums sont à jour.</p>${museeHelp}<p class="wk-muted">Albums relus ${sinceStr(myAlbums.at)}. ${relire}</p>${progAll()}`;
    } else {
      body.innerHTML = `<p class="wk-muted">${list.reduce((n, g) => n + g.cards.length, 0)} propositions dans ${list.length} albums. Rien n'est ajouté sans ton clic.<br>Albums à jour ${sinceStr(myAlbums.at)} (remis à jour tout seuls en fond, seulement ceux qui changent). ${relire}</p>${museeHelp}` +
        list.map(g => { g.cards.sort((x, y) => order.indexOf(x.best_rarity) - order.indexOf(y.best_rarity)); return `<details class="wk-af" data-alb="${g.a.id}"><summary><b>${g.musee ? '🏛️ ' : ''}${esc(g.a.title)}</b>${g.musee ? ' <span class="wk-muted">(cartes qui manquent au musée)</span>' : progStr(g.a)} · ${g.cards.length} carte${g.cards.length > 1 ? 's' : ''} <button class="wk-mini" data-all="${g.a.id}">Tout ajouter</button></summary>` +
          g.cards.map(c => `<div class="wk-row wk-af-row" style="grid-template-columns:1fr auto" data-p="${c.page_id}"><span><span class="wk-pill" data-r="${esc(c.best_rarity)}">${esc(c.best_rarity)}</span> ${esc(c.title)} <span class="wk-muted">${g.musee ? 'manque à : ' + (need.get(c.page_id) || []).map(esc).join(', ') : esc((c.description || '').slice(0, 60))}</span></span><span><button class="wk-mini" data-add="${c.page_id}">Ajouter</button> <button class="wk-mini" data-ign="${c.page_id}" title="Ne plus proposer cette carte">✕</button></span></div>`).join('') + '</details>'; }).join('') + progAll();
    }
    body.querySelector('#wk-af-re').onclick = async () => { body.innerHTML = '<p class="wk-muted">Relecture de tes albums au rythme réglé…</p>'; await loadMyAlbums(true, null, true).catch(() => {}); await loadReserve(true).catch(() => {}); openPanel('albums'); };
    const after = (aid, ids) => { const a = myAlbums.list.find(x => x.id === aid); if (a) { for (const id of ids) if (!a.ids.includes(id)) a.ids.push(id); saveJSON(localStorage, MYALB_KEY, myAlbums); } };
    body.querySelectorAll('[data-add]').forEach(b => b.onclick = async () => {
      const aid = Number(b.closest('details').dataset.alb), id = Number(b.dataset.add);
      b.disabled = true; b.textContent = '…';
      try { await addToAlbum(aid, [id]); after(aid, [id]); b.closest('.wk-af-row').remove(); } catch (e) { b.textContent = '⚠'; b.title = e.message; }
    });
    body.querySelectorAll('[data-ign]').forEach(b => b.onclick = () => { ignoreForAlbums(Number(b.dataset.ign)); body.querySelectorAll(`.wk-af-row[data-p="${b.dataset.ign}"]`).forEach(r => r.remove()); });
    body.querySelectorAll('[data-all]').forEach(b => b.onclick = async ev => {
      ev.preventDefault(); ev.stopPropagation();
      const det = b.closest('details'); const ids = [...det.querySelectorAll('.wk-af-row')].map(r => Number(r.dataset.p));
      if (!ids.length) return;
      const aid = Number(b.dataset.all);
      b.disabled = true; b.textContent = `Ajout de ${ids.length}…`;
      try { for (let i = 0; i < ids.length; i += 50) { await addToAlbum(aid, ids.slice(i, i + 50)); after(aid, ids.slice(i, i + 50)); } det.remove(); } catch (e) { b.textContent = '⚠ ' + e.message; }
    });
    if (museeGroup) relayMusee().catch(() => {});
  }

  // Encadré « Pour le musée » à l'ouverture d'un paquet (option, décochée par défaut)
  let museeBoxSig = '';
  async function renderMuseeBox() {
    let box = document.querySelector('.wk-musee-box');
    const lp = window.__wkLastPack;
    if (!settings.modMusee || !settings.museePopup || !location.pathname.startsWith('/paquets') || !lp || Date.now() - lp.at > 10 * 60e3) { if (box) box.remove(); museeBoxSig = ''; return; }
    if (!musee) { loadMusee().catch(() => {}); return; }
    const need = museeNeeded();
    const hits = lp.cards.filter((c, i, a) => need.has(c.page_id) && a.findIndex(x => x.page_id === c.page_id) === i);
    const sig = lp.at + ':' + hits.map(c => c.page_id).join(',');
    if (!hits.length) { if (box) box.remove(); museeBoxSig = ''; return; }
    if (box && sig === museeBoxSig) return;
    museeBoxSig = sig;
    if (!myAlbums || !reserve) await loadReserve().catch(() => null);
    const ra = reserveAlbum();
    if (!box) { box = document.createElement('div'); box.className = 'wk-musee-box wk-note'; box.style.cssText = 'position:fixed;right:18px;top:90px;z-index:9998;max-width:320px;box-shadow:0 6px 20px #000a;background:#0f2140'; document.body.appendChild(box); }
    box.innerHTML = `<b>🏛️ Pour le musée du clan</b> <button class="wk-mini" data-x style="float:right">✕</button>` + hits.map(c => `<div style="margin-top:6px">${esc(c.title)} <span class="wk-muted">→ ${need.get(c.page_id).map(esc).join(', ')}</span><br>${ra ? (reserve && reserve.ids.includes(c.page_id) ? '<span class="wk-muted">✓ en réserve</span>' : `<button data-res="${c.page_id}">+ ${esc(ra.title)}</button>`) : '<span class="wk-muted">Crée ton album de réserve (voir l\'onglet Musée).</span>'}</div>`).join('');
    box.querySelector('[data-x]').onclick = () => box.remove();
    box.querySelectorAll('[data-res]').forEach(b => b.onclick = async () => { b.disabled = true; b.textContent = '…'; try { await addToAlbum(ra.id, [Number(b.dataset.res)]); b.textContent = '✓ en réserve'; } catch (e) { b.textContent = '⚠ ' + e.message; } });
  }

  // ───────────────────────── Amorçage ─────────────────────────
  const fab = document.createElement('button');
  fab.className = 'wk-fab'; fab.title = 'Les Précurseurs : réglages';
  // Logo du serveur Discord des Précurseurs ; « P » si l'image ne charge pas
  const LOGO = 'https://raw.githubusercontent.com/Morricette/precurseurs-script/main/logo.png';
  const logo = new Image(); logo.alt = 'P'; logo.draggable = false;
  logo.style.cssText = 'width:100%;height:100%;box-sizing:border-box;padding:3px;border-radius:50%;object-fit:contain;display:block;pointer-events:none';   // dézoomé : l'emblème entier, avec une petite marge
  logo.onerror = () => { logo.remove(); fab.textContent = 'P'; };
  logo.src = LOGO; fab.appendChild(logo); fab.style.padding = '0'; fab.style.overflow = 'hidden'; fab.style.background = '#0b1a2f';
  fab.onclick = () => panel ? (panel.remove(), panel = null) : openPanel(window.__merlinClan && window.__merlinClan.ok() ? 'clan' : settings.tabVentes ? 'ventes' : settings.tabPaquets ? 'paquets' : 'reglages');
  applyTouchFlag(); applyHideFlags(); makeDraggable(fab);
  if (settings.neverSellRadar) refreshRadar();
  if (loadJSON(sessionStorage, REVIEW_KEY, null) && new URLSearchParams(location.search).get('carte')) { renderChainBar(); openSellFormOrSkip(); }
  const pend = loadJSON(sessionStorage, PENDING_KEY, null);
  if (pend && Number(new URLSearchParams(location.search).get('carte')) === pend.pageId && Date.now() - pend.at < 60e3) openSellForm();
  matchMedia('(max-width: 900px)').addEventListener?.('change', applyTouchFlag);
  document.body.appendChild(fab);

  // La collection complète (~1 Mo) n'est utile que sur la page Collection ; on la charge là, une fois
  if (location.pathname.startsWith('/collection')) {
    getCollection().then(coll => {
      collectionByPage = new Map(coll.map(c => [c.page_id, c]));
      titleToCard = new Map(coll.map(c => [norm(c.title), c]));
    }).catch(() => {});
  }

  // Balayage léger : seulement quand le jeu ajoute des nœuds (pas nos badges, pas le registre en direct), au plus 1 fois / 600 ms
  let scheduled = false;
  const tick = () => {
    scheduled = false;
    decorateTiles();
    decoratePackCards();
    document.querySelectorAll('form.pff-sell').forEach(decorateSellForm);
  };
  const isOurs = n => n.nodeType === 1 && (n.className || '').toString().startsWith('wk-');
  const relevant = n => n.nodeType === 1 && (n.matches?.('li.pfc-tile, li.pfm-lot, form.pff-sell, ul.pfc-grid, ul.pfm-grid, .ec-card') || n.querySelector?.('li.pfc-tile, li.pfm-lot, form.pff-sell, .ec-card'));
  new MutationObserver(muts => {
    if (scheduled) return;
    for (const m of muts) {
      if (m.target.closest?.('.wk-panel, .wk-note, .wk-review')) continue;
      for (const n of m.addedNodes) { if (isOurs(n)) continue; if (relevant(n)) { scheduled = true; setTimeout(tick, 600); return; } }
    }
  }).observe(document.body, { childList: true, subtree: true });
  tick();
  // À l'ouverture d'un paquet, les cartes se retournent sans forcément ajouter d'éléments : on repasse régulièrement
  setInterval(() => { if (location.pathname.startsWith('/paquets')) { decoratePackCards(); renderMuseeBox().catch(() => {}); } }, 1500);
  // Musée : lu au plus toutes les 30 min, seulement là où il sert (marché, paquets, page du clan), puis envoyé à Merlin
  setTimeout(albumsBackground, 15000);   // albums remis à jour en fond (seulement ceux qui ont changé)
  if (settings.modMusee && /^\/(marche|paquets|clans)/.test(location.pathname)) setTimeout(() => loadMusee().then(() => loadReserve()).then(relayMusee).catch(() => {}), 6000);
})();

// ═════════════════════ Relais des quêtes vers le bot Discord des Précurseurs ═════════════════════
(() => {
  'use strict';

  // ─── À remplir UNE fois par le chef avant de distribuer le fichier ───
  const BOT_URL = 'https://189-105-45-24.sslip.io';   // adresse du bot en ligne
  const CLE_DU_CLAN = 'tj37bV1cSiPLe8IcnQ5NDA';            // donnée par la commande /config cle_script dans Discord
  // ─────────────────────────────────────────────────────────────────────

  const STORE = 'precurseurs.relais.v1';
  const load = () => { try { return JSON.parse(localStorage.getItem(STORE)) || {}; } catch { return {}; } };
  const save = v => { try { localStorage.setItem(STORE, JSON.stringify(v)); } catch {} };
  const today = () => new Date().toLocaleDateString('fr-CA', { timeZone: 'Europe/Paris' });

  // Pseudo du jeu : cherché tout seul (infos du compte, puis menu de gauche) ; demandé seulement si rien ne marche
  const NAME_KEYS = /^(username|user_name|pseudo|display_name|displayname|nickname|handle|login|name)$/i;
  function findName(o, depth = 0) {
    if (!o || typeof o !== 'object' || depth > 3) return null;
    for (const [k, v] of Object.entries(o)) if (NAME_KEYS.test(k) && typeof v === 'string' && v.trim() && v.length <= 40) return v.trim();
    for (const v of Object.values(o)) { const f = findName(v, depth + 1); if (f) return f; }
    return null;
  }
  async function autoPseudo() {
    for (const url of ['/api/me', '/api/me/summary']) {
      try { const r = await fetch(url, { credentials: 'same-origin' }); if (r.ok) { const f = findName(await r.json()); if (f) return f; } } catch {}
    }
    // Menu de gauche : le lien du profil (texte sans le badge « Pro »)
    const a = document.querySelector('aside a[href*="profil"], nav a[href*="profil"], a[href^="/joueur"], a[href^="/u/"], a[href*="/profile"]');
    const t = a && a.textContent.replace(/\bPro\b/g, '').trim();
    return t && t.length <= 40 ? t : null;
  }
  async function getPseudo(ask) {
    const st = load();
    if (st.pseudo) return st.pseudo;
    if (!ask) { const f = await autoPseudo(); if (f) return f; }
    const typed = prompt('Précurseurs : quel est ton pseudo dans Wikingdom ? (une seule fois)');
    if (typed && typed.trim()) { st.pseudo = typed.trim(); save(st); return st.pseudo; }
    return null;
  }

  // ───────────── Onglet « Clan » (chef, officiers, Morricette) : quêtes et attaques du jour de chacun ─────────────
  // Le grade est lu dans le jeu (liste du clan) ; Morricette (rôle Ingénieur, Discord seulement) est ajouté à la main.
  const STAFF_KEY = 'precurseurs.staff.v1';
  const STAFF_EXTRA = ['morricette'];
  let staffState = (() => { try { return JSON.parse(localStorage.getItem(STAFF_KEY)) || {}; } catch { return {}; } })();
  async function checkStaff() {
    if (Date.now() - (staffState.at || 0) < 60 * 60 * 1000 && staffState.pseudo) return staffState.ok;
    try {
      const pseudo = load().pseudo || await autoPseudo();
      if (!pseudo) return false;
      const me = await fetch('/api/me/clan', { credentials: 'same-origin' }).then(r => r.ok ? r.json() : null);
      const slug = me && me.clan && me.clan.slug;
      let role = '';
      if (slug) {
        const j = await fetch('/api/clans/' + encodeURIComponent(slug), { credentials: 'same-origin' }).then(r => r.ok ? r.json() : null);
        const m = j && (j.members || []).find(x => (x.username || '').toLowerCase() === pseudo.toLowerCase());
        role = (m && m.role) || '';
      }
      const ok = STAFF_EXTRA.includes(pseudo.toLowerCase()) || /chef|officier|leader|officer/i.test(role);
      staffState = { at: Date.now(), pseudo, role, ok };
      localStorage.setItem(STAFF_KEY, JSON.stringify(staffState));
      return ok;
    } catch { return !!staffState.ok; }
  }
  checkStaff();
  window.__merlinClan = { ok: () => !!staffState.ok, render: b => renderClan(b) };   // pont vers le panneau (autre module)
  // Pont pour le musée (autre module) : envoie à Merlin avec la clé du clan et ton pseudo
  window.__merlinRelay = async (path, data) => {
    if (CLE_DU_CLAN === 'A_REMPLIR') return null;
    const pseudo = load().pseudo || await autoPseudo();
    if (!pseudo) return null;
    return post(BOT_URL.replace(/\/$/, '') + path, { cle: CLE_DU_CLAN, pseudo, ...data });
  };

  // Vue choisie : un jour précis (sélecteur de date) + mode « Jour » ou total « Semaine » / « Mois » autour de ce jour
  const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const todayIso = () => iso(new Date());
  const clanView = (() => { try { const v = JSON.parse(localStorage.getItem('precurseurs.clanView.v2')) || {}; return { mode: v.mode || 'jour', day: v.day || todayIso() }; } catch { return { mode: 'jour', day: todayIso() }; } })();
  const saveView = () => localStorage.setItem('precurseurs.clanView.v2', JSON.stringify(clanView));
  const dOf = s2 => new Date(s2 + 'T12:00:00');
  function clanRange() {
    const t = dOf(clanView.day);
    if (clanView.mode === 'semaine') { const m = new Date(t); m.setDate(t.getDate() - ((t.getDay() + 6) % 7)); const e = new Date(m); e.setDate(m.getDate() + 6); return [m, e]; }
    if (clanView.mode === 'mois') return [new Date(t.getFullYear(), t.getMonth(), 1, 12), new Date(t.getFullYear(), t.getMonth() + 1, 0, 12)];
    return [t, t];
  }
  function clanHead(label) {
    const big = 'font:700 18px/1 system-ui,sans-serif;padding:6px 14px;border-radius:10px;border:1px solid #e8b84a88;background:#0b1a2e;color:#e8b84a;cursor:pointer';
    const sel = 'background:#0b1a2e;color:#e8e3d6;border:1px solid #ffffff33;border-radius:8px;padding:6px 8px;font:600 14px system-ui,sans-serif';
    return `<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin:4px 0 8px">
      <button data-cv-off="-1" title="Jour précédent" style="${big}">‹</button>
      <input type="date" id="wk-cv-day" value="${clanView.day}" max="${todayIso()}" style="${sel}">
      <button data-cv-off="1" title="Jour suivant" style="${big}" ${clanView.day >= todayIso() ? 'disabled' : ''}>›</button>
      <select id="wk-cv-mode" style="${sel}">${[['jour', 'Le jour choisi'], ['semaine', 'Total de la semaine'], ['mois', 'Total du mois']].map(([k, l]) => `<option value="${k}" ${clanView.mode === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
      ${clanView.day !== todayIso() ? `<button class="wk-mini" id="wk-cv-today">Aujourd'hui</button>` : ''}
      <span class="wk-muted">${label}</span></div>`;
  }
  function bindHead(body) {
    const go = () => { saveView(); renderClan(body); };
    body.querySelectorAll('[data-cv-off]').forEach(x => x.onclick = () => { const d = dOf(clanView.day); d.setDate(d.getDate() + Number(x.dataset.cvOff)); const v = iso(d); if (v <= todayIso()) { clanView.day = v; go(); } });
    const di = body.querySelector('#wk-cv-day'); if (di) di.onchange = () => { if (di.value && di.value <= todayIso()) { clanView.day = di.value; go(); } };
    const ms = body.querySelector('#wk-cv-mode'); if (ms) ms.onchange = () => { clanView.mode = ms.value; go(); };
    const td = body.querySelector('#wk-cv-today'); if (td) td.onclick = () => { clanView.day = todayIso(); go(); };
  }
  async function renderClan(body) {
    if (clanView.day > todayIso()) clanView.day = todayIso();
    if (clanView.mode === 'jour' && clanView.day === todayIso()) return renderClanLive(body);
    return renderClanHisto(body);
  }
  async function renderClanHisto(body) {
    const pseudo = staffState.pseudo || load().pseudo || await autoPseudo();
    const [du, au] = clanRange();
    const r = await post(BOT_URL.replace(/\/$/, '') + '/api/historique', { cle: CLE_DU_CLAN, pseudo, du: iso(du), au: iso(au) });
    if (!document.body.contains(body)) return;
    const fmtD = d => d.toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' });
    const label = clanView.mode === 'jour' ? '' : clanView.mode === 'semaine' ? `du ${fmtD(du)} au ${fmtD(au)}` : du.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });
    if (!r || !r.ok) { body.innerHTML = clanHead(label) + `<p>${(r && r.erreur) || 'Merlin ne répond pas.'}</p>`; bindHead(body); return; }
    const esc = t => String(t || '').replace(/&/g, '&amp;').replace(/</g, '&lt;');
    const days = r.jours.filter(j => j.jour <= iso(new Date()));
    const col = v => v == null ? '#ffffff22' : v >= 3 ? '#4caf7a' : v > 0 ? '#e8b84a' : '#d9534f';
    const sq = (v, t) => `<span title="${t}" style="display:inline-block;width:${days.length > 10 ? 9 : 14}px;height:${days.length > 10 ? 9 : 14}px;border-radius:3px;background:${col(v)};margin:1px"></span>`;
    const stats = m => { let q = 0, qn = 0, a = 0, an = 0, dg = 0; for (const j of days) { const x = m.jours[j.jour]; if (x && x.q != null) { q += x.q; qn += 3; } if (j.duel && x && x.a != null) { a += x.a; an += 3; } if (x && x.d) dg += x.d; } return { q, qn, a, an, dg }; };
    const sortLow = localStorage.getItem('precurseurs.clanSort') !== 'haut';
    const rows = r.membres.map(m => ({ m, s: stats(m) })).sort((x, y) => { const px = x.s.qn ? x.s.q / x.s.qn : 1, py = y.s.qn ? y.s.q / y.s.qn : 1; return (sortLow ? px - py : py - px) || x.m.pseudo.localeCompare(y.m.pseudo, 'fr'); });
    const anyDuel = days.some(j => j.duel);
    const pct = (a, b) => b ? Math.round(a * 100 / b) + ' %' : '—';
    body.innerHTML = clanHead(label) + `<p class="wk-muted">Historique gardé ${r.garde} jours${r.debut ? ` · depuis le ${new Date(r.debut + 'T12:00').toLocaleDateString('fr-FR')}` : ''} · <a href="#" id="wk-cl-sort">${sortLow ? 'moins actifs en haut' : 'plus réguliers en haut'}</a> · clic sur un nom = détail</p>
      <p class="wk-muted">📜 quêtes : <span style="color:#4caf7a">■</span> 3/3 <span style="color:#e8b84a">■</span> 1-2 <span style="color:#d9534f">■</span> 0 <span style="opacity:.4">■</span> inconnu${anyDuel ? ' · ⚔️ ligne du dessous : attaques des Duels' : ''}</p>` +
      rows.map(({ m, s }) => `<div class="wk-row" style="grid-template-columns:1fr auto" data-who="${esc(m.pseudo)}"><span class="t" style="cursor:pointer">${esc(m.pseudo)}${/chef|officier/i.test(m.role) ? ` <span class="wk-muted">· ${esc(m.role)}</span>` : ''}<br>
        <span>${days.map(j => sq(m.jours[j.jour] && m.jours[j.jour].q, `${j.jour} · quêtes ${m.jours[j.jour] && m.jours[j.jour].q != null ? m.jours[j.jour].q + '/3' : '?'}`)).join('')}</span>${anyDuel ? `<br><span>${days.map(j => j.duel ? sq(m.jours[j.jour] && m.jours[j.jour].a, `${j.jour} · attaques ${m.jours[j.jour] && m.jours[j.jour].a != null ? m.jours[j.jour].a + '/3' : '?'}`) : `<span style="display:inline-block;width:${days.length > 10 ? 9 : 14}px;margin:1px"></span>`).join('')}</span>` : ''}</span>
        <span class="n">📜 ${s.q}/${s.qn} <span class="wk-muted">${pct(s.q, s.qn)}</span>${s.an ? `<br>⚔️ ${s.a}/${s.an}${s.dg ? ` · ${s.dg.toLocaleString('fr-FR')} dégâts` : ''}` : ''}</span></div>
        <div class="wk-detail" data-for="${esc(m.pseudo)}" hidden>${days.slice().reverse().map(j => { const x = m.jours[j.jour] || {}; return `<div class="wk-muted" style="padding:2px 8px">${new Date(j.jour + 'T12:00').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })} : 📜 ${x.q != null ? x.q + '/3' : '?'}${j.duel ? ` · ⚔️ ${x.a != null ? (x.ax ? '' : '≈') + x.a + '/3' : '?'}${x.d ? ` · ${x.d.toLocaleString('fr-FR')} dégâts` : ''}` : ''}</div>`; }).join('')}</div>`).join('');
    bindHead(body);
    body.querySelector('#wk-cl-sort').onclick = e => { e.preventDefault(); localStorage.setItem('precurseurs.clanSort', sortLow ? 'haut' : 'bas'); renderClan(body); };
    body.querySelectorAll('[data-who] .t').forEach(t => t.onclick = () => { const det = body.querySelector(`.wk-detail[data-for="${t.closest('[data-who]').dataset.who}"]`); if (det) det.hidden = !det.hidden; });
  }
  async function renderClanLive(body) {
    const pseudo = staffState.pseudo || load().pseudo || await autoPseudo();
    const r = await post(BOT_URL.replace(/\/$/, '') + '/api/etat', { cle: CLE_DU_CLAN, pseudo });
    if (!document.body.contains(body)) return;
    if (!r || !r.ok) { body.innerHTML = `<p>${(r && r.erreur) || 'Merlin ne répond pas.'}</p>`; return; }
    const esc = t => String(t || '').replace(/&/g, '&amp;').replace(/</g, '&lt;');
    const onlyLate = localStorage.getItem('precurseurs.clanOnlyLate') === '1';
    const qOf = m => m.quetes == null ? null : m.quetes;
    const late = m => (qOf(m) == null || qOf(m) < 3) || (r.duels && m.attaques < 3);
    let rows = r.membres.slice();
    const score = m => (qOf(m) == null ? 1 : qOf(m)) + (r.duels ? m.attaques : 3);
    rows.sort((a, b) => score(a) - score(b) || a.pseudo.localeCompare(b.pseudo, 'fr'));
    if (onlyLate) rows = rows.filter(late);
    const cell = (k, est, unknown) => unknown ? '<span class="wk-muted">?</span>' : k >= 3 ? '✅ 3/3' : k > 0 ? `⏳ ${est ? '≈' : ''}${k}/3` : '❌ 0/3';
    const nQ = r.membres.filter(m => qOf(m) >= 3).length, nA = r.duels ? r.membres.filter(m => m.attaques >= 3).length : 0;
    const t = r.releve ? new Date(r.releve).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) : null;
    body.innerHTML = clanHead('') + `<p class="wk-muted">📜 Quêtes : <b>${nQ}/${r.membres.length}</b> ont fini${r.duels ? ` · ⚔️ Duels : <b>${nA}/${r.membres.length}</b> ont fait leurs 3 attaques` : ''}${t ? ` · relevé du jeu à ${t}` : ' · pas encore de relevé du jeu aujourd\'hui'}</p>
      <p><label class="chk"><input type="checkbox" id="wk-cl-late" ${onlyLate ? 'checked' : ''}> Seulement ceux qui n'ont pas fini</label> <button class="wk-mini" id="wk-cl-re">Actualiser</button></p>
      ${rows.map(m => `<div class="wk-row" style="grid-template-columns:1fr auto${r.duels ? ' auto' : ''}"><span class="t">${esc(m.pseudo)}${/chef|officier/i.test(m.role) ? ` <span class="wk-muted">· ${esc(m.role)}</span>` : ''}</span><span class="n" title="Quêtes du jour">📜 ${cell(qOf(m), false, qOf(m) == null)}</span>${r.duels ? `<span class="n" title="Attaques des Duels">⚔️ ${cell(m.attaques, !m.exact, false)}</span>` : ''}</div>`).join('') || '<p>Tout le monde a fini ✅</p>'}
      <p class="wk-muted">« ? » = pas encore de relevé d'hier pour ce joueur · ≈ = estimé (exact pour ceux qui ont le script).</p>`;
    bindHead(body);
    body.querySelector('#wk-cl-late').onchange = e => { localStorage.setItem('precurseurs.clanOnlyLate', e.target.checked ? '1' : '0'); renderClan(body); };
    body.querySelector('#wk-cl-re').onclick = () => { body.innerHTML = '<p class="wk-muted">Chargement…</p>'; renderClan(body); };
  }

  function post(url, data) {
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    const t = ctl && setTimeout(() => ctl.abort(), 10000);   // Merlin injoignable : on n'attend jamais plus de 10 s
    return fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data), signal: ctl ? ctl.signal : undefined })
      .then(r => r.json()).catch(() => ({ ok: false, erreur: 'bot injoignable' })).finally(() => t && clearTimeout(t));
  }

  function toast(msg) {
    const t = document.createElement('div');
    t.textContent = msg;
    t.style.cssText = 'position:fixed;left:50%;bottom:90px;transform:translateX(-50%);z-index:10001;background:#0f2140;color:#e8e3d6;border:1px solid #e8b84a66;border-radius:12px;padding:8px 14px;font:13px system-ui,sans-serif;box-shadow:0 6px 20px #000a';
    document.body.appendChild(t);
    setTimeout(() => t.remove(), 4000);
  }

  // Cherche « N sur 3 faites » dans la page (onglet Clan)
  function readQuests() {
    const m = (document.body.innerText || '').match(/(\d)\s*sur\s*3\s*faites/i);
    return m ? Number(m[1]) : null;
  }

  // Nombre de quêtes faites aujourd'hui, donné par le jeu sur n'importe quelle page (lu au plus toutes les 2 min)
  let apiQ = { at: 0, n: null };
  async function apiQuests() {
    if (Date.now() - apiQ.at < 2 * 60 * 1000) return apiQ.n;
    apiQ.at = Date.now();
    try {
      const j = await fetch('/api/me/clan', { credentials: 'same-origin' }).then(r => r.ok ? r.json() : null);
      const q = j && Array.isArray(j.today) ? j.today.find(t => t && t.action === 'quete') : null;
      apiQ.n = q && Number.isFinite(+q.count) ? Math.max(0, Math.min(3, +q.count)) : null;
    } catch { apiQ.n = null; }
    return apiQ.n;
  }

  let busy = false;
  async function check() {
    if (busy || CLE_DU_CLAN === 'A_REMPLIR') return;
    const a = await apiQuests();
    const d = readQuests();
    const n = a == null ? d : (d == null ? a : Math.max(a, d));
    if (n == null || n === 0) return;
    const st = load();
    if (st.day === today() && st.sent >= n) return;   // déjà envoyé aujourd'hui
    busy = true;
    try {
      let pseudo = await getPseudo(false);
      if (!pseudo) return;
      const url = BOT_URL.replace(/\/$/, '') + '/api/quetes';
      let r = await post(url, { cle: CLE_DU_CLAN, pseudo, faites: n });
      // Pseudo trouvé tout seul mais inconnu du bot : on le demande une fois
      if (r && !r.ok && /pseudo/.test(r.erreur || '') && !load().pseudo) {
        pseudo = await getPseudo(true);
        if (pseudo) r = await post(url, { cle: CLE_DU_CLAN, pseudo, faites: n });
      }
      if (r && r.ok) { save({ ...load(), pseudo, day: today(), sent: n }); toast(`Précurseurs : ${n}/3 quêtes envoyées au bot`); }
      else if (r && r.erreur) toast('Précurseurs : ' + r.erreur);
    } finally { busy = false; }
  }

  // La page change sans se recharger : on regarde de temps en temps, sans rien envoyer si rien n'a changé
  new MutationObserver(() => { clearTimeout(check._t); check._t = setTimeout(check, 1500); })
    .observe(document.body, { childList: true, subtree: true });
  check();
  setInterval(check, 5 * 60 * 1000);   // même sans bouger dans le jeu

  // Championnat et Duels : infos du clan envoyées au bot (toutes les 30 min au plus, et à chaque changement)
  const CLAN_KEY = 'precurseurs.clan.v1';
  async function relayClan() {
    if (CLE_DU_CLAN === 'A_REMPLIR') return;
    let last = {};
    try { last = JSON.parse(localStorage.getItem(CLAN_KEY)) || {}; } catch {}
    if (Date.now() - (last.at || 0) < (last.duel ? 3 : 5) * 60 * 1000) return;   // une lecture toutes les 5 min au plus (3 min pendant les Duels)
    try {
      const me = await fetch('/api/me/clan', { credentials: 'same-origin' }).then(r => r.ok ? r.json() : null);
      const slug = me && me.clan && me.clan.slug;
      if (!slug) return;
      const j = await fetch('/api/clans/' + encodeURIComponent(slug), { credentials: 'same-origin' }).then(r => r.ok ? r.json() : null);
      if (!j) return;
      const members = (j.members || []).map(m => ({ username: m.username, points: m.points, role: m.role }));
      const clan = { week: j.week, badges: j.badges, palmares: j.palmares, week_end: j.week_end, members };
      const sig = JSON.stringify([j.week && j.week.rank, j.week && j.week.index, j.week_end, members.map(m => m.points)]);
      const due = sig !== last.sig || Date.now() - (last.sent || 0) > 30 * 60 * 1000;
      last.at = Date.now();
      const deck = j.week_end && j.week_end.deck;
      last.duel = !!(j.week_end && j.week_end.calendar && j.week_end.calendar.state === 'ouvert');
      // Duels : ton nombre d'attaques du jour (le jeu ne le montre qu'à toi) → compteur exact dans Merlin
      let moi = null;
      if (deck && typeof deck.mine_today === 'number') {
        const pseudo = load().pseudo || await autoPseudo();
        if (pseudo) moi = { pseudo, attaques: deck.mine_today };
      }
      if (due) {
        const r = await post(BOT_URL.replace(/\/$/, '') + '/api/clan', { cle: CLE_DU_CLAN, clan, moi });
        if (r && r.ok) { last.sig = sig; last.sent = Date.now(); }
      }
      try { localStorage.setItem(CLAN_KEY, JSON.stringify(last)); } catch {}
    } catch {}
  }
  setTimeout(relayClan, 4000);
  setInterval(relayClan, 3 * 60 * 1000);   // relayClan décide lui-même s'il est temps (5 min, 3 pendant les Duels)
})();
