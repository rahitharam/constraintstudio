import { LightningElement, api } from 'lwc';
import { buildProductOptions, findRelationAttrs } from 'c/cmlUtils';
import { OPERATORS_BY_TYPE, DEFAULT_OPERATORS } from 'c/cmlConstants';

export default class VisualExpressionRow extends LightningElement {
    @api contextMap;    // { attributes: [...], groups: {...} | relations: {...} }
    @api condition = {};  // { lhs, operator, rhs, lhsPath }
    @api index = 0;
    @api showDelete = false;

    // ==================== PRODUCT DROPDOWN ====================

    get productOptions() {
        // Cache by contextMap reference to avoid rebuilding on every render
        if (this._cachedCtxRef === this.contextMap && this._cachedProductOptions) {
            return this._cachedProductOptions;
        }
        this._cachedCtxRef = this.contextMap;
        const options = [{ label: 'This Product', value: '' }];

        // Use mode-aware buildProductOptions
        const productOpts = buildProductOptions(this.contextMap, '');
        options.push(...productOpts);

        this._cachedProductOptions = options;
        return options;
    }

    get selectedProduct() {
        return this.condition.lhsPath || '';
    }

    // ==================== ATTRIBUTE DROPDOWN ====================

    get attributeOptions() {
        const attrs = this._getAttributesForProduct(this.selectedProduct);
        const options = attrs.map(a => ({
            label: a.name,
            value: a.name,
            dataType: a.dataType,
            domain: a.domain || []
        }));
        // Ensure current attribute is always present
        const current = this.condition.lhs;
        if (current && !options.find(o => o.value === current)) {
            options.push({ label: current, value: current });
        }
        return options;
    }

    get selectedAttribute() {
        return this.condition.lhs || '';
    }

    _getAttributesForProduct(productPath) {
        if (!this.contextMap) return [];
        if (!productPath) {
            return this.contextMap.attributes || [];
        }
        // Use mode-aware findRelationAttrs
        return findRelationAttrs(this.contextMap, productPath);
    }

    // ==================== OPERATOR DROPDOWN ====================

    get operatorValue() {
        return this.condition.operator || '';
    }

    get operatorOptions() {
        const selectedAttr = this._findSelectedAttribute();
        if (selectedAttr && selectedAttr.dataType) {
            const baseType = selectedAttr.dataType.toLowerCase().replace(/\(\d+\)/, '');
            return OPERATORS_BY_TYPE[baseType] || DEFAULT_OPERATORS;
        }
        const opts = [...DEFAULT_OPERATORS];
        const currentOp = this.condition.operator;
        if (currentOp && !opts.find(o => o.value === currentOp)) {
            opts.push({ label: currentOp, value: currentOp });
        }
        return opts;
    }

    // ==================== VALUE INPUT ====================

    get rhsValue() {
        return this.condition.rhs || '';
    }

    get isRhsDomain() {
        const selected = this._findSelectedAttribute();
        return selected && selected.domain && selected.domain.length > 0 && this.condition.operator !== 'in';
    }

    get rhsDomainOptions() {
        const selected = this._findSelectedAttribute();
        if (!selected || !selected.domain) return [];
        const options = selected.domain.map(v => ({ label: v, value: `"${v}"` }));
        const current = this.condition.rhs;
        if (current && !options.find(o => o.value === current)) {
            const label = current.replace(/^"(.*)"$/, '$1');
            options.push({ label, value: current });
        }
        return options;
    }

    get rhsPlaceholder() {
        if (this.condition.operator === 'in') {
            return '["val1", "val2"]';
        }
        return 'Value';
    }

    // ==================== HELPERS ====================

    _findSelectedAttribute() {
        const attrName = this.condition.lhs;
        if (!attrName) return null;
        return this.attributeOptions.find(o => o.value === attrName) || null;
    }

    // ==================== EVENT HANDLERS ====================

    handleProductChange(event) {
        const lhsPath = event.detail.value || null;
        this._fireChange({ lhs: '', lhsPath, operator: '', rhs: '' });
    }

    handleAttributeChange(event) {
        this._fireChange({
            lhs: event.detail.value,
            lhsPath: this.condition.lhsPath,
            operator: '',
            rhs: ''
        });
    }

    handleOperatorChange(event) {
        this._fireChange({
            lhs: this.condition.lhs,
            lhsPath: this.condition.lhsPath,
            operator: event.detail.value,
            rhs: this.condition.rhs || ''
        });
    }

    handleRhsChange(event) {
        const value = event.detail ? event.detail.value : event.target.value;
        this._fireChange({
            lhs: this.condition.lhs,
            lhsPath: this.condition.lhsPath,
            operator: this.condition.operator,
            rhs: value
        });
    }

    handleDelete() {
        this.dispatchEvent(new CustomEvent('deleterow', {
            detail: { index: this.index }
        }));
    }

    _fireChange(updatedCondition) {
        this.dispatchEvent(new CustomEvent('conditionchange', {
            detail: { index: this.index, condition: updatedCondition }
        }));
    }
}
