import { LightningElement, api, track } from "lwc";

export default class GroupingLogicInput extends LightningElement {
  @api value = "";
  @api expressionCount = 0;
  @api allowArrow = false;

  @track validationError = "";

  get placeholderText() {
    if (this.expressionCount <= 1) return "";
    if (this.allowArrow) {
      if (this.expressionCount === 2) return "e.g. 1 -> 2";
      return `e.g. (1 AND 2) -> ${this.expressionCount}`;
    }
    if (this.expressionCount === 2) return "e.g. 1 AND 2";
    return `e.g. 1 AND 2 OR ${this.expressionCount}`;
  }

  get helperText() {
    if (this.expressionCount <= 1)
      return "Add more expressions to enable grouping logic.";
    if (this.allowArrow) {
      return `Use 1-${this.expressionCount}, AND, OR, -> and parentheses.`;
    }
    return `Use 1-${this.expressionCount}, AND, OR, and parentheses.`;
  }

  get isDisabled() {
    return this.expressionCount <= 1;
  }

  handleChange(event) {
    const newValue = event.target.value || "";
    this.validationError = this._validate(newValue);

    this.dispatchEvent(
      new CustomEvent("groupingchange", {
        detail: { value: newValue }
      })
    );
  }

  _validate(text) {
    if (!text.trim()) return "";

    // Tokenize
    const tokens = text.trim().match(/\d+|AND|OR|->|\(|\)|\S+/gi);
    if (!tokens) return "";

    let parenDepth = 0;

    for (const token of tokens) {
      if (token === "(") {
        parenDepth++;
      } else if (token === ")") {
        parenDepth--;
        if (parenDepth < 0) return "Unbalanced parentheses.";
      } else if (/^\d+$/.test(token)) {
        const num = parseInt(token, 10);
        if (num < 1 || num > this.expressionCount) {
          return `Expression ${num} does not exist (max: ${this.expressionCount}).`;
        }
      } else if (/^(AND|OR)$/i.test(token)) {
        // Valid operator
      } else if (token === "->") {
        if (!this.allowArrow)
          return '"→" (arrow) is not supported for this constraint type. Use AND / OR.';
      } else {
        const ops = this.allowArrow ? "AND, OR, ->" : "AND, OR";
        return `Unknown token: "${token}". Use numbers, ${ops}, and parentheses.`;
      }
    }

    if (parenDepth !== 0) return "Unbalanced parentheses.";

    return "";
  }
}
