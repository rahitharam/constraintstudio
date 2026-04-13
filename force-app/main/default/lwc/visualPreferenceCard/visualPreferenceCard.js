import { LightningElement, api, track } from 'lwc';

/**
 * Visual editor for CML preference rules.
 * Handles preference syntax: preference lhs > rhs;
 *
 * Example: preference Product_A > Product_B;
 * Meaning: Product A is preferred over Product B
 */
export default class VisualPreferenceCard extends LightningElement {
    @api visualState;
    @api contextMap;
    @api snippetKeyword;

    @track preferredExpression = '';
    @track overExpression = '';

    connectedCallback() {
        this.initializeFromVisualState();
    }

    initializeFromVisualState() {
        if (this.visualState && this.visualState.preferenceData) {
            this.preferredExpression = this.visualState.preferenceData.preferred || '';
            this.overExpression = this.visualState.preferenceData.over || '';
        }
    }

    handlePreferredExpressionChange(event) {
        this.preferredExpression = event.target.value;
        this.emitChange();
    }

    handleOverExpressionChange(event) {
        this.overExpression = event.target.value;
        this.emitChange();
    }

    emitChange() {
        const preferenceData = {
            preferred: this.preferredExpression.trim(),
            over: this.overExpression.trim()
        };

        const cml = this.buildCML(preferenceData);

        this.dispatchEvent(new CustomEvent('visualchange', {
            detail: {
                cml,
                visualState: {
                    type: 'preference',
                    keyword: 'preference',
                    preferenceData,
                    raw: cml
                }
            },
            bubbles: true,
            composed: true
        }));
    }

    buildCML(preferenceData) {
        const pref = preferenceData.preferred.trim();
        const alt = preferenceData.over.trim();

        if (!pref || !alt) {
            return 'preference();';
        }

        // Use > for preference (not -> which is for implication)
        return `preference ${pref} > ${alt};`;
    }

    get availableAttributes() {
        if (!this.contextMap || !this.contextMap.attributes) {
            return [];
        }
        return this.contextMap.attributes.map(attr => ({
            label: attr.name,
            value: attr.name
        }));
    }

    get availableProducts() {
        if (!this.contextMap || !this.contextMap.products) {
            return [];
        }
        return this.contextMap.products.map(prod => ({
            label: prod.name,
            value: prod.name
        }));
    }

    get hasContext() {
        return this.availableAttributes.length > 0 || this.availableProducts.length > 0;
    }
}