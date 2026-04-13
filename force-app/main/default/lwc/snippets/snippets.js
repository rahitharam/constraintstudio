import { LightningElement, api, wire, track } from "lwc";
import {
  showToast,
  buildAnnotationCml,
  parseAnnotationCml,
  cmlSanitize,
  cmlToLower,
  cmlToTypeName,
  parseVariableCml,
  parseExternVarCml,
  isSnippetEnabled,
  escapeRegex,
  convertToISODate,
  convertToUSDate
} from "c/cmlUtils";
import {
  CONSTRAINT_KEYWORDS,
  DATA_TYPE_OPTIONS,
  EMPTY_STUB_PATTERN,
  SALES_TRANSACTION_FIELDS
} from "c/cmlConstants";
import getCMLSnippets from "@salesforce/apex/ConstraintStudioController.getCMLSnippets";
import deleteCMLSnippet from "@salesforce/apex/ConstraintStudioController.deleteCMLSnippet";
import saveCMLSnippet from "@salesforce/apex/ConstraintStudioController.saveCMLSnippet";
import createCMLSnippet from "@salesforce/apex/ConstraintStudioController.createCMLSnippet";
import getAttributeDefinitions from "@salesforce/apex/ConstraintStudioController.getAttributeDefinitions";
import getProductComponentSuggestions from "@salesforce/apex/ConstraintStudioController.getProductComponentSuggestions";
import getContextualProducts from "@salesforce/apex/ConstraintStudioController.getContextualProducts";
import getPicklistValues from "@salesforce/apex/ConstraintStudioController.getPicklistValues";
import findProductRelatedComponent from "@salesforce/apex/ConstraintStudioController.findProductRelatedComponent";
import generateCMLFromNaturalLanguage from "@salesforce/apex/ConstraintStudioController.generateCMLFromNaturalLanguage";
import getSuggestionPhrase from "@salesforce/apex/ConstraintStudioController.getSuggestionPhrase";
import getConstraintDescription from "@salesforce/apex/ConstraintStudioController.getConstraintDescription";
import getQuickTemplateCml from "@salesforce/apex/ConstraintStudioController.getQuickTemplateCml";
import getProductContext from "@salesforce/apex/ConstraintStudioController.getProductContext";
import getSharedExternVariables from "@salesforce/apex/ConstraintStudioController.getSharedExternVariables";
import saveVariableSnippet from "@salesforce/apex/ConstraintStudioController.saveVariableSnippet";
import { parseCml } from "./cmlParser";
import { generateCml } from "./cmlGenerator";

/** Active flag + CML body for list views — does not mutate snippet editor state. */
function readAnnotationActiveAndBody(cmlText) {
  if (!cmlText) {
    return { isActive: true, cmlCode: "" };
  }
  const annotationMatch = cmlText.match(/^@\(([^)]+)\)\s*/);
  if (!annotationMatch) {
    return { isActive: true, cmlCode: cmlText };
  }
  let isActive = true;
  const parts = annotationMatch[1].split(",").map((p) => p.trim());
  parts.forEach((part) => {
    const eqIdx = part.indexOf("=");
    if (eqIdx === -1) return;
    const key = part.substring(0, eqIdx).trim();
    let val = part.substring(eqIdx + 1).trim();
    val = val.replace(/^["']|["']$/g, "");
    if (key === "active") {
      isActive = val === "true";
    }
  });
  const cmlCode = cmlText.substring(annotationMatch[0].length);
  return { isActive, cmlCode };
}

export default class Snippets extends LightningElement {
  @api recordId;
  @api objectApiName;

  _productContext = null;
  _isStandalone = false;

  @api
  get productContext() {
    return this._productContext;
  }
  set productContext(value) {
    console.log(
      "[snippets] productContext received —",
      value
        ? `bundleTree: ${value.bundleTree?.length ?? "N/A"}, productAttrs: ${value.productAttributes?.length ?? "N/A"}, classAttrs: ${value.classificationAttributes?.length ?? "N/A"}`
        : "NULL"
    );
    this._productContext = value;
    if (value && (this._pendingVarReselectId || this._pendingVarReselectName)) {
      const pendingId = this._pendingVarReselectId;
      const pendingName = this._pendingVarReselectName;
      this._pendingVarReselectId = null;
      this._pendingVarReselectName = null;
      // eslint-disable-next-line @lwc/lwc/no-async-operation
      setTimeout(() => {
        const vars = value.variables || [];
        const v = pendingId
          ? vars.find((x) => x.id === pendingId)
          : vars.find((x) => x.name === pendingName);
        if (v) {
          this.selectVariableItem(v);
        }
      }, 0);
    }
    if (value && this.selectedSnippet) {
      this.loadAiSuggestionPhrase();
      this.loadAiQuickTemplate();
    }
    if (value) {
      this._loadExternVariables();
      // Pre-load AI content for first snippet when context becomes available
      if (this.snippets.length > 0 && !this.selectedSnippet) {
        const firstSnippet = this.snippets[0];
        this._preloadAiContentForSnippet(firstSnippet);
      }
    }
  }

  // ==================== SNIPPETS STATE ====================
  @track searchTerm = "";
  @track snippets = [];
  @track groupedSnippets = {
    constraints: {
      label: "Constraints",
      items: [],
      expanded: false,
      keyword: "constraint",
      icon: "utility:rules",
      accentColor: "#0070D2"
    },
    autoInclude: {
      label: "Auto-Include",
      items: [],
      expanded: false,
      keyword: "require",
      icon: "utility:add",
      accentColor: "#1AA179"
    },
    autoExclude: {
      label: "Auto-Exclude",
      items: [],
      expanded: false,
      keyword: "exclude",
      icon: "utility:ban",
      accentColor: "#8B3A00"
    },
    message: {
      label: "Message",
      items: [],
      expanded: false,
      keyword: "message",
      icon: "utility:chat",
      accentColor: "#0070D2"
    },
    recommend: {
      label: "Recommend",
      items: [],
      expanded: false,
      keyword: "recommend",
      icon: "utility:like",
      accentColor: "#2E7D32"
    },
    rule: {
      label: "Rule",
      items: [],
      expanded: false,
      keyword: "rule",
      icon: "utility:settings",
      accentColor: "#9050E9"
    }
  };

  @track selectedSnippet = null;
  _pendingVarReselectId = null;
  _pendingVarReselectName = null;
  @track selectedVariableItem = null;
  @track editVarName = "";
  @track editVarType = "string";
  @track editVarValue = "";
  @track varEditorAnnotations = [];
  @track isVarEnabled = true;
  @track isSavingVariable = false;
  @track variablesSectionExpanded = true;
  @track editLabel = "";
  @track editDescription = "";
  @track editStartDate = "";
  @track editEndDate = "";
  @track editCML = "";
  @track isActive = true;
  /** Transaction Scope (Virtual bundle): when true, rule also applies at group level. Stored as @(applicableToGroups=true). */
  @track applicableToGroups = false;
  @track visualState = null;
  @track isParseableVisual = true;
  _rawCml = "";
  @track isSaving = false;
  @track aiInstruction = "";
  @track isGeneratingCml = false;
  @track aiGenerateError = "";
  @track aiGenerateErrorDetail = "";
  @track aiSuggestedPlaceholder = "";
  @track aiQuickTemplate = null;
  @track isLoadingAiSuggestion = false;
  @track isLoadingAiTemplate = false;
  @track isSuggestingLabel = false;
  @track userHasEditedLabelOrDescription = false;
  _preTabularCml = "";

  // AI content caching to avoid re-fetching
  _aiSuggestionCache = new Map(); // snippetId -> suggestion text
  _aiTemplateCache = new Map(); // snippetId -> template object

  @track attributeDefinitions = [];
  @track productComponentSuggestions = [];
  @track idMappings = {};
  @track annotations = [];
  @track contextExpanded = false;

  wiredSnippetsResult;
  allSuggestions = [];
  @track _externVariables = [];

  @track codeEditorHighlight = false;
  _codeEditorHighlightTimeout = null;
  @track aiSectionExpanded = true;
  @track templatesSectionExpanded = true;
  @track templateCarouselIndex = 0;

  // ==================== WIRE HANDLERS ====================

  @wire(getAttributeDefinitions, {
    recordId: "$recordId",
    objectApiName: "$objectApiName"
  })
  wiredAttributeDefinitions(result) {
    if (result.data) {
      this.updateCombinedSuggestions("attributes", result.data);
    } else if (result.error) {
      console.error("Error loading attribute definitions:", result.error);
    }
  }

  @wire(getProductComponentSuggestions, {
    recordId: "$recordId"
  })
  wiredProductComponentSuggestions(result) {
    if (this.objectApiName === "Product2") {
      if (result.data) {
        this.updateCombinedSuggestions("products", result.data);
      } else if (result.error) {
        console.error(
          "Error loading product component suggestions:",
          result.error
        );
      }
    }
  }

  updateCombinedSuggestions(source, data) {
    if (source === "attributes") {
      this.attributeDefinitions = [...data];
    } else if (source === "products") {
      this.productComponentSuggestions = [...data];
    }

    const combined = [
      ...this.attributeDefinitions,
      ...this.productComponentSuggestions
    ];

    this.allSuggestions = combined;
    this.attributeDefinitions = combined;
  }

  async _loadExternVariables() {
    try {
      const vars = await getSharedExternVariables({
        cacheBuster: Date.now().toString()
      });
      this._externVariables = (vars || []).map((v) => ({
        name: v.Label__c || v.Name,
        dataType: "string",
        cml: v.CML__c
      }));
    } catch (e) {
      console.error("Error loading extern variables for tree:", e);
      this._externVariables = [];
    }
  }

  // ==================== TRANSLATION HELPERS ====================

  async translateToIds(cmlText) {
    if (!cmlText) return cmlText;

    let translated = cmlText;

    const bracketPattern = /([\w]+)\[([\w]+)\]/g;
    const matches = [...cmlText.matchAll(bracketPattern)];

    for (const match of matches) {
      const groupName = match[1];
      const productName = match[2];
      const fullPattern = match[0];

      const groupSuggestion = this.allSuggestions.find(
        (s) => s.actualName === groupName && s.type === "ProductComponentGroup"
      );
      const productSuggestion = this.allSuggestions.find(
        (s) =>
          s.actualName === productName &&
          s.value &&
          s.value.startsWith("Product2_")
      );

      if (groupSuggestion && productSuggestion) {
        const groupId = groupSuggestion.recordId;
        const productId = productSuggestion.value.replace("Product2_", "");

        try {
          const result = await findProductRelatedComponent({
            productComponentGroupId: groupId,
            product2Id: productId
          });

          if (result) {
            let replacement;
            if (result.useProductComponentGroup === "true") {
              replacement = `REL_ProductComponentGroup_${result.groupId}[Product2_${productId}]`;
            } else {
              replacement = `REL_ProductRelatedComponent_${result.prcId}[Product2_${productId}]`;
            }
            translated = translated.replace(fullPattern, replacement);
          }
        } catch (error) {
          console.error("Error finding ProductRelatedComponent:", error);
        }
      }
    }

    const attrReplacements = [];
    this.allSuggestions.forEach((suggestion) => {
      if (suggestion.actualName && suggestion.value) {
        if (suggestion.type === "Attribute") {
          const regex = new RegExp(
            "\\b" + escapeRegex(suggestion.actualName) + "\\b",
            "g"
          );
          const before = translated;
          translated = translated.replace(regex, suggestion.value);
          if (translated !== before) {
            attrReplacements.push({
              name: suggestion.actualName,
              id: suggestion.value
            });
          }
        }
      }
    });
    return translated;
  }

  translateToDisplayNames(cmlText) {
    if (!cmlText) return cmlText;

    let translated = cmlText;

    this.allSuggestions.forEach((suggestion) => {
      if (suggestion.value && suggestion.actualName) {
        if (
          suggestion.type === "ProductComponentGroup" ||
          suggestion.type === "Product" ||
          suggestion.value.startsWith("Product2_")
        ) {
          const regex = new RegExp(
            "\\b" + escapeRegex(suggestion.value) + "\\b",
            "g"
          );
          translated = translated.replace(regex, suggestion.actualName);
        }
      }
    });

    return translated;
  }

  // ==================== LIFECYCLE ====================

  connectedCallback() {
    if (!this._productContext) {
      this._isStandalone = true;
      this.loadProductContext();
    }
    this.loadSnippets();
  }

  async loadProductContext() {
    console.log(
      "[snippets] loadProductContext start — recordId:",
      this.recordId,
      "objectApiName:",
      this.objectApiName
    );
    try {
      const result = await getProductContext({
        recordId: this.recordId,
        objectApiName: this.objectApiName
      });
      console.log(
        "[snippets] getProductContext OK —",
        "bundleTree:",
        result?.bundleTree?.length ?? "N/A",
        "productAttrs:",
        result?.productAttributes?.length ?? "N/A"
      );
      this.productContext = result;
    } catch (error) {
      console.error(
        "[snippets] getProductContext FAILED — recordId:",
        this.recordId,
        "error:",
        error
      );
    }
  }

  // ==================== PRODUCT CONTEXT GETTERS ====================

  get hasProductContext() {
    return this._productContext != null;
  }

  get hasProductAttributes() {
    return this._productContext?.productAttributes?.length > 0;
  }

  get hasClassificationAttributes() {
    return this._productContext?.classificationAttributes?.length > 0;
  }

  get hasBundleTree() {
    return this._productContext?.bundleTree?.length > 0;
  }

  get formattedBundleTree() {
    if (!this._productContext?.bundleTree) return [];
    return this._productContext.bundleTree.map((node) => ({
      ...node,
      isBundle: node.nodeType === "bundle",
      isProduct: node.nodeType === "product",
      indentStyle: `padding-left: ${node.depth * 16 + 16}px`,
      hasAttributes: node.attributes && node.attributes.length > 0,
      formattedAttributes: (node.attributes || []).map((a) => ({
        ...a,
        hasDomain: a.domain && a.domain.length > 0,
        domainStr: a.domain ? a.domain.join(", ") : ""
      })),
      hasVariables: node.variables && node.variables.length > 0,
      formattedVariables: (node.variables || []).map((v) => ({
        ...v,
        dataType: parseVariableCml(v.cml).dataType
      }))
    }));
  }

  get formattedProductAttributes() {
    if (!this._productContext?.productAttributes) return [];
    return this._productContext.productAttributes.map((a) => ({
      ...a,
      hasDomain: a.domain && a.domain.length > 0,
      domainStr: a.domain ? a.domain.join(", ") : ""
    }));
  }

  get formattedClassificationAttributes() {
    if (!this._productContext?.classificationAttributes) return [];
    return this._productContext.classificationAttributes.map((a) => ({
      ...a,
      hasDomain: a.domain && a.domain.length > 0,
      domainStr: a.domain ? a.domain.join(", ") : ""
    }));
  }

  get hasContextVariables() {
    return this._productContext?.variables?.length > 0;
  }

  get formattedContextVariables() {
    if (!this._productContext?.variables) return [];
    return this._productContext.variables.map((v) => ({
      ...v,
      dataType: parseVariableCml(v.cml).dataType
    }));
  }

  get contextToggleIcon() {
    return this.contextExpanded
      ? "utility:chevrondown"
      : "utility:chevronright";
  }

  get isTransactionScopeRules() {
    return (
      this.objectApiName === "Product2" &&
      this._productContext?.isVirtualProduct === true
    );
  }

  /** Show only on Transaction Scope Rules, when editing a snippet in Visual mode. */
  get showApplicableToGroupsCheckbox() {
    return this.isTransactionScopeRules && this.hasSelectedSnippet;
  }

  handleContextToggle() {
    this.contextExpanded = !this.contextExpanded;
  }

  // ==================== CML CONTEXT MAP (for intellisense) ====================

  get cmlContextMap() {
    if (!this._productContext) {
      console.warn(
        "[snippets] cmlContextMap: _productContext is null — dropdowns will be empty"
      );
      return null;
    }

    // Build attributes (same for both modes) — unified for intellisense
    const attributes = [];
    const seen = new Set();
    const addAttr = (a) => {
      if (!seen.has(a.name)) {
        seen.add(a.name);
        attributes.push({
          name: a.name,
          dataType: a.dataType || "string",
          domain: a.domain || []
        });
      }
    };
    (this._productContext.productAttributes || []).forEach(addAttr);
    (this._productContext.classificationAttributes || []).forEach(addAttr);
    // Add SalesTransactionItem fields to root-level attributes
    SALES_TRANSACTION_FIELDS.forEach(addAttr);
    (this._productContext.variables || []).forEach((v) => {
      const parsed = parseVariableCml(v.cml);
      addAttr({
        name: v.name,
        dataType: parsed.dataType,
        domain: parsed.domain || []
      });
    });

    // Separate categories for hierarchical tree dropdown
    const fields = [];
    const fieldsSeen = new Set();
    (this._productContext.productAttributes || []).forEach((a) => {
      if (!fieldsSeen.has(a.name)) {
        fieldsSeen.add(a.name);
        fields.push({
          name: a.name,
          dataType: a.dataType || "string",
          domain: a.domain || []
        });
      }
    });
    (this._productContext.classificationAttributes || []).forEach((a) => {
      if (!fieldsSeen.has(a.name)) {
        fieldsSeen.add(a.name);
        fields.push({
          name: a.name,
          dataType: a.dataType || "string",
          domain: a.domain || []
        });
      }
    });

    const localVariables = [];
    (this._productContext.variables || []).forEach((v) => {
      const parsed = parseVariableCml(v.cml);
      localVariables.push({
        name: v.name,
        dataType: parsed.dataType,
        domain: parsed.domain || []
      });
    });

    const tree = this._productContext.bundleTree || [];

    let ctxMap;
    ctxMap = this._buildFlatContextMap(attributes, tree);

    // Add separate arrays for hierarchical tree subcategories
    ctxMap.fields = fields;
    ctxMap.localVariables = localVariables;

    // Include extern variables for Global Variables section
    if (this._externVariables && this._externVariables.length > 0) {
      ctxMap.externVariables = this._externVariables.map((v) => {
        const parsed = parseExternVarCml(v.cml);
        return { name: v.name, dataType: parsed.dataType || "string" };
      });
    }

    // Extract relationship body variables from bundle tree nodes
    const relBodyVars = [];
    const relBodyVarSeen = new Set();
    for (const node of tree) {
      if (node.relBodyVariables && node.relBodyVariables.length > 0) {
        for (const bv of node.relBodyVariables) {
          if (!relBodyVarSeen.has(bv.name)) {
            relBodyVarSeen.add(bv.name);
            relBodyVars.push({
              name: bv.name,
              dataType: "integer",
              relationName: node.name || node.nodeName || ""
            });
          }
        }
      }
    }
    if (relBodyVars.length > 0) {
      ctxMap.relBodyVariables = relBodyVars;
    }

    console.log(
      "[cmlContextMap] Built contextMap:",
      "fields:",
      fields.length,
      "localVars:",
      localVariables.length,
      "externVars:",
      (ctxMap.externVariables || []).length,
      "relations:",
      ctxMap.relations ? Object.keys(ctxMap.relations) : "N/A"
    );

    return ctxMap;
  }

  _buildFlatContextMap(attributes, tree) {
    // Flat mode: no groups, direct relations
    // Build map of relations by product ID to support nested bundles
    const relationsById = new Map();
    const relations = {};

    console.log("=== BUILDING FLAT CONTEXT MAP ===");
    console.log("Total tree nodes:", tree.length);

    for (const node of tree) {
      if (!node.name) continue;

      // Handle classification-relation nodes
      if (
        node.nodeType === "classification-relation" &&
        node.isQualifiedClassificationRelation
      ) {
        console.log("Processing classification-relation:", node.nodeName);
        const relationName = cmlToLower(node.nodeName);

        const classBodyVars = (node.relBodyVariables || []).map((bv) => ({
          name: bv.name,
          expression: bv.cml || ""
        }));

        const classRel = {
          typeName: node.classificationName,
          minCardinality: node.minQuantity || 0,
          maxCardinality: node.maxQuantity || 999,
          isClassificationRelation: true,
          isPolymorphicQualification: node.isPolymorphicQualification || false,
          classificationId: node.classificationId,
          subtypes: {},
          attributes: node.attributes || [],
          bodyVariables: classBodyVars
        };
        if (node.pcgName) {
          classRel.pcgGroup = node.pcgName;
        }

        // Add all subtypes with their attributes
        if (node.childProductTypes) {
          node.childProductTypes.forEach((subtype) => {
            const subtypeKey = subtype.typeName.toLowerCase();
            const stAttrs = [...(subtype.attributes || [])];
            if (subtype.variables?.length) {
              for (const v of subtype.variables) {
                const parsed = parseVariableCml(v.cml);
                stAttrs.push({
                  name: v.name,
                  dataType: parsed.dataType,
                  domain: parsed.domain || [],
                  isVariable: true
                });
              }
            }
            classRel.subtypes[subtypeKey] = {
              id: subtype.id,
              typeName: subtype.typeName,
              name: subtype.name,
              attributes: stAttrs
            };
          });
        }

        // Store by node ID for nested lookup
        relationsById.set(node.id, classRel);

        if (node.depth === 0) {
          relations[relationName] = classRel;
        } else {
          // Nested classification relation (find parent bundle)
          for (let i = tree.indexOf(node) - 1; i >= 0; i--) {
            const candidate = tree[i];
            if (
              candidate.nodeType === "bundle" &&
              candidate.depth === node.depth - 1
            ) {
              const parentRel = relationsById.get(candidate.id);
              if (parentRel) {
                if (!parentRel.relations) parentRel.relations = {};
                parentRel.relations[relationName] = classRel;
              }
              break;
            }
          }
        }
        continue;
      }

      if (node.nodeType !== "product" && node.nodeType !== "bundle") continue;

      const relationName = cmlToLower(node.name);
      const typeName = cmlToTypeName(node.name);
      console.log(
        `Processing product: ${node.name} -> relation: ${relationName}, type: ${typeName}, depth: ${node.depth}, classGroup: ${node.classificationTypeName || "none"}`
      );
      const pAttrs = (node.attributes || []).map((a) => ({
        name: a.name,
        dataType: a.dataType || "string",
        domain: a.domain || []
      }));
      // Add SalesTransactionItem fields (available on every product/bundle)
      for (const f of SALES_TRANSACTION_FIELDS) {
        if (!pAttrs.find((a) => a.name === f.name)) {
          pAttrs.push({
            name: f.name,
            dataType: f.dataType,
            domain: f.domain || []
          });
        }
      }
      if (node.variables) {
        for (const v of node.variables) {
          const parsed = parseVariableCml(v.cml);
          pAttrs.push({
            name: v.name,
            dataType: parsed.dataType,
            domain: parsed.domain || [],
            isVariable: true
          });
        }
      }

      let minCard = 0;
      let maxCard = 999;
      if (node.minQuantity != null) {
        minCard = node.minQuantity;
      } else if (node.isRequired) {
        minCard = 1;
      }
      if (node.maxQuantity != null) {
        maxCard = node.maxQuantity;
      }

      const bodyVars = (node.relBodyVariables || []).map((bv) => ({
        name: bv.name,
        expression: bv.cml || ""
      }));

      const relObj = {
        typeName,
        attributes: pAttrs,
        minCardinality: minCard,
        maxCardinality: maxCard,
        isDefault: node.isDefaultComponent || false,
        defaultQty: node.quantity,
        bodyVariables: bodyVars
      };
      if (node.classificationTypeName) {
        relObj.classificationGroup = node.classificationTypeName;
      }
      if (node.pcgName) {
        relObj.pcgGroup = node.pcgName;
      }

      // In flat mode, depth pattern: 0 = direct child, 1 = grandchild, 2 = great-grandchild (sequential)
      // Store by node ID for nested lookup
      relationsById.set(node.id, relObj);

      if (node.depth === 0) {
        // Direct child of root
        relations[relationName] = relObj;
      } else {
        // Find parent bundle by walking backwards in tree
        // Parent is the previous bundle node at (depth - 1)
        for (let i = tree.indexOf(node) - 1; i >= 0; i--) {
          const candidate = tree[i];
          if (
            candidate.nodeType === "bundle" &&
            candidate.depth === node.depth - 1
          ) {
            const parentRel = relationsById.get(candidate.id);
            if (parentRel) {
              if (!parentRel.relations) parentRel.relations = {};
              parentRel.relations[relationName] = relObj;
            }
            break;
          }
        }
      }
    }

    console.log("=== FLAT CONTEXT MAP BUILT ===");
    console.log("Relations created:", Object.keys(relations));
    Object.keys(relations).forEach((relName) => {
      const rel = relations[relName];
      console.log(
        `  ${relName} : ${rel.typeName} | isClassification: ${rel.isClassificationRelation || false}`
      );
      if (rel.subtypes && Object.keys(rel.subtypes).length > 0) {
        console.log("    subtypes:", Object.keys(rel.subtypes));
      }
    });

    return { attributes, relations };
  }

  // ==================== CML TEMPLATE SUGGESTIONS ====================

  handleToggleAiSection() {
    this.aiSectionExpanded = !this.aiSectionExpanded;
  }

  handleToggleTemplatesSection() {
    this.templatesSectionExpanded = !this.templatesSectionExpanded;
  }

  handleToggleAiSectionKeydown(event) {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      this.handleToggleAiSection();
    }
  }

  handleToggleTemplatesSectionKeydown(event) {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      this.handleToggleTemplatesSection();
    }
  }

  get aiSectionChevron() {
    return this.aiSectionExpanded
      ? "utility:chevrondown"
      : "utility:chevronright";
  }

  get templatesSectionChevron() {
    return this.templatesSectionExpanded
      ? "utility:chevrondown"
      : "utility:chevronright";
  }

  handleTemplateClick(event) {
    const tmplId = event.currentTarget.dataset.id;
    const tmpl = tmplId
      ? this.allCmlTemplates.find((t) => t.id === tmplId)
      : this.currentCarouselTemplate;
    if (tmpl) {
      this.editCML = tmpl.cml;
      this._rawCml = tmpl.cml;
      this._syncCmlToVisual();
      if (tmpl.cml) this._highlightCodeEditor();
      if ((this.editCML || "").trim()) {
        this._autoSuggestLabel(true);
      }
    }
  }

  handleCmlEditorBlur() {
    if ((this.editCML || "").trim() && !(this.editLabel || "").trim()) {
      this._autoSuggestLabel();
    }
  }

  async handleSuggestLabel() {
    const cml = (this.editCML || "").trim();
    if (!cml) {
      showToast(this, "Info", "Enter or generate rule first", "info");
      return;
    }
    this.isSuggestingLabel = true;
    try {
      const contextJson = this.buildContextJsonForAI();
      const keyword = this._detectSnippetKeyword();
      console.log("[AI Name/Desc] cml:", cml);
      console.log("[AI Name/Desc] context:", contextJson);
      const result = await getConstraintDescription({
        cml,
        contextJson,
        keyword
      });
      console.log("[AI Name/Desc] response:", result);
      if (result.text) {
        const { description, shortLabel } = this._parseDescriptionResponse(
          String(result.text)
        );
        this.editDescription = description;
        this.editLabel = shortLabel;
        this._refreshLeftPaneLabel();
      } else if (result.error) {
        showToast(this, "Error", result.error, "error");
      }
    } catch (e) {
      showToast(
        this,
        "Error",
        e.body?.message || e.message || "Failed to suggest label.",
        "error"
      );
    } finally {
      this.isSuggestingLabel = false;
    }
  }

  _highlightCodeEditor() {
    if (this._codeEditorHighlightTimeout)
      clearTimeout(this._codeEditorHighlightTimeout);
    this.codeEditorHighlight = true;
    this._codeEditorHighlightTimeout = setTimeout(() => {
      this.codeEditorHighlight = false;
      this._codeEditorHighlightTimeout = null;
    }, 1600);
  }

  get codeEditorContainerClass() {
    return this.codeEditorHighlight
      ? "code-editor code-editor-highlight"
      : "code-editor";
  }

  get visualEditorContainerClass() {
    return this.codeEditorHighlight
      ? "visual-editor visual-editor-highlight"
      : "visual-editor";
  }

  /**
   * Pre-loads AI content for a snippet in the background (populates cache without UI state changes)
   */
  async _preloadAiContentForSnippet(snippet) {
    if (!this._productContext || !snippet) return;

    const snippetId = snippet.Id;

    // Skip if already cached
    if (
      this._aiSuggestionCache.has(snippetId) &&
      this._aiTemplateCache.has(snippetId)
    ) {
      return;
    }

    try {
      // Temporarily select this snippet to get proper context
      const previousSelection = this.selectedSnippet;
      this.selectedSnippet = snippet;

      const contextJson = this.buildContextJsonForAI();
      const keyword = this._detectSnippetKeyword();

      // Pre-load both suggestion and template in parallel
      const promises = [];

      if (!this._aiSuggestionCache.has(snippetId)) {
        const suggestionInstruction =
          this._getSuggestionPhraseInstruction(keyword);
        promises.push(
          getSuggestionPhrase({ contextJson, keyword, suggestionInstruction })
            .then((result) => {
              if (result.text) {
                this._aiSuggestionCache.set(snippetId, result.text);
              } else if (result.error) {
                console.warn("[AI] Suggestion phrase error:", result.error);
              }
            })
            .catch((e) =>
              console.warn(
                "[AI] Suggestion phrase failed:",
                e?.body?.message || e?.message
              )
            )
        );
      }

      if (!this._aiTemplateCache.has(snippetId)) {
        promises.push(
          getQuickTemplateCml({ contextJson, keyword })
            .then((result) => {
              if (result.text) {
                const template = {
                  id: "ai-quick",
                  label: "Generated for this product",
                  description:
                    "AI-generated rule using your product attributes and components",
                  cml: result.text
                };
                this._aiTemplateCache.set(snippetId, template);
              } else if (result.error) {
                console.warn("[AI] Quick template error:", result.error);
              }
            })
            .catch((e) =>
              console.warn(
                "[AI] Quick template failed:",
                e?.body?.message || e?.message
              )
            )
        );
      }

      await Promise.all(promises);

      // Restore previous selection
      this.selectedSnippet = previousSelection;
    } catch (e) {
      // Non-blocking, silent failure
    }
  }

  async loadAiSuggestionPhrase() {
    if (
      !this._productContext ||
      !this.selectedSnippet ||
      this.isLoadingAiSuggestion
    )
      return;

    const snippetId = this.selectedSnippet.Id;

    // Check cache first for instant loading
    if (this._aiSuggestionCache.has(snippetId)) {
      this.aiSuggestedPlaceholder = this._aiSuggestionCache.get(snippetId);
      return;
    }

    this.isLoadingAiSuggestion = true;
    this.aiSuggestedPlaceholder = "";
    try {
      const contextJson = this.buildContextJsonForAI();
      const keyword = this._detectSnippetKeyword();
      const suggestionInstruction =
        this._getSuggestionPhraseInstruction(keyword);
      console.log("[AI Suggestion] keyword:", keyword);
      console.log("[AI Suggestion] instruction:", suggestionInstruction);
      console.log("[AI Suggestion] context:", contextJson);
      const result = await getSuggestionPhrase({
        contextJson,
        keyword,
        suggestionInstruction
      });
      if (result.text) {
        this.aiSuggestedPlaceholder = result.text;
        // Cache for future use
        this._aiSuggestionCache.set(snippetId, result.text);
      }
    } catch (e) {
      // Non-blocking
    } finally {
      this.isLoadingAiSuggestion = false;
    }
  }

  _getSuggestionPhraseInstruction(keyword) {
    // Build inline context hints with actual names and domain values so the AI generates
    // specific, ready-to-use suggestions rather than generic placeholders.
    const rich = this._buildRichContextForAI();
    let attrHints = "";
    let compHints = "";
    let exampleHint = "";

    if (rich) {
      // Up to 4 root attributes with their first 3 domain values
      const attrParts = rich.rootAttributes.slice(0, 4).map((a) => {
        const vals = (a.domain || [])
          .slice(0, 3)
          .map((v) => `"${v}"`)
          .join(", ");
        return vals ? `${a.name} [${vals}]` : a.name;
      });
      if (attrParts.length) attrHints = ` Attributes: ${attrParts.join(", ")}.`;

      // Up to 3 components with their type name and cardinality
      const compParts = rich.components.slice(0, 3).map((c) => {
        const compAttr =
          (c.attributes || []).find((a) => a.domain && a.domain.length) ||
          c.attributes?.[0];
        const attrNote = compAttr
          ? ` (has ${compAttr.name}${
              compAttr.domain?.length
                ? ` [${compAttr.domain
                    .slice(0, 3)
                    .map((v) => `"${v}"`)
                    .join(", ")}]`
                : ""
            })`
          : "";
        return `${c.typeName}${attrNote} at ${c.path}`;
      });
      if (compParts.length) compHints = ` Components: ${compParts.join("; ")}.`;

      // Inject a ready-made example for each keyword
      const g = rich.syntaxGuide || {};
      if (keyword === "constraint" && g.rootAttrExample)
        exampleHint = ` E.g.: "${g.rootAttrExample}".`;
      else if (keyword === "constraint" && g.componentAttrExample)
        exampleHint = ` E.g.: "${g.componentAttrExample}".`;
      else if (keyword === "require" && g.requireExample)
        exampleHint = ` E.g.: "${g.requireExample}".`;
      else if (keyword === "exclude" && g.excludeExample)
        exampleHint = ` E.g.: "${g.excludeExample}".`;
    }

    const base =
      {
        constraint: `Describe a constraint rule in one plain-English sentence using the specific attribute names and values listed below. Be concrete — name the attribute AND its value (e.g. "when Color is Red, restrict Brand to Dell"). Do NOT use require, exclude, message, setdefault, preference, or rule.`,
        preference: `Describe a soft constraint in one plain-English sentence using the specific attribute names and values below. A preference is a best-effort condition — the engine applies it if possible but will not block configuration if it cannot (e.g. "softly set Color to Red", "apply Size = Large when possible", "when Laptop is selected, try to include Mouse"). Do NOT frame it as ranking or ordering. Do NOT use constraint, require, exclude, message, setdefault, or rule.`,
        require: `Describe a require rule in one sentence using the specific component names below (pattern: "when [attr] is [value], require [Component]"). Be concrete — name the actual component.`,
        exclude: `Describe an exclude rule in one sentence using the specific component names below (pattern: "when [attr] is [value], exclude [Component]"). Be concrete — name the actual component.`,
        message: `Describe a message rule in one sentence (pattern: "when [condition], show message [text]"). Be specific about the condition.`,
        setdefault: `Describe a setdefault rule in one sentence using the specific component or attribute names below (pattern: "when [attr] is [value], default [Component] quantity to [N]").`,
        recommend: `Describe a recommend rule in one sentence (pattern: "when [condition], recommend [product/attribute]"). Be specific about the condition and target.`,
        rule: `Describe a rule in one sentence (pattern: "when [condition], run [ActionName]"). Be specific about the condition.`
      }[keyword] || "Describe a rule in one plain-English sentence.";

    return (
      base +
      attrHints +
      compHints +
      exampleHint +
      " Output one sentence only. Do not output CML syntax or code."
    );
  }

  async loadAiQuickTemplate() {
    if (
      !this._productContext ||
      !this.selectedSnippet ||
      this.isLoadingAiTemplate
    )
      return;

    const snippetId = this.selectedSnippet.Id;

    // Check cache first for instant loading
    if (this._aiTemplateCache.has(snippetId)) {
      this.aiQuickTemplate = this._aiTemplateCache.get(snippetId);
      return;
    }

    this.isLoadingAiTemplate = true;
    this.aiQuickTemplate = null;
    try {
      const contextJson = this.buildContextJsonForAI();
      const keyword = this._detectSnippetKeyword();
      const result = await getQuickTemplateCml({ contextJson, keyword });
      if (result.text) {
        const template = {
          id: "ai-quick",
          label: "Generated for this product",
          description:
            "AI-generated CML using your product attributes and components",
          cml: result.text,
          isAi: true
        };
        this.aiQuickTemplate = template;
        // Cache for future use
        this._aiTemplateCache.set(snippetId, template);
      }
    } catch (e) {
      // Non-blocking
    } finally {
      this.isLoadingAiTemplate = false;
    }
  }

  _formatRelationPath(node) {
    if (!node) return "";

    if (
      node.isClassificationRelation &&
      node.subtypes &&
      node.subtypes.length > 0
    ) {
      const firstSubtype = node.subtypes[0];
      return `${node.relationName}[${firstSubtype.typeName}]`;
    }

    return `${node.relationName}[${node.typeName}]`;
  }

  get cmlTemplates() {
    if (!this._productContext && !this.selectedSnippet) return [];
    const templates = [];
    const keyword = this._detectSnippetKeyword();
    const allAttrs = this._getSuggestionAttributes();
    const firstAttr = allAttrs[0];
    const secondAttr = allAttrs[1];
    const firstWithDomain = allAttrs.find(
      (a) => a.domain && a.domain.length > 0
    );
    const bundleNodes = this._getBundleGroupsAndProducts();
    const val0 = firstAttr?.domain?.[0];
    const val1 = secondAttr?.domain?.[0];
    let id = 0;

    if (keyword === "constraint") {
      if (firstWithDomain) {
        const domain = firstWithDomain.domain
          .slice(0, 4)
          .map((v) => `"${v}"`)
          .join(", ");
        templates.push({
          id: `t-${id++}`,
          label: `Restrict ${firstWithDomain.name} to allowed values`,
          description: `Use only values from the ${firstWithDomain.name} domain`,
          cml: `constraint(${firstWithDomain.name} in [${domain}]);`
        });
      }
      if (firstAttr) {
        const val = val0 ? `"${val0}"` : '"value"';
        templates.push({
          id: `t-${id++}`,
          label: `${firstAttr.name} must equal ${val0 || "value"}`,
          description: `Fix ${firstAttr.name} to one value; replace if needed`,
          cml: `constraint(${firstAttr.name} == ${val});`
        });
      }
      if (bundleNodes.length > 0 && firstAttr) {
        const n = bundleNodes[0];
        const childVal = val0 ? `"${val0}"` : '"value"';
        templates.push({
          id: `t-${id++}`,
          label: `Constrain ${n.typeName}.${firstAttr.name}`,
          description: `When selecting ${n.typeName}, restrict its ${firstAttr.name}${val0 ? ` to ${val0}` : ""}`,
          cml: `constraint(${this._formatRelationPath(n)}.${firstAttr.name} == ${childVal});`
        });
      }
      if (allAttrs.length >= 2) {
        const a0 = allAttrs[0];
        const a1 = allAttrs[1];
        const v1 = val1 ? `"${val1}"` : '"value"';
        const expl = val1
          ? `Restrict ${a0.name} when ${a1.name} is ${val1}`
          : `Restrict ${a0.name} when ${a1.name} holds`;
        templates.push({
          id: `t-${id++}`,
          label: `When ${a1.name} is ${val1 || "value"}, restrict ${a0.name}`,
          description: `Conditional: if ${a1.name} holds, then limit ${a0.name}`,
          cml: `constraint(${a1.name} == ${v1}, "${expl}");`
        });
      }
      if (bundleNodes.length >= 2) {
        const lhs = bundleNodes[0];
        const rhs = bundleNodes[1];
        templates.push({
          id: `t-${id++}`,
          label: `When ${lhs.typeName} then require ${rhs.typeName} (implies)`,
          description: `If ${lhs.typeName} is selected, ${rhs.typeName} must be present`,
          cml: `constraint(${this._formatRelationPath(lhs)} -> ${this._formatRelationPath(rhs)});`
        });
      }
      templates.push({
        id: `t-${id++}`,
        label: "Constraint with explanation",
        description: firstAttr
          ? `Condition on ${firstAttr.name} plus explanation`
          : "Condition plus user-facing explanation",
        cml:
          firstAttr && val0
            ? `constraint(${firstAttr.name} == "${val0}", "Explanation");`
            : 'constraint(condition, "Explanation for the constraint");'
      });
    } else if (keyword === "require") {
      if (bundleNodes.length > 0) {
        const n = bundleNodes[0];
        if (firstAttr) {
          const val = val0 ? `"${val0}"` : '"value"';
          templates.push({
            id: `t-${id++}`,
            label: `When ${firstAttr.name} is ${val0 || "value"}, require ${n.typeName}`,
            description: `If ${firstAttr.name} matches, user must add ${n.typeName}`,
            cml: `require(${firstAttr.name} == ${val}, ${this._formatRelationPath(n)} == 1);`
          });
        } else {
          templates.push({
            id: `t-${id++}`,
            label: `When condition, require ${n.typeName}`,
            description: `Replace "condition" with your expression; requires ${n.typeName}`,
            cml: `require(condition, ${this._formatRelationPath(n)} == 1);`
          });
        }
        if (bundleNodes.length >= 2) {
          const cond = bundleNodes[0];
          const comp = bundleNodes[1];
          templates.push({
            id: `t-${id++}`,
            label: `When ${cond.typeName} added, require ${comp.typeName}`,
            description: `Bundle rule: selecting ${cond.typeName} forces ${comp.typeName}`,
            cml: `require(${this._formatRelationPath(cond)} == 1, ${this._formatRelationPath(comp)} == 1);`
          });
        }
      }
      if (bundleNodes.length === 0 && firstAttr) {
        const val = val0 ? `"${val0}"` : '"value"';
        templates.push({
          id: `t-${id++}`,
          label: `When ${firstAttr.name}, require component`,
          description: `Replace relationName[TypeName] with your component ref`,
          cml: `require(${firstAttr.name} == ${val}, relationName[TypeName] == 1);`
        });
      }
    } else if (keyword === "exclude") {
      if (bundleNodes.length > 0) {
        const n = bundleNodes[0];
        const cond = firstAttr
          ? `${firstAttr.name} == "${val0 || "value"}"`
          : "condition";
        templates.push({
          id: `t-${id++}`,
          label: firstAttr
            ? `When ${firstAttr.name} is ${val0 || "value"}, exclude ${n.typeName}`
            : `When condition, exclude ${n.typeName}`,
          description: firstAttr
            ? `Blocks adding ${n.typeName} when ${firstAttr.name} matches`
            : `Replace condition; blocks adding ${n.typeName} when it holds`,
          cml: `exclude(${cond}, ${this._formatRelationPath(n)});`
        });
        if (firstAttr) {
          const val = val0 ? `"${val0}"` : '"value"';
          const msg = val0
            ? `Cannot add ${n.typeName} when ${firstAttr.name} is ${val0}`
            : `Cannot add ${n.typeName} when ${firstAttr.name} matches`;
          templates.push({
            id: `t-${id++}`,
            label: `Exclude ${n.typeName} when ${firstAttr.name} (with message)`,
            description: `Block ${n.typeName} and show reason to the user`,
            cml: `exclude(${firstAttr.name} == ${val}, ${this._formatRelationPath(n)}, "${msg}");`
          });
        }
        if (bundleNodes.length > 1 && firstAttr) {
          const other = bundleNodes[1];
          const childVal = val0 ? `"${val0}"` : '"value"';
          templates.push({
            id: `t-${id++}`,
            label: `When ${other.typeName}.${firstAttr.name} is ${val0 || "value"}, exclude ${n.typeName}`,
            description: `Exclude ${n.typeName} based on another component's ${firstAttr.name}`,
            cml: `exclude(${this._formatRelationPath(other)}.${firstAttr.name} == ${childVal}, ${this._formatRelationPath(n)});`
          });
        }
      }
      if (bundleNodes.length === 0 && firstAttr) {
        const val = val0 ? `"${val0}"` : '"value"';
        templates.push({
          id: `t-${id++}`,
          label: `When ${firstAttr.name} is ${val0 || "value"}, exclude component`,
          description:
            "Replace component ref with your relationName[TypeName]",
          cml: `exclude(${firstAttr.name} == ${val}, relationName[TypeName]);`
        });
      }
    } else if (keyword === "message") {
      if (firstAttr) {
        const val = val0 ? `"${val0}"` : '"value"';
        const msgVal = val0
          ? `Please select a value for ${firstAttr.name}.`
          : `Please select a valid value for ${firstAttr.name}.`;
        templates.push({
          id: `t-${id++}`,
          label: `When ${firstAttr.name} is ${val0 || "value"}, show message`,
          description: `Validation: prompt user when ${firstAttr.name} matches`,
          cml: `message(${firstAttr.name} == ${val}, "${msgVal}");`
        });
        templates.push({
          id: `t-${id++}`,
          label: `When ${firstAttr.name} is empty, show message`,
          description: `Require ${firstAttr.name}; show message if missing`,
          cml: `message(${firstAttr.name} == "" || ${firstAttr.name} == null, "Please enter a value for ${firstAttr.name}.");`
        });
      }
      templates.push({
        id: `t-${id++}`,
        label: firstAttr
          ? `Message when ${firstAttr.name} is set`
          : "Message when condition holds",
        description: firstAttr
          ? `Info message when ${firstAttr.name} has a value`
          : "Condition first, then the text to show",
        cml: firstAttr
          ? `message(${firstAttr.name} != null, "Informational message for ${firstAttr.name}.");`
          : 'message(condition, "User-facing message");'
      });
      if (firstAttr) {
        const val = val0 ? `"${val0}"` : '"value"';
        templates.push({
          id: `t-${id++}`,
          label: `Validate ${firstAttr.name}`,
          description: `Show message when ${firstAttr.name} equals value`,
          cml: `message(${firstAttr.name} == ${val}, "Please choose a value for ${firstAttr.name}.");`
        });
      }
    } else if (keyword === "setdefault") {
      if (bundleNodes.length > 0 && firstAttr) {
        const n = bundleNodes[0];
        const val = val0 ? `"${val0}"` : '"value"';
        templates.push({
          id: `t-${id++}`,
          label: `When ${firstAttr.name} is ${val0 || "value"}, default ${n.typeName} to 1`,
          description: `If ${firstAttr.name} matches, pre-select ${n.typeName}`,
          cml: `setdefault(${firstAttr.name} == ${val}, ${this._formatRelationPath(n)} == 1);`
        });
        if (bundleNodes.length >= 2) {
          const condNode = bundleNodes[0];
          const defaultNode = bundleNodes[1];
          templates.push({
            id: `t-${id++}`,
            label: `When ${condNode.typeName} added, default ${defaultNode.typeName}`,
            description: `Selecting ${condNode.typeName} auto-adds ${defaultNode.typeName}`,
            cml: `setdefault(${this._formatRelationPath(condNode)} == 1, ${this._formatRelationPath(defaultNode)} == 1);`
          });
        } else {
          templates.push({
            id: `t-${id++}`,
            label: firstAttr
              ? `When ${firstAttr.name} is ${val0 || "value"}, default ${n.typeName}`
              : `When condition, default ${n.typeName} to 1`,
            description: firstAttr
              ? `Pre-select ${n.typeName} when ${firstAttr.name} matches`
              : `Replace "condition"; then ${n.typeName} is defaulted`,
            cml:
              firstAttr && val0
                ? `setdefault(${firstAttr.name} == "${val0}", ${this._formatRelationPath(n)} == 1);`
                : `setdefault(condition, ${this._formatRelationPath(n)} == 1);`
          });
        }
      }
      if (bundleNodes.length === 0 && firstAttr) {
        const val = val0 ? `"${val0}"` : '"value"';
        templates.push({
          id: `t-${id++}`,
          label: `When ${firstAttr.name} is ${val0 || "value"}, default component`,
          description:
            "Replace relationName[TypeName] with your component ref",
          cml: `setdefault(${firstAttr.name} == ${val}, relationName[TypeName] == 1);`
        });
      }
      if (!firstAttr) {
        templates.push({
          id: `t-${id++}`,
          label: "Default component when condition",
          description: "Replace condition and component ref",
          cml: "setdefault(condition, relationName[TypeName] == 1);"
        });
      }
    } else if (keyword === "recommend") {
      if (bundleNodes.length > 0) {
        const n = bundleNodes[0];
        const path = this._formatRelationPath(n);
        templates.push({
          id: `t-${id++}`,
          label: `Recommend ${n.typeName}`,
          description: `Recommend ${n.typeName} type when condition is met`,
          cml: `rule(true, "RECOMMEND", "type", "${n.typeName}");`
        });
        templates.push({
          id: `t-${id++}`,
          label: `Recommend ${n.typeName} when selected`,
          description: `Recommend ${n.typeName} based on relation`,
          cml: `rule(${path} == 1, "RECOMMEND", "relation", "${path}", "type", "${n.typeName}");`
        });
      }
      if (firstAttr) {
        const val = val0 ? `"${val0}"` : '"value"';
        templates.push({
          id: `t-${id++}`,
          label: `Recommend ${firstAttr.name} value`,
          description: `Recommend specific ${firstAttr.name} values when condition is met`,
          cml: `rule(true, "RECOMMEND", "attribute", "${firstAttr.name}", "value", [${val}]);`
        });
      }
      templates.push({
        id: `t-${id++}`,
        label: "Recommend type (generic)",
        description: "Recommend a product type when condition is met",
        cml: 'rule(condition, "RECOMMEND", "type", "TypeName");'
      });
    } else if (keyword === "rule") {
      if (bundleNodes.length > 0) {
        const n = bundleNodes[0];
        const actionName = `OnSelect${n.typeName}`;
        templates.push({
          id: `t-${id++}`,
          label: `When ${n.typeName} added, run action`,
          description: `Trigger action when user selects ${n.typeName}`,
          cml: `rule(${this._formatRelationPath(n)} == 1, "${actionName}");`
        });
      }
      if (firstAttr) {
        const val = val0 ? `"${val0}"` : '"value"';
        const actionName = `On${firstAttr.name}Change`;
        templates.push({
          id: `t-${id++}`,
          label: `When ${firstAttr.name} is ${val0 || "value"}, run action`,
          description: `Trigger action when ${firstAttr.name} matches`,
          cml: `rule(${firstAttr.name} == ${val}, "${actionName}");`
        });
      }
      templates.push({
        id: `t-${id++}`,
        label: firstAttr
          ? `Run action when ${firstAttr.name} matches`
          : "Run action when condition",
        description: firstAttr
          ? `Replace action name; runs when ${firstAttr.name} holds`
          : "Replace condition and action name",
        cml:
          firstAttr && val0
            ? `rule(${firstAttr.name} == "${val0}", "ActionName");`
            : 'rule(condition, "ActionName");'
      });
    } else if (keyword === "table") {
      // Table constraint templates
      if (allAttrs.length >= 2) {
        const a0 = allAttrs[0];
        const a1 = allAttrs[1];
        const v00 = a0.domain?.[0] ? `"${a0.domain[0]}"` : "1";
        const v01 = a1.domain?.[0] ? `"${a1.domain[0]}"` : "1";
        const v10 = a0.domain?.[1] ? `"${a0.domain[1]}"` : "2";
        const v11 = a1.domain?.[1] ? `"${a1.domain[1]}"` : "2";
        templates.push({
          id: `t-${id++}`,
          label: `Table: ${a0.name} ↔ ${a1.name} lookup`,
          description: `Allowed combinations of ${a0.name} and ${a1.name}`,
          cml: `constraint(\n    table(${a0.name}, ${a1.name},\n        {${v00}, ${v01}},\n        {${v10}, ${v11}}\n    )\n);`
        });
      }
      if (allAttrs.length >= 3) {
        const a0 = allAttrs[0];
        const a1 = allAttrs[1];
        const a2 = allAttrs[2];
        const v0 = a0.domain?.[0] ? `"${a0.domain[0]}"` : "1";
        const v1 = a1.domain?.[0] ? `"${a1.domain[0]}"` : "1";
        const v2 = a2.domain?.[0] ? `"${a2.domain[0]}"` : "1";
        templates.push({
          id: `t-${id++}`,
          label: `Table: 3-column lookup`,
          description: `Allowed combinations of ${a0.name}, ${a1.name}, and ${a2.name}`,
          cml: `constraint(\n    table(${a0.name}, ${a1.name}, ${a2.name},\n        {${v0}, ${v1}, ${v2}}\n    )\n);`
        });
      }
      if (allAttrs.length >= 2) {
        const a0 = allAttrs[0];
        const a1 = allAttrs[1];
        const v0 = a0.domain?.[0] ? `"${a0.domain[0]}"` : "1";
        const v1 = a1.domain?.[0] ? `"${a1.domain[0]}"` : "1";
        templates.push({
          id: `t-${id++}`,
          label: `Untable: forbidden combinations`,
          description: `Disallowed combinations of ${a0.name} and ${a1.name}`,
          cml: `constraint(\n    untable(${a0.name}, ${a1.name},\n        {${v0}, ${v1}}\n    )\n);`
        });
      }
      if (bundleNodes.length > 0 && allAttrs.length >= 1) {
        const n = bundleNodes[0];
        const a0 = allAttrs[0];
        const path = this._formatRelationPath(n);
        templates.push({
          id: `t-${id++}`,
          label: `Table with port attribute`,
          description: `Lookup table using ${n.typeName} child attribute`,
          cml: `constraint(\n    table(${a0.name}, ${path}.${a0.name},\n        {${a0.domain?.[0] ? `"${a0.domain[0]}"` : "1"}, ${a0.domain?.[0] ? `"${a0.domain[0]}"` : "1"}}\n    )\n);`
        });
      }
      if (templates.length === 0) {
        templates.push({
          id: `t-${id++}`,
          label: "Table constraint (basic)",
          description: "Define allowed value combinations with a lookup table",
          cml: "constraint(\n    table(column1, column2,\n        {value1, value2},\n        {value3, value4}\n    )\n);"
        });
      }
    } else if (keyword === "preference") {
      // Soft attribute value preference — simple expression
      if (
        firstWithDomain &&
        firstWithDomain.domain &&
        firstWithDomain.domain.length >= 1
      ) {
        const v1 = `"${firstWithDomain.domain[0]}"`;
        templates.push({
          id: `t-${id++}`,
          label: `Softly set ${firstWithDomain.name} to ${firstWithDomain.domain[0]}`,
          description: `Best-effort: engine will try to set ${firstWithDomain.name} to ${firstWithDomain.domain[0]}, but won't block if it can't`,
          cml: `preference(${firstWithDomain.name} == ${v1});`
        });
      }
      // Conditional soft constraint — when attr, softly set another
      if (allAttrs.length >= 2) {
        const a0 = allAttrs[0];
        const a1 = allAttrs[1];
        const v0 = val0 ? `"${val0}"` : '"value"';
        const v1 = val1 ? `"${val1}"` : '"value"';
        templates.push({
          id: `t-${id++}`,
          label: `When ${a0.name} is ${val0 || "value"}, softly set ${a1.name}`,
          description: `If ${a0.name} matches, best-effort apply ${a1.name} == ${val1 || "value"}`,
          cml: `preference(${a0.name} == ${v0} -> ${a1.name} == ${v1});`
        });
      }
      // Soft component inclusion
      if (bundleNodes.length > 0) {
        const n = bundleNodes[0];
        const path = this._formatRelationPath(n);
        templates.push({
          id: `t-${id++}`,
          label: `Softly include ${n.typeName}`,
          description: `Best-effort: engine will try to include ${n.typeName}, but won't block if it can't`,
          cml: `preference(${path} == 1);`
        });
      }
      // Generic soft constraint template
      templates.push({
        id: `t-${id++}`,
        label: "Custom soft constraint",
        description:
          "Best-effort condition — engine applies it if possible, will not block configuration if not",
        cml:
          firstAttr && val0
            ? `preference(${firstAttr.name} == "${val0}");`
            : "preference(condition);"
      });
    }

    return templates;
  }

  get allCmlTemplates() {
    const list = this.cmlTemplates || [];
    // AI-generated template has highest confidence — show it first
    return this.aiQuickTemplate ? [this.aiQuickTemplate, ...list] : list;
  }

  get currentCarouselTemplate() {
    const templates = this.allCmlTemplates;
    if (!templates || templates.length === 0) return null;
    const idx = Math.max(
      0,
      Math.min(this.templateCarouselIndex, templates.length - 1)
    );
    return templates[idx];
  }

  get visibleCarouselTemplates() {
    const templates = this.allCmlTemplates || [];
    return templates.slice(
      this.templateCarouselIndex,
      this.templateCarouselIndex + 3
    );
  }

  get hasVisibleTemplates() {
    return (this.allCmlTemplates || []).length > 0;
  }

  get carouselPosition() {
    const total = (this.allCmlTemplates || []).length;
    if (total === 0) return "";
    const end = Math.min(this.templateCarouselIndex + 3, total);
    return `${this.templateCarouselIndex + 1}–${end} / ${total}`;
  }

  get carouselHasPrev() {
    return this.templateCarouselIndex > 0;
  }
  get carouselHasNext() {
    return this.templateCarouselIndex + 3 < (this.allCmlTemplates || []).length;
  }
  get carouselPrevDisabled() {
    return !this.carouselHasPrev;
  }
  get carouselNextDisabled() {
    return !this.carouselHasNext;
  }

  handleCarouselPrev() {
    if (this.carouselHasPrev) this.templateCarouselIndex -= 1;
  }

  handleCarouselNext() {
    if (this.carouselHasNext) this.templateCarouselIndex += 1;
  }

  _scheduleErrorClear(delay = 6000) {
    // eslint-disable-next-line @lwc/lwc/no-async-operation
    setTimeout(() => {
      this.aiGenerateError = "";
      this.aiGenerateErrorDetail = "";
    }, delay);
  }

  _detectSnippetKeyword() {
    if (!this.selectedSnippet) return "constraint";
    const id = this.selectedSnippet.Id;
    // Detect actual CML keyword from the snippet's content (do not call parseActiveAnnotation — it mutates editor state)
    const cml = (this.selectedSnippet.CML__c || "").trim();
    const ann = cml.match(/^@\(([^)]+)\)\s*/);
    const cmlCode = ann ? cml.substring(ann[0].length) : cml;
    const body = cmlCode.trim().toLowerCase();
    // Table constraint detection
    if (
      body.match(/^constraint\s*[\w\s=]*\(\s*(?:un)?table\s*\(/) ||
      body.match(/^constraint\s+\w+\s*=\s*(?:un)?table\s*\(/)
    ) {
      return "table";
    }
    // Preference detection
    if (body.startsWith("preference") && (body.length === 10 || !/[a-z0-9_]/.test(body[10]))) {
      return "preference";
    }
    // Setdefault detection
    if (body.startsWith("setdefault") && (body.length === 10 || !/[a-z0-9_]/.test(body[10]))) {
      return "setdefault";
    }
    // Standard keyword detection from section membership
    const sectionMap = {
      constraints: "constraint",
      autoInclude: "require",
      autoExclude: "exclude",
      message: "message",
      recommend: "recommend",
      rule: "rule"
    };
    for (const key of Object.keys(sectionMap)) {
      const items = this.groupedSnippets[key]?.items || [];
      if (items.some((item) => item.Id === id)) return sectionMap[key];
    }
    return "constraint";
  }

  get currentSectionKeyword() {
    return this._detectSnippetKeyword();
  }

  // Keep the same name as used in the HTML template
  get currentSnippetKeyword() {
    return this._detectSnippetKeyword();
  }

  // ==================== CHECKBOX STATE GETTERS ====================

  /** True when the selected snippet is a preference (Soft Constraint checkbox) */
  get isSoftConstraint() {
    return this._detectSnippetKeyword() === "preference";
  }

  /** True when the selected snippet is a table constraint (Tabular checkbox) */
  get isTabular() {
    return this._detectSnippetKeyword() === "table";
  }

  /** True when the selected snippet is a setdefault (Configure Default checkbox) */
  get isConfigureDefault() {
    return this._detectSnippetKeyword() === "setdefault";
  }

  /** Constraint / Soft (preference) / Tabular — same visibility as legacy checkbox bar */
  get showConstraintKindRadios() {
    if (!this.selectedSnippet) return false;
    const kw = this._detectSnippetKeyword();
    return kw === "constraint" || kw === "preference" || kw === "table";
  }

  /** @deprecated use showConstraintKindRadios */
  get showSoftConstraintCheckbox() {
    return this.showConstraintKindRadios;
  }

  get constraintKindClassConstraint() {
    const kw = this._detectSnippetKeyword();
    const on = kw === "constraint";
    return `constraint-kind-option${on ? " constraint-kind-option_selected" : ""}`;
  }

  get constraintKindClassPreference() {
    const kw = this._detectSnippetKeyword();
    const on = kw === "preference";
    return `constraint-kind-option${on ? " constraint-kind-option_selected" : ""}`;
  }

  get constraintKindClassTable() {
    const kw = this._detectSnippetKeyword();
    const on = kw === "table";
    return `constraint-kind-option${on ? " constraint-kind-option_selected" : ""}`;
  }

  get isConstraintKindConstraint() {
    return this._detectSnippetKeyword() === "constraint";
  }

  get isConstraintKindPreference() {
    return this._detectSnippetKeyword() === "preference";
  }

  get isConstraintKindTable() {
    return this._detectSnippetKeyword() === "table";
  }

  /** Require vs Configure Default — same row as Constraints radios, for autoInclude snippets */
  get showAutoIncludeKindRadios() {
    if (!this.selectedSnippet) return false;
    const kw = this._detectSnippetKeyword();
    return kw === "require" || kw === "setdefault";
  }

  get autoIncludeKindClassRequire() {
    const on = this._detectSnippetKeyword() === "require";
    return `constraint-kind-option${on ? " constraint-kind-option_selected" : ""}`;
  }

  get autoIncludeKindClassSetdefault() {
    const on = this._detectSnippetKeyword() === "setdefault";
    return `constraint-kind-option${on ? " constraint-kind-option_selected" : ""}`;
  }

  get isAutoIncludeKindRequire() {
    return this._detectSnippetKeyword() === "require";
  }

  get isAutoIncludeKindSetdefault() {
    return this._detectSnippetKeyword() === "setdefault";
  }

  // ==================== CONSTRAINT KIND (constraint / preference / table) ====================

  _persistSnippetCmlFromEditor() {
    if (!this.selectedSnippet) return;
    const { isActive } = this.parseActiveAnnotation(this.selectedSnippet.CML__c || "");
    const annotationParts = [`active=${isActive}`];
    this.annotations.forEach((ann) => {
      if (ann.key && ann.value !== undefined && ann.value !== "") {
        annotationParts.push(`${ann.key}="${ann.value}"`);
      }
    });
    if (this.isTransactionScopeRules && this.applicableToGroups) {
      annotationParts.push("applicableToGroups=true");
    }
    this.selectedSnippet = {
      ...this.selectedSnippet,
      CML__c: `@(${annotationParts.join(", ")})\n${this.editCML}`
    };
  }

  _afterConstraintKindChange() {
    this._syncCmlToVisual();
    this.groupSnippets();
    if (this.selectedSnippet) {
      this._aiSuggestionCache.delete(this.selectedSnippet.Id);
      this._aiTemplateCache.delete(this.selectedSnippet.Id);
    }
    this.aiSuggestedPlaceholder = "";
    this.aiQuickTemplate = null;
    this.templateCarouselIndex = 0;
  }

  handleConstraintKindRadio(event) {
    const next = event.target.value;
    const cur = this._detectSnippetKeyword();
    if (next === cur) return;

    if (next === "constraint") {
      if (cur === "preference") {
        const cml = (this.editCML || "").trim();
        const newCml =
          cml.replace(/^preference\s*\(/, "constraint(") || "constraint();";
        this.editCML = newCml;
        this._rawCml = newCml;
      } else if (cur === "table") {
        const restored = this._preTabularCml || "constraint();";
        this.editCML = restored;
        this._rawCml = restored;
        this._preTabularCml = "";
      }
    } else if (next === "preference") {
      if (cur === "table") {
        const cml = (this.editCML || "").trim();
        const newCml =
          cml.replace(/^constraint\s*\(/, "preference(") || "preference();";
        this.editCML = newCml;
        this._rawCml = newCml;
        this._preTabularCml = "";
      } else if (cur === "constraint") {
        const cml = (this.editCML || "").trim();
        const newCml =
          cml.replace(/^constraint\s*\(/, "preference(") || "preference();";
        this.editCML = newCml;
        this._rawCml = newCml;
      }
    } else if (next === "table") {
      if (cur !== "table") {
        this._preTabularCml = this.editCML || "";
        const emptyCml = "constraint(\n    table()\n);";
        this.editCML = emptyCml;
        this._rawCml = emptyCml;
      }
    }

    this._persistSnippetCmlFromEditor();
    this._afterConstraintKindChange();
  }

  // ==================== CHECKBOX HANDLERS (legacy — radios replace these for constraints) ====================

  handleSoftConstraintToggle(event) {
    const checked = event.target.checked;
    if (checked) {
      this.handleConstraintKindRadio({ target: { value: "preference" } });
    } else {
      this.handleConstraintKindRadio({ target: { value: "constraint" } });
    }
  }

  handleTabularToggle(event) {
    const checked = event.target.checked;
    if (checked) {
      this.handleConstraintKindRadio({ target: { value: "table" } });
    } else {
      this.handleConstraintKindRadio({ target: { value: "constraint" } });
    }
  }

  handleAutoIncludeKindRadio(event) {
    const next = event.target.value;
    const cur = this._detectSnippetKeyword();
    if (next === cur) return;

    if (next === "setdefault") {
      this.editCML = "setdefault();";
      this._rawCml = "setdefault();";
    } else {
      this.editCML = "require();";
      this._rawCml = "require();";
    }
    this._persistSnippetCmlFromEditor();
    this._afterConstraintKindChange();
  }

  _getPlaceholderContext() {
    const attrs = this._getSuggestionAttributes();
    const nodes = this._getBundleGroupsAndProducts();
    const withDomain = attrs.filter((a) => a.domain && a.domain.length > 0);
    const a0 = withDomain[0] || attrs[0];
    const a1 = withDomain[1] || attrs[1];
    const n0 = nodes[0];
    const n1 = nodes[1];
    const attr0 = a0?.name || "Attribute";
    const attr1 = a1?.name || "OtherAttr";
    const val0 = a0?.domain && a0.domain[0] ? a0.domain[0] : "value";
    const val1 = a1?.domain && a1.domain[0] ? a1.domain[0] : "condition";
    const comp0 = n0?.typeName || "Component";
    const comp1 = n1?.typeName || "OtherComponent";
    return {
      attr0,
      attr1,
      val0,
      val1,
      comp0,
      comp1,
      hasAttrs: attrs.length > 0,
      hasNodes: nodes.length > 0
    };
  }

  get aiPlaceholder() {
    const kw = this._detectSnippetKeyword();
    const ctx = this._getPlaceholderContext();
    if (kw === "constraint") {
      if (ctx.hasAttrs && ctx.attr0 !== "Attribute")
        return `e.g. ${ctx.attr0} == "${ctx.val0}" or when ${ctx.attr1 !== "OtherAttr" ? ctx.attr1 + " is " + ctx.val1 : "condition"}, restrict ${ctx.attr0}`;
      return 'e.g. attribute == "value" or when condition, restrict attribute';
    }
    if (kw === "require") {
      if (ctx.hasNodes && ctx.comp0 !== "Component")
        return ctx.comp1 !== "OtherComponent"
          ? `e.g. when ${ctx.comp0} is added, require ${ctx.comp1}`
          : `e.g. when condition, require ${ctx.comp0}`;
      return "e.g. when condition, require component";
    }
    if (kw === "exclude") {
      if (ctx.hasNodes && ctx.hasAttrs)
        return `e.g. when ${ctx.attr0} is ${ctx.val0}, exclude ${ctx.comp0}`;
      if (ctx.hasNodes) return `e.g. when condition, exclude ${ctx.comp0}`;
      return "e.g. when condition, exclude component";
    }
    if (kw === "message") {
      if (ctx.hasAttrs)
        return `e.g. when ${ctx.attr0} is empty, show message "text"`;
      return 'e.g. when condition, show message "text"';
    }
    if (kw === "setdefault") {
      if (ctx.hasAttrs && ctx.hasNodes)
        return `e.g. when ${ctx.attr0} is ${ctx.val0}, default ${ctx.comp0} to 1`;
      if (ctx.hasNodes) return `e.g. when condition, default ${ctx.comp0} to 1`;
      return "e.g. when condition, default component to 1";
    }
    if (kw === "rule") {
      if (ctx.hasNodes)
        return `e.g. when ${ctx.comp0} is added, run "ActionName"`;
      if (ctx.hasAttrs)
        return `e.g. when ${ctx.attr0} is ${ctx.val0}, run "ActionName"`;
      return 'e.g. when condition, run "ActionName"';
    }
    if (kw === "preference") {
      if (ctx.hasAttrs && ctx.attr0 !== "Attribute" && ctx.val0)
        return `e.g. softly apply ${ctx.attr0} == "${ctx.val0}" when possible`;
      if (ctx.hasNodes && ctx.comp0 !== "Component")
        return `e.g. softly include ${ctx.comp0} when possible`;
      return "e.g. softly apply a condition when possible";
    }
    if (kw === "table") {
      if (
        ctx.hasAttrs &&
        ctx.attr0 !== "Attribute" &&
        ctx.attr1 !== "OtherAttr"
      )
        return `e.g. create a lookup table mapping ${ctx.attr0} to ${ctx.attr1}`;
      return "e.g. create a lookup table mapping Size to Width and Height";
    }
    return "e.g. Describe condition and effect (condition first)";
  }

  get _aiPlaceholderFull() {
    return this.aiSuggestedPlaceholder && this.aiSuggestedPlaceholder.trim()
      ? this.aiSuggestedPlaceholder.trim()
      : this.aiPlaceholder;
  }

  get aiPlaceholderFull() {
    const full = this._aiPlaceholderFull;
    return full && full.length > 0
      ? full
      : "e.g. Describe condition and effect (condition first)";
  }

  get aiPlaceholderShort() {
    const full = this._aiPlaceholderFull;
    const words = full ? full.trim().split(/\s+/).filter(Boolean) : [];
    const short = words.slice(0, 5).join(" ");
    return short || "e.g. Describe condition and effect";
  }

  get aiPlaceholderTitle() {
    const full = this._aiPlaceholderFull;
    return full && full.length > 0 ? full : "";
  }

  get aiSuggestedPhraseDisplay() {
    return this._aiPlaceholderFull || "";
  }

  get aiDescriptionLabel() {
    const kw = this._detectSnippetKeyword();
    const labelMap = {
      constraint: "Constraints", preference: "Constraints", table: "Constraints",
      require: "Auto-Include", setdefault: "Auto-Include",
      exclude: "Auto-Exclude", message: "Message", rule: "Rule"
    };
    const sectionLabel = labelMap[kw] || kw;
    return `Describe your ${sectionLabel.toLowerCase()} rule`;
  }

  get aiSuggestionSectionTitle() {
    return "AI Generation";
  }

  get aiSuggestionSectionDescription() {
    const kw = this._detectSnippetKeyword();
    const labelMap = {
      constraint: "Constraints", preference: "Constraints", table: "Constraints",
      require: "Auto-Include", setdefault: "Auto-Include",
      exclude: "Auto-Exclude", message: "Message", rule: "Rule"
    };
    const sectionLabel = labelMap[kw] || kw;
    const examples = {
      constraint:
        'E.g. "Color must be Red" or "when Laptop is selected, Mouse must be selected" (implies) or "when Size is Medium, restrict Quantity to 1".',
      preference:
        'E.g. "softly set Color to Red" or "apply Size = Large when possible" or "when Laptop is selected, try to include Mouse". A preference is a soft constraint — the engine satisfies it if it can, but will not block configuration if it cannot.',
      require:
        'E.g. "when Laptop is added, require Mouse" or "if Color is Blue, require Cable".',
      exclude:
        'E.g. "when Color is Red, exclude Mouse" or "exclude Cable if Laptop is selected".',
      message:
        'E.g. "when Quantity is empty, show Please choose a quantity" or "if Color is Red, show Warning".',
      setdefault:
        'E.g. "when Laptop is added, default Mouse to 1" or "if Color is Blue, default Cable".',
      rule: 'E.g. "when Laptop is added, run OnLaptopSelected" or "if Quantity > 1, run ValidateQuantity".',
      table:
        'E.g. "create a lookup table mapping Size to Width and Height" or "define forbidden combinations of Color and Material".'
    };
    const example =
      examples[kw] || "Describe condition and effect, then click Generate.";
    return `Describe your ${sectionLabel.toLowerCase()} in plain language. ${example} Use the suggested phrase below or your own words, then click Generate.`;
  }

  get hasAiSuggestedPhrase() {
    return !!(
      this.aiSuggestedPlaceholder && this.aiSuggestedPlaceholder.trim()
    );
  }

  get aiSuggestedPhraseLabel() {
    return "Suggested phrase:";
  }

  get quickTemplatesLabel() {
    const kw = this._detectSnippetKeyword();
    const labelMap = {
      constraint: "Constraints", preference: "Constraints", table: "Constraints",
      require: "Auto-Include", setdefault: "Auto-Include",
      exclude: "Auto-Exclude", message: "Message", rule: "Rule"
    };
    const sectionLabel = labelMap[kw] || kw;
    return `Quick templates for ${sectionLabel}`;
  }

  get quickTemplatesSectionDescription() {
    return "Click a template to insert code into the editor. Edit as needed.";
  }

  _getAllAvailableAttributes() {
    const attrs = [];
    const seen = new Set();
    const addAttr = (a) => {
      if (!seen.has(a.name)) {
        seen.add(a.name);
        attrs.push(a);
      }
    };
    (this._productContext?.productAttributes || []).forEach(addAttr);
    (this._productContext?.classificationAttributes || []).forEach(addAttr);
    (this._productContext?.variables || []).forEach((v) => {
      const parsed = parseVariableCml(v.cml);
      addAttr({
        name: v.name,
        dataType: parsed.dataType,
        domain: parsed.domain || []
      });
    });
    return attrs;
  }

  _getSuggestionAttributes() {
    const attrs = [];
    const seen = new Set();
    const addAttr = (a) => {
      if (!seen.has(a.name)) {
        seen.add(a.name);
        attrs.push(a);
      }
    };
    (this._productContext?.classificationAttributes || []).forEach(addAttr);
    (this._productContext?.variables || []).forEach((v) => {
      const parsed = parseVariableCml(v.cml);
      addAttr({
        name: v.name,
        dataType: parsed.dataType,
        domain: parsed.domain || []
      });
    });
    (this._productContext?.productAttributes || []).forEach(addAttr);
    return attrs;
  }

  _getBundleGroupsAndProducts() {
    const nodes = [];
    const tree = this._productContext?.bundleTree || [];

    for (const node of tree) {
      if (!node.name) continue;
      if (node.depth !== 0) continue; // Only root-level relations

      // Handle classification-relation nodes
      if (
        node.nodeType === "classification-relation" &&
        node.isQualifiedClassificationRelation
      ) {
        const baseEntry = {
          groupRef: null,
          relationName: node.nodeName,
          typeName: node.classificationName,
          isClassificationRelation: true,
          subtypes: node.childProductTypes || [],
          minCardinality: node.minQuantity || 0,
          maxCardinality: node.maxQuantity || 999
        };
        nodes.push(baseEntry);
        continue;
      }

      if (node.nodeType === "product" || node.nodeType === "bundle") {
        let minCard = 0;
        let maxCard = 999;
        if (node.minQuantity != null) {
          minCard = node.minQuantity;
        } else if (node.isRequired) {
          minCard = 1;
        }
        if (node.maxQuantity != null) {
          maxCard = node.maxQuantity;
        }
        nodes.push({
          groupRef: null,
          relationName: cmlToLower(node.name),
          typeName: cmlToTypeName(node.name),
          minCardinality: minCard,
          maxCardinality: maxCard,
          isDefault: node.isDefaultComponent || false,
          defaultQty: node.quantity
        });
      }
    }
    return nodes;
  }

  // ==================== SNIPPETS TAB: LOAD & GROUP ====================

  async loadSnippets() {
    try {
      const data = await getCMLSnippets({
        recordId: this.recordId,
        objectApiName: this.objectApiName,
        searchTerm: this.searchTerm,
        cacheBuster: String(Date.now())
      });
      this.snippets = data;
      this.groupSnippets();

      // Pre-load AI content for first snippet to avoid brittleness
      // This ensures content is ready when user selects it
      if (
        this._productContext &&
        this.snippets.length > 0 &&
        !this.selectedSnippet
      ) {
        const firstSnippet = this.snippets[0];
        this._preloadAiContentForSnippet(firstSnippet);
      }
    } catch (error) {
      showToast(
        this,
        "Error",
        "Error loading rule: " + error.body.message,
        "error"
      );
    }
  }

  groupSnippets() {
    Object.keys(this.groupedSnippets).forEach((key) => {
      this.groupedSnippets[key].items = [];
    });
    const keywordOrder = CONSTRAINT_KEYWORDS;
    this.snippets.forEach((snippet) => {
      const isSelected =
        this.selectedSnippet && snippet.Id === this.selectedSnippet.Id;
      const isEnabled = isSnippetEnabled(snippet.CML__c);

      // Parse active state and get the CML body (strip annotation)
      const { isActive, cmlCode } = readAnnotationActiveAndBody(
        snippet.CML__c || ""
      );
      // Use the CML body (after annotation) to classify — prevents keyword substrings
      // in CML content (e.g. "required", "message text") from misclassifying the snippet.
      const cmlBody = cmlCode.trim().toLowerCase();

      let itemClass = "snippet-item";
      if (isSelected) itemClass += " selected";
      if (!isEnabled) itemClass += " disabled";

      const enhancedSnippet = {
        ...snippet,
        isSelected: itemClass,
        _isActive: isActive,
        _statusBadge: isActive ? "Enabled" : "Disabled",
        _statusClass: isActive ? "status-active" : "status-inactive"
      };

      let placed = false;

      // Table constraints go into the constraints section (merged)
      const tableMatch =
        cmlBody.match(/^constraint\s*[\w\s=]*\(\s*(?:un)?table\s*\(/) ||
        cmlBody.match(/^constraint\s+\w+\s*=\s*(?:un)?table\s*\(/);
      if (tableMatch) {
        this.groupedSnippets.constraints.items.push(enhancedSnippet);
        placed = true;
      }

      if (!placed) {
        for (const kw of keywordOrder) {
          if (
            cmlBody.startsWith(kw) &&
            (cmlBody.length === kw.length ||
              !/[a-z0-9_]/.test(cmlBody[kw.length]))
          ) {
            // Map keywords to new merged section keys
            let sectionKey =
              kw === "constraint" || kw === "preference"
                ? "constraints"
                : kw === "require" || kw === "setdefault"
                  ? "autoInclude"
                  : kw === "exclude"
                    ? "autoExclude"
                    : kw;
            // Split RECOMMEND-action rules into their own group
            if (sectionKey === "rule" && this._isRecommendRule(cmlBody)) {
              sectionKey = "recommend";
            }
            this.groupedSnippets[sectionKey].items.push(enhancedSnippet);
            placed = true;
            break;
          }
        }
      }
      if (!placed) {
        this.groupedSnippets.constraints.items.push(enhancedSnippet);
      }
    });
  }

  _isRecommendRule(cmlBodyLower) {
    return /^rule\s*\([^,]*,\s*"recommend"/.test(cmlBodyLower);
  }

  _validateSnippetSyntax(cmlCode) {
    if (!cmlCode || cmlCode.trim() === "") return false;

    // Check if it's an empty stub pattern
    if (EMPTY_STUB_PATTERN.test(cmlCode.trim())) return false;

    // Try parsing the CML
    try {
      const parsed = parseCml(cmlCode);
      if (!parsed || parsed.type === "unparseable") return false;

      // Table constraints: check for at least 2 columns
      if (parsed.type === "table") {
        return parsed.columns && parsed.columns.length >= 2;
      }

      // For constraints/preferences, check if expressions have content
      if (parsed.type === "constraint" || parsed.type === "preference") {
        if (parsed.expressions && parsed.expressions.length > 0) {
          const hasContent = parsed.expressions.some((e) => {
            const el = e.lhsElement || {};
            const mode = el.lhsMode || "attr";
            if (mode === "formula") {
              return !!(el.lhsFormula && String(el.lhsFormula).trim());
            }
            if (mode === "value") {
              return !!String(
                el.lhsLiteral !== undefined && el.lhsLiteral !== null
                  ? el.lhsLiteral
                  : el.lhs || ""
              ).trim();
            }
            const lhs = el.lhs || el.lhsPath;
            return lhs && String(lhs).trim();
          });
          return hasContent;
        }
        // Legacy conditions check
        if (parsed.conditions && parsed.conditions.length > 0) {
          return parsed.conditions.some((c) => c.lhs || c.lhsPath);
        }
        return false;
      }

      // For require/exclude, check if target is set
      if (parsed.type === "require") {
        return (
          parsed.requireTarget &&
          (parsed.requireTarget.typeName || parsed.requireTarget.relation)
        );
      }
      if (parsed.type === "exclude") {
        return (
          parsed.excludeTarget &&
          (parsed.excludeTarget.typeName || parsed.excludeTarget.relation)
        );
      }

      // For message, check if message text exists
      if (parsed.type === "message") {
        return parsed.messageText && parsed.messageText.trim();
      }

      // For setdefault, check if attribute is set
      if (parsed.type === "setdefault") {
        return parsed.attribute && parsed.attribute.trim();
      }

      // For rule/recommend, check if action and target are set
      if (parsed.type === "rule" || parsed.type === "recommend") {
        if (parsed.ruleIsCustom) {
          return !!parsed.ruleAction;
        }
        return (
          parsed.ruleAction &&
          (parsed.ruleAttribute ||
            parsed.ruleRelation ||
            parsed.ruleRelationType)
        );
      }

      return true;
    } catch (e) {
      return false;
    }
  }

  _refreshLeftPaneLabel() {
    if (!this.selectedSnippet) return;
    this.groupedSnippets = { ...this.groupedSnippets };
  }

  _sectionItemsWithDisplay(key) {
    const grp = this.groupedSnippets[key];
    if (!grp || !grp.items) return [];
    return grp.items.map((snippet) => {
      const isSelected =
        this.selectedSnippet && snippet.Id === this.selectedSnippet.Id;
      const label =
        isSelected && (this.editLabel || "").trim()
          ? this.editLabel
          : snippet.Label__c || snippet.Name || "";
      const desc =
        isSelected && (this.editDescription || "").trim()
          ? this.editDescription
          : snippet.Description__c || "";
      const item = {};
      Object.keys(snippet).forEach((k) => {
        item[k] = snippet[k];
      });
      item.displayLabel = label;
      item.displayDescription = desc;
      if (isSelected) {
        item._isActive = this.isActive;
        item._statusBadge = this.isActive ? "Enabled" : "Disabled";
        item._statusClass = this.isActive ? "status-active" : "status-inactive";
      }
      return item;
    });
  }

  get sections() {
    const self = this;
    const layout = [];
    const sectionKeys = Object.keys(this.groupedSnippets).sort((a, b) =>
      this.groupedSnippets[a].label.localeCompare(
        this.groupedSnippets[b].label
      )
    );
    sectionKeys.forEach(function (key) {
      const grp = self.groupedSnippets[key];
      layout.push({
        key: key,
        label: grp.label,
        items: self._sectionItemsWithDisplay(key),
        expanded: grp.expanded,
        hasItems: grp.items.length > 0,
        keyword: grp.keyword,
        icon: grp.icon || "utility:text",
        accentColor: grp.accentColor || "#706e6b",
        accentStyle: `border-left: 3px solid ${grp.accentColor || "#706e6b"}`
      });
    });
    return layout;
  }

  get hasSelectedSnippet() {
    return this.selectedSnippet !== null;
  }

  get showSaveOverlay() {
    return this.isSaving || this.isSavingVariable;
  }

  get hasSelectedVariable() {
    return this.selectedVariableItem !== null;
  }

  get hasRightPanePlaceholder() {
    return !this.hasSelectedSnippet && !this.hasSelectedVariable;
  }

  get variableDataTypeOptions() {
    return DATA_TYPE_OPTIONS;
  }

  get variablesSectionAccentStyle() {
    return "border-left: 3px solid #1B5E20";
  }

  get variablePaneItems() {
    const searchLower = (this.searchTerm || "").toLowerCase();
    const vars = this._productContext?.variables || [];
    return vars
      .filter(
        (v) =>
          !searchLower || (v.name || "").toLowerCase().includes(searchLower)
      )
      .map((v) => {
        const parsed = parseVariableCml(v.cml);
        const isSelected =
          this.selectedVariableItem &&
          this.selectedVariableItem.snippetId === v.id;
        let itemClass = "snippet-item";
        if (isSelected) itemClass += " selected";
        if (parsed.active === false) itemClass += " disabled";
        return {
          id: v.id,
          snippetId: v.id,
          name: v.name,
          itemClass,
          statusClass:
            parsed.active !== false ? "status-active" : "status-inactive",
          statusBadge: parsed.active !== false ? "Enabled" : "Disabled"
        };
      });
  }

  get variablesSectionCount() {
    return this._productContext?.variables?.length || 0;
  }

  get hasVariablePaneItems() {
    return this.variablePaneItems.length > 0;
  }

  handleToggleVariablesSection() {
    this.variablesSectionExpanded = !this.variablesSectionExpanded;
  }

  handleVariableRowClick(event) {
    const id = event.currentTarget.dataset.id;
    const v = (this._productContext?.variables || []).find((x) => x.id === id);
    if (v) {
      this.selectVariableItem(v);
    }
  }

  selectVariableItem(v) {
    this.selectedSnippet = null;
    this.selectedVariableItem = {
      snippetId: v.id,
      name: v.name,
      cml: v.cml
    };
    const parsed = parseVariableCml(v.cml);
    this.editVarName = v.name;
    this.editVarType = parsed.dataType || "string";
    if (parsed.domain && parsed.domain.length > 0) {
      this.editVarValue =
        "[" + parsed.domain.map((x) => `"${x}"`).join(", ") + "]";
    } else {
      this.editVarValue = parsed.defaultValue || "";
    }
    this.isVarEnabled = parsed.active !== false;
    const anns = parsed.annotations || {};
    this.varEditorAnnotations = Object.entries(anns).map(([key, val]) => ({
      key,
      value: String(val)
    }));
  }

  handleVarNameChange(event) {
    this.editVarName = event.target.value;
  }

  handleVarTypeChange(event) {
    this.editVarType = event.detail.value;
  }

  handleVarFormulaEditorChange(event) {
    this.editVarValue = event.detail?.value ?? "";
  }

  get variableValueEditorPlaceholder() {
    return 'Domain ["a","b"] or expression (e.g. sum(price), parent(attr))';
  }

  _snippetMainCmlEditor() {
    return this.template.querySelector(
      "c-cml-code-editor[data-snippet-cml-editor]"
    );
  }

  _variableValueCmlEditor() {
    return this.template.querySelector(
      "c-cml-code-editor[data-variable-value-editor]"
    );
  }

  handleVarAnnotationChange(event) {
    this.varEditorAnnotations = event.detail.annotations;
  }

  handleVarEnabledToggle(event) {
    this.isVarEnabled = event.target.checked;
  }

  async handleSaveVariable() {
    if (!this.selectedVariableItem) return;
    this.isSavingVariable = true;
    try {
      const varAnnotations = [
        { key: "active", value: String(this.isVarEnabled) },
        ...this.varEditorAnnotations
      ];
      const annotationCml = buildAnnotationCml(varAnnotations);
      let domainValues = "";
      let defaultValue = "";
      const valTrimmed = (this.editVarValue || "").trim();
      if (valTrimmed.startsWith("[") && valTrimmed.endsWith("]")) {
        const inner = valTrimmed.slice(1, -1).trim();
        domainValues = inner;
      } else {
        defaultValue = valTrimmed;
      }
      await saveVariableSnippet({
        recordId: this.recordId,
        objectApiName: this.objectApiName,
        snippetId: this.selectedVariableItem.snippetId || null,
        varName: this.editVarName,
        varType: this.editVarType,
        domainValues: domainValues,
        defaultValue: defaultValue,
        annotationCml: annotationCml
      });
      showToast(this, "Success", "Variable saved", "success");
      this._pendingVarReselectId = this.selectedVariableItem.snippetId;
      this._pendingVarReselectName = this.editVarName;
      this.selectedVariableItem = null;
      this.dispatchEvent(new CustomEvent("productcontextrefresh"));
      if (this._isStandalone) {
        await this.loadProductContext();
      }
    } catch (error) {
      showToast(
        this,
        "Error",
        "Error saving variable: " + (error.body?.message || error.message),
        "error"
      );
    } finally {
      this.isSavingVariable = false;
    }
  }

  async handleAddVariable() {
    try {
      await saveVariableSnippet({
        recordId: this.recordId,
        objectApiName: this.objectApiName,
        snippetId: null,
        varName: "NewVariable",
        varType: "string",
        domainValues: "",
        defaultValue: "",
        annotationCml: ""
      });
      showToast(this, "Success", "Variable created", "success");
      this.selectedSnippet = null;
      this.dispatchEvent(new CustomEvent("productcontextrefresh"));
      if (this._isStandalone) {
        await this.loadProductContext();
      }
    } catch (error) {
      showToast(
        this,
        "Error",
        "Error creating variable: " + (error.body?.message || error.message),
        "error"
      );
    }
  }

  async handleDeleteVariable(event) {
    const snippetId = event.currentTarget.dataset.id;
    if (!confirm("Delete this variable?")) return;
    try {
      await deleteCMLSnippet({ snippetId: snippetId });
      showToast(this, "Success", "Variable deleted", "success");
      if (
        this.selectedVariableItem &&
        this.selectedVariableItem.snippetId === snippetId
      ) {
        this.selectedVariableItem = null;
      }
      this.dispatchEvent(new CustomEvent("productcontextrefresh"));
      if (this._isStandalone) {
        await this.loadProductContext();
      }
    } catch (error) {
      showToast(
        this,
        "Error",
        "Error deleting variable: " + (error.body?.message || error.message),
        "error"
      );
    }
  }

  get displayLabel() {
    return this.editLabel || this.selectedSnippet?.Name || "New Rule";
  }

  get highlightedCML() {
    if (!this.editCML) return "";
    let highlighted = this.editCML;
    CONSTRAINT_KEYWORDS.forEach((keyword) => {
      const regex = new RegExp(`\\b${keyword}\\b`, "gi");
      highlighted = highlighted.replace(
        regex,
        `<span class="keyword">${keyword}</span>`
      );
    });
    return highlighted;
  }

  get hasAnnotations() {
    return this.annotations && this.annotations.length > 0;
  }

  get snippetAnnotationType() {
    const kw = this._detectSnippetKeyword();
    return kw === "table" ? "table" : kw === "preference" ? "preference" : "constraint";
  }

  // ==================== SNIPPETS TAB: HANDLERS ====================

  handleSearchChange(event) {
    this.searchTerm = event.target.value;
    // Clear AI cache when search changes (different snippets may load)
    this._aiSuggestionCache.clear();
    this._aiTemplateCache.clear();
    this.loadSnippets();
  }

  handleToggleSection(event) {
    const sectionKey = event.currentTarget.dataset.key;
    this.groupedSnippets[sectionKey].expanded =
      !this.groupedSnippets[sectionKey].expanded;
    this.groupedSnippets = { ...this.groupedSnippets };
  }

  async handleAddSnippet(event) {
    const sectionKey = event.currentTarget.dataset.key;
    const keyword = this.groupedSnippets[sectionKey].keyword;
    try {
      const newSnippet = await createCMLSnippet({
        recordId: this.recordId,
        objectApiName: this.objectApiName,
        keyword: keyword,
        label: "",
        description: ""
      });
      await this.loadSnippets();
      const refreshedSnippet = this.snippets.find(
        (s) => s.Id === newSnippet.Id
      );
      this.selectSnippet(refreshedSnippet || newSnippet, true);
    } catch (error) {
      showToast(
        this,
        "Error",
        "Error creating rule: " + error.body.message,
        "error"
      );
    }
  }

  async handleDeleteSnippet(event) {
    const snippetId = event.currentTarget.dataset.id;
    const snippetLabel = event.currentTarget.dataset.label;
    const snippetName = event.currentTarget.dataset.name;
    const displayName = snippetLabel || snippetName;
    if (confirm(`Are you sure you want to delete "${displayName}"?`)) {
      try {
        await deleteCMLSnippet({ snippetId: snippetId });
        // Clear AI cache for deleted snippet
        this._aiSuggestionCache.delete(snippetId);
        this._aiTemplateCache.delete(snippetId);
        if (this.selectedSnippet && this.selectedSnippet.Id === snippetId) {
          this.selectedSnippet = null;
        }
        await this.loadSnippets();
      } catch (error) {
        showToast(
          this,
          "Error",
          "Error deleting rule: " + error.body.message,
          "error"
        );
      }
    }
  }

  async handleDeleteAllInSection(event) {
    const sectionKey = event.currentTarget.dataset.key;
    const sectionLabel = event.currentTarget.dataset.label;
    const section = this.groupedSnippets[sectionKey];
    if (!section || !section.items || section.items.length === 0) {
      return;
    }
    const count = section.items.length;
    if (
      confirm(
        `Are you sure you want to delete ALL ${count} rule(s) in the "${sectionLabel}" section? This cannot be undone.`
      )
    ) {
      try {
        let deleted = 0;
        let failed = 0;
        for (const snippet of section.items) {
          try {
            await deleteCMLSnippet({ snippetId: snippet.Id });
            // Clear AI cache for deleted snippet
            this._aiSuggestionCache.delete(snippet.Id);
            this._aiTemplateCache.delete(snippet.Id);
            deleted++;
          } catch (error) {
            console.error(`Error deleting snippet ${snippet.Id}:`, error);
            failed++;
          }
        }
        if (deleted > 0) {
          showToast(
            this,
            "Success",
            `Deleted ${deleted} rule(s) from "${sectionLabel}"`,
            "success"
          );
        }
        if (failed > 0) {
          showToast(
            this,
            "Warning",
            `Failed to delete ${failed} rule(s)`,
            "warning"
          );
        }
        // Clear selection if deleted snippet was selected
        if (
          this.selectedSnippet &&
          section.items.find((s) => s.Id === this.selectedSnippet.Id)
        ) {
          this.selectedSnippet = null;
        }
        await this.loadSnippets();
      } catch (error) {
        showToast(
          this,
          "Error",
          "Error deleting rules: " + (error.body?.message || error.message),
          "error"
        );
      }
    }
  }

  handleSnippetClick(event) {
    const snippetId = event.currentTarget.dataset.id;
    const snippet = this.snippets.find((s) => s.Id === snippetId);
    if (snippet) {
      this.selectSnippet(snippet);
    }
  }

  selectSnippet(snippet, isNewSnippet = false) {
    this.selectedVariableItem = null;
    this.selectedSnippet = snippet;
    this.editLabel = snippet.Label__c || "";
    this.editDescription = snippet.Description__c || "";
    this.userHasEditedLabelOrDescription = false;
    const { isActive, cmlCode } = this.parseActiveAnnotation(
      snippet.CML__c || ""
    );
    this.isActive = isActive;
    this._rawCml = cmlCode;
    this.editCML = this.translateToDisplayNames(cmlCode);

    this._syncCmlToVisual();
    this.groupSnippets();
    this.aiSuggestedPlaceholder = "";
    this.aiQuickTemplate = null;
    this.templateCarouselIndex = 0;
    if (this._productContext) {
      this.loadAiSuggestionPhrase();
      this.loadAiQuickTemplate();
    }
  }

  _parseDescriptionResponse(text) {
    if (!(text && typeof text === "string"))
      return { description: "", shortLabel: "" };
    const t = text.trim();
    const firstNewline = t.indexOf("\n");
    if (firstNewline > 0) {
      const rawLabel = _stripResponsePrefix(t.slice(0, firstNewline).trim());
      const words = rawLabel.split(/\s+/).filter(Boolean);
      const shortLabel =
        words.length > 3 ? words.slice(0, 3).join(" ") : rawLabel;
      const description = _stripResponsePrefix(
        t.slice(firstNewline + 1).trim()
      );
      if (shortLabel && description) return { description, shortLabel };
    }
    return {
      description: _stripResponsePrefix(t),
      shortLabel: this._shortNameFromDescription(t)
    };
  }

  _shortNameFromDescription(text, maxWords = 3) {
    if (!(text && typeof text === "string")) return "";
    const t = text.trim();
    if (!t) return "";
    const words = t.split(/\s+/).filter(Boolean);
    const filler = new Set([
      "the",
      "a",
      "an",
      "to",
      "for",
      "of",
      "that",
      "this",
      "is",
      "are",
      "be",
      "must",
      "can",
      "should",
      "when",
      "if",
      "then",
      "so",
      "with",
      "from",
      "in",
      "on",
      "at",
      "by",
      "as",
      "it",
      "its",
      "and",
      "or",
      "into",
      "have",
      "has",
      "been",
      "being",
      "user",
      "please",
      "enter",
      "choose",
      "select",
      "added",
      "bundle",
      "product"
    ]);
    const isFiller = (w) =>
      filler.has((w || "").toLowerCase().replace(/[^a-z]/g, ""));
    const actionVerbs = [
      "require",
      "requires",
      "exclude",
      "excludes",
      "restrict",
      "restricts",
      "constraint",
      "constraints",
      "message",
      "show",
      "default",
      "defaults",
      "rule",
      "run",
      "allow",
      "allows",
      "limit",
      "limits",
      "enforce",
      "enforces",
      "ensure",
      "ensures",
      "prevent",
      "prevents",
      "max",
      "min"
    ];
    let verbIdx = -1;
    const lowerWords = words.map((w) => w.toLowerCase());
    for (let i = 0; i < lowerWords.length; i++) {
      const w = lowerWords[i].replace(/[^a-z]/g, "");
      if (actionVerbs.some((v) => w === v || w.startsWith(v))) {
        verbIdx = i;
        break;
      }
    }
    const normalizeAction = (w) => {
      const s = (w || "").toLowerCase();
      if (
        s.endsWith("s") &&
        [
          "requires",
          "excludes",
          "restricts",
          "allows",
          "limits",
          "enforces",
          "ensures",
          "prevents"
        ].includes(s)
      )
        return s.slice(0, -1);
      return s;
    };
    const meaningfulFrom = (startIdx) => {
      const out = [];
      for (let i = startIdx; i < words.length && out.length < maxWords; i++) {
        if (!isFiller(words[i])) out.push(words[i]);
      }
      return out;
    };
    if (verbIdx >= 0) {
      const actionWord = normalizeAction(words[verbIdx]);
      const capped = actionWord.charAt(0).toUpperCase() + actionWord.slice(1);
      const rest = meaningfulFrom(verbIdx + 1).slice(0, maxWords - 1);
      const combined = [capped, ...rest];
      return combined.slice(0, maxWords).join(" ");
    }
    const meaningful = meaningfulFrom(0).slice(0, maxWords);
    if (meaningful.length > 0) return meaningful.join(" ");
    return words.slice(0, maxWords).join(" ");
  }

  async _autoSuggestLabel(forceUpdate = false) {
    if (this.userHasEditedLabelOrDescription) return;
    const snippetId = this.selectedSnippet?.Id;
    const cml = (this.editCML || "").trim();
    if (!cml || !snippetId) return;
    const labelIsDefault =
      !(this.editLabel || "").trim() ||
      (this.editLabel || "").startsWith("Undefined ");
    const shouldUpdate = forceUpdate || labelIsDefault;
    if (!shouldUpdate) return;
    try {
      const contextJson = this.buildContextJsonForAI();
      const keyword = this._detectSnippetKeyword();
      const result = await getConstraintDescription({
        cml,
        contextJson,
        keyword
      });
      const text = result && result.text ? String(result.text).trim() : "";
      if (
        text &&
        this.selectedSnippet?.Id === snippetId &&
        !this.userHasEditedLabelOrDescription
      ) {
        const { description, shortLabel } =
          this._parseDescriptionResponse(text);
        this.editDescription = description;
        this.editLabel = shortLabel;
        this._refreshLeftPaneLabel();
      }
    } catch (e) {
      /* non-blocking */
    }
  }

  parseActiveAnnotation(cmlText) {
    this.applicableToGroups = false;
    if (!cmlText) {
      this.annotations = [];
      this.editStartDate = "";
      this.editEndDate = "";
      return { isActive: true, cmlCode: "" };
    }
    const annotationMatch = cmlText.match(/^@\(([^)]+)\)\s*/);
    if (annotationMatch) {
      const annotationContent = annotationMatch[1];
      const cmlCode = cmlText.substring(annotationMatch[0].length);
      let isActive = true;
      let startDate = "";
      let endDate = "";
      const parsedAnnotations = [];
      const parts = annotationContent.split(",").map((p) => p.trim());
      parts.forEach((part) => {
        const eqIdx = part.indexOf("=");
        if (eqIdx === -1) return;
        const key = part.substring(0, eqIdx).trim();
        let val = part.substring(eqIdx + 1).trim();
        val = val.replace(/^["']|["']$/g, "");
        if (key === "active") {
          isActive = val === "true";
        } else if (key === "startDate") {
          startDate = val;
        } else if (key === "endDate") {
          endDate = val;
        } else if (key === "applicableToGroups") {
          this.applicableToGroups = val === "true";
        } else {
          parsedAnnotations.push({ key, value: val });
        }
      });
      this.annotations = parsedAnnotations;
      this.editStartDate = startDate;
      this.editEndDate = endDate;
      return { isActive, cmlCode };
    }
    this.annotations = [];
    this.editStartDate = "";
    this.editEndDate = "";
    return { isActive: true, cmlCode: cmlText };
  }

  async handleActiveToggle(event) {
    const newActiveState = event.target.checked;

    // If trying to publish, validate syntax first
    if (newActiveState) {
      const isValid = this._validateSnippetSyntax(this.editCML);
      if (!isValid) {
        // Prevent publish
        event.target.checked = false;
        this.isActive = false;
        const keyword = this._detectSnippetKeyword();
        const displayKeyword = this._getDisplayKeyword(keyword);
        showToast(
          this,
          "Error",
          `Cannot publish: Invalid ${displayKeyword} syntax. Please complete the ${displayKeyword} configuration before publishing.`,
          "error"
        );
        return;
      }

      // Auto-generate constraint name when publishing with valid syntax
      if (
        !(this.editLabel || "").trim() ||
        this.editLabel.startsWith("Undefined ")
      ) {
        console.log(
          "[Publish] Attempting to auto-generate snippet name from CML:",
          this.editCML
        );
        try {
          const contextJson = this.buildContextJsonForAI();
          const keyword = this._detectSnippetKeyword();
          const result = await getConstraintDescription({
            cml: this.editCML.trim(),
            contextJson,
            keyword
          });
          console.log("[Publish] AI response:", result);
          if (result && result.text) {
            const { description, shortLabel } = this._parseDescriptionResponse(
              String(result.text)
            );
            console.log(
              "[Publish] Parsed - label:",
              shortLabel,
              "description:",
              description
            );
            this.editDescription = description;
            this.editLabel = shortLabel;
          }
        } catch (error) {
          console.error(
            "[Publish] Failed to auto-generate constraint name:",
            error
          );
          // Continue with publish even if auto-generation fails
        }
      }
    }

    this.isActive = newActiveState;
    this._refreshLeftPaneLabel();
  }

  _getDisplayKeyword(keyword) {
    const map = {
      constraint: "Constraint",
      preference: "Preference",
      rule: "Rule",
      require: "Require Rule",
      exclude: "Exclude Rule",
      message: "Message Rule",
      setdefault: "SetDefault Rule"
    };
    return map[keyword] || keyword;
  }

  handleLabelChange(event) {
    this.editLabel = event.target.value;
    this.userHasEditedLabelOrDescription = true;
    this._refreshLeftPaneLabel();
  }

  handleDescriptionChange(event) {
    this.editDescription = event.target.value;
    this.userHasEditedLabelOrDescription = true;
  }

  handleStartDateChange(event) {
    this.editStartDate = event.target.value || "";
  }

  handleEndDateChange(event) {
    this.editEndDate = event.target.value || "";
  }

  handleApplicableToGroupsChange(event) {
    this.applicableToGroups = event.target.checked;
  }

  handleCMLChange(event) {
    this.editCML = event.detail.value;
    this._rawCml = event.detail.value;
    if (!this.isParseableVisual) {
      this._syncCmlToVisual();
    }
  }

  handleAiInstructionChange(event) {
    this.aiInstruction = event.target.value || "";
    this.aiGenerateError = "";
    this.aiGenerateErrorDetail = "";
    this.templatesSectionExpanded = false;
  }

  handleSuggestedPhraseClick() {
    if (this._aiPlaceholderFull) {
      this.aiInstruction = this._aiPlaceholderFull;
      this.aiGenerateError = "";
      this.aiGenerateErrorDetail = "";
      this.templatesSectionExpanded = false;
      // Run generation so the visual card updates from the suggested phrase in one step
      // eslint-disable-next-line @lwc/lwc/no-async-operation
      setTimeout(() => {
        this.handleGenerateCml();
      }, 0);
    }
  }

  handleSuggestedPhraseKeydown(event) {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      this.handleSuggestedPhraseClick();
    }
  }

  _getAvailableContextSummary() {
    const parts = [];
    const attrs = this._getAllAvailableAttributes();
    if (attrs.length > 0) {
      const attrStr = attrs
        .map((a) => {
          const domain = (a.domain || []).slice(0, 6);
          return domain.length ? `${a.name} (${domain.join(", ")})` : a.name;
        })
        .join(", ");
      parts.push("Attributes: " + attrStr);
    }
    const nodes = this._getBundleGroupsAndProducts();
    if (nodes.length > 0) {
      const compStr = nodes
        .map((n) => `${n.typeName} (${this._formatRelationPath(n)})`)
        .join(", ");
      parts.push("Components: " + compStr);
    }
    const vars =
      this._productContext && this._productContext.variables
        ? this._productContext.variables
        : [];
    if (vars.length > 0) {
      const varNames = vars.map((v) => v.name || "").filter(Boolean);
      if (varNames.length > 0) parts.push("Variables: " + varNames.join(", "));
    }
    if (parts.length === 0) return "";
    return (
      "Available context (use only these names in your suggestion): " +
      parts.join(". ")
    );
  }

  buildContextJsonForAI() {
    const keyword = this._detectSnippetKeyword();
    const rich = this._buildRichContextForAI();
    if (rich) {
      return JSON.stringify({ keyword, ...rich });
    }
    // Fallback when context not yet loaded
    return JSON.stringify({
      keyword,
      attributes: this._getAllAvailableAttributes().map((a) => ({
        name: a.name,
        dataType: a.dataType || "string",
        domain: a.domain || []
      })),
      bundleNodes: this._getBundleGroupsAndProducts().map((n) => ({
        groupRef: n.groupRef,
        relationName: n.relationName,
        typeName: n.typeName
      }))
    });
  }

  /**
   * Builds a rich, structured context for AI generation using the cmlContextMap.
   * Mirrors the type/relation/attribute model from core-public's pcmGenerator:
   * - rootAttributes: attributes on the root product/classification (referenced as `AttrName`)
   * - components: each bundle child with full CML path, cardinality, and per-component attributes
   *   (referenced as `groupRef.relation[TypeName].AttrName`)
   * - variables: user-defined variables
   * - syntaxGuide: concrete examples using actual names from this product
   */
  _buildRichContextForAI() {
    const ctx = this.cmlContextMap;
    if (!ctx) return null;

    // Root-level attributes (product/classification attributes + variables)
    const rootAttributes = (ctx.attributes || [])
      .filter((a) => !a.name.startsWith("__"))
      .map((a) => ({
        name: a.name,
        type: a.dataType || "string",
        domain: (a.domain || []).slice(0, 10)
      }));

    const components = [];
    if (ctx.relations) {
      _walkRelationsForContext(ctx.relations, "", components);
    }

    // User-defined variables
    const variables = (ctx.localVariables || []).map((v) => ({
      name: v.name,
      type: v.dataType || "string",
      domain: (v.domain || []).slice(0, 10)
    }));

    // Flat attribute reference list — all valid attribute paths the AI can use
    const allAttributeRefs = rootAttributes.map((a) => a.name);
    for (const comp of components) {
      for (const a of comp.attributes || []) {
        allAttributeRefs.push(a.ref);
      }
    }

    // Flat component path list with cardinality — for require/exclude
    const allComponentPaths = components.map(
      (c) => `${c.path} [${c.cardinality}]`
    );

    // Concrete syntax guide using actual names from this product
    const syntaxGuide = _buildSyntaxGuide(
      rootAttributes,
      components,
      variables
    );

    return {
      rootAttributes,
      components,
      variables,
      allAttributeRefs,
      allComponentPaths,
      syntaxGuide
    };
  }

  _getBundleStructureForAI() {
    const tree = this._productContext?.bundleTree || [];
    let out = "";
    let i = 0;
    while (i < tree.length) {
      const node = tree[i];
      if (!node.name) {
        i++;
        continue;
      }
      if (node.nodeType === "group") {
        const groupName = node.name;
        const productNames = [];
        const depth = node.depth ?? 0;
        const childDepth = depth + 1;
        i++;
        while (i < tree.length) {
          const child = tree[i];
          if ((child.depth ?? 0) <= depth) break;
          if (
            (child.depth ?? 0) === childDepth &&
            (child.nodeType === "product" || child.nodeType === "bundle") &&
            child.name
          ) {
            productNames.push(child.name);
          }
          i++;
        }
        if (productNames.length > 0) {
          const list = productNames.join(", ");
          out += (out ? " " : "") + `Group '${groupName}' contains: ${list}.`;
        }
      } else {
        i++;
      }
    }
    return out || "No bundle components.";
  }

  async handleGenerateCml() {
    const instruction = (this.aiInstruction || "").trim();
    if (!instruction) {
      const kw = this._detectSnippetKeyword();
      const labelMap = {
        constraint: "Constraints", preference: "Constraints", table: "Constraints",
        require: "Auto-Include", setdefault: "Auto-Include",
        exclude: "Auto-Exclude", message: "Message", rule: "Rule"
      };
      const sectionLabel = labelMap[kw] || kw;
      this.aiGenerateError = `Enter a description for the ${sectionLabel} rule.`;
      return;
    }
    this.isGeneratingCml = true;
    this.aiGenerateError = "";
    try {
      const contextJson = this.buildContextJsonForAI();
      const keyword = this._detectSnippetKeyword();
      console.log(
        "[AI Generate Constraint Rules] keyword:",
        keyword,
        "instruction:",
        instruction
      );
      console.log("[AI Generate Constraint Rules] context:", contextJson);
      const result = await generateCMLFromNaturalLanguage({
        instruction,
        contextJson,
        keyword
      });
      if (result.cml) {
        this.editCML = result.cml;
        this._rawCml = result.cml;
        this._syncCmlToVisual();
        this._highlightCodeEditor();
        let labelSet = false;
        if (!this.userHasEditedLabelOrDescription) {
          try {
            const contextJson = this.buildContextJsonForAI();
            const keyword = this._detectSnippetKeyword();
            const descRes = await getConstraintDescription({
              cml: result.cml,
              contextJson,
              keyword
            });
            const descText =
              descRes && descRes.text ? String(descRes.text).trim() : "";
            if (descText) {
              const { description, shortLabel } =
                this._parseDescriptionResponse(descText);
              this.editDescription = description;
              this.editLabel = shortLabel;
              labelSet = true;
              this._refreshLeftPaneLabel();
            }
            if (!labelSet && descRes && descRes.error) {
              showToast(
                this,
                "Label suggestion unavailable",
                descRes.error,
                "warning"
              );
            }
          } catch (e) {
            showToast(
              this,
              "Label suggestion unavailable",
              e.body?.message || e.message || "Try again after generating.",
              "warning"
            );
          }
          if (!labelSet && !(this.editLabel || "").trim() && instruction) {
            const fallback =
              instruction.length > 80
                ? instruction.slice(0, 77).trim() + "..."
                : instruction.trim();
            this.editLabel = this._shortNameFromDescription(fallback);
            this.editDescription = fallback;
            this._refreshLeftPaneLabel();
          }
        }
        showToast(
          this,
          "Success",
          "Rule generated. Review and save when ready.",
          "success"
        );
      } else if (result.error) {
        console.error(
          "[AI Generate Constraint Rules] Generation error:",
          result.error
        );
        showToast(
          this,
          "Generation Failed",
          "AI generation failed. Try a different description or use a template.",
          "warning"
        );
        this.aiGenerateError =
          "AI generation failed. Try a different description or use a template.";
        this._scheduleErrorClear();
      } else {
        console.warn(
          "[AI Generate Constraint Rules] No generated rule returned from service."
        );
        showToast(
          this,
          "No Rule Generated",
          "No rule generated. Try a different description or use a template.",
          "warning"
        );
        this.aiGenerateError =
          "No rule generated. Try a different description or use a template.";
        this._scheduleErrorClear();
      }
    } catch (error) {
      console.error(
        "[AI Generate Constraint Rules] Exception:",
        error.body?.message || error.message,
        error
      );
      showToast(
        this,
        "Generation Failed",
        "AI generation failed. Try a different description or use a template.",
        "warning"
      );
      this.aiGenerateError =
        "AI generation failed. Try a different description or use a template.";
      this._scheduleErrorClear();
    } finally {
      this.isGeneratingCml = false;
    }
  }

  handleVisualChange(event) {
    this.visualState = event.detail;
    const cml = generateCml(this.visualState);
    this.editCML = cml;
    this._rawCml = cml;
  }

  _syncCmlToVisual() {
    const cml = (this._rawCml || this.editCML || "").trim();
    const keyword = this._detectSnippetKeyword();
    if (!cml || EMPTY_STUB_PATTERN.test(cml)) {
      const emptyExpr = [
        {
          lhsElement: {
            lhs: "",
            lhsPath: null,
            dataType: "",
            domain: [],
            lhsMode: "attr",
            lhsLiteral: "",
            lhsFormula: ""
          },
          operator: "",
          rhsElement: {
            value: "",
            isAttrRef: false,
            isFormula: false,
            attrPath: null,
            attrName: ""
          }
        }
      ];
      if (keyword === "require") {
        this.visualState = {
          type: "require",
          requireTarget: {
            groupRef: "",
            relation: "",
            typeName: "",
            operator: "==",
            value: "1"
          },
          whenConditions: [],
          whenLogicalOperator: "and",
          conditions: [],
          logicalOperator: "and",
          expressions: [],
          groupingLogic: "",
          raw: cml
        };
      } else if (keyword === "exclude") {
        this.visualState = {
          type: "exclude",
          excludeTarget: { groupRef: "", relation: "", typeName: "" },
          explanation: "",
          whenConditions: [],
          whenLogicalOperator: "and",
          expressions: [],
          groupingLogic: "",
          raw: cml
        };
      } else if (keyword === "message") {
        this.visualState = {
          type: "message",
          messageText: "",
          whenConditions: [],
          whenLogicalOperator: "and",
          expressions: [],
          groupingLogic: "",
          raw: cml
        };
      } else if (keyword === "setdefault") {
        this.visualState = {
          type: "setdefault",
          attribute: "",
          defaultValue: "",
          whenConditions: [],
          whenLogicalOperator: "and",
          expressions: [],
          groupingLogic: "",
          raw: cml
        };
      } else if (keyword === "recommend") {
        this.visualState = {
          type: "recommend",
          ruleAction: "RECOMMEND",
          ruleTargetType: "type",
          ruleAttribute: "",
          ruleValues: [],
          ruleRelation: "",
          ruleRelationType: "",
          whenConditions: [],
          whenLogicalOperator: "and",
          expressions: [],
          groupingLogic: "",
          raw: cml
        };
      } else if (keyword === "rule") {
        this.visualState = {
          type: "rule",
          ruleAction: "HIDE",
          ruleTargetType: "attribute",
          ruleAttribute: "",
          ruleValues: [],
          ruleRelation: "",
          ruleRelationType: "",
          whenConditions: [],
          whenLogicalOperator: "and",
          expressions: [],
          groupingLogic: "",
          raw: cml
        };
      } else if (keyword === "preference") {
        this.visualState = {
          type: "preference",
          keyword: "preference",
          preferenceData: { preferred: "", over: "" },
          expressions: emptyExpr,
          groupingLogic: "",
          raw: cml
        };
      } else if (keyword === "table") {
        this.visualState = {
          type: "table",
          tableVariant: "table",
          columns: [
            { name: "", path: null },
            { name: "", path: null }
          ],
          rows: [["", ""]],
          explanation: "",
          constraintName: "",
          raw: cml
        };
      } else {
        this.visualState = {
          type: "constraint",
          conditions: [{ lhs: "", operator: "", rhs: "", lhsPath: null }],
          logicalOperator: "and",
          whenConditions: [],
          whenLogicalOperator: "and",
          expressions: emptyExpr,
          groupingLogic: "",
          raw: cml
        };
      }
      this.isParseableVisual = true;
      return;
    }
    const parsed = parseCml(cml);
    if (parsed.type === "unparseable") {
      this.isParseableVisual = false;
      this.visualState = null;
    } else {
      // Override type for recommend snippets so the card renders distinct badge/color
      if (
        parsed.type === "rule" &&
        this._detectSnippetKeyword() === "recommend"
      ) {
        parsed.type = "recommend";
      }
      this.visualState = parsed;
      this.isParseableVisual = true;
    }
  }

  handleRegenerateSuggestion(event) {
    event.stopPropagation();
    if (!this.selectedSnippet) return;
    const snippetId = this.selectedSnippet.Id;
    this._aiSuggestionCache.delete(snippetId);
    this.loadAiSuggestionPhrase();
  }

  async handlePicklistRequest(event) {
    const { attributeName } = event.detail;
    try {
      const picklistValues = await getPicklistValues({
        recordId: this.recordId,
        objectApiName: this.objectApiName,
        attributeName: attributeName
      });
      this._snippetMainCmlEditor()?.showContextualSuggestions(picklistValues);
    } catch (error) {
      console.error("Error fetching picklist values:", error);
    }
  }

  async handleVariableValuePicklistRequest(event) {
    const { attributeName } = event.detail;
    try {
      const picklistValues = await getPicklistValues({
        recordId: this.recordId,
        objectApiName: this.objectApiName,
        attributeName: attributeName
      });
      this._variableValueCmlEditor()?.showContextualSuggestions(picklistValues);
    } catch (error) {
      console.error("Error fetching picklist values (variable):", error);
    }
  }

  async handleContextRequest(event) {
    const { contextValue } = event.detail;
    let contextId, contextType;
    if (contextValue.startsWith("REL_ProductComponentGroup_")) {
      contextId = contextValue.replace("REL_ProductComponentGroup_", "");
      contextType = "ProductComponentGroup";
    } else if (contextValue.startsWith("REL_ProductRelatedComponent_")) {
      contextId = contextValue.replace("REL_ProductRelatedComponent_", "");
      contextType = "ProductRelatedComponent";
    } else {
      return;
    }
    try {
      const contextualProducts = await getContextualProducts({
        contextId: contextId,
        contextType: contextType
      });
      contextualProducts.forEach((product) => {
        const exists = this.allSuggestions.find(
          (s) => s.value === product.value
        );
        if (!exists) {
          this.allSuggestions.push(product);
        }
      });
      this._snippetMainCmlEditor()?.showContextualSuggestions(
        contextualProducts
      );
    } catch (error) {
      console.error("Error fetching contextual products:", error);
    }
  }

  async handleVariableValueContextRequest(event) {
    const { contextValue } = event.detail;
    let contextId, contextType;
    if (contextValue.startsWith("REL_ProductComponentGroup_")) {
      contextId = contextValue.replace("REL_ProductComponentGroup_", "");
      contextType = "ProductComponentGroup";
    } else if (contextValue.startsWith("REL_ProductRelatedComponent_")) {
      contextId = contextValue.replace("REL_ProductRelatedComponent_", "");
      contextType = "ProductRelatedComponent";
    } else {
      return;
    }
    try {
      const contextualProducts = await getContextualProducts({
        contextId: contextId,
        contextType: contextType
      });
      contextualProducts.forEach((product) => {
        const exists = this.allSuggestions.find(
          (s) => s.value === product.value
        );
        if (!exists) {
          this.allSuggestions.push(product);
        }
      });
      this._variableValueCmlEditor()?.showContextualSuggestions(
        contextualProducts
      );
    } catch (error) {
      console.error(
        "Error fetching contextual products (variable):",
        error
      );
    }
  }

  async handleSave() {
    console.log("=== SAVE V2.0 TRIGGERED ===");
    if (!this.selectedSnippet) return;
    this.isSaving = true;

    // Clear AI cache for this snippet since content is changing
    const snippetId = this.selectedSnippet.Id;
    this._aiSuggestionCache.delete(snippetId);
    this._aiTemplateCache.delete(snippetId);

    // If inactive, validate syntax and update label accordingly
    if (!this.isActive) {
      const isValid = this._validateSnippetSyntax(this.editCML);
      console.log("[Save] Inactive snippet validation:", isValid);

      if (!isValid) {
        // Set to "Undefined <keyword>" for invalid inactive snippets
        const keyword = this._detectSnippetKeyword();
        if (
          !(this.editLabel || "").trim() ||
          (this.editLabel || "").startsWith("Undefined ")
        ) {
          this.editLabel = `Undefined <${keyword}>`;
          console.log(
            "[Save] Invalid syntax detected, setting label to:",
            this.editLabel
          );
          this._refreshLeftPaneLabel();
        }
      }
    }

    // Auto-generate label and description if empty or still a default "Undefined *" label
    const _labelIsDefault =
      !(this.editLabel || "").trim() ||
      (this.editLabel || "").startsWith("Undefined ");
    if (
      _labelIsDefault &&
      !this.userHasEditedLabelOrDescription &&
      (this.editCML || "").trim()
    ) {
      console.log(
        "[Save] Attempting to auto-generate label/description from CML:",
        this.editCML
      );
      try {
        const _descContextJson = this.buildContextJsonForAI();
        const _keyword = this._detectSnippetKeyword();
        const result = await getConstraintDescription({
          cml: this.editCML.trim(),
          contextJson: _descContextJson,
          keyword: _keyword
        });
        console.log("[Save] AI response:", result);
        if (result && result.text) {
          const { description, shortLabel } = this._parseDescriptionResponse(
            String(result.text)
          );
          console.log(
            "[Save] Parsed - label:",
            shortLabel,
            "description:",
            description
          );
          this.editDescription = description;
          this.editLabel = shortLabel;
          this._refreshLeftPaneLabel();
        }
      } catch (error) {
        console.error(
          "[Save] Failed to auto-generate label/description:",
          error
        );
        // Continue with save even if auto-generation fails
      }
    } else {
      console.log("[Save] Skipping auto-generate - condition not met");
    }

    try {
      console.log(
        "[Deploy CML] Step 1 — editCML (raw input):",
        JSON.stringify(this.editCML)
      );
      let cmlToSave = await this.translateToIds(this.editCML);
      console.log(
        "[Deploy CML] Step 2 — after translateToIds:",
        JSON.stringify(cmlToSave)
      );
      const annotationParts = [`active=${this.isActive}`];
      if (this.editStartDate) {
        annotationParts.push(`startDate="${this.editStartDate}"`);
      }
      if (this.editEndDate) {
        annotationParts.push(`endDate="${this.editEndDate}"`);
      }
      this.annotations.forEach((ann) => {
        if (ann.key && ann.value !== undefined && ann.value !== "") {
          if (ann.key === "applicableToGroups") {
            return;
          }
          const val = ann.value;
          if (
            val === "true" ||
            val === "false" ||
            val === true ||
            val === false
          ) {
            annotationParts.push(`${ann.key}=${val}`);
          } else if (!isNaN(val) && val !== "") {
            annotationParts.push(`${ann.key}=${val}`);
          } else {
            annotationParts.push(`${ann.key}="${val}"`);
          }
        }
      });
      if (this.isTransactionScopeRules && this.applicableToGroups) {
        annotationParts.push("applicableToGroups=true");
      }
      const fullAnnotation = `@(${annotationParts.join(", ")})\n`;
      cmlToSave = fullAnnotation + cmlToSave;
      console.log(
        "[Deploy CML] Step 3 — final CML with annotation:",
        JSON.stringify(cmlToSave)
      );
      console.log(
        "[Deploy CML] Step 3b — snippet ID:",
        this.selectedSnippet.Id
      );
      console.log("[Deploy CML] Step 3c — label:", this.editLabel);
      await saveCMLSnippet({
        snippetId: this.selectedSnippet.Id,
        label: this.editLabel,
        description: this.editDescription || "",
        cml: cmlToSave
      });
      console.log("[Deploy CML] Step 4 — saveCMLSnippet succeeded");
      await this.loadSnippets();
      console.log(
        "[Deploy CML] Step 5 — snippets reloaded, count:",
        this.snippets.length
      );
      const updatedSnippet = this.snippets.find(
        (s) => s.Id === this.selectedSnippet.Id
      );
      if (updatedSnippet) {
        console.log(
          "[Deploy CML] Step 6 — reselecting snippet, saved CML__c:",
          JSON.stringify(updatedSnippet.CML__c)
        );
        this.selectSnippet(updatedSnippet, false);
      }
    } catch (error) {
      console.error("[Deploy CML] ERROR:", error);
      showToast(
        this,
        "Error",
        "Error saving rule: " + error.body.message,
        "error"
      );
    } finally {
      this.isSaving = false;
    }
  }

  handleAnnotationChange(event) {
    this.annotations = event.detail.annotations;
  }
}

/**
 * Strip LLM-added prefixes like "Constraint Name:", "Description:", "Label:", "Name:", "Line 1:" etc.
 */
function _stripResponsePrefix(text) {
  if (!text) return text;
  return text
    .replace(
      /^(constraint\s+name|preference\s+name|require\s+name|exclude\s+name|message\s+name|setdefault\s+name|rule\s+name|description|label|name|line\s*\d+)\s*:\s*/i,
      ""
    )
    .trim();
}

/**
 * Walk relations and collect component entries with full CML path and per-component attributes.
 */
function _walkRelationsForContext(relations, groupPrefix, components) {
  for (const relName of Object.keys(relations)) {
    const rel = relations[relName];
    const path = groupPrefix
      ? `${groupPrefix}.${relName}[${rel.typeName}]`
      : `${relName}[${rel.typeName}]`;
    const cardMin = rel.minCardinality ?? 0;
    const cardMax =
      rel.maxCardinality == null || rel.maxCardinality >= 999
        ? "*"
        : rel.maxCardinality;

    const attrs = (rel.attributes || []).map((a) => ({
      name: a.name,
      type: a.dataType || "string",
      domain: (a.domain || []).slice(0, 8),
      ref: `${path}.${a.name}`
    }));

    components.push({
      path,
      typeName: rel.typeName,
      cardinality: `${cardMin}..${cardMax}`,
      isDefault: rel.isDefault || false,
      attributes: attrs
    });

    if (rel.relations) {
      _walkRelationsForContext(rel.relations, path, components);
    }
  }
}

/**
 * Build concrete CML syntax examples using actual attribute/component names.
 * Gives the AI unambiguous, copy-pasteable patterns for this product.
 */
function _buildSyntaxGuide(rootAttrs, components, variables) {
  const guide = {};

  // Best root attribute: prefer one with a domain value
  const rootWithDomain =
    rootAttrs.find((a) => a.domain && a.domain.length > 0) || rootAttrs[0];
  if (rootWithDomain) {
    const val =
      rootWithDomain.domain?.[0] != null
        ? `"${rootWithDomain.domain[0]}"`
        : '"value"';
    guide.rootAttrExample = `${rootWithDomain.name} == ${val}`;
  }

  // Best component + its attribute
  const comp = components[0];
  if (comp) {
    guide.requireExample = `require(condition, ${comp.path} == 1)`;
    guide.excludeExample = `exclude(condition, ${comp.path})`;
    const compAttr =
      (comp.attributes || []).find((a) => a.domain && a.domain.length > 0) ||
      comp.attributes?.[0];
    if (compAttr) {
      const val =
        compAttr.domain?.[0] != null ? `"${compAttr.domain[0]}"` : '"value"';
      guide.componentAttrExample = `${comp.path}.${compAttr.name} == ${val}`;
    }
  }

  // Constraint implies example (root attr -> component attr)
  if (rootWithDomain && comp) {
    const rVal =
      rootWithDomain.domain?.[0] != null
        ? `"${rootWithDomain.domain[0]}"`
        : '"value"';
    const compAttr = comp.attributes?.[0];
    if (compAttr) {
      const cVal =
        compAttr.domain?.[0] != null ? `"${compAttr.domain[0]}"` : '"value"';
      guide.impliesExample = `constraint(${rootWithDomain.name} == ${rVal} -> ${comp.path}.${compAttr.name} == ${cVal})`;
    }
  }

  // Variable example
  const v0 = variables[0];
  if (v0) {
    const val = v0.domain?.[0] != null ? `"${v0.domain[0]}"` : '"value"';
    guide.variableExample = `${v0.name} == ${val}`;
  }

  return guide;
}
