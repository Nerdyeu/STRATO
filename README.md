# Strato TV

Application IPTV pour Windows (Electron), construite à partir de la maquette « Strato TV ».

## Lancer

- **Mode développement** : `npm install` puis `npm start`
- **Construire les .exe** : `npm run dist` (résultat dans `dist`)
- **Version portable** : placez `Strato TV.exe` et `ffmpeg.exe` dans un même dossier. Les données
  (compte, favoris, cache) sont rangées dans un sous-dossier `Données` à côté de l'exe.
- **Compte pré-rempli (facultatif)** : un fichier `Compte.txt` à côté de l'exe connecte l'app automatiquement :
  ```
  serveur = http://serveur.com:8080
  utilisateur = …
  motdepasse = …
  ```
  (ou `m3u = http://…`). Ne le publiez jamais.

## Connexion

- **Xtream Codes** : adresse du serveur *avec le port* (ex. `http://serveur.com:8080`), identifiant, mot de passe.
- **Lien M3U** : collez le lien de la liste. Un lien `get.php?username=…&password=…` est converti
  automatiquement en compte Xtream (guide TV, replay et fiches films en plus).

## Fonctions

- Chaînes en direct par catégorie, favoris (★), chaînes récentes
- Guide TV sur 8 h, replay pour les chaînes qui le proposent
- Films et séries : fiches, saisons, épisodes, reprise de lecture, épisode suivant automatique
- Recherche globale (Ctrl+K), y compris par numéro de chaîne
- Lecteur : HLS et MPEG-TS (bascule automatique d'un format à l'autre), MP4/MKV, qualité, piste audio,
  volume, plein écran
- **Conversion automatique** avec ffmpeg quand le lecteur intégré ne sait pas lire le flux : son AC3 / E-AC3 / DTS
  converti en AAC, image MPEG-2 / MPEG-4 / VC-1… convertie en H.264 (l'image H.264 / HEVC est recopiée sans perte).
  Fonctionne pour le direct, le replay, les films et les séries. ffmpeg n'est pas inclus dans le dépôt :
  téléchargez-le (ex. `winget install Gyan.FFmpeg.Essentials`) et mettez `ffmpeg.exe` à côté de l'application.
  VLC reste disponible en dernier recours.

## Raccourcis du lecteur

| Touche | Action |
|---|---|
| ↑ / ↓ | chaîne suivante / précédente |
| 0–9 | aller à un numéro de chaîne |
| ← / → | −10 s / +10 s (films, séries, replay) |
| Espace | pause |
| F / double-clic | plein écran |
| M | couper le son |
| Échap | fermer |
| F11 | fenêtre plein écran |

Les identifiants et favoris restent sur le PC. Le catalogue est gardé en cache 12 h ;
« Actualiser les listes » dans les Paramètres (avatar en haut à droite) force le rechargement.
