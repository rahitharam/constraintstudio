import { LightningElement, api } from 'lwc';
import { CloseActionScreenEvent } from 'lightning/actions';
import QuoteRecommendationsModal from 'c/quoteRecommendationsModal';

export default class QuoteRecommendationsAction extends LightningElement {
  @api recordId;
  opened = false;

  async renderedCallback() {
    if (this.opened) return;
    this.opened = true;

    // Open the centered modal
    // (Don't await—so we can close the action panel immediately)
    QuoteRecommendationsModal.open({
      size: 'large',                 // 'small' | 'medium' | 'large'
      label: 'Recommended Products', // modal header
      recordId: this.recordId
    });

    // Close the Actions panel so only the modal remains
    this.dispatchEvent(new CloseActionScreenEvent());
  }
}