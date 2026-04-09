import { ShowToastEvent } from "lightning/platformShowToastEvent";
import { SALES_TRANSACTION_FIELDS } from "c/cmlConstants";

/**
 * Show a toast notification from any LWC component.
 * @param {LightningElement} component - The component instance (pass `this`)
 * @param {string} title
 * @param {string} message
 * @param {string} variant - 'success' | 'error' | 'warning' | 'info'
 */
export function showToast(component, title, message, variant, mode) {
  component.dispatchEvent(
    new ShowToastEvent({
      title,
      message,
      variant,
      mode: mode || (variant === "error" ? "sticky" : "dismissable")
    })
  );
}

/**
 * Recursively walk relations (flat mode) and build options list.
 * @param {Object} relations - contextMap.relations object
 * @param {string} prefix - path prefix for nested bundles
 * @param {Array} options - accumulator array of {label, value}
 */
export function walkRelations(relations, prefix, options) {
  const sortedKeys = Object.keys(relations).sort((a, b) => {
    const nameA = (relations[a].typeName || a).toLowerCase();
    const nameB = (relations[b].typeName || b).toLowerCase();
    return nameA.localeCompare(nameB);
  });
  for (const relName of sortedKeys) {
    const rel = relations[relName];

    // Handle classification relations with subtypes
    if (rel.isClassificationRelation && rel.subtypes) {
      // Add base type option first
      const baseTypePath = prefix
        ? `${prefix}.${relName}[${rel.typeName}]`
        : `${relName}[${rel.typeName}]`;
      options.push({
        label: `${rel.typeName} (${relName}) [Classification]`,
        value: baseTypePath
      });

      // Add option for each subtype (sorted)
      const sortedSubtypes = Object.entries(rel.subtypes).sort((a, b) =>
        (a[1].typeName || a[0])
          .toLowerCase()
          .localeCompare((b[1].typeName || b[0]).toLowerCase())
      );
      for (const [subtypeKey, subtype] of sortedSubtypes) {
        const fullPath = prefix
          ? `${prefix}.${relName}[${subtype.typeName}]`
          : `${relName}[${subtype.typeName}]`;
        options.push({
          label: `${subtype.typeName} (${relName})`,
          value: fullPath
        });
      }
    } else {
      // Regular relation
      const fullPath = prefix
        ? `${prefix}.${relName}[${rel.typeName}]`
        : `${relName}[${rel.typeName}]`;
      options.push({ label: rel.typeName, value: fullPath });
    }

    if (rel.relations) {
      // Nested bundle: recurse into child relations
      const basePath = prefix
        ? `${prefix}.${relName}[${rel.typeName}]`
        : `${relName}[${rel.typeName}]`;
      walkRelations(rel.relations, basePath, options);
    }
  }
}

/**
 * Build product options from contextMap (mode-aware), ensuring currentPath is included.
 * @param {Object} contextMap - full contextMap object {attributes, groups?, relations?}
 * @param {string} currentPath - currently selected path to ensure it's in the list
 * @returns {Array} options array of {label, value}
 */
export function buildProductOptions(contextMap, currentPath) {
  const options = [];

  if (contextMap?.relations) {
    walkRelations(contextMap.relations, "", options);
  }

  if (currentPath && !options.find((o) => o.value === currentPath)) {
    options.push({ label: currentPath, value: currentPath });
  }
  return options;
}

/**
 * Recursively find attributes for a relation matching the target path (flat mode).
 * @param {Object} relations - contextMap.relations object
 * @param {string} targetPath - full path to match
 * @param {string} prefix - current path prefix
 * @returns {Array} attributes array or empty array
 */
function findRelationAttrsFlat(relations, targetPath, prefix) {
  if (!relations) return [];
  for (const relName of Object.keys(relations)) {
    const rel = relations[relName];

    // Handle classification relations with subtypes
    if (rel.isClassificationRelation && rel.subtypes) {
      // Check if targetPath matches any subtype
      for (const [subtypeKey, subtype] of Object.entries(rel.subtypes)) {
        const fullPath = prefix
          ? `${prefix}.${relName}[${subtype.typeName}]`
          : `${relName}[${subtype.typeName}]`;
        if (fullPath === targetPath) {
          // Return attributes for the specific subtype (or base attributes if subtype doesn't have specific attrs)
          return subtype.attributes || rel.attributes || [];
        }
      }
      // Also check base type match
      const basePath = prefix
        ? `${prefix}.${relName}[${rel.typeName}]`
        : `${relName}[${rel.typeName}]`;
      if (basePath === targetPath) {
        return rel.attributes || [];
      }
    } else {
      // Regular relation
      const fullPath = prefix
        ? `${prefix}.${relName}[${rel.typeName}]`
        : `${relName}[${rel.typeName}]`;
      if (fullPath === targetPath) {
        return rel.attributes || [];
      }
    }

    if (rel.relations) {
      const basePath = prefix
        ? `${prefix}.${relName}[${rel.typeName}]`
        : `${relName}[${rel.typeName}]`;
      const found = findRelationAttrsFlat(rel.relations, targetPath, basePath);
      if (found.length > 0) return found;
    }
  }
  return [];
}

/**
 * Find attributes for a relation matching the target path (mode-aware).
 * @param {Object} contextMap - full contextMap {attributes, groups?, relations?}
 * @param {string} targetPath - full path to match
 * @returns {Array} attributes array or empty array
 */
export function findRelationAttrs(contextMap, targetPath) {
  if (contextMap?.relations) {
    return findRelationAttrsFlat(contextMap.relations, targetPath, "");
  }
  return [];
}

/**
 * Build an annotation CML string from an array of {key, value} pairs.
 * @param {Array} annotations - array of {key, value}
 * @returns {string} e.g. '@(active=true, maxQty=5)' or ''
 */
export function buildAnnotationCml(annotations) {
  if (!annotations) return "";
  const parts = [];
  for (const ann of annotations) {
    if (!ann.key) continue;
    const val = ann.value;
    if (val === "true" || val === "false") {
      parts.push(`${ann.key}=${val}`);
    } else if (!isNaN(val) && val !== "") {
      parts.push(`${ann.key}=${val}`);
    } else {
      parts.push(`${ann.key}="${val}"`);
    }
  }
  return parts.length > 0 ? `@(${parts.join(", ")})` : "";
}

/**
 * Parse an annotation CML string into an array of {key, value} pairs.
 * @param {string} cml - e.g. '@(active=true, maxQty=5)'
 * @returns {Array} array of {key, value}
 */
export function parseAnnotationCml(cml) {
  if (!cml) return [];
  const match = cml.match(/@\(([^)]*)\)/);
  if (!match) return [];
  const result = [];
  for (const part of match[1].split(",")) {
    const kvMatch = part.trim().match(/^(\w+)\s*=\s*(.+)$/);
    if (kvMatch) {
      result.push({
        key: kvMatch[1],
        value: kvMatch[2].trim().replace(/^"|"$/g, "")
      });
    }
  }
  return result;
}

// ==================== HIERARCHICAL TREE BUILDER ====================

/**
 * Build a hierarchical tree of drillable nodes from a contextMap.
 * Used by the new expression-based visual constraint card.
 *
 * @param {Object} contextMap - { attributes, groups?, relations? }
 * @returns {Array} array of top-level tree nodes
 */
export function buildHierarchicalTree(contextMap) {
  if (!contextMap) {
    console.log("[buildHierarchicalTree] contextMap is null/undefined");
    return [];
  }

  // Deep-clone to escape LWC membrane proxy
  let cloned;
  try {
    const jsonStr = JSON.stringify(contextMap);
    cloned = JSON.parse(jsonStr);
    console.log(
      "[buildHierarchicalTree] Deep-clone OK, keys:",
      Object.keys(cloned)
    );
  } catch (e) {
    console.error("[buildHierarchicalTree] JSON.stringify failed on proxy:", e);
    // Manual fallback: extract known keys
    cloned = {};
    if (contextMap.attributes)
      cloned.attributes = JSON.parse(JSON.stringify(contextMap.attributes));
    if (contextMap.fields)
      cloned.fields = JSON.parse(JSON.stringify(contextMap.fields));
    if (contextMap.localVariables)
      cloned.localVariables = JSON.parse(
        JSON.stringify(contextMap.localVariables)
      );
    if (contextMap.externVariables)
      cloned.externVariables = JSON.parse(
        JSON.stringify(contextMap.externVariables)
      );
    if (contextMap.relations)
      cloned.relations = JSON.parse(JSON.stringify(contextMap.relations));
    if (contextMap.relBodyVariables)
      cloned.relBodyVariables = JSON.parse(
        JSON.stringify(contextMap.relBodyVariables)
      );
    console.log(
      "[buildHierarchicalTree] Manual clone keys:",
      Object.keys(cloned)
    );
  }

  const tree = [];
  let idCounter = 0;
  const nextId = (prefix) => `${prefix}-${++idCounter}`;

  // Badge mapping for leaf node categories
  const _badgeForCategory = (cat) => {
    if (cat === "Fields") return "fld";
    if (cat === "Attributes") return "attr";
    if (cat === "Local Variables" || cat === "Global Variables") return "var";
    if (cat === "Quantity") return "qty";
    return "";
  };

  // Helper to build leaf nodes from attribute array
  const _makeLeafNodes = (items, categoryLabel) =>
    (items || []).map((attr) => ({
      id: nextId("leaf"),
      label: attr.name,
      badge: _badgeForCategory(categoryLabel),
      category: categoryLabel,
      isDrillable: false,
      children: [],
      value: {
        lhs: attr.name,
        lhsPath: null,
        dataType: attr.dataType || "string",
        domain: attr.domain || []
      }
    }));

  // 1. Fields (SalesTransactionItem fields available on every product)
  if (SALES_TRANSACTION_FIELDS.length > 0) {
    tree.push({
      id: nextId("cat"),
      label: "Fields",
      category: "",
      isDrillable: true,
      children: _makeLeafNodes(SALES_TRANSACTION_FIELDS, "Fields"),
      value: null
    });
  }

  // 2. Attributes (product + classification attributes)
  //    Use dedicated 'fields' array if available, fall back to 'attributes'
  const fieldsSource =
    cloned.fields && cloned.fields.length > 0
      ? cloned.fields
      : cloned.attributes || [];
  // When using unified attributes, exclude variables (they go in Local Variables)
  const localVarsSource = cloned.localVariables || [];
  const localVarNames = new Set(localVarsSource.map((v) => v.name));
  const attrsFiltered =
    cloned.fields && cloned.fields.length > 0
      ? fieldsSource
      : fieldsSource.filter((a) => !localVarNames.has(a.name));

  console.log(
    "[buildHierarchicalTree] attrsFiltered:",
    attrsFiltered.length,
    "localVars:",
    localVarsSource.length,
    "externVars:",
    (cloned.externVariables || []).length
  );

  if (attrsFiltered.length > 0) {
    tree.push({
      id: nextId("cat"),
      label: "Attributes",
      category: "",
      isDrillable: true,
      children: _makeLeafNodes(attrsFiltered, "Attributes"),
      value: null
    });
  }

  // 3. Local Variables (user-defined variables)
  if (localVarsSource.length > 0) {
    tree.push({
      id: nextId("cat"),
      label: "Local Variables",
      category: "",
      isDrillable: true,
      children: _makeLeafNodes(localVarsSource, "Local Variables"),
      value: null
    });
  }

  // 4. Global Variables (extern variables)
  const externVarsSource = cloned.externVariables || [];
  if (externVarsSource.length > 0) {
    tree.push({
      id: nextId("cat"),
      label: "Global Variables",
      category: "",
      isDrillable: true,
      children: _makeLeafNodes(externVarsSource, "Global Variables"),
      value: null
    });
  }

  // 5. Bundle Components
  const productChildren = [];
  if (cloned.relations) {
    const relKeys = Object.keys(cloned.relations);
    console.log("[buildHierarchicalTree] Flat mode, relation keys:", relKeys);
    relKeys.forEach((k) => {
      const r = cloned.relations[k];
      console.log(
        `  [relation] ${k}: typeName=${r.typeName}, attrs=${(r.attributes || []).length}, hasNested=${!!r.relations}`
      );
    });
    _buildRelationNodes(cloned.relations, "", productChildren, nextId);
  } else {
    console.log("[buildHierarchicalTree] No groups or relations found");
  }

  console.log(
    "[buildHierarchicalTree] productChildren built:",
    productChildren.length
  );
  productChildren.forEach((c) => {
    console.log(
      `  [child] ${c.label}: isDrillable=${c.isDrillable}, children=${c.children?.length}`
    );
  });

  if (productChildren.length > 0) {
    tree.push({
      id: nextId("cat"),
      label: "Bundle Components",
      category: "",
      isDrillable: true,
      children: productChildren,
      value: null
    });
  }

  console.log(
    "[buildHierarchicalTree] Final tree:",
    tree.map((n) => `${n.label}(${n.children?.length || 0})`)
  );
  return tree;
}

function _buildRelationNodes(relations, prefix, output, nextId) {
  const sortedKeys = Object.keys(relations).sort((a, b) => {
    const nameA = (relations[a].typeName || a).toLowerCase();
    const nameB = (relations[b].typeName || b).toLowerCase();
    return nameA.localeCompare(nameB);
  });

  // Group relations: PCG > Classification > ungrouped
  const pcgGroupMap = new Map(); // pcgName -> { classGroups: Map, ungrouped: [], polyNodes: [] }
  const noPcgClassGroups = new Map(); // classificationGroup -> [{relName, rel}]
  const noPcgUngrouped = [];
  const noPcgPolyNodes = []; // polymorphic nodes without PCG

  for (const relName of sortedKeys) {
    const rel = relations[relName];
    if (rel.isClassificationRelation && rel.subtypes) {
      // Polymorphic classification — route into PCG group if available
      const polyNode = _buildClassificationNode(rel, relName, prefix, nextId);
      if (rel.pcgGroup) {
        if (!pcgGroupMap.has(rel.pcgGroup)) {
          pcgGroupMap.set(rel.pcgGroup, {
            classGroups: new Map(),
            ungrouped: [],
            polyNodes: []
          });
        }
        pcgGroupMap.get(rel.pcgGroup).polyNodes.push(polyNode);
      } else {
        noPcgPolyNodes.push(polyNode);
      }
    } else if (rel.pcgGroup) {
      if (!pcgGroupMap.has(rel.pcgGroup)) {
        pcgGroupMap.set(rel.pcgGroup, {
          classGroups: new Map(),
          ungrouped: [],
          polyNodes: []
        });
      }
      const bucket = pcgGroupMap.get(rel.pcgGroup);
      if (rel.classificationGroup) {
        if (!bucket.classGroups.has(rel.classificationGroup)) {
          bucket.classGroups.set(rel.classificationGroup, []);
        }
        bucket.classGroups.get(rel.classificationGroup).push({ relName, rel });
      } else {
        bucket.ungrouped.push({ relName, rel });
      }
    } else if (rel.classificationGroup) {
      if (!noPcgClassGroups.has(rel.classificationGroup)) {
        noPcgClassGroups.set(rel.classificationGroup, []);
      }
      noPcgClassGroups.get(rel.classificationGroup).push({ relName, rel });
    } else {
      noPcgUngrouped.push({ relName, rel });
    }
  }

  // Helper: build a single relation tree node
  const _makeRelNode = ({ relName, rel }) => {
    const fullPath = prefix
      ? `${prefix}.${relName}[${rel.typeName}]`
      : `${relName}[${rel.typeName}]`;
    return _buildRelationNode(rel, relName, fullPath, nextId);
  };

  // Helper: build a classification group node
  const _makeClassGroupNode = (groupName, members) => ({
    id: nextId("cgrp"),
    label: groupName,
    badge: "cls",
    category: "Bundle Components",
    isDrillable: true,
    children: members.map(_makeRelNode),
    value: null
  });

  // Helper: sort nodes alphabetically by label
  const _sortByLabel = (nodes) =>
    nodes.sort((a, b) =>
      (a.label || "").toLowerCase().localeCompare((b.label || "").toLowerCase())
    );

  // Emit PCG group nodes (sorted by name)
  const sortedPcgEntries = [...pcgGroupMap.entries()].sort((a, b) =>
    a[0].toLowerCase().localeCompare(b[0].toLowerCase())
  );
  for (const [pcgName, bucket] of sortedPcgEntries) {
    const pcgChildren = [];
    for (const node of bucket.polyNodes) {
      pcgChildren.push(node);
    }
    for (const [classGroup, members] of bucket.classGroups) {
      pcgChildren.push(_makeClassGroupNode(classGroup, members));
    }
    for (const item of bucket.ungrouped) {
      pcgChildren.push(_makeRelNode(item));
    }
    _sortByLabel(pcgChildren);
    output.push({
      id: nextId("pcg"),
      label: pcgName,
      badge: "pcg",
      category: "Bundle Components",
      isDrillable: true,
      children: pcgChildren,
      value: null
    });
  }

  // Collect remaining nodes, sort together, then emit
  const remaining = [];
  for (const node of noPcgPolyNodes) {
    remaining.push(node);
  }
  for (const [groupName, members] of noPcgClassGroups) {
    remaining.push(_makeClassGroupNode(groupName, members));
  }
  for (const item of noPcgUngrouped) {
    remaining.push(_makeRelNode(item));
  }
  _sortByLabel(remaining);
  for (const node of remaining) {
    output.push(node);
  }
}

function _buildRelationNode(rel, relName, fullPath, nextId) {
  const children = [];

  // Quantity leaf
  children.push({
    id: nextId("qty"),
    label: "Quantity",
    badge: "qty",
    category: "Quantity",
    isDrillable: false,
    children: [],
    value: {
      lhs: "",
      lhsPath: fullPath,
      dataType: "integer",
      domain: []
    }
  });

  // Fields (SalesTransactionItem fields — available on every product/bundle)
  if (SALES_TRANSACTION_FIELDS.length > 0) {
    const fieldLeaves = SALES_TRANSACTION_FIELDS.map((f) => ({
      id: nextId("fld"),
      label: f.name,
      badge: "fld",
      category: "Fields",
      isDrillable: false,
      children: [],
      value: {
        lhs: f.name,
        lhsPath: fullPath,
        dataType: f.dataType || "string",
        domain: f.domain || []
      }
    }));
    children.push({
      id: nextId("fcat"),
      label: "Fields",
      category: "",
      isDrillable: true,
      children: fieldLeaves,
      value: null
    });
  }

  // Attributes category
  if (rel.attributes && rel.attributes.length > 0) {
    const attrLeaves = rel.attributes.map((attr) => ({
      id: nextId("rattr"),
      label: attr.name,
      badge: "attr",
      category: "Attributes",
      isDrillable: false,
      children: [],
      value: {
        lhs: attr.name,
        lhsPath: fullPath,
        dataType: attr.dataType || "string",
        domain: attr.domain || []
      }
    }));
    children.push({
      id: nextId("acat"),
      label: "Attributes",
      category: "",
      isDrillable: true,
      children: attrLeaves,
      value: null
    });
  }

  // Computed Variables (relation body variables)
  if (rel.bodyVariables && rel.bodyVariables.length > 0) {
    const bvLeaves = rel.bodyVariables.map((bv) => ({
      id: nextId("bvar"),
      label: bv.name,
      badge: "var",
      category: "Computed Variables",
      isDrillable: false,
      children: [],
      value: {
        lhs: bv.name,
        lhsPath: fullPath,
        dataType: "integer",
        domain: []
      }
    }));
    children.push({
      id: nextId("bvcat"),
      label: "Computed Variables",
      category: "",
      isDrillable: true,
      children: bvLeaves,
      value: null
    });
  }

  // Nested products (recurse)
  if (rel.relations) {
    const nestedProducts = [];
    _buildRelationNodes(rel.relations, fullPath, nestedProducts, nextId);
    if (nestedProducts.length > 0) {
      children.push({
        id: nextId("pcat"),
        label: "Bundle Components",
        category: "",
        isDrillable: true,
        children: nestedProducts,
        value: null
      });
    }
  }

  return {
    id: nextId("rel"),
    label: rel.typeName || relName,
    badge: "prod",
    category: "Bundle Components",
    isDrillable: true,
    children,
    value: null
  };
}

function _buildClassificationNode(rel, relName, prefix, nextId) {
  const basePath = prefix
    ? `${prefix}.${relName}[${rel.typeName}]`
    : `${relName}[${rel.typeName}]`;
  const children = [];

  // Quantity leaf at the base classification level (software[Software])
  children.push({
    id: nextId("qty"),
    label: "Quantity",
    badge: "qty",
    category: "Quantity",
    isDrillable: false,
    children: [],
    value: {
      lhs: "",
      lhsPath: basePath,
      dataType: "integer",
      domain: []
    }
  });

  // Fields (SalesTransactionItem fields) at the base classification level
  if (SALES_TRANSACTION_FIELDS.length > 0) {
    const fieldLeaves = SALES_TRANSACTION_FIELDS.map((f) => ({
      id: nextId("fld"),
      label: f.name,
      badge: "fld",
      category: "Fields",
      isDrillable: false,
      children: [],
      value: {
        lhs: f.name,
        lhsPath: basePath,
        dataType: f.dataType || "string",
        domain: f.domain || []
      }
    }));
    children.push({
      id: nextId("fcat"),
      label: "Fields",
      category: "",
      isDrillable: true,
      children: fieldLeaves,
      value: null
    });
  }

  // Classification-level attributes (always shown)
  if (rel.attributes && rel.attributes.length > 0) {
    const classAttrLeaves = rel.attributes.map((attr) => ({
      id: nextId("cattr"),
      label: attr.name,
      badge: "attr",
      category: "Attributes",
      isDrillable: false,
      children: [],
      value: {
        lhs: attr.name,
        lhsPath: basePath,
        dataType: attr.dataType || "string",
        domain: attr.domain || []
      }
    }));
    children.push({
      id: nextId("acat"),
      label: "Attributes",
      category: "",
      isDrillable: true,
      children: classAttrLeaves,
      value: null
    });
  }

  // Computed Variables (relation body variables)
  if (rel.bodyVariables && rel.bodyVariables.length > 0) {
    const bvLeaves = rel.bodyVariables.map((bv) => ({
      id: nextId("bvar"),
      label: bv.name,
      badge: "var",
      category: "Computed Variables",
      isDrillable: false,
      children: [],
      value: {
        lhs: bv.name,
        lhsPath: basePath,
        dataType: "integer",
        domain: []
      }
    }));
    children.push({
      id: nextId("bvcat"),
      label: "Computed Variables",
      category: "",
      isDrillable: true,
      children: bvLeaves,
      value: null
    });
  }

  // Subtypes (sorted alphabetically) nested under Bundle Components
  if (rel.subtypes) {
    const sortedSubtypes = Object.entries(rel.subtypes).sort((a, b) =>
      (a[1].typeName || a[0])
        .toLowerCase()
        .localeCompare((b[1].typeName || b[0]).toLowerCase())
    );
    const subtypeNodes = [];
    for (const [, subtype] of sortedSubtypes) {
      const subtypePath = prefix
        ? `${prefix}.${relName}[${subtype.typeName}]`
        : `${relName}[${subtype.typeName}]`;
      const subtypeChildren = [];

      // Quantity
      subtypeChildren.push({
        id: nextId("sqty"),
        label: "Quantity",
        badge: "qty",
        category: "Quantity",
        isDrillable: false,
        children: [],
        value: {
          lhs: "",
          lhsPath: subtypePath,
          dataType: "integer",
          domain: []
        }
      });

      // Fields for subtype
      if (SALES_TRANSACTION_FIELDS.length > 0) {
        const fieldLeaves = SALES_TRANSACTION_FIELDS.map((f) => ({
          id: nextId("sfld"),
          label: f.name,
          badge: "fld",
          category: "Fields",
          isDrillable: false,
          children: [],
          value: {
            lhs: f.name,
            lhsPath: subtypePath,
            dataType: f.dataType || "string",
            domain: f.domain || []
          }
        }));
        subtypeChildren.push({
          id: nextId("sfcat"),
          label: "Fields",
          category: "",
          isDrillable: true,
          children: fieldLeaves,
          value: null
        });
      }

      // Merge classification attrs + subtype-specific attrs
      const mergedAttrs = [...(rel.attributes || [])];
      if (subtype.attributes) {
        for (const sa of subtype.attributes) {
          if (!mergedAttrs.find((a) => a.name === sa.name)) {
            mergedAttrs.push(sa);
          }
        }
      }
      if (mergedAttrs.length > 0) {
        const subtypeAttrLeaves = mergedAttrs.map((attr) => ({
          id: nextId("sattr"),
          label: attr.name,
          badge: "attr",
          category: "Attributes",
          isDrillable: false,
          children: [],
          value: {
            lhs: attr.name,
            lhsPath: subtypePath,
            dataType: attr.dataType || "string",
            domain: attr.domain || []
          }
        }));
        subtypeChildren.push({
          id: nextId("acat"),
          label: "Attributes",
          category: "",
          isDrillable: true,
          children: subtypeAttrLeaves,
          value: null
        });
      }

      subtypeNodes.push({
        id: nextId("sub"),
        label: subtype.typeName,
        badge: "prod",
        category: "Bundle Components",
        isDrillable: true,
        children: subtypeChildren,
        value: null
      });
    }
    if (subtypeNodes.length > 0) {
      children.push({
        id: nextId("pcat"),
        label: "Bundle Components",
        category: "",
        isDrillable: true,
        children: subtypeNodes,
        value: null
      });
    }
  }

  const node = {
    id: nextId("crel"),
    label: rel.typeName || relName,
    badge: "cls",
    category: "Bundle Components",
    isDrillable: true,
    children,
    value: null
  };
  if (rel.isPolymorphicQualification) {
    node.badge2 = "sr";
  }
  return node;
}

// ==================== CML NAMING HELPERS ====================
// Mirror pcmGenerator.js naming conventions:
//   Type name: PascalCase (e.g., "Mouse", "AccessoriesGroup")
//   Group type name: PascalCase + "Group" suffix (e.g., "AccessoriesGroup")
//   Group reference: lowercase of group TYPE name (e.g., "accessoriesgroup")
//   Relation name: lowercase of child type name (e.g., "mouse")

/**
 * Sanitize a name for CML: keep Unicode letters/numbers/underscores,
 * strip leading non-letter chars, prefix with Item_ if fully numeric.
 */
export function cmlSanitize(name) {
  let s = (name || "").replace(/[^\p{L}\p{N}_]/gu, "");
  const stripped = s.replace(/^[^\p{L}]+/u, "");
  if (!stripped) {
    return "Item_" + s;
  }
  return stripped;
}

/** Sanitize + lowercase. */
export function cmlToLower(name) {
  return cmlSanitize(name).toLowerCase();
}

/** Sanitize + capitalize first letter (PascalCase-ish). */
export function cmlToTypeName(name) {
  const s = cmlSanitize(name);
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/**
 * Parse variable CML to extract dataType, domain, defaultValue, annotations, and active flag.
 * @param {string} cml - e.g. '@(active=true) string Color = ["Red", "Blue"]'
 * @returns {{ dataType: string, domain: string[], annotations: Object, defaultValue: string, active: boolean }}
 */
export function parseVariableCml(cml) {
  if (!cml)
    return {
      dataType: "string",
      domain: [],
      annotations: {},
      defaultValue: "",
      active: true
    };

  // Strip @() annotation prefix
  let declaration = cml
    .replace(/^@\([^)]*\)\s*/s, "")
    .trim()
    .replace(/;$/, "")
    .trim();

  const spaceIdx = declaration.indexOf(" ");
  if (spaceIdx <= 0)
    return {
      dataType: "string",
      domain: [],
      annotations: {},
      defaultValue: "",
      active: true
    };

  const dataType = declaration.substring(0, spaceIdx);
  const rest = declaration.substring(spaceIdx + 1).trim();

  // Check for default value or domain
  const domain = [];
  let defaultValue = "";
  const eqIdx = rest.indexOf("=");
  if (eqIdx > 0) {
    const valStr = rest.substring(eqIdx + 1).trim();
    const domainMatch = valStr.match(/\[(.*)\]/s);
    if (domainMatch) {
      const values = domainMatch[1]
        .split(",")
        .map((v) => v.trim().replace(/^"|"$/g, ""))
        .filter((v) => v);
      domain.push(...values);
    } else {
      defaultValue = valStr.replace(/^"|"$/g, "");
    }
  }

  // Parse annotations
  const annotations = {};
  let active = true;
  const annMatch = cml.match(/^@\(([^)]*)\)/);
  if (annMatch) {
    const parts = annMatch[1].split(",");
    for (const part of parts) {
      const kvMatch = part.trim().match(/^(\w+)\s*=\s*(.+)$/);
      if (kvMatch) {
        const key = kvMatch[1];
        if (key === "active") {
          active = kvMatch[2].trim() === "true";
        } else {
          annotations[key] = kvMatch[2].trim().replace(/^"|"$/g, "");
        }
      }
    }
  }

  return { dataType, domain, annotations, defaultValue, active };
}

/**
 * Parse extern variable CML to extract dataType, active flag, and annotations.
 * @param {string} cml - e.g. '@(active=true) extern string ChannelName;'
 * @returns {{ dataType: string, active: boolean, annotations: Object }}
 */
export function parseExternVarCml(cml) {
  if (!cml) return { dataType: "string", active: true, annotations: {} };
  let active = true;
  const annotations = {};
  const annMatch = cml.match(/^@\(([^)]*)\)/);
  if (annMatch) {
    for (const part of annMatch[1].split(",")) {
      const kv = part.trim().match(/^(\w+)\s*=\s*(.+)$/);
      if (kv) {
        if (kv[1] === "active") active = kv[2].trim() === "true";
        else annotations[kv[1]] = kv[2].trim().replace(/^"|"$/g, "");
      }
    }
  }
  // extern <type> <name>;
  const declMatch = cml
    .replace(/^@\([^)]*\)\s*/s, "")
    .match(/^extern\s+(\S+)\s+\S+\s*;?$/);
  const dataType = declMatch ? declMatch[1] : "string";
  return { dataType, active, annotations };
}

/**
 * Check if a CML snippet is enabled by reading its @(active=...) annotation.
 * @param {string} cmlText
 * @returns {boolean}
 */
export function isSnippetEnabled(cmlText) {
  if (!cmlText) return true;
  const match = cmlText.match(/^@\(([^)]+)\)/);
  if (!match) return true;
  for (const part of match[1].split(",")) {
    const kv = part.trim().match(/^(\w+)\s*=\s*(.+)$/);
    if (kv && kv[1] === "active") return kv[2].trim() === "true";
  }
  return true;
}

/**
 * Convert US date (MM/DD/YYYY) to ISO format (YYYY-MM-DD).
 */
export function convertToISODate(dateStr) {
  if (!dateStr) return "";
  const parts = dateStr.split("/");
  if (parts.length === 3) {
    const [month, day, year] = parts;
    return `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
  }
  return dateStr;
}

/**
 * Convert ISO date (YYYY-MM-DD) to US format (MM/DD/YYYY).
 */
export function convertToUSDate(isoDate) {
  if (!isoDate) return "";
  const parts = isoDate.split("-");
  if (parts.length === 3) {
    const [year, month, day] = parts;
    return `${month}/${day}/${year}`;
  }
  return isoDate;
}

/**
 * Escape special regex characters in a string.
 */
export function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Regex to detect aggregate/proxy function expressions in variable defaults. */
export const EXPRESSION_PATTERN =
  /^(parent|sum|min|max|cardinality)\s*\(|^this\./;

/** Returns true if the value is an expression (aggregate function or this.property). */
export function isExpressionValue(val) {
  return val && EXPRESSION_PATTERN.test(val.trim());
}
