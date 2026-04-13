/**
 * CML Generator — converts a visual state object back into CML text.
 * Inverse of cmlParser.js.
 */

/**
 * Build the full LHS string including cross-product path.
 */
function buildLhs(condition) {
  if (condition.lhsPath && condition.lhs) {
    return `${condition.lhsPath}.${condition.lhs}`;
  }
  if (condition.lhsPath) {
    return condition.lhsPath;
  }
  return condition.lhs;
}

/**
 * Format a single condition as CML text.
 */
function formatCondition(condition) {
  const lhs = buildLhs(condition);
  if (!condition.operator) {
    return lhs;
  }
  if (condition.operator === "in") {
    return `${lhs} in ${condition.rhs}`;
  }
  return `${lhs} ${condition.operator} ${condition.rhs}`;
}

/**
 * Map visual logical operators (and/or) to CML symbolic operators (&&/||)
 * for use inside parenthesized forms (constraint(), require(), exclude()).
 */
function toCmlLogicalOp(logicalOperator) {
  if (logicalOperator === "or") return "||";
  return "&&";
}

/**
 * Join conditions with symbolic logical operators (&&/||) for parenthesized CML forms.
 */
function joinConditionsParen(conditions, logicalOperator) {
  if (!conditions || conditions.length === 0) return "";
  return conditions
    .map(formatCondition)
    .join(` ${toCmlLogicalOp(logicalOperator)} `);
}

/**
 * Build the WHEN condition expression for non-constraint types.
 * Uses groupingLogic + expressions when available (supports mixed AND/OR),
 * falls back to joinConditionsParen with a single logical operator.
 */
function buildWhenConditionExpr(state) {
  const grouping = (state.groupingLogic || "").trim();
  if (grouping && state.expressions && state.expressions.length > 0) {
    const built = buildFromGroupingLogic(grouping, state.expressions);
    if (built) return built;
  }
  if (state.whenConditions && state.whenConditions.length > 0) {
    return joinConditionsParen(
      state.whenConditions,
      state.whenLogicalOperator || "and"
    );
  }
  return "";
}

/**
 * Generate CML text from a visual state object.
 * @param {object} visualState - the parsed structure from cmlParser
 * @returns {string} CML text
 */
export function generateCml(visualState) {
  if (!visualState) return "";

  switch (visualState.type) {
    case "constraint":
      return generateConstraintCml(visualState);
    case "constraint-arrow":
      return generateArrowConstraintCml(visualState);
    case "require":
      return generateRequireCml(visualState);
    case "exclude":
      return generateExcludeCml(visualState);
    case "message":
      return generateMessageCml(visualState);
    case "setdefault":
      return generateSetDefaultCml(visualState);
    case "rule":
    case "recommend":
      return generateRuleCml(visualState);
    case "preference":
      return generatePreferenceCml(visualState);
    case "table":
      return generateTableCml(visualState);
    default:
      return visualState.raw || "";
  }
}

/**
 * Generate a constraint CML statement.
 * Supports both new expressions model and legacy conditions model.
 */
function generateConstraintCml(state) {
  // New format: expressions + groupingLogic
  if (state.expressions && state.expressions.length > 0) {
    const hasContent = state.expressions.some(
      (e) => expressionRowHasLhsContent(e) || e.operator
    );
    if (hasContent) {
      return generateConstraintFromExpressions(state);
    }
  }

  // Legacy format: conditions + whenConditions
  const conditions = state.conditions || [];
  const whenConditions = state.whenConditions || [];

  if (whenConditions.length > 0) {
    const lhsExpr = joinConditionsParen(
      whenConditions,
      state.whenLogicalOperator || "and"
    );
    const rhsExpr = joinConditionsParen(
      conditions,
      state.logicalOperator || "and"
    );
    return `constraint(${lhsExpr} -> ${rhsExpr});`;
  }

  const mainExpr = joinConditionsParen(
    conditions,
    state.logicalOperator || "and"
  );
  if (!mainExpr) return "";

  return `constraint(${mainExpr});`;
}

/**
 * Format LHS from visual lhsElement (attr path, literal value, or raw formula).
 */
function formatLhsFromElement(el) {
  if (!el) return "";
  const mode = el.lhsMode || "attr";
  if (mode === "formula") {
    return String(el.lhsFormula || "").trim();
  }
  if (mode === "value") {
    const lit =
      el.lhsLiteral !== undefined && el.lhsLiteral !== null
        ? String(el.lhsLiteral)
        : String(el.lhs || "");
    return _formatRhsValue(lit, el.lhsValueDataType || "string");
  }
  if (el.lhsPath && el.lhs) {
    return `${el.lhsPath}.${el.lhs}`;
  }
  if (el.lhsPath) {
    return el.lhsPath;
  }
  return el.lhs || "";
}

/**
 * Format a single expression element as CML text.
 * LHS: attr (dropdown), value (literal), or formula (raw CML).
 * RHS: value (quoted literals), attr reference, or formula (raw).
 */
function formatExpression(expr) {
  if (!expr) return "";
  const el = expr.lhsElement || {};
  const lhs = formatLhsFromElement(el);
  if (!lhs) return "";

  if (!expr.operator) return lhs;

  const rhsEl = expr.rhsElement || {};

  // Attribute reference on RHS — emit the path without quoting
  if (rhsEl.isAttrRef) {
    const attrName = rhsEl.attrName || "";
    if (!attrName) return lhs; // Incomplete selection, omit RHS
    const rhs = rhsEl.attrPath ? `${rhsEl.attrPath}.${attrName}` : attrName;
    if (expr.operator === "in") return `${lhs} in ${rhs}`;
    return `${lhs} ${expr.operator} ${rhs}`;
  }

  const rhs = rhsEl.value || "";
  if (rhsEl.isFormula) {
    if (expr.operator === "in") return `${lhs} in ${rhs}`;
    return `${lhs} ${expr.operator} ${rhs}`;
  }
  if (expr.operator === "in") {
    return `${lhs} in ${rhs}`;
  }
  return `${lhs} ${expr.operator} ${_formatRhsValue(rhs, el.dataType)}`;
}

function expressionRowHasLhsContent(e) {
  const el = e?.lhsElement || {};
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
  return !!(
    (el.lhs && String(el.lhs).trim()) ||
    (el.lhsPath && String(el.lhsPath).trim())
  );
}

/**
 * Quote RHS free-text values for string attributes.
 * Leaves already-quoted strings, numbers, booleans, and CML path references unmodified.
 */
function _formatRhsValue(rhs, dataType) {
  if (!rhs) return rhs;
  // Already quoted
  if (rhs.startsWith('"') && rhs.endsWith('"')) return rhs;
  // Number literal
  if (!isNaN(rhs) && rhs.trim() !== "") return rhs;
  // Boolean literal
  if (rhs === "true" || rhs === "false" || rhs === "null") return rhs;
  // CML path reference: contains [ or . (e.g. mouse[Mouse] or mouse[Mouse].attr)
  if (rhs.includes("[") || rhs.includes(".")) return rhs;
  // String type — wrap in quotes
  if (dataType && dataType.toLowerCase().startsWith("string"))
    return `"${rhs}"`;
  return rhs;
}

/**
 * Generate constraint CML from the new expressions + groupingLogic model.
 */
function generateConstraintFromExpressions(state) {
  const expressions = state.expressions || [];
  const grouping = (state.groupingLogic || "").trim();

  if (expressions.length === 1 && !grouping) {
    const expr = formatExpression(expressions[0]);
    if (!expr) return "";
    return `constraint(${expr});`;
  }

  if (!grouping) {
    // Multiple expressions, no grouping — join with &&
    const parts = expressions.map(formatExpression).filter(Boolean);
    if (parts.length === 0) return "";
    return `constraint(${parts.join(" && ")});`;
  }

  // Build from groupingLogic template
  const built = buildFromGroupingLogic(grouping, expressions);
  if (!built) return "";
  return `constraint(${built});`;
}

/**
 * Replace numbered tokens in grouping logic with formatted expressions.
 * "1 -> 2" with [exprA, exprB] → "formattedA -> formattedB"
 * "(1 AND 2) -> 3" → "(formattedA && formattedB) -> formattedC"
 */
function buildFromGroupingLogic(groupingText, expressions) {
  // Tokenize: numbers, AND, OR, ->, (, ), whitespace
  const tokens = groupingText.match(/\d+|AND|OR|->|\(|\)|\s+/gi);
  if (!tokens) return null;

  const output = [];
  for (const token of tokens) {
    if (/^\d+$/.test(token)) {
      const idx = parseInt(token, 10) - 1;
      if (idx >= 0 && idx < expressions.length) {
        output.push(formatExpression(expressions[idx]));
      } else {
        output.push(token);
      }
    } else if (/^AND$/i.test(token)) {
      output.push("&&");
    } else if (/^OR$/i.test(token)) {
      output.push("||");
    } else {
      output.push(token);
    }
  }
  return output.join("");
}

/**
 * Format an arrow side: path + optional conditions joined by &&.
 * Supports flat mode (no group prefix).
 */
function formatArrowSide(ref) {
  // Build path: groupRef.relation[Type] (PCG) or relation[Type] (flat)
  const basePath = ref.groupRef
    ? `${ref.groupRef}.${ref.relation}[${ref.typeName}]`
    : `${ref.relation}[${ref.typeName}]`;

  if (ref.conditions && ref.conditions.length > 0) {
    return ref.conditions
      .map((c) => `${basePath}.${c.lhs}${c.operator}${c.rhs}`)
      .join(" && ");
  }
  if (ref.attribute) {
    return `${basePath}.${ref.attribute}`;
  }
  return basePath;
}

/**
 * Generate an arrow constraint CML statement.
 */
function generateArrowConstraintCml(state) {
  const lhs = state.lhsRef;
  const rhs = state.rhsRef;
  if (!lhs || !rhs) return state.raw || "";

  return `constraint(${formatArrowSide(lhs)} -> ${formatArrowSide(rhs)});`;
}

/**
 * Generate a require CML statement.
 * Supports flat mode (no group prefix).
 */
function generateRequireCml(state) {
  const target = state.requireTarget;
  if (!target) return "";

  // Build path: groupRef.relation[Type] (PCG) or relation[Type] (flat)
  const basePath = target.groupRef
    ? `${target.groupRef}.${target.relation}[${target.typeName}]`
    : `${target.relation}[${target.typeName}]`;

  const targetStr =
    target.operator && target.value
      ? `${basePath} ${target.operator} ${target.value}`
      : basePath;

  const condExpr = buildWhenConditionExpr(state);
  if (condExpr) {
    return `require(${condExpr}, ${targetStr});`;
  }

  return `require(${targetStr});`;
}

/**
 * Generate an exclude CML statement.
 * Supports flat mode (no group prefix).
 */
function generateExcludeCml(state) {
  const target = state.excludeTarget;
  if (!target) return "";

  // Build path: groupRef.relation[Type] (PCG) or relation[Type] (flat)
  const targetStr = target.groupRef
    ? `${target.groupRef}.${target.relation}[${target.typeName}]`
    : `${target.relation}[${target.typeName}]`;

  let inner;
  const condExpr = buildWhenConditionExpr(state);
  if (condExpr) {
    inner = `${condExpr}, ${targetStr}`;
  } else {
    inner = targetStr;
  }

  let cml = `exclude(${inner})`;
  if (state.explanation) {
    cml += ` explanation "${state.explanation}"`;
  }
  return cml + ";";
}

/**
 * Generate a message CML statement.
 */
function generateMessageCml(state) {
  const text = state.messageText || "";
  const whenExpr = buildWhenConditionExpr(state);
  if (whenExpr) {
    return `message(${whenExpr}, "${text}");`;
  }
  return `message(true, "${text}");`;
}

/**
 * Generate a setdefault CML statement.
 * Always uses paren form: setdefault(condition, attr = val); or setdefault(attr = val);
 */
function generateSetDefaultCml(state) {
  const attr = state.attribute || "";
  const val = state.defaultValue || "";
  if (!attr) return "";

  const target = `${attr} = ${val}`;

  const condExpr = buildWhenConditionExpr(state);
  if (condExpr) {
    return `setdefault(${condExpr}, ${target});`;
  }

  return `setdefault(${target});`;
}

/**
 * Generate a rule CML statement.
 */
function generateRuleCml(state) {
  // Block form fallback (legacy): rule Name { ... }
  if (state.ruleName && state.innerCml !== undefined) {
    const name = state.ruleName || "Rule";
    const inner = state.innerCml || "";
    if (!inner) return `rule ${name} {\n}`;
    const indented = inner
      .split("\n")
      .map((line) => `    ${line}`)
      .join("\n");
    return `rule ${name} {\n${indented}\n}`;
  }

  const action = state.ruleAction || "HIDE";
  let condExpr = buildWhenConditionExpr(state) || "true";

  // Custom action: arbitrary key-value pairs
  if (state.ruleIsCustom) {
    let cml = `rule(${condExpr}, "${action}"`;
    for (const arg of state.ruleCustomArgs || []) {
      cml += `, "${arg.key}", "${arg.value}"`;
    }
    return cml + ");";
  }

  // Standard actions (HIDE/DISABLE/SHOW/RECOMMEND)
  const messageSuffix = state.ruleMessage
    ? `, "message", "${state.ruleMessage}"`
    : "";

  // Type-only form: rule(cond, "RECOMMEND", "type", "accessory");
  if (state.ruleTargetType === "type") {
    const typeName = state.ruleRelationType || "";
    return `rule(${condExpr}, "${action}", "type", "${typeName}"${messageSuffix});`;
  }

  // Relation form: rule(cond, "HIDE", "relation", "mouse", "type", "Mouse");
  if (state.ruleTargetType === "relation") {
    const rel = state.ruleRelation || "";
    const typeName = state.ruleRelationType || "";
    let cml = `rule(${condExpr}, "${action}", "relation", "${rel}"`;
    if (typeName) cml += `, "type", "${typeName}"`;
    return cml + messageSuffix + ");";
  }

  // Attribute form: rule(cond, "HIDE", "attribute", "AttrName", "value", ["v1","v2"]);
  const attr = state.ruleAttribute || "";
  const values = state.ruleValues || [];
  let cml = `rule(${condExpr}, "${action}", "attribute", "${attr}"`;

  if (values.length > 0) {
    const valList = values.map((v) => `"${v}"`).join(", ");
    cml += `, "value", [${valList}]`;
  }

  return cml + messageSuffix + ");";
}

/**
 * Generate a preference CML statement.
 * Syntax: preference(expr1 -> expr2);
 * Uses expressions + grouping logic (same as constraints).
 */
function generatePreferenceCml(state) {
  // New format: expressions + grouping logic
  if (state.expressions && state.expressions.length > 0) {
    const hasContent = state.expressions.some(
      (e) => expressionRowHasLhsContent(e) || e.operator
    );
    if (hasContent) {
      return generatePreferenceFromExpressions(state);
    }
  }

  // Empty or legacy format
  return "preference();";
}

/**
 * Generate preference CML from expressions + groupingLogic model.
 * Follows same pattern as generateConstraintFromExpressions.
 */
function generatePreferenceFromExpressions(state) {
  const expressions = state.expressions || [];
  const grouping = (state.groupingLogic || "").trim();

  if (expressions.length === 1 && !grouping) {
    const expr = formatExpression(expressions[0]);
    if (!expr) return "preference();";
    return `preference(${expr});`;
  }

  if (!grouping) {
    // Multiple expressions, no grouping — join with &&
    const parts = expressions.map(formatExpression).filter(Boolean);
    if (parts.length === 0) return "preference();";
    return `preference(${parts.join(" && ")});`;
  }

  // Build from groupingLogic template
  const built = buildFromGroupingLogic(grouping, expressions);
  if (!built) return "preference();";
  return `preference(${built});`;
}

/**
 * Generate a table constraint CML statement.
 * Syntax: constraint(\n    table(col1, col2,\n        {v1, v2},\n        {v3, v4}\n    )\n);
 */
function generateTableCml(state) {
  const variant = state.tableVariant || "table";
  const columns = state.columns || [];
  const rows = state.rows || [];

  const colStrs = columns
    .map((c) => {
      if (!c.name) return "";
      return c.path ? `${c.path}.${c.name}` : c.name;
    })
    .filter(Boolean);

  if (colStrs.length < 2) return `constraint(\n    ${variant}()\n);`;

  const rowStrs = rows.map((r) => `{${r.join(", ")}}`);

  let tableInner;
  if (rowStrs.length > 0) {
    tableInner = `${variant}(${colStrs.join(", ")},\n        ${rowStrs.join(",\n        ")}\n    )`;
  } else {
    tableInner = `${variant}(${colStrs.join(", ")})`;
  }

  let body;
  if (state.explanation) {
    body = `${tableInner}, "${state.explanation}"`;
  } else {
    body = tableInner;
  }

  if (state.constraintName) {
    return `constraint ${state.constraintName} = ${body};`;
  }
  return `constraint(\n    ${body}\n);`;
}
