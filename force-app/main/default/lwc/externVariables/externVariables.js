import { LightningElement, api, track } from "lwc";
import { showToast, buildAnnotationCml, parseExternVarCml } from "c/cmlUtils";
import { DATA_TYPE_OPTIONS } from "c/cmlConstants";
import getSharedExternVariables from "@salesforce/apex/ConstraintStudioController.getSharedExternVariables";
import saveSharedExternVariableSnippet from "@salesforce/apex/ConstraintStudioController.saveSharedExternVariableSnippet";
import deleteCMLSnippet from "@salesforce/apex/ConstraintStudioController.deleteCMLSnippet";
import getSalesTransactionContextTags from "@salesforce/apex/ConstraintStudioController.getSalesTransactionContextTags";

export default class ExternVariables extends LightningElement {
  @api contextDefinitionName;
  @track globalExternVariables = [];
  @track selectedGlobalExternVar = null;
  @track editGlobalExternName = "";
  @track editGlobalExternType = "string";
  @track globalExternAnnotations = [];
  @track isSavingGlobalExtern = false;
  @track isExternEnabled = true;
  @track contextTagOptions = [];
  _externCacheBuster = "";

  get cardTitle() {
    return `External Variables (${this.globalExternVariableCount})`;
  }

  get dataTypeOptions() {
    return DATA_TYPE_OPTIONS;
  }

  get annotationPicklistOptions() {
    return { contextPath: this.contextTagOptions };
  }

  connectedCallback() {
    this.loadGlobalExternVariables();
    this.loadContextTags();
  }

  async loadContextTags() {
    try {
      this.contextTagOptions = await getSalesTransactionContextTags({
        contextDefinitionName: this.contextDefinitionName
      });
    } catch (error) {
      console.error("Error loading context tags:", error);
    }
  }

  async loadGlobalExternVariables() {
    try {
      this._externCacheBuster = Date.now().toString();
      this.globalExternVariables = await getSharedExternVariables({
        cacheBuster: this._externCacheBuster
      });
    } catch (error) {
      console.error("Error loading extern variables:", error);
    }
  }

  get globalExternVariableCount() {
    return this.globalExternVariables ? this.globalExternVariables.length : 0;
  }

  get globalExternVariableItems() {
    if (!this.globalExternVariables) return [];
    return this.globalExternVariables.map((v) => {
      const parsed = parseExternVarCml(v.CML__c);
      const isSelected =
        this.selectedGlobalExternVar &&
        this.selectedGlobalExternVar.Id === v.Id;
      let itemClass = "snippet-item";
      if (isSelected) itemClass += " selected";
      if (!parsed.active) itemClass += " disabled";
      return { id: v.Id, name: v.Label__c || v.Name, itemClass };
    });
  }

  get hasSelectedGlobalExternVar() {
    return this.selectedGlobalExternVar !== null;
  }

  handleGlobalExternItemClick(event) {
    const itemId = event.currentTarget.dataset.id;
    const v = this.globalExternVariables.find((x) => x.Id === itemId);
    if (!v) return;
    this.selectedGlobalExternVar = v;
    const parsed = parseExternVarCml(v.CML__c);
    this.editGlobalExternName = v.Label__c || v.Name || "";
    this.editGlobalExternType = parsed.dataType;
    this.isExternEnabled = parsed.active;
    this.globalExternAnnotations = Object.entries(parsed.annotations).map(
      ([key, value]) => ({ key, value })
    );
  }

  handleGlobalExternNameChange(event) {
    this.editGlobalExternName = event.target.value;
  }

  handleGlobalExternTypeChange(event) {
    this.editGlobalExternType = event.detail.value;
  }

  handleGlobalExternAnnotationChange(event) {
    this.globalExternAnnotations = event.detail.annotations;
  }

  handleExternEnabledToggle(event) {
    this.isExternEnabled = event.target.checked;
  }

  async handleAddGlobalExternVariable() {
    try {
      await saveSharedExternVariableSnippet({
        snippetId: null,
        varName: "NewExternVar",
        varType: "string",
        annotationCml: "@(active=true)"
      });
      showToast(this, "Success", "External variable created", "success");
      await this.loadGlobalExternVariables();
    } catch (error) {
      showToast(
        this,
        "Error",
        "Error creating extern variable: " +
          (error.body?.message || error.message),
        "error"
      );
    }
  }

  async handleDeleteGlobalExternVariable(event) {
    const snippetId = event.currentTarget.dataset.id;
    if (!confirm("Delete this external variable?")) return;
    try {
      await deleteCMLSnippet({ snippetId });
      if (
        this.selectedGlobalExternVar &&
        this.selectedGlobalExternVar.Id === snippetId
      ) {
        this.selectedGlobalExternVar = null;
      }
      showToast(this, "Success", "External variable deleted", "success");
      await this.loadGlobalExternVariables();
    } catch (error) {
      showToast(
        this,
        "Error",
        "Error deleting extern variable: " +
          (error.body?.message || error.message),
        "error"
      );
    }
  }

  async handleSaveGlobalExternVariable() {
    if (!this.selectedGlobalExternVar) return;
    this.isSavingGlobalExtern = true;
    try {
      const annParts = [
        { key: "active", value: String(this.isExternEnabled) },
        ...this.globalExternAnnotations
      ];
      const annotationCml = buildAnnotationCml(annParts);
      await saveSharedExternVariableSnippet({
        snippetId: this.selectedGlobalExternVar.Id,
        varName: this.editGlobalExternName,
        varType: this.editGlobalExternType,
        annotationCml
      });
      showToast(this, "Success", "External variable saved", "success");
      await this.loadGlobalExternVariables();
      const updated = this.globalExternVariables.find(
        (x) => x.Id === this.selectedGlobalExternVar.Id
      );
      if (updated) {
        this.selectedGlobalExternVar = updated;
      }
    } catch (error) {
      showToast(
        this,
        "Error",
        "Error saving extern variable: " +
          (error.body?.message || error.message),
        "error"
      );
    } finally {
      this.isSavingGlobalExtern = false;
    }
  }
}
