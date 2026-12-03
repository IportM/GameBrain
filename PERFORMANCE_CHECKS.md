# Mesures de performances

Dans **Session > Performance check**, choisir un scénario puis **Start recording**.
Fermer la fenêtre avec **Continue in background**, effectuer le parcours, puis
rouvrir le menu et cliquer **Stop recording > Export measurements**.
L'enregistrement s'arrête automatiquement après deux minutes. Aucun fichier
d'image, chemin personnel ou nom de sujet n'est inclus dans l'export JSON.

## Parcours à comparer

- **Open viewer** : démarrer dans Allen, ouvrir Imported image ou Dissection et attendre son affichage. Ce n'est pas une mesure du démarrage initial de la page.
- **Dissection slider** : attendre les 16 aperçus, parcourir 01 → 14r → 01, puis s'arrêter sur trois étapes pour leur pleine qualité.
- **Modality switch** : alterner cinq fois entre la référence et deux modalités, puis changer de coupe dans les trois orientations.
- **Tractogram navigation** : avec les mêmes faisceaux visibles, tourner et zoomer pendant 20 secondes, puis passer en Clipped brain.

Faire trois essais comparables par scénario, dans le même navigateur et avec la
même taille de fenêtre. Garder l'onglet visible. Séparer le premier passage des
passages avec cache chaud. Ne pas importer de nouvelles données pendant la mesure.

## Limites

- Les intervalles UI mesurent la réactivité du navigateur, pas les FPS du rendu 3D.
- Le tas JavaScript n'est ni la RAM totale ni la VRAM. Son pic est échantillonné chaque seconde et peut manquer des pics brefs. Cette information dépend du navigateur.
- Les compteurs WebGL sont les maxima observés de la dernière passe, pas un total mémoire ou un total de toutes les passes.
- Les durées de chargement incluent les appels de cache et de préchargement. Elles mesurent la disponibilité des données, pas la fin de leur affichage GPU.
- Les tâches longues et les octets transférés peuvent être indisponibles selon le navigateur et les permissions.

**État : mesures réelles à collecter. Aucun gain chiffré n'est encore revendiqué.**
