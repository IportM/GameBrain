# GameBrain

## 1. Prérequis

- Git et [Node.js LTS](https://nodejs.org/en/download) (22.12 minimum, avec npm).
- Python **3.12 en 64 bits**. Sur Mac Intel : macOS 15 minimum.
- Internet et environ **15 Go libres** pour les données BraDiPho 01/02, en plus des bibliothèques.

Inutile d'installer pnpm séparément : les commandes utilisent `npx`.
Sous Linux, prévoir aussi le support `venv` de Python 3.12 et `libgomp1` (Debian/Ubuntu).

<details>
<summary>Installer Python 3.12 sur Mac s'il est absent</summary>

```bash
curl -LsSf https://astral.sh/uv/install.sh | sh
export PATH="$HOME/.local/bin:$PATH"
uv python install 3.12
python3.12 --version
```

</details>

## 2. Installation

Exécuter chaque ligne séparément et attendre sa fin. Si le projet est déjà cloné,
se placer dans `GameBrain/web` et commencer à `npx`.

```bash
git clone https://github.com/IportM/GameBrain.git
cd GameBrain/web
npx --yes pnpm@10 install
npx --yes pnpm@10 run setup
npx --yes pnpm@10 run doctor
```

`setup` installe les bibliothèques et télécharge les spécimens BraDiPho 01 et 02.
Les fichiers déjà valides sont réutilisés. Le premier téléchargement peut être long.
Si une commande échoue, conserver son erreur et ne pas passer à la suivante.

Après un `git pull`, pour récupérer uniquement les données, sans réinstaller Python :

```bash
npx --yes pnpm@10 install
npx --yes pnpm@10 run download:data
```

## 3. Lancement

Depuis `GameBrain/web` :

```bash
npx --yes pnpm@10 run dev --host 127.0.0.1 --port 5173
```

Ouvrir [http://127.0.0.1:5173/](http://127.0.0.1:5173/) (ou l'adresse annoncée par le terminal).
Garder le terminal ouvert ; **Ctrl+C** arrête le site. Pour les lancements suivants, cette étape suffit.

**Option avancée :** pour réutiliser un Python déjà complet sans `setup`, voir les [options Python](registration/README.md).

Les données sont désormais séparées par navigateur : garder ses cookies pour les retrouver.
Les anciennes données restent sur le disque, sans migration automatique. Voir les [sessions privées](web/server/README.md).

Pour ajouter uniquement les dépendances de dissection manquantes, sans remplacer les versions installées :
`npx --yes pnpm@10 run setup:dissection` depuis `web`, puis relancer le site.
