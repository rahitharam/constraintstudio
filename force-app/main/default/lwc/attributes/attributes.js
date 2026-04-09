import { LightningElement, api, track } from "lwc";
import {
  showToast,
  buildAnnotationCml,
  parseAnnotationCml,
  parseVariableCml
} from "c/cmlUtils";
import { DATA_TYPE_OPTIONS } from "c/cmlConstants";
import saveAnnotationSnippet from "@salesforce/apex/ConstraintStudioController.saveAnnotationSnippet";
import getProductContext from "@salesforce/apex/ConstraintStudioController.getProductContext";

export default class Attributes extends LightningElement {
  @api recordId;
  @api objectApiName;

  _productContext = null;
  _pendingReselectId = null;
  _pendingReselectName = null;
  _isStandalone = false;

  @api
  get productContext() {
    return this._productContext;
  }
  set productContext(value) {
    this._productContext = value;
    if (this._pendingReselectId || this._pendingReselectName) {
      const itemId = this._pendingReselectId;
      const itemName = this._pendingReselectName;
      this._pendingReselectId = null;
      this._pendingReselectName = null;
      // eslint-disable-next-line @lwc/lwc/no-async-operation
      setTimeout(() => {
        for (const section of this.attrSections) {
          const item = section.items.find(
            (i) => i.id === itemId || i.name === itemName
          );
          if (item) {
            this.selectAttrItem(item);
            break;
          }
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

  @track attrSearchTerm = "";
  @track filterAnnotated = false;
  @track selectedAttrItem = null;
  @track attrAnnotations = [];
  @track editAttrName = "";
  @track editAttrType = "string";
  @track editAttrValue = "";
  @track isSavingAttr = false;
  @track isVarEnabled = true;
  @track showValueSuggestions = false;
  attrSectionExpandedMap = {};

  get dataTypeOptions() {
    return DATA_TYPE_OPTIONS;
  }

  handleAttrSearchChange(event) {
    this.attrSearchTerm = event.target.value;
  }

  handleToggleFilter() {
    this.filterAnnotated = !this.filterAnnotated;
  }

  get filterButtonVariant() {
    return this.filterAnnotated ? "brand" : "border";
  }

  handleToggleAttrSection(event) {
    const key = event.currentTarget.dataset.key;
    this.attrSectionExpandedMap = {
      ...this.attrSectionExpandedMap,
      [key]: !(this.attrSectionExpandedMap[key] === true)
    };
  }

  get attrSections() {
    const sections = [];
    const searchLower = (this.attrSearchTerm || "").toLowerCase();
    const annSnippets = this._productContext?.annotationSnippets || [];
    const classificationId = this._productContext?.classificationId;

    const thisItems = [];
    const productAttrs = this._productContext?.productAttributes || [];
    for (const attr of productAttrs) {
      if (searchLower && !attr.name.toLowerCase().includes(searchLower))
        continue;
      const annSnippet = annSnippets.find(
        (s) => s.name === attr.name && s.parentId === this.recordId
      );
      if (this.filterAnnotated && !annSnippet) continue;
      thisItems.push(
        this._buildAttrItem(
          "sys-" + attr.name,
          attr.name,
          attr.dataType,
          attr.domain,
          "sys",
          annSnippet,
          true,
          this.recordId,
          this.objectApiName
        )
      );
    }

    sections.push({
      key: "thisProduct",
      label: "This Product",
      count: thisItems.length,
      items: thisItems,
      expanded: this.attrSectionExpandedMap.thisProduct === true,
      hasItems: thisItems.length > 0,
      hasAdd: false
    });

    const classAttrs = this._productContext?.classificationAttributes || [];
    if (classAttrs.length > 0) {
      const inheritedItems = [];
      for (const attr of classAttrs) {
        if (searchLower && !attr.name.toLowerCase().includes(searchLower))
          continue;
        const annSnippet = annSnippets.find(
          (s) => s.name === attr.name && s.parentId === classificationId
        );
        if (this.filterAnnotated && !annSnippet) continue;
        inheritedItems.push(
          this._buildAttrItem(
            "cls-" + attr.name,
            attr.name,
            attr.dataType,
            attr.domain,
            "cls",
            annSnippet,
            true,
            classificationId,
            "ProductClassification"
          )
        );
      }
      sections.push({
        key: "inherited",
        label: "Inherited: " + (this._productContext?.classificationName || ""),
        count: inheritedItems.length,
        items: inheritedItems,
        expanded: this.attrSectionExpandedMap.inherited === true,
        hasItems: inheritedItems.length > 0,
        hasAdd: false
      });
    }

    const tree = this._productContext?.bundleTree || [];
    if (this.filterAnnotated) return sections;
    for (const node of tree) {
      if (node.nodeType === "group") continue;
      const nodeItems = [];
      for (const attr of node.attributes || []) {
        if (searchLower && !attr.name.toLowerCase().includes(searchLower))
          continue;
        const item = this._buildAttrItem(
          `child-${node.id}-${attr.name}`,
          attr.name,
          attr.dataType,
          attr.domain,
          "sys",
          null
        );
        item.readOnly = true;
        nodeItems.push(item);
      }
      for (const v of node.variables || []) {
        if (searchLower && !v.name.toLowerCase().includes(searchLower))
          continue;
        const parsed = parseVariableCml(v.cml);
        const item = this._buildAttrItem(
          `childvar-${v.id}`,
          v.name,
          parsed.dataType,
          parsed.domain,
          "var",
          null
        );
        item.readOnly = true;
        item.isVar = false;
        nodeItems.push(item);
      }
      if (nodeItems.length > 0) {
        const sectionKey = "child-" + node.id;
        sections.push({
          key: sectionKey,
          label: node.name,
          count: nodeItems.length,
          items: nodeItems,
          expanded: this.attrSectionExpandedMap[sectionKey] === true,
          hasItems: true,
          hasAdd: false
        });
      }
    }

    return sections;
  }

  _buildAttrItem(
    id,
    name,
    dataType,
    domain,
    source,
    annSnippet,
    isEnabled = true,
    ownerId = null,
    ownerObjectApiName = null
  ) {
    const isSelected = this.selectedAttrItem && this.selectedAttrItem.id === id;
    let itemClass = "snippet-item";
    if (isSelected) itemClass += " selected";
    if (!isEnabled) itemClass += " disabled";
    return {
      id,
      name,
      dataType: dataType || "string",
      domain: domain || [],
      source,
      badge: source,
      icon:
        source === "var"
          ? "utility:edit"
          : source === "cls"
            ? "utility:bookmark"
            : "utility:settings",
      badgeClass: `attr-badge ${source}`,
      itemClass,
      isVar: source === "var",
      readOnly: false,
      snippetId: annSnippet ? annSnippet.id : null,
      annotationCml: annSnippet ? annSnippet.cml : "",
      varAnnotations: {},
      ownerId: ownerId || this.recordId,
      ownerObjectApiName: ownerObjectApiName || this.objectApiName
    };
  }

  get hasSelectedAttrItem() {
    return this.selectedAttrItem !== null;
  }

  get selectedAttrIsVar() {
    return this.selectedAttrItem?.source === "var";
  }

  get selectedAttrIsReadOnly() {
    return this.selectedAttrItem?.readOnly === true;
  }

  get selectedAttrHasDomain() {
    return (
      this.selectedAttrItem?.domain?.length > 0 &&
      this.selectedAttrItem?.source !== "var"
    );
  }

  get selectedAttrDomainStr() {
    return this.selectedAttrItem?.domain?.join(", ") || "";
  }

  get hasAttrAnnotations() {
    return this.attrAnnotations && this.attrAnnotations.length > 0;
  }

  handleAttrItemClick(event) {
    const itemId = event.currentTarget.dataset.id;
    for (const section of this.attrSections) {
      const item = section.items.find((i) => i.id === itemId);
      if (item) {
        this.selectAttrItem(item);
        break;
      }
    }
  }

  selectAttrItem(item) {
    this.selectedAttrItem = { ...item };

    if (item.source === "var") {
      const parsed = parseVariableCml(item.cml);
      this.editAttrName = item.name;
      this.editAttrType = parsed.dataType || "string";
      // Populate unified Value field: domain syntax or default value
      if (parsed.domain && parsed.domain.length > 0) {
        this.editAttrValue =
          "[" + parsed.domain.map((v) => `"${v}"`).join(", ") + "]";
      } else {
        this.editAttrValue = parsed.defaultValue || "";
      }
      this.isVarEnabled = parsed.active !== false;

      const anns = parsed.annotations || {};
      this.attrAnnotations = Object.entries(anns).map(([key, value]) => ({
        key,
        value: String(value)
      }));
    } else {
      this.editAttrName = item.name;
      this.editAttrType = item.dataType;
      this.editAttrValue = "";

      this.attrAnnotations = [];
      if (item.annotationCml) {
        const annMatch = item.annotationCml.match(/@\(([^)]*)\)/);
        if (annMatch) {
          const parts = annMatch[1].split(",");
          for (const part of parts) {
            const kvMatch = part.trim().match(/^(\w+)\s*=\s*(.+)$/);
            if (kvMatch) {
              this.attrAnnotations.push({
                key: kvMatch[1],
                value: kvMatch[2].trim().replace(/^"|"$/g, "")
              });
            }
          }
        }
      }
    }
  }

  handleAttrNameChange(event) {
    this.editAttrName = event.target.value;
  }

  handleAttrTypeChange(event) {
    this.editAttrType = event.detail.value;
  }

  handleAttrValueChange(event) {
    this.editAttrValue = event.target.value;
    // Only show suggestions if not typing domain syntax
    const val = (event.target.value || "").trim();
    this.showValueSuggestions = val.length > 0 && !val.startsWith("[");
  }

  handleValueFocusOut() {
    // Delay to allow mousedown on suggestion to fire first
    // eslint-disable-next-line @lwc/lwc/no-async-operation
    setTimeout(() => {
      this.showValueSuggestions = false;
    }, 200);
  }

  handleSuggestionClick(event) {
    this.editAttrValue = event.currentTarget.dataset.value;
    this.showValueSuggestions = false;
  }

  get valueSuggestions() {
    const filter = (this.editAttrValue || "").toLowerCase().trim();
    if (!filter || filter.startsWith("[")) return [];
    const suggestions = [];

    // 1. this.quantity — always concrete
    suggestions.push({
      id: "this-quantity",
      label: "this.quantity",
      description: "Current instance quantity",
      value: "this.quantity"
    });

    // 2. Parent bundle context: parent(attrName) for each real parent attribute/variable
    const parentBundles = this._productContext?.parentBundles || [];
    for (const parent of parentBundles) {
      for (const attr of parent.attributes || []) {
        suggestions.push({
          id: "parent-attr-" + parent.id + "-" + attr.name,
          label: `parent(${attr.name})`,
          description: `${parent.name}`,
          value: `parent(${attr.name})`
        });
      }
      for (const v of parent.variables || []) {
        suggestions.push({
          id: "parent-var-" + parent.id + "-" + v.name,
          label: `parent(${v.name})`,
          description: `${parent.name}`,
          value: `parent(${v.name})`
        });
      }
    }

    // 3. Bundle tree: cardinality(relName) and sum/min/max(attrName)
    // Type-level grammar: sum('(' IDENTIFIER ')') — just the attr name, no relation prefix
    const tree = this._productContext?.bundleTree || [];
    for (const node of tree) {
      if (node.nodeType === "group") continue;
      const relName = node.relationName || (node.name || "").toLowerCase();
      if (!relName) continue;

      suggestions.push({
        id: "cardinality-" + node.id,
        label: `cardinality(${relName})`,
        description: node.name,
        value: `cardinality(${relName})`
      });

      for (const attr of node.attributes || []) {
        for (const fnName of ["sum", "min", "max"]) {
          suggestions.push({
            id: `${fnName}-${node.id}-${attr.name}`,
            label: `${fnName}(${attr.name})`,
            description: `${fnName} across ${node.name}`,
            value: `${fnName}(${attr.name})`
          });
        }
      }
    }

    // Filter by typed input
    const filtered = suggestions.filter(
      (s) =>
        s.label.toLowerCase().includes(filter) ||
        s.description.toLowerCase().includes(filter)
    );
    return filtered.slice(0, 20);
  }

  get hasValueSuggestions() {
    return this.showValueSuggestions && this.valueSuggestions.length > 0;
  }

  handleAttrAnnotationChange(event) {
    this.attrAnnotations = event.detail.annotations;
  }

  handleVarEnabledToggle(event) {
    this.isVarEnabled = event.target.checked;
  }

  async handleSaveAttr() {
    if (!this.selectedAttrItem) return;
    this.isSavingAttr = true;

    try {
      const annotationCml = buildAnnotationCml(this.attrAnnotations);
      await saveAnnotationSnippet({
        recordId: this.selectedAttrItem.ownerId,
        objectApiName: this.selectedAttrItem.ownerObjectApiName,
        snippetId: this.selectedAttrItem.snippetId || null,
        attributeName: this.selectedAttrItem.name,
        annotationCml: annotationCml
      });
      showToast(this, "Success", "Properties saved", "success");

      this._pendingReselectId = this.selectedAttrItem.id;
      this._pendingReselectName = this.editAttrName;
      this.selectedAttrItem = null;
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
      this.isSavingAttr = false;
    }
  }

}
