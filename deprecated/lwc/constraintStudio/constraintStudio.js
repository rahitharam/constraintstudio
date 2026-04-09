import { LightningElement, api, track } from 'lwc';
import getProductContext from '@salesforce/apex/ConstraintStudioController.getProductContext';

export default class ConstraintStudio extends LightningElement {
    @api recordId;
    @api objectApiName;
    @api contextDefinitionName;

    @track activeTab = 'snippets';
    @track productContext = null;

    // ==================== TAB GETTERS ====================

    get isSnippetsTab() { return this.activeTab === 'snippets'; }
    get isAttributesTab() { return this.activeTab === 'attributes'; }
    get isPropertiesTab() { return this.activeTab === 'properties'; }
    get isRelationshipsTab() { return this.activeTab === 'relationships'; }
    get isGlobalTab() { return this.activeTab === 'global'; }

    get snippetsTabClass() { return 'tab-button' + (this.isSnippetsTab ? ' active' : ''); }
    get attributesTabClass() { return 'tab-button' + (this.isAttributesTab ? ' active' : ''); }
    get propertiesTabClass() { return 'tab-button' + (this.isPropertiesTab ? ' active' : ''); }
    get relationshipsTabClass() { return 'tab-button' + (this.isRelationshipsTab ? ' active' : ''); }
    get globalTabClass() { return 'tab-button' + (this.isGlobalTab ? ' active' : ''); }

    handleTabChange(event) {
        this.activeTab = event.currentTarget.dataset.tab;
    }

    // ==================== LIFECYCLE ====================

    connectedCallback() {
        this.loadProductContext();
    }

    async loadProductContext() {
        console.log('[constraintStudio] loadProductContext start — recordId:', this.recordId, 'objectApiName:', this.objectApiName);
        try {
            const result = await getProductContext({
                recordId: this.recordId,
                objectApiName: this.objectApiName
            });
            console.log('[constraintStudio] getProductContext OK —',
                'bundleTree:', result?.bundleTree?.length ?? 'N/A',
                'productAttributes:', result?.productAttributes?.length ?? 'N/A',
                'classificationAttributes:', result?.classificationAttributes?.length ?? 'N/A',
                'variables:', result?.variables?.length ?? 'N/A'
            );
            this.productContext = result;
        } catch (error) {
            console.error('[constraintStudio] getProductContext FAILED — recordId:', this.recordId, 'error:', error);
        }
    }

    handleProductContextRefresh() {
        this.loadProductContext();
    }
}
