/* Thomson MO5 — émulation de la machine (MO5 virtuel)
   Processeur 6809E à 1 MHz, 32 Ko de RAM utilisateur + 16 Ko de RAM d'écran (forme et couleur),
   ROM 16 Ko (BASIC 1.0 en $C000-$EFFF, moniteur en $F000-$FFFF), gate array (écran 320 x 200,
   16 couleurs fixes, 2 couleurs par groupe de 8 points), PIA 6821 système (clavier, cadre, buzzer,
   lecteur de cassettes, crayon optique), PIA 6821 de l'extension jeux et musique (manettes, son 6 bits),
   cartouche MEMO5 ($B000-$EFFF). Références : Manuel technique du MO5 (Thomson, 1984). */
(function (root) {
'use strict';
var CPU = root.CPU6809 || (typeof require !== 'undefined' ? require('./cpu6809.js') : null);

var CYCLES_PER_LINE = 64, LINES = 312, CYCLES_PER_FRAME = CYCLES_PER_LINE * LINES; // 19 968 : 50 images/s
var FIRST_LINE = 56; // première ligne de la zone utile (200 lignes)
var BW = 16, BH = 16; // bordures de l'image rendue (points doublés : 640 x 400 + cadre)

/* Les 16 couleurs du MO5 (circuit de codage HM7603 : 4 niveaux par composante ; le « blanc pastel » est
   un orange), relevées sur des copies d'écran de DCMOTO 2026.01.14 (mire NIVEAUX5.BAS).
   Numéro de couleur : bit 0 rouge, bit 1 vert, bit 2 bleu, bit 3 pastel. */
var COULEURS = [0x000000, 0xFF0000, 0x00FF00, 0xFFFF00, 0x2B2BFF, 0xFF00FF, 0x2BFFFF, 0xFFFFFF,
                0xAAAAAA, 0xFFAAAA, 0xAAFFAA, 0xFFFFAA, 0x2BAAFF, 0xFFAAFF, 0xAAFFFF, 0xFFAA2B];

function MO5(rom) {
  var self = this;
  this.rom = new Uint8Array(0x4000); this.rom.set(rom.subarray(0, 0x4000));
  this.ram = new Uint8Array(0x10000);   // espace du processeur : RAM de $2000 à $9FFF
  this.vram = new Uint8Array(0x4000);   // RAM d'écran : forme ($0000-$1FFF), couleur ($2000-$3FFF)
  this.cart = null; this.cartBanks = 0; this.cartBank = 0;
  this.cpu = new CPU(function (a) { return self.read(a); }, function (a, v) { self.write(a, v); });
  this.pal = new Uint32Array(16);
  for (var i = 0; i < 16; i++) { var c = COULEURS[i]; this.pal[i] = 0xFF000000 | ((c & 0xFF) << 16) | (c & 0xFF00) | (c >> 16); }
  this.sound = null;      // fonction(cycle, niveau 0..63)
  this.onTape = null;
  this.k7 = null;
  this.keys = [];         // codes à remettre au programme (texte collé)
  this.held = [];         // touches du clavier du PC enfoncées
  this.matrix = new Uint8Array(64); // touches de la matrice enfoncées (compteur)
  this.fb = new Uint32Array(MO5.WIDTH * MO5.HEIGHT);
  this.joyReset();
  this.lp = { on: false, x: -1, y: -1, bouton: false };
  this.installTraps();
  this.hardReset();
}
var P = MO5.prototype;

P.hardReset = function () {
  var r = this.ram, v = this.vram, i;
  for (i = 0; i < 0x10000; i++) r[i] = (i & 0x80) ? 0xFF : 0x00;
  for (i = 0; i < 0x4000; i++) v[i] = (i & 0x80) ? 0xFF : 0x00;
  this.reset();
};

P.reset = function () {
  this.pia = [{ ddra: 0, ora: 0, cra: 0, ddrb: 0, orb: 0, crb: 0, fa: 0, fb: 0 },
              { ddra: 0, ora: 0, cra: 0, ddrb: 0, orb: 0, crb: 0, fa: 0, fb: 0 }];
  this.niveauSon = 0; this.dac = 0; this.buz = 0;
  this.frameCycle = 0; this.rl = 0; this.rc = 0;
  this.lp.compteur = 0; this.lp.vu = 0; this.lp.mode = 0;
  this.matrix.fill(0); this.held.length = 0; this.keys.length = 0; this.typing = null;
  this.waitInput = 0; this.enterLu = false; this.vuLibre = 0; this.vuAppui = 0; this.pasteMode = false;
  this.cartBank = 0; if (this.ext) this.ext.reg = 0;
  this.cpu.irq = this.cpu.firq = false;
  this.cpu.reset();
};

/* ---------------- mémoire ----------------
   $0000-$1FFF : RAM d'écran, forme ou couleur selon le bit 0 du port A du PIA système (1 = forme)
   $2000-$9FFF : RAM ; $A000-$A7BF : libre ; $A7C0-$A7FF : entrées/sorties
   $B000-$EFFF : cartouche (MEMO5), ou BASIC 1.0 en $C000-$EFFF ; $F000-$FFFF : moniteur */
P.forme = function () { var p = this.pia[0]; return ((p.ora & p.ddra) | (~p.ddra & 0)) & 1; };
P.read = function (a) {
  if (a < 0x2000) return this.vram[(this.forme() ? 0 : 0x2000) + a];
  if (a < 0xA000) return this.ram[a];
  if (a < 0xB000) { if (a >= 0xA7C0 && a < 0xA800) return this.ioRead(a); return 0xFF; }
  if (a < 0xF000) {
    if (this.ext && (this.ext.reg & 4)) return this.ext.data[this.extBank() * 0x4000 + a - 0xB000];
    if (this.cart) return this.cart[(this.cartBank % this.cartBanks) * 0x4000 + a - 0xB000];
    return a < 0xC000 ? 0xFF : this.rom[a - 0xC000];
  }
  return this.rom[a - 0xC000];
};
P.write = function (a, v) {
  if (a < 0x2000) {
    var ph = (this.forme() ? 0 : 0x2000) + a;
    if (this.vram[ph] !== v) { this.catchUp(); this.vram[ph] = v; }
    return;
  }
  if (a < 0xA000) { this.ram[a] = v; return; }
  if (a >= 0xA7C0 && a < 0xA800) { this.ioWrite(a, v); return; }
  if (a >= 0xB000 && a < 0xF000 && this.ext && (this.ext.reg & 12) === 12) { this.ext.data[this.extBank() * 0x4000 + a - 0xB000] = v; return; }
  // cartouche de plus de 16 Ko : la banque est choisie en écrivant en $BFFC-$BFFF
  if (this.cart && a >= 0xBFFC && a <= 0xBFFF) this.cartBank = a & 3;
};

/* ---------------- entrées / sorties ---------------- */
/* PIA système ($A7C0-$A7C3) :
   port A : PA0 RAM forme/couleur, PA1-PA4 couleur du cadre (R, V, B, P), PA5 interrupteur du crayon
            optique (1 = appuyé), PA6 sortie cassette, PA7 entrée cassette ;
   port B : PB0 buzzer, PB1-PB6 numéro de la touche scrutée, PB7 touche enfoncée (0) ;
   CA1 : crayon optique (FIRQ) ; CA2 : moteur du lecteur de cassettes ; CB1 : signal de trame, 50 Hz (IRQ) ;
   CB2 : incrustation vidéo.
   PIA jeux et musique ($A7CC-$A7CF) : PA0-PA3 manette 0, PA4-PA7 manette 1 (avant, arrière, gauche,
   droite ; 0 = poussée), PB0-PB5 convertisseur 6 bits, PB6 bouton manette 0, PB7 bouton manette 1
   (qui lèvent aussi CA1 et CB1). */
P.piaInput = function (n, b) {
  var p = this.pia[n];
  if (n === 0) {
    if (!b) return 0x1F | (this.lp.on && this.lp.bouton ? 0x20 : 0) | this.tapeLevel();
    return this.matrix[(((p.orb & p.ddrb) | ~p.ddrb) >> 1) & 63] ? 0x7F : 0xFF;
  }
  var j0 = this.joy[0], j1 = this.joy[1];
  if (!b) return ((~j1.dir & 15) << 4) | (~j0.dir & 15);
  return 0x3F | (j0.a ? 0 : 0x40) | (j1.a ? 0 : 0x80);
};
P.ioRead = function (a) {
  var n, p;
  if (a >= 0xA7C0 && a <= 0xA7C3) n = 0; else if (a >= 0xA7CC && a <= 0xA7CF) n = 1;
  else if (a >= 0xA7E4 && a <= 0xA7E7) return this.gaRead(a);
  else if (a === 0xA7CB && this.ext) return this.ext.reg;
  else return 0xFF;
  p = this.pia[n];
  switch (a & 3) {
    case 0: if (!(p.cra & 4)) return p.ddra; p.fa = 0; this.updateIrq(); return (p.ora & p.ddra) | (this.piaInput(n, 0) & ~p.ddra);
    case 1: if (!(p.crb & 4)) return p.ddrb; p.fb = 0; this.updateIrq(); return (p.orb & p.ddrb) | (this.piaInput(n, 1) & ~p.ddrb);
    case 2: return (p.cra & 0x3F) | p.fa;
    default: return (p.crb & 0x3F) | p.fb;
  }
};
P.ioWrite = function (a, v) {
  var n;
  if (a >= 0xA7C0 && a <= 0xA7C3) n = 0; else if (a >= 0xA7CC && a <= 0xA7CF) n = 1;
  else if (a === 0xA7E4) { this.lp.mode = v; return; }
  else if (a === 0xA7CB) { if (this.ext) this.ext.reg = v; return; }
  else return;
  var p = this.pia[n];
  switch (a & 3) {
    case 0:
      if (n === 0) this.catchUp(); // cadre, RAM forme/couleur
      if (p.cra & 4) p.ora = v; else p.ddra = v;
      break;
    case 1:
      if (p.crb & 4) p.orb = v; else p.ddrb = v;
      this.majSon();
      break;
    case 2: p.cra = v; this.updateIrq(); break;
    default: p.crb = v; this.majSon(); this.updateIrq();
  }
};
P.majSon = function () {
  var s = this.pia[0], j = this.pia[1];
  var buz = (s.orb & s.ddrb & 1), dac = (j.crb & 4) ? (j.orb & j.ddrb & 0x3F) : this.dac;
  this.buz = buz; this.dac = dac;
  var v = (buz ? 32 : 0) + (dac >> 1);
  if (v !== this.niveauSon) { this.niveauSon = v; if (this.sound) this.sound(this.cpu.cycles, v); }
};
P.updateIrq = function () {
  var s = this.pia[0], j = this.pia[1];
  this.cpu.irq = !!(((s.fb & 0x80) && (s.crb & 1)) || ((j.fa & 0x80) && (j.cra & 1)) || ((j.fb & 0x80) && (j.crb & 1)));
  this.cpu.firq = !!((s.fa & 0x80) && (s.cra & 1));
};
P.border = function () { var p = this.pia[0]; return ((p.ora & p.ddra) >> 1) & 15; };
P.motor = function () { var p = this.pia[0]; return (p.cra & 0x30) === 0x30 && !(p.cra & 8); };

/* ---------------- manettes ---------------- */
P.joyReset = function () { this.joy = [{ dir: 0, a: false }, { dir: 0, a: false }]; };
P.setJoy = function (n, dir, a) {
  var j = this.joy[n], p = this.pia[1];
  dir &= 15; if ((dir & 3) === 3) dir &= ~3; if ((dir & 12) === 12) dir &= ~12;
  a = !!a;
  if (a !== j.a) { // bouton : front sur CA1 (manette 0) ou CB1 (manette 1)
    var cr = n ? p.crb : p.cra, montant = !a;
    if (((cr & 2) !== 0) === montant) { if (n) p.fb |= 0x80; else p.fa |= 0x80; }
  }
  j.dir = dir; j.a = a;
  this.updateIrq();
};

/* ---------------- horloge ---------------- */
P.clock = function (n) {
  this.frameCycle += n;
  if (this.frameCycle >= (this.rl + 1) * CYCLES_PER_LINE) this.catchUp();
  if (this.lp.on && this.lp.x >= 0 && (this.lp.mode & 1) && (this.pia[0].cra & 1)) this.lightPenTick();
  if (this.frameCycle >= CYCLES_PER_FRAME) {
    this.frameCycle -= CYCLES_PER_FRAME; this.rl = 0; this.rc = 0; this.lp.vu = 0;
    var s = this.pia[0]; // signal de trame sur CB1 (front montant attendu par le moniteur)
    if (s.crb & 2) { s.fb |= 0x80; this.updateIrq(); }
  }
  if (this.typing || this.held.length) this.keyTick();
};
P.runCycles = function (n) {
  var cpu = this.cpu, end = cpu.cycles + n;
  while (cpu.cycles < end) this.clock(cpu.step());
};
P.runFrame = function () { this.runCycles(CYCLES_PER_FRAME); };

/* ---------------- clavier ----------------
   Matrice de 8 x 8 touches (Manuel technique, p. 30-32) : le moniteur écrit le numéro d'une touche sur
   PB1-PB6 et lit PB7 (0 = enfoncée). Numéros : colonne (0 à 7) + 8 x ligne. */
var T = {
  N: 0, EFF: 1, J: 2, H: 3, U: 4, Y: 5, '7': 6, '6': 7,
  ',': 8, INS: 9, K: 10, G: 11, I: 12, T: 13, '8': 14, '5': 15,
  '.': 16, HOME: 17, L: 18, F: 19, O: 20, R: 21, '9': 22, '4': 23,
  '@': 24, DROITE: 25, M: 26, D: 27, P: 28, E: 29, '0': 30, '3': 31,
  ' ': 32, BAS: 33, B: 34, S: 35, '/': 36, Z: 37, '-': 38, '2': 39,
  X: 40, GAUCHE: 41, V: 42, Q: 43, '*': 44, A: 45, '+': 46, '1': 47,
  W: 48, HAUT: 49, C: 50, RAZ: 51, ENT: 52, CNT: 53, ACC: 54, STOP: 55,
  SHIFT: 56, BASIC: 57
};
MO5.KEYS = T;
/* Caractères du clavier : touche, avec ou sans SHIFT (table du moniteur, $F2BC et suivantes) */
var CAR = {};
(function () {
  var k; for (k in T) if (k.length === 1) CAR[k] = [T[k]];
  var maj = { '!': '1', '"': '2', '#': '3', '$': '4', '%': '5', '&': '6', "'": '7', '(': '8', ')': '9',
              '<': ',', '>': '.', '^': '@', '?': '/', '=': '-', ':': '*', ';': '+' }; // SHIFT + 0 : espace
  for (k in maj) CAR[k] = [T.SHIFT, T[maj[k]]];
  for (var c = 0; c < 26; c++) { var l = String.fromCharCode(97 + c); CAR[l] = [T.SHIFT, T[l.toUpperCase()]]; }
})();
MO5.CAR = CAR;

/* Une touche tenue (clavier du PC) : ses touches de la matrice restent enfoncées jusqu'au relâchement. */
P.keyPress = function (id, touches) {
  for (var i = 0; i < this.held.length; i++) if (this.held[i].id === id) return;
  if (this.pasteMode) this.clearKeys(); // une vraie touche arrête le collage
  else if (this.typing) { this.keys.push(touches.slice()); return; } // des frappes attendent (accent…) : à la suite
  this.held.push({ id: id, touches: touches.slice(), depuis: this.cpu.cycles });
  for (var j = 0; j < touches.length; j++) this.matrix[touches[j]]++;
};
P.keyRelease = function (id) {
  for (var i = 0; i < this.held.length; i++) if (this.held[i].id === id) {
    var h = this.held[i], c = this.cpu.cycles;
    // une frappe très brève reste enfoncée assez longtemps pour que le moniteur la voie
    if (c - h.depuis < 60000) { h.relache = h.depuis + 60000; return; }
    this.lacher(i); return;
  }
};
P.lacher = function (i) {
  var h = this.held[i];
  for (var j = 0; j < h.touches.length; j++) if (this.matrix[h.touches[j]]) this.matrix[h.touches[j]]--;
  this.held.splice(i, 1);
};
P.releaseAll = function () { this.held.length = 0; this.matrix.fill(0); };
P.clearKeys = function () {
  var t = this.typing;
  if (t && t.etat === 1) for (var j = 0; j < t.touches.length; j++) if (this.matrix[t.touches[j]]) this.matrix[t.touches[j]]--;
  this.keys.length = 0; this.typing = null; this.pasteMode = false; this.waitInput = 0; this.enterLu = false;
};
P.keyTick = function () {
  var c = this.cpu.cycles;
  for (var i = this.held.length - 1; i >= 0; i--) if (this.held[i].relache && c >= this.held[i].relache) this.lacher(i);
  var t = this.typing;
  if (!t) return;
  if (c < t.t) return;
  if (t.etat === 1) { // touche enfoncée assez longtemps (vue par le moniteur, ou 0,1 s) : on la relâche
    if (this.vuAppui < t.appui && c - t.appui < 100000) return;
    for (var j = 0; j < t.touches.length; j++) if (this.matrix[t.touches[j]]) this.matrix[t.touches[j]]--;
    t.etat = 2; t.t = c + 8000; t.relache = c; return;
  }
  // le moniteur doit avoir vu le clavier libre (sinon une même touche tapée deux fois passe pour une
  // touche tenue) ; au plus 60 ms pour les programmes qui lisent le clavier eux-mêmes
  if (t.relache && this.vuLibre < t.relache && c - t.relache < 60000) return;
  // touche suivante, quand les touches tenues du PC sont relâchées
  if (this.held.length) return;
  if (this.waitInput) { if (c - this.waitInput < 3000000) return; this.waitInput = 0; }
  var s = this.keys.shift();
  if (s === undefined) { this.typing = null; this.pasteMode = false; return; }
  t.touches = s; t.etat = 1; t.t = c + 15000; t.appui = c;
  for (var k = 0; k < s.length; k++) this.matrix[s[k]]++;
  if (s.length === 1 && s[0] === T.ENT && this.pasteMode) this.waitInput = c || 1;
};
/* Texte (Unicode) -> suites de frappes (chaque frappe : les touches enfoncées ensemble).
   Accents (module GETCH du moniteur) : é è à ù ç se tapent avec ACC puis 6, 7, 0, 8, 9 ; les autres
   minuscules accentuées avec ACC, puis l'accent (SHIFT + @ circonflexe, SHIFT + 2 tréma, SHIFT + 0 grave,
   SHIFT + 7 aigu), puis la lettre. Le MO5 n'a pas de majuscules accentuées : l'accent est omis.
   Les minuscules : le MO5 passe des majuscules aux minuscules avec SHIFT + ESPACE (bit 7 de $2019) ;
   SHIFT + lettre donne toujours une majuscule. */
var ACCENTS = { 'é': '6', 'è': '7', 'à': '0', 'ù': '8', 'ç': '9' };
var MARQUES = { '̂': '@', '̈': '2', '̀': '0', '́': '7' }; // circonflexe, tréma, grave, aigu
MO5.prototype.strokes = function (ch, etat) { // etat.min : le MO5 est-il en minuscules ?
  if (ch === '\n' || ch === '\r') return [[T.ENT]];
  if (ACCENTS[ch]) return [[T.ACC], [T[ACCENTS[ch]]]];
  var nfd = ch.normalize ? ch.normalize('NFD') : ch, d = nfd[0], marque = MARQUES[nfd[1]];
  if (/[a-z]/i.test(d)) {
    var u = d.toUpperCase(), r = [];
    if (d === u) return etat.min ? [[T.SHIFT, T[u]]] : [[T[u]]];
    if (marque) r.push([T.ACC], [T.SHIFT, T[marque]]);
    if (!etat.min) { etat.min = true; r.push([T.SHIFT, T[' ']]); }
    r.push([T[u]]);
    return r;
  }
  return CAR[d] ? [CAR[d].slice()] : [];
};
P.typeUnicode = function (s, collage) {
  s = s.replace(/\r\n?/g, '\n');
  var etat = { min: this.minuscules() }, depart = etat.min;
  for (var i = 0; i < s.length; i++) {
    var k = this.strokes(s[i], etat);
    for (var j = 0; j < k.length; j++) this.keys.push(k[j]);
  }
  if (etat.min !== depart) this.keys.push([T.SHIFT, T[' ']]); // retour aux majuscules
  if (!this.keys.length) return;
  this.pasteMode = !!collage;
  if (!this.typing) this.typing = { etat: 2, t: this.cpu.cycles, touches: [] };
};
P.typeStrokes = function (liste) { // frappes successives (clavier du PC : accents, retour arrière…)
  for (var i = 0; i < liste.length; i++) this.keys.push(liste[i]);
  if (!this.typing && this.keys.length) this.typing = { etat: 2, t: this.cpu.cycles, touches: [] };
};
P.minuscules = function () { return !!(this.ram[0x2019] & 0x80); };

/* ---------------- crayon optique ----------------
   Le crayon voit le spot quand le faisceau passe sous lui sur un point lumineux : le signal CKLP lève CA1 du
   PIA système (FIRQ) et le gate array fige ses compteurs de trame, que le moniteur lit en $A7E4-$A7E7
   (octets depuis le début de la trame, et rang du point dans l'octet). */
P.lightPen = function (x, y, bouton) {
  this.lp.x = (x >= 0 && x < 320 && y >= 0 && y < 200) ? x | 0 : -1; this.lp.y = y | 0; this.lp.bouton = !!bouton;
};
P.lightPenConnect = function (on) { this.lp.on = !!on; };
P.lightPenTick = function () {
  var lp = this.lp, fc = this.frameCycle, L = ((fc / CYCLES_PER_LINE) | 0) - FIRST_LINE, col = fc % CYCLES_PER_LINE;
  var s = this.pia[0];
  for (var d = 0; d < 3; d++) {
    var y = lp.y + d - 1;
    if (y < 0 || y > 199 || L !== y || col < 13 + (lp.x >> 3) || (lp.vu & (1 << d)) || (s.fa & 0x80)) continue;
    lp.vu |= 1 << d;
    this.catchUp();
    var px = this.fb[(BH + 2 * y) * MO5.WIDTH + BW + 2 * lp.x];
    var lum = 0.3 * (px & 255) + 0.59 * ((px >> 8) & 255) + 0.11 * ((px >> 16) & 255);
    if (lum < 90) continue;
    // compteur de points depuis le début de la trame, en retard de 12 points (valeur que le moniteur
    // retranche, en $2078)
    lp.compteur = (y * 320 + lp.x + 12) & 0xFFFF;
    var montant = true; if (((s.cra & 2) !== 0) === montant) { s.fa |= 0x80; this.updateIrq(); }
  }
};
P.gaRead = function (a) {
  switch (a) {
    case 0xA7E4: return (this.lp.compteur >> 8) & 0xFF;
    case 0xA7E5: return this.lp.compteur & 0xFF;
    case 0xA7E6: return 0;
    default: { // A7E7 : bit 7 = faisceau dans la fenêtre (trame), bit 5 = dans la fenêtre (ligne)
      var fc = this.frameCycle, line = (fc / CYCLES_PER_LINE) | 0, col = fc % CYCLES_PER_LINE;
      return ((line >= FIRST_LINE && line < FIRST_LINE + 200) ? 0x80 : 0) | ((col >= 12 && col < 52) ? 0x20 : 0);
    }
  }
};

/* ---------------- pièges ROM ---------------- */
P.installTraps = function () {
  var self = this, cpu = this.cpu;
  /* K7CO ($F0FF, appelé par SWI) : lecture ou écriture d'un bloc entier sur la cassette. A (3,S) = 0 pour
     écrire, autre pour lire ; B (4,S) = type du bloc ; Y = tampon (longueur, données, somme de contrôle).
     Sur la bande : amorce de $01, $3C $5A, type, longueur, données. En lecture, A revient avec la somme
     des octets lus après la longueur (0 si le bloc est bon). L'image .k7 est la suite des octets de la bande. */
  cpu.traps[0xF0FF] = function (c) {
    var k = self.k7, s = c.s, y = c.y, i, n;
    if (self.read(s + 3)) { // lecture
      if (!k) return false; // pas de cassette : le moniteur attend, comme le vrai
      var p = k.pos, d = k.data, t = k.taille;
      while (p + 1 < t && !(d[p] === 0x3C && d[p + 1] === 0x5A)) p++;
      if (p + 3 >= t) { k.pos = t; self.write(s + 3, 0xFF); self.write(s + 4, 0xFF); }
      else {
        p += 2; self.write(s + 4, d[p++]);
        n = d[p] || 256; self.write(y, d[p++]); var somme = 0;
        for (i = 1; i < n; i++) { var v = p < t ? d[p] : 0; p++; self.write((y + i) & 0xFFFF, v); somme = (somme + v) & 0xFF; }
        k.pos = Math.min(p, t); self.write(s + 3, somme);
      }
      k.bit = 0; k.t = 0; k.vu = c.cycles;
    } else { // écriture
      if (!k) { c.pc = c.pullS16(); return true; }
      var out = [];
      for (i = 0; i < 16; i++) out.push(0x01);
      out.push(0x3C, 0x5A, self.read(s + 4));
      n = self.read(y) || 256;
      for (i = 0; i < n; i++) out.push(self.read((y + i) & 0xFFFF));
      if (k.pos + out.length > k.data.length) { var nd = new Uint8Array(Math.max(k.data.length * 2, k.pos + out.length + 4096)); nd.set(k.data); k.data = nd; }
      k.data.set(out, k.pos); k.pos += out.length; if (k.pos > k.taille) k.taille = k.pos; k.modifiee = true;
    }
    if (self.onTape) self.onTape();
    self.lastTape = c.cycles;
    c.pc = c.pullS16(); return true;
  };
  /* Cassettes déprotégées (format .k7 de DCMOTO) : leurs chargeurs lisent la bande octet par octet avec le
     code réservé $11 $F1 (octet suivant de la bande dans A ; C = 1 en fin de bande). $11 $F2 écrit A. */
  cpu.illegal3 = function (op) {
    var k = self.k7;
    if (op === 0xF1) {
      if (k && k.pos < k.taille) { cpu.a = k.data[k.pos++]; cpu.cc &= ~1; } else { cpu.a = 0; cpu.cc |= 1; }
      if (k) { k.bit = 0; k.t = 0; k.vu = cpu.cycles; }
      self.lastTape = cpu.cycles; if (self.onTape && k && !(k.pos & 255)) self.onTape();
      return 40;
    }
    if (op === 0xF2) {
      if (!k) { cpu.cc |= 1; return 40; }
      if (k.pos >= k.data.length) { var nd = new Uint8Array(k.data.length * 2 + 4096); nd.set(k.data); k.data = nd; }
      k.data[k.pos++] = cpu.a; if (k.pos > k.taille) k.taille = k.pos; k.modifiee = true; cpu.cc &= ~1;
      self.lastTape = cpu.cycles; return 40;
    }
    if (root.console && !self.vuIllegal) { self.vuIllegal = 1; console.warn('MO5 : code $11 $' + op.toString(16) + ' inconnu'); }
    return 0;
  };
  cpu.traps[0xF23E] = function (c) { self.vuLibre = c.cycles; return false; }; // GETC : aucune touche
  cpu.traps[0xF213] = function (c) { if (c.b !== 0x3A) self.vuAppui = c.cycles; else self.vuLibre = c.cycles; return false; }; // GETC : une touche stable
  /* Texte collé : après ENTRÉE, la suite attend que le BASIC ait lu ce ENTRÉE ($E4F0, fin de l'attente d'un
     caractère) puis qu'il attende de nouveau une touche ($E4EC) : la ligne a alors été traitée. */
  cpu.traps[0xE4F0] = function (c) { if (!self.cart && self.waitInput && c.b === 0x0D) self.enterLu = true; return false; };
  cpu.traps[0xE4EC] = function () { if (!self.cart && self.enterLu) { self.enterLu = false; self.waitInput = 0; } return false; };
};

/* Signal de la cassette, bit par bit, pour les programmes qui lisent eux-mêmes la bande (PA7) : 1200 bits/s,
   chaque bit commence par un changement de niveau ; un 1 en a un second au milieu du bit (Manuel technique,
   p. 40 ; routines du moniteur en $F168 et $F1AF). Octets de poids fort en tête. */
var BIT = 833;
P.tapeLevel = function () {
  var k = this.k7;
  if (!k) return 0;
  var c = this.cpu.cycles;
  if (!this.motor()) { k.vu = c; return 0x80; }
  var dt = k.vu === undefined ? 0 : c - k.vu; k.vu = c;
  if (dt > 20000) dt = 0; // bande lue seulement quand le programme l'écoute (pas de bloc sauté)
  if (k.niv === undefined) { k.niv = 1; k.t = 0; k.bit = 0; }
  k.t = (k.t || 0) + dt;
  while (k.t >= BIT) { // bits écoulés
    k.t -= BIT;
    if (k.pos >= k.taille) { k.t = 0; break; }
    if ((k.data[k.pos] >> (7 - k.bit)) & 1) k.niv ^= 1; // second changement du 1 qui se termine
    k.bit++; if (k.bit === 8) { k.bit = 0; k.pos++; }
    k.niv ^= 1; // changement de niveau au début du bit
    if (this.onTape && !(k.pos & 63) && !k.bit) this.onTape();
  }
  if (k.pos >= k.taille) return 0x80;
  var b = (k.data[k.pos] >> (7 - k.bit)) & 1, niv = k.niv;
  if (b && k.t >= BIT / 2) niv ^= 1; // second changement d'un 1
  this.lastTape = c;
  return niv ? 0x80 : 0;
};

/* ---------------- cassette, cartouche ---------------- */
P.insertTape = function (data) { var d = new Uint8Array(data || 0); this.k7 = { data: d.length ? d : new Uint8Array(4096), taille: d.length, pos: 0, modifiee: false, ecriture: false }; };
P.ejectTape = function () { this.k7 = null; };
P.rewindTape = function () { if (this.k7) this.k7.pos = 0; };
/* Cartouche MEMO5 : 16 Ko lus en $B000-$EFFF (à la place du BASIC) ; jusqu'à 64 Ko en 4 banques.
   Cartouche d'extension mémoire (fichiers .ram de DCMOTO : « Extension 64K » ou « Extension 512K ») :
   banques de 16 Ko de RAM en $B000-$EFFF, commandées par le registre $A7CB : bits 0-1 (et 4-6 pour
   512 Ko) numéro de banque, bit 2 RAM visible (sinon BASIC), bit 3 écriture permise. */
P.extBank = function () { var r = this.ext.reg; return ((r & 3) | (this.ext.banques > 4 ? ((r >> 4) & 7) << 2 : 0)) % this.ext.banques; };
P.insertCart = function (data) {
  var d = new Uint8Array(data), t = String.fromCharCode.apply(null, d.subarray(0, 16));
  var m = /^Extension\s+(\d+)K/i.exec(t);
  if (d.length <= 64 && m) {
    var ko = Math.max(16, Math.min(512, +m[1]));
    this.cart = null; this.ext = { banques: ko >> 4, reg: 0, data: new Uint8Array(ko * 1024) };
    return;
  }
  this.ext = null;
  var n = Math.max(1, Math.min(4, Math.ceil(d.length / 0x4000)));
  this.cart = new Uint8Array(n * 0x4000); this.cart.fill(0xFF); this.cart.set(d.subarray(0, n * 0x4000));
  this.cartBanks = n; this.cartBank = 0;
};
P.ejectCart = function () { this.cart = null; this.ext = null; };

/* ---------------- sauvegarde de l'état ---------------- */
var NON_SAUVES = { rom: 1, ram: 1, vram: 1, cart: 1, ext: 1, cpu: 1, onTape: 1, sound: 1, pal: 1, fb: 1, keys: 1, held: 1, k7: 1, matrix: 1, typing: 1, trapsK7: 1 };
P.saveState = function () {
  var e = { format: 'MO5 virtuel', version: 1, machine: {}, cpu: {} }, k, v;
  for (k in this) { if (!this.hasOwnProperty(k) || NON_SAUVES[k]) continue; v = this[k];
    if (typeof v !== 'function') e.machine[k] = JSON.parse(JSON.stringify(v)); }
  for (k in this.cpu) { v = this.cpu[k]; if (this.cpu.hasOwnProperty(k) && (typeof v === 'number' || typeof v === 'boolean')) e.cpu[k] = v; }
  e.ram = this.ram.slice(0x2000, 0xA000);
  e.vram = this.vram.slice();
  e.cartouche = this.cart ? this.cart.slice() : null;
  e.extension = this.ext ? { banques: this.ext.banques, reg: this.ext.reg, data: this.ext.data.slice() } : null;
  e.k7 = this.k7 ? { data: this.k7.data.slice(0, this.k7.taille), taille: this.k7.taille, pos: this.k7.pos } : null;
  return e;
};
P.loadState = function (e) {
  if (!e || e.format !== 'MO5 virtuel') throw new Error("Ce fichier n'est pas un état du MO5 virtuel.");
  var k;
  for (k in e.machine) this[k] = e.machine[k];
  for (k in e.cpu) this.cpu[k] = e.cpu[k];
  this.ram.set(e.ram, 0x2000); this.vram.set(e.vram);
  if (e.cartouche) { var b = this.cartBank; this.insertCart(e.cartouche); this.cartBank = b; } else this.cart = null;
  this.ext = e.extension ? { banques: e.extension.banques, reg: e.extension.reg, data: new Uint8Array(e.extension.data) } : null;
  this.k7 = e.k7 ? { data: new Uint8Array(e.k7.data), taille: e.k7.taille, pos: e.k7.pos, modifiee: false, ecriture: false } : null;
  this.keys.length = 0; this.held.length = 0; this.matrix.fill(0); this.typing = null;
};

/* ---------------- vidéo ----------------
   Une ligne dure 64 µs : 40 µs de fenêtre (un octet par µs : 8 points) entre deux bords de cadre ;
   200 lignes utiles. Chaque octet de forme a son octet de couleur : 4 bits de forme (points à 1),
   4 bits de fond (points à 0). Dessin au fil du faisceau, avec l'état des registres à cet instant. */
P.render = function (out) { out.set(this.fb); };
P.catchUp = function () {
  var fc = this.frameCycle, tl, tc;
  if (fc >= CYCLES_PER_FRAME) { tl = LINES; tc = 0; } else { tl = (fc / CYCLES_PER_LINE) | 0; tc = fc % CYCLES_PER_LINE; }
  while (this.rl < tl) { this.drawSeg(this.rl, this.rc, CYCLES_PER_LINE); this.rl++; this.rc = 0; }
  if (this.rl < LINES && tc > this.rc) { this.drawSeg(this.rl, this.rc, tc); this.rc = tc; }
};
P.drawSeg = function (L, c0, c1) {
  var y = L - FIRST_LINE, W = MO5.WIDTH;
  if (y < -8 || y >= 208) return;
  if (c0 < 11) c0 = 11; if (c1 > 53) c1 = 53;
  if (c0 >= c1) return;
  var out = this.fb, row = (BH + 2 * y) * W, border = this.pal[this.border()], pal = this.pal, vr = this.vram;
  for (var c = c0; c < c1; c++) {
    var o = row + (c - 11) * 16, i;
    if (y < 0 || y >= 200 || c === 11 || c === 52) { for (i = 0; i < 16; i++) out[o + i] = border; }
    else {
      var ad = y * 40 + c - 12, f = vr[ad], col = vr[0x2000 + ad], c1x = pal[col >> 4], c0x = pal[col & 15];
      for (i = 7; i >= 0; i--) { var px = ((f >> i) & 1) ? c1x : c0x; out[o++] = px; out[o++] = px; }
      o -= 16;
    }
    out.copyWithin(o + W, o, o + 16);
  }
};

MO5.WIDTH = 640 + 2 * BW; MO5.HEIGHT = 400 + 2 * BH;
root.MO5 = MO5;
if (typeof module !== 'undefined') module.exports = MO5;
})(typeof window !== 'undefined' ? window : this);
