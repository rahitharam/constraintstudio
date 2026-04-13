import { LightningElement, api, track, wire } from 'lwc';
import { CurrentPageReference } from 'lightning/navigation';
import { ShowToastEvent } from 'lightning/platformShowToastEvent';
import runRules from '@salesforce/apex/RC_RunConfigRulesController.runRules';
import getProductsByIds from '@salesforce/apex/RC_ProductRecommendationsController.getProductsByIds';
import addProductsToQuote from '@salesforce/apex/RC_AddToQuoteController.addProductsToQuote';
import getCombinedRecommendations from '@salesforce/apex/RC_DataCloudRecommendationsController.getCombinedRecommendations';

export default class QuoteRecommendationsFull extends LightningElement {
  @api recordId;
  _recordIdFromPage;

  @track rows = [];
  selectedIds = new Set();
  loading = false;
  @track useDataCloud = false;
  @track dataCloudError = '';

  // Define columns for the datatable
  get columns() {
    return [
      { 
        label: '', 
        type: 'button-icon',
        fixedWidth: 50,
        typeAttributes: {
          iconName: { fieldName: 'iconName' },
          name: 'show_details',
          title: { fieldName: 'recommendationType' },
          variant: 'bare',
          disabled: true
        }
      },
      { label: 'Product Name', fieldName: 'name', type: 'text' },
      { label: 'Product Code', fieldName: 'productCode', type: 'text' },
      { label: 'Description', fieldName: 'description', type: 'text' },
      { 
        label: 'Score', 
        fieldName: 'score', 
        type: 'percent', 
        typeAttributes: { 
          minimumFractionDigits: 1,
          maximumFractionDigits: 1
        },
        fixedWidth: 100
      }
    ];
  }

  // --- helpers for UI ---
  get addDisabled()  { return this.loading || !this.selectedIds.size; }
  get countBadge()   { return `${this.rows.length}`; }
  get effectiveRecordId() { return this.recordId || this._recordIdFromPage; }
  get hasRows() { return this.rows && this.rows.length > 0; }

  @wire(CurrentPageReference)
  captureRef(ref) {
    if (!ref) return;
    this._recordIdFromPage =
      ref.state?.recordId || ref.state?.c__recordId || ref.attributes?.recordId || this._recordIdFromPage;
    if (!this.rows.length && this.effectiveRecordId) this.refreshRecommendations();
  }

  connectedCallback() {
    // Delay the initial load to ensure template is ready
    setTimeout(() => {
      this.toggleHostHidden(true);
      this.refreshRecommendations();
    }, 0);
  }

  toggleHostHidden(hide) {
    // hide/show the LWC host element itself (zero whitespace)
    console.log('QuoteRecommendationsFull: toggleHostHidden called with hide =', hide);
    const host = this.template?.host;
    console.log('QuoteRecommendationsFull: host element =', host);
    
    if (!host) {
      console.log('QuoteRecommendationsFull: Host not available, retrying in 10ms');
      // If host is not available, try again after a short delay
      setTimeout(() => this.toggleHostHidden(hide), 10);
      return;
    }
    
    if (hide) {
      console.log('QuoteRecommendationsFull: Adding is-hidden class');
      host.classList.add('is-hidden');
    } else {
      console.log('QuoteRecommendationsFull: Removing is-hidden class');
      host.classList.remove('is-hidden');
    }
    
    console.log('QuoteRecommendationsFull: Host classes after toggle:', host.className);
  }

  async refreshRecommendations() {
    console.log('QuoteRecommendationsFull: Starting refreshRecommendations, useDataCloud:', this.useDataCloud);
    this.loading = true;
    this.dataCloudError = '';
    this.toggleHostHidden(true);        // hide while loading to prevent flicker

    try {
      const id = this.effectiveRecordId;
      console.log('QuoteRecommendationsFull: effectiveRecordId =', id);
      
      if (!id) { 
        console.log('QuoteRecommendationsFull: No recordId, setting rows to empty');
        this.rows = []; 
        return; 
      }

      await this.loadCombinedRecommendations(id);

      console.log('QuoteRecommendationsFull: Final rows:', this.rows);
      console.log('QuoteRecommendationsFull: Rows length:', this.rows.length);
      
      // Show only when we have rows
      const shouldHide = this.rows.length === 0;
      console.log('QuoteRecommendationsFull: Should hide component:', shouldHide);
      this.toggleHostHidden(shouldHide);

    } catch (e) {
      // on any error, hide the component entirely
      console.error('QuoteRecommendationsFull: Error in refreshRecommendations:', e);
      this.rows = [];
      this.dataCloudError = e.message || 'Unknown error occurred';
      this.toggleHostHidden(true);
    } finally {
      this.loading = false;
      console.log('QuoteRecommendationsFull: refreshRecommendations completed');
    }
  }

  async loadCombinedRecommendations(quoteId) {
    console.log('QuoteRecommendationsFull: Loading combined recommendations, includeDataCloud:', this.useDataCloud);
    const result = await getCombinedRecommendations({ 
      quoteId: quoteId, 
      includeDataCloud: this.useDataCloud 
    });
    console.log('QuoteRecommendationsFull: Combined recommendations result:', result);

    if (result.success && result.recommendations) {
      this.rows = result.recommendations.map(rec => {
        const iconName = rec.recommendationType === 'Rules' ? 'standard:product' : 'utility:connected_apps';
        console.log('QuoteRecommendationsFull: Mapping recommendation:', rec.productName, 'Type:', rec.recommendationType, 'Icon:', iconName);
        return {
          id: rec.productId,
          productIcon: '',
          name: rec.productName,
          productCode: rec.coPurchasedProductCode,
          description: rec.description,
          score: rec.score / 100, // Convert percentage to decimal for lightning-datatable percent type
          iconName: iconName
        };
      });
      console.log('QuoteRecommendationsFull: Final rows with icons:', this.rows);
    } else {
      this.rows = [];
      if (result.error) {
        this.dataCloudError = result.error;
        console.error('QuoteRecommendationsFull: Combined recommendations error:', result.error);
      }
    }
  }

  handleRowSelection(evt) {
    const selected = evt.detail.selectedRows || [];
    this.selectedIds = new Set(selected.map(r => r.id));
  }

  formatAddedToast(names, insertedCount) {
    if (insertedCount === names.length && names.length > 0) {
      const shown = names.slice(0, 3);
      const more = names.length - shown.length;
      const list = shown.join(', ');
      return more > 0 ? `Added “${list}” +${more} more to this quote.` : `Added “${list}” to this quote.`;
    }
    return `Added ${insertedCount} product(s) to this quote.`;
  }

  handleDataCloudToggle(event) {
    this.useDataCloud = event.target.checked;
    console.log('QuoteRecommendationsFull: Data Cloud toggle changed to:', this.useDataCloud);
    
    if (this.useDataCloud) {
      // When turning ON intelligent recommendations, add co-purchase recommendations to existing ones
      this.addIntelligentRecommendations();
    } else {
      // When turning OFF intelligent recommendations, refresh to show only rule-based
      this.refreshRecommendations();
    }
  }

  async addIntelligentRecommendations() {
    console.log('QuoteRecommendationsFull: Adding intelligent recommendations to existing list');
    this.loading = true;
    this.dataCloudError = '';

    try {
      const id = this.effectiveRecordId;
      if (!id) return;

      // Get combined recommendations (rules + co-purchase)
      const result = await getCombinedRecommendations({ 
        quoteId: id, 
        includeDataCloud: true 
      });
      console.log('QuoteRecommendationsFull: Combined recommendations result:', result);

      if (result.success && result.recommendations) {
        // Convert to display format
        const newRows = result.recommendations.map(rec => {
          const iconName = rec.recommendationType === 'Rules' ? 'standard:product' : 'utility:connected_apps';
          console.log('QuoteRecommendationsFull: Adding intelligent rec:', rec.productName, 'Type:', rec.recommendationType, 'Icon:', iconName);
          return {
            id: rec.productId,
            productIcon: '',
            name: rec.productName,
            productCode: rec.coPurchasedProductCode,
            description: rec.description,
            score: rec.score / 100, // Convert percentage to decimal for lightning-datatable percent type
            iconName: iconName
          };
        });

        // Update the rows (the backend already handles deduplication)
        this.rows = newRows;
        console.log('QuoteRecommendationsFull: Final intelligent rows with icons:', this.rows);
        
        // Show component if we have rows
        const shouldHide = this.rows.length === 0;
        this.toggleHostHidden(shouldHide);
      } else {
        if (result.error) {
          this.dataCloudError = result.error;
          console.error('QuoteRecommendationsFull: Error adding intelligent recommendations:', result.error);
        }
      }
    } catch (e) {
      console.error('QuoteRecommendationsFull: Error in addIntelligentRecommendations:', e);
      this.dataCloudError = e.message || 'Error loading intelligent recommendations';
    } finally {
      this.loading = false;
    }
  }

  async handleAdd() {
    const quoteId = this.effectiveRecordId;
    const ids = Array.from(this.selectedIds);
    if (!ids.length) return;

    const names = this.rows.filter(r => this.selectedIds.has(r.id)).map(r => r.name);

    try {
      this.loading = true;
      const res = await addProductsToQuote({ quoteId, productIds: ids });
      const inserted = Number(res?.insertedCount) || 0;
      this.dispatchEvent(new ShowToastEvent({
        title: inserted > 0 ? 'Added to Quote' : 'Nothing Added',
        message: inserted > 0 ? this.formatAddedToast(names, inserted) : 'No products were added.',
        variant: inserted > 0 ? 'success' : 'warning'
      }));

      if (inserted > 0) {
        this.selectedIds = new Set();
        const dt = this.template.querySelector('lightning-datatable');
        if (dt) dt.selectedRows = [];
        await this.refreshRecommendations();  // will hide if list becomes empty
      }
    } catch (e) {
      // eslint-disable-next-line no-console
      console.error(e);
      this.dispatchEvent(new ShowToastEvent({
        title: 'Add failed',
        message: e?.body?.message || e?.message || 'Unexpected error while adding products.',
        variant: 'error'
      }));
    } finally {
      this.loading = false;
    }
  }
}