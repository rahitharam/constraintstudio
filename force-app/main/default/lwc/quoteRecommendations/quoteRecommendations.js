import { LightningElement, api, track, wire } from 'lwc';
import { CloseActionScreenEvent } from 'lightning/actions';
import { CurrentPageReference } from 'lightning/navigation';
import runRules from '@salesforce/apex/RC_RunConfigRulesController.runRules';
import getProductsByIds from '@salesforce/apex/RC_ProductRecommendationsController.getProductsByIds';

export default class QuoteRecommendations extends LightningElement {
  @api recordId;              // passed by Quick Action (when ready)
  _recordIdFromPage;          // fallback from URL state
  initialized = false;

  @track rows = [];           // [{ id, name }]
  loading = true;
  error;

  // Fallback: capture record id from page state if needed
  @wire(CurrentPageReference)
  captureRef(ref) {
    if (!ref) return;
    this._recordIdFromPage =
      ref.state?.recordId ||
      ref.state?.c__recordId ||
      ref.attributes?.recordId ||
      this._recordIdFromPage;
  }

  get effectiveRecordId() {
    return this.recordId || this._recordIdFromPage;
  }

  get hasRows() {
    return !this.loading && Array.isArray(this.rows) && this.rows.length > 0;
  }

  // Wait until a recordId exists before loading
  renderedCallback() {
    if (this.initialized) return;
    const id = this.effectiveRecordId;
    if (id) {
      this.initialized = true;
      this.loadRecommendations(id);
    }
  }

  async loadRecommendations(id) {
    this.loading = true;
    this.error = undefined;
    try {
      const res = await runRules({ quoteId: id });
      const productIds = Array.isArray(res?.productIds) ? res.productIds : [];
      if (!productIds.length) {
        this.rows = [];
        return;
      }
      const products = await getProductsByIds({ productIds });
      this.rows = (products || []).map(p => ({ id: p.id, name: p.name }));
    } catch (e) {
      // eslint-disable-next-line no-console
      console.error(e);
      this.error = e?.body?.message || e?.message || 'Unexpected error loading recommendations.';
      this.rows = [];
    } finally {
      this.loading = false;
    }
  }

  handleCancel() {
    this.dispatchEvent(new CloseActionScreenEvent());
  }
}