# CML Grammar Reference (for AI / Natural Language Generation)

Summary of the Model Language grammar (ANTLR) for generating valid CML from natural language. Use this when building the Einstein Prompt Builder prompt.

## Top-level

- **compilationUnit**: constants, properties, externs, then type declarations.
- **typeDeclaration**: `annotation? 'type' IDENTIFIER (':' type)? typeBody`
- **typeBody**: `'{' (attribute | port | constraint | message | require | exclude | conditionalDefault | ...)* '}'`

## Snippet-relevant constructs

### constraint

- `constraint(conditionalExpression (',' explanation)?) ';'`
- Or: `constraint(conditionalExpression '->' conditionalExpression (',' explanation)?) ';'` — **implies**: when LHS holds, RHS must hold
- Or: `constraint IDENTIFIER = conditionalExpression ';'`

Examples: `constraint Color == "Red";` or `constraint(Color == "Red", "Explanation");` or **implies**: `constraint(Color == "Red" -> Quantity > 0);` or `constraint(laptopgroup.laptop[Laptop] -> accessoriesgroup.mouse[Mouse]);`

### require

- `require '(' constraintDeclaration ',' (instanceVariable '.')? IDENTIFIER '[' type ']' componentBody? ('==' (INTLITERAL|IDENTIFIER))? (',' explanation)? ')' ';'`

Example: `require(Color == "Red", accessoriesgroup.mouse[Mouse] == 1);`

### exclude

- `exclude '(' constraintDeclaration ',' (instanceVariable '.')? IDENTIFIER '[' type ']' (',' explanation)? ')' ';'`

Example: `exclude(Color == "Blue", accessoriesgroup.mouse[Mouse], "Reason");`

### message

- `message '(' (IDENTIFIER | constraintDeclaration) ',' explanation ')' ';'`

Example: `message(Color == "Red", "Select a valid color");`

### rule (action)

- `rule '(' (IDENTIFIER | constraintDeclaration) ',' STRINGLITERAL (',' actionArgument)* ')' ';'`

### setdefault (conditionalDefault)

- `setdefault '(' constraintDeclaration ',' (instanceVariable '.')? IDENTIFIER '[' type ']' componentBody? ('==' (INTLITERAL|IDENTIFIER))? (',' explanation)? ')' ';'`

Example: `setdefault(Color == "Red", accessoriesgroup.mouse[Mouse] == 1);`

## References

- **Port/relation**: `(instanceVariable '.')+` then `IDENTIFIER '[' type ']'` — e.g. `accessoriesgroup.mouse[Mouse]`.
- **Attribute**: IDENTIFIER; in expressions use equality (`==`, `!=`), `in`, `not in`, etc.
- **conditionalExpression**: combines expressions with `and`, `or`, `->`, `<->`, `^`, etc.
- **literalExpression**: string literals in double quotes, numbers, etc.

## For the AI prompt

Instruct the model to output only CML that conforms to these rules, using **only** attribute names, group refs (instanceVariable), relation names, and type names from the provided Context JSON.
