/**
 * Einstein Prompt Template step for natural-language quote edits.
 *
 * Setup (Einstein Prompt Builder):
 * 1. Create a Flex template with Developer Name: Quote_Agent_Apply (API name must match QUOTE_AGENT_TEMPLATE_API_NAME).
 * 2. Add three text inputs exactly named: Input:Instruction, Input:Context, Input:Keyword (same pattern as CML_From_Natural_Language).
 * 3. In the template body, include {{Input:Context}} (quote + lines JSON) and {{Input:Instruction}} (framed user request).
 * 4. Instruct the model to respond with ONLY a JSON object:
 *    {"lineUpdates":[{"productName":"...","productCode":"...","quantity":n}], "quoteFields":{"Status":"...","Name":"...","Description":"..."}}
 *    Use only product names/codes from Context.lines. Omit unused keys.
 */
public with sharing class QuoteAgentLlmService {
  public static final String QUOTE_AGENT_TEMPLATE_API_NAME = 'Quote_Agent_Apply';

  private static final String FRAMED_INSTRUCTION =
    'You output ONLY a single JSON object — no markdown fences, no explanation.\n' +
    'Schema: {"lineUpdates":[{"productName":"string (optional)","productCode":"string (optional)","quantity":number}],' +
    '"quoteFields":{"Status":"string (optional)","Name":"string (optional)","Description":"string (optional)"},' +
    '"launchConfigurator":boolean (optional), "uiActions":["launch_configurator"] (optional)}\n' +
    'Rules: Use only productName or productCode values that appear in the QuoteContext JSON lines array. ' +
    'If the request cannot be satisfied with those lines, return {"lineUpdates":[],"quoteFields":{}}.\n' +
    'If the user asks to open, launch, or show the Advanced Configurator or product configuration UI, set "launchConfigurator": true ' +
    'and/or include "launch_configurator" in uiActions.\n' +
    'Quote Status must be a plausible picklist value if you set quoteFields.Status (see current status in context).\n\n' +
    'User request:\n';

  /**
   * Calls Einstein Prompt Template Quote_Agent_Apply. Returns map with:
   * - "json" : extracted JSON string for QuoteAgentService.applyJsonPayload, or null
   * - "error"  : Einstein/template error message, or null on success
   */
  public static Map<String, Object> generateQuoteEditJson(
    String userInstruction,
    String quoteContextJson
  ) {
    Map<String, Object> result = new Map<String, Object>();
    if (String.isBlank(userInstruction)) {
      result.put('error', 'No instruction text.');
      return result;
    }
    String ctx = String.isNotBlank(quoteContextJson) ? quoteContextJson : '{}';
    String instruction = FRAMED_INSTRUCTION + userInstruction.trim();

    Map<String, Object> invokeResult = invokeQuoteAgentTemplate(instruction, ctx);
    if (invokeResult.get('error') != null) {
      result.put('error', (String) invokeResult.get('error'));
      return result;
    }
    ConnectApi.EinsteinPromptTemplateGenerationsRepresentation response = (ConnectApi.EinsteinPromptTemplateGenerationsRepresentation) invokeResult.get(
      'response'
    );
    String raw = getFirstGenerationText(response);
    if (String.isBlank(raw)) {
      result.put('error', 'Einstein returned empty text. Check template Quote_Agent_Apply.');
      return result;
    }
    String extracted = extractJsonObject(raw);
    if (String.isBlank(extracted)) {
      result.put(
        'error',
        'Could not parse JSON from model output. Raw (truncated): ' +
        raw.substring(0, Math.min(200, raw.length()))
      );
      return result;
    }
    result.put('json', extracted);
    return result;
  }

  private static Map<String, Object> invokeQuoteAgentTemplate(
    String instruction,
    String contextJson
  ) {
    Map<String, Object> result = new Map<String, Object>();
    try {
      Map<String, ConnectApi.WrappedValue> inputParams = new Map<String, ConnectApi.WrappedValue>();
      inputParams.put(
        'Input:Instruction',
        wrapValue(String.isNotBlank(instruction) ? instruction : '')
      );
      inputParams.put(
        'Input:Context',
        wrapValue(String.isNotBlank(contextJson) ? contextJson : '{}')
      );
      inputParams.put('Input:Keyword', wrapValue('quote_agent'));

      ConnectApi.EinsteinPromptTemplateGenerationsInput promptInput = new ConnectApi.EinsteinPromptTemplateGenerationsInput();
      promptInput.inputParams = inputParams;
      promptInput.isPreview = false;
      promptInput.additionalConfig = new ConnectApi.EinsteinLlmAdditionalConfigInput();
      promptInput.additionalConfig.numGenerations = 1;
      promptInput.additionalConfig.enablePiiMasking = true;
      promptInput.additionalConfig.applicationName = 'PromptTemplateGenerationsInvocable';

      ConnectApi.EinsteinPromptTemplateGenerationsRepresentation response = ConnectApi.EinsteinLLM.generateMessagesForPromptTemplate(
        QUOTE_AGENT_TEMPLATE_API_NAME,
        promptInput
      );
      result.put('response', response);
    } catch (Exception e) {
      result.put('error', buildFullExceptionMessage(e));
    }
    return result;
  }

  private static String getFirstGenerationText(
    ConnectApi.EinsteinPromptTemplateGenerationsRepresentation response
  ) {
    if (response == null || response.generations == null || response.generations.isEmpty()) {
      return '';
    }
    ConnectApi.EinsteinLLMGenerationItemOutput first = response.generations[0];
    return (first != null && String.isNotBlank(first.text)) ? first.text.trim() : '';
  }

  private static ConnectApi.WrappedValue wrapValue(String val) {
    ConnectApi.WrappedValue w = new ConnectApi.WrappedValue();
    w.value = val;
    return w;
  }

  private static String buildFullExceptionMessage(Exception e) {
    if (e == null) {
      return 'Unknown error (null exception).';
    }
    List<String> parts = new List<String>();
    parts.add('Type: ' + e.getTypeName());
    String msg = e.getMessage();
    parts.add('Message: ' + (String.isNotBlank(msg) ? msg : '(no message)'));
    return 'Quote Agent Einstein step failed. ' + String.join(parts, ' | ');
  }

  /**
   * Strips optional ``` / ```json fences and returns substring from first { to last }.
   */
  private static String extractJsonObject(String raw) {
    if (String.isBlank(raw)) {
      return null;
    }
    String t = raw.trim();
    if (t.toLowerCase().startsWith('```')) {
      Integer firstBrace = t.indexOf('{');
      Integer lastBrace = t.lastIndexOf('}');
      if (firstBrace >= 0 && lastBrace > firstBrace) {
        return t.substring(firstBrace, lastBrace + 1);
      }
    }
    Integer firstBrace = t.indexOf('{');
    Integer lastBrace = t.lastIndexOf('}');
    if (firstBrace >= 0 && lastBrace > firstBrace) {
      return t.substring(firstBrace, lastBrace + 1);
    }
    return null;
  }
}
