import { LightningElement, track, api, wire } from "lwc";
import { subscribe, unsubscribe, createMessageContext, publish } from "lightning/messageService";
import { ShowToastEvent } from 'lightning/platformShowToastEvent';
import MessageChannel from "@salesforce/messageChannel/lightning__productConfigurator_notification";
import getEngineeringRequest from '@salesforce/apex/RC_EngineeringRequestController.getEngineeringRequest';
import saveEngineeringRequest from '@salesforce/apex/RC_EngineeringRequestController.saveEngineeringRequest';

const CHECKBOX_ATTRIBUTE_ID = "0tjVW0000001eYbAAI";
const ENGINEERING_REQUEST_ID_ATTRIBUTE = "0tjVW0000001eYcAAY";

export default class attributeMapWidget extends LightningElement {
  @api targetAttributeName;
  @api attributeCategories;

  @track isExpanded = false;
  @track requestDescription = '';
  @track constraints = '';
  @track targetCost;
  @track leadTimeSensitivity = '';
  @track customerVisibleSummary = false;
  @track isSaving = false;
  @track engineeringRequestId;
  @track quoteLineId; // Captured from configurator messages
  @track quoteId; // Captured from configurator messages
  @track selectedFileName = '';
  
  fileData = null;

  subscription = null;
  messageContext = createMessageContext();

  // Picklist options for Lead-time Sensitivity
  get leadTimeSensitivityOptions() {
    return [
      { label: 'Low', value: 'Low' },
      { label: 'Medium', value: 'Medium' },
      { label: 'High', value: 'High' }
    ];
  }

  connectedCallback() {
    this.subscribeToMessageChannel();
    this.loadExistingRequest();
  }

  disconnectedCallback() {
    this.unsubscribeFromMessageChannel();
  }

  /**
   * Load existing Engineering Request if one exists for this Quote Line
   */
  loadExistingRequest() {
    if (this.quoteLineId) {
      getEngineeringRequest({ quoteLineId: this.quoteLineId })
        .then(result => {
          if (result) {
            this.engineeringRequestId = result.Id;
            this.requestDescription = result.RequestDescription__c || '';
            this.constraints = result.Constraints__c || '';
            this.targetCost = result.TargetCost__c;
            this.leadTimeSensitivity = result.LeadTimeSensitivity__c || '';
            this.customerVisibleSummary = result.CustomerVisibleSummary__c || false;
            console.log('Loaded existing Engineering Request:', result);
          }
        })
        .catch(error => {
          console.error('Error loading Engineering Request:', error);
        });
    }
  }

  /**
   * Subscribe to the configurator message channel to listen for attribute changes
   */
  subscribeToMessageChannel() {
    if (!this.subscription) {
      this.subscription = subscribe(
        this.messageContext,
        MessageChannel,
        (message) => this.handleConfigurationChange(message)
      );
    }
  }

  /**
   * Unsubscribe from the message channel
   */
  unsubscribeFromMessageChannel() {
    if (this.subscription) {
      unsubscribe(this.subscription);
      this.subscription = null;
    }
  }

  /**
   * Handle configuration attribute changes
   * When the checkbox attribute (0tjVW0000001eYFAAA) is checked, expand the component
   * When unchecked, make it compact
   */
  handleConfigurationChange(message) {
    console.log('ConfigLWC - Received message:', JSON.stringify(message));
    
    if (message && message.data) {
      const dataArray = Array.isArray(message.data) ? message.data : [message.data];
      
      dataArray.forEach((item) => {
        console.log('ConfigLWC - Processing item:', JSON.stringify(item));
        
        // Extract the Quote Line ID from the key (first element in the key array is the Quote Line Item ID)
        if (item.key && Array.isArray(item.key) && item.key.length > 0) {
          const potentialQuoteLineId = item.key[0];
          console.log('ConfigLWC - Potential Quote Line ID from key:', potentialQuoteLineId);
          console.log('ConfigLWC - Starts with 0QL?', potentialQuoteLineId ? potentialQuoteLineId.startsWith('0QL') : false);
          
          // Check if this is a Quote Line Item ID (starts with 0QL)
          if (potentialQuoteLineId && typeof potentialQuoteLineId === 'string' && potentialQuoteLineId.startsWith('0QL')) {
            if (!this.quoteLineId || this.quoteLineId !== potentialQuoteLineId) {
              this.quoteLineId = potentialQuoteLineId;
              console.log('ConfigLWC - Quote Line ID SET TO:', this.quoteLineId);
              
              // Load existing request when we get the Quote Line ID
              if (!this.engineeringRequestId) {
                this.loadExistingRequest();
              }
            } else {
              console.log('ConfigLWC - Quote Line ID already set to this value:', this.quoteLineId);
            }
          }
        }
        
        // Handle the checkbox attribute
        if (item.attributeId === CHECKBOX_ATTRIBUTE_ID) {
          console.log('ConfigLWC - Received checkbox value:', item.value, 'Type:', typeof item.value);
          
          let isChecked = false;
          
          if (item.value === true || item.value === 'true' || item.value === '1' || item.value === 1) {
            isChecked = true;
          } else if (item.value === false || item.value === 'false' || item.value === '0' || item.value === 0 || 
                     item.value === null || item.value === undefined || item.value === '') {
            isChecked = false;
          } else {
            isChecked = !!item.value;
          }
          
          console.log('ConfigLWC - Setting isExpanded to:', isChecked);
          this.isExpanded = isChecked;
        }
      });
      
      console.log('ConfigLWC - Final quoteLineId value:', this.quoteLineId);
    }
  }

  /**
   * Handle field changes
   */
  handleRequestDescriptionChange(event) {
    this.requestDescription = event.target.value;
  }

  handleConstraintsChange(event) {
    this.constraints = event.target.value;
  }

  handleTargetCostChange(event) {
    this.targetCost = event.target.value;
  }

  handleLeadTimeSensitivityChange(event) {
    this.leadTimeSensitivity = event.detail.value;
  }

  handleCustomerVisibleSummaryChange(event) {
    this.customerVisibleSummary = event.target.checked;
  }

  /**
   * Handle file selection
   */
  handleFileChange(event) {
    const files = event.target.files;
    if (files && files.length > 0) {
      const file = files[0];
      this.selectedFileName = file.name;
      
      // Read file as base64
      const reader = new FileReader();
      reader.onload = () => {
        const base64 = reader.result.split(',')[1];
        this.fileData = {
          filename: file.name,
          base64: base64,
          contentType: file.type
        };
        console.log('File selected:', this.selectedFileName);
      };
      reader.readAsDataURL(file);
    } else {
      this.selectedFileName = '';
      this.fileData = null;
    }
  }

  /**
   * Save the Engineering Request
   */
  handleSave() {
    if (!this.quoteLineId) {
      this.showToast('Error', 'Quote Line ID is required to save the request', 'error');
      return;
    }

    this.isSaving = true;

    const request = {
      Id: this.engineeringRequestId,
      RequestDescription__c: this.requestDescription,
      Constraints__c: this.constraints,
      TargetCost__c: this.targetCost,
      LeadTimeSensitivity__c: this.leadTimeSensitivity,
      CustomerVisibleSummary__c: this.customerVisibleSummary
    };

    const fileDataString = this.fileData ? JSON.stringify(this.fileData) : null;
    console.log('Sending fileData to Apex:', fileDataString ? 'Yes (' + fileDataString.length + ' chars)' : 'No');
    console.log('File data object:', this.fileData);

    saveEngineeringRequest({ 
      request: request, 
      quoteLineId: this.quoteLineId,
      quoteId: this.quoteId,
      fileData: fileDataString
    })
      .then(result => {
        this.engineeringRequestId = result.Id;
        
        // Clear file data and input after successful save
        if (this.fileData) {
          console.log('File was attached:', this.selectedFileName);
          this.selectedFileName = '';
          this.fileData = null;
          
          // Reset the file input
          const fileInput = this.template.querySelector('lightning-input[type="file"]');
          if (fileInput) {
            fileInput.value = '';
          }
        }
        console.log('before saving id back');
        // Publish Engineering Request ID to configurator
        this.publishEngineeringRequestId(result.Id);
        
        // Show success toast with link to the record
        this.showToastWithLink('Success', 'Engineering Request saved successfully', 'success', result.Id);
        console.log('Saved Engineering Request (2):', result);
      })
      .catch(error => {
        console.error('Error saving Engineering Request:', error);
        this.showToast('Error', error.body?.message || 'Error saving Engineering Request', 'error');
      })
      .finally(() => {
        this.isSaving = false;
      });
  }

  /**
   * Publish Engineering Request ID to configurator
   */
  publishEngineeringRequestId(engineeringRequestId) {
    try {
      const payload = {
        action: "valueChanged",
        data: [{
          key: [this.quoteLineId],
          field: "AttributeField",
          attributeId: ENGINEERING_REQUEST_ID_ATTRIBUTE,
          value: engineeringRequestId
        }]
      };

      console.log('Publishing Engineering Request ID to configurator:', payload);
      
      // Use createMessageContext() when publishing, as shown in the example
      publish(createMessageContext(), MessageChannel, payload);
      console.log('Successfully published Engineering Request ID');
    } catch (error) {
      console.error('Error publishing Engineering Request ID:', error);
      // Don't fail the save operation if publish fails
      // This might happen if not running in configurator context
    }
  }

  /**
   * Show toast message
   */
  showToast(title, message, variant) {
    const event = new ShowToastEvent({
      title: title,
      message: message,
      variant: variant
    });
    this.dispatchEvent(event);
  }

  /**
   * Show toast message with a link to a record
   */
  showToastWithLink(title, message, variant, recordId) {
    const event = new ShowToastEvent({
      title: title,
      message: '{0}',
      messageData: [
        {
          url: `/lightning/r/EngineeringRequest__c/${recordId}/view`,
          label: message
        }
      ],
      variant: variant,
      mode: 'sticky'
    });
    this.dispatchEvent(event);
  }
}