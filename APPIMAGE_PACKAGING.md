# Music Constellation - AppImage Packaging

## Prérequis Linux

Exemple de paquets Debian/Ubuntu nécessaires à une construction locale :

```bash
sudo apt install build-essential curl dpkg-dev file libayatana-appindicator3-dev \
  libglib2.0-dev libgtk-3-dev libjavascriptcoregtk-4.1-dev librsvg2-dev \
  libsoup-3.0-dev libssl-dev libwebkit2gtk-4.1-dev libxdo-dev patchelf \
  pkgconf python3 python3-pip python3-venv squashfs-tools wget xz-utils
```

Il faut également Node.js, Rust 1.92 ou plus récent, et la bibliothèque partagée Python utilisée par PyInstaller (par exemple `libpython3.12t64` sur Ubuntu 24.04).

## Build Command

```bash
./scripts/bundle-backend.sh  # si le backend Python a changé
cd frontend
npm install
npm run tauri:build
```

L'AppImage sera générée dans : `frontend/src-tauri/target/release/bundle/appimage/`

La construction Linux doit utiliser `@tauri-apps/cli` 2.12 ou plus récent afin d'inclure le correctif du bundler pour les systèmes Mesa récents.

## Architecture

L'AppImage embarque :
- **Frontend** : SolidJS + PixiJS (visualisation)
- **Backend** : Python/FastAPI (sidecar PyInstaller)
- **GStreamer** : Plugins audio pour WebKitGTK

## Fichiers de Configuration Clés

### `frontend/src-tauri/tauri.conf.json`

```json
{
  "bundle": {
    "externalBin": ["binaries/music-constellation-backend"],
    "linux": {
      "appimage": {
        "bundleMediaFramework": true  // Inclut GStreamer pour l'audio
      }
    }
  }
}
```

### `frontend/src-tauri/src/lib.rs`

Le backend Python est lancé automatiquement au démarrage de l'app :
- Lancé comme sidecar géré par `tauri-plugin-shell`
- Le premier port disponible dans la plage 8001-8099 est choisi (avec repli sur un port éphémère)
- Le port est transmis au backend avec `MUSIC_CONSTELLATION_PORT` puis exposé au frontend par la commande Tauri `get_backend_port`
- Tout le groupe de processus du backend est arrêté à la fermeture de l'application, ce qui évite les serveurs orphelins

### `backend/app/api/database.py`

Les uploads sont stockés dans un répertoire utilisateur accessible en écriture :
```python
UPLOAD_DIR = get_user_data_dir()  # XDG_DATA_HOME ou ~/.local/share, plus music-constellation/
```

### `backend/app/core/config.py`

CORS configuré pour Tauri :
```python
cors_origins: list[str] = ["http://localhost:3000", "http://localhost:5173", "tauri://localhost", "https://tauri.localhost", "*"]
```

## Problèmes Résolus

### 1. Backend Sidecar
- **Problème** : Le backend ne démarrait pas dans l'AppImage
- **Solution** : Tauri supprime le suffixe d'architecture, donc le binaire s'appelle `music-constellation-backend` (pas `music-constellation-backend-x86_64-unknown-linux-gnu`)

### 2. Système de fichiers en lecture seule
- **Problème** : `OSError: Read-only file system` pour le dossier uploads
- **Solution** : Utiliser `~/.local/share/music-constellation/` au lieu d'un chemin relatif

### 3. Audio ne fonctionne pas
- **Problème** : `GStreamer element appsink not found`
- **Solution** : Activer `bundleMediaFramework: true` dans la config Tauri

### 4. Visualisation n'apparaît pas
- **Problème** : PixiJS initialisé avec dimensions 0x0
- **Solution** : Déclencher un resize 100ms après le mount

### 5. CORS bloqué
- **Problème** : Les requêtes depuis `tauri://localhost` étaient bloquées
- **Solution** : Ajouter les origines Tauri à la liste CORS du backend

### 6. Crash EGL et erreurs GVFS
- **Problème** : Les AppImage construites avec l'ancien bundler embarquaient des bibliothèques Wayland/GLib incompatibles avec les systèmes Mesa récents, provoquant `Could not create default EGL display: EGL_BAD_PARAMETER` et des erreurs `g_variant_builder_init_static`
- **Solution** : Reconstruire avec `@tauri-apps/cli` 2.12 ou plus récent (le dépôt utilise 2.13.x), dont le linuxdeploy corrigé isole les modules GIO et n'embarque plus `libwayland-client`

### 7. Backend orphelin
- **Problème** : Le backend PyInstaller continuait à tourner après la fermeture de l'AppImage et bloquait le port 8001
- **Solution** : Utiliser le sidecar géré par Tauri avec un groupe de processus dédié et arrêter ce groupe à la fermeture de l'application

## Taille de l'AppImage

- **Sans GStreamer** : ~77 MB
- **Avec GStreamer** : ~117 MB

## Données Utilisateur

L'application stocke ses données dans :
- `~/.local/share/music-constellation/library.db` - Base de données beets uploadée
- `~/.cache/music-constellation/` - Cache WebKit

Si `./data/library.db` n'existe pas au démarrage, le backend recharge automatiquement la base précédemment uploadée depuis `~/.local/share/music-constellation/library.db`.

## Dépendances Système

Aucune ! L'AppImage est autonome grâce à `bundleMediaFramework`.

## Reconstruction du Backend

Si vous modifiez le backend Python :

```bash
./scripts/bundle-backend.sh
```

Le script crée `.venv-bundle`, installe les dépendances Python et copie le binaire PyInstaller dans `frontend/src-tauri/binaries/` avec le suffixe d'architecture attendu par Tauri. Puis reconstruire l'AppImage.
