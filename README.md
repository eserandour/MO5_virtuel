# MO5 virtuel — version 2026.12.07b

Un Thomson MO5 dans le navigateur, écrit en JavaScript, sans bibliothèque ni serveur : on ouvre
`index.html` (en ligne ou directement depuis le disque) et on allume la machine.

## Ce qu'on peut faire

- **Utiliser le MO5 comme la vraie machine** : BASIC 1.0 au démarrage, clavier du PC relié à la matrice
  du clavier du MO5 (clavier français compris ; é è à ù ç ê ë ï ô û… par la touche ACC, automatiquement).
- **Coller un programme** : <kbd>Ctrl</kbd>+<kbd>V</kbd> sur l'écran, le bouton « Coller du texte… »
  (qui sait aussi ouvrir un fichier texte du PC), ou un fichier `.BAS` / `.TXT` glissé sur l'écran.
  Le texte est tapé touche par touche, ligne par ligne, au rythme où le BASIC le lit (rien n'est perdu,
  même pour un long programme) ; la machine passe en vitesse rapide pendant la frappe.
- **Cassettes** : ouvrir une cassette `.k7` (celles de DCMOTO, déprotégées comprises), cassette vierge,
  rembobiner, éjecter, enregistrer sur le PC. Sous BASIC : `RUN""`, `LOAD""`, `LOADM"",,R`, `SAVE"NOM"`.
  La position de la bande est affichée, le voyant s'allume quand le moteur tourne.
- **Cartouches** : cartouches MEMO5 (`.rom`, 16 Ko, jusqu'à 64 Ko en banques), qui prennent la place du
  BASIC et démarrent seules ; cartouches d'extension mémoire 64 Ko ou 512 Ko (fichiers `.ram` de DCMOTO).
- **Son** : le buzzer du MO5 (PLAY, BEEP, bips du clavier) et le convertisseur 6 bits de l'extension jeux et
  musique, restitués par le navigateur.
- **Manettes** : les deux manettes de l'extension jeux et musique, au clavier (pavé numérique, ou flèches +
  Espace) et avec des manettes USB, reconnues d'elles-mêmes. Sous BASIC : `STICK(n)`, `STRIG(n)`.
- **Crayon optique** (case « Crayon optique ») : la pointe suit le pointeur, le bouton gauche ferme
  l'interrupteur ; il ne voit que les points lumineux, comme le vrai. Sous BASIC : `INPEN X,Y`, `PTRIG`.
- **Sauver l'état / Reprendre un état** : toute la machine (processeur, circuits, mémoire, cassette,
  cartouche) dans un fichier `.mo5`, pour reprendre plus tard exactement au même instant.
- **Vidéo** : « Enregistrer une vidéo » filme l'écran (960 x 720, 4/3, 50 images par seconde) avec le son,
  jusqu'à « Arrêter l'enregistrement » ; le fichier est téléchargé en MP4 (H.264), ou en WebM si le navigateur
  ne sait pas faire de MP4.
- **Vitesse** : normale (1 MHz, 50 images par seconde) ou rapide, avec le facteur d'accélération affiché ;
  « Turbo pendant les chargements » accélère quand le lecteur de cassettes tourne.
- **Affichage** : 4/3 comme sur un téléviseur, plein écran ; image dessinée au fil du faisceau, au cycle près
  (couleurs, cadre ou mémoire changés au milieu d'une ligne).
- **Minuscules** : le MO5 démarre en majuscules ; SHIFT + ESPACE (touche Verr. Maj. du PC, ou la case
  « Minuscules ») passe aux minuscules et revient.

## Clavier

| PC | MO5 |
|---|---|
| Lettres, chiffres, ponctuation | comme sur le PC (la touche du MO5 est enfoncée, avec SHIFT si besoin) |
| é è à ù ç, ê ë ï ô û… | touche ACC, automatiquement (ACC puis 6, 7, 0, 8, 9 ; ACC, SHIFT + @ ou SHIFT + 2, puis la lettre pour ^ et ¨) ; le MO5 n'a pas de majuscules accentuées |
| Verr. Maj. | SHIFT + ESPACE : minuscules / majuscules (Maj + lettre donne toujours la majuscule) |
| Entrée, flèches | ENT, flèches |
| Inser, Suppr, Retour arrière | INS, EFF, flèche gauche puis EFF |
| Origine, Maj + Origine | curseur en haut à gauche, RAZ |
| Échap ou Ctrl + C | CNT C (interrompt le programme) |
| Fin ou Pause | STOP (pause) |
| Ctrl + lettre | CNT + lettre |
| F1 (tenue) + lettre | BASIC + lettre : le mot-clé gravé sur la touche |
| F2 | ACC |
| Ctrl + V | tape le presse-papiers sur le MO5 |
| ^ et ¨ (touches mortes du PC) | posés sur la lettre suivante : ê, ë, ï, ô… |

Une touche du PC tient la touche du MO5 enfoncée tant qu'elle l'est : le moniteur la répète lui-même, et
les jeux qui lisent le clavier voient les touches tenues.

## Fichiers

| Fichier | Rôle |
|---|---|
| `index.html` | la page |
| `mo5-virtuel.js` | l'interface : écran, clavier, manettes, son, cassettes, cartouches, état, vidéo |
| `mo5.js` | la machine : mémoire, gate array (écran, balayage au cycle près, crayon optique), PIA système (clavier, cadre, buzzer, cassette), PIA jeux et musique, cartouches, sauvegarde de l'état |
| `cpu6809.js` | le processeur Motorola 6809 (jeu d'instructions complet, cycles) |
| `rom-mo5.js` | la ROM du MO5 (BASIC 1.0 et moniteur), en base64 ; facultatif (voir « Publier sans la ROM ») |
| `.htaccess` | réglage du cache du navigateur (serveur Apache) |
| `outils/rom-vers-js.py` | fabrique `rom-mo5.js` à partir d'une ROM du MO5 (16384 octets) |
| `outils/NIVEAUX5.BAS` | mire BASIC des 16 couleurs, pour comparer avec un autre émulateur ou une vraie machine |

## Notes techniques

- La ROM est exécutée telle quelle (versions 1.0 et 1.1). Une routine du moniteur est remplacée par du
  JavaScript : la lecture et l'écriture d'un bloc sur la cassette (K7CO, $F0FF), servies directement depuis
  l'image `.k7`, qui est la suite des octets de la bande (amorce de $01, $3C $5A, type, longueur, données).
- Les programmes qui lisent la bande eux-mêmes reçoivent le vrai signal sur PA7, bit par bit, à 1200 bits/s
  (chaque bit commence par un changement de niveau, un 1 en a un second au milieu), à la vitesse réelle.
  Les cassettes déprotégées de DCMOTO lisent leurs octets avec le code réservé $11 $F1, émulé.
- Clavier : matrice de 8 x 8 touches scrutée par le moniteur (numéro de la touche sur PB1-PB6 du PIA
  système, réponse sur PB7 ; Manuel technique, p. 30-32). Le texte collé est tapé touche par touche ; chaque
  frappe reste enfoncée jusqu'à ce que le moniteur l'ait vue, et la suivante attend qu'il ait vu le clavier
  libre (une même lettre tapée deux fois n'est pas prise pour une touche tenue).
- Affichage : 320 x 200 points, 2 couleurs par groupe de 8 points (octet de forme et octet de couleur, choisis
  par le bit 0 du port A du PIA système) ; une ligne dure 64 µs, dont 40 µs de fenêtre ; cadre sur PA1-PA4.
  Image dessinée au fil du faisceau, rattrapée avant toute écriture qui change l'affichage.
- Couleurs : les 16 couleurs fixes du MO5 (4 niveaux par composante, le « blanc pastel » est un orange),
  relevées sur des copies d'écran de DCMOTO 2026.01.14 (mire `NIVEAUX5.BAS`).
- Interruptions : signal de trame (50 Hz) sur CB1 du PIA système (IRQ) ; crayon optique sur CA1 (FIRQ).
- Crayon optique : quand le faisceau passe sous la pointe sur un point lumineux, CA1 est levé et le gate array
  fige son compteur de points ($A7E4-$A7E5, en retard de 12 points, valeur que le moniteur retranche) ;
  l'interrupteur est PA5. Le moniteur compare plusieurs lignes successives, comme pour le vrai crayon.
- Extension jeux et musique ($A7CC-$A7CF) : manettes sur le port A, boutons sur PB6 et PB7 (et CA1, CB1),
  convertisseur 6 bits sur PB0-PB5.
- Cartouche d'extension mémoire : registre $A7CB (bits 0-1 et 4-6 : banque de 16 Ko ; bit 2 : RAM visible en
  $B000-$EFFF au lieu du BASIC ; bit 3 : écriture permise).
- Pas pris en charge : lecteur de disquette, imprimante, nanoréseau, incrustation vidéo.

## Origine

Écrit en décembre 2026, sur le modèle du TO8 virtuel. Références : le *Manuel technique du MO5* (Thomson,
1984) et l'émulateur DCMOTO de Daniel Coulom (https://dcmoto.pages-perso.free.fr). La ROM du MO5 est celle
de Thomson, fournie avec DCMOTO.

## Publier sans la ROM

La ROM du MO5 (moniteur Thomson, BASIC de Microsoft) est protégée par le droit d'auteur. Pour publier
l'émulateur sans elle, il suffit de **ne pas mettre `rom-mo5.js` sur le serveur**. La page demande alors au
visiteur son propre fichier (16384 octets, `mo5-v1.1.rom` de DCMOTO par exemple). Le fichier reste sur son
ordinateur : le navigateur le garde (stockage local) pour les visites suivantes, rien n'est envoyé au
serveur. Même quand le site fournit la ROM, le lien « Utiliser ma propre ROM… » de l'écran d'allumage
permet d'en prendre une autre (la version 1.0, par exemple), et « oublier ma ROM » revient à celle du site.

Pour fabriquer `rom-mo5.js` :

    python3 outils/rom-vers-js.py mo5-v1.1.rom rom-mo5.js

## Mise en ligne et cache du navigateur

Les scripts sont appelés avec le numéro de version dans leur adresse (`mo5.js?v=2026.12.07b`) : à chaque
nouvelle version, le navigateur les recharge au lieu de garder les anciens. Quand on change de version,
il faut donc changer ce numéro **partout à la fois** : dans `mo5-virtuel.js` (`VERSION`), dans les quatre
balises `<script>` de `index.html` et dans le titre de ce fichier. Par exemple :

    sed -i 's/2026\.12\.07a/2026.12.07b/g' index.html mo5-virtuel.js README.md

Le fichier `.htaccess` (serveur Apache) demande au navigateur de revérifier la page `index.html` à chaque
visite, et lui permet de garder les scripts en cache, puisque leur adresse change avec la version.
Pour vider le cache d'une page déjà ouverte : Ctrl+F5 (ou Ctrl+Maj+R ; Cmd+Maj+R sur Mac).
