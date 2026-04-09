import { LightningElement, api, track } from 'lwc';
import { buildHierarchicalTree } from 'c/cmlUtils';

export default class VisualTableCard extends LightningElement {
    @api contextMap;

    @track _visualState;

    @api
    get visualState() {
        return this._visualState;
    }
    set visualState(value) {
        this._visualState = value ? JSON.parse(JSON.stringify(value)) : null;
    }

    // ==================== COMPUTED GETTERS ====================

    get tableVariant() {
        return this._visualState?.tableVariant || 'table';
    }

    get isTable() {
        return this.tableVariant === 'table';
    }

    get isUntable() {
        return this.tableVariant === 'untable';
    }

    get tableButtonVariant() {
        return this.isTable ? 'brand' : 'neutral';
    }

    get untableButtonVariant() {
        return this.isUntable ? 'destructive' : 'neutral';
    }

    get columns() {
        return (this._visualState?.columns || []).map((col, i) => ({
            ...col,
            _key: `col-${i}`,
            _index: i,
            displayLabel: col.path ? `${col.path}.${col.name}` : col.name || '(empty)',
            canRemove: (this._visualState?.columns || []).length > 2,
            selectedValue: col.name ? { lhs: col.name, lhsPath: col.path || null, dataType: '', domain: [] } : null
        }));
    }

    get rows() {
        const cols = this._visualState?.columns || [];
        return (this._visualState?.rows || []).map((row, ri) => ({
            _key: `row-${ri}`,
            _index: ri,
            cells: row.map((cell, ci) => ({
                _key: `cell-${ri}-${ci}`,
                _rowIndex: ri,
                _colIndex: ci,
                value: cell,
                columnName: cols[ci]?.name || `Col ${ci + 1}`,
                domainOptions: this._getDomainForColumn(ci)
            })),
            canRemove: (this._visualState?.rows || []).length > 1
        }));
    }

    get columnHeaders() {
        return (this._visualState?.columns || []).map((col, i) => ({
            _key: `hdr-${i}`,
            label: col.path ? `${col.path}.${col.name}` : col.name || `Col ${i + 1}`
        }));
    }

    get explanationText() {
        return this._visualState?.explanation || '';
    }

    get constraintName() {
        return this._visualState?.constraintName || '';
    }

    get hierarchicalTree() {
        return buildHierarchicalTree(this.contextMap);
    }

    // ==================== DOMAIN LOOKUP ====================

    _getDomainForColumn(colIndex) {
        const cols = this._visualState?.columns || [];
        const col = cols[colIndex];
        if (!col || !col.name) return null;

        // Look up attribute domain from contextMap
        const attrName = col.name;
        if (this.contextMap?.attributes) {
            const attr = this.contextMap.attributes.find(a => a.name === attrName);
            if (attr?.domain && attr.domain.length > 0) {
                return attr.domain.map(v => ({ label: v, value: `"${v}"` }));
            }
        }

        // Check relations for port attribute domain
        if (col.path && this.contextMap?.relations) {
            const relName = col.path.split('.')[0]?.split('[')[0];
            const rel = this.contextMap.relations[relName];
            if (rel?.attributes) {
                const attr = rel.attributes.find(a => a.name === attrName);
                if (attr?.domain && attr.domain.length > 0) {
                    return attr.domain.map(v => ({ label: v, value: `"${v}"` }));
                }
            }
        }

        return null;
    }

    // ==================== EVENT HANDLERS ====================

    handleVariantToggle(event) {
        const variant = event.currentTarget.dataset.variant;
        const updated = JSON.parse(JSON.stringify(this._visualState));
        updated.tableVariant = variant;
        this._fireVisualChange(updated);
    }

    handleColumnSelect(event) {
        const colIndex = parseInt(event.currentTarget.dataset.index, 10);
        const { lhs, lhsPath } = event.detail;
        const updated = JSON.parse(JSON.stringify(this._visualState));
        updated.columns[colIndex] = {
            name: lhs || '',
            path: lhsPath || null
        };
        this._fireVisualChange(updated);
    }

    handleRemoveColumn(event) {
        const colIndex = parseInt(event.currentTarget.dataset.index, 10);
        const updated = JSON.parse(JSON.stringify(this._visualState));
        if (updated.columns.length <= 2) return;
        updated.columns.splice(colIndex, 1);
        // Trim rows to match new column count
        updated.rows = updated.rows.map(row => {
            const newRow = [...row];
            newRow.splice(colIndex, 1);
            return newRow;
        });
        this._fireVisualChange(updated);
    }

    handleAddColumn() {
        const updated = JSON.parse(JSON.stringify(this._visualState));
        updated.columns.push({ name: '', path: null });
        // Extend all rows with an empty cell
        updated.rows = updated.rows.map(row => [...row, '']);
        this._fireVisualChange(updated);
    }

    handleCellChange(event) {
        const rowIndex = parseInt(event.target.dataset.row, 10);
        const colIndex = parseInt(event.target.dataset.col, 10);
        const value = event.target.value || event.detail?.value || '';
        const updated = JSON.parse(JSON.stringify(this._visualState));
        if (updated.rows[rowIndex]) {
            updated.rows[rowIndex][colIndex] = value;
        }
        this._fireVisualChange(updated);
    }

    handleCellComboChange(event) {
        const rowIndex = parseInt(event.target.dataset.row, 10);
        const colIndex = parseInt(event.target.dataset.col, 10);
        const value = event.detail.value || '';
        const updated = JSON.parse(JSON.stringify(this._visualState));
        if (updated.rows[rowIndex]) {
            updated.rows[rowIndex][colIndex] = value;
        }
        this._fireVisualChange(updated);
    }

    handleAddRow() {
        const updated = JSON.parse(JSON.stringify(this._visualState));
        const colCount = updated.columns.length;
        updated.rows.push(new Array(colCount).fill(''));
        this._fireVisualChange(updated);
    }

    handleRemoveRow(event) {
        const rowIndex = parseInt(event.currentTarget.dataset.index, 10);
        const updated = JSON.parse(JSON.stringify(this._visualState));
        if (updated.rows.length <= 1) return;
        updated.rows.splice(rowIndex, 1);
        this._fireVisualChange(updated);
    }

    handleExplanationChange(event) {
        const updated = JSON.parse(JSON.stringify(this._visualState));
        updated.explanation = event.target.value || '';
        this._fireVisualChange(updated);
    }

    handleConstraintNameChange(event) {
        const updated = JSON.parse(JSON.stringify(this._visualState));
        updated.constraintName = event.target.value || '';
        this._fireVisualChange(updated);
    }

    _fireVisualChange(updatedState) {
        this._visualState = updatedState;
        this.dispatchEvent(new CustomEvent('visualchange', {
            detail: updatedState
        }));
    }
}
