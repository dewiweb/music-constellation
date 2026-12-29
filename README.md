# Music Constellation

**Explorez votre bibliothèque beets comme une constellation interactive.**

![Version](https://img.shields.io/badge/version-3.1.1-blue)
![License](https://img.shields.io/badge/license-MIT-green)
![Platform](https://img.shields.io/badge/platform-Linux%20x86__64-orange)

Music Constellation est une application desktop locale pour Linux. Elle importe une base
beets (`library.db`), construit un index normalisé respectant les albums canoniques et les
compilations, puis propose une exploration progressive des genres, artistes, albums et pistes.

## Fonctionnalités

- **Exploration progressive** : constellation de genres puis révélation des voisinages à la demande
- **Modèle beets fidèle** : albums canoniques, albums synthétiques, compilations et artistes multiples
- **Recherche globale** sur genres, artistes, albums et pistes, insensible aux accents et à la plupart des variantes de ponctuation
- **Inspecteur détaillé** avec pochette, métadonnées, albums et pistes
- **Lecture audio locale** avec file, lecture aléatoire, répétition, recherche dans la piste et plages HTTP
- **Paroles synchronisées** au format LRC, avec défilement automatique et clic pour naviguer
- **Interface française** construite avec SolidJS, PixiJS et d3-force
- **Backend local sécurisé** : loopback uniquement, jeton aléatoire par session, SQLite en lecture seule
- **Import non destructeur** : validation beets, écriture atomique, sauvegarde et restauration en cas d'échec
- **AppImage autonome** avec backend FastAPI embarqué et dépendances multimédias WebKit/GStreamer

## Utilisation

1. Téléchargez l'AppImage depuis les Releases.
2. Rendez-la exécutable puis lancez-la :

   ```bash
   chmod +x "Music.Constellation_3.1.1_amd64.AppImage"
   ./"Music.Constellation_3.1.1_amd64.AppImage"
   ```

3. Cliquez sur **Importer beets** et sélectionnez votre `library.db`.
4. Les fichiers audio doivent rester accessibles aux chemins enregistrés dans la base beets.

Les données importées sont stockées dans :

```text
~/.local/share/music-constellation/
```

## Développement

Prérequis :

- Python 3.12 et [`uv`](https://docs.astral.sh/uv/)
- Node.js 24 et npm
- Rust 1.101 pour la compilation Tauri
- les paquets système GTK/WebKit listés dans `docker/Dockerfile.appimage`

### Backend

```bash
cd backend
uv sync --frozen --extra dev
MUSIC_CONSTELLATION_PORT=8010 \
MUSIC_CONSTELLATION_AUTH_TOKEN=dev-token \
uv run uvicorn app.main:app --host 127.0.0.1 --port 8010
```

Tests et vérifications :

```bash
cd backend
uv run pytest
uv run ruff check .
uv run mypy app
```

### Frontend navigateur

Créez `frontend/.env.local` à partir de `frontend/.env.example`, avec les mêmes valeurs que
le backend de développement, puis :

```bash
cd frontend
npm ci
npm run dev
```

Vérifications :

```bash
npm run lint
npm run typecheck
npm test -- --run
npm run build
```

### Application Tauri en développement

```bash
cd frontend
npm run tauri:dev
```

En mode Tauri, le frontend n'utilise pas les identifiants `.env.local` : Rust démarre le backend
avec un jeton aléatoire et le transmet à la webview par IPC.

## Construction de l'AppImage

La chaîne de build est versionnée et conteneurisée :

```bash
./scripts/build-appimage.sh
```

Le script :

1. construit l'image Docker définie dans `docker/Dockerfile.appimage` ;
2. exporte les dépendances Python depuis `backend/uv.lock` ;
3. produit le sidecar PyInstaller avec `scripts/bundle-backend.sh` ;
4. installe le frontend depuis `package-lock.json` ;
5. compile Tauri et emballe l'AppImage.

Les artefacts sont écrits dans :

```text
frontend/src-tauri/target/release/bundle/appimage/
```

## Architecture

```text
backend/
  app/
    api/             routes FastAPI v3 et streaming média
    library/         validation beets, index normalisé, gestionnaire atomique
    config.py        configuration locale sécurisée
    security.py      jeton de session loopback
frontend/
  src/
    components/      graphique PixiJS, inspecteur, recherche, lecteur
    stores/          état bibliothèque/graphe/lecture
    lib/             client API typé et normalisation camelCase
  src-tauri/         shell Rust, lancement du backend, permissions, CSP
docker/              toolchain reproductible AppImage
scripts/             build backend et AppImage
```

## Licence

MIT — voir [LICENSE](LICENSE).
