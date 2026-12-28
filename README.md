# skull-king

Paris secrets pour vos parties de Skull King, un téléphone par joueur : https://ruben746.github.io/skull-king/

Site statique, sans serveur. Les téléphones se synchronisent par des relais MQTT publics (shiftr.io, EMQX et HiveMQ), en messages chiffrés avec le code de la partie.

- `app.js` : règles, écrans et synchronisation
- `jeu.js` : moteur du jeu en ligne (distribution, plis, bonus, pouvoirs), sans affichage
- `table.js` : la table en ligne, les robots et le chrono
- `son.js` et `sons/` : musique de fond et bruitages, réglés par téléphone
- `cartes/` : images des cartes du jeu en ligne
- `art.js` : dessins (pirates et cartes)
- `mqtt.min.js` (mqtt 5.10.1) et `qrcode.js` (qrcode-generator 1.4.4) : bibliothèques, licence MIT

Sons : `musique.mp3` est un arrangement de « Drunken Sailor », air traditionnel du domaine public, joué avec la banque de sons FluidR3 GM (Frank Wen, licence MIT). Les bruitages sont en CC0, de Kenney (kenney.nl) et d'auteurs d'OpenGameArt, tirés du paquet npm `game-sound-effects`.
