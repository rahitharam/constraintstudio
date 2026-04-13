import { LightningElement, track } from "lwc";
import getDeployedCML from "@salesforce/apex/ConstraintStudioController.getDeployedCML";
import previewCMLModel from "@salesforce/apex/ConstraintStudioController.previewCMLModel";

// ── Color palette ──
const COLORS = {
  product: { bg: "#6366f1", light: "#e0e7ff", text: "#3730a3", gradient: ["#6366f1", "#818cf8"] },
  classification: { bg: "#059669", light: "#d1fae5", text: "#065f46", gradient: ["#059669", "#34d399"] },
  global: { bg: "#64748b", light: "#f1f5f9", text: "#334155", gradient: ["#64748b", "#94a3b8"] },
  constraint: { bg: "#6366f1", light: "#e0e7ff", accent: "#818cf8" },
  variable: { bg: "#f59e0b", light: "#fef3c7", accent: "#fbbf24" },
  annotation: { bg: "#10b981", light: "#d1fae5", accent: "#34d399" },
  relAnnotation: { bg: "#8b5cf6", light: "#ede9fe", accent: "#a78bfa" },
  rel_variable: { bg: "#ec4899", light: "#fce7f3", accent: "#f472b6" },
  extern_variable: { bg: "#f97316", light: "#fff7ed", accent: "#fb923c" },
  global_constant: { bg: "#64748b", light: "#f1f5f9", accent: "#94a3b8" },
  relation: { stroke: "#94a3b8", required: "#6366f1", optional: "#d1d5db" }
};

const RULE_CATEGORIES = [
  { key: "constraint", label: "Constraint", color: "#6366f1" },
  { key: "require", label: "Require", color: "#10b981" },
  { key: "exclude", label: "Exclude", color: "#ef4444" },
  { key: "preference", label: "Preference", color: "#8b5cf6" },
  { key: "setdefault", label: "SetDefault", color: "#f59e0b" },
  { key: "message", label: "Message", color: "#06b6d4" },
  { key: "table", label: "Table", color: "#ec4899" }
];

export default class CmlVisualizer extends LightningElement {
  @track isLoading = true;
  @track _activeView = "constellation";
  @track _dataSource = "preview";
  @track _error = null;
  @track _isExpanded = false;

  // Data
  @track _deployedCml = "";
  @track _isDeployedActive = false;
  @track _lastModified = null;
  @track _previewModel = null;
  @track _parsedModel = null;

  // Filters — empty Set means "show all" (no filter active)
  @track _activeFilters = [];
  @track _kindFilter = "all";
  @track _showAllNodes = false;

  // Set of node IDs that participate in at least one rule edge
  _ruleConnectedNodeIds = new Set();

  // Graph state
  _nodes = [];
  _edges = [];
  _simRunning = false;
  _animFrame = null;
  _dragNode = null;
  _dragOffset = { x: 0, y: 0 };
  _pan = { x: 0, y: 0 };
  _zoom = 1;
  _selectedNode = null;
  _svgEl = null;
  _containerWidth = 1000;
  _containerHeight = 640;

  connectedCallback() {
    this.loadData();
    this._boundEscHandler = (e) => {
      if (e.key === "Escape" && this._isExpanded) {
        this._isExpanded = false;
        this._stopSimulation();
        // eslint-disable-next-line @lwc/lwc/no-async-operation
        setTimeout(() => this._renderConstellation(), 100);
      }
    };
    // eslint-disable-next-line @lwc/lwc/no-document-query
    document.addEventListener("keydown", this._boundEscHandler);
  }

  disconnectedCallback() {
    this._stopSimulation();
    if (this._boundEscHandler) {
      // eslint-disable-next-line @lwc/lwc/no-document-query
      document.removeEventListener("keydown", this._boundEscHandler);
    }
  }

  // ── Getters ──

  get isConstellationView() {
    return this._activeView === "constellation";
  }
  get isMatrixView() {
    return this._activeView === "matrix";
  }
  get isBlueprintView() {
    return this._activeView === "blueprint";
  }

  get constellationTabClass() {
    return "viz-tab" + (this._activeView === "constellation" ? " viz-tab--active" : "");
  }
  get matrixTabClass() {
    return "viz-tab" + (this._activeView === "matrix" ? " viz-tab--active" : "");
  }
  get blueprintTabClass() {
    return "viz-tab" + (this._activeView === "blueprint" ? " viz-tab--active" : "");
  }

  get isDeployedSource() {
    return this._dataSource === "deployed";
  }
  get isPreviewSource() {
    return this._dataSource === "preview";
  }

  get sourceLabel() {
    return this._dataSource === "deployed" ? "Deployed" : "Live Preview";
  }

  get sourceIndicatorClass() {
    return "source-dot" + (this._dataSource === "deployed" ? " source-dot--deployed" : " source-dot--preview");
  }

  get rootClass() {
    return "visualizer-root" + (this._isExpanded ? " visualizer-root--expanded" : "");
  }

  get expandIconName() {
    return this._isExpanded ? "utility:contract" : "utility:expand";
  }

  get expandTitle() {
    return this._isExpanded ? "Exit fullscreen" : "Expand fullscreen";
  }

  get hasData() {
    return this._parsedModel && this._parsedModel.types && this._parsedModel.types.length > 0;
  }

  get hasError() {
    return this._error !== null;
  }

  get isEmpty() {
    return !this.isLoading && !this.hasError && !this.hasData;
  }

  get hasActiveFilter() {
    return this._activeFilters.length > 0 || this._kindFilter !== "all" || this._showAllNodes;
  }

  get showAllClass() {
    return "show-all-pill" + (this._showAllNodes ? " show-all-pill--active" : "");
  }

  get showAllLabel() {
    return this._showAllNodes ? "Showing All" : "Rules Only";
  }

  get filterPills() {
    const active = new Set(this._activeFilters);
    return RULE_CATEGORIES.map((cat) => ({
      key: cat.key,
      label: cat.label,
      color: cat.color,
      isActive: active.has(cat.key),
      pillClass: "filter-pill" + (active.has(cat.key) ? " filter-pill--active" : ""),
      pillStyle: active.has(cat.key)
        ? `background-color: ${cat.color}; color: white; border-color: ${cat.color}`
        : `background-color: transparent; color: ${cat.color}; border-color: ${cat.color}40`
    }));
  }

  get kindFilterAll() {
    return this._kindFilter === "all";
  }
  get kindFilterProduct() {
    return this._kindFilter === "product";
  }
  get kindFilterClassification() {
    return this._kindFilter === "classification";
  }
  get kindAllClass() {
    return "kind-pill" + (this._kindFilter === "all" ? " kind-pill--active" : "");
  }
  get kindProductClass() {
    return "kind-pill" + (this._kindFilter === "product" ? " kind-pill--active" : "");
  }
  get kindClassificationClass() {
    return "kind-pill" + (this._kindFilter === "classification" ? " kind-pill--active" : "");
  }

  get statsCards() {
    if (!this._parsedModel || !this._parsedModel.stats) return [];
    const s = this._parsedModel.stats;
    return [
      { key: "types", label: "Types", value: s.totalTypes || 0, icon: "standard:product_item", accent: "#6366f1" },
      { key: "rules", label: "Rules", value: s.totalRules || 0, icon: "utility:rules", accent: "#818cf8", sub: `${s.activeRules || 0} active` },
      { key: "vars", label: "Variables", value: s.totalVariables || 0, icon: "utility:variable", accent: "#f59e0b" },
      { key: "rels", label: "Relations", value: s.totalRelations || 0, icon: "utility:link", accent: "#059669" }
    ];
  }

  get matrixData() {
    if (!this._parsedModel) return { rows: [], columns: [] };
    return this._buildMatrixData();
  }

  get blueprintLanes() {
    if (!this._parsedModel) return [];
    return this._buildBlueprintLanes();
  }

  get selectedNodeDetail() {
    if (!this._selectedNode) return null;
    const n = this._selectedNode;
    const badgeColor = n.kind === "product" ? "#6366f1" : n.kind === "classification" ? "#059669" : "#64748b";
    const badgeBg = n.kind === "product" ? "#e0e7ff" : n.kind === "classification" ? "#d1fae5" : "#f1f5f9";
    return {
      name: n.label,
      kind: n.kind,
      kindLabel: n.kind === "product" ? "Product" : n.kind === "classification" ? "Classification" : "Global",
      kindBadgeStyle: `color: ${badgeColor}; background-color: ${badgeBg}`,
      ruleCount: n.ruleCount || 0,
      variableCount: n.variableCount || 0,
      annotationCount: n.annotationCount || 0,
      attributes: n.attributes || [],
      hasAttributes: n.attributes && n.attributes.length > 0,
      snippets: (n.snippets || []).map((s) => ({
        ...s,
        snippetClass: "detail-snippet detail-snippet--" + (s.type || "constraint")
      }))
    };
  }

  // ── Data Loading ──

  async loadData() {
    this.isLoading = true;
    this._error = null;
    try {
      if (this._dataSource === "deployed") {
        const result = await getDeployedCML();
        this._deployedCml = result.cml || "";
        this._isDeployedActive = result.isActive === true;
        this._lastModified = result.lastModifiedDate;
        this._parsedModel = this._parseCmlText(this._deployedCml);
      } else {
        const result = await previewCMLModel();
        this._previewModel = result;
        this._parsedModel = this._parseCmlText(result.cml || "");
      }
      this._buildGraph();
    } catch (error) {
      console.error("CML Visualizer load error:", error);
      this._error = error.body?.message || error.message || "Unknown error";
    } finally {
      this.isLoading = false;
      // Render after DOM update
      // eslint-disable-next-line @lwc/lwc/no-async-operation
      setTimeout(() => {
        if (this._activeView === "constellation") {
          this._renderConstellation();
        }
      }, 100);
    }
  }

  // ── CML Text Parser (for deployed blob mode) ──

  _parseCmlText(cml) {
    if (!cml) return { types: [], relations: [], stats: {} };

    const types = [];
    const relations = [];
    const globalProperties = [];
    const externVariables = [];
    const constants = [];
    let totalRules = 0;
    let activeRules = 0;
    let totalVariables = 0;

    // Extract property lines
    const propRegex = /^property\s+\w+\s*=\s*[^;]+;/gm;
    let pm;
    while ((pm = propRegex.exec(cml)) !== null) {
      globalProperties.push(pm[0]);
    }

    // Extract extern lines
    const externRegex = /^extern\s+\w+\s+\w+\s*;/gm;
    let em;
    while ((em = externRegex.exec(cml)) !== null) {
      externVariables.push(em[0]);
      totalVariables++;
    }

    // Extract define lines
    const defineRegex = /^define\s+\w+\s+.+$/gm;
    let dm;
    while ((dm = defineRegex.exec(cml)) !== null) {
      constants.push(dm[0]);
    }

    // Extract type blocks
    const typeBlockRegex = /(?:@\([^)]*\)\s*\n)?type\s+(\w+)(?:\s*:\s*(\w+))?\s*(?:;|\{)/g;
    let tm;
    const typePositions = [];
    while ((tm = typeBlockRegex.exec(cml)) !== null) {
      typePositions.push({
        name: tm[1],
        parent: tm[2] || null,
        startIndex: tm.index,
        headerEnd: tm.index + tm[0].length,
        isBlock: tm[0].endsWith("{")
      });
    }

    // Parse each type block
    for (let i = 0; i < typePositions.length; i++) {
      const tp = typePositions[i];
      if (tp.name === "LineItem") continue;

      let body = "";
      if (tp.isBlock) {
        // Find matching closing brace
        let depth = 1;
        let j = tp.headerEnd;
        while (j < cml.length && depth > 0) {
          if (cml[j] === "{") depth++;
          else if (cml[j] === "}") depth--;
          j++;
        }
        body = cml.substring(tp.headerEnd, j - 1);
      }

      // Parse attributes from body
      const attrs = [];
      const attrRegex = /(?:@\([^)]*\)\s*\n)?\s+(string|decimal\(\d+\)|boolean|date|int)\s+(\w+)/g;
      let am;
      while ((am = attrRegex.exec(body)) !== null) {
        attrs.push(am[2]);
        totalVariables++;
      }

      // Parse relations from body
      const relRegex = /relation\s+(\w+)\s*:\s*(\w+)\[(\d+)\.\.(\d+)\]/g;
      let rm;
      while ((rm = relRegex.exec(body)) !== null) {
        relations.push({
          sourceId: tp.name,
          sourceName: tp.name,
          name: rm[1],
          targetId: rm[2],
          targetName: rm[2],
          targetKind: "product",
          minCardinality: parseInt(rm[3], 10),
          maxCardinality: parseInt(rm[4], 10)
        });
      }

      // Parse constraints from body
      const snippets = [];
      const ruleKeywords = ["constraint", "require", "exclude", "preference", "setdefault", "message"];
      for (const kw of ruleKeywords) {
        const kwRegex = new RegExp("(?:@\\([^)]*\\)\\s*\\n)?\\s+" + kw + "\\s*\\(", "g");
        let km;
        while ((km = kwRegex.exec(body)) !== null) {
          // Extract the full rule text (find matching paren)
          let depth2 = 1;
          let k = km.index + km[0].length;
          while (k < body.length && depth2 > 0) {
            if (body[k] === "(") depth2++;
            else if (body[k] === ")") depth2--;
            k++;
          }
          const ruleText = body.substring(km.index, k).trim();
          const isActive = !ruleText.includes("active=false");
          snippets.push({
            id: tp.name + "_" + kw + "_" + totalRules,
            label: kw + " rule",
            type: "constraint",
            isActive,
            cml: ruleText,
            ruleKeyword: kw
          });
          totalRules++;
          if (isActive) activeRules++;
        }
      }

      // Check for table constraints
      const tableRegex = /constraint\s*[\w\s=]*\(\s*(?:un)?table\s*\(/g;
      while (tableRegex.exec(body) !== null) {
        snippets.push({
          id: tp.name + "_table_" + totalRules,
          label: "table constraint",
          type: "constraint",
          isActive: true,
          cml: "table constraint",
          ruleKeyword: "table"
        });
        totalRules++;
        activeRules++;
      }

      const kind = tp.parent && tp.parent !== "LineItem" ? "classification" : "product";

      types.push({
        id: tp.name,
        name: tp.name,
        kind,
        parentType: tp.parent,
        snippets,
        ruleCount: snippets.length,
        variableCount: attrs.length,
        annotationCount: 0,
        attributes: attrs
      });
    }

    return {
      types,
      relations,
      globalProperties,
      externVariables,
      constants,
      stats: {
        totalTypes: types.length,
        totalRules,
        activeRules,
        totalVariables,
        totalAnnotations: 0,
        totalRelations: relations.length,
        totalGlobalProperties: globalProperties.length,
        totalExternVariables: externVariables.length,
        totalConstants: constants.length,
        totalSnippets: totalRules + totalVariables
      }
    };
  }

  // ── Normalize preview model ──

  _normalizePreviewModel(raw) {
    const types = (raw.types || []).map((t) => ({
      id: t.id || t.name,
      name: t.name,
      kind: t.kind || "product",
      parentType: t.parentType || null,
      snippets: (t.snippets || []).map((s) => ({
        id: s.id,
        label: s.label,
        type: s.type,
        isActive: s.isActive !== false,
        cml: s.cml || "",
        ruleKeyword: this._detectRuleKeyword(s.cml || "", s.type)
      })),
      ruleCount: t.ruleCount || 0,
      variableCount: t.variableCount || 0,
      annotationCount: t.annotationCount || 0,
      attributes: t.attributes || []
    }));

    return {
      types,
      relations: raw.relations || [],
      globalProperties: raw.globalProperties || [],
      externVariables: raw.externVariables || [],
      constants: raw.constants || [],
      stats: raw.stats || {}
    };
  }

  _detectRuleKeyword(cml, type) {
    if (type !== "constraint") return type;
    const body = (cml || "").replace(/^@\([^)]*\)\s*/, "").trim().toLowerCase();
    if (/^constraint\s*[\w\s=]*\(\s*(?:un)?table\s*\(/.test(body)) return "table";
    for (const kw of ["preference", "require", "exclude", "setdefault", "message", "rule"]) {
      if (body.startsWith(kw) && (body.length === kw.length || !/[a-z0-9_]/.test(body[kw.length]))) {
        return kw;
      }
    }
    return "constraint";
  }

  // ── Graph Data ──

  _buildGraph() {
    if (!this._parsedModel) return;
    const model = this._parsedModel;
    const nodes = [];
    const edges = [];
    const typeSet = new Set();

    for (const t of model.types) {
      typeSet.add(t.id);
      const colorSet = COLORS[t.kind] || COLORS.product;
      nodes.push({
        id: t.id,
        label: t.name,
        kind: t.kind,
        x: Math.random() * 1000 + 100,
        y: Math.random() * 700 + 50,
        vx: 0,
        vy: 0,
        radius: Math.max(40, Math.min(t.name.length * 4.5 + 12, 80)) + Math.min(t.ruleCount * 3, 16),
        color: colorSet.bg,
        lightColor: colorSet.light,
        textColor: colorSet.text,
        gradient: colorSet.gradient,
        ruleCount: t.ruleCount,
        variableCount: t.variableCount,
        annotationCount: t.annotationCount,
        attributes: t.attributes,
        snippets: t.snippets,
        fx: null,
        fy: null
      });
    }

    for (const r of model.relations) {
      const srcId = r.sourceId || r.sourceName;
      const tgtId = r.targetId || r.targetName;
      if (typeSet.has(srcId) || typeSet.has(tgtId)) {
        const isRequired = r.minCardinality > 0;
        edges.push({
          source: srcId,
          target: tgtId,
          label: `[${r.minCardinality}..${r.maxCardinality}]`,
          isRequired,
          edgeKind: "relation",
          ruleCategory: null,
          color: isRequired ? COLORS.relation.required : COLORS.relation.optional
        });
      }
    }

    // Build rule edges: scan each type's snippets for cross-type references
    const typeNames = model.types.map((t) => t.name);
    const ruleEdgeDedup = new Set();

    // Build relation-name → target-type map per source type
    // Key by BOTH sourceId and sourceName to handle all data formats
    const relNameMap = new Map();
    for (const r of model.relations) {
      const srcId = r.sourceId || r.sourceName;
      const srcName = r.sourceName || r.sourceId;
      const tgtId = r.targetId || r.targetName;
      const tgtName = r.targetName || r.targetId;
      const relName = r.name || r.relationName || tgtName.toLowerCase();

      // Key by srcId
      if (!relNameMap.has(srcId)) relNameMap.set(srcId, new Map());
      relNameMap.get(srcId).set(relName, tgtName);
      relNameMap.get(srcId).set(tgtName.toLowerCase(), tgtName);
      relNameMap.get(srcId).set(tgtName, tgtName);
      if (tgtId !== tgtName) {
        relNameMap.get(srcId).set(tgtId, tgtName);
      }

      // Also key by srcName if different from srcId
      if (srcName !== srcId) {
        if (!relNameMap.has(srcName)) relNameMap.set(srcName, new Map());
        relNameMap.get(srcName).set(relName, tgtName);
        relNameMap.get(srcName).set(tgtName.toLowerCase(), tgtName);
        relNameMap.get(srcName).set(tgtName, tgtName);
      }
    }

    // Build type ID → name lookup for resolving relation targets
    const idToName = new Map();
    for (const t of model.types) {
      idToName.set(t.id, t.name);
      idToName.set(t.name, t.name);
    }

    let ruleEdgeSeq = 0;
    const addRuleEdge = (source, target, kw, snippetIdx) => {
      // Resolve source and target to type names that exist in typeSet
      const resolvedSource = idToName.get(source) || source;
      const resolvedTarget = idToName.get(target) || target;
      if (!typeSet.has(resolvedSource) && !typeSet.has(resolvedTarget)) return;
      // Dedup per snippet: same snippet referencing same target twice collapses, but
      // different snippets with the same source→target→keyword each get their own edge
      const dedupKey = `${resolvedSource}|${resolvedTarget}|${kw}|${snippetIdx}`;
      if (ruleEdgeDedup.has(dedupKey)) return;
      ruleEdgeDedup.add(dedupKey);
      const cat = RULE_CATEGORIES.find((c) => c.key === kw);
      if (!cat) return;
      ruleEdgeSeq++;
      edges.push({
        source: resolvedSource,
        target: resolvedTarget,
        label: kw,
        isRequired: false,
        edgeKind: "rule",
        ruleCategory: kw,
        color: cat.color
      });
    };

    // Also build a map of relation source→targets keyed by type id OR name
    const typeRelByIdOrName = new Map();
    for (const r of model.relations) {
      const srcId = r.sourceId || r.sourceName;
      const srcName = r.sourceName || r.sourceId;
      const tgtName = r.targetName || r.targetId;
      for (const key of [srcId, srcName]) {
        if (!typeRelByIdOrName.has(key)) typeRelByIdOrName.set(key, new Set());
        typeRelByIdOrName.get(key).add(tgtName);
      }
    }

    console.debug("[CML-Viz] Rule edge build — types:", typeNames.length, "relations:", model.relations.length);
    let ruleEdgeCount = 0;

    for (const t of model.types) {
      const typeRelMap = relNameMap.get(t.name) || relNameMap.get(t.id) || new Map();
      const relTargets = typeRelByIdOrName.get(t.name) || typeRelByIdOrName.get(t.id) || new Set();
      // Collect rule categories present on this type (for fallback)
      const categorySet = new Set();
      let foundTextMatch = false;

      const snippets = t.snippets || [];
      for (let si = 0; si < snippets.length; si++) {
        const s = snippets[si];
        const kw = s.ruleKeyword || this._detectRuleKeyword(s.cml || "", s.type);
        categorySet.add(kw);
        const cmlText = (s.cml || "").replace(/@\([^)]*\)/g, "");
        if (!cmlText) continue;

        // Strategy 1: direct type name references in CML text
        for (const otherName of typeNames) {
          if (otherName === t.name) continue;
          const escaped = otherName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
          if (new RegExp("\\b" + escaped + "\\b").test(cmlText)) {
            addRuleEdge(t.name, otherName, kw, si);
            foundTextMatch = true;
          }
        }

        // Strategy 2: relation name references (e.g. "sizes.count" → Size)
        for (const [relName, targetType] of typeRelMap) {
          const escaped = relName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
          if (new RegExp("\\b" + escaped + "\\b", "i").test(cmlText)) {
            addRuleEdge(t.name, targetType, kw, si);
            foundTextMatch = true;
          }
        }
      }

      // Strategy 3 (fallback): if type has rules + relations but no text matches,
      // infer rule edges along its relation paths
      if (!foundTextMatch && categorySet.size > 0 && relTargets.size > 0) {
        for (const kw of categorySet) {
          for (const tgtName of relTargets) {
            addRuleEdge(t.name, tgtName, kw, `fallback-${kw}`);
          }
        }
      }

      // Strategy 4: if type has a parentType and rules, add edge to parent
      if (t.parentType && categorySet.size > 0) {
        for (const kw of categorySet) {
          addRuleEdge(t.name, t.parentType, kw, `parent-${kw}`);
        }
      }
    }

    ruleEdgeCount = edges.filter((e) => e.edgeKind === "rule").length;
    console.debug("[CML-Viz] Rule edges created:", ruleEdgeCount, "Total edges:", edges.length);
    if (ruleEdgeCount === 0 && model.types.length > 0) {
      const sample = model.types.find((t) => t.ruleCount > 0);
      if (sample) {
        console.debug("[CML-Viz] Sample type:", sample.name, "id:", sample.id, "rules:", sample.ruleCount,
          "parentType:", sample.parentType,
          "snippetCml0:", (sample.snippets && sample.snippets[0]) ? sample.snippets[0].cml?.substring(0, 120) : "(none)",
          "relMap keys:", [...(relNameMap.get(sample.name) || relNameMap.get(sample.id) || new Map()).keys()].slice(0, 5),
          "relTargets:", [...(typeRelByIdOrName.get(sample.name) || typeRelByIdOrName.get(sample.id) || new Set())].slice(0, 5));
      }
    }

    // Build the set of "rule-connected" node IDs:
    // nodes that participate in rule edges OR have ruleCount > 0
    const ruleNodeIds = new Set();
    for (const e of edges) {
      if (e.edgeKind === "rule") {
        ruleNodeIds.add(e.source);
        ruleNodeIds.add(e.target);
      }
    }
    for (const n of nodes) {
      if (n.ruleCount > 0) ruleNodeIds.add(n.id);
    }
    this._ruleConnectedNodeIds = ruleNodeIds;
    console.debug("[CML-Viz] Rule-connected nodes:", ruleNodeIds.size, "of", nodes.length);

    this._nodes = nodes;
    this._edges = edges;
  }

  // ── Force Simulation ──

  _startSimulation() {
    if (this._simRunning) return;
    this._simRunning = true;
    this._alpha = 1.0;
    this._tick();
  }

  _stopSimulation() {
    this._simRunning = false;
    if (this._animFrame) {
      cancelAnimationFrame(this._animFrame);
      this._animFrame = null;
    }
  }

  _tick() {
    if (!this._simRunning) return;
    this._alpha *= 0.99;
    if (this._alpha < 0.001) {
      this._simRunning = false;
      return;
    }

    const nodes = this._nodes;
    const edges = this._edges;
    const nodeMap = new Map();
    for (const n of nodes) nodeMap.set(n.id, n);

    // Repulsion (charge)
    for (let i = 0; i < nodes.length; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        const a = nodes[i];
        const b = nodes[j];
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        let dist = Math.sqrt(dx * dx + dy * dy) || 1;
        const force = (3000 / (dist * dist)) * this._alpha;
        const fx = (dx / dist) * force;
        const fy = (dy / dist) * force;
        if (!a.fx) { a.vx -= fx; a.vy -= fy; }
        if (!b.fx) { b.vx += fx; b.vy += fy; }
      }
    }

    // Attraction (spring)
    for (const e of edges) {
      const a = nodeMap.get(e.source);
      const b = nodeMap.get(e.target);
      if (!a || !b) continue;
      let dx = b.x - a.x;
      let dy = b.y - a.y;
      let dist = Math.sqrt(dx * dx + dy * dy) || 1;
      const targetDist = 280;
      const force = ((dist - targetDist) * 0.02) * this._alpha;
      const fx = (dx / dist) * force;
      const fy = (dy / dist) * force;
      if (!a.fx) { a.vx += fx; a.vy += fy; }
      if (!b.fx) { b.vx -= fx; b.vy -= fy; }
    }

    // Center gravity — stronger for rule-connected nodes
    const cx = this._containerWidth / 2;
    const cy = this._containerHeight / 2;
    const ruleSet = this._ruleConnectedNodeIds;
    for (const n of nodes) {
      if (n.fx) continue;
      const isRule = ruleSet.has(n.id) || ruleSet.has(n.label);
      const gravityStrength = isRule ? 0.003 : 0.0005;
      n.vx += (cx - n.x) * gravityStrength * this._alpha;
      n.vy += (cy - n.y) * gravityStrength * this._alpha;
    }

    // Velocity damping + position update
    for (const n of nodes) {
      if (n.fx) { n.x = n.fx; n.y = n.fy; continue; }
      n.vx *= 0.6;
      n.vy *= 0.6;
      n.x += n.vx;
      n.y += n.vy;
      // Bounds
      n.x = Math.max(n.radius, Math.min(this._containerWidth - n.radius, n.x));
      n.y = Math.max(n.radius, Math.min(this._containerHeight - n.radius, n.y));
    }

    this._renderConstellationFrame();
    // eslint-disable-next-line @lwc/lwc/no-async-operation
    this._animFrame = requestAnimationFrame(() => this._tick());
  }

  // ── SVG Rendering (Constellation) ──

  _renderConstellation() {
    const container = this.template.querySelector(".constellation-canvas");
    if (!container) return;

    // Measure container
    const rect = container.getBoundingClientRect();
    this._containerWidth = rect.width || 800;
    this._containerHeight = Math.max(rect.height, 640);

    // Create SVG
    // eslint-disable-next-line @lwc/lwc/no-inner-html
    container.innerHTML = "";
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("width", "100%");
    svg.setAttribute("height", "100%");
    svg.setAttribute("viewBox", `0 0 ${this._containerWidth} ${this._containerHeight}`);
    svg.style.cursor = "grab";

    // Defs (gradients, filters, markers)
    const defs = document.createElementNS("http://www.w3.org/2000/svg", "defs");

    // Glow filter
    const glow = document.createElementNS("http://www.w3.org/2000/svg", "filter");
    glow.setAttribute("id", "glow");
    glow.setAttribute("x", "-50%");
    glow.setAttribute("y", "-50%");
    glow.setAttribute("width", "200%");
    glow.setAttribute("height", "200%");
    const blur = document.createElementNS("http://www.w3.org/2000/svg", "feGaussianBlur");
    blur.setAttribute("stdDeviation", "3");
    blur.setAttribute("result", "blur");
    const merge = document.createElementNS("http://www.w3.org/2000/svg", "feMerge");
    const mn1 = document.createElementNS("http://www.w3.org/2000/svg", "feMergeNode");
    mn1.setAttribute("in", "blur");
    const mn2 = document.createElementNS("http://www.w3.org/2000/svg", "feMergeNode");
    mn2.setAttribute("in", "SourceGraphic");
    merge.appendChild(mn1);
    merge.appendChild(mn2);
    glow.appendChild(blur);
    glow.appendChild(merge);
    defs.appendChild(glow);

    // Shadow filter
    const shadow = document.createElementNS("http://www.w3.org/2000/svg", "filter");
    shadow.setAttribute("id", "shadow");
    shadow.setAttribute("x", "-20%");
    shadow.setAttribute("y", "-20%");
    shadow.setAttribute("width", "140%");
    shadow.setAttribute("height", "140%");
    const fOffset = document.createElementNS("http://www.w3.org/2000/svg", "feDropShadow");
    fOffset.setAttribute("dx", "0");
    fOffset.setAttribute("dy", "2");
    fOffset.setAttribute("stdDeviation", "4");
    fOffset.setAttribute("flood-color", "rgba(0,0,0,0.12)");
    shadow.appendChild(fOffset);
    defs.appendChild(shadow);

    // Node gradients
    for (const n of this._nodes) {
      const grad = document.createElementNS("http://www.w3.org/2000/svg", "linearGradient");
      grad.setAttribute("id", "grad-" + n.id);
      grad.setAttribute("x1", "0%");
      grad.setAttribute("y1", "0%");
      grad.setAttribute("x2", "100%");
      grad.setAttribute("y2", "100%");
      const s1 = document.createElementNS("http://www.w3.org/2000/svg", "stop");
      s1.setAttribute("offset", "0%");
      s1.setAttribute("stop-color", n.gradient[0]);
      const s2 = document.createElementNS("http://www.w3.org/2000/svg", "stop");
      s2.setAttribute("offset", "100%");
      s2.setAttribute("stop-color", n.gradient[1]);
      grad.appendChild(s1);
      grad.appendChild(s2);
      defs.appendChild(grad);
    }

    // Arrow marker (relation edges)
    const marker = document.createElementNS("http://www.w3.org/2000/svg", "marker");
    marker.setAttribute("id", "arrowhead");
    marker.setAttribute("markerWidth", "8");
    marker.setAttribute("markerHeight", "6");
    marker.setAttribute("refX", "8");
    marker.setAttribute("refY", "3");
    marker.setAttribute("orient", "auto");
    const arrow = document.createElementNS("http://www.w3.org/2000/svg", "path");
    arrow.setAttribute("d", "M0,0 L8,3 L0,6 Z");
    arrow.setAttribute("fill", "#94a3b8");
    marker.appendChild(arrow);
    defs.appendChild(marker);

    // Colored arrowhead markers for each rule category
    for (const cat of RULE_CATEGORIES) {
      const m = document.createElementNS("http://www.w3.org/2000/svg", "marker");
      m.setAttribute("id", "arrow-" + cat.key);
      m.setAttribute("markerWidth", "8");
      m.setAttribute("markerHeight", "6");
      m.setAttribute("refX", "8");
      m.setAttribute("refY", "3");
      m.setAttribute("orient", "auto");
      const a = document.createElementNS("http://www.w3.org/2000/svg", "path");
      a.setAttribute("d", "M0,0 L8,3 L0,6 Z");
      a.setAttribute("fill", cat.color);
      m.appendChild(a);
      defs.appendChild(m);
    }

    svg.appendChild(defs);

    // Main group (for pan/zoom)
    const g = document.createElementNS("http://www.w3.org/2000/svg", "g");
    g.setAttribute("class", "graph-group");

    // Relation edge group
    const edgeG = document.createElementNS("http://www.w3.org/2000/svg", "g");
    edgeG.setAttribute("class", "edges");
    g.appendChild(edgeG);

    // Rule edge group (on top of relation edges)
    const ruleEdgeG = document.createElementNS("http://www.w3.org/2000/svg", "g");
    ruleEdgeG.setAttribute("class", "rule-edges");
    g.appendChild(ruleEdgeG);

    // Node group
    const nodeG = document.createElementNS("http://www.w3.org/2000/svg", "g");
    nodeG.setAttribute("class", "nodes");
    g.appendChild(nodeG);

    svg.appendChild(g);
    container.appendChild(svg);
    this._svgEl = svg;

    // Interaction handlers
    svg.addEventListener("mousedown", (e) => this._handleSvgMouseDown(e));
    svg.addEventListener("mousemove", (e) => this._handleSvgMouseMove(e));
    svg.addEventListener("mouseup", () => this._handleSvgMouseUp());
    svg.addEventListener("mouseleave", () => this._handleSvgMouseUp());
    svg.addEventListener("wheel", (e) => this._handleSvgWheel(e));

    this._startSimulation();
  }

  _renderConstellationFrame() {
    const svg = this._svgEl;
    if (!svg) return;
    const nodeMap = new Map();
    for (const n of this._nodes) {
      nodeMap.set(n.id, n);
      nodeMap.set(n.label, n);
    }

    const edgeG = svg.querySelector(".edges");
    const ruleEdgeG = svg.querySelector(".rule-edges");
    const nodeG = svg.querySelector(".nodes");
    if (!edgeG || !ruleEdgeG || !nodeG) return;

    // Clear and redraw
    // eslint-disable-next-line @lwc/lwc/no-inner-html
    edgeG.innerHTML = "";
    // eslint-disable-next-line @lwc/lwc/no-inner-html
    ruleEdgeG.innerHTML = "";
    // eslint-disable-next-line @lwc/lwc/no-inner-html
    nodeG.innerHTML = "";

    // Compute which nodes match filter — derived from rule edge endpoints
    const filtering = this.hasActiveFilter;
    const activeFilterSet = new Set(this._activeFilters);
    const hasRuleCategoryFilter = this._activeFilters.length > 0;
    const matchSet = new Set();
    if (hasRuleCategoryFilter) {
      // Only include nodes that are source or target of a matching rule edge
      for (const e of this._edges) {
        if (e.edgeKind === "rule" && activeFilterSet.has(e.ruleCategory)) {
          const src = nodeMap.get(e.source);
          const tgt = nodeMap.get(e.target);
          if (src) matchSet.add(src.id);
          if (tgt) matchSet.add(tgt.id);
        }
      }
    } else if (filtering) {
      // Kind filter only — use node-level matching
      for (const n of this._nodes) {
        if (this._nodeMatchesFilter(n)) matchSet.add(n.id);
      }
    }

    // Track rule edges per source-target pair for curve offset stacking
    const ruleEdgePairCount = new Map();
    const ruleEdges = this._edges.filter((e) => e.edgeKind === "rule");
    for (const e of ruleEdges) {
      const pairKey = [e.source, e.target].sort().join("|");
      ruleEdgePairCount.set(pairKey, (ruleEdgePairCount.get(pairKey) || 0) + 1);
    }
    const ruleEdgePairIndex = new Map();

    // Determine which nodes are rule-connected
    const ruleSet = this._ruleConnectedNodeIds;
    const showAll = this._showAllNodes;

    // Draw relation edges (only if both endpoints are visible)
    for (const e of this._edges) {
      if (e.edgeKind === "rule") continue;
      const src = nodeMap.get(e.source);
      const tgt = nodeMap.get(e.target);
      if (!src || !tgt) continue;

      const srcIsRule = ruleSet.has(src.id) || ruleSet.has(src.label);
      const tgtIsRule = ruleSet.has(tgt.id) || ruleSet.has(tgt.label);

      // In rules-only mode, skip edges between non-rule nodes
      if (!showAll && !srcIsRule && !tgtIsRule) continue;

      // When rule category filter is active, hide relation edges unless both endpoints match
      if (hasRuleCategoryFilter && (!matchSet.has(src.id) || !matchSet.has(tgt.id))) continue;

      const edgeDimmed = filtering && !hasRuleCategoryFilter && !matchSet.has(e.source) && !matchSet.has(e.target);
      // Dim relation edges between non-rule nodes in showAll mode
      const isPeripheralEdge = !hasRuleCategoryFilter && showAll && !srcIsRule && !tgtIsRule;

      const dx = tgt.x - src.x;
      const dy = tgt.y - src.y;
      const dist = Math.sqrt(dx * dx + dy * dy) || 1;
      const sx = src.x + (dx / dist) * src.radius;
      const sy = src.y + (dy / dist) * src.radius;
      const ex = tgt.x - (dx / dist) * tgt.radius;
      const ey = tgt.y - (dy / dist) * tgt.radius;
      const mx = (sx + ex) / 2;
      const my = (sy + ey) / 2;
      const perpX = -(ey - sy) * 0.15;
      const perpY = (ex - sx) * 0.15;

      const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      path.setAttribute("d", `M${sx},${sy} Q${mx + perpX},${my + perpY} ${ex},${ey}`);
      path.setAttribute("fill", "none");
      path.setAttribute("stroke", e.color);
      path.setAttribute("stroke-width", e.isRequired ? "2.5" : "1.5");
      path.setAttribute("stroke-dasharray", e.isRequired ? "" : "6 4");
      path.setAttribute("marker-end", "url(#arrowhead)");
      path.setAttribute("opacity", edgeDimmed ? "0.08" : isPeripheralEdge ? "0.08" : hasRuleCategoryFilter ? "0.25" : "0.6");
      edgeG.appendChild(path);

      if (e.label && !edgeDimmed && !isPeripheralEdge && !hasRuleCategoryFilter) {
        const labelEl = document.createElementNS("http://www.w3.org/2000/svg", "text");
        labelEl.setAttribute("x", mx + perpX);
        labelEl.setAttribute("y", my + perpY - 6);
        labelEl.setAttribute("text-anchor", "middle");
        labelEl.setAttribute("fill", "#64748b");
        labelEl.setAttribute("font-size", "10");
        labelEl.setAttribute("font-family", "system-ui, sans-serif");
        labelEl.textContent = e.label;
        edgeG.appendChild(labelEl);
      }
    }

    // Draw rule edges (colored by category, with pill labels)
    for (const e of ruleEdges) {
      const src = nodeMap.get(e.source);
      const tgt = nodeMap.get(e.target);
      if (!src || !tgt) continue;

      // Filter: if rule category filter is active, hide non-matching rule edges
      const ruleVisible = !hasRuleCategoryFilter || activeFilterSet.has(e.ruleCategory);
      const kindDimmed = this._kindFilter !== "all" && (src.kind !== this._kindFilter && tgt.kind !== this._kindFilter);
      if (!ruleVisible) continue;
      const dimmed = kindDimmed;

      // Compute curve offset to separate parallel rule edges
      const pairKey = [e.source, e.target].sort().join("|");
      const totalInPair = ruleEdgePairCount.get(pairKey) || 1;
      const idx = ruleEdgePairIndex.get(pairKey) || 0;
      ruleEdgePairIndex.set(pairKey, idx + 1);
      const curveFactor = totalInPair === 1 ? 0.25 : 0.15 + (idx / Math.max(totalInPair - 1, 1)) * 0.35;

      const dx = tgt.x - src.x;
      const dy = tgt.y - src.y;
      const dist = Math.sqrt(dx * dx + dy * dy) || 1;
      const sx = src.x + (dx / dist) * (src.radius + 2);
      const sy = src.y + (dy / dist) * (src.radius + 2);
      const ex = tgt.x - (dx / dist) * (tgt.radius + 2);
      const ey = tgt.y - (dy / dist) * (tgt.radius + 2);
      const mx = (sx + ex) / 2;
      const my = (sy + ey) / 2;
      const perpX = -(ey - sy) * curveFactor;
      const perpY = (ex - sx) * curveFactor;

      const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      path.setAttribute("d", `M${sx},${sy} Q${mx + perpX},${my + perpY} ${ex},${ey}`);
      path.setAttribute("fill", "none");
      path.setAttribute("stroke", e.color);
      path.setAttribute("stroke-width", "2");
      path.setAttribute("marker-end", `url(#arrow-${e.ruleCategory})`);
      path.setAttribute("opacity", dimmed ? "0.12" : "0.75");
      ruleEdgeG.appendChild(path);

      // Rule category pill label on the edge midpoint
      if (!dimmed) {
        const lx = mx + perpX;
        const ly = my + perpY;
        const pillBg = document.createElementNS("http://www.w3.org/2000/svg", "rect");
        const pillText = e.label.length * 5.5 + 10;
        pillBg.setAttribute("x", lx - pillText / 2);
        pillBg.setAttribute("y", ly - 8);
        pillBg.setAttribute("width", pillText);
        pillBg.setAttribute("height", 16);
        pillBg.setAttribute("rx", "8");
        pillBg.setAttribute("fill", e.color);
        pillBg.setAttribute("opacity", "0.9");
        ruleEdgeG.appendChild(pillBg);

        const labelEl = document.createElementNS("http://www.w3.org/2000/svg", "text");
        labelEl.setAttribute("x", lx);
        labelEl.setAttribute("y", ly + 3);
        labelEl.setAttribute("text-anchor", "middle");
        labelEl.setAttribute("fill", "white");
        labelEl.setAttribute("font-size", "9");
        labelEl.setAttribute("font-weight", "600");
        labelEl.setAttribute("font-family", "system-ui, sans-serif");
        labelEl.setAttribute("pointer-events", "none");
        labelEl.textContent = e.label;
        ruleEdgeG.appendChild(labelEl);
      }
    }

    // Partition nodes: rule-connected nodes render last (on top)
    const ruleNodes = [];
    const peripheralNodes = [];
    for (const n of this._nodes) {
      const isRuleNode = ruleSet.has(n.id) || ruleSet.has(n.label);
      if (isRuleNode) {
        ruleNodes.push(n);
      } else {
        peripheralNodes.push(n);
      }
    }

    // Helper to draw a single node
    const drawNode = (n, isPeripheral) => {
      // In rules-only mode (default), skip peripheral nodes entirely
      if (isPeripheral && !showAll) return;

      // When rule category filter is active, completely hide non-matching nodes
      if (hasRuleCategoryFilter && !matchSet.has(n.id)) return;

      const filterDimmed = filtering && !hasRuleCategoryFilter && !matchSet.has(n.id);
      const dimmed = isPeripheral || filterDimmed;

      const group = document.createElementNS("http://www.w3.org/2000/svg", "g");
      group.setAttribute("transform", `translate(${n.x}, ${n.y})`);
      group.style.cursor = "pointer";
      if (isPeripheral) {
        group.setAttribute("opacity", "0.15");
      } else if (filterDimmed) {
        group.setAttribute("opacity", "0.18");
      }

      // Constraint halo (pulsing glow for types with rules)
      if (n.ruleCount > 0 && !dimmed) {
        const halo = document.createElementNS("http://www.w3.org/2000/svg", "circle");
        halo.setAttribute("r", n.radius + 6);
        halo.setAttribute("fill", "none");
        halo.setAttribute("stroke", n.color);
        halo.setAttribute("stroke-width", "2");
        halo.setAttribute("opacity", "0.3");
        halo.style.animation = "halo-pulse 2s ease-in-out infinite";
        group.appendChild(halo);
      }

      // Main circle with shadow
      const circle = document.createElementNS("http://www.w3.org/2000/svg", "circle");
      circle.setAttribute("r", isPeripheral ? n.radius * 0.7 : n.radius);
      circle.setAttribute("fill", `url(#grad-${n.id})`);
      if (!isPeripheral) circle.setAttribute("filter", "url(#shadow)");
      circle.setAttribute("stroke", this._selectedNode && this._selectedNode.id === n.id ? "#1e293b" : "white");
      circle.setAttribute("stroke-width", this._selectedNode && this._selectedNode.id === n.id ? "3" : isPeripheral ? "1" : "2");
      group.appendChild(circle);

      // Type label — show full name, split into lines if needed
      const displayRadius = isPeripheral ? n.radius * 0.7 : n.radius;
      const fontSize = isPeripheral ? 8 : Math.max(9, Math.min(12, displayRadius / 4.5));
      const maxLineChars = Math.floor((displayRadius * 1.6) / (fontSize * 0.55));
      const labelLines = this._wrapLabel(n.label, maxLineChars);
      const baseY = n.ruleCount > 0 && !isPeripheral ? -4 : 4;
      const lineHeight = fontSize + 2;
      const startY = baseY - ((labelLines.length - 1) * lineHeight) / 2;

      for (let li = 0; li < labelLines.length; li++) {
        const text = document.createElementNS("http://www.w3.org/2000/svg", "text");
        text.setAttribute("text-anchor", "middle");
        text.setAttribute("dy", startY + li * lineHeight);
        text.setAttribute("fill", "white");
        text.setAttribute("font-size", fontSize);
        text.setAttribute("font-weight", "600");
        text.setAttribute("font-family", "system-ui, sans-serif");
        text.setAttribute("pointer-events", "none");
        text.textContent = labelLines[li];
        group.appendChild(text);
      }

      // Rule count badge (only for rule nodes)
      if (n.ruleCount > 0 && !isPeripheral) {
        const badge = document.createElementNS("http://www.w3.org/2000/svg", "text");
        badge.setAttribute("text-anchor", "middle");
        badge.setAttribute("dy", "10");
        badge.setAttribute("fill", "rgba(255,255,255,0.85)");
        badge.setAttribute("font-size", "9");
        badge.setAttribute("font-family", "system-ui, sans-serif");
        badge.setAttribute("pointer-events", "none");
        badge.textContent = `${n.ruleCount} rule${n.ruleCount > 1 ? "s" : ""}`;
        group.appendChild(badge);
      }

      // Kind indicator dot (only for rule nodes)
      if (!isPeripheral) {
        const kindDot = document.createElementNS("http://www.w3.org/2000/svg", "circle");
        kindDot.setAttribute("cx", n.radius * 0.7);
        kindDot.setAttribute("cy", -n.radius * 0.7);
        kindDot.setAttribute("r", "6");
        kindDot.setAttribute("fill", n.kind === "classification" ? "#059669" : n.kind === "global" ? "#64748b" : "#6366f1");
        kindDot.setAttribute("stroke", "white");
        kindDot.setAttribute("stroke-width", "2");
        group.appendChild(kindDot);
      }

      // Click handler
      group.addEventListener("mousedown", (ev) => {
        ev.stopPropagation();
        this._dragNode = n;
        const pt = this._svgPoint(ev);
        this._dragOffset = { x: pt.x - n.x, y: pt.y - n.y };
        n.fx = n.x;
        n.fy = n.y;
      });
      group.addEventListener("click", (ev) => {
        ev.stopPropagation();
        this._selectedNode = this._selectedNode && this._selectedNode.id === n.id ? null : n;
      });

      nodeG.appendChild(group);
    };

    // Draw peripheral nodes first (behind, dimmed) — only in showAll mode
    for (const n of peripheralNodes) drawNode(n, true);
    // Draw rule-connected nodes last (on top, bright)
    for (const n of ruleNodes) drawNode(n, false);
  }

  _svgPoint(event) {
    const svg = this._svgEl;
    if (!svg) return { x: event.clientX, y: event.clientY };
    const pt = svg.createSVGPoint();
    pt.x = event.clientX;
    pt.y = event.clientY;
    const ctm = svg.getScreenCTM();
    if (ctm) {
      const svgPt = pt.matrixTransform(ctm.inverse());
      return { x: svgPt.x, y: svgPt.y };
    }
    return { x: event.clientX, y: event.clientY };
  }

  _handleSvgMouseDown(event) {
    if (this._dragNode) return;
    this._isPanning = true;
    this._panStart = { x: event.clientX, y: event.clientY };
  }

  _handleSvgMouseMove(event) {
    if (this._dragNode) {
      const pt = this._svgPoint(event);
      this._dragNode.fx = pt.x - this._dragOffset.x;
      this._dragNode.fy = pt.y - this._dragOffset.y;
      this._dragNode.x = this._dragNode.fx;
      this._dragNode.y = this._dragNode.fy;
      if (!this._simRunning) {
        this._renderConstellationFrame();
      }
    }
  }

  _handleSvgMouseUp() {
    if (this._dragNode) {
      this._dragNode.fx = null;
      this._dragNode.fy = null;
      this._dragNode = null;
      this._alpha = Math.max(this._alpha, 0.3);
      if (!this._simRunning) this._startSimulation();
    }
    this._isPanning = false;
  }

  _handleSvgWheel(event) {
    event.preventDefault();
    const delta = event.deltaY > 0 ? 0.95 : 1.05;
    this._zoom = Math.max(0.3, Math.min(3, this._zoom * delta));
    const g = this._svgEl?.querySelector(".graph-group");
    if (g) {
      g.setAttribute("transform", `scale(${this._zoom})`);
    }
  }

  // ── Rule Matrix Builder ──

  _buildMatrixData() {
    const model = this._parsedModel;
    if (!model) return { rows: [], columns: RULE_CATEGORIES };

    const rows = [];
    for (const t of model.types) {
      const cells = {};
      let total = 0;

      for (const cat of RULE_CATEGORIES) {
        const count = (t.snippets || []).filter((s) => {
          const kw = s.ruleKeyword || this._detectRuleKeyword(s.cml || "", s.type);
          return kw === cat.key;
        }).length;
        cells[cat.key] = {
          count,
          intensity: Math.min(count / 5, 1),
          color: cat.color,
          style: `background-color: ${cat.color}${this._intensityHex(count)}; color: ${count > 2 ? "white" : count > 0 ? cat.color : "#cbd5e1"}`
        };
        total += count;
      }

      if (total > 0 && this._typeMatchesFilter(t)) {
        const kindColor = t.kind === "classification" ? "#059669" : t.kind === "global" ? "#64748b" : "#6366f1";
        rows.push({
          id: t.id,
          name: t.name,
          kind: t.kind,
          total,
          kindDotStyle: `background-color: ${kindColor}`,
          cells: RULE_CATEGORIES.map((cat) => ({
            key: cat.key,
            ...cells[cat.key]
          }))
        });
      }
    }

    rows.sort((a, b) => b.total - a.total);
    const columns = RULE_CATEGORIES.map((c) => ({
      ...c,
      dotStyle: `background-color: ${c.color}`
    }));
    return { rows, columns };
  }

  _intensityHex(count) {
    if (count === 0) return "08";
    if (count === 1) return "30";
    if (count === 2) return "60";
    if (count === 3) return "90";
    return "cc";
  }

  // ── Blueprint Lanes Builder ──

  _buildBlueprintLanes() {
    const model = this._parsedModel;
    if (!model) return [];

    const filtered = model.types.filter((t) => this._typeMatchesFilter(t));
    const classifications = filtered.filter((t) => t.kind === "classification");
    const products = filtered.filter((t) => t.kind === "product");
    const globals = filtered.filter((t) => t.kind === "global");

    const lanes = [];

    if (globals.length > 0) {
      lanes.push({
        id: "globals",
        label: "Global",
        accent: COLORS.global.bg,
        accentStyle: `background-color: ${COLORS.global.bg}`,
        cards: globals.map((t) => this._buildBlueprintCard(t))
      });
    }

    if (classifications.length > 0) {
      lanes.push({
        id: "classifications",
        label: "Classifications",
        accent: COLORS.classification.bg,
        accentStyle: `background-color: ${COLORS.classification.bg}`,
        cards: classifications.map((t) => this._buildBlueprintCard(t))
      });
    }

    if (products.length > 0) {
      lanes.push({
        id: "products",
        label: "Products",
        accent: COLORS.product.bg,
        accentStyle: `background-color: ${COLORS.product.bg}`,
        cards: products.map((t) => this._buildBlueprintCard(t))
      });
    }

    return lanes;
  }

  _buildBlueprintCard(type) {
    const outgoing = (this._parsedModel.relations || []).filter(
      (r) => r.sourceId === type.id || r.sourceName === type.name
    );

    const accent = (COLORS[type.kind] || COLORS.product).bg;
    return {
      id: type.id,
      name: type.name,
      kind: type.kind,
      accent,
      headerStyle: `border-left: 3px solid ${accent}`,
      ruleCount: type.ruleCount,
      variableCount: type.variableCount,
      attrCount: (type.attributes || []).length,
      hasRelations: outgoing.length > 0,
      relations: outgoing.map((r) => ({
        targetName: r.targetName,
        cardinality: `[${r.minCardinality}..${r.maxCardinality}]`,
        isRequired: r.minCardinality > 0
      })),
      snippetSummary: this._buildSnippetSummary(type.snippets || []),
      attributes: (type.attributes || []).slice(0, 8),
      hasMoreAttrs: (type.attributes || []).length > 8,
      moreAttrCount: Math.max(0, (type.attributes || []).length - 8)
    };
  }

  _buildSnippetSummary(snippets) {
    const counts = {};
    for (const s of snippets) {
      const kw = s.ruleKeyword || s.type;
      counts[kw] = (counts[kw] || 0) + 1;
    }
    return Object.entries(counts).map(([kw, count]) => {
      const cat = RULE_CATEGORIES.find((c) => c.key === kw);
      return {
        key: kw,
        label: kw,
        count,
        color: cat ? cat.color : "#64748b",
        style: `background-color: ${cat ? cat.color : "#64748b"}18; color: ${cat ? cat.color : "#64748b"}; border: 1px solid ${cat ? cat.color : "#64748b"}30`
      };
    });
  }

  // ── Event Handlers ──

  handleViewChange(event) {
    const view = event.currentTarget.dataset.view;
    if (view === this._activeView) return;
    this._stopSimulation();
    this._selectedNode = null;
    this._activeView = view;
    if (view === "constellation") {
      // eslint-disable-next-line @lwc/lwc/no-async-operation
      setTimeout(() => this._renderConstellation(), 50);
    }
  }

  handleSourceToggle() {
    this._dataSource = this._dataSource === "deployed" ? "preview" : "deployed";
    this._stopSimulation();
    this._selectedNode = null;
    this.loadData();
  }

  handleRefresh() {
    this._stopSimulation();
    this._selectedNode = null;
    this.loadData();
  }

  handleExpandWindow() {
    this._isExpanded = !this._isExpanded;
    // Re-render the graph after the DOM updates with the new size
    if (this._activeView === "constellation") {
      this._stopSimulation();
      // eslint-disable-next-line @lwc/lwc/no-async-operation
      setTimeout(() => this._renderConstellation(), 100);
    }
  }

  handleCloseDetail() {
    this._selectedNode = null;
  }

  handleFilterToggle(event) {
    const key = event.currentTarget.dataset.key;
    const current = new Set(this._activeFilters);
    if (current.has(key)) {
      current.delete(key);
    } else {
      current.add(key);
    }
    this._activeFilters = [...current];
    this._applyFilterRefresh();
  }

  handleShowAllToggle() {
    this._showAllNodes = !this._showAllNodes;
    this._applyFilterRefresh();
  }

  handleFilterClear() {
    this._activeFilters = [];
    this._kindFilter = "all";
    this._showAllNodes = false;
    this._applyFilterRefresh();
  }

  handleKindFilter(event) {
    this._kindFilter = event.currentTarget.dataset.kind;
    this._applyFilterRefresh();
  }

  _applyFilterRefresh() {
    if (this._activeView === "constellation") {
      this._renderConstellationFrame();
    }
  }

  _wrapLabel(label, maxCharsPerLine) {
    if (label.length <= maxCharsPerLine) return [label];
    // Split on camelCase/PascalCase boundaries for readable wrapping
    const parts = label.replace(/([a-z])([A-Z])/g, "$1 $2").split(" ");
    const lines = [];
    let current = "";
    for (const part of parts) {
      if (current && (current + part).length > maxCharsPerLine) {
        lines.push(current.trim());
        current = part;
      } else {
        current += (current ? " " : "") + part;
      }
    }
    if (current) lines.push(current.trim());
    return lines.length > 0 ? lines : [label];
  }

  _nodeMatchesFilter(node) {
    // Kind filter
    if (this._kindFilter !== "all" && node.kind !== this._kindFilter) {
      return false;
    }
    // Rule category filter
    if (this._activeFilters.length === 0) return true;
    const activeSet = new Set(this._activeFilters);
    const snippets = node.snippets || [];
    return snippets.some((s) => {
      const kw = s.ruleKeyword || this._detectRuleKeyword(s.cml || "", s.type);
      return activeSet.has(kw);
    });
  }

  _typeMatchesFilter(type) {
    if (this._kindFilter !== "all" && type.kind !== this._kindFilter) {
      return false;
    }
    if (this._activeFilters.length === 0) return true;
    const activeSet = new Set(this._activeFilters);
    const snippets = type.snippets || [];
    return snippets.some((s) => {
      const kw = s.ruleKeyword || this._detectRuleKeyword(s.cml || "", s.type);
      return activeSet.has(kw);
    });
  }
}