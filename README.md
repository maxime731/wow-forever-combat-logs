# WoW Combat Logs Forever

Site personnel pour uploader et analyser tes fichiers de combat log World of Warcraft **pour toujours**.

## Fonctionnalités

- Upload de fichiers `WoWCombatLog.txt`
- Analyse automatique : dégâts faits, soins faits, morts, zones, encounters
- Stockage permanent des fichiers et des statistiques (base SQLite)
- Interface web sombre style "log site"
- Téléchargement du fichier original à tout moment
- Liste de tous tes rapports

## Installation

```bash
cd wow_logs_app
pip install -r requirements.txt
python app.py
```

Ouvre ensuite http://localhost:5000 dans ton navigateur.

## Hébergement permanent

Pour le garder "forever" :

1. **Local** : laisse-le tourner sur un PC/Raspberry Pi toujours allumé.
2. **VPS** : déploie sur un serveur (DigitalOcean, OVH, Hetzner...) avec systemd ou Docker.
3. **Docker** (recommandé) :

```dockerfile
FROM python:3.11-slim
WORKDIR /app
COPY . .
RUN pip install -r requirements.txt
CMD ["python", "app.py"]
```

## Notes

- Le parser est **basique** (compatible la plupart des versions Classic / Retail / Forever).
- Pour des analyses avancées (parses, rankings, graphs détaillés), utilise Warcraft Logs ou forever.wowcoach.gg en parallèle.
- Active **Advanced Combat Logging** en jeu (Options → Network).

## Améliorations possibles

- Parsing plus précis par version de combat log
- Graphiques
- Filtrage par boss
- Auth / multi-utilisateurs
- Comparaison de rapports

Fait avec ❤️ pour les raiders qui veulent garder leurs logs chez eux.
