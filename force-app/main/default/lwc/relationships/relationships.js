import { LightningElement, api, track } from "lwc";
import { showToast, buildAnnotationCml, parseAnnotationCml } from "c/cmlUtils";
import getProductContext from "@salesforce/apex/ConstraintStudioController.getProductContext";
import saveRelationAnnotationSnippet from "@salesforce/apex/ConstraintStudioController.saveRelationAnnotationSnippet";
import saveRelationBodyVariable from "@salesforce/apex/ConstraintStudioController.saveRelationBodyVariable";
import deleteCMLSnippet from "@salesforce/apex/ConstraintStudioController.deleteCMLSnippet";

export default class Relationships extends LightningElement {
  @api recordId;
  @api objectApiName;

  _productContext = null;
  _pendingReselectId = null;
  _isStandalone = false;

  @api
  get productContext() {
    return this._productContext;
  }
  set productContext(value) {
    this._productContext = value;
    if (this._pendingReselectId) {
      const itemId = this._pendingReselectId;
      this._pendingReselectId = null;
      // eslint-disable-next-line @lwc/lwc/no-async-operation
      setTimeout(() => {
        const item = this.relItems.find((i) => i.id === itemId);
        if (item) {
          this.selectedRelItem = { ...item };
          this.relAnnotations = parseAnnotationCml(item.annotationCml);
          this._parseBodyVariables(item.rawBodyVariables || []);
        }
      }, 0);
    }
  }

  connectedCallback() {
    if (!this._productContext) {
      this._isStandalone = true;
      this.loadProductContext();
    }
  }

  async loadProductContext() {
    try {
      this.productContext = await getProductContext({
        recordId: this.recordId,
        objectApiName: this.objectApiName,
        cacheBuster: String(Date.now())
      });
    } catch (error) {
      console.error("Error loading product context:", error);
    }
  }

  @track selectedRelItem = null;
  @track relAnnotations = [];
  @track isSavingRel = false;
  @track searchTerm = "";
  @track filterAnnotated = false;
  @track _expandedPcgs = new Set();

  handleSearchChange(event) {
    this.searchTerm = event.target.value;
  }

  handleToggleFilter() {
    this.filterAnnotated = !this.filterAnnotated;
  }

  get filterButtonVariant() {
    return this.filterAnnotated ? "brand" : "border";
  }

  handleTogglePcg(event) {
    const pcgId = event.currentTarget.dataset.pcgid;
    const updated = new Set(this._expandedPcgs);
    if (updated.has(pcgId)) {
      updated.delete(pcgId);
    } else {
      updated.add(pcgId);
    }
    this._expandedPcgs = updated;
  }

  get relItems() {
    const term = (this.searchTerm || "").toLowerCase().trim();
    if (!term) return this._collapsedRelItems;

    // When searching, use full list (all children visible) and filter
    const all = this._allRelItems;
    const visibleHeaderIds = new Set();
    for (const row of all) {
      if (row.isGroupHeader) {
        if (row.name.toLowerCase().includes(term)) visibleHeaderIds.add(row.id);
      } else if (row.pcgHeaderId && row.name.toLowerCase().includes(term)) {
        visibleHeaderIds.add(row.pcgHeaderId);
      }
    }

    return all.filter((row) => {
      if (row.isGroupHeader) return visibleHeaderIds.has(row.id);
      if (row.name.toLowerCase().includes(term)) return true;
      return row.pcgHeaderId ? visibleHeaderIds.has(row.pcgHeaderId) : false;
    });
  }

  _buildRelItems(respectCollapse) {
    const tree = this._productContext?.bundleTree || [];

    const pcgMap = new Map();
    const noPcg = [];

    for (const node of tree) {
      if (node.depth !== 0) continue;
      if (!node.name && node.nodeType !== "classification-relation") continue;

      if (node.pcgName) {
        if (!pcgMap.has(node.pcgName)) pcgMap.set(node.pcgName, []);
        pcgMap.get(node.pcgName).push(node);
      } else {
        noPcg.push(node);
      }
    }

    const sortedPcgKeys = [...pcgMap.keys()].sort((a, b) =>
      a.toLowerCase().localeCompare(b.toLowerCase())
    );
    const rows = [];

    const _pushNode = (node, pcgHeaderId) => {
      const relAnn = node.relAnnotation || {};
      if (this.filterAnnotated && !relAnn.cml) return false;
      const isSelected =
        this.selectedRelItem && this.selectedRelItem.id === String(node.id);
      const isPolymorphic =
        node.nodeType === "classification-relation" &&
        node.isQualifiedClassificationRelation;
      const isCls = !!node.classificationTypeName;
      let badge = "prod";
      if (isPolymorphic) badge = "cls";
      else if (isCls) badge = "cls";
      const nodeIdStr = String(node.id);
      const childId =
        isPolymorphic && nodeIdStr.includes("_")
          ? nodeIdStr.split("_")[0]
          : nodeIdStr;
      rows.push({
        id: nodeIdStr,
        childProductId: childId,
        name: node.name || node.nodeName,
        pcgId: String(node.pcgId),
        pcgHeaderId: pcgHeaderId || null,
        snippetId: relAnn.id || null,
        annotationCml: relAnn.cml || "",
        rawBodyVariables: node.relBodyVariables || [],
        itemClass: isSelected ? "snippet-item selected" : "snippet-item",
        badge,
        badgeClass: `rel-badge ${badge}`,
        isPolymorphic,
        isGroupHeader: false
      });
      return true;
    };

    for (const pcgName of sortedPcgKeys) {
      const headerId = `hdr-${pcgName}`;
      const isExpanded = this._expandedPcgs.has(headerId);
      const nodes = pcgMap
        .get(pcgName)
        .sort((a, b) =>
          (a.name || "")
            .toLowerCase()
            .localeCompare((b.name || "").toLowerCase())
        );

      if (this.filterAnnotated) {
        const headerIdx = rows.length;
        let addedCount = 0;
        for (const node of nodes) {
          if (_pushNode(node, headerId)) addedCount++;
        }
        if (addedCount > 0) {
          rows.splice(headerIdx, 0, {
            isGroupHeader: true,
            id: headerId,
            name: pcgName,
            expanded: true,
            childCount: addedCount,
            chevronIcon: "utility:chevrondown"
          });
        }
      } else {
        const childCount = nodes.length;
        rows.push({
          isGroupHeader: true,
          id: headerId,
          name: pcgName,
          expanded: isExpanded,
          childCount,
          chevronIcon: isExpanded
            ? "utility:chevrondown"
            : "utility:chevronright"
        });
        if (!respectCollapse || isExpanded) {
          for (const node of nodes) _pushNode(node, headerId);
        }
      }
    }

    const sortedNoPcg = noPcg.sort((a, b) =>
      (a.name || "").toLowerCase().localeCompare((b.name || "").toLowerCase())
    );
    for (const node of sortedNoPcg) _pushNode(node, null);

    return rows;
  }

  get _collapsedRelItems() {
    return this._buildRelItems(true);
  }

  get _allRelItems() {
    return this._buildRelItems(false);
  }

  get hasSelectedRelItem() {
    return this.selectedRelItem !== null;
  }

  @track relBodyVariables = [];
  @track editingBodyVarIdx = -1;
  @track editBodyVarName = "";
  @track editBodyVarExpr = "";
  @track editBodyVarAnnotations = [];
  @track isSavingBodyVar = false;

  handleRelItemClick(event) {
    const itemId = event.currentTarget.dataset.id;
    const item = this.relItems.find((i) => i.id === itemId && !i.isGroupHeader);
    if (item) {
      this.selectedRelItem = { ...item };
      this.relAnnotations = parseAnnotationCml(item.annotationCml);
      this._parseBodyVariables(item.rawBodyVariables || []);
    }
  }

  _parseBodyVariables(vars) {
    this.editingBodyVarIdx = -1;
    this.relBodyVariables = vars.map((v) => {
      const annotations = parseAnnotationCml(v.annotationCml || "");
      const hasAnnotations = annotations.length > 0;
      const annotationSummary = hasAnnotations
        ? annotations.map((a) => `${a.key}=${a.value}`).join(", ")
        : "";
      return {
        id: v.id,
        name: v.name,
        expression: v.cml || "",
        annotations,
        hasAnnotations,
        annotationSummary
      };
    });
  }

  get hasRelBodyVariables() {
    return this.relBodyVariables.length > 0;
  }

  get isEditingBodyVar() {
    return this.editingBodyVarIdx >= 0;
  }

  handleAddBodyVar() {
    this.editingBodyVarIdx = this.relBodyVariables.length;
    this.editBodyVarName = "";
    this.editBodyVarExpr = "";
    this.editBodyVarAnnotations = [];
  }

  handleEditBodyVar(event) {
    const idx = parseInt(event.currentTarget.dataset.idx, 10);
    const bv = this.relBodyVariables[idx];
    this.editingBodyVarIdx = idx;
    this.editBodyVarName = bv.name;
    this.editBodyVarExpr = bv.expression;
    this.editBodyVarAnnotations = [...bv.annotations];
  }

  handleBodyVarNameChange(event) {
    this.editBodyVarName = event.target.value;
  }

  handleBodyVarExprChange(event) {
    this.editBodyVarExpr = event.target.value;
  }

  handleBodyVarAnnotationChange(event) {
    this.editBodyVarAnnotations = event.detail.annotations;
  }

  handleCancelBodyVarEdit() {
    this.editingBodyVarIdx = -1;
  }

  async handleSaveBodyVar() {
    if (!this.selectedRelItem || !this.editBodyVarName || !this.editBodyVarExpr)
      return;
    this.isSavingBodyVar = true;
    try {
      const existingVar = this.relBodyVariables[this.editingBodyVarIdx];
      const annotationCml = buildAnnotationCml(this.editBodyVarAnnotations);
      await saveRelationBodyVariable({
        parentProductId: this.recordId,
        pcgId: this.selectedRelItem.pcgId,
        snippetId: existingVar?.id || null,
        varName: this.editBodyVarName,
        expression: this.editBodyVarExpr,
        annotationCml: annotationCml,
        objectApiName: this.objectApiName
      });
      showToast(this, "Success", "Computed variable saved", "success");
      this.editingBodyVarIdx = -1;
      this._pendingReselectId = this.selectedRelItem.id;
      this.selectedRelItem = null;
      this.dispatchEvent(new CustomEvent("productcontextrefresh"));
      if (this._isStandalone) this.loadProductContext();
    } catch (error) {
      showToast(
        this,
        "Error",
        "Error saving: " + (error.body?.message || error.message),
        "error"
      );
    } finally {
      this.isSavingBodyVar = false;
    }
  }

  async handleDeleteBodyVar(event) {
    const snippetId = event.currentTarget.dataset.id;
    if (!confirm("Delete this computed variable?")) return;
    try {
      await deleteCMLSnippet({ snippetId });
      showToast(this, "Success", "Computed variable deleted", "success");
      this._pendingReselectId = this.selectedRelItem.id;
      this.selectedRelItem = null;
      this.dispatchEvent(new CustomEvent("productcontextrefresh"));
      if (this._isStandalone) this.loadProductContext();
    } catch (error) {
      showToast(
        this,
        "Error",
        "Error deleting: " + (error.body?.message || error.message),
        "error"
      );
    }
  }

  handleRelAnnotationChange(event) {
    this.relAnnotations = event.detail.annotations;
  }

  async handleSaveRel() {
    if (!this.selectedRelItem) return;
    this.isSavingRel = true;
    try {
      const annotationCml = buildAnnotationCml(this.relAnnotations);
      await saveRelationAnnotationSnippet({
        recordId: this.recordId,
        pcgId: this.selectedRelItem.pcgId,
        childProductId: this.selectedRelItem.childProductId,
        snippetId: this.selectedRelItem.snippetId || null,
        annotationCML: annotationCml
      });
      showToast(this, "Success", "Properties saved", "success");
      this._pendingReselectId = this.selectedRelItem.id;
      this.selectedRelItem = null;
      this.dispatchEvent(new CustomEvent("productcontextrefresh"));
      if (this._isStandalone) {
        this.loadProductContext();
      }
    } catch (error) {
      showToast(
        this,
        "Error",
        "Error saving: " + (error.body?.message || error.message),
        "error"
      );
    } finally {
      this.isSavingRel = false;
    }
  }
}
