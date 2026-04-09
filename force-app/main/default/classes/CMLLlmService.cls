public with sharing class CMLLlmService {

    /** Prompt Template API name in Setup > Prompt Builder (Flex). Inputs: Instruction, Context, Keyword. The prompt is a generic pass-through; all task-specific rules are built here and sent as the Instruction. */
    private static final String CML_PROMPT_TEMPLATE_API_NAME = 'CML_From_Natural_Language';

    /** System instruction prepended to the user's natural language text when generating CML. */
    private static final String GENERATE_CML_INSTRUCTION =
        'Turn the following description into exactly ONE valid CML statement starting with the keyword given in Context/Keyword.\n\n' +
        'Context structure:\n' +
        '- rootAttributes: attributes on the root product/type, referenced directly as AttributeName\n' +
        '- components: child products, each with a full CML path like groupref.relation[TypeName], cardinality, and their own attributes referenced as groupref.relation[TypeName].AttributeName\n' +
        '- variables: user-defined variables, referenced by name\n' +
        '- allAttributeRefs: every valid attribute reference path in this product\n' +
        '- allComponentPaths: every valid component path with cardinality for require/exclude\n' +
        '- syntaxGuide: concrete ready-to-use examples built from this product\u2019s actual names\n\n' +
        'Rules:\n' +
        '1. Output ONLY a CML statement beginning with the keyword in Context/Keyword.\n' +
        '2. Use ONLY names from allAttributeRefs and allComponentPaths. Never invent names or values.\n' +
        '3. Use domain values from rootAttributes[].domain or components[].attributes[].domain — do not invent values.\n' +
        '4. For component attributes: use the full path from allAttributeRefs (e.g. groupref.relation[TypeName].AttrName).\n' +
        '5. If unsure about a name, output: Unable to understand: "[name]" is not available. Available: [list from allAttributeRefs].\n\n' +
        'Valid syntax by keyword:\n' +
        '- constraint: constraint(expression); | constraint(expression, "explanation"); | constraint(whenExpr -> thenExpr);\n' +
        '- preference: preference(expression); | preference(expression, "explanation"); — SOFT constraint: same syntax as constraint but best-effort. The engine tries to satisfy it but will not block configuration if it cannot. E.g. preference(Color == "Red"); or preference(Size == "Large", "Prefer large size");\n' +
        '- require:    require(condition, componentPath == N);  — use allComponentPaths for componentPath\n' +
        '- exclude:    exclude(condition, componentPath);       — use allComponentPaths for componentPath\n' +
        '- message:    message(condition, "Message text");\n' +
        '- setdefault: setdefault(condition, componentPath == N);\n' +
        '- rule:       rule(condition, "ActionName");\n' +
        '- table:      constraint(table(col1, col2, {v1, v2}, {v3, v4}));  — lookup table of allowed combinations\n' +
        '- untable:    constraint(untable(col1, col2, {v1, v2}));          — forbidden combinations\n\n' +
        'Use syntaxGuide examples as the canonical reference for how to write CML for this product.\n\n' +
        'Output ONLY the single CML line ending with semicolon. No backticks, no explanation.\n\n' +
        'Description: ';

    /** System instruction for generating a quick-start CML template. */
    private static final String QUICK_TEMPLATE_INSTRUCTION =
        'Output exactly one valid CML statement as a starter template for the keyword given in Context/Keyword.\n' +
        'Use the syntaxGuide examples in Context as your primary reference — they are built from the actual product names.\n' +
        'Use ONLY attribute names from allAttributeRefs and component paths from allComponentPaths.\n\n' +
        'Valid syntax by keyword:\n' +
        '- constraint: constraint(expression); | constraint(expression, "explanation"); | constraint(whenExpr -> thenExpr);\n' +
        '- preference: preference(expression); | preference(expression, "explanation"); — SOFT constraint: same syntax as constraint but best-effort. E.g. preference(Color == "Red"); or preference(Size == "Large", "Prefer large size");\n' +
        '- require:    require(condition, componentPath == N);\n' +
        '- exclude:    exclude(condition, componentPath);\n' +
        '- message:    message(condition, "Message text");\n' +
        '- setdefault: setdefault(condition, componentPath == N);\n' +
        '- rule:       rule(condition, "ActionName");\n' +
        '- table:      constraint(table(col1, col2, {v1, v2}, {v3, v4}));  — lookup table of allowed combinations\n' +
        '- untable:    constraint(untable(col1, col2, {v1, v2}));          — forbidden combinations\n\n' +
        'Output only the CML statement, no markdown, no explanation.';

    /** System instruction for generating a short label and description from a CML statement.
     *  Use buildDescriptionInstruction(keyword) instead of this constant directly. */
    private static final String CONSTRAINT_DESCRIPTION_INSTRUCTION_TEMPLATE =
        'Output two lines only — no labels, no prefixes, no markdown.\n' +
        'Line 1: a SHORT name of AT MOST 3 words for this {TYPE} rule. Pick the single most important identifier from the CML — the key attribute name, product/component name, or field — and combine it with 1-2 words that capture the condition or value (e.g. "Color Red", "Laptop Required", "kW Limit", "Size Large"). Do NOT pad with generic words like "Rule", "Check", "Setting", or "{TYPE_TITLE}" unless no better word fits. Do NOT use the word "constraint" unless the rule type IS constraint.\n' +
        'Line 2: one sentence describing what the {TYPE} rule enforces, using plain English names from Context (rootAttributes, components) not raw CML paths. Do NOT use the word "constraint" unless the rule type IS constraint.\n' +
        'Do NOT start either line with words like "Constraint Name:", "Description:", "Label:", "Name:", or "Line".\n' +
        'When a component path like accessoriesgroup.mouse[Mouse] appears in the CML, use the TypeName (Mouse) in your output, not the full path.\n\n' +
        'CML: ';

    private static String buildDescriptionInstruction(String keyword) {
        String kw = String.isNotBlank(keyword) ? keyword.toLowerCase() : 'constraint';
        Map<String, String> titles = new Map<String, String>{
            'constraint' => 'Constraint',
            'preference' => 'Preference',
            'require'    => 'Require',
            'exclude'    => 'Exclude',
            'message'    => 'Message',
            'setdefault' => 'Setdefault',
            'rule'       => 'Rule'
        };
        String title = titles.containsKey(kw) ? titles.get(kw) : kw.capitalize();
        return CONSTRAINT_DESCRIPTION_INSTRUCTION_TEMPLATE
            .replace('{TYPE}', kw)
            .replace('{TYPE_TITLE}', title);
    }

    /** Invokes the prompt template with the given inputs. Returns Map with "response" (GenerationsRepresentation) or "error" (String). */
    private static Map<String, Object> invokePromptTemplate(String instruction, String contextJson, String keyword) {
        Map<String, Object> result = new Map<String, Object>();
        System.debug('[CMLLlmService] invokePromptTemplate — keyword: ' + keyword);
        System.debug('[CMLLlmService] Instruction: ' + instruction);
        System.debug('[CMLLlmService] Context: ' + contextJson);
        try {
            Map<String, ConnectApi.WrappedValue> inputParams = new Map<String, ConnectApi.WrappedValue>();
            inputParams.put('Input:Instruction', wrapValue(String.isNotBlank(instruction) ? instruction : ''));
            inputParams.put('Input:Context', wrapValue(String.isNotBlank(contextJson) ? contextJson : '{}'));
            inputParams.put('Input:Keyword', wrapValue(String.isNotBlank(keyword) ? keyword : 'constraint'));

            ConnectApi.EinsteinPromptTemplateGenerationsInput promptInput = new ConnectApi.EinsteinPromptTemplateGenerationsInput();
            promptInput.inputParams = inputParams;
            promptInput.isPreview = false;
            promptInput.additionalConfig = new ConnectApi.EinsteinLlmAdditionalConfigInput();
            promptInput.additionalConfig.numGenerations = 1;
            promptInput.additionalConfig.enablePiiMasking = true;
            promptInput.additionalConfig.applicationName = 'PromptTemplateGenerationsInvocable';

            ConnectApi.EinsteinPromptTemplateGenerationsRepresentation response =
                ConnectApi.EinsteinLLM.generateMessagesForPromptTemplate(CML_PROMPT_TEMPLATE_API_NAME, promptInput);
            result.put('response', response);
        } catch (Exception e) {
            result.put('error', buildFullExceptionMessage(e));
        }
        return result;
    }

    /** Returns the first generation text from the prompt response, or empty string. */
    private static String getFirstGenerationText(ConnectApi.EinsteinPromptTemplateGenerationsRepresentation response) {
        if (response == null || response.generations == null || response.generations.isEmpty()) {
            return '';
        }
        ConnectApi.EinsteinLLMGenerationItemOutput first = response.generations[0];
        return (first != null && String.isNotBlank(first.text)) ? first.text.trim() : '';
    }

    /**
     * Generates CML from natural language. Instruction is prefixed with CML syntax rules before invoking the prompt.
     * See docs/CML_EINSTEIN_PROMPT_SETUP.md and CML_GRAMMAR_REFERENCE.md.
     */
    public static Map<String, Object> generateCMLFromNaturalLanguage(String instruction, String contextJson, String keyword) {
        Map<String, Object> result = new Map<String, Object>();
        try {
            if (String.isBlank(instruction)) {
                result.put('error', 'Please enter a description of the constraint or rule.');
                return result;
            }
            String fullInstruction = GENERATE_CML_INSTRUCTION + instruction;
            Map<String, Object> invokeResult = invokePromptTemplate(fullInstruction, contextJson, keyword);
            if (invokeResult.get('error') != null) {
                result.put('error', invokeResult.get('error'));
                return result;
            }
            ConnectApi.EinsteinPromptTemplateGenerationsRepresentation response =
                (ConnectApi.EinsteinPromptTemplateGenerationsRepresentation) invokeResult.get('response');
            String generatedCml = extractGeneratedCml(response);
            if (String.isNotBlank(generatedCml)) {
                generatedCml = generatedCml.trim();
                if (isLlmErrorMessage(generatedCml)) {
                    result.put('error', generatedCml);
                    return result;
                }
                if (!looksLikeCmlSyntax(generatedCml)) {
                    result.put('error', 'The model returned a description instead of CML. Please try Generate again, or use a Quick template.');
                    return result;
                }
                if (String.isNotBlank(contextJson)) {
                    Map<String, Object> validation = validateGeneratedCmlAgainstContext(generatedCml, contextJson);
                    if (!Boolean.valueOf(validation.get('valid'))) {
                        result.put('error', 'Generated CML does not match product structure: ' + String.join((List<String>) validation.get('errors'), ' '));
                        return result;
                    }
                }
                result.put('cml', generatedCml);
            } else {
                result.put('error', 'No CML was generated. Check your prompt template or try a different instruction.');
            }
        } catch (Exception e) {
            result.put('error', buildFullExceptionMessage(e));
        }
        return result;
    }

    /** AI-generated suggestion phrase for the description field. suggestionInstruction is the fully-built per-keyword instruction from the LWC JS. Returns Map with "text" and "error". */
    public static Map<String, Object> getSuggestionPhrase(String contextJson, String keyword, String suggestionInstruction) {
        Map<String, Object> result = new Map<String, Object>();
        String instruction = String.isNotBlank(suggestionInstruction) ? suggestionInstruction : '';
        Map<String, Object> invokeResult = invokePromptTemplate(instruction, contextJson, keyword);
        if (invokeResult.get('error') != null) {
            result.put('error', invokeResult.get('error'));
            return result;
        }
        ConnectApi.EinsteinPromptTemplateGenerationsRepresentation response =
            (ConnectApi.EinsteinPromptTemplateGenerationsRepresentation) invokeResult.get('response');
        result.put('text', getFirstGenerationText(response));
        return result;
    }

    /** AI-generated short description from CML. Returns Map with "text" and "error".
     *  contextJson (optional) — the rich product context from buildContextJsonForAI(), used to resolve
     *  component paths and attribute names to human-friendly labels in the output.
     *  keyword (optional) — the CML rule type (constraint, preference, require, etc.) for type-aware naming. */
    public static Map<String, Object> getConstraintDescription(String cml, String contextJson, String keyword) {
        Map<String, Object> result = new Map<String, Object>();
        if (String.isBlank(cml)) {
            result.put('error', 'No CML to describe.');
            return result;
        }
        String ctx = String.isNotBlank(contextJson) ? contextJson : '{}';
        String fullInstruction = buildDescriptionInstruction(keyword) + cml.trim();
        Map<String, Object> invokeResult = invokePromptTemplate(fullInstruction, ctx, keyword);
        if (invokeResult.get('error') != null) {
            result.put('error', invokeResult.get('error'));
            return result;
        }
        ConnectApi.EinsteinPromptTemplateGenerationsRepresentation response =
            (ConnectApi.EinsteinPromptTemplateGenerationsRepresentation) invokeResult.get('response');
        result.put('text', getFirstGenerationText(response));
        return result;
    }

    /** AI-generated quick template CML. Returns Map with "text" (CML) and "error". */
    public static Map<String, Object> getQuickTemplateCml(String contextJson, String keyword) {
        Map<String, Object> result = new Map<String, Object>();
        Map<String, Object> invokeResult = invokePromptTemplate(QUICK_TEMPLATE_INSTRUCTION, contextJson, keyword);
        if (invokeResult.get('error') != null) {
            result.put('error', invokeResult.get('error'));
            return result;
        }
        ConnectApi.EinsteinPromptTemplateGenerationsRepresentation response =
            (ConnectApi.EinsteinPromptTemplateGenerationsRepresentation) invokeResult.get('response');
        String cml = getFirstGenerationText(response);
        if (String.isNotBlank(cml) && String.isNotBlank(contextJson)) {
            Map<String, Object> validation = validateGeneratedCmlAgainstContext(cml, contextJson);
            if (!Boolean.valueOf(validation.get('valid'))) {
                result.put('error', 'AI template does not match product: ' + String.join((List<String>) validation.get('errors'), ' '));
                return result;
            }
        }
        result.put('text', cml);
        return result;
    }

    /** Builds full exception details for LLM/prompt errors: type, message, stack trace, cause. */
    private static String buildFullExceptionMessage(Exception e) {
        if (e == null) {
            return 'Unknown error (null exception).';
        }
        List<String> parts = new List<String>();
        parts.add('Type: ' + e.getTypeName());
        String msg = e.getMessage();
        parts.add('Message: ' + (String.isNotBlank(msg) ? msg : '(no message)'));
        String stack = e.getStackTraceString();
        if (String.isNotBlank(stack)) {
            parts.add('Stack: ' + stack);
        }
        Exception cause = e.getCause();
        if (cause != null) {
            parts.add('Cause: ' + buildFullExceptionMessage(cause));
        }
        return 'Einstein Prompt failed. ' + String.join(parts, ' | ');
    }

    private static ConnectApi.WrappedValue wrapValue(String val) {
        ConnectApi.WrappedValue w = new ConnectApi.WrappedValue();
        w.value = val;
        return w;
    }

    /** Returns true if the text looks like CML (keyword followed by opening paren), not a natural-language sentence. */
    private static Boolean looksLikeCmlSyntax(String text) {
        if (String.isBlank(text)) {
            return false;
        }
        String t = text.trim();
        if (t.length() < 10) {
            return false;
        }
        Pattern p = Pattern.compile('^(?i)(constraint|preference|require|exclude|message|setdefault|rule)\\s*\\(');
        Matcher m = p.matcher(t);
        return m.find();
    }

    /** Returns true if the LLM returned an error message instead of CML (e.g. "Unable to understand: attribute ..."). */
    private static Boolean isLlmErrorMessage(String text) {
        if (String.isBlank(text)) {
            return false;
        }
        String t = text.trim().toLowerCase();
        if (t.startsWith('unable to understand') || t.startsWith('cannot ') || t.startsWith('error:') || t.contains('is not in this product')) {
            return true;
        }
        String firstWord = t.contains(' ') ? t.substring(0, t.indexOf(' ')) : t;
        List<String> cmlKeywords = new List<String>{ 'constraint', 'preference', 'require', 'exclude', 'message', 'setdefault', 'rule' };
        for (String kw : cmlKeywords) {
            if (firstWord == kw) {
                return false;
            }
        }
        if (t.length() > 2 && firstWord.length() > 0 && !t.startsWith('constraint') && !t.startsWith('preference') && !t.startsWith('require') && !t.startsWith('exclude') && !t.startsWith('message') && !t.startsWith('setdefault') && !t.startsWith('rule')) {
            return true;
        }
        return false;
    }

    /**
     * Extracts generated CML from the prompt template response.
     * Strips markdown code fences and any leading prose (e.g. "Here is the CML:") so that
     * we pass only CML to takeFirstCmlStatement. Single-constraint: at most one statement.
     */
    private static String extractGeneratedCml(ConnectApi.EinsteinPromptTemplateGenerationsRepresentation response) {
        if (response == null || response.generations == null || response.generations.isEmpty()) {
            return '';
        }
        ConnectApi.EinsteinLLMGenerationItemOutput first = response.generations[0];
        if (first == null) {
            return '';
        }
        String text = first.text;
        if (String.isBlank(text)) {
            return '';
        }
        text = text.replaceAll('(?s)^\\s*```\\w*\\s*\\n?', '').replaceAll('(?s)\\n?\\s*```\\s*$', '');
        text = text.trim();
        String cmlPart = stripLeadingProseToCml(text);
        String singleStatement = takeFirstCmlStatement(cmlPart);
        return singleStatement != null ? singleStatement : cmlPart;
    }

    /** If text does not start with a CML keyword, finds the first CML statement start and returns from there. */
    private static String stripLeadingProseToCml(String text) {
        if (String.isBlank(text) || looksLikeCmlSyntax(text)) {
            return text;
        }
        Pattern p = Pattern.compile('(?i)(constraint|preference|require|exclude|message|setdefault|rule)\\s*\\(');
        Matcher m = p.matcher(text);
        if (m.find()) {
            return text.substring(m.start()).trim();
        }
        return text;
    }

    /**
     * Returns the first complete CML statement from the generated text.
     * Handles: single line ending in ; or first rule/block until closing };
     */
    private static String takeFirstCmlStatement(String cml) {
        if (String.isBlank(cml)) {
            return null;
        }
        String trimmed = cml.trim();
        if (trimmed.toLowerCase().startsWith('rule ')) {
            Integer depth = 0;
            Integer i = trimmed.indexOf('{');
            if (i >= 0) {
                depth = 1;
                Integer start = i + 1;
                for (i = start; i < trimmed.length() && depth > 0; i++) {
                    String ch = i < trimmed.length() ? trimmed.substring(i, i + 1) : '';
                    if (ch == '{') {
                        depth++;
                    } else if (ch == '}') {
                        depth--;
                    }
                }
                if (depth == 0) {
                    return trimmed.substring(0, i).trim();
                }
            }
        }
        Integer semicolon = indexOfUnquotedSemicolon(trimmed);
        if (semicolon >= 0) {
            return trimmed.substring(0, semicolon + 1).trim();
        }
        return trimmed;
    }

    private static Integer indexOfUnquotedSemicolon(String s) {
        Boolean inDouble = false;
        for (Integer i = 0; i < s.length(); i++) {
            String ch = i < s.length() ? s.substring(i, i + 1) : '';
            String prev = (i > 0 && i - 1 < s.length()) ? s.substring(i - 1, i) : '';
            if (ch == '"' && (i == 0 || prev != '\\')) {
                inDouble = !inDouble;
            } else if (!inDouble && ch == ';') {
                return i;
            }
        }
        return -1;
    }

    /**
     * Validates generated CML against product context (attributes and bundle nodes).
     * Returns Map with 'valid' (Boolean) and 'errors' (List<String>).
     * Supports both the rich context format (rootAttributes, components, allAttributeRefs)
     * and the legacy fallback format (attributes, bundleNodes).
     */
    private static Map<String, Object> validateGeneratedCmlAgainstContext(String cml, String contextJson) {
        Map<String, Object> result = new Map<String, Object>();
        result.put('valid', true);
        List<String> errors = new List<String>();
        try {
            Map<String, Object> root = (Map<String, Object>) JSON.deserializeUntyped(contextJson);
            Set<String> allowedAttrNames = new Set<String>();
            Set<String> allowedComponentRefs = new Set<String>();

            // --- Attribute names ---
            // Rich context: rootAttributes[].name
            List<Object> rootAttrs = root.get('rootAttributes') instanceof List<Object>
                ? (List<Object>) root.get('rootAttributes')
                : (root.get('attributes') instanceof List<Object> ? (List<Object>) root.get('attributes') : null);
            if (rootAttrs != null) {
                for (Object o : rootAttrs) {
                    if (o instanceof Map<String, Object>) {
                        Object n = ((Map<String, Object>) o).get('name');
                        if (n != null) allowedAttrNames.add(String.valueOf(n).trim());
                    }
                }
            }
            // Rich context: allAttributeRefs is a flat String list of every valid attr path
            // Add each full ref AND its leaf name (e.g. "group.rel[T].Color" → also add "Color")
            if (root.get('allAttributeRefs') instanceof List<Object>) {
                for (Object o : (List<Object>) root.get('allAttributeRefs')) {
                    String ref = String.valueOf(o).trim();
                    allowedAttrNames.add(ref);
                    Integer lastDot = ref.lastIndexOf('.');
                    if (lastDot >= 0 && lastDot + 1 < ref.length()) {
                        allowedAttrNames.add(ref.substring(lastDot + 1));
                    }
                }
            }

            // --- Component refs ---
            // Rich context: components[].path  (e.g. "groupRef.rel[TypeName]")
            if (root.get('components') instanceof List<Object>) {
                for (Object o : (List<Object>) root.get('components')) {
                    if (o instanceof Map<String, Object>) {
                        Object p = ((Map<String, Object>) o).get('path');
                        if (p != null) allowedComponentRefs.add(String.valueOf(p).trim());
                    }
                }
            }
            // Legacy fallback: bundleNodes[].groupRef / .relationName / .typeName
            if (root.get('bundleNodes') instanceof List<Object>) {
                for (Object o : (List<Object>) root.get('bundleNodes')) {
                    if (o instanceof Map<String, Object>) {
                        Map<String, Object> node = (Map<String, Object>) o;
                        String gr = node.get('groupRef') != null ? String.valueOf(node.get('groupRef')).trim() : '';
                        String rel = node.get('relationName') != null ? String.valueOf(node.get('relationName')).trim() : '';
                        String typ = node.get('typeName') != null ? String.valueOf(node.get('typeName')).trim() : '';
                        if (String.isNotBlank(rel)) {
                            if (String.isNotBlank(gr)) {
                                allowedComponentRefs.add(gr + '.' + rel + (String.isNotBlank(typ) ? '[' + typ + ']' : ''));
                            }
                            allowedComponentRefs.add(rel + (String.isNotBlank(typ) ? '[' + typ + ']' : ''));
                        }
                    }
                }
            }

            // If we couldn't build any allowed sets, skip validation entirely
            // (avoids false failures when context is minimal or in an unexpected format)
            if (allowedAttrNames.isEmpty() && allowedComponentRefs.isEmpty()) {
                return result;
            }

            Set<String> cmlKeywords = new Set<String>{
                'constraint', 'preference', 'require', 'exclude', 'message', 'setdefault', 'rule', 'and', 'or', 'xor', 'not', 'in', 'true', 'false'
            };

            List<String> attrRefsInCml = extractAttributeRefsFromCml(cml);
            for (String attr : attrRefsInCml) {
                if (cmlKeywords.contains(attr.toLowerCase())) {
                    continue;
                }
                if (!allowedAttrNames.contains(attr)) {
                    errors.add('Attribute \'' + attr + '\' is not in product context.');
                }
            }

            List<String> componentRefsInCml = extractComponentRefsFromCml(cml);
            for (String ref : componentRefsInCml) {
                Boolean found = false;
                for (String allowed : allowedComponentRefs) {
                    if (allowed.equalsIgnoreCase(ref) || ref.equalsIgnoreCase(allowed)
                            || (allowed.contains('[') && ref.contains('[') && ref.equalsIgnoreCase(allowed))) {
                        found = true;
                        break;
                    }
                    String allowedNorm = allowed.replace('[', '.').replace(']', '');
                    String refNorm = ref.replace('[', '.').replace(']', '');
                    if (refNorm.equalsIgnoreCase(allowedNorm)) {
                        found = true;
                        break;
                    }
                }
                if (!found) {
                    errors.add('Component ref \'' + ref + '\' is not in bundle structure.');
                }
            }

            if (!errors.isEmpty()) {
                result.put('valid', false);
                result.put('errors', errors);
            }
        } catch (Exception e) {
            result.put('valid', false);
            result.put('errors', new List<String>{ 'Validation failed: ' + e.getMessage() });
        }
        return result;
    }

    /** Extracts attribute-like identifiers from CML (names that appear before ==, !=, in, not in). */
    private static List<String> extractAttributeRefsFromCml(String cml) {
        List<String> refs = new List<String>();
        if (String.isBlank(cml)) {
            return refs;
        }
        // Strip quoted string literals first to avoid matching identifiers inside message/explanation strings
        String stripped = cml.replaceAll('"[^"]*"', '""').replaceAll('\'[^\']*\'', '\'\'');
        Pattern p = Pattern.compile('(?:^|[\\s,(])([A-Za-z_][A-Za-z0-9_]*)\\s*(?:==|!=|\\s+in\\s+|\\s+not\\s+in\\s+)');
        Matcher m = p.matcher(stripped);
        Set<String> seen = new Set<String>();
        while (m.find()) {
            String id = m.group(1);
            if (!seen.contains(id)) {
                seen.add(id);
                refs.add(id);
            }
        }
        return refs;
    }

    /** Extracts component refs from CML: groupRef.relationName[TypeName] or relationName[TypeName]. */
    private static List<String> extractComponentRefsFromCml(String cml) {
        List<String> refs = new List<String>();
        if (String.isBlank(cml)) {
            return refs;
        }
        Pattern p = Pattern.compile('([A-Za-z0-9_.]+)\\[([A-Za-z0-9_]+)\\]');
        Matcher m = p.matcher(cml);
        Set<String> seen = new Set<String>();
        while (m.find()) {
            String full = m.group(0);
            if (!seen.contains(full)) {
                seen.add(full);
                refs.add(full);
            }
        }
        return refs;
    }
}
