# Music Constellation API v3

Backend FastAPI local pour Music Constellation.

Principes :

- écoute loopback uniquement ;
- jeton Bearer aléatoire par session desktop ;
- accès SQLite en lecture seule ;
- validation stricte du schéma beets avant import ;
- index normalisé avec albums canoniques, compilations et relations d'affinité ;
- chemins de fichiers internes non exposés dans les réponses JSON ;
- streaming audio/pochettes avec prise en charge des plages HTTP.

Commandes de développement :

```bash
uv sync --frozen --extra dev
uv run pytest
uv run ruff check .
uv run mypy app
```
