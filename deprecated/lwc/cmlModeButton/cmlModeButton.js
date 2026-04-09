import { LightningElement, track } from 'lwc';
import { showToast } from 'c/cmlUtils';
import getGenerationMode from '@salesforce/apex/ConstraintStudioController.getGenerationMode';
import saveGenerationMode from '@salesforce/apex/ConstraintStudioController.saveGenerationMode';

export default class CmlModeButton extends LightningElement {
    @track generationMode = 'flat';

    get modeOptions() {
        return [
            { label: 'Flat (Default)', value: 'flat' },
            { label: 'PCG (Legacy)', value: 'pcg' }
        ];
    }

    connectedCallback() {
        this.loadMode();
    }

    async loadMode() {
        try {
            this.generationMode = await getGenerationMode();
        } catch (error) {
            console.error('Error loading generation mode:', error);
        }
    }

    async handleModeChange(event) {
        const newMode = event.target.value;
        this.generationMode = newMode;
        try {
            await saveGenerationMode({ mode: newMode });
            this.dispatchEvent(new CustomEvent('modechange', { bubbles: true, composed: true }));
        } catch (error) {
            console.error('Error saving generation mode:', error);
            showToast(this, 'Error', 'Error saving generation mode: ' + (error.body?.message || error.message), 'error');
        }
    }
}
