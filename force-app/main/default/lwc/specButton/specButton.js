import { api, LightningElement, track, wire } from 'lwc';
import NotificationMessageChannel from '@salesforce/messageChannel/lightning__productConfigurator_notification';
import { subscribe, MessageContext, unsubscribe, publish } from 'lightning/messageService';
import SPEC_FIELD from "@salesforce/schema/Product2.SpecUrl__c";
import { getRecord, getFieldValue } from "lightning/uiRecordApi";

export default class SpecButton extends LightningElement {
  hasSpecUrl = false;
  specButtonLabel = '';
  docName = '';
  specUrl;

  @api productId;

  @wire(getRecord, { recordId: "$productId", fields: [SPEC_FIELD] })
  product({ error, data }) {
    if (data) {
      const specUrl = getFieldValue(data, SPEC_FIELD);
      this.updateLabels(specUrl);
    } else if (error) {
      this.updateLabels();
    }
  }

  connectedCallback() {}

  openSpec() {
    console.log('OPEN: ', this.specUrl);
    window.open(this.specUrl, "_blank");
  }

  updateLabels(url) {
    const parts = url?.split('/') ?? [];
    const fullName = parts[parts.length - 1];

    if (fullName) {
      const name = fullName.substr(0, fullName.lastIndexOf('.'));
      const extension = fullName.substr(fullName.lastIndexOf('.'));
      const trimmed = name.substring(0, 20);

      this.docName = fullName;
      this.specButtonLabel = `${trimmed}${trimmed.length === name.length ? '' : '..'}${extension}`;
      this.hasSpecUrl = true;
    } else {
      this.docName = '';
      this.specButtonLabel = '';
      this.hasSpecUrl = false;
    }

    this.specUrl = url;
  }
}