import { LightningElement, api } from 'lwc';
import { OPERATORS_BY_TYPE, DEFAULT_OPERATORS } from 'c/cmlConstants';

export default class ExpressionElement extends LightningElement {
    @api expression; // { lhsElement: { lhs, lhsPath, dataType, domain }, operator, rhsElement: { value, isAttrRef, attrPath, attrName }, protectLhs, protectRhs }
    @api index = 1;  // 1-based expression number
    @api tree = [];   // hierarchical tree for LHS and RHS attr dropdowns
    @api contextMap;  // for resolving RHS options
    @api showDelete = false;
    @api showProtect = false;

    // ==================== COMPUTED ====================

    connectedCallback() {
        console.log('[ExpressionElement] connected, tree length:', (this.tree || []).length,
            'tree items:', (this.tree || []).map(n => n?.label));
    }

    get badgeLabel() {
        return String(this.index);
    }

    get operatorOptions() {
        const dt = this.expression?.lhsElement?.dataType;
        if (dt) {
            const baseType = dt.toLowerCase().replace(/\(\d+\)/, '');
            return OPERATORS_BY_TYPE[baseType] || DEFAULT_OPERATORS;
        }
        const opts = [...DEFAULT_OPERATORS];
        const currentOp = this.expression?.operator;
        if (currentOp && !opts.find(o => o.value === currentOp)) {
            opts.push({ label: currentOp, value: currentOp });
        }
        return opts;
    }

    get operatorValue() {
        return this.expression?.operator || '';
    }

    get lhsElement() {
        return this.expression?.lhsElement || { lhs: '', lhsPath: null, dataType: '', domain: [] };
    }

    // ==================== RHS MODE ====================

    get isRhsAttr() {
        return this.expression?.rhsElement?.isAttrRef === true;
    }

    get isRhsDomain() {
        if (this.isRhsAttr) return false;
        const domain = this.expression?.lhsElement?.domain;
        return domain && domain.length > 0 && this.expression?.operator !== 'in';
    }

    get isRhsFreeText() {
        return !this.isRhsAttr && !this.isRhsDomain;
    }

    get rhsValueModeClass() {
        return `rhs-mode-btn${this.isRhsAttr ? '' : ' active'}`;
    }

    get rhsAttrModeClass() {
        return `rhs-mode-btn${this.isRhsAttr ? ' active' : ''}`;
    }

    // Selected value shape for the RHS hierarchical dropdown
    get rhsAttrSelectedValue() {
        const rhsEl = this.expression?.rhsElement;
        if (!rhsEl?.isAttrRef) return null;
        return {
            lhs: rhsEl.attrName || '',
            lhsPath: rhsEl.attrPath || null,
            dataType: '',
            domain: []
        };
    }

    // ==================== VALUE MODE RHS ====================

    get domainOptions() {
        const domain = this.expression?.lhsElement?.domain || [];
        const options = domain.map(v => ({ label: v, value: `"${v}"` }));
        const current = this.expression?.rhsElement?.value;
        if (current && !options.find(o => o.value === current)) {
            const label = current.replace(/^"(.*)"$/, '$1');
            options.push({ label, value: current });
        }
        return options;
    }

    get rhsDisplayValue() {
        return this.expression?.rhsElement?.value || '';
    }

    get rhsPlaceholder() {
        if (this.expression?.operator === 'in') {
            return '["val1", "val2"]';
        }
        return 'Value';
    }

    get isProtectLhs() {
        return this.expression?.protectLhs === true;
    }

    get isProtectRhs() {
        return this.expression?.protectRhs === true;
    }

    // ==================== EVENT HANDLERS ====================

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

    handleLhsSelect(event) {
        const selected = event.detail; // { lhs, lhsPath, dataType, domain }
        const updated = this._cloneExpression();
        updated.lhsElement = { ...selected };
        // Reset operator and rhs when LHS changes
        updated.operator = '';
        updated.rhsElement = { value: '', isAttrRef: false, attrPath: null, attrName: '' };
        this._fireChange(updated);
    }

    handleOperatorChange(event) {
        const updated = this._cloneExpression();
        updated.operator = event.detail.value;
        this._fireChange(updated);
    }

    handleRhsDomainChange(event) {
        const updated = this._cloneExpression();
        updated.rhsElement = { value: event.detail.value, isAttrRef: false, attrPath: null, attrName: '' };
        this._fireChange(updated);
    }

    handleRhsTextChange(event) {
        const updated = this._cloneExpression();
        const val = event.detail ? event.detail.value : event.target.value;
        updated.rhsElement = { value: val, isAttrRef: false, attrPath: null, attrName: '' };
        this._fireChange(updated);
    }

    handleRhsValueMode() {
        if (!this.isRhsAttr) return;
        const updated = this._cloneExpression();
        updated.rhsElement = { value: '', isAttrRef: false, attrPath: null, attrName: '' };
        this._fireChange(updated);
    }

    handleRhsAttrMode() {
        if (this.isRhsAttr) return;
        const updated = this._cloneExpression();
        updated.rhsElement = { value: '', isAttrRef: true, attrPath: null, attrName: '' };
        this._fireChange(updated);
    }

    handleRhsAttrSelect(event) {
        const { lhs, lhsPath } = event.detail;
        const updated = this._cloneExpression();
        const attrPath = lhsPath || null;
        const attrName = lhs || '';
        const value = attrPath ? `${attrPath}.${attrName}` : attrName;
        updated.rhsElement = { value, isAttrRef: true, attrPath, attrName };
        this._fireChange(updated);
    }

    handleDelete() {
        this.dispatchEvent(new CustomEvent('deleteexpression', {
            detail: { index: this.index }
        }));
    }

    // ==================== HELPERS ====================

    _cloneExpression() {
        return JSON.parse(JSON.stringify(this.expression || {
            lhsElement: { lhs: '', lhsPath: null, dataType: '', domain: [] },
            operator: '',
            rhsElement: { value: '', isAttrRef: false, attrPath: null, attrName: '' }
        }));
    }

    _fireChange(updated) {
        this.dispatchEvent(new CustomEvent('expressionchange', {
            detail: { index: this.index, expression: updated }
        }));
    }
}
