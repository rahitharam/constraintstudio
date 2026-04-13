import { LightningElement, wire, track } from "lwc";
import { showToast } from "c/cmlUtils";
import activateConstraintModel from "@salesforce/apex/CMLGeneratorController.activateConstraintModel";
import deactivateConstraintModel from "@salesforce/apex/CMLGeneratorController.deactivateConstraintModel";
import getConstraintModelStatus from "@salesforce/apex/CMLGeneratorController.getConstraintModelStatus";
import checkPCMAllExists from "@salesforce/apex/CMLGeneratorController.checkPCMAllExists";
import getSnippetCount from "@salesforce/apex/CMLGeneratorController.getSnippetCount";
import getSnippetCountByType from "@salesforce/apex/CMLGeneratorController.getSnippetCountByType";

const TYPE_LABELS = {
  constraint: "rules",
  variable: "variables",
  annotation: "properties",
  relAnnotation: "rel. properties",
  rel_variable: "rel. variables",
  global: "properties",
  extern_variable: "ext. variables",
  global_constant: "constants"
};

const PROGRESS_STEPS = [
  { pct: 5, label: "Checking model status..." },
  { pct: 15, label: "Collecting snippets..." },
  { pct: 30, label: "Building type hierarchy..." },
  { pct: 45, label: "Generating CML..." },
  { pct: 60, label: "Deploying model..." },
  { pct: 75, label: "Publishing rules..." },
  { pct: 88, label: "Finalizing..." }
];

export default class CmlGeneratorButton extends LightningElement {
  isGenerating = false;
  isDeactivating = false;
  pcmAllExists = false;
  snippetCount = 0;
  @track isActive = false;
  @track snippetBreakdown = "";
  @track progressPercent = 0;
  @track progressLabel = "";
  _progressTimer = null;

  @wire(checkPCMAllExists)
  wiredPCMAllCheck({ error, data }) {
    if (data !== undefined) {
      this.pcmAllExists = data;
      if (data) this.loadStatus();
    } else if (error) {
      console.error("Error checking PCM_All:", error);
      this.pcmAllExists = false;
    }
  }

  @wire(getSnippetCount)
  wiredSnippetCount({ error, data }) {
    if (data !== undefined) {
      this.snippetCount = data;
    } else if (error) {
      console.error("Error getting snippet count:", error);
      this.snippetCount = 0;
    }
  }

  @wire(getSnippetCountByType)
  wiredSnippetCountByType({ error, data }) {
    if (data) {
      const parts = [];
      for (const [type, count] of Object.entries(data)) {
        const label = TYPE_LABELS[type] || type;
        parts.push(`${count} ${label}`);
      }
      this.snippetBreakdown = parts.join(", ");
    } else if (error) {
      console.error("Error getting snippet breakdown:", error);
    }
  }

  async loadStatus() {
    try {
      const status = await getConstraintModelStatus();
      this.isActive = status.isActive === true;
    } catch (e) {
      console.error("Error loading constraint status:", e);
    }
  }

  get statusLabel() {
    return this.isActive ? "Active" : "Disabled";
  }

  get statusClass() {
    return this.isActive
      ? "status-badge status-active"
      : "status-badge status-inactive";
  }

  get isBusy() {
    return this.isGenerating || this.isDeactivating;
  }

  get deployButtonLabel() {
    return this.isGenerating ? "Activating..." : "Activate";
  }

  get progressBarStyle() {
    return `width: ${this.progressPercent}%`;
  }

  _startProgress() {
    this.progressPercent = 0;
    this.progressLabel = PROGRESS_STEPS[0].label;
    let stepIdx = 0;
    // eslint-disable-next-line @lwc/lwc/no-async-operation
    this._progressTimer = setInterval(() => {
      if (stepIdx < PROGRESS_STEPS.length) {
        this.progressPercent = PROGRESS_STEPS[stepIdx].pct;
        this.progressLabel = PROGRESS_STEPS[stepIdx].label;
        stepIdx++;
      }
    }, 2500);
  }

  _stopProgress(success) {
    if (this._progressTimer) {
      clearInterval(this._progressTimer);
      this._progressTimer = null;
    }
    this.progressPercent = success ? 100 : 0;
    this.progressLabel = success ? "Complete" : "";
  }

  /**
   * Deploy CML: if active → deactivate first, then generate + deploy + activate
   */
  async handleGenerateCML() {
    if (!this.pcmAllExists) {
      showToast(this, "Error", "PCM_All ExpressionSet not found", "error");
      return;
    }
    this.isGenerating = true;
    this._startProgress();
    try {
      const result = await activateConstraintModel();
      this._stopProgress(true);
      showToast(this, "Success", result, "success");
      this.isActive = true;
    } catch (error) {
      this._stopProgress(false);
      const errorMessage =
        error.body?.message || error.message || "Unknown error occurred";
      showToast(this, "Error", errorMessage, "error");
      console.error("Deploy CML Error:", error);
      await this.loadStatus();
    } finally {
      this.isGenerating = false;
    }
  }

  /**
   * Deactivate: calls PATCH with status Inactive, removes from NearCore
   */
  async handleUnpublish() {
    if (
      !confirm(
        "Are you sure you want to unpublish the constraint model? This will remove it from the runtime solver."
      )
    ) {
      return;
    }
    this.isDeactivating = true;
    try {
      const result = await deactivateConstraintModel();
      showToast(this, "Success", result, "success");
      this.isActive = false;
    } catch (error) {
      const errorMessage =
        error.body?.message || error.message || "Unknown error occurred";
      showToast(this, "Error", errorMessage, "error");
      console.error("Unpublish Error:", error);
      await this.loadStatus();
    } finally {
      this.isDeactivating = false;
    }
  }
}
