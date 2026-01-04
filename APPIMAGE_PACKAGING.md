# Music Constellation - AppImage Packaging

## Build Command

```bash
cd frontend
npm run tauri:build
```

L'AppImage sera générée dans : `frontend/src-tauri/target/release/bundle/appimage/`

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
- Cherche le binaire dans `/usr/bin/music-constellation-backend` (AppImage)
- Fallback vers `../binaries/` pour le développement
- Le backend démarre sur le port 8001

### `backend/app/api/database.py`

Les uploads sont stockés dans un répertoire utilisateur accessible en écriture :
```python
UPLOAD_DIR = Path(os.environ.get("XDG_DATA_HOME", Path.home() / ".local/share")) / "music-constellation"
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

## Taille de l'AppImage

- **Sans GStreamer** : ~77 MB
- **Avec GStreamer** : ~189 MB

## Données Utilisateur

L'application stocke ses données dans :
- `~/.local/share/music-constellation/library.db` - Base de données beets uploadée
- `~/.cache/music-constellation/` - Cache WebKit

## Dépendances Système

Aucune ! L'AppImage est autonome grâce à `bundleMediaFramework`.

## Reconstruction du Backend

Si vous modifiez le backend Python :

```bash
cd backend
source ../.venv-bundle/bin/activate
pyinstaller --onefile --name music-constellation-backend app/main.py
cp dist/music-constellation-backend ../frontend/src-tauri/binaries/music-constellation-backend-x86_64-unknown-linux-gnu
```

Puis reconstruire l'AppImage.
