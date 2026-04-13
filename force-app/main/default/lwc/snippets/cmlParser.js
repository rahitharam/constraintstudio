import { EMPTY_STUB_PATTERN } from "c/cmlConstants";

/**
 * CML Parser — converts CML text into a structured visual state object.
 *
 * Supported patterns:
 *   constraint Color == "Red";
 *   constraint Color in ["Red", "Blue"];
 *   constraint Color == "Red" when Size > 10;
 *   constraint accessoriesgroup.mouse[Mouse].Color == "Red";
 *   constraint(laptopgroup.laptop[Laptop] -> accessoriesgroup.mouse[Mouse]);
 *   constraint(laptopgroup.laptop[Laptop].Display_Size=="27 Inch" -> accessoriesgroup.printerbundle[PrinterBundle]);
 *   require(accessoriesgroup.mouse[Mouse] == 1);
 *   require(Color == "Red", accessoriesgroup.mouse[Mouse] == 1);
 *   exclude(Color == "Red", accessoriesgroup.mouse[Mouse]);
 *   message "Text" when Color == "Red";
 *   constraint();  /  require();  /  exclude();  /  message();
 */

// Legacy constant kept for reference; parseConditionExpr now uses inline patterns
// that handle both spaced and unspaced operator formats.

/**
 * Parse an LHS expression that may include a cross-product path.
 * Examples:
 *   "Color"                                          → { lhs: "Color", lhsPath: null }
 *   "accessoriesgroup.mouse[Mouse].Color"            → { lhs: "Color", lhsPath: "accessoriesgroup.mouse[Mouse]" }
 */
function parseLhsPath(raw) {
  const dotBracket = raw.lastIndexOf("].");
  if (dotBracket !== -1) {
    return {
      lhs: raw.substring(dotBracket + 2),
      lhsPath: raw.substring(0, dotBracket + 1)
    };
  }
  return { lhs: raw, lhsPath: null };
}

/**
 * Parse a single condition expression like:  Color == "Red"  or  Size > 10
 * Handles both spaced (Color == "Red") and unspaced (Color=="Red") operators.
 * Returns { lhs, operator, rhs, lhsPath } or null on failure.
 */
function parseConditionExpr(text) {
  const trimmed = text.trim();
  if (!trimmed) return null;

  // Match LHS (optional space) operator (optional space) RHS
  // LHS may contain dots, brackets, alphanumerics (cross-product paths)
  // Operator order matters: longer operators before shorter (<=  before <, >= before >)
  const pattern =
    /^([a-zA-Z_][a-zA-Z0-9_.[\]]*)\s*(==|!=|<>|<=|>=|<|>)\s*(.+)$/;
  const match = trimmed.match(pattern);
  if (match) {
    const fullLhs = match[1];
    const operator = match[2];
    const rhsCleaned = match[3].replace(/;$/, "").trim();
    const { lhs, lhsPath } = parseLhsPath(fullLhs);
    return { lhs, operator, rhs: rhsCleaned, lhsPath };
  }

  // Try 'in' operator (requires at least one space around it)
  const inPattern = /^([a-zA-Z_][a-zA-Z0-9_.[\]]*)\s+in\s+(.+)$/;
  const inMatch = trimmed.match(inPattern);
  if (inMatch) {
    const fullLhs = inMatch[1];
    const rhsCleaned = inMatch[2].replace(/;$/, "").trim();
    const { lhs, lhsPath } = parseLhsPath(fullLhs);
    return { lhs, operator: "in", rhs: rhsCleaned, lhsPath };
  }

  return null;
}

/**
 * Split conditions by logical operator (and/or/&&/||), respecting brackets.
 * Returns { parts: string[], logicalOperator: 'and'|'or' }
 */
function splitByLogical(text) {
  const trimmed = text.trim();

  // Try symbolic operators first (&&, ||) then word operators (and, or)
  const operators = [
    { pattern: /\s*&&\s*/, normalized: "and" },
    { pattern: /\s*\|\|\s*/, normalized: "or" },
    { pattern: /\s+and\s+/i, normalized: "and" },
    { pattern: /\s+or\s+/i, normalized: "or" }
  ];

  for (const { pattern, normalized } of operators) {
    const parts = smartSplit(trimmed, pattern);
    if (parts.length > 1) {
      return { parts, logicalOperator: normalized };
    }
  }

  return { parts: [trimmed], logicalOperator: "and" };
}

/**
 * Split text by ALL logical operators (&&/|| and/or), preserving the operator
 * between each part. Returns { parts: string[], operators: string[] } where
 * operators[i] is the operator between parts[i] and parts[i+1].
 * Used for mixed AND/OR grouping logic reconstruction.
 */
function splitByMixedLogical(text) {
  const trimmed = text.trim();
  const parts = [];
  const operators = [];
  let depth = 0;
  let inQuote = false;
  let current = "";

  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (ch === '"' && (i === 0 || trimmed[i - 1] !== "\\")) {
      inQuote = !inQuote;
      current += ch;
      continue;
    }
    if (inQuote) {
      current += ch;
      continue;
    }
    if (ch === "[" || ch === "(") depth++;
    else if (ch === "]" || ch === ")") depth--;

    if (depth === 0) {
      // Check for && or ||
      if (ch === "&" && trimmed[i + 1] === "&") {
        parts.push(current.trim());
        operators.push("AND");
        current = "";
        i++; // skip second &
        continue;
      }
      if (ch === "|" && trimmed[i + 1] === "|") {
        parts.push(current.trim());
        operators.push("OR");
        current = "";
        i++; // skip second |
        continue;
      }
    }
    current += ch;
  }
  if (current.trim()) parts.push(current.trim());
  return { parts, operators };
}

/**
 * Split text by a separator regex, but only at the top level
 * (not inside brackets [] or parentheses ()).
 */
function smartSplit(text, sepRegex) {
  const results = [];
  let depth = 0;
  let current = "";

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "[" || ch === "(") depth++;
    else if (ch === "]" || ch === ")") depth--;

    if (depth === 0) {
      // Try to match separator at this position
      const remaining = text.substring(i);
      const m = remaining.match(sepRegex);
      if (m && m.index === 0) {
        results.push(current.trim());
        i += m[0].length - 1;
        current = "";
        continue;
      }
    }
    current += ch;
  }
  if (current.trim()) results.push(current.trim());
  return results;
}

/**
 * Parse a "domain in" expression:  LHS in ["val1", "val2"]
 * Returns conditions array with a single entry using 'in' operator.
 */
function parseDomainExpr(text) {
  const match = text.match(/^([a-zA-Z_][a-zA-Z0-9_.[\]]*)\s+in\s+\[([^\]]*)\]/);
  if (!match) return null;

  const fullLhs = match[1];
  const valuesStr = match[2];
  const { lhs, lhsPath } = parseLhsPath(fullLhs);
  return { lhs, operator: "in", rhs: `[${valuesStr}]`, lhsPath };
}

/**
 * Parse a require/exclude target expression like: groupRef.relation[Type] == 1
 * or just a path: groupRef.relation[Type]
 * Supports nested paths: a.b[B].c.d[D] == 1
 * Supports flat mode: relation[Type] (no group prefix)
 */
function parseRequireTarget(text) {
  const trimmed = text.trim().replace(/;$/, "").trim();
  // Pattern: [groupRef.]relation[Type] op value (group prefix optional for flat mode)
  const matchWithOp = trimmed.match(
    /^(?:(.+)\.)?([a-zA-Z_][a-zA-Z0-9_]*)\[([^\]]+)\]\s*(==|!=|<>|<=|>=|<|>)\s*(.+)$/
  );
  if (matchWithOp) {
    return {
      groupRef: matchWithOp[1] || "", // Empty string if no group (flat mode)
      relation: matchWithOp[2],
      typeName: matchWithOp[3],
      operator: matchWithOp[4],
      value: matchWithOp[5].trim()
    };
  }
  // Pattern: [groupRef.]relation[Type] (no operator — used by exclude, flat mode)
  const matchPath = trimmed.match(
    /^(?:(.+)\.)?([a-zA-Z_][a-zA-Z0-9_]*)\[([^\]]+)\]$/
  );
  if (matchPath) {
    return {
      groupRef: matchPath[1] || "", // Empty string if no group (flat mode)
      relation: matchPath[2],
      typeName: matchPath[3],
      operator: "",
      value: ""
    };
  }
  return null;
}

/**
 * Main parser entry point.
 * @param {string} cmlText - raw CML string
 * @returns {object} visual state object
 */
export function parseCml(cmlText) {
  if (!cmlText || !cmlText.trim()) {
    return { type: "unparseable", raw: cmlText || "" };
  }

  const text = cmlText.trim();

  // Handle empty stub patterns
  const emptyStubMatch = text.match(EMPTY_STUB_PATTERN);
  if (emptyStubMatch) {
    return _makeEmptyStub(emptyStubMatch[1], text);
  }

  let result;

  // Try table constraint: constraint(table(...)) or constraint(untable(...)) or constraint name = table(...)
  const isTableConstraint =
    /^constraint\s*[\w\s=]*\(\s*(?:un)?table\s*\(/.test(text) ||
    /^constraint\s+\w+\s*=\s*(?:un)?table\s*\(/.test(text);
  if (isTableConstraint) {
    result = parseTableConstraint(text);
  }
  // Try constraint with parentheses: constraint(LHS -> RHS); or constraint(expr);
  else if (text.match(/^constraint\s*\(/)) {
    const constraintParenMatch = text.match(/^constraint\s*\((.+)\)\s*;?\s*$/s);
    if (constraintParenMatch) {
      result = parseConstraintParen(text, constraintParenMatch[1].trim());
    }
  }
  // Try constraint pattern: constraint LHS op RHS;
  else if (text.startsWith("constraint ")) {
    result = parseConstraint(text);
  }
  // Try require pattern
  else if (text.startsWith("require(") || text.startsWith("require (")) {
    result = parseRequire(text);
  }
  // Try exclude pattern
  else if (text.startsWith("exclude(") || text.startsWith("exclude (")) {
    result = parseExclude(text);
  }
  // Try message pattern
  else if (text.startsWith("message ") || text.startsWith("message(")) {
    result = parseMessage(text);
  }
  // Try setdefault pattern
  else if (text.startsWith("setdefault ") || text.startsWith("setdefault(")) {
    result = parseSetDefault(text);
  }
  // Try rule pattern
  else if (text.startsWith("rule ") || text.startsWith("rule(")) {
    result = parseRule(text);
  }
  // Try preference pattern
  else if (text.startsWith("preference ") || text.startsWith("preference(")) {
    result = parsePreference(text);
  } else {
    return { type: "unparseable", raw: text };
  }

  // Post-process: ensure all parsed results have expressions + groupingLogic
  if (
    result &&
    result.type !== "unparseable" &&
    result.type !== "table" &&
    !result.expressions
  ) {
    const t = result.type;
    if (t === "constraint" || t === "constraint-arrow") {
      // constraint types: _addExpressionsModel already called during parsing
    } else {
      // Non-constraint types: expressions = whenConditions
      _addWhenExpressionsModel(result);
    }
  }

  return result;
}

/**
 * Parse a table constraint: constraint(table(...)) or constraint(untable(...))
 * Also handles named form: constraint myName = table(...)
 */
function parseTableConstraint(text) {
  const raw = text;

  // Detect named form: constraint name = table(...);  or  constraint name = (table(...));
  let constraintName = "";
  let body = text;

  const namedMatch = text.match(/^constraint\s+(\w+)\s*=\s*/);
  if (namedMatch) {
    constraintName = namedMatch[1];
    body = text.substring(namedMatch[0].length).replace(/;$/, "").trim();
    // Strip optional outer parens: (table(...))
    if (body.startsWith("(") && body.endsWith(")")) {
      body = body.substring(1, body.length - 1).trim();
    }
  } else {
    // Standard: constraint(\n    table(...)\n);  or  constraint(table(...), "explanation");
    const parenMatch = text.match(
      /^constraint\s*\(\s*([\s\S]+?)\s*\)\s*;?\s*$/
    );
    if (parenMatch) {
      body = parenMatch[1].trim();
    }
  }

  // Determine variant: table or untable
  let tableVariant = "table";
  let tableBody;
  if (body.startsWith("untable(") || body.startsWith("untable (")) {
    tableVariant = "untable";
    // Extract content inside untable(...)
    tableBody = _extractBalancedParenContent(body, body.indexOf("("));
  } else if (body.startsWith("table(") || body.startsWith("table (")) {
    tableVariant = "table";
    tableBody = _extractBalancedParenContent(body, body.indexOf("("));
  } else {
    return { type: "unparseable", raw };
  }

  if (tableBody === null) {
    return { type: "unparseable", raw };
  }

  // Check for explanation text after the table(...) close
  let explanation = "";
  const afterTable = body
    .substring(body.indexOf("(") + tableBody.length + 2)
    .trim(); // +2 for ()
  // After table(...), might have: , "explanation"
  const explMatch = afterTable.match(/^,\s*"([^"]*)"$/);
  if (explMatch) {
    explanation = explMatch[1];
  }

  // Parse tableBody: columns then rows
  // Columns are comma-separated identifiers/paths before the first {
  // Rows are {value, value, ...} blocks
  const firstBrace = tableBody.indexOf("{");
  let columnsPart, rowsPart;
  if (firstBrace === -1) {
    // No rows — just columns (or a table definition name)
    columnsPart = tableBody.trim();
    rowsPart = "";
  } else {
    columnsPart = tableBody.substring(0, firstBrace).trim();
    // Remove trailing comma from columns part
    columnsPart = columnsPart.replace(/,\s*$/, "").trim();
    rowsPart = tableBody.substring(firstBrace).trim();
  }

  // Parse columns
  const columns = columnsPart
    .split(",")
    .map((c) => {
      c = c.trim();
      if (!c) return null;
      // Check for port attribute: portName.attrName
      const dotIdx = c.lastIndexOf(".");
      if (dotIdx !== -1) {
        return { name: c.substring(dotIdx + 1), path: c.substring(0, dotIdx) };
      }
      return { name: c, path: null };
    })
    .filter(Boolean);

  // Parse rows: scan for balanced {...} blocks
  const rows = [];
  if (rowsPart) {
    let i = 0;
    while (i < rowsPart.length) {
      if (rowsPart[i] === "{") {
        const closeIdx = rowsPart.indexOf("}", i);
        if (closeIdx === -1) break;
        const rowContent = rowsPart.substring(i + 1, closeIdx).trim();
        // Split cells by comma, respecting quoted strings and ranges [..]
        const cells = _splitTableRow(rowContent);
        rows.push(cells);
        i = closeIdx + 1;
      } else {
        i++;
      }
    }
  }

  return {
    type: "table",
    tableVariant,
    columns,
    rows,
    explanation,
    constraintName,
    raw
  };
}

/**
 * Extract content inside balanced parentheses starting at the given index.
 * Returns the content between ( and ) or null if unbalanced.
 */
function _extractBalancedParenContent(text, openIdx) {
  if (openIdx < 0 || text[openIdx] !== "(") return null;
  let depth = 0;
  for (let i = openIdx; i < text.length; i++) {
    if (text[i] === "(") depth++;
    else if (text[i] === ")") {
      depth--;
      if (depth === 0) {
        return text.substring(openIdx + 1, i);
      }
    }
  }
  return null;
}

/**
 * Split a table row's cell values by comma, respecting quoted strings and ranges [..].
 */
function _splitTableRow(rowContent) {
  const cells = [];
  let current = "";
  let inQuote = false;
  let bracketDepth = 0;

  for (let i = 0; i < rowContent.length; i++) {
    const ch = rowContent[i];
    if (ch === '"' && (i === 0 || rowContent[i - 1] !== "\\")) {
      inQuote = !inQuote;
      current += ch;
    } else if (!inQuote && ch === "[") {
      bracketDepth++;
      current += ch;
    } else if (!inQuote && ch === "]") {
      bracketDepth--;
      current += ch;
    } else if (!inQuote && bracketDepth === 0 && ch === ",") {
      cells.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  if (current.trim()) {
    cells.push(current.trim());
  }
  return cells;
}

/**
 * Create an empty stub visual state for a given keyword.
 */
function _makeEmptyStub(keyword, raw) {
  const emptyExpr = [
    {
      lhsElement: { lhs: "", lhsPath: null, dataType: "", domain: [] },
      operator: "",
      rhsElement: { value: "" }
    }
  ];
  if (keyword === "require") {
    return {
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
      expressions: emptyExpr,
      groupingLogic: "",
      raw
    };
  }
  if (keyword === "exclude") {
    return {
      type: "exclude",
      excludeTarget: { groupRef: "", relation: "", typeName: "" },
      explanation: "",
      whenConditions: [],
      whenLogicalOperator: "and",
      expressions: emptyExpr,
      groupingLogic: "",
      raw
    };
  }
  if (keyword === "message") {
    return {
      type: "message",
      messageText: "",
      whenConditions: [],
      whenLogicalOperator: "and",
      expressions: emptyExpr,
      groupingLogic: "",
      raw
    };
  }
  if (keyword === "setdefault") {
    return {
      type: "setdefault",
      attribute: "",
      defaultValue: "",
      whenConditions: [],
      whenLogicalOperator: "and",
      expressions: emptyExpr,
      groupingLogic: "",
      raw
    };
  }
  if (keyword === "rule") {
    return {
      type: "rule",
      ruleAction: "HIDE",
      ruleTargetType: "attribute",
      ruleAttribute: "",
      ruleValues: [],
      ruleRelation: "",
      ruleRelationType: "",
      whenConditions: [],
      whenLogicalOperator: "and",
      expressions: emptyExpr,
      groupingLogic: "",
      raw
    };
  }
  if (keyword === "preference") {
    const prefEmptyExpr = [
      {
        lhsElement: { lhs: "", lhsPath: null, dataType: "", domain: [] },
        operator: "",
        rhsElement: { value: "" }
      }
    ];
    return {
      type: "preference",
      keyword: "preference",
      preferenceData: { preferred: "", over: "" },
      expressions: prefEmptyExpr,
      groupingLogic: "",
      raw
    };
  }
  // constraint
  return {
    type: "constraint",
    conditions: [{ lhs: "", operator: "", rhs: "", lhsPath: null }],
    logicalOperator: "and",
    whenConditions: [],
    whenLogicalOperator: "and",
    expressions: emptyExpr,
    groupingLogic: "",
    raw
  };
}

/**
 * Parse a constraint statement.
 */
function parseConstraint(text) {
  // Remove "constraint " prefix and trailing ";"
  let body = text.substring("constraint ".length).trim();
  body = body.replace(/;$/, "").trim();

  // Check for "when" clause (conditional constraint)
  let mainPart = body;
  let whenPart = null;
  const whenIdx = findTopLevelWhen(body);
  if (whenIdx !== -1) {
    mainPart = body.substring(0, whenIdx).trim();
    whenPart = body.substring(whenIdx + 5).trim(); // skip " when "
  }

  // Parse main conditions
  const conditions = parseConditionList(mainPart);
  if (!conditions) {
    return { type: "unparseable", raw: text };
  }

  // Parse when conditions
  let whenConditions = [];
  let whenLogicalOperator = "and";
  if (whenPart) {
    const whenResult = parseConditionList(whenPart);
    if (!whenResult) {
      return { type: "unparseable", raw: text };
    }
    whenConditions = whenResult.conditions;
    whenLogicalOperator = whenResult.logicalOperator;
  }

  const result = {
    type: "constraint",
    conditions: conditions.conditions,
    logicalOperator: conditions.logicalOperator,
    whenConditions,
    whenLogicalOperator,
    raw: text
  };

  // Also produce expressions + groupingLogic for new visual card
  _addExpressionsModel(result);
  return result;
}

/**
 * Find the index of " when " at the top level (not inside brackets).
 */
function findTopLevelWhen(text) {
  let depth = 0;
  for (let i = 0; i < text.length - 5; i++) {
    const ch = text[i];
    if (ch === "[" || ch === "(") depth++;
    else if (ch === "]" || ch === ")") depth--;
    if (depth === 0 && text.substring(i, i + 6).toLowerCase() === " when ") {
      return i;
    }
  }
  return -1;
}

/**
 * Parse a comma-separated or and/or-separated list of conditions.
 * Returns { conditions: [...], logicalOperator: 'and'|'or' } or null.
 */
function parseConditionList(text) {
  // First try domain expression (in [...])
  const domainCond = parseDomainExpr(text);
  if (domainCond) {
    return { conditions: [domainCond], logicalOperator: "and" };
  }

  // Split by logical operators (single-operator fast path)
  const { parts, logicalOperator } = splitByLogical(text);
  const conditions = _parseConditionParts(parts);
  if (conditions) {
    return { conditions, logicalOperator };
  }

  // Fallback: mixed operators (e.g. "a && b || c") — split by all operators
  const mixed = splitByMixedLogical(text);
  if (mixed.parts.length > 1) {
    const mixedConds = _parseConditionParts(mixed.parts);
    if (mixedConds) {
      // Use first operator as the "primary" — _addWhenExpressionsModel will
      // reconstruct proper mixed grouping from _rawConditionText anyway
      const primaryOp = mixed.operators[0] === "OR" ? "or" : "and";
      return { conditions: mixedConds, logicalOperator: primaryOp };
    }
  }

  return null;
}

function _parseConditionParts(parts) {
  const conditions = [];
  for (const part of parts) {
    const dc = parseDomainExpr(part);
    if (dc) {
      conditions.push(dc);
      continue;
    }
    const cond = parseConditionExpr(part);
    if (cond) {
      conditions.push(cond);
      continue;
    }
    const productPath = parseProductPath(part);
    if (productPath) {
      const fullPath = productPath.groupRef
        ? `${productPath.groupRef}.${productPath.relation}[${productPath.typeName}]`
        : `${productPath.relation}[${productPath.typeName}]`;
      conditions.push({ lhs: "", operator: "", rhs: "", lhsPath: fullPath });
      continue;
    }
    return null;
  }
  return conditions.length > 0 ? conditions : null;
}

/**
 * Parse a product path reference like: groupRef.relation[Type]
 * Supports nested paths: a.b[B].c.d[D]
 * Supports flat mode: relation[Type] (no group prefix)
 * Returns { groupRef, relation, typeName } or null.
 */
function parseProductPath(text) {
  const trimmed = text.trim();
  // Pattern: [groupRef.]relation[Type] (group prefix optional for flat mode)
  const match = trimmed.match(
    /^(?:(.+)\.)?([a-zA-Z_][a-zA-Z0-9_]*)\[([^\]]+)\]$/
  );
  if (match) {
    return {
      groupRef: match[1] || "", // Empty string if no group (flat mode)
      relation: match[2],
      typeName: match[3]
    };
  }
  return null;
}

/**
 * Parse a single arrow expression (no &&) — either a plain path or path.Attr op value.
 * Returns { groupRef, relation, typeName, conditions? } or null.
 */
function parseArrowSingle(text) {
  const trimmed = text.trim();

  // First try plain path (no operator)
  const plainPath = parseProductPath(trimmed);
  if (plainPath) {
    plainPath.conditions = [];
    return plainPath;
  }

  // Try path with condition: groupRef.relation[Type].Attr op value
  const bracketDotIdx = trimmed.lastIndexOf("].");
  if (bracketDotIdx === -1) return null;

  const pathPart = trimmed.substring(0, bracketDotIdx + 1);
  const exprPart = trimmed.substring(bracketDotIdx + 2);

  const pathRef = parseProductPath(pathPart);
  if (!pathRef) return null;

  const condMatch = exprPart.match(
    /^([a-zA-Z_][a-zA-Z0-9_]*)\s*(==|!=|<>|<=|>=|<|>|in)\s*(.+)$/
  );
  if (condMatch) {
    pathRef.conditions = [
      {
        lhs: condMatch[1],
        operator: condMatch[2],
        rhs: condMatch[3].trim()
      }
    ];
  } else {
    pathRef.conditions = [];
    pathRef.attribute = exprPart;
  }

  return pathRef;
}

/**
 * Parse an arrow side — supports && / || for multiple conditions on the same product.
 *
 * Plain path:      accessoriesgroup.printerbundle[PrinterBundle]
 * Single cond:     laptopgroup.laptop[Laptop].Display_Size=="27 Inch"
 * Multi cond:      laptopgroup.laptop[Laptop].Display_Size=="27 Inch" && laptopgroup.laptop[Laptop].Memory=="RAM 8GB"
 *
 * Returns { groupRef, relation, typeName, conditions: [...] } or null.
 */
function parseArrowSide(text) {
  const trimmed = text.trim();

  // Check for && or || (multiple conditions on same product)
  let splitRegex = null;
  if (trimmed.includes("&&")) {
    splitRegex = /\s*&&\s*/;
  } else if (trimmed.includes("||")) {
    splitRegex = /\s*\|\|\s*/;
  }

  if (splitRegex) {
    const parts = trimmed.split(splitRegex);
    let baseRef = null;
    const allConditions = [];

    for (const part of parts) {
      const parsed = parseArrowSingle(part.trim());
      if (!parsed) return null;
      if (!baseRef) {
        baseRef = {
          groupRef: parsed.groupRef,
          relation: parsed.relation,
          typeName: parsed.typeName
        };
      }
      if (parsed.conditions) {
        allConditions.push(...parsed.conditions);
      }
    }

    if (baseRef) {
      baseRef.conditions = allConditions;
    }
    return baseRef;
  }

  return parseArrowSingle(trimmed);
}

/**
 * Parse a list of conditions/product-paths from one side of an arrow.
 * Splits by && or ||, parses each part as condition or product-only path.
 * Returns { conditions: [...], logicalOperator: 'and'|'or' } or null.
 */
function parseArrowConditionList(text) {
  const trimmed = text.trim();
  if (!trimmed) return null;

  // Detect logical operator
  let splitRegex, logicalOperator;
  if (trimmed.includes("||")) {
    splitRegex = /\s*\|\|\s*/;
    logicalOperator = "or";
  } else if (trimmed.includes("&&")) {
    splitRegex = /\s*&&\s*/;
    logicalOperator = "and";
  } else {
    splitRegex = null;
    logicalOperator = "and";
  }

  const parts = splitRegex ? trimmed.split(splitRegex) : [trimmed];
  const conditions = [];

  for (const part of parts) {
    const p = part.trim();
    // Try as attribute condition: Attr == "value" or path.Attr == "value"
    const cond = parseConditionExpr(p);
    if (cond) {
      conditions.push(cond);
      continue;
    }
    // Try as product-only path: group.rel[Type] or rel[Type] (flat mode)
    const pp = parseProductPath(p);
    if (pp) {
      // Build path: add dot only if groupRef exists (flat mode has no groupRef)
      const fullPath = pp.groupRef
        ? `${pp.groupRef}.${pp.relation}[${pp.typeName}]`
        : `${pp.relation}[${pp.typeName}]`;
      conditions.push({ lhs: "", operator: "", rhs: "", lhsPath: fullPath });
      continue;
    }
    return null; // unparseable part
  }

  return conditions.length > 0 ? { conditions, logicalOperator } : null;
}

/**
 * Parse a parenthesized constraint: constraint(LHS -> RHS);
 * Arrow constraints express implications: WHEN (LHS) → THEN (RHS).
 *
 * Patterns:
 *   constraint(pathA -> pathB);                                           — product-to-product arrow
 *   constraint(Attr == "val" -> Attr2 == "val2");                         — standalone attribute arrow
 *   constraint(path.Attr == "val" && path2.Attr2 == "val2" -> path3);     — mixed cross-product arrow
 *   constraint(expr, expr, ...);                                          — comma-separated conditions
 */
function parseConstraintParen(originalText, inner) {
  // Check for arrow syntax: LHS -> RHS
  const arrowIdx = inner.indexOf("->");
  if (arrowIdx !== -1) {
    const lhsText = inner.substring(0, arrowIdx).trim();
    const rhsText = inner.substring(arrowIdx + 2).trim();

    // Parse both sides as condition lists (handles plain attrs, product paths, mixed)
    const lhsParsed = parseArrowConditionList(lhsText);
    const rhsParsed = parseArrowConditionList(rhsText);

    if (lhsParsed && rhsParsed) {
      // Check if both sides are single product-only → use constraint-arrow (IMPLIES visual)
      const lhsAllProductOnly = lhsParsed.conditions.every(
        (c) => c.lhsPath && !c.lhs && !c.operator
      );
      const rhsAllProductOnly = rhsParsed.conditions.every(
        (c) => c.lhsPath && !c.lhs && !c.operator
      );
      if (
        lhsParsed.conditions.length === 1 &&
        rhsParsed.conditions.length === 1 &&
        lhsAllProductOnly &&
        rhsAllProductOnly
      ) {
        // Use parseArrowSide for full constraint-arrow type (preserves groupRef/relation/typeName)
        const lhsRef = parseArrowSide(lhsText);
        const rhsRef = parseArrowSide(rhsText);
        if (lhsRef && rhsRef) {
          // Build product-path strings for expressions model
          const lhsPath = lhsParsed.conditions[0].lhsPath;
          const rhsPath = rhsParsed.conditions[0].lhsPath;
          return {
            type: "constraint-arrow",
            lhsRef,
            rhsRef,
            whenConditions: [],
            whenLogicalOperator: "and",
            expressions: [
              {
                lhsElement: {
                  lhs: "",
                  lhsPath: lhsPath,
                  dataType: "integer",
                  domain: []
                },
                operator: "",
                rhsElement: { value: "" }
              },
              {
                lhsElement: {
                  lhs: "",
                  lhsPath: rhsPath,
                  dataType: "integer",
                  domain: []
                },
                operator: "",
                rhsElement: { value: "" }
              }
            ],
            groupingLogic: "1 -> 2",
            raw: originalText
          };
        }
      }

      // General arrow → constraint type: WHEN = LHS, THEN = RHS
      const arrowResult = {
        type: "constraint",
        conditions: rhsParsed.conditions,
        logicalOperator: rhsParsed.logicalOperator,
        whenConditions: lhsParsed.conditions,
        whenLogicalOperator: lhsParsed.logicalOperator,
        raw: originalText
      };
      _addExpressionsModel(arrowResult);
      return arrowResult;
    }
  }

  // Fallback: try parsing as comma-separated conditions inside parens
  const result = parseConditionList(inner);
  if (result) {
    const parenResult = {
      type: "constraint",
      conditions: result.conditions,
      logicalOperator: result.logicalOperator,
      whenConditions: [],
      whenLogicalOperator: "and",
      raw: originalText
    };
    _addExpressionsModel(parenResult);
    return parenResult;
  }

  return { type: "unparseable", raw: originalText };
}

/**
 * Parse a require statement.
 * Patterns:
 *   require(target == 1);
 *   require(condition, target == 1);
 */
function parseRequire(text) {
  // Extract content between require( and );
  const match = text.match(/^require\s*\((.+)\)\s*;?\s*$/s);
  if (!match) {
    return { type: "unparseable", raw: text };
  }

  const inner = match[1].trim();

  // Split by comma at top level to find [conditions..., target]
  const topParts = smartSplit(inner, /,\s*/);

  if (topParts.length === 0) {
    return { type: "unparseable", raw: text };
  }

  // The LAST part is the require target (groupRef.relation[Type] == qty)
  const targetStr = topParts[topParts.length - 1];
  const requireTarget = parseRequireTarget(targetStr);

  if (!requireTarget) {
    // Maybe it's a simple condition without a recognizable target
    return { type: "unparseable", raw: text };
  }

  // Everything before the last part is conditions (when clause)
  // Conditions may be separated by commas or by && / || within a single comma-part
  let whenConditions = [];
  let whenLogicalOperator = "and";
  let _rawConditionText = "";
  if (topParts.length > 1) {
    const condStr = topParts.slice(0, -1).join(" && ");
    _rawConditionText = condStr;
    const result = parseConditionList(condStr);
    if (result) {
      whenConditions = result.conditions;
      whenLogicalOperator = result.logicalOperator;
    } else {
      return { type: "unparseable", raw: text };
    }
  }

  return {
    type: "require",
    requireTarget,
    whenConditions,
    whenLogicalOperator,
    _rawConditionText,
    conditions: [],
    logicalOperator: "and",
    raw: text
  };
}

/**
 * Parse an exclude statement.
 * Patterns:
 *   exclude(condition, groupRef.relation[Type]);
 *   exclude(condition, groupRef.relation[Type]) explanation "text";
 *   exclude(groupRef.relation[Type]);
 */
function parseExclude(text) {
  // Check for explanation suffix:  exclude(...) explanation "text";
  let explanation = "";
  let mainText = text;
  const explMatch = text.match(/\)\s*explanation\s+"([^"]*)"\s*;?\s*$/);
  if (explMatch) {
    explanation = explMatch[1];
    // Remove the explanation part to get just the exclude(...) portion
    mainText = text.substring(0, text.indexOf(") explanation")) + ")";
  }

  const match = mainText.match(/^exclude\s*\((.+)\)\s*;?\s*$/s);
  if (!match) {
    return { type: "unparseable", raw: text };
  }

  const inner = match[1].trim();
  const topParts = smartSplit(inner, /,\s*/);

  if (topParts.length === 0) {
    return { type: "unparseable", raw: text };
  }

  // Check if last part is a quoted string (3-arg form with explanation inside parens)
  const lastPart = topParts[topParts.length - 1].trim();
  const quotedMatch = lastPart.match(/^"([^"]*)"$/);
  if (quotedMatch && topParts.length >= 2) {
    explanation = quotedMatch[1];
    topParts.pop(); // remove the explanation from parts
  }

  // The LAST part is the exclude target (groupRef.relation[Type])
  const targetStr = topParts[topParts.length - 1];
  const excludeTarget = parseRequireTarget(targetStr);

  if (!excludeTarget) {
    return { type: "unparseable", raw: text };
  }

  // Everything before the last part is when conditions
  // Conditions may be separated by commas or by && / || within a single comma-part
  let whenConditions = [];
  let whenLogicalOperator = "and";
  let _rawConditionText = "";
  if (topParts.length > 1) {
    const condStr = topParts.slice(0, -1).join(" && ");
    _rawConditionText = condStr;
    const result = parseConditionList(condStr);
    if (result) {
      whenConditions = result.conditions;
      whenLogicalOperator = result.logicalOperator;
    } else {
      return { type: "unparseable", raw: text };
    }
  }

  return {
    type: "exclude",
    excludeTarget: {
      groupRef: excludeTarget.groupRef,
      relation: excludeTarget.relation,
      typeName: excludeTarget.typeName
    },
    explanation,
    whenConditions,
    whenLogicalOperator,
    _rawConditionText,
    raw: text
  };
}

/**
 * Parse a message statement.
 * Patterns:
 *   message "Text";
 *   message "Text" when condition;
 *   message(condition, "Text");
 *   message(true, "Text");
 */
function parseMessage(text) {
  // Try parenthesized form: message(condition, "text");
  const parenMatch = text.match(/^message\s*\((.+)\)\s*;?\s*$/s);
  if (parenMatch) {
    return parseMessageParen(text, parenMatch[1].trim());
  }

  // Try: message "text" when conditions;
  const matchWithWhen = text.match(
    /^message\s+"([^"]*)"\s+when\s+(.+?)\s*;?\s*$/s
  );
  if (matchWithWhen) {
    const messageText = matchWithWhen[1];
    const whenPart = matchWithWhen[2].replace(/;$/, "").trim();
    const whenResult = parseConditionList(whenPart);
    return {
      type: "message",
      messageText,
      whenConditions: whenResult ? whenResult.conditions : [],
      whenLogicalOperator: whenResult ? whenResult.logicalOperator : "and",
      _rawConditionText: whenPart,
      raw: text
    };
  }

  // Try: message "text";
  const matchSimple = text.match(/^message\s+"([^"]*)"\s*;?\s*$/);
  if (matchSimple) {
    return {
      type: "message",
      messageText: matchSimple[1],
      whenConditions: [],
      whenLogicalOperator: "and",
      raw: text
    };
  }

  return { type: "unparseable", raw: text };
}

/**
 * Parse a parenthesized message: message(condition, "text");
 * The last quoted string is the message text; everything before the last comma is conditions.
 * Special: message(true, "text") or message(false, "text") — boolean literals.
 */
function parseMessageParen(originalText, inner) {
  // Find the last comma that separates conditions from the message text
  // The message text is the last argument and is always a quoted string
  const lastQuoteMatch = inner.match(/,\s*"([^"]*)"\s*$/);
  if (lastQuoteMatch) {
    const messageText = lastQuoteMatch[1];
    const condPart = inner
      .substring(0, inner.length - lastQuoteMatch[0].length)
      .trim();

    // Handle boolean literals: true = always show, false = never show
    if (condPart === "true" || condPart === "false") {
      return {
        type: "message",
        messageText,
        whenConditions:
          condPart === "true"
            ? []
            : [{ lhs: "false", operator: "", rhs: "", lhsPath: null }],
        whenLogicalOperator: "and",
        raw: originalText
      };
    }

    // Parse conditions
    const condResult = parseConditionList(condPart);
    return {
      type: "message",
      messageText,
      whenConditions: condResult ? condResult.conditions : [],
      whenLogicalOperator: condResult ? condResult.logicalOperator : "and",
      _rawConditionText: condPart,
      raw: originalText
    };
  }

  // Fallback: just a quoted string inside parens: message("text")
  const simpleQuoteMatch = inner.match(/^"([^"]*)"$/);
  if (simpleQuoteMatch) {
    return {
      type: "message",
      messageText: simpleQuoteMatch[1],
      whenConditions: [],
      whenLogicalOperator: "and",
      raw: originalText
    };
  }

  return { type: "unparseable", raw: originalText };
}

/**
 * Parse a setdefault statement.
 * Patterns:
 *   setdefault Attr = value;
 *   setdefault Attr = value when condition;
 *   setdefault(condition, groupRef.relation[Type] == qty);
 */
function parseSetDefault(text) {
  // Try parenthesized form: setdefault(condition, target == value);
  const parenMatch = text.match(/^setdefault\s*\((.+)\)\s*;?\s*$/s);
  if (parenMatch) {
    return parseSetDefaultParen(text, parenMatch[1].trim());
  }

  // Non-paren form: setdefault Attr = value [when condition];
  let body = text.substring("setdefault ".length).trim();
  body = body.replace(/;$/, "").trim();

  // Check for "when" clause
  let mainPart = body;
  let whenPart = null;
  const whenIdx = findTopLevelWhen(body);
  if (whenIdx !== -1) {
    mainPart = body.substring(0, whenIdx).trim();
    whenPart = body.substring(whenIdx + 5).trim(); // skip " when "
  }

  // Parse main part: Attr = value
  const assignMatch = mainPart.match(
    /^([a-zA-Z_][a-zA-Z0-9_.[\]]*)\s*=(?!=)\s*(.+)$/
  );
  if (!assignMatch) {
    return { type: "unparseable", raw: text };
  }

  const attribute = assignMatch[1].trim();
  const defaultValue = assignMatch[2].trim();

  // Parse when conditions
  let whenConditions = [];
  let whenLogicalOperator = "and";
  if (whenPart) {
    const whenResult = parseConditionList(whenPart);
    if (whenResult) {
      whenConditions = whenResult.conditions;
      whenLogicalOperator = whenResult.logicalOperator;
    }
  }

  return {
    type: "setdefault",
    attribute,
    defaultValue,
    whenConditions,
    whenLogicalOperator,
    raw: text
  };
}

/**
 * Parse parenthesized setdefault: setdefault(condition, target == qty);
 * Similar to require parsing — last part is the target assignment.
 */
function parseSetDefaultParen(originalText, inner) {
  const topParts = smartSplit(inner, /,\s*/);
  if (topParts.length === 0) {
    return { type: "unparseable", raw: originalText };
  }

  // Last part is the target: groupRef.relation[Type] == qty  or  Attr = value
  const targetStr = topParts[topParts.length - 1].trim();

  // Try product path target: groupRef.relation[Type] == qty
  const targetMatch = parseRequireTarget(targetStr);
  if (targetMatch) {
    let whenConditions = [];
    let whenLogicalOperator = "and";
    let _rawConditionText = "";
    if (topParts.length > 1) {
      const condStr = topParts.slice(0, -1).join(" && ");
      _rawConditionText = condStr;
      const result = parseConditionList(condStr);
      if (result) {
        whenConditions = result.conditions;
        whenLogicalOperator = result.logicalOperator;
      }
    }
    // Convert product target to attribute/value format
    const basePath = `${targetMatch.groupRef}.${targetMatch.relation}[${targetMatch.typeName}]`;
    return {
      type: "setdefault",
      attribute: basePath,
      defaultValue: targetMatch.value || "1",
      whenConditions,
      whenLogicalOperator,
      _rawConditionText,
      raw: originalText
    };
  }

  // Try simple assignment: Attr = value
  const assignMatch = targetStr.match(
    /^([a-zA-Z_][a-zA-Z0-9_.[\]]*)\s*=(?!=)\s*(.+)$/
  );
  if (assignMatch) {
    let whenConditions = [];
    let whenLogicalOperator = "and";
    let _rawConditionText = "";
    if (topParts.length > 1) {
      const condStr = topParts.slice(0, -1).join(" && ");
      _rawConditionText = condStr;
      const result = parseConditionList(condStr);
      if (result) {
        whenConditions = result.conditions;
        whenLogicalOperator = result.logicalOperator;
      }
    }
    return {
      type: "setdefault",
      attribute: assignMatch[1].trim(),
      defaultValue: assignMatch[2].trim(),
      whenConditions,
      whenLogicalOperator,
      _rawConditionText,
      raw: originalText
    };
  }

  return { type: "unparseable", raw: originalText };
}

/**
 * Parse a rule statement.
 * Patterns:
 *   rule RuleName { ... }
 *   rule(condition, "action", args...);
 */
function parseRule(text) {
  // Try parenthesized form first (primary use case):
  // rule(condition, "HIDE", "attribute", "AttrName");
  // rule(condition, "HIDE", "attribute", "AttrName", "value", ["v1", "v2"]);
  const parenMatch = text.match(/^rule\s*\((.+)\)\s*;?\s*$/s);
  if (parenMatch) {
    const inner = parenMatch[1].trim();
    const topParts = smartSplit(inner, /,\s*/);
    if (topParts.length >= 2) {
      const condPart = topParts[0].trim();

      let whenConditions = [];
      let whenLogicalOperator = "and";
      let _rawConditionText = "";

      if (condPart !== "true" && condPart !== "false") {
        _rawConditionText = condPart;
        const condResult = parseConditionList(condPart);
        if (condResult) {
          whenConditions = condResult.conditions;
          whenLogicalOperator = condResult.logicalOperator;
        }
      }

      // Extract action and key-value action arguments
      const unquote = (s) => s.replace(/^"(.*)"$/, "$1");
      const actionStr = topParts.length > 1 ? unquote(topParts[1].trim()) : "";
      const STANDARD_ACTIONS = new Set([
        "HIDE",
        "DISABLE",
        "SHOW",
        "RECOMMEND"
      ]);
      const isStandard = STANDARD_ACTIONS.has(actionStr.toUpperCase());
      const argParts = topParts.slice(2).map((p) => p.trim());
      const ruleConditionIsBoolean =
        condPart === "true" || condPart === "false";

      if (isStandard) {
        // Standard actions: parse structured key-value arguments
        let ruleTargetType = "attribute";
        let ruleAttribute = "";
        let ruleValues = [];
        let ruleRelation = "";
        let ruleRelationType = "";
        let ruleMessage = "";

        for (let i = 0; i < argParts.length; i += 2) {
          const key = unquote(argParts[i] || "");
          const val = (argParts[i + 1] || "").trim();
          if (key === "attribute") {
            ruleTargetType = "attribute";
            ruleAttribute = unquote(val);
          } else if (key === "value") {
            const arrMatch = val.match(/^\[([^\]]*)\]$/);
            if (arrMatch) {
              ruleValues = arrMatch[1]
                .split(",")
                .map((v) => v.trim())
                .filter(Boolean)
                .map((v) => unquote(v));
            }
          } else if (key === "relation") {
            ruleTargetType = "relation";
            ruleRelation = unquote(val);
          } else if (key === "type") {
            if (ruleTargetType === "relation") {
              ruleRelationType = unquote(val);
            } else {
              ruleTargetType = "type";
              ruleRelationType = unquote(val);
            }
          } else if (key === "message") {
            ruleMessage = unquote(val);
          }
        }

        return {
          type: "rule",
          ruleAction: actionStr.toUpperCase() || "HIDE",
          ruleTargetType,
          ruleAttribute,
          ruleValues,
          ruleRelation,
          ruleRelationType,
          ruleMessage,
          ruleConditionIsBoolean,
          whenConditions,
          whenLogicalOperator,
          _rawConditionText,
          raw: text
        };
      }
      // Custom action: arbitrary key-value pairs
      const customArgs = [];
      for (let i = 0; i < argParts.length; i += 2) {
        const key = unquote(argParts[i] || "");
        const val = unquote((argParts[i + 1] || "").trim());
        if (key) customArgs.push({ key, value: val });
      }
      return {
        type: "rule",
        ruleAction: actionStr,
        ruleIsCustom: true,
        ruleCustomArgs: customArgs,
        ruleConditionIsBoolean,
        whenConditions,
        whenLogicalOperator,
        _rawConditionText,
        raw: text
      };
    }
  }

  // Fallback: block form: rule Name { ... }
  const blockMatch = text.match(
    /^rule\s+([a-zA-Z_][a-zA-Z0-9_]*)\s*\{([\s\S]*)\}\s*$/
  );
  if (blockMatch) {
    return {
      type: "rule",
      ruleAction: "",
      ruleAttribute: "",
      ruleValues: [],
      whenConditions: [],
      whenLogicalOperator: "and",
      ruleName: blockMatch[1],
      innerCml: blockMatch[2].trim(),
      raw: text
    };
  }

  return { type: "unparseable", raw: text };
}

/**
 * Parse a raw RHS string into a rhsElement object.
 * Detects whether the value is a literal or an attribute reference.
 *
 * Attribute references are unquoted identifiers or paths like:
 *   "Color"            → same-product attr (isAttrRef=true, attrPath=null, attrName="Color")
 *   "rel[Type].Color"  → cross-product attr (isAttrRef=true, attrPath="rel[Type]", attrName="Color")
 *
 * Literals (not attr refs): quoted strings, numbers, booleans, arrays.
 */
function _parseRhsElement(rhs) {
  const empty = {
    value: rhs || "",
    isAttrRef: false,
    isFormula: false,
    attrPath: null,
    attrName: ""
  };
  if (!rhs) {
    return { value: "", isAttrRef: false, isFormula: false, attrPath: null, attrName: "" };
  }

  // Quoted string or array literal → literal
  if (rhs.startsWith('"') || rhs.startsWith("[")) return { ...empty };
  // Numeric literal
  if (!isNaN(rhs) && rhs.trim() !== "") return { ...empty };
  // Boolean / null literal
  if (rhs === "true" || rhs === "false" || rhs === "null") return { ...empty };

  // Cross-product attr path: something like rel[Type].attrName
  const dotBracket = rhs.lastIndexOf("].");
  if (dotBracket !== -1) {
    return {
      value: rhs,
      isAttrRef: true,
      isFormula: false,
      attrPath: rhs.substring(0, dotBracket + 1),
      attrName: rhs.substring(dotBracket + 2)
    };
  }

  // Plain identifier (no brackets) → same-product attr reference
  if (/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(rhs)) {
    return {
      value: rhs,
      isAttrRef: true,
      isFormula: false,
      attrPath: null,
      attrName: rhs
    };
  }

  // Expression-like RHS → formula mode (raw in CML)
  if (/[()]/.test(rhs) || /\s(and|or)\s/i.test(rhs)) {
    return {
      value: rhs,
      isAttrRef: false,
      isFormula: true,
      attrPath: null,
      attrName: ""
    };
  }

  // Anything else (e.g. rel[Type] without attr) → treat as literal
  return { ...empty };
}

/**
 * Build lhsElement from legacy condition, including lhs mode for visual editor.
 */
function _inferLhsElementFromCondition(cond) {
  const lhs = cond.lhs || "";
  const lhsPath = cond.lhsPath || null;
  if (lhsPath) {
    return {
      lhs,
      lhsPath,
      dataType: "",
      domain: [],
      lhsMode: "attr",
      lhsLiteral: "",
      lhsFormula: ""
    };
  }
  if (!lhs) {
    return {
      lhs: "",
      lhsPath: null,
      dataType: "",
      domain: [],
      lhsMode: "attr",
      lhsLiteral: "",
      lhsFormula: ""
    };
  }
  if (/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(lhs)) {
    return {
      lhs,
      lhsPath: null,
      dataType: "",
      domain: [],
      lhsMode: "attr",
      lhsLiteral: "",
      lhsFormula: ""
    };
  }
  if (
    lhs.startsWith('"') ||
    lhs.startsWith("'") ||
    lhs.startsWith("[") ||
    (!isNaN(lhs) && lhs.trim() !== "") ||
    lhs === "true" ||
    lhs === "false" ||
    lhs === "null"
  ) {
    return {
      lhs: "",
      lhsPath: null,
      dataType: "",
      domain: [],
      lhsMode: "value",
      lhsLiteral: lhs,
      lhsFormula: ""
    };
  }
  return {
    lhs: "",
    lhsPath: null,
    dataType: "",
    domain: [],
    lhsMode: "formula",
    lhsLiteral: "",
    lhsFormula: lhs
  };
}

/**
 * Convert a condition (old model) to an expression (new model).
 */
function _conditionToExpression(cond) {
  return {
    lhsElement: _inferLhsElementFromCondition(cond),
    operator: cond.operator || "",
    rhsElement: _parseRhsElement(cond.rhs)
  };
}

/**
 * Add expressions + groupingLogic to a constraint parse result.
 * Converts the old conditions/whenConditions model to the new flat expressions model.
 */
function _addExpressionsModel(result) {
  const whenConds = result.whenConditions || [];
  const mainConds = result.conditions || [];
  const allExpressions = [];

  for (const wc of whenConds) {
    allExpressions.push(_conditionToExpression(wc));
  }
  for (const mc of mainConds) {
    allExpressions.push(_conditionToExpression(mc));
  }

  if (allExpressions.length === 0) {
    result.expressions = [
      {
        lhsElement: { lhs: "", lhsPath: null, dataType: "", domain: [] },
        operator: "",
        rhsElement: { value: "" }
      }
    ];
    result.groupingLogic = "";
    return;
  }

  result.expressions = allExpressions;

  if (whenConds.length === 0) {
    if (mainConds.length <= 1) {
      result.groupingLogic = "";
    } else {
      const op = result.logicalOperator === "or" ? "OR" : "AND";
      const nums = mainConds.map((_, i) => String(i + 1));
      result.groupingLogic = nums.join(` ${op} `);
    }
  } else {
    const whenOp = result.whenLogicalOperator === "or" ? "OR" : "AND";
    const mainOp = result.logicalOperator === "or" ? "OR" : "AND";

    let lhsPart;
    if (whenConds.length === 1) {
      lhsPart = "1";
    } else {
      const whenNums = whenConds.map((_, i) => String(i + 1));
      lhsPart = `(${whenNums.join(` ${whenOp} `)})`;
    }

    let rhsPart;
    const offset = whenConds.length;
    if (mainConds.length === 1) {
      rhsPart = String(offset + 1);
    } else {
      const mainNums = mainConds.map((_, i) => String(offset + i + 1));
      rhsPart = `(${mainNums.join(` ${mainOp} `)})`;
    }

    result.groupingLogic = `${lhsPart} -> ${rhsPart}`;
  }
}

/**
 * Add expressions + groupingLogic to non-constraint parse results.
 * For require/exclude/message/setdefault/rule, expressions = whenConditions only.
 * The type-specific payload (target, message text, etc.) is separate.
 */
function _addWhenExpressionsModel(result) {
  const rawCond = result._rawConditionText || "";

  // If we have raw condition text, tokenize to extract conditions + grouping structure
  if (rawCond) {
    const tokens = _tokenizeConditionExpr(rawCond);
    const condTokens = tokens.filter((t) => t.type === "COND");
    if (condTokens.length > 0) {
      const conditions = [];
      for (const tok of condTokens) {
        const dc = parseDomainExpr(tok.text);
        if (dc) {
          conditions.push(dc);
          continue;
        }
        const cond = parseConditionExpr(tok.text);
        if (cond) {
          conditions.push(cond);
          continue;
        }
        const productPath = parseProductPath(tok.text);
        if (productPath) {
          const fullPath = productPath.groupRef
            ? `${productPath.groupRef}.${productPath.relation}[${productPath.typeName}]`
            : `${productPath.relation}[${productPath.typeName}]`;
          conditions.push({
            lhs: "",
            operator: "",
            rhs: "",
            lhsPath: fullPath
          });
          continue;
        }
        conditions.push({
          lhs: tok.text,
          operator: "",
          rhs: "",
          lhsPath: null
        });
      }

      result.expressions = conditions.map(_conditionToExpression);
      result.whenConditions = conditions;

      if (conditions.length <= 1) {
        result.groupingLogic = "";
      } else {
        // Build grouping logic from tokens, preserving parens and mixed operators
        let logic = "";
        let condIdx = 0;
        for (const tok of tokens) {
          if (tok.type === "COND") {
            condIdx++;
            logic += String(condIdx);
          } else if (tok.type === "AND") logic += " AND ";
          else if (tok.type === "OR") logic += " OR ";
          else if (tok.type === "OPEN") logic += "(";
          else if (tok.type === "CLOSE") logic += ")";
        }
        result.groupingLogic = logic.trim();
      }
      return;
    }
  }

  // Fallback: use already-parsed whenConditions with single operator
  const whenConds = result.whenConditions || [];

  if (whenConds.length === 0) {
    result.expressions = [];
    result.groupingLogic = "";
    return;
  }

  result.expressions = whenConds.map(_conditionToExpression);

  if (whenConds.length <= 1) {
    result.groupingLogic = "";
  } else {
    const op = result.whenLogicalOperator === "or" ? "OR" : "AND";
    const nums = whenConds.map((_, i) => String(i + 1));
    result.groupingLogic = nums.join(` ${op} `);
  }
}

/**
 * Tokenize a condition expression into a flat sequence of:
 *   COND (leaf condition text), AND, OR, OPEN, CLOSE
 * Handles CML brackets [...], quoted strings "...", and function parens like sum(...).
 * Grouping parens ( ) are distinguished from function parens by context:
 *   ( preceded by identifier char → function paren (part of condition)
 *   ( preceded by operator/whitespace/nothing → grouping paren
 */
function _tokenizeConditionExpr(text) {
  const tokens = [];
  let current = "";
  let bracketDepth = 0;
  let funcParenDepth = 0;
  let inQuote = false;

  const flushCond = () => {
    if (current.trim()) {
      tokens.push({ type: "COND", text: current.trim() });
      current = "";
    }
  };

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];

    // Quote toggling
    if (ch === '"' && (i === 0 || text[i - 1] !== "\\")) {
      inQuote = !inQuote;
      current += ch;
      continue;
    }
    if (inQuote) {
      current += ch;
      continue;
    }

    // CML bracket tracking
    if (ch === "[") {
      bracketDepth++;
      current += ch;
      continue;
    }
    if (ch === "]") {
      bracketDepth--;
      current += ch;
      continue;
    }
    if (bracketDepth > 0) {
      current += ch;
      continue;
    }

    // Inside a function paren like sum(...)
    if (funcParenDepth > 0) {
      if (ch === "(") funcParenDepth++;
      else if (ch === ")") funcParenDepth--;
      current += ch;
      continue;
    }

    // Open paren: grouping or function?
    if (ch === "(") {
      const prevChar = i > 0 ? text[i - 1] : "";
      if (/[a-zA-Z0-9_\]]/.test(prevChar)) {
        // Function paren
        funcParenDepth++;
        current += ch;
        continue;
      }
      // Grouping paren
      flushCond();
      tokens.push({ type: "OPEN" });
      continue;
    }

    if (ch === ")") {
      // Closing grouping paren
      flushCond();
      tokens.push({ type: "CLOSE" });
      continue;
    }

    // && operator
    if (ch === "&" && i + 1 < text.length && text[i + 1] === "&") {
      flushCond();
      tokens.push({ type: "AND" });
      i++;
      continue;
    }

    // || operator
    if (ch === "|" && i + 1 < text.length && text[i + 1] === "|") {
      flushCond();
      tokens.push({ type: "OR" });
      i++;
      continue;
    }

    current += ch;
  }
  flushCond();
  return tokens;
}

/**
 * Parse a preference statement.
 * Supports both formats:
 *   - New: preference(expr1 -> expr2);  [same as constraints]
 *   - Legacy: preference expr1 > expr2;
 * Converts to expressions + groupingLogic model (like constraints).
 */
function parsePreference(text) {
  // New format: preference(expr1 -> expr2);
  const parenMatch = text.match(/^preference\s*\(\s*(.+?)\s*\)\s*;?\s*$/s);
  if (parenMatch) {
    const inner = parenMatch[1].trim();

    // Empty stub
    if (!inner) {
      const emptyExpr = [
        {
          lhsElement: { lhs: "", lhsPath: null, dataType: "", domain: [] },
          operator: "",
          rhsElement: { value: "" }
        }
      ];
      return {
        type: "preference",
        keyword: "preference",
        preferenceData: { preferred: "", over: "" },
        expressions: emptyExpr,
        groupingLogic: "",
        raw: text
      };
    }

    // Parse the inner expression with arrow support
    const arrowIdx = inner.indexOf("->");
    if (arrowIdx !== -1) {
      // Has arrow: expr1 -> expr2
      const lhsText = inner.substring(0, arrowIdx).trim();
      const rhsText = inner.substring(arrowIdx + 2).trim();

      const lhsParsed = parseArrowConditionList(lhsText);
      const rhsParsed = parseArrowConditionList(rhsText);

      if (lhsParsed && rhsParsed) {
        // Build expressions array from both sides
        const expressions = [
          ...lhsParsed.conditions.map(_conditionToExpression),
          ...rhsParsed.conditions.map(_conditionToExpression)
        ];

        // Build grouping logic
        const lhsIndices = lhsParsed.conditions
          .map((_, i) => i + 1)
          .join(" && ");
        const rhsStart = lhsParsed.conditions.length + 1;
        const rhsIndices = rhsParsed.conditions
          .map((_, i) => rhsStart + i)
          .join(" && ");
        const groupingLogic =
          expressions.length > 1 ? `${lhsIndices} -> ${rhsIndices}` : "";

        return {
          type: "preference",
          keyword: "preference",
          preferenceData: { preferred: lhsText, over: rhsText },
          expressions,
          groupingLogic,
          raw: text
        };
      }
    }

    // No arrow: simple expression(s)
    const parsed = parseArrowConditionList(inner);
    if (parsed) {
      const expressions = parsed.conditions.map(_conditionToExpression);
      return {
        type: "preference",
        keyword: "preference",
        preferenceData: { preferred: "", over: "" },
        expressions,
        groupingLogic: "",
        raw: text
      };
    }
  }

  // Legacy format: preference expr1 > expr2;
  const prefMatch = text.match(/^preference\s+(.+?)\s*>\s*(.+?)\s*;?\s*$/s);
  if (prefMatch) {
    const preferred = prefMatch[1].trim();
    const over = prefMatch[2].trim();

    // Parse both expressions
    const preferredCond = parseConditionExpr(preferred);
    const overCond = parseConditionExpr(over);

    if (!preferredCond || !overCond) {
      // Fallback to legacy format if parsing fails
      return {
        type: "preference",
        keyword: "preference",
        preferenceData: { preferred, over },
        expressions: [],
        groupingLogic: "",
        raw: text
      };
    }

    // Convert to expressions array
    const expressions = [
      _conditionToExpression(preferredCond),
      _conditionToExpression(overCond)
    ];

    return {
      type: "preference",
      keyword: "preference",
      preferenceData: { preferred, over }, // Keep for backwards compatibility
      expressions,
      groupingLogic: expressions.length >= 2 ? "1 -> 2" : "",
      raw: text
    };
  }

  // Empty stub fallback: preference();
  if (text.match(/^preference\s*\(\s*\)\s*;?\s*$/)) {
    const emptyExpr = [
      {
        lhsElement: { lhs: "", lhsPath: null, dataType: "", domain: [] },
        operator: "",
        rhsElement: { value: "" }
      }
    ];
    return {
      type: "preference",
      keyword: "preference",
      preferenceData: { preferred: "", over: "" },
      expressions: emptyExpr,
      groupingLogic: "",
      raw: text
    };
  }

  return { type: "unparseable", raw: text };
}
