import { LightningElement, api } from "lwc";
import { OPERATORS_BY_TYPE, DEFAULT_OPERATORS } from "c/cmlConstants";
import getPicklistValues from "@salesforce/apex/ConstraintStudioController.getPicklistValues";
import getContextualProducts from "@salesforce/apex/ConstraintStudioController.getContextualProducts";

export default class ExpressionElement extends LightningElement {
  @api expression; // { lhsElement: { lhsMode, lhsLiteral, lhsFormula, ... }, operator, rhsElement: { value, isAttrRef, isFormula, ... }, protectLhs, protectRhs }
  @api index = 1; // 1-based expression number
  @api tree = []; // hierarchical tree for LHS and RHS attr dropdowns
  @api contextMap; // for resolving RHS options
  /** Same shape as snippets code editor — bracket / ID completion */
  @api attributeDefinitions = [];
  /** Record page context for server picklists (optional) */
  @api recordId;
  @api objectApiName;
  @api showDelete = false;
  @api showProtect = false;

  get badgeLabel() {
    return String(this.index);
  }

  /** Stored lhsMode from model (attr | formula | value). */
  get lhsModeStored() {
    return this.expression?.lhsElement?.lhsMode || "attr";
  }

  get isLhsAttr() {
    return this.lhsModeStored === "attr";
  }

  /** Formula editor: formula mode, or legacy value-LHS (no Value toggle on left). */
  get isLhsFormula() {
    return this.lhsModeStored === "formula" || this.lhsModeStored === "value";
  }

  get lhsAttrModeClass() {
    return `element-mode-btn${this.isLhsAttr ? " active" : ""}`;
  }

  get lhsFormulaModeClass() {
    return `element-mode-btn${this.isLhsFormula ? " active" : ""}`;
  }

  get lhsElementForDropdown() {
    const el = this.expression?.lhsElement || {};
    return {
      lhs: el.lhs || "",
      lhsPath: el.lhsPath || null,
      dataType: el.dataType || "",
      domain: el.domain || []
    };
  }

  get lhsFormulaDisplay() {
    const le = this.expression?.lhsElement || {};
    if (le.lhsMode === "value") {
      if (le.lhsLiteral !== undefined && le.lhsLiteral !== null) {
        return String(le.lhsLiteral);
      }
      return String(le.lhs || "");
    }
    return String(le.lhsFormula || "");
  }

  get operatorOptions() {
    if (!this.isLhsAttr) {
      const opts = [...DEFAULT_OPERATORS];
      const currentOp = this.expression?.operator;
      if (currentOp && !opts.find((o) => o.value === currentOp)) {
        opts.push({ label: currentOp, value: currentOp });
      }
      return opts;
    }
    const dt = this.expression?.lhsElement?.dataType;
    if (dt) {
      const baseType = dt.toLowerCase().replace(/\(\d+\)/, "");
      return OPERATORS_BY_TYPE[baseType] || DEFAULT_OPERATORS;
    }
    const opts = [...DEFAULT_OPERATORS];
    const currentOp = this.expression?.operator;
    if (currentOp && !opts.find((o) => o.value === currentOp)) {
      opts.push({ label: currentOp, value: currentOp });
    }
    return opts;
  }

  get operatorValue() {
    return this.expression?.operator || "";
  }

  // ==================== RHS MODE ====================

  get isRhsAttr() {
    return this.expression?.rhsElement?.isAttrRef === true;
  }

  get isRhsFormula() {
    return this.expression?.rhsElement?.isFormula === true;
  }

  get isRhsDomain() {
    if (this.isRhsAttr || this.isRhsFormula) return false;
    const domain = this.expression?.lhsElement?.domain;
    return domain && domain.length > 0 && this.expression?.operator !== "in";
  }

  get isRhsFreeText() {
    return !this.isRhsAttr && !this.isRhsFormula && !this.isRhsDomain;
  }

  get rhsValueModeClass() {
    return `element-mode-btn${!this.isRhsAttr && !this.isRhsFormula ? " active" : ""}`;
  }

  get rhsAttrModeClass() {
    return `element-mode-btn${this.isRhsAttr ? " active" : ""}`;
  }

  get rhsFormulaModeClass() {
    return `element-mode-btn${this.isRhsFormula ? " active" : ""}`;
  }

  get rhsAttrSelectedValue() {
    const rhsEl = this.expression?.rhsElement;
    if (!rhsEl?.isAttrRef) return null;
    return {
      lhs: rhsEl.attrName || "",
      lhsPath: rhsEl.attrPath || null,
      dataType: "",
      domain: []
    };
  }

  get domainOptions() {
    const domain = this.expression?.lhsElement?.domain || [];
    const options = domain.map((v) => ({ label: v, value: `"${v}"` }));
    const current = this.expression?.rhsElement?.value;
    if (current && !options.find((o) => o.value === current)) {
      const label = current.replace(/^"(.*)"$/, "$1");
      options.push({ label, value: current });
    }
    return options;
  }

  get rhsDisplayValue() {
    return this.expression?.rhsElement?.value || "";
  }

  get rhsPlaceholder() {
    if (this.expression?.operator === "in") {
      return '["val1", "val2"]';
    }
    return "Value";
  }

  get isProtectLhs() {
    return this.expression?.protectLhs === true;
  }

  get isProtectRhs() {
    return this.expression?.protectRhs === true;
  }

  handleProtectLhsChange(event) {
    const updated = this._cloneExpression();
    updated.protectLhs = event.target.checked;
    this._fireChange(updated);
  }

  handleProtectRhsChange(event) {
    const updated = this._cloneExpression();
    updated.protectRhs = event.target.checked;
    this._fireChange(updated);
  }

  handleLhsAttrMode() {
    if (this.lhsModeStored === "attr") return;
    const updated = this._cloneExpression();
    updated.lhsElement = {
      lhs: "",
      lhsPath: null,
      dataType: "",
      domain: [],
      lhsMode: "attr",
      lhsLiteral: "",
      lhsFormula: ""
    };
    updated.operator = "";
    updated.rhsElement = {
      value: "",
      isAttrRef: false,
      isFormula: false,
      attrPath: null,
      attrName: ""
    };
    this._fireChange(updated);
  }

  handleLhsFormulaMode() {
    if (this.lhsModeStored === "formula") return;
    const updated = this._cloneExpression();
    const le = updated.lhsElement || {};
    const fromValue =
      le.lhsMode === "value"
        ? String(
            le.lhsLiteral !== undefined && le.lhsLiteral !== null
              ? le.lhsLiteral
              : le.lhs || ""
          )
        : "";
    updated.lhsElement = {
      lhs: "",
      lhsPath: null,
      dataType: "",
      domain: [],
      lhsMode: "formula",
      lhsLiteral: "",
      lhsFormula: le.lhsFormula || fromValue
    };
    updated.operator = "";
    updated.rhsElement = {
      value: "",
      isAttrRef: false,
      isFormula: false,
      attrPath: null,
      attrName: ""
    };
    this._fireChange(updated);
  }

  handleLhsSelect(event) {
    const selected = event.detail;
    const updated = this._cloneExpression();
    updated.lhsElement = {
      ...selected,
      lhsMode: "attr",
      lhsLiteral: "",
      lhsFormula: ""
    };
    updated.operator = "";
    updated.rhsElement = {
      value: "",
      isAttrRef: false,
      isFormula: false,
      attrPath: null,
      attrName: ""
    };
    this._fireChange(updated);
  }

  handleLhsFormulaEditorChange(event) {
    const val = event.detail?.value ?? "";
    const updated = this._cloneExpression();
    updated.lhsElement = {
      ...(updated.lhsElement || {}),
      lhsMode: "formula",
      lhsFormula: val,
      lhsLiteral: "",
      lhs: "",
      lhsPath: null,
      dataType: "",
      domain: []
    };
    this._fireChange(updated);
  }

  handleRhsFormulaEditorChange(event) {
    const val = event.detail?.value ?? "";
    const updated = this._cloneExpression();
    updated.rhsElement = {
      value: val,
      isAttrRef: false,
      isFormula: true,
      attrPath: null,
      attrName: ""
    };
    this._fireChange(updated);
  }

  _formulaEditorBySlot(slot) {
    return this.template.querySelector(`c-cml-code-editor[data-slot="${slot}"]`);
  }

  async handleLhsFormulaPicklistRequest(event) {
    await this._handleFormulaPicklist(event, "lhs-formula");
  }

  async handleRhsFormulaPicklistRequest(event) {
    await this._handleFormulaPicklist(event, "rhs-formula");
  }

  async _handleFormulaPicklist(event, slot) {
    if (!this.recordId || !this.objectApiName) return;
    const { attributeName } = event.detail || {};
    if (!attributeName) return;
    try {
      const picklistValues = await getPicklistValues({
        recordId: this.recordId,
        objectApiName: this.objectApiName,
        attributeName
      });
      this._formulaEditorBySlot(slot)?.showContextualSuggestions(picklistValues);
    } catch (e) {
      // eslint-disable-next-line no-console
      console.error("[ExpressionElement] getPicklistValues:", e);
    }
  }

  async handleLhsFormulaContextRequest(event) {
    await this._handleFormulaContext(event, "lhs-formula");
  }

  async handleRhsFormulaContextRequest(event) {
    await this._handleFormulaContext(event, "rhs-formula");
  }

  async _handleFormulaContext(event, slot) {
    const { contextValue } = event.detail || {};
    if (!contextValue) return;
    let contextId;
    let contextType;
    if (contextValue.startsWith("REL_ProductComponentGroup_")) {
      contextId = contextValue.replace("REL_ProductComponentGroup_", "");
      contextType = "ProductComponentGroup";
    } else if (contextValue.startsWith("REL_ProductRelatedComponent_")) {
      contextId = contextValue.replace("REL_ProductRelatedComponent_", "");
      contextType = "ProductRelatedComponent";
    } else {
      return;
    }
    try {
      const contextualProducts = await getContextualProducts({
        contextId,
        contextType
      });
      this._formulaEditorBySlot(slot)?.showContextualSuggestions(
        contextualProducts
      );
    } catch (e) {
      // eslint-disable-next-line no-console
      console.error("[ExpressionElement] getContextualProducts:", e);
    }
  }

  handleOperatorChange(event) {
    const updated = this._cloneExpression();
    updated.operator = event.detail.value;
    this._fireChange(updated);
  }

  handleRhsDomainChange(event) {
    const updated = this._cloneExpression();
    updated.rhsElement = {
      value: event.detail.value,
      isAttrRef: false,
      isFormula: false,
      attrPath: null,
      attrName: ""
    };
    this._fireChange(updated);
  }

  handleRhsTextChange(event) {
    const updated = this._cloneExpression();
    const val = event.detail ? event.detail.value : event.target.value;
    updated.rhsElement = {
      value: val,
      isAttrRef: false,
      isFormula: false,
      attrPath: null,
      attrName: ""
    };
    this._fireChange(updated);
  }

  handleRhsValueMode() {
    if (!this.isRhsAttr && !this.isRhsFormula) return;
    const updated = this._cloneExpression();
    updated.rhsElement = {
      value: "",
      isAttrRef: false,
      isFormula: false,
      attrPath: null,
      attrName: ""
    };
    this._fireChange(updated);
  }

  handleRhsAttrMode() {
    if (this.isRhsAttr) return;
    const updated = this._cloneExpression();
    updated.rhsElement = {
      value: "",
      isAttrRef: true,
      isFormula: false,
      attrPath: null,
      attrName: ""
    };
    this._fireChange(updated);
  }

  handleRhsFormulaMode() {
    if (this.isRhsFormula) return;
    const updated = this._cloneExpression();
    const prev = updated.rhsElement?.value || "";
    updated.rhsElement = {
      value: prev,
      isAttrRef: false,
      isFormula: true,
      attrPath: null,
      attrName: ""
    };
    this._fireChange(updated);
  }

  handleRhsAttrSelect(event) {
    const { lhs, lhsPath } = event.detail;
    const updated = this._cloneExpression();
    const attrPath = lhsPath || null;
    const attrName = lhs || "";
    const value = attrPath ? `${attrPath}.${attrName}` : attrName;
    updated.rhsElement = {
      value,
      isAttrRef: true,
      isFormula: false,
      attrPath,
      attrName
    };
    this._fireChange(updated);
  }

  handleDelete() {
    this.dispatchEvent(
      new CustomEvent("deleteexpression", {
        detail: { index: this.index }
      })
    );
  }

  _cloneExpression() {
    return JSON.parse(
      JSON.stringify(
        this.expression || {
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
        }
      )
    );
  }

  _fireChange(updated) {
    this.dispatchEvent(
      new CustomEvent("expressionchange", {
        detail: { index: this.index, expression: updated }
      })
    );
  }
}
