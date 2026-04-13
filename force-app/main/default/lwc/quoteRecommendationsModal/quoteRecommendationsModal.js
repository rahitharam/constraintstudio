import LightningModal from 'lightning/modal';
import { api, track } from 'lwc';
import runRules from '@salesforce/apex/RC_RunConfigRulesController.runRules';
import getProductsByIds from '@salesforce/apex/RC_ProductRecommendationsController.getProductsByIds';

export default class QuoteRecommendationsModal extends LightningModal {
  @api recordId;
  @track rows = [];
  loading = true;
  error;
  selectedIds = new Set();

  columns = [
    { label: 'Product Code', fieldName: 'productCode', type: 'text' },
    { label: 'Name', fieldName: 'name', type: 'text' },
    { label: 'Description', fieldName: 'description', type: 'text', wrapText: true }
  ];
  get hasRows() { return Array.isArray(this.rows) && this.rows.length > 0; }
  get saveDisabled() { return !this.selectedIds.size; }

  connectedCallback() { this.loadRecommendations(); }

  async loadRecommendations() {
    this.loading = true; this.error = undefined;
    try {
      const res = await runRules({ quoteId: this.recordId });
      const productIds = Array.isArray(res?.productIds) ? res.productIds : [];
      this.rows = productIds.length ? await getProductsByIds({ productIds }) : [];
    } catch (e) {
      // eslint-disable-next-line no-console
      console.error(e);
      this.error = e?.body?.message || e?.message || 'Unexpected error loading recommendations.';
      this.rows = [];
    } finally {
      this.loading = false;
    }
  }
  handleRowSelection(e) { this.selectedIds = new Set((e.detail.selectedRows||[]).map(r=>r.id)); }
  handleCancel() { this.close({ action: 'cancel' }); }
  handleSave() {
    // TODO: wire Place Sales Transaction later
    this.close({ action: 'save', selectedIds: Array.from(this.selectedIds) });
  }
}