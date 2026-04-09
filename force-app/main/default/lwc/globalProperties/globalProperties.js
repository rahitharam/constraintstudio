import { LightningElement, track } from "lwc";
import { showToast } from "c/cmlUtils";
import { GLOBAL_PROPERTY_DEFINITIONS } from "c/cmlConstants";
import getSharedGlobalSnippet from "@salesforce/apex/ConstraintStudioController.getSharedGlobalSnippet";
import saveSharedGlobalSnippet from "@salesforce/apex/ConstraintStudioController.saveSharedGlobalSnippet";

export default class GlobalProperties extends LightningElement {
  @track isGlobalSaving = false;
  @track propertyValues = {};
  @track isExpanded = true;

  handleToggle() {
    this.isExpanded = !this.isExpanded;
  }

  handleTitleKeydown(event) {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      this.handleToggle();
    }
  }
  globalSnippetId = null;

  get chevronIconName() {
    return this.isExpanded ? "utility:chevrondown" : "utility:chevronright";
  }

  get chevronAriaLabel() {
    return this.isExpanded ? "Collapse" : "Expand";
  }

  get knownPropertyFields() {
    return GLOBAL_PROPERTY_DEFINITIONS.map((prop) => {
      const rawValue = this.propertyValues[prop.key];
      const value =
        rawValue !== undefined && rawValue !== ""
          ? rawValue
          : (prop.defaultValue ?? "");
      return {
        ...prop,
        value,
        isBoolean: prop.type === "boolean",
        isInteger: prop.type === "integer",
        isNumber: prop.type === "number",
        isDisabled: prop.disabled === true
      };
    });
  }

  connectedCallback() {
    this.loadSharedGlobalSnippet();
  }

  async loadSharedGlobalSnippet() {
    try {
      const snippet = await getSharedGlobalSnippet();
      if (snippet) {
        this.globalSnippetId = snippet.Id;
        this.propertyValues = this.parseCmlToFields(snippet.CML__c || "");
      }
    } catch (error) {
      console.error("Error loading shared global snippet:", error);
    }
  }

  parseCmlToFields(cmlText) {
    const values = {};
    const propRegex = /^\s*property\s+(\w+)\s*=\s*"?([^";]*)"?\s*;/;
    for (const line of cmlText.split("\n")) {
      const match = line.match(propRegex);
      if (match) {
        const [, name, value] = match;
        const knownProp = GLOBAL_PROPERTY_DEFINITIONS.find(
          (p) => p.key === name
        );
        if (knownProp) {
          values[name] =
            knownProp.type === "boolean"
              ? value.trim() === "true"
              : value.trim();
        }
      }
    }
    return values;
  }

  async handleSaveGlobal() {
    if (!this.validateFields()) return;
    this.isGlobalSaving = true;
    try {
      const cmlToSave = this.buildGlobalCmlForSave();
      const saved = await saveSharedGlobalSnippet({ cml: cmlToSave });
      this.globalSnippetId = saved.Id;
      showToast(this, "Success", "Global properties saved", "success");
    } catch (error) {
      console.error("Error saving global properties:", error);
      showToast(
        this,
        "Error",
        "Error saving global properties: " +
          (error.body?.message || error.message),
        "error"
      );
    } finally {
      this.isGlobalSaving = false;
    }
  }

  handlePropertyChange(event) {
    const key = event.target.dataset.key;
    const prop = GLOBAL_PROPERTY_DEFINITIONS.find((p) => p.key === key);
    if (!prop) return;
    const value =
      prop.type === "boolean" ? event.target.checked : event.target.value;
    this.propertyValues = { ...this.propertyValues, [key]: value };
  }

  validateFields() {
    const inputs = this.template.querySelectorAll("lightning-input");
    let valid = true;
    inputs.forEach((input) => {
      if (!input.reportValidity()) valid = false;
    });
    return valid;
  }

  buildGlobalCmlForSave() {
    const lines = [];
    for (const prop of GLOBAL_PROPERTY_DEFINITIONS) {
      const val = this.propertyValues[prop.key];
      if (val !== undefined && val !== "" && val !== null) {
        const serialized =
          prop.type === "integer" || prop.type === "number" ? val : `"${val}"`;
        lines.push(`property ${prop.key} = ${serialized};`);
      }
    }
    return lines.join("\n");
  }
}
