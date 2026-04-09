import { LightningElement, api } from "lwc";
import { NavigationMixin } from "lightning/navigation";
import { ShowToastEvent } from "lightning/platformShowToastEvent";
import { getRecordNotifyChange } from "lightning/uiRecordApi";
import applyAgentInstructions from "@salesforce/apex/QuoteAgentController.applyAgentInstructions";

export default class QuoteAgentLauncher extends NavigationMixin(LightningElement) {
  @api recordId;
  /**
   * API name of the Quote quick action that opens the Advanced Configurator / configure-products UI.
   * Example: Configure_Products (from Setup → Quote → Buttons, Links, and Actions).
   */
  @api configuratorQuickActionApiName;

  showModal = false;
  instructionText = "";
  isSubmitting = false;

  connectedCallback() {
    this._boundKey = this._handleKeydown.bind(this);
    window.addEventListener("keydown", this._boundKey);
  }

  disconnectedCallback() {
    window.removeEventListener("keydown", this._boundKey);
  }

  _handleKeydown(event) {
    if (event.key === "Escape" && this.showModal) {
      this.closeModal();
    }
  }

  openPrompt() {
    this.showModal = true;
    this.instructionText = "";
    // eslint-disable-next-line @lwc/lwc/no-async-operation
    requestAnimationFrame(() => {
      const ta = this.template.querySelector(".instruction-input");
      if (ta) {
        ta.focus();
      }
    });
  }

  closeModal() {
    this.showModal = false;
    this.instructionText = "";
  }

  handleInstructionChange(event) {
    this.instructionText = event.target.value;
  }

  handleBackdropClick() {
    this.closeModal();
  }

  handleDialogClick(event) {
    event.stopPropagation();
  }

  tryOpenConfigurator() {
    const action = (this.configuratorQuickActionApiName || "").trim();
    if (!action) {
      this.dispatchEvent(
        new ShowToastEvent({
          title: "Set Quick Action API name",
          message:
            "On this component in Lightning App Builder, set 'Configurator quick action API name' to the Quote action that opens your configurator (e.g. Configure_Products).",
          variant: "warning",
          mode: "sticky"
        })
      );
      return;
    }
    this[NavigationMixin.Navigate]({
      type: "standard__recordAction",
      attributes: {
        recordId: this.recordId,
        actionName: action,
        objectApiName: "Quote"
      }
    });
  }

  async handleSubmit() {
    const text = (this.instructionText || "").trim();
    if (!text) {
      this.dispatchEvent(
        new ShowToastEvent({
          title: "Enter instructions",
          message: "Type what you want the agent to do, then submit.",
          variant: "warning"
        })
      );
      return;
    }

    this.isSubmitting = true;
    try {
      const result = await applyAgentInstructions({
        quoteId: this.recordId,
        instructions: text
      });

      this.dispatchEvent(
        new CustomEvent("agentinstructions", {
          detail: {
            recordId: this.recordId,
            instructions: text,
            result
          },
          bubbles: true,
          composed: true
        })
      );

      const openConfigurator = result.launchConfigurator === true;
      const quoteUpdated = result.success === true;

      if (openConfigurator) {
        this.tryOpenConfigurator();
      }

      if (quoteUpdated || openConfigurator) {
        if (quoteUpdated) {
          getRecordNotifyChange([{ recordId: this.recordId }]);
        }
        const detailMsg =
          result.actions && result.actions.length
            ? result.actions.join(" ")
            : result.message;
        const title = openConfigurator && !quoteUpdated
          ? "Configurator"
          : "Quote agent";
        this.dispatchEvent(
          new ShowToastEvent({
            title,
            message: detailMsg || result.message,
            variant: "success"
          })
        );
        this.closeModal();
      } else {
        this.dispatchEvent(
          new ShowToastEvent({
            title: "Could not apply instructions",
            message: result.message || "Try rephrasing or use the JSON format.",
            variant: "error"
          })
        );
      }
    } catch (e) {
      this.dispatchEvent(
        new ShowToastEvent({
          title: "Error",
          message: e.body?.message || e.message,
          variant: "error"
        })
      );
    } finally {
      this.isSubmitting = false;
    }
  }
}
