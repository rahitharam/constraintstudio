public with sharing class QuoteAgentController {
  @AuraEnabled
  public static QuoteAgentApplyResult applyAgentInstructions(
    Id quoteId,
    String instructions
  ) {
    try {
      return QuoteAgentService.applyInstructions(quoteId, instructions);
    } catch (Exception e) {
      throw new AuraHandledException(
        'Quote agent could not apply instructions: ' + e.getMessage()
      );
    }
  }
}
