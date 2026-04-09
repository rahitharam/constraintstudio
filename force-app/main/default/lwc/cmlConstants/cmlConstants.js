/** Global property definitions (extern/property declarations). */
export const GLOBAL_PROPERTY_DEFINITIONS = [
  {
    key: "skipTypeGeneration",
    label: "Skip Type Generation",
    type: "boolean"
  },
  {
    key: "allowMissingRelations",
    label: "Allow Missing Relations",
    type: "boolean",
    defaultValue: true,
    disabled: true
  }
];

/** The 7 CML constraint statement types. */
export const CONSTRAINT_KEYWORDS = [
  "constraint",
  "require",
  "exclude",
  "message",
  "setdefault",
  "rule",
  "preference"
];

/** Full keyword set including control-flow keywords (for syntax highlighting). */
export const ALL_CML_KEYWORDS = [
  ...CONSTRAINT_KEYWORDS,
  "when",
  "then",
  "and",
  "or",
  "not",
  "in"
];

/** Regex matching empty constraint stubs like "constraint();" */
export const EMPTY_STUB_PATTERN =
  /^(constraint|require|exclude|message|setdefault|rule|preference)\s*\(\s*\)\s*;?\s*$/;

/** Data type options for variable/attribute type pickers. */
export const DATA_TYPE_OPTIONS = [
  { label: "string", value: "string" },
  { label: "decimal(2)", value: "decimal(2)" },
  { label: "boolean", value: "boolean" },
  { label: "date", value: "date" },
  { label: "int", value: "int" }
];

/** Comparison operators grouped by data type. */
export const OPERATORS_BY_TYPE = {
  string: [
    { label: "Equals (==)", value: "==" },
    { label: "Not Equals (<>)", value: "<>" },
    { label: "Not Equals (!=)", value: "!=" },
    { label: "In", value: "in" }
  ],
  decimal: [
    { label: "Equals (==)", value: "==" },
    { label: "Not Equals (<>)", value: "<>" },
    { label: "Less Than (<)", value: "<" },
    { label: "Less or Equal (<=)", value: "<=" },
    { label: "Greater Than (>)", value: ">" },
    { label: "Greater or Equal (>=)", value: ">=" }
  ],
  int: [
    { label: "Equals (==)", value: "==" },
    { label: "Not Equals (<>)", value: "<>" },
    { label: "Less Than (<)", value: "<" },
    { label: "Less or Equal (<=)", value: "<=" },
    { label: "Greater Than (>)", value: ">" },
    { label: "Greater or Equal (>=)", value: ">=" }
  ],
  boolean: [
    { label: "Equals (==)", value: "==" },
    { label: "Not Equals (<>)", value: "<>" }
  ],
  date: [
    { label: "Equals (==)", value: "==" },
    { label: "Not Equals (<>)", value: "<>" },
    { label: "Less Than (<)", value: "<" },
    { label: "Less or Equal (<=)", value: "<=" },
    { label: "Greater Than (>)", value: ">" },
    { label: "Greater or Equal (>=)", value: ">=" }
  ]
};

/** Default operators when data type is unknown. */
export const DEFAULT_OPERATORS = [
  { label: "Equals (==)", value: "==" },
  { label: "Not Equals (<>)", value: "<>" },
  { label: "Not Equals (!=)", value: "!=" },
  { label: "Less Than (<)", value: "<" },
  { label: "Less or Equal (<=)", value: "<=" },
  { label: "Greater Than (>)", value: ">" },
  { label: "Greater or Equal (>=)", value: ">=" },
  { label: "In", value: "in" }
];

/** Logical operator options for combining conditions. */
export const LOGICAL_OPERATORS = [
  { label: "AND", value: "and" },
  { label: "OR", value: "or" }
];

/** Cardinality operators for require/arrow constraints. */
export const CARDINALITY_OPERATORS = [
  { label: "==", value: "==" },
  { label: ">=", value: ">=" },
  { label: "<=", value: "<=" }
];

/** Rule actions for visibility/interactivity rules. */
export const RULE_ACTIONS = [
  { label: "HIDE", value: "HIDE" },
  { label: "DISABLE", value: "DISABLE" },
  { label: "SHOW", value: "SHOW" },
  { label: "RECOMMEND", value: "RECOMMEND" }
];

/** Standard rule action values — anything not in this set is a custom action. */
export const STANDARD_RULE_ACTION_VALUES = new Set([
  "HIDE",
  "DISABLE",
  "SHOW",
  "RECOMMEND"
]);

/** Table constraint keywords (sub-types of constraint, not top-level keywords). */
export const TABLE_KEYWORDS = ["table", "untable"];

/** BUI card color map per constraint type. */
export const CARD_COLORS = {
  constraint: { bg: "#EAF5FE", border: "#0070D2" },
  "constraint-arrow": { bg: "#EAF5FE", border: "#0D9DDA" },
  require: { bg: "#DEF9F3", border: "#1AA179" },
  exclude: { bg: "#FBEDEA", border: "#8B3A00" },
  message: { bg: "#EDF4FF", border: "#0070D2" },
  setdefault: { bg: "#FBF3E0", border: "#DD7A01" },
  rule: { bg: "#F9F0FF", border: "#9050E9" },
  recommend: { bg: "#E8F5E9", border: "#2E7D32" },
  preference: { bg: "#FFFBF0", border: "#FFA726" },
  table: { bg: "#F0F4FF", border: "#5B5FC7" },
  untable: { bg: "#FFF0F0", border: "#C74E5B" }
};

/** SalesTransactionItem fields available on every product/bundle in CML. */
export const SALES_TRANSACTION_FIELDS = [
  { name: "LineItemQuantity", dataType: "integer", domain: [] },
  { name: "ProductSellingModel", dataType: "string", domain: [] }
];

/** Supported functions for variable default values (type-level declarations).
 *  sum/min/max take a simple attribute name: sum(price), NOT sum(relation.price)
 *  cardinality takes a relation name: cardinality(mouse)
 *  parent takes the parent's attribute name: parent(budget)
 */
export const AGGREGATE_FUNCTIONS = [
  { name: "parent", description: "Parent bundle attribute" },
  { name: "sum", description: "Sum of child attribute" },
  { name: "min", description: "Min of child attribute" },
  { name: "max", description: "Max of child attribute" },
  { name: "cardinality", description: "Count of children in relation" },
  { name: "this.quantity", description: "Current instance quantity" }
];

/** Valid annotation definitions per CML entity type. */
export const ANNOTATION_SCHEMAS = {
  type: [
    {
      key: "source",
      label: "Source",
      valueType: "string",
      helpText: "Specifies the data source defined in the model"
    },
    {
      key: "split",
      label: "Split",
      valueType: "boolean",
      helpText: "Specifies whether the type should be split or not"
    },
    {
      key: "sharingcount",
      label: "Sharing Count",
      valueType: "integer",
      helpText:
        "Specifies the maximum number of times a single instance of a specific type can be shared or reused across different relationships within the configuration model, used in conjunction with @(split=true)"
    }
  ],
  constraint: [
    {
      key: "abort",
      label: "Abort",
      valueType: "boolean",
      helpText:
        "Specifies that, if this constraint fails, abort search and return false for configuration"
    },
    {
      key: "startDate",
      label: "Start Date",
      valueType: "date",
      helpText:
        "Date when the constraint becomes active. The constraint applies only on or after this date."
    },
    {
      key: "endDate",
      label: "End Date",
      valueType: "date",
      helpText:
        "Date when the constraint expires. The constraint applies only on or before this date."
    }
  ],
  relationship: [
    {
      key: "allowNewInstance",
      label: "Allow New Instance",
      valueType: "boolean",
      helpText:
        "Enables require rule constraints to work on relationships that are otherwise closed. Must be set to true to enable require rule constraints on closed relationships."
    },
    {
      key: "closeRelation",
      label: "Close Relation",
      valueType: "boolean",
      helpText:
        "If the value is true, prevents the addition of new line items to the relationship. false is the default value and allows the addition of new line items to the relationship"
    },
    {
      key: "compNumberVar",
      label: "Component Number Variable",
      valueType: "boolean",
      helpText:
        "Avoids creating a component number variable if it is set to false."
    },
    {
      key: "disableCardinalityConstraint",
      label: "Disable Cardinality Constraint",
      valueType: "boolean",
      helpText:
        "Disable cardinality constraint in the relationship to optimize the performance."
    },
    {
      key: "domainComputation",
      label: "Domain Computation",
      valueType: "boolean",
      helpText:
        "Specifies how the domain of a model element is determined, either by using a fixed domain or by computing the domain dynamically during configuration."
    },
    {
      key: "filterExpression",
      label: "Filter Expression",
      valueType: "string",
      helpText: "Expression to filter the products in the relationship."
    },
    {
      key: "generic",
      label: "Generic",
      valueType: "boolean",
      helpText:
        "Indicates if generic instance is allowed in the relationship or not. Generic instance is used to prompt the user that they need to select a product in the relationship."
    },
    {
      key: "noneLeafCardVar",
      label: "None-Leaf Cardinality Variable",
      valueType: "boolean",
      helpText:
        "Avoids creating cardinality variables for none leaf type (a node with no children) in the relationship to optimize the performance."
    },
    {
      key: "propagateUp",
      label: "Propagate Up",
      valueType: "boolean",
      helpText: "Aggregates values from child elements to parent elements."
    },
    {
      key: "readOnly",
      label: "Read Only",
      valueType: "boolean",
      helpText:
        "Sets a relationship and all child relationships to read-only, to prevent the engine or user from modifying."
    },
    {
      key: "relatedAttributes",
      label: "Related Attributes",
      valueType: "string",
      helpText: "Resets the domain to the original one for domainComputation."
    },
    {
      key: "relatedRelationships",
      label: "Related Relationships",
      valueType: "string",
      helpText:
        "Related relationships whose cardinality variables must be unbound for domain computation."
    },
    {
      key: "sharing",
      label: "Sharing",
      valueType: "boolean",
      helpText:
        "Indicates if the relationship is shared or not. If the relationship is shared, the engine connects the instance from another relationship to this relationship instead of instantiating the instance in the relationship itself"
    },
    {
      key: "singleton",
      label: "Singleton",
      valueType: "boolean",
      helpText:
        "Indicates if all types in the relationship must be singleton or none."
    },
    {
      key: "source",
      label: "Source",
      valueType: "string",
      helpText: "Data source defined in the model."
    },
    {
      key: "sourceAttribute",
      label: "Source Attribute",
      valueType: "string",
      helpText:
        "Sets the domain of the current relationship to the domain of the source attribute."
    },
    {
      key: "sequence",
      label: "Sequence",
      valueType: "integer",
      helpText:
        "Controls the evaluation order of relationships. Lower numbers are evaluated first."
    },
    {
      key: "sourceContextNode",
      label: "Source Context Node",
      valueType: "string",
      helpText:
        "For cases that use a virtual container, specifies the path in the context service for the instances in the relationship."
    }
  ],
  relVariable: [
    {
      key: "defaultValue",
      label: "Default Value",
      valueType: "integer",
      helpText: "Sets the default value for this computed variable."
    }
  ],
  externVariable: [
    {
      key: "contextPath",
      label: "Context Path",
      valueType: "picklist",
      helpText:
        "References sales transaction values directly from their context definition, such as account name, sales transaction total, or address. The contextPath annotation can only be used for header fields."
    },
    {
      key: "tagName",
      label: "Tag Name",
      valueType: "string",
      helpText:
        "To create an external variable linked to a Sales Transaction header, use the tagName annotation with the contextPath annotation to reference context tags on SalesTransactionItem within a type. "
    }
  ],
  table: [
    {
      key: "sequence",
      label: "Sequence",
      valueType: "string",
      helpText:
        "Controls the evaluation order of constraints. Lower numbers are evaluated first."
    },
    {
      key: "userKeys",
      label: "User Keys",
      valueType: "string",
      helpText:
        "Comma-separated list of column names to use as lookup keys, enabling hash-table-based resolution instead of row-by-row scanning."
    }
  ],
  variable: [
    {
      key: "allowOverride",
      label: "Allow Override",
      valueType: "boolean",
      helpText:
        "Allows the engine to recalculate a value even if a value was already received from core. This annotation helps save on performance by allowing early calculation."
    },
    {
      key: "configurable",
      label: "Configurable",
      valueType: "boolean",
      helpText: "Indicates whether the variable is configurable."
    },
    {
      key: "defaultValue",
      label: "Default Value",
      valueType: "string",
      helpText: "Sets the default value for this variable."
    },
    {
      key: "domainComputation",
      label: "Domain Computation",
      valueType: "boolean",
      helpText:
        "Specifies how the domain of a model element is determined, either by using a fixed domain or by computing the domain dynamically during configuration."
    },
    {
      key: "nullAssignable",
      label: "Null Assignable",
      valueType: "boolean",
      helpText:
        "Sets an initial value for the calculated variable if the expression value can't be calculated"
    },
    {
      key: "peelable",
      label: "Peelable",
      valueType: "boolean",
      helpText:
        "Indicates whether the constraint engine can override the variable's value (whether set by default or user selection) to resolve a conflict."
    },
    {
      key: "relatedAttributes",
      label: "Related Attributes",
      valueType: "string",
      helpText: "Resets the domain to the original one for domainComputation."
    },
    {
      key: "sequence",
      label: "Sequence",
      valueType: "integer",
      helpText: "Controls the evaluation order. Lower numbers are evaluated first."
    },
    {
      key: "setDefault",
      label: "Set Default",
      valueType: "boolean",
      helpText: "Sets the variable status to default."
    },
    {
      key: "source",
      label: "Source",
      valueType: "string",
      helpText: "Data source defined in the model."
    },
    {
      key: "sourceAttribute",
      label: "Source Attribute",
      valueType: "string",
      helpText:
        "Sets the domain of the current relationship to the domain of the source attribute."
    },
    {
      key: "strategy",
      label: "Strategy",
      valueType: "string",
      helpText:
        "Defines the strategy to configure the variable. If the strategy is 'ascending', the engine tries values from low to high. If the strategy is 'descending', the engine tries values from high to low."
    },
    {
      key: "tagName",
      label: "Tag Name",
      valueType: "string",
      helpText:
        "To reference context tags on SalesTransactionItem within a type."
    }
  ]
};
