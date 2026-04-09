import { LightningElement, api } from 'lwc';
import { NavigationMixin } from 'lightning/navigation';

export default class ConfiguratorGlobalsNavButton extends NavigationMixin(LightningElement) {
    @api pageApiName;

    navigate(event) {
        event.preventDefault();
        this[NavigationMixin.Navigate]({
            type: 'standard__navItemPage',
            attributes: {
                apiName: this.pageApiName
            }
        });
    }
}
