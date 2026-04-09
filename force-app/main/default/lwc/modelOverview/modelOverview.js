import { LightningElement, track } from "lwc";
import getModelOverview from "@salesforce/apex/ConstraintStudioController.getModelOverview";

const SNIPPET_TYPE_CONFIG = {
  constraint: {
    label: "Rules",
    icon: "utility:rules",
    badgeClass: "badge badge-rule"
  },
  variable: {
    label: "Variables",
    icon: "utility:variable",
    badgeClass: "badge badge-variable"
  },
  annotation: {
    label: "Properties",
    icon: "utility:bookmark",
    badgeClass: "badge badge-annotation"
  },
  relAnnotation: {
    label: "Rel. Properties",
    icon: "utility:link",
    badgeClass: "badge badge-rel"
  },
  rel_variable: {
    label: "Rel. Variables",
    icon: "utility:formula",
    badgeClass: "badge badge-rel"
  },
  global: {
    label: "Properties",
    icon: "utility:settings",
    badgeClass: "badge badge-global"
  },
  extern_variable: {
    label: "Ext. Variables",
    icon: "utility:world",
    badgeClass: "badge badge-extern"
  },
  global_constant: {
    label: "Constants",
    icon: "utility:constant",
    badgeClass: "badge badge-global"
  }
};

export default class ModelOverview extends LightningElement {
  @track isLoading = true;
  @track treeNodes = [];
  @track totalSnippetCount = 0;
  @track hasData = false;
  @track _expandedIds = {};
  @track _viewMode = "flat";

  _hierarchicalTree = [];
  _flatTree = [];

  connectedCallback() {
    this.loadOverview();
  }

  async loadOverview() {
    this.isLoading = true;
    try {
      const data = await getModelOverview({
        cacheBuster: Date.now().toString()
      });
      this.totalSnippetCount = data.totalSnippetCount;
      this._hierarchicalTree = this._buildHierarchicalTree(data);
      this._flatTree = this._buildFlatList(data);
      this.treeNodes =
        this._viewMode === "tree" ? this._hierarchicalTree : this._flatTree;
      this.hasData = this.treeNodes.length > 0;
    } catch (error) {
      console.error("Error loading model overview:", error);
    } finally {
      this.isLoading = false;
    }
  }

  get cardTitle() {
    return `Model Overview (${this.totalSnippetCount} snippets)`;
  }

  get isListView() {
    return this._viewMode === "flat";
  }

  get listButtonVariant() {
    return this._viewMode === "flat" ? "brand" : "neutral";
  }

  get treeButtonVariant() {
    return this._viewMode === "tree" ? "brand" : "neutral";
  }

  get flatNodes() {
    const result = [];
    this._flatten(this.treeNodes, 0, result);
    return result;
  }

  handleListView() {
    if (this._viewMode === "flat") return;
    this._viewMode = "flat";
    this._expandedIds = {};
    this.treeNodes = this._flatTree;
  }

  handleTreeView() {
    if (this._viewMode === "tree") return;
    this._viewMode = "tree";
    this._expandedIds = {};
    this.treeNodes = this._hierarchicalTree;
  }

  // ── Flatten for rendering ──

  _flatten(nodes, depth, result) {
    for (const node of nodes) {
      const isExpanded = this._expandedIds[node.id] === true;
      const hasChildren = node.children && node.children.length > 0;
      const hasSnippets = node.snippets && node.snippets.length > 0;
      const hasAttributes = node.attributes && node.attributes.length > 0;
      const isExpandable = hasChildren || hasSnippets || hasAttributes;

      result.push({
        id: node.id,
        name: node.name,
        nodeType: node.nodeType,
        iconName: node.iconName,
        depth,
        indentStyle: `padding-left: ${depth * 24 + 12}px`,
        detailIndentStyle: `padding-left: ${depth * 24 + 44}px`,
        isExpanded,
        isExpandable,
        chevronIcon: isExpanded
          ? "utility:chevrondown"
          : "utility:chevronright",
        badges: this._buildBadges(node.snippets),
        snippetGroups: isExpanded ? this._groupSnippets(node.snippets) : [],
        attributes: node.attributes || [],
        hasAttributes: hasAttributes && isExpanded,
        showDetails: isExpanded && (hasSnippets || hasAttributes),
        rowClass: `tree-row ${node.nodeType}-row`
      });

      if (isExpanded && hasChildren) {
        this._flatten(node.children, depth + 1, result);
      }
    }
  }

  _buildBadges(snippets) {
    if (!snippets || snippets.length === 0) return [];
    const counts = {};
    for (const s of snippets) {
      counts[s.type] = (counts[s.type] || 0) + 1;
    }
    return Object.entries(counts).map(([type, count]) => {
      const config = SNIPPET_TYPE_CONFIG[type] || {
        label: type,
        badgeClass: "badge badge-default"
      };
      return {
        key: type,
        label: `${count} ${config.label}`,
        badgeClass: config.badgeClass
      };
    });
  }

  _groupSnippets(snippets) {
    if (!snippets || snippets.length === 0) return [];
    const groups = {};
    for (const s of snippets) {
      if (!groups[s.type]) {
        const config = SNIPPET_TYPE_CONFIG[s.type] || {
          label: s.type,
          icon: "utility:question"
        };
        groups[s.type] = {
          type: s.type,
          label: config.label,
          icon: config.icon,
          items: []
        };
      }
      groups[s.type].items.push({
        id: s.id,
        label: s.label,
        pillClass:
          s.isActive === false ? "snippet-pill inactive" : "snippet-pill"
      });
    }
    return Object.values(groups);
  }

  // ── Flat list: each product as its own row, sorted by snippet count ──

  _buildFlatList(data) {
    const nodes = [];

    const products = [...data.products]
      .filter((p) => p.snippets && p.snippets.length > 0)
      .sort((a, b) => {
        if (a.isBundle !== b.isBundle) return a.isBundle ? -1 : 1;
        return (b.snippets?.length || 0) - (a.snippets?.length || 0);
      });

    for (const p of products) {
      nodes.push({
        id: p.id,
        name: p.name,
        nodeType: p.isBundle ? "bundle" : "product",
        iconName: p.isBundle ? "standard:product_item" : "standard:product",
        snippets: p.snippets,
        attributes: p.attributes || [],
        children: []
      });
    }

    for (const c of data.classifications) {
      nodes.push({
        id: c.id,
        name: c.name,
        nodeType: "classification",
        iconName: "standard:category",
        snippets: c.snippets,
        attributes: [],
        children: []
      });
    }

    if (data.globals && data.globals.length > 0) {
      nodes.push({
        id: "globals",
        name: "Global",
        nodeType: "global",
        iconName: "standard:settings",
        snippets: data.globals,
        attributes: [],
        children: []
      });
    }

    return nodes;
  }

  // ── Hierarchical tree: bundles contain children ──

  _buildHierarchicalTree(data) {
    const nodes = [];

    const productMap = new Map();
    for (const p of data.products) {
      productMap.set(p.id, {
        ...p,
        nodeType: p.isBundle ? "bundle" : "product",
        iconName: p.isBundle ? "standard:product_item" : "standard:product",
        children: []
      });
    }

    const topLevel = [];
    for (const [, node] of productMap) {
      if (node.parentProductId && productMap.has(node.parentProductId)) {
        productMap.get(node.parentProductId).children.push(node);
      } else {
        topLevel.push(node);
      }
    }

    topLevel.sort((a, b) => {
      if (a.isBundle !== b.isBundle) return a.isBundle ? -1 : 1;
      return (a.name || "").localeCompare(b.name || "");
    });
    for (const node of topLevel) {
      node.children.sort((a, b) => (a.name || "").localeCompare(b.name || ""));
    }

    nodes.push(...topLevel);

    for (const c of data.classifications) {
      nodes.push({
        id: c.id,
        name: c.name,
        nodeType: "classification",
        iconName: "standard:category",
        snippets: c.snippets,
        attributes: [],
        children: []
      });
    }

    if (data.globals && data.globals.length > 0) {
      nodes.push({
        id: "globals",
        name: "Global",
        nodeType: "global",
        iconName: "standard:settings",
        snippets: data.globals,
        attributes: [],
        children: []
      });
    }

    return nodes;
  }

  // ── Event handlers ──

  handleToggle(event) {
    const nodeId = event.currentTarget.dataset.id;
    this._expandedIds = {
      ...this._expandedIds,
      [nodeId]: !this._expandedIds[nodeId]
    };
  }

  handleExpandAll() {
    const allIds = {};
    const collectIds = (nodes) => {
      for (const n of nodes) {
        allIds[n.id] = true;
        if (n.children) collectIds(n.children);
      }
    };
    collectIds(this.treeNodes);
    this._expandedIds = { ...allIds };
  }

  handleCollapseAll() {
    this._expandedIds = {};
  }

  handleRefresh() {
    this._expandedIds = {};
    this.loadOverview();
  }
}
