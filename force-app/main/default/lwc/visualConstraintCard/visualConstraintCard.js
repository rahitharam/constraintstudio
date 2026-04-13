import { LightningElement, api, track } from "lwc";
import {
  buildProductOptions,
  findRelationAttrs,
  buildHierarchicalTree
} from "c/cmlUtils";
import {
  LOGICAL_OPERATORS,
  CARDINALITY_OPERATORS,
  RULE_ACTIONS,
  STANDARD_RULE_ACTION_VALUES,
  CARD_COLORS
} from "c/cmlConstants";

function expressionRowHasNonEmptyLhs(e) {
  const el = e?.lhsElement || {};
  const mode = el.lhsMode || "attr";
  if (mode === "formula") {
    return !!(el.lhsFormula && String(el.lhsFormula).trim());
  }
  if (mode === "value") {
    return !!String(
      el.lhsLiteral !== undefined && el.lhsLiteral !== null
        ? el.lhsLiteral
        : el.lhs || ""
    ).trim();
  }
  return !!(
    (el.lhs && String(el.lhs).trim()) ||
    (el.lhsPath && String(el.lhsPath).trim())
  );
}

export default class VisualConstraintCard extends LightningElement {
  @api contextMap; // { attributes: [...], relations: {...} }
  @api snippetKeyword; // 'constraint' | 'require' | 'exclude' | 'message'
  /** Passed through to expression rows for formula-field CML autocomplete */
  @api attributeDefinitions = [];
  @api recordId;
  @api objectApiName;
  /** CML body shown in the code editor; readonly preview under Grouping Logic */
  @api previewCml = "";

  @track _visualState;
  @track whenExpanded = true;
  @track codePreviewExpanded = false;

  @api
  get visualState() {
    return this._visualState;
  }
  set visualState(value) {
    this._visualState = value ? JSON.parse(JSON.stringify(value)) : null;
  }

  // ==================== TYPE CHECKS ====================

  get isConstraint() {
    return this._visualState && this._visualState.type === "constraint";
  }

  get isRequire() {
    return this._visualState && this._visualState.type === "require";
  }

  get isArrow() {
    return this._visualState && this._visualState.type === "constraint-arrow";
  }

  get isConstraintType() {
    return this.isConstraint || this.isArrow;
  }

  get isExclude() {
    return this._visualState && this._visualState.type === "exclude";
  }

  get isMessage() {
    return this._visualState && this._visualState.type === "message";
  }

  get isSetDefault() {
    return this._visualState && this._visualState.type === "setdefault";
  }

  get isRule() {
    return (
      this._visualState &&
      (this._visualState.type === "rule" ||
        this._visualState.type === "recommend")
    );
  }

  get isRecommend() {
    return this._visualState && this._visualState.type === "recommend";
  }

  get isPreference() {
    return this._visualState && this._visualState.type === "preference";
  }

  get isTable() {
    return this._visualState && this._visualState.type === "table";
  }

  get badgeLabel() {
    if (this.isTable)
      return this._visualState.tableVariant === "untable" ? "UNTABLE" : "TABLE";
    if (this.isRequire) return "REQUIRE";
    if (this.isArrow) return "IMPLIES";
    if (this.isExclude) return "EXCLUDE";
    if (this.isMessage) return "MESSAGE";
    if (this.isSetDefault) return "SETDEFAULT";
    if (this.isRecommend) return "RECOMMEND";
    if (this.isRule) return "RULE";
    if (this.isPreference) return "PREFERENCE";
    return "CONSTRAINT";
  }

  get badgeClass() {
    if (this.isTable)
      return this._visualState.tableVariant === "untable"
        ? "card-badge untable-badge"
        : "card-badge table-badge";
    if (this.isRequire) return "card-badge require-badge";
    if (this.isExclude) return "card-badge exclude-badge";
    if (this.isMessage) return "card-badge message-badge";
    if (this.isArrow) return "card-badge arrow-badge";
    if (this.isSetDefault) return "card-badge setdefault-badge";
    if (this.isRecommend) return "card-badge recommend-badge";
    if (this.isRule) return "card-badge rule-badge";
    if (this.isPreference) return "card-badge preference-badge";
    return "card-badge constraint-badge";
  }

  // ==================== EXPRESSION MODEL (all types) ====================

  get hasExpressions() {
    if (this.isTable) return false;
    const exprs = this._visualState?.expressions;
    return exprs && exprs.length > 0;
  }

  get showAddExpression() {
    return !this.isTable;
  }

  get showGroupingLogic() {
    const t = this._visualState?.type;
    if (t === "constraint" || t === "constraint-arrow" || t === "preference")
      return true;
    // Show for any type with multiple WHEN expressions
    const exprCount = this._visualState?.expressions?.length || 0;
    return exprCount > 1;
  }

  get codePreviewChevronIcon() {
    return this.codePreviewExpanded
      ? "utility:chevrondown"
      : "utility:chevronright";
  }

  handleToggleCodePreview() {
    this.codePreviewExpanded = !this.codePreviewExpanded;
  }

  get allowGroupingArrow() {
    const t = this._visualState?.type;
    return t === "constraint" || t === "constraint-arrow" || t === "preference";
  }

  get hierarchicalTree() {
    console.log(
      "[VisualConstraintCard.hierarchicalTree] contextMap:",
      this.contextMap ? "exists" : "null",
      "contextMap keys:",
      this.contextMap ? Object.keys(this.contextMap) : "N/A",
      "relations:",
      this.contextMap?.relations
        ? Object.keys(this.contextMap.relations)
        : "N/A"
    );
    const result = buildHierarchicalTree(this.contextMap);
    console.log(
      "[VisualConstraintCard.hierarchicalTree] result length:",
      result.length
    );
    return result;
  }

  /**
   * Flat product tree for require/exclude/rule product pickers.
   * Each product is a directly selectable leaf node (no drill-in needed).
   * Selecting a product gives { lhs: '', lhsPath: 'mouse[Mouse]' }.
   */
  get productOnlyTree() {
    const options = buildProductOptions(this.contextMap, "");
    return options.map((opt, i) => ({
      id: `prod-${i}`,
      label: opt.label,
      category: "",
      isDrillable: false,
      children: [],
      value: {
        lhs: "",
        lhsPath: opt.value,
        dataType: "integer",
        domain: []
      }
    }));
  }

  // ==================== SELECTED VALUE GETTERS (for hierarchical dropdowns) ====================

  get requireTargetSelectedValue() {
    const target = this._visualState?.requireTarget;
    if (!target || !target.relation) return null;
    const path = this._buildFullPath(
      target.groupRef,
      target.relation,
      target.typeName
    );
    return { lhs: "", lhsPath: path, dataType: "integer", domain: [] };
  }

  get excludeTargetSelectedValue() {
    const target = this._visualState?.excludeTarget;
    if (!target || !target.relation) return null;
    const path = this._buildFullPath(
      target.groupRef,
      target.relation,
      target.typeName
    );
    return { lhs: "", lhsPath: path, dataType: "integer", domain: [] };
  }

  get setDefaultSelectedValue() {
    const attr = this._visualState?.attribute;
    if (!attr) return null;
    return { lhs: attr, lhsPath: null, dataType: "", domain: [] };
  }

  get ruleAttributeSelectedValue() {
    const attr = this._visualState?.ruleAttribute;
    if (!attr) return null;
    return { lhs: attr, lhsPath: null, dataType: "", domain: [] };
  }

  get ruleRelationSelectedValue() {
    const rel = this._visualState?.ruleRelation;
    const typeName = this._visualState?.ruleRelationType;
    if (!rel || !typeName) return null;
    const path = this._findRelationPath(rel, typeName);
    return {
      lhs: "",
      lhsPath: path || `${rel}[${typeName}]`,
      dataType: "integer",
      domain: []
    };
  }

  get cardStyle() {
    let colorKey = this._visualState?.type;
    if (colorKey === "table") {
      colorKey =
        this._visualState.tableVariant === "untable" ? "untable" : "table";
    }
    if (this.isRecommend) colorKey = "recommend";
    const colors = CARD_COLORS[colorKey] || CARD_COLORS.constraint;
    return `background: ${colors.bg}; border-left: 4px solid ${colors.border};`;
  }

  get expressionsWithKeys() {
    const exprs = this._visualState?.expressions || [];
    return exprs.map((e, i) => ({
      ...e,
      _key: `expr-${i}`,
      _index: i + 1 // 1-based
    }));
  }

  get showDeleteExpression() {
    return (this._visualState?.expressions?.length || 0) > 1;
  }

  get groupingLogicValue() {
    return this._visualState?.groupingLogic || "";
  }

  get expressionCount() {
    return this._visualState?.expressions?.length || 0;
  }

  handleExpressionChange(event) {
    const { index, expression } = event.detail;
    const updated = JSON.parse(JSON.stringify(this._visualState));
    updated.expressions[index - 1] = expression; // 1-based index

    // For preferences: auto-populate grouping logic when we have 2 non-empty expressions
    if (
      updated.type === "preference" &&
      (!updated.groupingLogic || updated.groupingLogic.trim() === "")
    ) {
      const nonEmptyCount = updated.expressions.filter((e) =>
        expressionRowHasNonEmptyLhs(e)
      ).length;

      if (nonEmptyCount >= 2) {
        updated.groupingLogic = "1 -> 2";
      }
    }

    this._syncExpressionsToConditions(updated);
    this._fireVisualChange(updated);
  }

  handleDeleteExpression(event) {
    const { index } = event.detail;
    const updated = JSON.parse(JSON.stringify(this._visualState));
    updated.expressions.splice(index - 1, 1); // 1-based index

    // Renumber grouping logic references
    updated.groupingLogic = _renumberGroupingLogic(
      updated.groupingLogic,
      index
    );

    // For preferences: clear grouping logic if we have less than 2 non-empty expressions
    if (updated.type === "preference") {
      const nonEmptyCount = updated.expressions.filter((e) =>
        expressionRowHasNonEmptyLhs(e)
      ).length;

      if (nonEmptyCount < 2) {
        updated.groupingLogic = "";
      }
    }

    this._syncExpressionsToConditions(updated);
    this._fireVisualChange(updated);
  }

  handleAddExpression() {
    const updated = JSON.parse(JSON.stringify(this._visualState));
    if (!updated.expressions) updated.expressions = [];
    updated.expressions.push({
      lhsElement: {
        lhs: "",
        lhsPath: null,
        dataType: "",
        domain: [],
        lhsMode: "attr",
        lhsLiteral: "",
        lhsFormula: ""
      },
      operator: "",
      rhsElement: {
        value: "",
        isAttrRef: false,
        isFormula: false,
        attrPath: null,
        attrName: ""
      }
    });
    this._syncExpressionsToConditions(updated);
    this._fireVisualChange(updated);
  }

  handleGroupingChange(event) {
    const updated = JSON.parse(JSON.stringify(this._visualState));
    updated.groupingLogic = event.detail.value;
    this._syncGroupingToConditions(updated);
    this._fireVisualChange(updated);
  }

  /**
   * Sync the expressions array back to the legacy conditions/whenConditions model
   * so that the generator can use either format.
   */
  _syncExpressionsToConditions(state) {
    if (!state.expressions) return;
    const allConds = state.expressions.map((e) => {
      const le = e.lhsElement || {};
      const mode = le.lhsMode || "attr";
      let lhs = "";
      let lhsPath = null;
      if (mode === "formula") {
        lhs = le.lhsFormula || "";
        lhsPath = null;
      } else if (mode === "value") {
        lhs =
          le.lhsLiteral !== undefined && le.lhsLiteral !== null
            ? le.lhsLiteral
            : le.lhs || "";
        lhsPath = null;
      } else {
        lhs = le.lhs || "";
        lhsPath = le.lhsPath || null;
      }
      const rhsEl = e.rhsElement || {};
      let rhs = "";
      if (rhsEl.isAttrRef) {
        const attrName = rhsEl.attrName || "";
        rhs = rhsEl.attrPath
          ? `${rhsEl.attrPath}.${attrName}`
          : attrName || rhsEl.value || "";
      } else {
        rhs = rhsEl.value || "";
      }
      return { lhs, lhsPath, operator: e.operator || "", rhs };
    });

    const t = state.type;
    const isConstraintType = t === "constraint" || t === "constraint-arrow";

    if (isConstraintType) {
      // Constraint types: expressions can split into when/then via grouping arrow
      const grouping = (state.groupingLogic || "").trim();
      if (!grouping || !grouping.includes("->")) {
        state.conditions = allConds;
        state.whenConditions = [];
        state.logicalOperator = grouping.includes("OR") ? "or" : "and";
        state.whenLogicalOperator = "and";
      } else {
        const arrowIdx = grouping.indexOf("->");
        const lhsPart = grouping.substring(0, arrowIdx).trim();
        const rhsPart = grouping.substring(arrowIdx + 2).trim();
        const lhsNums = _extractNumbers(lhsPart);
        const rhsNums = _extractNumbers(rhsPart);
        state.whenConditions = lhsNums
          .map((n) => allConds[n - 1])
          .filter(Boolean);
        state.conditions = rhsNums.map((n) => allConds[n - 1]).filter(Boolean);
        state.whenLogicalOperator = lhsPart.includes("OR") ? "or" : "and";
        state.logicalOperator = rhsPart.includes("OR") ? "or" : "and";
      }
    } else {
      // Non-constraint types: expressions = whenConditions only
      state.whenConditions = allConds;
      const grouping = (state.groupingLogic || "").trim();
      state.whenLogicalOperator = grouping.includes("OR") ? "or" : "and";
    }
  }

  _syncGroupingToConditions(state) {
    this._syncExpressionsToConditions(state);
  }

  // ==================== CONSTRAINT CONDITIONS (legacy) ====================

  get conditions() {
    if (!this._visualState || !this._visualState.conditions) return [];
    return this._visualState.conditions.map((c, i) => ({
      ...c,
      _key: `cond-${i}`,
      _index: i
    }));
  }

  get whenConditions() {
    if (!this._visualState || !this._visualState.whenConditions) return [];
    return this._visualState.whenConditions.map((c, i) => ({
      ...c,
      _key: `when-${i}`,
      _index: i
    }));
  }

  get hasWhenConditions() {
    return this.whenConditions.length > 0;
  }

  get logicalOperator() {
    return this._visualState?.logicalOperator || "and";
  }

  get whenLogicalOperator() {
    return this._visualState?.whenLogicalOperator || "and";
  }

  get logicalOperatorOptions() {
    return LOGICAL_OPERATORS;
  }

  get showConditionLogical() {
    return this.conditions.length > 1;
  }

  get showWhenLogical() {
    return this.whenConditions.length > 1;
  }

  get showDeleteCondition() {
    return this.conditions.length > 1;
  }

  get showDeleteWhen() {
    return this.whenConditions.length > 0;
  }

  get whenToggleIcon() {
    return this.whenExpanded ? "utility:chevrondown" : "utility:chevronright";
  }

  _parseProductPath(fullPath) {
    if (!fullPath) return { groupRef: "", relation: "", typeName: "" };

    const lastDotBracket = fullPath.lastIndexOf("].");
    if (lastDotBracket === -1) {
      const match = fullPath.match(/^([^[]+)\[([^\]]+)\]$/);
      if (match) {
        return { groupRef: "", relation: match[1], typeName: match[2] };
      }
    } else {
      const prefix = fullPath.substring(0, lastDotBracket + 1);
      const suffix = fullPath.substring(lastDotBracket + 2);
      const match = suffix.match(/^([^[]+)\[([^\]]+)\]$/);
      if (match) {
        return { groupRef: prefix, relation: match[1], typeName: match[2] };
      }
    }
    return { groupRef: "", relation: "", typeName: "" };
  }

  _buildFullPath(groupRef, relation, typeName) {
    if (!relation) return "";
    if (groupRef) {
      return `${groupRef}.${relation}[${typeName}]`;
    }
    return `${relation}[${typeName}]`;
  }

  // ==================== REQUIRE TARGET OPTIONS ====================

  get requireProductOptions() {
    const target = this._visualState?.requireTarget;
    const currentPath = target
      ? this._buildFullPath(target.groupRef, target.relation, target.typeName)
      : "";
    return buildProductOptions(this.contextMap, currentPath);
  }

  get requireTargetProductPath() {
    const target = this._visualState?.requireTarget;
    if (!target) return "";
    return this._buildFullPath(
      target.groupRef,
      target.relation,
      target.typeName
    );
  }

  get requireTargetOperator() {
    return this._visualState?.requireTarget?.operator || "==";
  }

  get requireTargetValue() {
    return this._visualState?.requireTarget?.value || "1";
  }

  get requireOperatorOptions() {
    return CARDINALITY_OPERATORS;
  }

  // ==================== EXCLUDE OPTIONS ====================

  get excludeProductOptions() {
    const target = this._visualState?.excludeTarget;
    const currentPath = target
      ? this._buildFullPath(target.groupRef, target.relation, target.typeName)
      : "";
    return buildProductOptions(this.contextMap, currentPath);
  }

  get excludeTargetProductPath() {
    const target = this._visualState?.excludeTarget;
    if (!target) return "";
    return this._buildFullPath(
      target.groupRef,
      target.relation,
      target.typeName
    );
  }

  get explanationText() {
    return this._visualState?.explanation || "";
  }

  // ==================== MESSAGE OPTIONS ====================

  get messageText() {
    return this._visualState?.messageText || "";
  }

  // ==================== ARROW CONSTRAINT OPTIONS ====================

  get arrowLhsProductPath() {
    const ref = this._visualState?.lhsRef;
    if (!ref) return "";
    return this._buildFullPath(ref.groupRef, ref.relation, ref.typeName);
  }

  get arrowRhsProductPath() {
    const ref = this._visualState?.rhsRef;
    if (!ref) return "";
    return this._buildFullPath(ref.groupRef, ref.relation, ref.typeName);
  }

  get arrowLhsProductOptions() {
    return buildProductOptions(this.contextMap, this.arrowLhsProductPath);
  }

  get arrowRhsProductOptions() {
    return buildProductOptions(this.contextMap, this.arrowRhsProductPath);
  }

  get hasLhsConditions() {
    const conds = this._visualState?.lhsRef?.conditions;
    return conds && conds.length > 0;
  }

  get arrowLhsConditions() {
    const conds = this._visualState?.lhsRef?.conditions || [];
    return conds.map((c, i) => ({ ...c, _key: `lhs-cond-${i}`, _index: i }));
  }

  get showDeleteLhsCondition() {
    return true;
  }

  get hasRhsConditions() {
    const conds = this._visualState?.rhsRef?.conditions;
    return conds && conds.length > 0;
  }

  get arrowRhsConditions() {
    const conds = this._visualState?.rhsRef?.conditions || [];
    return conds.map((c, i) => ({ ...c, _key: `rhs-cond-${i}`, _index: i }));
  }

  get showDeleteRhsCondition() {
    return true;
  }

  _arrowAttributeOptions(productPath) {
    const options = [];
    if (productPath) {
      const attrs = findRelationAttrs(this.contextMap, productPath);
      for (const a of attrs) {
        options.push({ label: a.name, value: a.name });
      }
    }
    // Also add root-level attributes (includes variables)
    if (this.contextMap?.attributes) {
      for (const attr of this.contextMap.attributes) {
        // Avoid duplicates
        if (!options.find((o) => o.value === attr.name)) {
          options.push({ label: attr.name, value: attr.name });
        }
      }
    }
    return options;
  }

  get arrowLhsAttrOptions() {
    return this._arrowAttributeOptions(this.arrowLhsProductPath);
  }

  get arrowRhsAttrOptions() {
    return this._arrowAttributeOptions(this.arrowRhsProductPath);
  }

  get arrowOperatorOptions() {
    return [
      { label: "==", value: "==" },
      { label: "!=", value: "!=" },
      { label: "<>", value: "<>" },
      { label: "<", value: "<" },
      { label: "<=", value: "<=" },
      { label: ">", value: ">" },
      { label: ">=", value: ">=" }
    ];
  }

  // ==================== ARROW EVENT HANDLERS ====================

  handleArrowLhsProductChange(event) {
    const updated = { ...this._visualState };
    const fullPath = event.detail.value;
    const parsed = this._parseProductPath(fullPath);
    updated.lhsRef = {
      groupRef: parsed.groupRef,
      relation: parsed.relation,
      typeName: parsed.typeName
    };
    this._fireVisualChange(updated);
  }

  handleArrowRhsProductChange(event) {
    const updated = { ...this._visualState };
    const fullPath = event.detail.value;
    const parsed = this._parseProductPath(fullPath);
    updated.rhsRef = {
      groupRef: parsed.groupRef,
      relation: parsed.relation,
      typeName: parsed.typeName
    };
    this._fireVisualChange(updated);
  }

  _updateArrowCondition(side, index, field, value) {
    const updated = { ...this._visualState };
    const ref = { ...updated[side] };
    const conditions = [...(ref.conditions || [])];
    conditions[index] = { ...conditions[index], [field]: value };
    ref.conditions = conditions;
    updated[side] = ref;
    this._fireVisualChange(updated);
  }

  handleArrowLhsConditionAttrChange(event) {
    const idx = parseInt(event.target.dataset.index, 10);
    this._updateArrowCondition("lhsRef", idx, "lhs", event.detail.value);
  }

  handleArrowLhsConditionOpChange(event) {
    const idx = parseInt(event.target.dataset.index, 10);
    this._updateArrowCondition("lhsRef", idx, "operator", event.detail.value);
  }

  handleArrowLhsConditionValueChange(event) {
    const idx = parseInt(event.target.dataset.index, 10);
    const val = event.detail ? event.detail.value : event.target.value;
    this._updateArrowCondition("lhsRef", idx, "rhs", val);
  }

  handleAddLhsCondition() {
    const updated = { ...this._visualState };
    const ref = { ...updated.lhsRef };
    ref.conditions = [
      ...(ref.conditions || []),
      { lhs: "", operator: "==", rhs: "" }
    ];
    updated.lhsRef = ref;
    this._fireVisualChange(updated);
  }

  handleRemoveLhsCondition(event) {
    const idx = parseInt(event.target.dataset.index, 10);
    const updated = { ...this._visualState };
    const ref = { ...updated.lhsRef };
    const conditions = [...(ref.conditions || [])];
    conditions.splice(idx, 1);
    ref.conditions = conditions;
    updated.lhsRef = ref;
    this._fireVisualChange(updated);
  }

  handleArrowRhsConditionAttrChange(event) {
    const idx = parseInt(event.target.dataset.index, 10);
    this._updateArrowCondition("rhsRef", idx, "lhs", event.detail.value);
  }

  handleArrowRhsConditionOpChange(event) {
    const idx = parseInt(event.target.dataset.index, 10);
    this._updateArrowCondition("rhsRef", idx, "operator", event.detail.value);
  }

  handleArrowRhsConditionValueChange(event) {
    const idx = parseInt(event.target.dataset.index, 10);
    const val = event.detail ? event.detail.value : event.target.value;
    this._updateArrowCondition("rhsRef", idx, "rhs", val);
  }

  handleAddRhsCondition() {
    const updated = { ...this._visualState };
    const ref = { ...updated.rhsRef };
    ref.conditions = [
      ...(ref.conditions || []),
      { lhs: "", operator: "==", rhs: "" }
    ];
    updated.rhsRef = ref;
    this._fireVisualChange(updated);
  }

  handleRemoveRhsCondition(event) {
    const idx = parseInt(event.target.dataset.index, 10);
    const updated = { ...this._visualState };
    const ref = { ...updated.rhsRef };
    const conditions = [...(ref.conditions || [])];
    conditions.splice(idx, 1);
    ref.conditions = conditions;
    updated.rhsRef = ref;
    this._fireVisualChange(updated);
  }

  // ==================== CONSTRAINT EVENT HANDLERS ====================

  handleConditionChange(event) {
    const { index, condition } = event.detail;
    const updated = { ...this._visualState };
    updated.conditions = [...(updated.conditions || [])];
    updated.conditions[index] = condition;
    this._fireVisualChange(updated);
  }

  handleDeleteCondition(event) {
    const { index } = event.detail;
    const updated = { ...this._visualState };
    updated.conditions = [...(updated.conditions || [])];
    updated.conditions.splice(index, 1);
    this._fireVisualChange(updated);
  }

  handleLogicalOperatorChange(event) {
    const updated = { ...this._visualState };
    updated.logicalOperator = event.detail.value;
    this._fireVisualChange(updated);
  }

  handleAddCondition() {
    const updated = { ...this._visualState };
    updated.conditions = [...(updated.conditions || [])];
    updated.conditions.push({ lhs: "", operator: "", rhs: "", lhsPath: null });
    this._fireVisualChange(updated);
  }

  // When condition handlers
  handleWhenConditionChange(event) {
    const { index, condition } = event.detail;
    const updated = { ...this._visualState };
    updated.whenConditions = [...(updated.whenConditions || [])];
    updated.whenConditions[index] = condition;
    this._fireVisualChange(updated);
  }

  handleDeleteWhenCondition(event) {
    const { index } = event.detail;
    const updated = { ...this._visualState };
    updated.whenConditions = [...(updated.whenConditions || [])];
    updated.whenConditions.splice(index, 1);
    this._fireVisualChange(updated);
  }

  handleWhenLogicalOperatorChange(event) {
    const updated = { ...this._visualState };
    updated.whenLogicalOperator = event.detail.value;
    this._fireVisualChange(updated);
  }

  handleAddWhenCondition() {
    const updated = { ...this._visualState };
    updated.whenConditions = [...(updated.whenConditions || [])];
    updated.whenConditions.push({
      lhs: "",
      operator: "",
      rhs: "",
      lhsPath: null
    });
    this._fireVisualChange(updated);
  }

  toggleWhenSection() {
    this.whenExpanded = !this.whenExpanded;
  }

  // ==================== REQUIRE TARGET HANDLERS ====================

  handleRequireProductSelect(event) {
    // From hierarchical dropdown: detail = { lhs, lhsPath, dataType, domain }
    const { lhsPath } = event.detail;
    if (!lhsPath) return;
    const updated = { ...this._visualState };
    const parsed = this._parseProductPath(lhsPath);
    updated.requireTarget = {
      ...updated.requireTarget,
      groupRef: parsed.groupRef,
      relation: parsed.relation,
      typeName: parsed.typeName
    };
    this._fireVisualChange(updated);
  }

  handleRequireProductChange(event) {
    const updated = { ...this._visualState };
    const fullPath = event.detail.value;
    const parsed = this._parseProductPath(fullPath);
    updated.requireTarget = {
      ...updated.requireTarget,
      groupRef: parsed.groupRef,
      relation: parsed.relation,
      typeName: parsed.typeName
    };
    this._fireVisualChange(updated);
  }

  handleRequireOperatorChange(event) {
    const updated = { ...this._visualState };
    updated.requireTarget = {
      ...updated.requireTarget,
      operator: event.detail.value
    };
    this._fireVisualChange(updated);
  }

  handleRequireValueChange(event) {
    const updated = { ...this._visualState };
    updated.requireTarget = {
      ...updated.requireTarget,
      value: event.target.value
    };
    this._fireVisualChange(updated);
  }

  // ==================== EXCLUDE HANDLERS ====================

  handleExcludeProductSelect(event) {
    const { lhsPath } = event.detail;
    if (!lhsPath) return;
    const updated = { ...this._visualState };
    const parsed = this._parseProductPath(lhsPath);
    updated.excludeTarget = {
      ...updated.excludeTarget,
      groupRef: parsed.groupRef,
      relation: parsed.relation,
      typeName: parsed.typeName
    };
    this._fireVisualChange(updated);
  }

  handleExcludeProductChange(event) {
    const updated = { ...this._visualState };
    const fullPath = event.detail.value;
    const parsed = this._parseProductPath(fullPath);
    updated.excludeTarget = {
      ...updated.excludeTarget,
      groupRef: parsed.groupRef,
      relation: parsed.relation,
      typeName: parsed.typeName
    };
    this._fireVisualChange(updated);
  }

  handleExplanationChange(event) {
    const updated = { ...this._visualState };
    updated.explanation = event.target.value || "";
    this._fireVisualChange(updated);
  }

  // ==================== MESSAGE HANDLERS ====================

  handleMessageTextChange(event) {
    const updated = { ...this._visualState };
    updated.messageText = event.target.value || "";
    this._fireVisualChange(updated);
  }

  // ==================== SETDEFAULT OPTIONS & HANDLERS ====================

  get setDefaultAttribute() {
    return this._visualState?.attribute || "";
  }

  get setDefaultValue() {
    return this._visualState?.defaultValue || "";
  }

  get setDefaultAttributeOptions() {
    const options = [];
    if (this.contextMap?.attributes) {
      for (const attr of this.contextMap.attributes) {
        options.push({ label: attr.name, value: attr.name });
      }
    }
    // Ensure current attribute is always present
    const current = this._visualState?.attribute;
    if (current && !options.find((o) => o.value === current)) {
      options.push({ label: current, value: current });
    }
    return options;
  }

  handleSetDefaultAttributeSelect(event) {
    const { lhs } = event.detail;
    if (!lhs) return;
    const updated = { ...this._visualState };
    updated.attribute = lhs;
    this._fireVisualChange(updated);
  }

  handleSetDefaultAttributeChange(event) {
    const updated = { ...this._visualState };
    updated.attribute = event.detail.value;
    this._fireVisualChange(updated);
  }

  handleSetDefaultValueChange(event) {
    const updated = { ...this._visualState };
    updated.defaultValue = event.target.value || "";
    this._fireVisualChange(updated);
  }

  // ==================== RULE OPTIONS & HANDLERS ====================

  get isRuleCustomAction() {
    return this._visualState?.ruleIsCustom === true;
  }

  get isRuleStandardAction() {
    return !this.isRuleCustomAction;
  }

  get ruleAction() {
    return this._visualState?.ruleAction || "HIDE";
  }

  get ruleActionOptions() {
    // Exclude RECOMMEND from the Rule section dropdown
    let options = RULE_ACTIONS.filter((a) => a.value !== "RECOMMEND");
    const current = this._visualState?.ruleAction;
    if (current && !STANDARD_RULE_ACTION_VALUES.has(current)) {
      options.push({ label: current, value: current });
    }
    options.push({ label: "Custom Action...", value: "__custom__" });
    return options;
  }

  get ruleTargetType() {
    return this._visualState?.ruleTargetType || "attribute";
  }

  get ruleTargetTypeOptions() {
    const options = [{ label: "Attribute", value: "attribute" }];
    if (this._hasChildProducts()) {
      options.push({ label: "Product Component", value: "relation" });
    }
    options.push({ label: "Type", value: "type" });
    return options;
  }

  get isRuleTargetAttribute() {
    return this.ruleTargetType === "attribute";
  }

  get isRuleTargetRelation() {
    return this.ruleTargetType === "relation";
  }

  get isRuleTargetType() {
    return this.ruleTargetType === "type";
  }

  _hasChildProducts() {
    if (this.contextMap?.relations) {
      return Object.keys(this.contextMap.relations).length > 0;
    }
    return false;
  }

  get ruleAttribute() {
    return this._visualState?.ruleAttribute || "";
  }

  get ruleAttributeOptions() {
    const options = [];
    if (this.contextMap?.attributes) {
      for (const attr of this.contextMap.attributes) {
        options.push({ label: attr.name, value: attr.name });
      }
    }
    const current = this._visualState?.ruleAttribute;
    if (current && !options.find((o) => o.value === current)) {
      options.push({ label: current, value: current });
    }
    return options;
  }

  get ruleValues() {
    const vals = this._visualState?.ruleValues || [];
    return vals.map((v, i) => ({
      label: v,
      value: v,
      _key: `rv-${i}`,
      _index: i
    }));
  }

  get hasRuleValues() {
    return this.ruleValues.length > 0;
  }

  get ruleValueDomainOptions() {
    const selected = new Set(this._visualState?.ruleValues || []);
    const options = [];
    const attrName = this._visualState?.ruleAttribute;
    if (attrName && this.contextMap?.attributes) {
      const attr = this.contextMap.attributes.find((a) => a.name === attrName);
      if (attr?.domain) {
        for (const val of attr.domain) {
          if (!selected.has(val)) {
            options.push({ label: val, value: val });
          }
        }
      }
    }
    return options;
  }

  get hasRuleValueOptions() {
    return this.ruleValueDomainOptions.length > 0;
  }

  // --- Type-only scope (for recommend "type", "typeName") ---

  get ruleTypeName() {
    return this._visualState?.ruleRelationType || "";
  }

  get ruleTypeNameOptions() {
    const options = [];
    if (this.contextMap?.relations) {
      for (const rel of Object.values(this.contextMap.relations)) {
        if (rel.typeName && !options.find((o) => o.value === rel.typeName)) {
          options.push({ label: rel.typeName, value: rel.typeName });
        }
      }
    }
    const current = this.ruleTypeName;
    if (current && !options.find((o) => o.value === current)) {
      options.push({ label: current, value: current });
    }
    return options;
  }

  // --- Relation target options (immediate children only) ---

  get ruleRelationProductPath() {
    const rel = this._visualState?.ruleRelation;
    const typeName = this._visualState?.ruleRelationType;
    if (!rel || !typeName) return "";
    return this._findRelationPath(rel, typeName);
  }

  _findRelationPath(relName, typeName) {
    if (!this.contextMap?.relations) return "";
    const rel = this.contextMap.relations[relName];
    if (rel && rel.typeName === typeName) {
      return `${relName}[${typeName}]`;
    }
    return "";
  }

  get ruleRelationOptions() {
    const options = [];
    if (this.contextMap?.relations) {
      for (const relName of Object.keys(this.contextMap.relations)) {
        const rel = this.contextMap.relations[relName];
        const fullPath = `${relName}[${rel.typeName}]`;
        options.push({ label: rel.typeName, value: fullPath });
      }
    }
    const currentPath = this.ruleRelationProductPath;
    if (currentPath && !options.find((o) => o.value === currentPath)) {
      options.push({ label: currentPath, value: currentPath });
    }
    return options;
  }

  // --- Custom action key-value pairs ---

  get ruleCustomArgs() {
    return (this._visualState?.ruleCustomArgs || []).map((arg, i) => ({
      ...arg,
      _key: `ca-${i}`,
      _index: i
    }));
  }

  get hasRuleCustomArgs() {
    return this.ruleCustomArgs.length > 0;
  }

  get ruleCustomActionName() {
    return this._visualState?.ruleAction || "";
  }

  // --- Message (for standard actions) ---

  get ruleMessage() {
    return this._visualState?.ruleMessage || "";
  }

  // --- Event handlers ---

  handleRuleActionChange(event) {
    const val = event.detail.value;
    const updated = { ...this._visualState };
    if (val === "__custom__") {
      updated.ruleAction = "";
      updated.ruleIsCustom = true;
      updated.ruleCustomArgs = [{ key: "", value: "" }];
      updated.ruleTargetType = "";
      updated.ruleAttribute = "";
      updated.ruleValues = [];
      updated.ruleRelation = "";
      updated.ruleRelationType = "";
      updated.ruleMessage = "";
    } else {
      updated.ruleAction = val;
      if (updated.ruleIsCustom) {
        updated.ruleIsCustom = false;
        updated.ruleCustomArgs = [];
        updated.ruleTargetType = "attribute";
      }
    }
    this._fireVisualChange(updated);
  }

  handleRuleTargetTypeChange(event) {
    const updated = { ...this._visualState };
    updated.ruleTargetType = event.detail.value;
    updated.ruleAttribute = "";
    updated.ruleValues = [];
    updated.ruleRelation = "";
    updated.ruleRelationType = "";
    this._fireVisualChange(updated);
  }

  handleRuleAttributeSelect(event) {
    const { lhs } = event.detail;
    if (!lhs) return;
    const updated = { ...this._visualState };
    updated.ruleAttribute = lhs;
    updated.ruleValues = [];
    this._fireVisualChange(updated);
  }

  handleRuleAttributeChange(event) {
    const updated = { ...this._visualState };
    updated.ruleAttribute = event.detail.value;
    updated.ruleValues = [];
    this._fireVisualChange(updated);
  }

  handleRuleRelationSelect(event) {
    const { lhsPath } = event.detail;
    if (!lhsPath) return;
    const updated = { ...this._visualState };
    const parsed = this._parseProductPath(lhsPath);
    updated.ruleRelation = parsed.relation;
    updated.ruleRelationType = parsed.typeName;
    this._fireVisualChange(updated);
  }

  handleRuleRelationChange(event) {
    const updated = { ...this._visualState };
    const fullPath = event.detail.value;
    const parsed = this._parseProductPath(fullPath);
    updated.ruleRelation = parsed.relation;
    updated.ruleRelationType = parsed.typeName;
    this._fireVisualChange(updated);
  }

  handleRuleTypeNameChange(event) {
    const updated = { ...this._visualState };
    updated.ruleRelationType = event.detail.value;
    this._fireVisualChange(updated);
  }

  handleRuleMessageChange(event) {
    const updated = { ...this._visualState };
    updated.ruleMessage = event.detail.value;
    this._fireVisualChange(updated);
  }

  handleAddRuleValue(event) {
    const val = event.detail.value;
    if (!val) return;
    const updated = { ...this._visualState };
    updated.ruleValues = [...(updated.ruleValues || []), val];
    this._fireVisualChange(updated);
  }

  handleRemoveRuleValue(event) {
    const idx = parseInt(event.target.dataset.index, 10);
    const updated = { ...this._visualState };
    updated.ruleValues = [...(updated.ruleValues || [])];
    updated.ruleValues.splice(idx, 1);
    this._fireVisualChange(updated);
  }

  handleRuleCustomActionNameChange(event) {
    const updated = { ...this._visualState };
    updated.ruleAction = event.detail.value;
    this._fireVisualChange(updated);
  }

  handleRuleCustomArgKeyChange(event) {
    const idx = parseInt(event.target.dataset.index, 10);
    const updated = { ...this._visualState };
    updated.ruleCustomArgs = [...(updated.ruleCustomArgs || [])];
    updated.ruleCustomArgs[idx] = {
      ...updated.ruleCustomArgs[idx],
      key: event.detail.value
    };
    this._fireVisualChange(updated);
  }

  handleRuleCustomArgValueChange(event) {
    const idx = parseInt(event.target.dataset.index, 10);
    const updated = { ...this._visualState };
    updated.ruleCustomArgs = [...(updated.ruleCustomArgs || [])];
    updated.ruleCustomArgs[idx] = {
      ...updated.ruleCustomArgs[idx],
      value: event.detail.value
    };
    this._fireVisualChange(updated);
  }

  handleAddRuleCustomArg() {
    const updated = { ...this._visualState };
    updated.ruleCustomArgs = [
      ...(updated.ruleCustomArgs || []),
      { key: "", value: "" }
    ];
    this._fireVisualChange(updated);
  }

  handleRemoveRuleCustomArg(event) {
    const idx = parseInt(event.target.dataset.index, 10);
    const updated = { ...this._visualState };
    updated.ruleCustomArgs = [...(updated.ruleCustomArgs || [])];
    updated.ruleCustomArgs.splice(idx, 1);
    this._fireVisualChange(updated);
  }

  handleSwitchToStandardAction() {
    const updated = { ...this._visualState };
    updated.ruleIsCustom = false;
    updated.ruleAction = "HIDE";
    updated.ruleCustomArgs = [];
    updated.ruleTargetType = "attribute";
    this._fireVisualChange(updated);
  }

  // ==================== TABLE HANDLERS ====================

  handleTableVisualChange(event) {
    this._fireVisualChange(event.detail);
  }

  // ==================== PREFERENCE OPTIONS & HANDLERS ====================
  // Preferences use the same expressions + grouping logic pattern as constraints
  // No special handling needed - handled by shared expression logic above

  // ==================== FIRE CHANGE ====================

  _fireVisualChange(updatedState) {
    this._visualState = updatedState;
    this.dispatchEvent(
      new CustomEvent("visualchange", {
        detail: updatedState
      })
    );
  }
}

/**
 * Extract all integer references from a grouping logic part.
 * e.g. "(1 AND 2)" → [1, 2]
 */
function _extractNumbers(text) {
  const matches = text.match(/\d+/g);
  return matches ? matches.map(Number) : [];
}

/**
 * Renumber grouping logic references after deleting an expression.
 * @param {string} logic - e.g. "(1 AND 2) -> 3"
 * @param {number} deletedIndex - 1-based index that was deleted
 * @returns {string} renumbered logic
 */
function _renumberGroupingLogic(logic, deletedIndex) {
  if (!logic) return "";
  return logic
    .replace(/\d+/g, (match) => {
      const num = parseInt(match, 10);
      if (num === deletedIndex) return ""; // removed
      if (num > deletedIndex) return String(num - 1);
      return match;
    })
    .replace(/\s{2,}/g, " ")
    .trim();
}
