import { LightningElement, track } from 'lwc';
import { showToast } from 'c/cmlUtils';
import getSharedGlobalConstants from '@salesforce/apex/ConstraintStudioController.getSharedGlobalConstants';
import saveSharedGlobalConstantSnippet from '@salesforce/apex/ConstraintStudioController.saveSharedGlobalConstantSnippet';
import deleteCMLSnippet from '@salesforce/apex/ConstraintStudioController.deleteCMLSnippet';

const CONST_NAME_REGEX = /^[A-Z][A-Z0-9_]*$/;

export default class GlobalConstants extends LightningElement {
    @track globalConstants = [];
    @track selectedConstant = null;
    @track editConstName = '';
    @track editConstValue = '';
    @track isSaving = false;
    _cacheBuster = '';

    get isNameValid() {
        return CONST_NAME_REGEX.test(this.editConstName);
    }

    get cardTitle() {
        return `Global Constants (${this.constantCount})`;
    }

    connectedCallback() {
        this.loadGlobalConstants();
    }

    async loadGlobalConstants() {
        try {
            this._cacheBuster = Date.now().toString();
            this.globalConstants = await getSharedGlobalConstants({ cacheBuster: this._cacheBuster });
        } catch (error) {
            console.error('Error loading global constants:', error);
        }
    }

    get constantCount() {
        return this.globalConstants ? this.globalConstants.length : 0;
    }

    get constantItems() {
        if (!this.globalConstants) return [];
        return this.globalConstants.map((c) => {
            const isSelected = this.selectedConstant && this.selectedConstant.Id === c.Id;
            let itemClass = 'snippet-item';
            if (isSelected) itemClass += ' selected';
            return { id: c.Id, name: c.Label__c || c.Name, itemClass };
        });
    }

    get hasSelectedConstant() {
        return this.selectedConstant !== null;
    }

    handleItemClick(event) {
        const itemId = event.currentTarget.dataset.id;
        const c = this.globalConstants.find((x) => x.Id === itemId);
        if (!c) return;
        this.selectedConstant = c;
        this.editConstName = c.Label__c || c.Name || '';
        this.editConstValue = c.CML__c || '';
    }

    handleNameChange(event) {
        this.editConstName = event.target.value;
    }

    handleValueChange(event) {
        this.editConstValue = event.target.value;
    }

    async handleAdd() {
        try {
            await saveSharedGlobalConstantSnippet({
                snippetId: null,
                constName: 'NEW_CONSTANT',
                constValue: '0'
            });
            showToast(this, 'Success', 'Global constant created', 'success');
            await this.loadGlobalConstants();
        } catch (error) {
            showToast(this, 'Error', 'Error creating global constant: ' + (error.body?.message || error.message), 'error');
        }
    }

    async handleDelete(event) {
        const snippetId = event.currentTarget.dataset.id;
        if (!confirm('Delete this global constant?')) return;
        try {
            await deleteCMLSnippet({ snippetId });
            if (this.selectedConstant && this.selectedConstant.Id === snippetId) {
                this.selectedConstant = null;
            }
            showToast(this, 'Success', 'Global constant deleted', 'success');
            await this.loadGlobalConstants();
        } catch (error) {
            showToast(this, 'Error', 'Error deleting global constant: ' + (error.body?.message || error.message), 'error');
        }
    }

    async handleSave() {
        if (!this.selectedConstant) return;
        if (!this.isNameValid) {
            showToast(this, 'Validation Error', 'Constant name must be UPPER_CASE (letters, digits, underscores, starting with a letter).', 'error');
            return;
        }
        this.isSaving = true;
        try {
            await saveSharedGlobalConstantSnippet({
                snippetId: this.selectedConstant.Id,
                constName: this.editConstName,
                constValue: this.editConstValue
            });
            showToast(this, 'Success', 'Global constant saved', 'success');
            await this.loadGlobalConstants();
            const updated = this.globalConstants.find((x) => x.Id === this.selectedConstant.Id);
            if (updated) {
                this.selectedConstant = updated;
            }
        } catch (error) {
            showToast(this, 'Error', 'Error saving global constant: ' + (error.body?.message || error.message), 'error');
        } finally {
            this.isSaving = false;
        }
    }
}
