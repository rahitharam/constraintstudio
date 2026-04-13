import { LightningElement, api } from 'lwc';

export default class CmlGenerationMode extends LightningElement {
    @api value = 'flat';

    get modeOptions() {
        return [
            { label: 'Flat (Default)', value: 'flat' },
            { label: 'PCG (Legacy)', value: 'pcg' }
        ];
    }

    get modeDescription() {
        return this.value === 'pcg'
            ? 'PCG mode: types are generated from Product Component Groups (legacy behaviour).'
            : 'Flat mode: types are generated directly from products and classifications.';
    }

    handleModeChange(event) {
        this.dispatchEvent(new CustomEvent('modechange', { detail: { mode: event.target.value } }));
    }
}