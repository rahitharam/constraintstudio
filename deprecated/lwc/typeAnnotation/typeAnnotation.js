import { LightningElement, api, track } from 'lwc';
import { showToast, buildAnnotationCml, parseAnnotationCml } from 'c/cmlUtils';
import getTypeAnnotationSnippet from '@salesforce/apex/ConstraintStudioController.getTypeAnnotationSnippet';
import saveTypeAnnotationSnippet from '@salesforce/apex/ConstraintStudioController.saveTypeAnnotationSnippet';

export default class TypeAnnotation extends LightningElement {
    @api recordId;
    @api objectApiName;

    @track isTopSaving = false;
    @track typeAnnotations = [];
    typeAnnotationSnippetId = null;

    connectedCallback() {
        this.loadTypeAnnotationSnippet();
    }

    async loadTypeAnnotationSnippet() {
        try {
            const snippet = await getTypeAnnotationSnippet({
                recordId: this.recordId,
                objectApiName: this.objectApiName
            });
            if (snippet) {
                this.typeAnnotationSnippetId = snippet.Id;
                this.typeAnnotations = parseAnnotationCml(snippet.CML__c || '');
            }
        } catch (error) {
            console.error('Error loading type annotation snippet:', error);
        }
    }

    handleTypeAnnotationChange(event) {
        this.typeAnnotations = event.detail.annotations;
    }

    async handleSaveTypeAnnotation() {
        this.isTopSaving = true;
        try {
            const cml = buildAnnotationCml(this.typeAnnotations);
            await saveTypeAnnotationSnippet({
                recordId: this.recordId,
                objectApiName: this.objectApiName,
                annotationCML: cml
            });
            showToast(this, 'Success', 'Type annotations saved', 'success');
        } catch (error) {
            console.error('Error saving type annotations:', error);
            showToast(this, 'Error', 'Error saving type annotations: ' + (error.body?.message || error.message), 'error');
        } finally {
            this.isTopSaving = false;
        }
    }
}
