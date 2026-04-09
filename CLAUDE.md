# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

Constraint Studio is a Salesforce DX application for managing Constraint Modeling Language (CML) snippets in Revenue Cloud. It provides a visual editor and code generator that translates PCM metadata (Product2, ProductClassification, ProductComponentGroup, ProductRelatedComponent) into CML type definitions.

The system is hardcoded to work with the `PCM_All` ExpressionSet.

## Build & Development Commands

```bash
npm run lint                  # ESLint on Aura and LWC JS files
npm run test:unit             # Run LWC Jest tests (also: npm test)
npm run test:unit:watch       # Jest watch mode
npm run test:unit:coverage    # Jest with coverage
npm run test:unit:debug       # Debug Jest tests
npm run prettier              # Format all files
npm run prettier:verify       # Check formatting
```

**Deployment**: `./deploy-constraint-studio.sh` runs a step-by-step org deployment with validation (permission sets, custom objects, then classes/LWC).

**Salesforce CLI**: Use `sf` commands for org operations. API version is 65.0 (set in `sfdx-project.json`).

## Architecture

### Backend (Apex)

- **ConstraintStudioController.cls** — Main backend controller. SOQL queries for loading product catalogs, classifications, component groups, CML snippets, variables, and annotations. All snippet CRUD goes through this class.
- **CMLGeneratorV2.cls** — CML generation engine. PascalCase naming, bulk queries (3 queries, no SOQL in loops). Uses inner classes `CMLType`, `CMLAttr`, `CMLRel`, `CMLDefaultComponent` to model the type graph.
- **CMLGeneratorController.cls** — REST API bridge exposing generator methods to LWC via `@AuraEnabled`.
- **CMLGeneratorQueueable.cls** — Async wrapper for long-running generation jobs.

All Apex classes use `with sharing` for security enforcement.

### Frontend (LWC + Aura)

**constraintStudio** — Main component with a **three-tab interface**:

- **Snippets tab**: Left pane explorer tree (grouped by keyword: constraint, preference, require, exclude, message, setdefault, rule) + right pane code editor with CML syntax highlighting. Annotations managed via `c-cml-annotation-editor` child component. Supports visual editing for all constraint types including preference rules.
- **Attributes & Variables tab**: Left pane lists system attributes, classification attributes, and user-created variables. Right pane edits attribute annotations and variable definitions.
- **Properties tab**: Full-width (no left pane). Two-column card layout with Global Properties (extern/property declarations + Flat/PCG mode toggle) and Type Annotations (per-type `@(...)` annotations like `virtual`, `groupBy`, `maxInstanceQty`).

**cmlAnnotationEditor** — Reusable annotation key/value editor. Schema-driven: accepts `annotationType` prop (`"type"` or `"constraint"`) to determine available annotation options. Fires `annotationchange` event with `{annotations}` detail using `{key, value}` data model.

**cmlCodeEditor** — Code editor with CML syntax highlighting and autocomplete.

**visualPreferenceCard** — Visual editor for CML preference rules. Handles `preference expr1 > expr2;` syntax with hierarchical dropdown support for selecting products and attributes.

### Custom Objects

**CMLSnippet__c** — Stores all CML data. Discriminated by `Type__c`:
- `constraint` — CML constraint snippets (with `@(active=...)` annotation prepended)
- `global` — Global properties (extern/property declarations, mode directive)
- `annotation` — Per-type annotations (`@(virtual=true, ...)`)
- `variable` — User-defined variables

Parent lookups: `ParentProduct2__c`, `ParentProductClassification__c`, `ParentProductAttributeDefinition__c`, `ParentProductClassificationAttr__c`, `ParentProductComponentGroup__c`.

### CML Generation Algorithm

Fully specified in `CML_GENERATION_ALGORITHM.md`. Key concepts:
- Types are generated for ProductClassification and Product2 records
- Attributes come from product attributes with domain values
- Relations model parent-child component groups with cardinality
- Virtual bundles use `@(virtual=true)` annotation
- Default components are expressed as `@(default_quantity=N)`

## Key Conventions

- Apex: PascalCase class names, `@AuraEnabled(cacheable=true)` for read methods, `@AuraEnabled` (no cacheable) for write methods
- LWC: camelCase JS, kebab-case directories. Snippet annotations use `{key, value}` data model (not `{type, value}`)
- Pre-commit hooks (Husky + lint-staged) auto-run Prettier, ESLint, and related Jest tests on staged files
- ESLint uses flat config (`eslint.config.js`) with separate rules for Aura, LWC, and test files
