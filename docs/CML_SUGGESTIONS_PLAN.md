# How CML suggestions are generated

## Goal

All user-facing suggestions (placeholders, suggested phrases, quick templates) are **section-specific** and **product-context-aware**: they use real attribute names, domain values, and bundle component names from the current product so users see relevant examples.

## Data sources

| Source | Content | Used by |
|--------|--------|--------|
| `productContext` | Loaded once per product (wire + `loadProductContext()`). Contains `productAttributes`, `classificationAttributes`, `variables`, `bundleTree`. | All suggestion logic |
| `_getAllAvailableAttributes()` | Flat list of attributes (product + classification + variables) with `name`, `dataType`, `domain`. | Placeholders, suggested phrases, quick templates |
| `_getBundleGroupsAndProducts()` | Flat list of bundle nodes: `{ groupRef, relationName, typeName }` from `bundleTree`. | Placeholders, suggested phrases, quick templates |
| `_getPlaceholderContext()` | First/second attribute and component names + sample domain values for building example strings. | Placeholder, suggested phrases |
| `_detectSnippetKeyword()` | Current section from selected snippet CML: `constraint` \| `require` \| `exclude` \| `message` \| `setdefault` \| `rule`. | Section-specific filtering |

## Suggestion surfaces

### 1. Placeholder (textarea)

- **What**: Single example string in the "From description" field (e.g. "e.g. Require Mouse when Laptop is added").
- **How**: `get aiPlaceholder` uses `_detectSnippetKeyword()` and `_getPlaceholderContext()` to build one string per section. When product has attributes/components, uses real names; otherwise generic fallbacks.
- **When**: Recomputed when section or product context changes (reactive getters).

### 2. Suggested phrases (clickable)

- **What**: 2–3 short example phrases for the current section (e.g. "Require Mouse when Laptop is added", "Require Mouse when Color is Red").
- **How**: `get aiSuggestedPhrases` builds an array of `{ id, text }` from `_getPlaceholderContext()` and section keyword. Each phrase uses real attribute/component names when available. Click handler sets `aiInstruction` to the phrase text.
- **When**: Shown below the "From description" label; clicking a phrase fills the textarea so the user can edit or hit Generate.

### 3. Quick templates (cards)

- **What**: Cards with label, description, and full CML snippet (e.g. "Conditional Require" → `require(Color == "Red", accessoriesgroup.mouse[Mouse] == 1);`).
- **How**: `get cmlTemplates` uses `_detectSnippetKeyword()` to filter by section, then `_getAllAvailableAttributes()` and `_getBundleGroupsAndProducts()` to build snippets with real `groupRef.relationName[TypeName]` and attribute names. Each card has fixed label/description plus product-specific CML.
- **When**: Shown when CML editor is on and snippet is empty or default; clicking a card sets `editCML` to that snippet.

### 4. Panel subtitle and labels

- **What**: Text like "Use product attributes and components below, or pick a template for Require" and "Describe your require snippet".
- **How**: Getters use `_detectSnippetKeyword()` and `groupedSnippets[kw].label`; subtitle also checks `_getPlaceholderContext()` to decide "Use product attributes..." vs generic copy.

## Flow

1. User selects a snippet (or creates one) → section = keyword from snippet CML.
2. Product context is already loaded → attributes and bundle nodes available.
3. Placeholder, suggested phrases, and quick templates all react to section + context and show product-specific examples.
4. User can type freely, click a suggested phrase to fill the box, or pick a quick template to get full CML.
5. Generate sends `instruction` + `contextJson` + `keyword` to the backend; keyword keeps the AI targeted to the current section.

## Fallbacks

- No product context: placeholders and phrases use generic names ("attribute", "component", "condition"); quick templates may show placeholder CML (e.g. `groupRef.relationName[TypeName]`).
- No attributes / no bundle nodes: we still show section-appropriate examples with whatever data exists; otherwise minimal generic text.
