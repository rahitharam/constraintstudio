public with sharing class ConstraintStudioController {
  // ==================== Snippet CRUD ====================

  @AuraEnabled(cacheable=true)
  public static List<CMLSnippet__c> getCMLSnippets(
    String recordId,
    String objectApiName,
    String searchTerm,
    String cacheBuster
  ) {
    try {
      return CMLSnippetService.getCMLSnippets(
        recordId,
        objectApiName,
        searchTerm,
        cacheBuster
      );
    } catch (Exception e) {
      throw new AuraHandledException(
        'Error fetching CML Snippets: ' + e.getMessage()
      );
    }
  }

  @AuraEnabled
  public static void deleteCMLSnippet(String snippetId) {
    try {
      CMLSnippetService.deleteCMLSnippet(snippetId);
    } catch (Exception e) {
      throw new AuraHandledException(
        'Error deleting CML Snippet: ' + e.getMessage()
      );
    }
  }

  @AuraEnabled
  public static CMLSnippet__c saveCMLSnippet(
    String snippetId,
    String label,
    String description,
    String cml
  ) {
    try {
      return CMLSnippetService.saveCMLSnippet(
        snippetId,
        label,
        description,
        cml
      );
    } catch (Exception e) {
      throw new AuraHandledException(
        'Error saving CML Snippet: ' + e.getMessage()
      );
    }
  }

  @AuraEnabled
  public static CMLSnippet__c createCMLSnippet(
    String recordId,
    String objectApiName,
    String keyword,
    String label,
    String description
  ) {
    try {
      return CMLSnippetService.createCMLSnippet(
        recordId,
        objectApiName,
        keyword,
        label,
        description
      );
    } catch (Exception e) {
      throw new AuraHandledException(
        'Error creating CML Snippet: ' + e.getMessage()
      );
    }
  }

  @AuraEnabled
  public static CMLSnippet__c getSharedGlobalSnippet() {
    try {
      return CMLSnippetService.getSharedGlobalSnippet();
    } catch (Exception e) {
      throw new AuraHandledException(
        'Error fetching shared global snippet: ' + e.getMessage()
      );
    }
  }

  @AuraEnabled
  public static CMLSnippet__c saveSharedGlobalSnippet(String cml) {
    try {
      return CMLSnippetService.saveSharedGlobalSnippet(cml);
    } catch (Exception e) {
      throw new AuraHandledException(
        'Error saving shared global snippet: ' + e.getMessage()
      );
    }
  }

  @AuraEnabled
  public static CMLSnippet__c getTypeAnnotationSnippet(
    String recordId,
    String objectApiName
  ) {
    try {
      return CMLSnippetService.getTypeAnnotationSnippet(
        recordId,
        objectApiName
      );
    } catch (Exception e) {
      throw new AuraHandledException(
        'Error fetching type annotation snippet: ' + e.getMessage()
      );
    }
  }

  @AuraEnabled
  public static void saveTypeAnnotationSnippet(
    String recordId,
    String objectApiName,
    String annotationCML
  ) {
    try {
      CMLSnippetService.saveTypeAnnotationSnippet(
        recordId,
        objectApiName,
        annotationCML
      );
    } catch (Exception e) {
      throw new AuraHandledException(
        'Error saving type annotation snippet: ' + e.getMessage()
      );
    }
  }

  @AuraEnabled
  public static void saveRelationAnnotationSnippet(
    String recordId,
    String pcgId,
    String childProductId,
    String snippetId,
    String annotationCML
  ) {
    try {
      CMLSnippetService.saveRelationAnnotationSnippet(
        recordId,
        pcgId,
        childProductId,
        snippetId,
        annotationCML
      );
    } catch (Exception e) {
      throw new AuraHandledException(
        'Error saving relation annotation snippet: ' + e.getMessage()
      );
    }
  }

  @AuraEnabled
  public static CMLSnippet__c saveRelationBodyVariable(
    String parentProductId,
    String pcgId,
    String snippetId,
    String varName,
    String expression,
    String annotationCml,
    String objectApiName
  ) {
    try {
      return CMLSnippetService.saveRelationBodyVariable(
        parentProductId,
        pcgId,
        snippetId,
        varName,
        expression,
        annotationCml,
        objectApiName
      );
    } catch (Exception e) {
      throw new AuraHandledException(
        'Error saving relation body variable: ' + e.getMessage()
      );
    }
  }

  // ==================== Variables & Annotations ====================

  @AuraEnabled
  public static CMLSnippet__c saveVariableSnippet(
    String recordId,
    String objectApiName,
    String snippetId,
    String varName,
    String varType,
    String domainValues,
    String defaultValue,
    String annotationCml
  ) {
    try {
      return CMLSnippetService.saveVariableSnippet(
        recordId,
        objectApiName,
        snippetId,
        varName,
        varType,
        domainValues,
        defaultValue,
        annotationCml
      );
    } catch (Exception e) {
      throw new AuraHandledException(
        'Error saving variable: ' + e.getMessage()
      );
    }
  }

  @AuraEnabled(cacheable=true)
  public static List<CMLSnippet__c> getSharedExternVariables(
    String cacheBuster
  ) {
    try {
      return CMLSnippetService.getSharedExternVariables(cacheBuster);
    } catch (Exception e) {
      throw new AuraHandledException(
        'Error fetching extern variables: ' + e.getMessage()
      );
    }
  }

  @AuraEnabled
  public static CMLSnippet__c saveSharedExternVariableSnippet(
    String snippetId,
    String varName,
    String varType,
    String annotationCml
  ) {
    try {
      return CMLSnippetService.saveSharedExternVariableSnippet(
        snippetId,
        varName,
        varType,
        annotationCml
      );
    } catch (Exception e) {
      throw new AuraHandledException(
        'Error saving extern variable: ' + e.getMessage()
      );
    }
  }

  @AuraEnabled(cacheable=true)
  public static List<CMLSnippet__c> getSharedGlobalConstants(
    String cacheBuster
  ) {
    try {
      return CMLSnippetService.getSharedGlobalConstants(cacheBuster);
    } catch (Exception e) {
      throw new AuraHandledException(
        'Error fetching global constants: ' + e.getMessage()
      );
    }
  }

  @AuraEnabled
  public static CMLSnippet__c saveSharedGlobalConstantSnippet(
    String snippetId,
    String constName,
    String constValue
  ) {
    try {
      return CMLSnippetService.saveSharedGlobalConstantSnippet(
        snippetId,
        constName,
        constValue
      );
    } catch (Exception e) {
      throw new AuraHandledException(
        'Error saving global constant: ' + e.getMessage()
      );
    }
  }

  @AuraEnabled
  public static CMLSnippet__c saveAnnotationSnippet(
    String recordId,
    String objectApiName,
    String snippetId,
    String attributeName,
    String annotationCml
  ) {
    try {
      return CMLSnippetService.saveAnnotationSnippet(
        recordId,
        objectApiName,
        snippetId,
        attributeName,
        annotationCml
      );
    } catch (Exception e) {
      throw new AuraHandledException(
        'Error saving annotation: ' + e.getMessage()
      );
    }
  }

  @AuraEnabled
  public static List<CMLSnippet__c> importBundleProducts(String recordId) {
    try {
      return CMLSnippetService.importBundleProducts(recordId);
    } catch (AuraHandledException e) {
      throw e;
    } catch (Exception e) {
      throw new AuraHandledException(
        'Error importing bundle products: ' + e.getMessage()
      );
    }
  }

  @AuraEnabled(cacheable=true)
  public static Map<String, Object> getModelOverview(String cacheBuster) {
    try {
      return CMLSnippetService.getModelOverview(cacheBuster);
    } catch (Exception e) {
      throw new AuraHandledException(
        'Error fetching model overview: ' + e.getMessage()
      );
    }
  }

  // ==================== CML Visualizer ====================

  @AuraEnabled
  public static Map<String, Object> getDeployedCML() {
    try {
      return CMLVisualizerService.getDeployedCML();
    } catch (Exception e) {
      throw new AuraHandledException(
        'Error fetching deployed CML: ' + e.getMessage()
      );
    }
  }

  @AuraEnabled
  public static Map<String, Object> previewCMLModel() {
    try {
      return CMLVisualizerService.previewCMLModel();
    } catch (Exception e) {
      throw new AuraHandledException(
        'Error previewing CML model: ' + e.getMessage()
      );
    }
  }

  // ==================== AI / LLM ====================

  @AuraEnabled
  public static Map<String, Object> generateCMLFromNaturalLanguage(
    String instruction,
    String contextJson,
    String keyword
  ) {
    return CMLLlmService.generateCMLFromNaturalLanguage(
      instruction,
      contextJson,
      keyword
    );
  }

  @AuraEnabled
  public static Map<String, Object> getSuggestionPhrase(
    String contextJson,
    String keyword,
    String suggestionInstruction
  ) {
    return CMLLlmService.getSuggestionPhrase(
      contextJson,
      keyword,
      suggestionInstruction
    );
  }

  @AuraEnabled
  public static Map<String, Object> getConstraintDescription(
    String cml,
    String contextJson,
    String keyword
  ) {
    return CMLLlmService.getConstraintDescription(cml, contextJson, keyword);
  }

  @AuraEnabled
  public static Map<String, Object> getQuickTemplateCml(
    String contextJson,
    String keyword
  ) {
    return CMLLlmService.getQuickTemplateCml(contextJson, keyword);
  }

  // ==================== Product Context & Metadata ====================

  @AuraEnabled(cacheable=true)
  public static Map<String, Object> getProductContext(
    String recordId,
    String objectApiName,
    String cacheBuster
  ) {
    try {
      return CMLProductContextService.getProductContext(
        recordId,
        objectApiName,
        cacheBuster
      );
    } catch (Exception e) {
      throw new AuraHandledException(
        'Error fetching product context: ' + e.getMessage()
      );
    }
  }

  @AuraEnabled(cacheable=true)
  public static List<Map<String, String>> getAttributeDefinitions(
    String recordId,
    String objectApiName
  ) {
    try {
      return CMLProductContextService.getAttributeDefinitions(
        recordId,
        objectApiName
      );
    } catch (Exception e) {
      throw new AuraHandledException(
        'Error fetching attribute definitions: ' + e.getMessage()
      );
    }
  }

  @AuraEnabled(cacheable=true)
  public static List<Map<String, String>> getProductComponentSuggestions(
    String recordId
  ) {
    try {
      return CMLProductContextService.getProductComponentSuggestions(recordId);
    } catch (Exception e) {
      throw new AuraHandledException(
        'Error fetching product component suggestions: ' + e.getMessage()
      );
    }
  }

  @AuraEnabled(cacheable=true)
  public static List<Map<String, String>> getPicklistValues(
    String recordId,
    String objectApiName,
    String attributeName
  ) {
    try {
      return CMLProductContextService.getPicklistValues(
        recordId,
        objectApiName,
        attributeName
      );
    } catch (Exception e) {
      throw new AuraHandledException(
        'Error fetching picklist values: ' + e.getMessage()
      );
    }
  }

  @AuraEnabled(cacheable=true)
  public static Map<String, String> findProductRelatedComponent(
    String productComponentGroupId,
    String product2Id
  ) {
    try {
      return CMLProductContextService.findProductRelatedComponent(
        productComponentGroupId,
        product2Id
      );
    } catch (Exception e) {
      throw new AuraHandledException(
        'Error finding ProductRelatedComponent: ' + e.getMessage()
      );
    }
  }

  @AuraEnabled(cacheable=true)
  public static List<Map<String, String>> getContextualProducts(
    String contextId,
    String contextType
  ) {
    try {
      return CMLProductContextService.getContextualProducts(
        contextId,
        contextType
      );
    } catch (Exception e) {
      throw new AuraHandledException(
        'Error fetching contextual products: ' + e.getMessage()
      );
    }
  }

  @AuraEnabled(cacheable=true)
  public static List<Map<String, String>> getSalesTransactionContextTags(
    String contextDefinitionName
  ) {
    try {
      String definitionName = String.isBlank(contextDefinitionName)
        ? 'PricingTransactionCD'
        : contextDefinitionName;
      List<Map<String, String>> results = new List<Map<String, String>>();
      for (ContextAttribute ca : [
        SELECT Title, ContextNode.Title
        FROM ContextAttribute
        WHERE
          ContextNode.ContextDefinitionVersion.ContextDefinition.DeveloperName = :definitionName
          AND ContextNode.Title = 'SalesTransaction'
        ORDER BY Title
      ]) {
        Map<String, String> item = new Map<String, String>();
        String path = ca.ContextNode.Title + '.' + ca.Title;
        item.put('label', ca.Title);
        item.put('value', path);
        results.add(item);
      }
      return results;
    } catch (Exception e) {
      throw new AuraHandledException(
        'Error fetching context tags: ' + e.getMessage()
      );
    }
  }
}
