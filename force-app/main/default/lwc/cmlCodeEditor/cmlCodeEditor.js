import { LightningElement, api, track } from "lwc";
import {
  ALL_CML_KEYWORDS,
  RULE_ACTIONS,
  SALES_TRANSACTION_FIELDS
} from "c/cmlConstants";

const KNOWN_FUNCTIONS = new Set([
  "sum",
  "min",
  "max",
  "count",
  "cardinality",
  "parent",
  "avg",
  "strtoint",
  "regexpreplace"
]);

function validateValueSyntax(text) {
  if (!text || !text.trim()) return null;
  const trimmed = text.trim();

  // Domain array: ["a","b"] — validate brackets and inner quoting
  if (trimmed.startsWith("[")) {
    if (!trimmed.endsWith("]")) {
      return "Missing closing bracket ]";
    }
    const inner = trimmed.slice(1, -1).trim();
    if (!inner) return null; // empty array is fine
    let inQuote = false;
    let escaped = false;
    for (let i = 0; i < inner.length; i++) {
      const ch = inner[i];
      if (escaped) {
        escaped = false;
        continue;
      }
      if (ch === "\\") {
        escaped = true;
        continue;
      }
      if (ch === '"') {
        inQuote = !inQuote;
      }
    }
    if (inQuote) return 'Unclosed quote " inside domain array';
    return null;
  }

  // Balance check: parentheses, brackets, quotes
  let parenDepth = 0;
  let bracketDepth = 0;
  let inQuote = false;
  let escaped = false;
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === "\\") {
      escaped = true;
      continue;
    }
    if (ch === '"') {
      inQuote = !inQuote;
      continue;
    }
    if (inQuote) continue;
    if (ch === "(") parenDepth++;
    else if (ch === ")") {
      parenDepth--;
      if (parenDepth < 0) return "Extra closing parenthesis )";
    }
    if (ch === "[") bracketDepth++;
    else if (ch === "]") {
      bracketDepth--;
      if (bracketDepth < 0) return "Extra closing bracket ]";
    }
  }
  if (inQuote) return 'Unclosed quote "';
  if (parenDepth > 0)
    return `${parenDepth} unclosed parenthesis ${parenDepth > 1 ? "(" : "("}`;
  if (bracketDepth > 0) return "Unclosed bracket [";

  // Function call check: word( — validate known function names
  const fnCalls = [...trimmed.matchAll(/([a-zA-Z_]\w*)\s*\(/g)];
  for (const m of fnCalls) {
    const fnName = m[1].toLowerCase();
    if (
      !KNOWN_FUNCTIONS.has(fnName) &&
      !ALL_CML_KEYWORDS.includes(fnName)
    ) {
      return `Unknown function "${m[1]}"`;
    }
  }

  // Trailing semicolon — values are expressions, not statements
  if (trimmed.endsWith(";")) {
    return "Remove trailing semicolon (values are expressions, not statements)";
  }

  return null;
}

export default class CmlCodeEditor extends LightningElement {
  @api attributeDefinitions = [];
  @api contextMap = null;
  /** Compact single-line style for embedded formula fields */
  @api compact = false;
  /** Override default textarea placeholder */
  @api editorPlaceholder = "";
  /** Enable live syntax validation (shown below the editor) */
  @api validate = false;

  @track showAutocomplete = false;
  @track autocompletePosition = { top: 0, left: 0 };
  @track selectedIndex = 0;
  @track internalValue = "";
  @track validationError = "";

  currentWord = "";
  cursorPosition = 0;
  _completionMode = "word";
  _rawContextualOptions = [];

  @api
  get value() {
    return this.internalValue;
  }

  set value(val) {
    this.internalValue = val;
  }

  renderedCallback() {
    const textarea = this.template.querySelector("textarea");
    if (textarea && textarea.value !== this.internalValue) {
      textarea.value = this.internalValue;
    }
    if (this.showAutocomplete) {
      const dropdown = this.template.querySelector(".autocomplete-dropdown");
      const selectedEl = dropdown?.querySelector(
        ".autocomplete-option.selected"
      );
      if (selectedEl) {
        selectedEl.scrollIntoView({ block: "nearest" });
      }
    }
  }

  // ==================== FILTERED OPTIONS ====================

  get filteredOptions() {
    let raw;
    if (this._completionMode === "word") {
      raw = this._getWordFilteredOptions();
    } else {
      raw = this._rawContextualOptions || [];
    }
    return raw.map((r, i) => ({
      ...r,
      isSelected: i === this.selectedIndex,
      className:
        i === this.selectedIndex
          ? "autocomplete-option selected"
          : "autocomplete-option"
    }));
  }

  _getWordFilteredOptions() {
    if (!this.currentWord || this.currentWord.length < 2) return [];

    const searchTerm = this.currentWord.toLowerCase();
    const results = [];
    const seen = new Set();

    // CML keywords
    for (const kw of ALL_CML_KEYWORDS) {
      if (kw.includes(searchTerm) && !seen.has(kw)) {
        seen.add(kw);
        results.push(this._makeOption(kw, "Keyword", "#0000FF", "kw"));
      }
    }

    // Attributes from context map
    if (this.contextMap?.attributes) {
      for (const attr of this.contextMap.attributes) {
        if (
          attr.name.toLowerCase().includes(searchTerm) &&
          !seen.has(attr.name)
        ) {
          seen.add(attr.name);
          results.push(
            this._makeOption(attr.name, "Attribute", "#0176d3", "attr")
          );
        }
      }
    }

    // Direct relations from context map
    if (this.contextMap?.relations) {
      for (const relName of Object.keys(this.contextMap.relations)) {
        const rel = this.contextMap.relations[relName];
        if (relName.toLowerCase().includes(searchTerm) && !seen.has(relName)) {
          seen.add(relName);
          if (rel.isClassificationRelation) {
            // Classification relation: show with special label
            results.push(
              this._makeOption(
                relName,
                `${rel.typeName} (polymorphic)`,
                "#9333EA",
                "class-rel"
              )
            );
          } else {
            results.push(
              this._makeOption(relName, "Relation", "#0176d3", "rel")
            );
          }
        }
        // NOTE: Type names are NOT suggested in word completion.
        // They only appear in bracket completion (after typing relation[).
        // Word completion shows RELATION NAMES only.
      }
    }

    // Fallback to attributeDefinitions (skip groups/products handled by contextMap)
    if (this.attributeDefinitions) {
      for (const attr of this.attributeDefinitions) {
        const value = attr.value || String(attr);
        const displayName = attr.displayName || String(attr);
        const actualName = attr.actualName || value;
        const type = attr.type || "Attribute";

        if (
          this.contextMap &&
          (type === "ProductComponentGroup" ||
            type === "Product" ||
            (value && value.startsWith("Product2_")))
        ) {
          continue;
        }

        if (
          (value.toLowerCase().includes(searchTerm) ||
            displayName.toLowerCase().includes(searchTerm)) &&
          !seen.has(actualName)
        ) {
          seen.add(actualName);
          results.push(
            this._makeOption(actualName, type, attr.color || "#080707", "attr")
          );
        }
      }
    }

    return results;
  }

  _makeOption(name, type, color, badge) {
    return {
      value: name,
      displayName: name,
      actualName: name,
      type,
      color,
      badge,
      badgeClass: `ac-badge ${badge}`,
      style: `color: ${color};`
    };
  }

  get autocompleteStyle() {
    return `top: ${this.autocompletePosition.top}; left: ${this.autocompletePosition.left};`;
  }

  get rootClass() {
    let cls = "code-editor-container";
    if (this.compact) cls += " code-editor-container_compact";
    if (this.validate && this.validationError) cls += " code-editor-container_error";
    return cls;
  }

  get hasValidationError() {
    return this.validate && !!this.validationError;
  }

  get textareaPlaceholder() {
    return this.editorPlaceholder || "Enter code...";
  }

  // ==================== INPUT HANDLING ====================

  handleInput(event) {
    this.internalValue = event.target.value;
    this.cursorPosition = event.target.selectionStart;

    if (this.validate) {
      this.validationError = validateValueSyntax(this.internalValue) || "";
    }

    this.dispatchEvent(
      new CustomEvent("change", {
        detail: { value: this.value }
      })
    );

    this.checkAutocomplete(event.target);
  }

  handleKeyDown(event) {
    if (this.showAutocomplete && this.filteredOptions.length > 0) {
      if (event.key === "ArrowDown") {
        event.preventDefault();
        this.selectedIndex =
          (this.selectedIndex + 1) % this.filteredOptions.length;
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        this.selectedIndex =
          this.selectedIndex === 0
            ? this.filteredOptions.length - 1
            : this.selectedIndex - 1;
      } else if (event.key === "Enter" || event.key === "Tab") {
        event.preventDefault();
        this.insertAutocomplete();
      } else if (event.key === "Escape") {
        this.hideAutocomplete();
      }
    }
  }

  // ==================== AUTOCOMPLETE DETECTION ====================
  // CML chain syntax: groupRef.relationName[TypeName].subGroupRef.subRelation[SubType].attribute
  // The autocomplete walks the context map following the chain the user has typed.

  checkAutocomplete(textarea) {
    const text = textarea.value;
    const cursorPos = textarea.selectionStart;
    const beforeCursor = text.substring(0, cursorPos);

    // === Priority 0: Rule-specific completions ===
    const ruleResult = this._resolveRuleCompletion(beforeCursor);
    if (ruleResult && ruleResult.options.length > 0) {
      this._completionMode = ruleResult.mode;
      this._rawContextualOptions = ruleResult.options;
      this.selectedIndex = 0;
      this.currentWord = ruleResult.partial;
      this.calculateAutocompletePosition(textarea);
      this.showAutocomplete = true;
      return;
    }

    // === Priority 0b: Table-context completions ===
    const tableResult = this._resolveTableCompletion(beforeCursor);
    if (tableResult && tableResult.options.length > 0) {
      this._completionMode = tableResult.mode;
      this._rawContextualOptions = tableResult.options;
      this.selectedIndex = 0;
      this.currentWord = tableResult.partial;
      this.calculateAutocompletePosition(textarea);
      this.showAutocomplete = true;
      return;
    }

    // === Priority 1: Picklist values (after ==") ===
    const picklistMatch = beforeCursor.match(/([\w]+)=="([^"]*)$/);
    if (picklistMatch) {
      const attributeName = picklistMatch[1];
      this.currentWord = picklistMatch[2];

      const domainValues = this._lookupDomain(attributeName);
      if (domainValues && domainValues.length > 0) {
        const searchTerm = this.currentWord.toLowerCase();
        this._completionMode = "picklist";
        this._rawContextualOptions = domainValues
          .filter((v) => !searchTerm || v.toLowerCase().includes(searchTerm))
          .map((v) => this._makeOption(v, "PicklistValue", "#A31515", "val"));
        if (this._rawContextualOptions.length > 0) {
          this.selectedIndex = 0;
          this.calculateAutocompletePosition(textarea);
          this.showAutocomplete = true;
          return;
        }
      }

      this.dispatchEvent(
        new CustomEvent("requestpicklist", {
          detail: { attributeName, searchTerm: this.currentWord }
        })
      );
      return;
    }

    // === Priority 1b: Attributes inside relation.count( | sum( | min( | max( ===
    const aggAttrResult = this._resolveRelationAggregateAttrCompletion(
      beforeCursor
    );
    if (aggAttrResult && aggAttrResult.options.length > 0) {
      this._completionMode = aggAttrResult.mode;
      this._rawContextualOptions = aggAttrResult.options;
      this.selectedIndex = 0;
      this.currentWord = aggAttrResult.partial;
      this.calculateAutocompletePosition(textarea);
      this.showAutocomplete = true;
      return;
    }

    // === Priority 2: Chain-based completion (dot, bracket, relation) ===
    if (this.contextMap?.relations) {
      const chainResult = this._resolveChainCompletion(beforeCursor);
      if (chainResult && chainResult.options.length > 0) {
        this._completionMode = chainResult.mode;
        this._rawContextualOptions = chainResult.options;
        this.selectedIndex = 0;
        this.currentWord = chainResult.partial;
        this.calculateAutocompletePosition(textarea);
        this.showAutocomplete = true;
        return;
      }
    }

    // === Priority 3: Legacy bracket completion (ID-based) ===
    const bracketMatch = beforeCursor.match(/\[([^\]]*?)$/);
    if (bracketMatch) {
      const beforeBracket = beforeCursor.substring(
        0,
        beforeCursor.lastIndexOf("[")
      );

      let contextMatch = beforeBracket.match(
        /(REL_ProductComponentGroup_[\w]+|REL_ProductRelatedComponent_[\w]+)\s*$/
      );
      if (contextMatch) {
        this.currentWord = bracketMatch[1];
        this.dispatchEvent(
          new CustomEvent("requestcontext", {
            detail: {
              contextValue: contextMatch[1],
              searchTerm: this.currentWord
            }
          })
        );
        return;
      }

      const displayNameMatch = beforeBracket.match(/([\w]+)\s*$/);
      if (displayNameMatch) {
        const displayName = displayNameMatch[1];
        const suggestion = (this.attributeDefinitions || []).find(
          (attr) =>
            attr.actualName === displayName &&
            (attr.type === "ProductComponentGroup" || attr.type === "Product")
        );
        if (suggestion) {
          this.currentWord = bracketMatch[1];
          this.dispatchEvent(
            new CustomEvent("requestcontext", {
              detail: {
                contextValue: suggestion.value,
                searchTerm: this.currentWord
              }
            })
          );
          return;
        }
      }

      this.hideAutocomplete();
      return;
    }

    // === Priority 4: Normal word completion ===
    this._completionMode = "word";
    this._rawContextualOptions = [];

    const wordMatch = beforeCursor.match(/[\w]+$/);
    if (wordMatch && wordMatch[0].length >= 2) {
      this.currentWord = wordMatch[0];
      const options = this.filteredOptions;
      if (options.length > 0) {
        this.selectedIndex = 0;
        this.calculateAutocompletePosition(textarea);
        this.showAutocomplete = true;
      } else {
        this.hideAutocomplete();
      }
    } else {
      this.hideAutocomplete();
    }
  }

  // ==================== CHAIN RESOLVER ====================
  // Walks the context map following the user's typed chain to determine completions.

  _resolveChainCompletion(beforeCursor) {
    // Case A0: Flat mode root-level bracket completion
    // e.g., "laptop[Lap" (no chain, just relation[type at root)
    if (this.contextMap?.relations) {
      const flatRootBracket = beforeCursor.match(
        /(?:^|[^\w.])([\w]+)\[([^\]]*?)$/
      );
      if (flatRootBracket) {
        const relationName = flatRootBracket[1];
        const partial = flatRootBracket[2];

        if (this.contextMap.relations[relationName]) {
          const rel = this.contextMap.relations[relationName];

          // Check if it's a classification relation
          if (rel.isClassificationRelation && rel.subtypes) {
            const subtypeOptions = [];

            // Add base type option
            if (
              !partial ||
              rel.typeName.toLowerCase().includes(partial.toLowerCase())
            ) {
              subtypeOptions.push(
                this._makeOption(rel.typeName, "Base Type", "#9333EA", "class")
              );
            }

            // Add all subtype options
            for (const [, subtype] of Object.entries(rel.subtypes)) {
              if (
                !partial ||
                subtype.typeName.toLowerCase().includes(partial.toLowerCase())
              ) {
                subtypeOptions.push(
                  this._makeOption(
                    subtype.typeName,
                    `Subtype of ${rel.typeName}`,
                    "#7C3AED",
                    "subtype"
                  )
                );
              }
            }

            if (subtypeOptions.length > 0) {
              return {
                mode: "bracket",
                partial,
                options: subtypeOptions
              };
            }
          } else {
            // Regular relation
            const typeName = rel.typeName;
            if (
              typeName &&
              (!partial ||
                typeName.toLowerCase().includes(partial.toLowerCase()))
            ) {
              return {
                mode: "bracket",
                partial,
                options: [this._makeOption(typeName, "Type", "#7C3AED", "type")]
              };
            }
          }
        }
      }
    }

    // Case A1: Flat mode nested bracket completion
    // e.g., "printerbundle[PrinterBundle].printer[Pri"
    if (this.contextMap?.relations) {
      const nestedFlatBracket = beforeCursor.match(
        /([\w]+\[[\w]+\](?:\.[\w]+\[[\w]+\])*)\.([\w]+)\[([^\]]*?)$/
      );
      if (nestedFlatBracket) {
        const chainStr = nestedFlatBracket[1]; // "printerbundle[PrinterBundle]"
        const relationName = nestedFlatBracket[2]; // "printer"
        const partial = nestedFlatBracket[3]; // "Pri"

        const node = this._walkChain(chainStr);
        if (node && node.relations && node.relations[relationName]) {
          const rel = node.relations[relationName];

          // Check if it's a classification relation
          if (rel.isClassificationRelation && rel.subtypes) {
            const subtypeOptions = [];

            // Add base type option
            if (
              !partial ||
              rel.typeName.toLowerCase().includes(partial.toLowerCase())
            ) {
              subtypeOptions.push(
                this._makeOption(rel.typeName, "Base Type", "#9333EA", "class")
              );
            }

            // Add all subtype options
            for (const [, subtype] of Object.entries(rel.subtypes)) {
              if (
                !partial ||
                subtype.typeName.toLowerCase().includes(partial.toLowerCase())
              ) {
                subtypeOptions.push(
                  this._makeOption(
                    subtype.typeName,
                    `Subtype of ${rel.typeName}`,
                    "#7C3AED",
                    "subtype"
                  )
                );
              }
            }

            if (subtypeOptions.length > 0) {
              return {
                mode: "bracket",
                partial,
                options: subtypeOptions
              };
            }
          } else {
            // Regular relation
            const typeName = rel.typeName;
            if (
              typeName &&
              (!partial ||
                typeName.toLowerCase().includes(partial.toLowerCase()))
            ) {
              return {
                mode: "bracket",
                partial,
                options: [this._makeOption(typeName, "Type", "#7C3AED", "type")]
              };
            }
          }
        }
      }
    }

    // Case B: Dot completion — chain ending with .partial
    // e.g., "accessoriesgroup." or "accessoriesgroup.mouse[Mouse].Wi" or "printerbundle[PrinterBundle]."
    const dotEnd = beforeCursor.match(
      /([\w]+(?:\[[\w]+\])?(?:\.[\w]+(?:\[[\w]+\])?)*)\.([\w]*)$/
    );
    if (dotEnd) {
      const chainStr = dotEnd[1];
      const partial = dotEnd[2];

      // Flat mode validation: chain must have brackets (can't suggest after bare relation name)
      // Exception: allow "relName." for body variable access (e.g., "location.caStateCount")
      if (this.contextMap?.relations && !chainStr.includes("[")) {
        const rel =
          this.contextMap.relations[chainStr] ||
          this.contextMap.relations[chainStr.toLowerCase()];
        if (rel) {
          const searchTerm = (partial || "").toLowerCase();
          const aggregateFns = ["count", "sum", "min", "max", "cardinality"];
          const aggregateOpts = aggregateFns
            .filter(
              (fn) =>
                !searchTerm ||
                fn.startsWith(searchTerm) ||
                fn.includes(searchTerm)
            )
            .map((fn) =>
              this._makeOption(
                `${fn}(`,
                "Aggregate on relation",
                "#047d56",
                "fn"
              )
            );
          const bodyVarOptions =
            rel.bodyVariables?.length > 0
              ? rel.bodyVariables
                  .filter(
                    (bv) =>
                      !searchTerm ||
                      bv.name.toLowerCase().includes(searchTerm)
                  )
                  .map((bv) =>
                    this._makeOption(
                      bv.name,
                      "Computed: " + bv.expression,
                      "#059669",
                      "bvar"
                    )
                  )
              : [];
          const targetAttrs = this._collectRelationTargetAttributes(rel);
          const attrVarOpts = targetAttrs
            .filter(
              (a) =>
                !searchTerm ||
                (a.name && a.name.toLowerCase().includes(searchTerm))
            )
            .map((a) => this._makeAttrOrVarOption(a));
          const options = [
            ...aggregateOpts,
            ...attrVarOpts,
            ...bodyVarOptions
          ];
          if (options.length > 0) {
            return { mode: "dot", partial, options };
          }
        }
        return null;
      }

      const node = this._walkChain(chainStr);
      if (!node) return null;

      const searchTerm = partial.toLowerCase();
      const options = [];

      // Show child relations (for groups/bundles)
      if (node.relations) {
        for (const [relName, rel] of Object.entries(node.relations)) {
          if (!searchTerm || relName.includes(searchTerm)) {
            const card =
              rel.minCardinality != null
                ? ` [${rel.minCardinality}..${rel.maxCardinality}]`
                : "";
            // Suggest ONLY the relation name, user will type brackets separately
            options.push(
              this._makeOption(relName, rel.typeName + card, "#7C3AED", "rel")
            );
          }
        }
      }

      // Show SalesTransactionItem fields (available on every product/bundle)
      for (const field of SALES_TRANSACTION_FIELDS) {
        if (!searchTerm || field.name.toLowerCase().includes(searchTerm)) {
          options.push(this._makeOption(field.name, "Field", "#2E844A", "fld"));
        }
      }

      // Show attributes from the current node
      if (node.attributes) {
        for (const attr of node.attributes) {
          if (!searchTerm || attr.name.toLowerCase().includes(searchTerm)) {
            options.push(
              this._makeOption(attr.name, "Attribute", "#0176d3", "attr")
            );
          }
        }
      }

      // Show body variables from the relation at the end of the chain
      if (node.bodyVariables) {
        for (const bv of node.bodyVariables) {
          if (!searchTerm || bv.name.toLowerCase().includes(searchTerm)) {
            options.push(
              this._makeOption(
                bv.name,
                "Computed: " + bv.expression,
                "#059669",
                "bvar"
              )
            );
          }
        }
      }
      // Also check parent node's relations for body variables
      if (node.relations) {
        const lastSeg = chainStr.match(/([\w]+)(?:\[[\w]+\])?$/);
        if (lastSeg) {
          const lastRelName = lastSeg[1].toLowerCase();
          for (const [relName, rel] of Object.entries(node.relations)) {
            if (relName === lastRelName && rel.bodyVariables) {
              for (const bv of rel.bodyVariables) {
                if (!searchTerm || bv.name.toLowerCase().includes(searchTerm)) {
                  if (!options.find((o) => o.label === bv.name)) {
                    options.push(
                      this._makeOption(
                        bv.name,
                        "Computed: " + bv.expression,
                        "#059669",
                        "bvar"
                      )
                    );
                  }
                }
              }
            }
          }
        }
      }

      // Also show root-level attributes (includes variables)
      if (this.contextMap?.attributes) {
        for (const attr of this.contextMap.attributes) {
          if (!searchTerm || attr.name.toLowerCase().includes(searchTerm)) {
            // Avoid duplicates
            if (!options.find((o) => o.label === attr.name)) {
              options.push(
                this._makeOption(attr.name, "Attribute", "#0176d3", "attr")
              );
            }
          }
        }
      }

      if (options.length > 0) {
        return { mode: "dot", partial, options };
      }
    }

    return null;
  }

  /**
   * Suggest child attributes when the cursor is inside the first argument of
   * relation.count( | sum( | min( | max( … ), e.g. fesbageneratorset.count(Vol|
   */
  _resolveRelationAggregateAttrCompletion(beforeCursor) {
    if (!this.contextMap?.relations) return null;

    const re = /([\w]+)\.(count|sum|min|max|cardinality)\s*\(/gi;
    let m;
    let relName = null;
    let contentStart = -1;
    while ((m = re.exec(beforeCursor)) !== null) {
      relName = m[1];
      contentStart = m.index + m[0].length;
    }
    if (contentStart === -1 || !relName) return null;

    const afterOpen = beforeCursor.substring(contentStart);
    let depth = 1;
    let inQuote = false;
    let escaped = false;
    for (let i = 0; i < afterOpen.length; i++) {
      const c = afterOpen[i];
      if (escaped) {
        escaped = false;
        continue;
      }
      if (c === "\\") {
        escaped = true;
        continue;
      }
      if (c === '"') {
        inQuote = !inQuote;
        continue;
      }
      if (inQuote) continue;
      if (c === "(") depth++;
      else if (c === ")") {
        depth--;
        if (depth === 0) return null;
      }
    }

    if (/==/.test(afterOpen)) return null;

    const partialMatch = afterOpen.match(/([\w]*)$/);
    if (!partialMatch) return null;
    const partial = partialMatch[1];

    const relNode =
      this.contextMap.relations[relName] ||
      this.contextMap.relations[relName.toLowerCase()];
    const targetAttrs = this._collectRelationTargetAttributes(relNode);
    if (!targetAttrs.length) return null;

    const search = partial.toLowerCase();
    const opts = targetAttrs
      .filter(
        (a) => !search || (a.name && a.name.toLowerCase().includes(search))
      )
      .map((a) => this._makeAttrOrVarOption(a, true));
    if (opts.length === 0) return null;
    return { mode: "agg-attr", partial, options: opts };
  }

  /** Attributes on a relation's target type (includes classification subtypes). */
  _collectRelationTargetAttributes(relNode) {
    if (!relNode) return [];
    const byName = new Map();
    const add = (attrs) => {
      if (!attrs) return;
      for (const a of attrs) {
        if (!a?.name) continue;
        const prev = byName.get(a.name);
        if (!prev) {
          byName.set(a.name, { ...a });
        } else if (a.isVariable && !prev.isVariable) {
          byName.set(a.name, { ...prev, isVariable: true });
        }
      }
    };
    add(relNode.attributes);
    if (relNode.subtypes) {
      for (const st of Object.values(relNode.subtypes)) {
        add(st.attributes);
      }
    }
    return [...byName.values()];
  }

  /** Autocomplete row for a bundle/product attribute or user variable. */
  _makeAttrOrVarOption(a, inAggregate = false) {
    const isVar = !!a.isVariable;
    const label = inAggregate
      ? isVar
        ? "Variable (in aggregate)"
        : "Attribute (in aggregate)"
      : isVar
        ? "Variable"
        : "Attribute";
    return this._makeOption(
      a.name,
      label,
      isVar ? "#7e3af2" : "#0176d3",
      isVar ? "var" : "attr"
    );
  }

  // Walk a chain string through the context map, returning the resolved node.
  // Examples:
  //   "mouse[Mouse]"                                → relation node (Mouse)
  //   "printerbundle[PrinterBundle].printer[Printer]" → nested relation node (Printer)
  _walkChain(chain) {
    if (!this.contextMap?.relations) return null;

    // Parse chain into segments: [{name, type?}, ...]
    const segments = [];
    const re = /([\w]+)(?:\[([\w]+)\])?/g;
    let m;
    while ((m = re.exec(chain)) !== null) {
      segments.push({ name: m[1], type: m[2] || null });
    }
    if (segments.length === 0) return null;

    if (this.contextMap.relations) {
      // First segment is a direct relation
      let currentNode = this.contextMap.relations[segments[0].name];
      if (!currentNode) return null;

      // Handle classification relations with type specifiers
      if (
        segments[0].type &&
        currentNode.isClassificationRelation &&
        currentNode.subtypes
      ) {
        const typeName = segments[0].type;
        // Check if type matches a subtype
        const subtypeKey = typeName.toLowerCase();
        if (currentNode.subtypes[subtypeKey]) {
          // Return a merged node with subtype-specific attributes
          currentNode = {
            ...currentNode,
            typeName: currentNode.subtypes[subtypeKey].typeName,
            attributes:
              currentNode.subtypes[subtypeKey].attributes ||
              currentNode.attributes ||
              []
          };
        }
        // If type matches base type, keep the base node with its attributes
      }

      // Walk remaining segments (nested bundles)
      for (let i = 1; i < segments.length; i++) {
        const seg = segments[i];

        if (currentNode.relations) {
          // We're in a bundle → next segment is a nested relation
          const rel = currentNode.relations[seg.name];
          if (!rel) return null;

          // Handle classification relations in nested context
          if (seg.type && rel.isClassificationRelation && rel.subtypes) {
            const typeName = seg.type;
            const subtypeKey = typeName.toLowerCase();
            if (rel.subtypes[subtypeKey]) {
              currentNode = {
                ...rel,
                typeName: rel.subtypes[subtypeKey].typeName,
                attributes:
                  rel.subtypes[subtypeKey].attributes || rel.attributes || []
              };
            } else {
              currentNode = rel;
            }
          } else {
            currentNode = rel;
          }
        } else {
          return null;
        }
      }

      return currentNode;
    }

    return null;
  }

  // ==================== RULE INTELLISENSE ====================
  // Detects context inside rule(...) and provides appropriate completions.
  //
  // Positions detected:
  //   rule(cond, "           → HIDE, DISABLE, SHOW
  //   rule(cond, "HIDE", "   → attribute, relation
  //   rule(cond, "HIDE", "attribute", "  → attribute names from contextMap
  //   rule(cond, "HIDE", "attribute", "Attr", "value", [  or ["  → domain values
  //   rule(cond, "HIDE", "relation", "  → relation names from contextMap
  //   rule(cond, "HIDE", "relation", "rel", "type", "  → type names from contextMap

  _resolveRuleCompletion(beforeCursor) {
    // Must be inside a rule( context
    const ruleStart = beforeCursor.lastIndexOf("rule(");
    if (ruleStart === -1) return null;
    const afterRuleParen = beforeCursor.substring(ruleStart + 5); // skip "rule("

    // Skip the condition part (first arg before the first top-level comma).
    // The condition can contain quoted strings like Color == "Red", so we must
    // find the comma that separates the condition from the action.
    const actionStart = this._findFirstTopLevelComma(afterRuleParen);
    if (actionStart === -1) return null; // still typing condition, no completions
    const afterCondition = afterRuleParen
      .substring(actionStart + 1)
      .trimStart();

    // Check for array context: "value", ["partial
    const arrayQuoteMatch = afterCondition.match(
      /\[\s*(?:"[^"]*"\s*,\s*)*"([^"]*)$/
    );
    if (arrayQuoteMatch) {
      return this._ruleArrayValueCompletion(afterCondition, arrayQuoteMatch[1]);
    }

    // Check if we're inside a quoted string: ..."partial
    const trailingQuoteMatch = afterCondition.match(/"([^"]*)$/);
    if (!trailingQuoteMatch) return null;

    const partial = trailingQuoteMatch[1];
    // Extract complete quoted action args before the current partial
    const beforePartial = afterCondition.substring(
      0,
      afterCondition.length - trailingQuoteMatch[0].length
    );
    const actionArgs = this._extractQuotedArgs(beforePartial);

    // actionArgs[0] = action: "HIDE"
    // actionArgs[1] = scope: "attribute" or "relation"
    // actionArgs[2] = target name
    // actionArgs[3] = classification: "value" or "type"
    // Current partial is the NEXT arg
    const argPosition = actionArgs.length;

    if (argPosition === 0) {
      return this._ruleActionOptions(partial);
    }
    if (argPosition === 1) {
      return this._ruleScopeOptions(partial);
    }

    const action = actionArgs[0]?.toUpperCase();
    const STANDARD_ACTIONS = new Set(["HIDE", "DISABLE", "SHOW", "RECOMMEND"]);
    if (action && !STANDARD_ACTIONS.has(action)) {
      return null; // Custom actions: no structured completions
    }

    const scope = actionArgs[1]?.toLowerCase();
    if (argPosition === 2) {
      if (scope === "attribute") return this._ruleAttributeNameOptions(partial);
      if (scope === "relation") return this._ruleRelationNameOptions(partial);
      if (scope === "type") return this._ruleAllTypeNameOptions(partial);
    }
    if (argPosition === 3) {
      if (scope === "attribute")
        return this._makeRuleOptions(
          [
            { v: "value", t: "Key" },
            { v: "message", t: "Key" }
          ],
          partial,
          "rule-key"
        );
      if (scope === "relation")
        return this._makeRuleOptions(
          [
            { v: "type", t: "Key" },
            { v: "message", t: "Key" }
          ],
          partial,
          "rule-key"
        );
    }
    if (argPosition === 4 && scope === "relation") {
      return this._ruleTypeNameOptions(actionArgs[2], partial);
    }

    return null;
  }

  _findFirstTopLevelComma(text) {
    let depth = 0;
    let inQuote = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (ch === '"' && (i === 0 || text[i - 1] !== "\\")) {
        inQuote = !inQuote;
        continue;
      }
      if (inQuote) continue;
      if (ch === "(" || ch === "[") depth++;
      else if (ch === ")" || ch === "]") depth--;
      if (ch === "," && depth === 0) return i;
    }
    return -1;
  }

  _extractQuotedArgs(text) {
    const args = [];
    const re = /"([^"]*)"/g;
    let m;
    while ((m = re.exec(text)) !== null) {
      args.push(m[1]);
    }
    return args;
  }

  _ruleActionOptions(partial) {
    const actions = RULE_ACTIONS.map((a) => ({ v: a.value, t: "Action" }));
    return this._makeRuleOptions(actions, partial, "rule-action");
  }

  _ruleScopeOptions(partial) {
    const scopes = [{ v: "attribute", t: "Scope" }];
    if (this._hasChildProductsForRule()) {
      scopes.push({ v: "relation", t: "Scope" });
    }
    scopes.push({ v: "type", t: "Scope" });
    return this._makeRuleOptions(scopes, partial, "rule-scope");
  }

  _hasChildProductsForRule() {
    return (
      this.contextMap?.relations &&
      Object.keys(this.contextMap.relations).length > 0
    );
  }

  _ruleAttributeNameOptions(partial) {
    // Root product's own attributes only (matches core builder pcmVariables behavior)
    const items = [];
    if (this.contextMap?.attributes) {
      for (const attr of this.contextMap.attributes) {
        items.push({ v: attr.name, t: "Attribute" });
      }
    }
    return this._makeRuleOptions(items, partial, "rule-attr");
  }

  _ruleRelationNameOptions(partial) {
    const items = [];
    if (this.contextMap?.relations) {
      for (const [relName, rel] of Object.entries(this.contextMap.relations)) {
        if (!items.find((i) => i.v === relName)) {
          items.push({ v: relName, t: rel.typeName });
        }
      }
    }
    return this._makeRuleOptions(items, partial, "rule-rel");
  }

  _ruleTypeNameOptions(relName, partial) {
    const items = [];
    if (this.contextMap?.relations) {
      for (const [rName, rel] of Object.entries(this.contextMap.relations)) {
        if (rName === relName && !items.find((i) => i.v === rel.typeName)) {
          items.push({ v: rel.typeName, t: "Type" });
        }
      }
    }
    return this._makeRuleOptions(items, partial, "rule-type");
  }

  _ruleAllTypeNameOptions(partial) {
    const items = [];
    const seen = new Set();
    if (this.contextMap?.relations) {
      for (const rel of Object.values(this.contextMap.relations)) {
        if (rel.typeName && !seen.has(rel.typeName)) {
          seen.add(rel.typeName);
          items.push({ v: rel.typeName, t: "Type" });
        }
      }
    }
    return this._makeRuleOptions(items, partial, "rule-type");
  }

  _ruleArrayValueCompletion(afterCondition, partial) {
    // afterCondition is already past the condition comma
    // Extract action args: ["HIDE", "attribute", "AttrName", "value", ...]
    const actionArgs = this._extractQuotedArgs(afterCondition);
    const scope = actionArgs[1]?.toLowerCase();
    if (scope !== "attribute") return null;
    const attrName = actionArgs[2];
    if (!attrName) return null;

    const items = [];
    const domainValues = this._lookupDomain(attrName);
    if (domainValues) {
      // Filter out already-selected values in the array
      const existingInArray = this._extractExistingArrayValues(afterCondition);
      const existing = new Set(existingInArray);
      for (const val of domainValues) {
        if (!existing.has(val)) {
          items.push({ v: val, t: "Value" });
        }
      }
    }
    return this._makeRuleOptions(items, partial, "rule-val");
  }

  _extractExistingArrayValues(text) {
    // Find the last [ and extract quoted values from it
    const lastBracket = text.lastIndexOf("[");
    if (lastBracket === -1) return [];
    const inside = text.substring(lastBracket + 1);
    const vals = [];
    const re = /"([^"]*)"/g;
    let m;
    while ((m = re.exec(inside)) !== null) {
      vals.push(m[1]);
    }
    return vals;
  }

  _makeRuleOptions(items, partial, mode) {
    const searchTerm = partial.toLowerCase();
    const options = items
      .filter(
        (item) => !searchTerm || item.v.toLowerCase().includes(searchTerm)
      )
      .map((item) => this._makeOption(item.v, item.t, "#514f4d", "rule"));
    if (options.length === 0) return null;
    return { mode, partial, options };
  }

  // ==================== DOMAIN LOOKUP ====================

  _lookupDomain(attrName) {
    if (!this.contextMap) return null;
    const attr = (this.contextMap.attributes || []).find(
      (a) => a.name === attrName
    );
    if (attr?.domain?.length) return attr.domain;

    if (this.contextMap.relations) {
      for (const rel of Object.values(this.contextMap.relations)) {
        const nested = this._findAttributeDomainOnNode(rel, attrName);
        if (nested?.length) return nested;
      }
    }
    return null;
  }

  _findAttributeDomainOnNode(node, attrName) {
    if (!node) return null;
    if (node.attributes?.length) {
      const hit = node.attributes.find((a) => a.name === attrName);
      if (hit?.domain?.length) return hit.domain;
    }
    if (node.subtypes) {
      for (const st of Object.values(node.subtypes)) {
        const d = this._findAttributeDomainOnNode(st, attrName);
        if (d?.length) return d;
      }
    }
    return null;
  }

  // ==================== INSERTION ====================

  calculateAutocompletePosition(textarea) {
    const textBeforeCursor = textarea.value.substring(
      0,
      textarea.selectionStart
    );
    const lines = textBeforeCursor.split("\n");
    const currentLine = lines.length;
    const currentColumn = lines[lines.length - 1].length;

    const lineHeight = this.compact ? 22 : 24;
    const charWidth = this.compact ? 7.5 : 8;
    this.autocompletePosition = {
      top: currentLine * lineHeight + "px",
      left: Math.min(currentColumn * charWidth, 200) + "px"
    };
  }

  insertAutocomplete() {
    if (this.filteredOptions.length === 0) return;

    const selectedOption = this.filteredOptions[this.selectedIndex];
    const textarea = this.template.querySelector("textarea");
    const text = textarea.value;
    const cursorPos = textarea.selectionStart;
    const beforeCursor = text.substring(0, cursorPos);

    let wordStart,
      insertValue,
      suffix = "";

    if (this._completionMode === "picklist") {
      const picklistMatch2 = beforeCursor.match(/([\w]+)=="([^"]*)$/);
      wordStart = picklistMatch2
        ? cursorPos - picklistMatch2[2].length
        : cursorPos;
      insertValue = selectedOption.actualName || selectedOption.value;
      suffix = '"';
    } else if (this._completionMode?.startsWith("rule-")) {
      // Rule intellisense — always inside a quoted string: ..."partial → replace partial and close quote
      const ruleQuoteMatch = beforeCursor.match(/"([^"]*)$/);
      if (ruleQuoteMatch) {
        wordStart = cursorPos - ruleQuoteMatch[1].length;
        insertValue = selectedOption.actualName || selectedOption.value;
        suffix = '"';
      }
    } else if (this._completionMode === "bracket") {
      const wordMatch = beforeCursor.match(/[\w]*$/);
      wordStart = wordMatch ? cursorPos - wordMatch[0].length : cursorPos;
      insertValue = selectedOption.actualName || selectedOption.value;
      // Only add ] suffix if we're not inside a quoted string
      const insideQuote = (beforeCursor.match(/"/g) || []).length % 2 === 1;
      suffix = insideQuote ? "" : "]";
    } else if (
      this._completionMode === "relation" ||
      this._completionMode === "dot" ||
      this._completionMode === "agg-attr"
    ) {
      const wordMatch = beforeCursor.match(/[\w]*$/);
      wordStart = wordMatch ? cursorPos - wordMatch[0].length : cursorPos;
      insertValue = selectedOption.actualName || selectedOption.value;
    } else if (
      this._completionMode === "table-col" ||
      this._completionMode === "table-cell"
    ) {
      // Replace the partial text being typed (handles dotted paths too)
      const partialMatch = beforeCursor.match(/[\w."]*$/);
      wordStart = partialMatch ? cursorPos - partialMatch[0].length : cursorPos;
      insertValue = selectedOption.actualName || selectedOption.value;
    } else {
      const wordMatch = beforeCursor.match(/[\w]+$/);
      wordStart = wordMatch ? cursorPos - wordMatch[0].length : cursorPos;
      insertValue = selectedOption.actualName || selectedOption.value;
    }

    const newText =
      text.substring(0, wordStart) +
      insertValue +
      suffix +
      text.substring(cursorPos);
    this.internalValue = newText;

    if (
      selectedOption.type === "ProductComponentGroup" ||
      selectedOption.type === "Product" ||
      selectedOption.type === "Group" ||
      (selectedOption.value &&
        selectedOption.value.startsWith &&
        selectedOption.value.startsWith("Product2_"))
    ) {
      this.dispatchEvent(
        new CustomEvent("idmapping", {
          detail: {
            displayName: insertValue,
            actualValue: selectedOption.value,
            type: selectedOption.type
          }
        })
      );
    }

    this.dispatchEvent(
      new CustomEvent("change", {
        detail: { value: this.value }
      })
    );

    this.hideAutocomplete();

    const newCursorPos = wordStart + insertValue.length + suffix.length;
    // eslint-disable-next-line @lwc/lwc/no-async-operation
    setTimeout(() => {
      textarea.value = this.value;
      textarea.selectionStart = textarea.selectionEnd = newCursorPos;
      textarea.focus();
    }, 0);
  }

  handleOptionClick(event) {
    event.preventDefault();
    event.stopPropagation();
    this.selectedIndex = parseInt(event.currentTarget.dataset.index, 10);
    this.insertAutocomplete();
  }

  handleOptionMouseDown(event) {
    event.preventDefault();
  }

  @api
  showContextualSuggestions(suggestions) {
    this._completionMode = "bracket";
    this._rawContextualOptions = (suggestions || []).map((attr) => {
      const type = attr.type || "Product";
      const badge = type === "PicklistValue" ? "val" : "prod";
      return this._makeOption(
        attr.actualName || attr.displayName || attr.value || String(attr),
        type,
        attr.color || "#b95d08",
        badge
      );
    });

    if (this._rawContextualOptions.length > 0) {
      this.selectedIndex = 0;
      const textarea = this.template.querySelector("textarea");
      if (textarea) {
        this.calculateAutocompletePosition(textarea);
      }
      this.showAutocomplete = true;
    }
  }

  hideAutocomplete() {
    this.showAutocomplete = false;
    this.currentWord = "";
    this.selectedIndex = 0;
    this._completionMode = "word";
    this._rawContextualOptions = [];
  }

  // ==================== TABLE COMPLETION ====================

  _resolveTableCompletion(beforeCursor) {
    // Check if cursor is inside table(...) or untable(...)
    const tableStart = Math.max(
      beforeCursor.lastIndexOf("table("),
      beforeCursor.lastIndexOf("untable(")
    );
    if (tableStart === -1) return null;

    const keyword = beforeCursor.substring(tableStart).startsWith("untable(")
      ? "untable("
      : "table(";
    const afterTableParen = beforeCursor.substring(tableStart + keyword.length);

    // Check we haven't left the table() context (unmatched close paren)
    let depth = 1;
    for (let i = 0; i < afterTableParen.length; i++) {
      if (afterTableParen[i] === "(") depth++;
      else if (afterTableParen[i] === ")") {
        depth--;
        if (depth === 0) return null; // Outside table()
      }
    }

    // Determine if we're in column position (before first {) or row position (inside {...})
    const firstBrace = afterTableParen.indexOf("{");
    const isInColumnPosition = firstBrace === -1;

    if (isInColumnPosition) {
      // Column position: suggest attributes and port references
      return this._getTableColumnSuggestions(afterTableParen);
    }

    // Row cell position: inside { ... }
    const lastOpenBrace = afterTableParen.lastIndexOf("{");
    const lastCloseBrace = afterTableParen.lastIndexOf("}");
    if (lastOpenBrace > lastCloseBrace) {
      // Inside a row { ... }
      const cellContent = afterTableParen.substring(lastOpenBrace + 1);
      // Count commas to determine column index
      let commaCount = 0;
      let inQuote = false;
      for (let i = 0; i < cellContent.length; i++) {
        if (cellContent[i] === '"') inQuote = !inQuote;
        else if (!inQuote && cellContent[i] === ",") commaCount++;
      }

      // Get the partial text being typed (after last comma or start of cell)
      const lastComma = cellContent.lastIndexOf(",");
      const partial = (
        lastComma === -1 ? cellContent : cellContent.substring(lastComma + 1)
      ).trim();

      // Determine column index in the columns part
      const columnsPart = afterTableParen.substring(0, firstBrace);
      const colNames = columnsPart
        .split(",")
        .map((c) => c.trim())
        .filter(Boolean);
      const colIndex = commaCount;

      if (colIndex < colNames.length) {
        const colName = colNames[colIndex];
        // Extract just the attribute name (handle port.attr)
        const dotIdx = colName.lastIndexOf(".");
        const attrName =
          dotIdx !== -1 ? colName.substring(dotIdx + 1) : colName;

        const domainValues = this._lookupDomain(attrName);
        if (domainValues && domainValues.length > 0) {
          const searchTerm = partial.replace(/^"/, "").toLowerCase();
          const options = domainValues
            .filter((v) => !searchTerm || v.toLowerCase().includes(searchTerm))
            .map((v) =>
              this._makeOption(`"${v}"`, `${attrName} value`, "#A31515", "val")
            );
          if (options.length > 0) {
            return { mode: "table-cell", partial, options };
          }
        }
      }
      return null;
    }

    return null;
  }

  _getTableColumnSuggestions(afterTableParen) {
    // Get partial text (current word being typed)
    const lastComma = afterTableParen.lastIndexOf(",");
    const partial = (
      lastComma === -1
        ? afterTableParen
        : afterTableParen.substring(lastComma + 1)
    ).trim();
    const searchTerm = partial.toLowerCase();

    const options = [];
    const seen = new Set();

    // Root attributes
    if (this.contextMap?.attributes) {
      for (const attr of this.contextMap.attributes) {
        if (
          (!searchTerm || attr.name.toLowerCase().includes(searchTerm)) &&
          !seen.has(attr.name)
        ) {
          seen.add(attr.name);
          options.push(
            this._makeOption(attr.name, "Attribute", "#0176d3", "attr")
          );
        }
      }
    }

    // Port attribute references (relation.attr)
    if (this.contextMap?.relations) {
      for (const relName of Object.keys(this.contextMap.relations)) {
        const rel = this.contextMap.relations[relName];
        if (rel.attributes) {
          for (const attr of rel.attributes) {
            const fullRef = `${relName}.${attr.name}`;
            if (
              (!searchTerm || fullRef.toLowerCase().includes(searchTerm)) &&
              !seen.has(fullRef)
            ) {
              seen.add(fullRef);
              options.push(
                this._makeOption(
                  fullRef,
                  `${rel.typeName} attr`,
                  "#7C3AED",
                  "port"
                )
              );
            }
          }
        }
      }
    }

    if (options.length > 0) {
      return { mode: "table-col", partial, options };
    }
    return null;
  }

  handleBlur() {
    if (this.validate) {
      this.validationError = validateValueSyntax(this.internalValue) || "";
    }
    this.dispatchEvent(
      new CustomEvent("cmlblur", { bubbles: true, composed: true })
    );
    // eslint-disable-next-line @lwc/lwc/no-async-operation
    setTimeout(() => {
      this.hideAutocomplete();
    }, 300);
  }
}
