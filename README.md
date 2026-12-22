# Co uvařit / What to cook

Picks high-protein meals without repeating them. https://omrstny-source.github.io/meal-picker/

- `main` holds the app, served by GitHub Pages. There are no dependencies.
- `data` holds only `state.json`: cooked meals, ratings, notes, the meal plan and the shopping list. Phones write it through the GitHub API, so saving never triggers a site rebuild.
- `data/recipes.txt` and `data/ingredients.txt` are the source. `recipes.json` is generated, so never edit it by hand.
- `RULES.md` lists what recipes may contain. `logic.js` holds the suggestion rules.

Add recipes, then check, test and commit:

    python3 tools/build.py && node --test tests/*.test.js
