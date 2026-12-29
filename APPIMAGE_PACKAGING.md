# Empaquetage AppImage

## Chaîne reproductible

La construction de référence est entièrement conteneurisée :

```bash
./scripts/build-appimage.sh
```

Elle utilise :

- Ubuntu 24.04 comme base glibc ;
- Python 3.12, `uv` 0.12.1 et `backend/uv.lock` ;
- PyInstaller 6.22.3 via l'extra `packaging` verrouillé ;
- Node.js 24.22.1 et `frontend/package-lock.json` ;
- Rust 1.101.0 et `frontend/src-tauri/Cargo.lock` ;
- Tauri 2.13.x et son bundler AppImage corrigé pour les systèmes Mesa/GLib récents.

L'image de build est définie dans `docker/Dockerfile.appimage`. Les caches locaux sont dans
`.build/docker-cache/` et ne sont pas versionnés.

## Artefacts

```text
frontend/src-tauri/target/release/bundle/appimage/
```

Le workflow `.github/workflows/release-appimage.yml` reproduit cette construction et publie
l'AppImage avec son checksum SHA-256 en artefact GitHub.

## Backend sidecar seul

Pour valider rapidement le backend PyInstaller sans reconstruire toute l'application :

```bash
./scripts/bundle-backend.sh
```

Le script crée un environnement temporaire, exporte les dépendances exactes depuis `uv.lock`,
compile le backend dans une copie temporaire, puis écrit :

```text
frontend/src-tauri/binaries/music-constellation-backend-x86_64-unknown-linux-gnu
```

Ce binaire est un artefact généré : il est ignoré par git et reconstruit par les scripts/CI au
lieu d'être versionné.

Un test minimal peut ensuite être effectué avec :

```bash
MUSIC_CONSTELLATION_PORT=8031 \
MUSIC_CONSTELLATION_AUTH_TOKEN=test \
frontend/src-tauri/binaries/music-constellation-backend-x86_64-unknown-linux-gnu
```

## Sécurité et cycle de vie

- Le backend n'écoute que sur `127.0.0.1`.
- Tauri choisit un port loopback libre et génère un jeton UUID par lancement.
- Le jeton est transmis au backend avec `MUSIC_CONSTELLATION_AUTH_TOKEN` et à la webview par
  la commande IPC `get_backend_config`.
- Les endpoints JSON exigent `Authorization: Bearer …`.
- Les éléments `<audio>` et `<img>`, qui ne peuvent pas définir cet en-tête, utilisent le même
  jeton en paramètre de requête uniquement sur les endpoints `/stream` et `/artwork`.
- Le processus backend est placé dans son propre groupe et arrêté avec l'application.
- La CSP production est définie dans `frontend/src-tauri/tauri.conf.json` ; les assouplissements
  Vite/HMR sont limités à `devCsp`.

## Données utilisateur

```text
~/.local/share/music-constellation/library.db
~/.local/share/music-constellation/index-v3.db
~/.local/share/music-constellation/backups/
```

L'import est non destructeur : la nouvelle base est validée et indexée avant remplacement
atomique ; les versions précédentes sont sauvegardées puis restaurées automatiquement si le
rechargement échoue.

## Notes sur le correctif EGL/Wayland

Les anciennes images construites avec un bundler Tauri antérieur embarquaient des bibliothèques
Wayland/GLib incompatibles avec les hôtes Mesa récents (`EGL_BAD_PARAMETER`, erreurs GVFS).
Tauri 2.13 isole les modules GIO et ne surembarque plus `libwayland-client`. Ne réintroduisez
pas manuellement ces bibliothèques dans l'AppImage.
