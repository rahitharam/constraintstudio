import { LightningElement, api } from 'lwc';
import { NavigationMixin } from 'lightning/navigation';

export default class TransactionConfiguratorRulesNavButton extends NavigationMixin(LightningElement) {
    @api productId;

    navigate(event) {
        event.preventDefault();
        this[NavigationMixin.Navigate]({
            type: 'standard__recordPage',
            attributes: {
                recordId: this.productId,
                objectApiName: 'Product2',
                actionName: 'view'
            }
        });
    }
}
