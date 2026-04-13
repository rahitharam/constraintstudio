import { LightningElement, api } from 'lwc';
import QuoteRecommendationsModal from 'c/quoteRecommendationsModal';

export default class QuoteRecommendationsLauncher extends LightningElement {
  @api recordId; // provided automatically when placed on a record page

  async open() {
    await QuoteRecommendationsModal.open({
      size: 'large',          // 'small' | 'medium' | 'large'
      label: 'Recommended Products',
      recordId: this.recordId // pass the Quote Id into the modal
    });
  }
}