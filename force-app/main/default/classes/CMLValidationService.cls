public with sharing class CMLValidationService {
  private static final Integer MAX_HIERARCHY_DEPTH = 5;

  public class ValidationResult {
    @AuraEnabled
    public Boolean isValid;
    @AuraEnabled
    public List<ValidationIssue> errors;
    @AuraEnabled
    public List<ValidationIssue> warnings;

    public ValidationResult() {
      this.isValid = true;
      this.errors = new List<ValidationIssue>();
      this.warnings = new List<ValidationIssue>();
    }

    public void addError(
      String snippetId,
      String snippetLabel,
      String snippetType,
      String message
    ) {
      this.isValid = false;
      this.errors.add(
        new ValidationIssue(snippetId, snippetLabel, snippetType, message)
      );
    }

    public void addWarning(
      String snippetId,
      String snippetLabel,
      String snippetType,
      String message
    ) {
      this.warnings.add(
        new ValidationIssue(snippetId, snippetLabel, snippetType, message)
      );
    }
  }

  public class ValidationIssue {
    @AuraEnabled
    public String snippetId;
    @AuraEnabled
    public String snippetLabel;
    @AuraEnabled
    public String snippetType;
    @AuraEnabled
    public String message;

    public ValidationIssue(
      String snippetId,
      String snippetLabel,
      String snippetType,
      String message
    ) {
      this.snippetId = snippetId;
      this.snippetLabel = snippetLabel;
      this.snippetType = snippetType;
      this.message = message;
    }
  }

  public static ValidationResult validateModel() {
    ValidationResult result = new ValidationResult();

    List<CMLSnippet__c> allSnippets = [
      SELECT
        Id,
        Label__c,
        CML__c,
        Type__c,
        Object__c,
        ParentProduct2__c,
        ParentProduct2__r.Name,
        ParentProductClassification__c,
        ParentProductClassification__r.Name,
        ParentProductComponentGroup__c,
        ParentProductComponentGroup__r.Name,
        ParentProductAttributeDefinition__c,
        ParentProductAttributeDefinition__r.AttributeDefinition.DeveloperName
      FROM CMLSnippet__c
    ];

    if (allSnippets.isEmpty()) {
      return result;
    }

    Set<Id> validProductIds = collectBundleProductIds();

    Set<Id> validPcgIds = new Set<Id>();
    for (ProductComponentGroup pcg : [
      SELECT Id
      FROM ProductComponentGroup
      WHERE ParentProductId IN :validProductIds
    ]) {
      validPcgIds.add(pcg.Id);
    }

    Set<Id> validClassificationIds = new Set<Id>();
    for (Product2 p : [
      SELECT BasedOnId
      FROM Product2
      WHERE Id IN :validProductIds AND BasedOnId != NULL
    ]) {
      validClassificationIds.add(p.BasedOnId);
    }

    Set<Id> validAttrDefIds = new Set<Id>();
    for (ProductAttributeDefinition pad : [
      SELECT Id
      FROM ProductAttributeDefinition
      WHERE Product2Id IN :validProductIds
    ]) {
      validAttrDefIds.add(pad.Id);
    }

    Set<String> parentedTypes = new Set<String>{
      'constraint',
      'annotation',
      'variable'
    };

    Integer inactiveCount = 0;

    for (CMLSnippet__c snippet : allSnippets) {
      String sid = snippet.Id;
      String label = String.isNotBlank(snippet.Label__c)
        ? snippet.Label__c
        : '(unnamed)';
      String sType = snippet.Type__c;

      // Check 1: Null parent for types that require one
      if (
        parentedTypes.contains(sType) &&
        snippet.ParentProduct2__c == null &&
        snippet.ParentProductClassification__c == null
      ) {
        result.addError(
          sid,
          label,
          sType,
          'Parent record has been deleted. This snippet will be skipped during generation.'
        );
        continue;
      }

      // Check 2: Product not in bundle hierarchy
      if (
        snippet.ParentProduct2__c != null &&
        !validProductIds.contains(snippet.ParentProduct2__c)
      ) {
        String productName = snippet.ParentProduct2__r.Name != null
          ? snippet.ParentProduct2__r.Name
          : String.valueOf(snippet.ParentProduct2__c);
        result.addError(
          sid,
          label,
          sType,
          'Product \'' +
            productName +
            '\' is not part of any bundle hierarchy. This snippet will be skipped during generation.'
        );
      }

      // Check 3: Orphaned PCG reference
      if (sType == 'rel_variable' || sType == 'relAnnotation') {
        if (snippet.ParentProductComponentGroup__c == null) {
          result.addError(
            sid,
            label,
            sType,
            'Missing Product Component Group reference.'
          );
        } else if (
          !validPcgIds.contains(snippet.ParentProductComponentGroup__c)
        ) {
          result.addError(
            sid,
            label,
            sType,
            'Product Component Group has been removed. This relation variable will be skipped.'
          );
        }
      }

      // Check 4: Orphaned classification
      if (
        snippet.ParentProductClassification__c != null &&
        !validClassificationIds.contains(
          snippet.ParentProductClassification__c
        )
      ) {
        result.addWarning(
          sid,
          label,
          sType,
          'Classification is not associated with any product in the bundle.'
        );
      }

      // Check 5: Empty CML for constraint snippets
      if (sType == 'constraint' && String.isBlank(snippet.CML__c)) {
        result.addWarning(sid, label, sType, 'Snippet has no CML content.');
      }

      // Check 6: Count inactive snippets
      if (
        String.isNotBlank(snippet.CML__c) &&
        snippet.CML__c.contains('active=false')
      ) {
        inactiveCount++;
      }
    }

    if (inactiveCount > 0) {
      result.addWarning(
        null,
        null,
        null,
        inactiveCount +
          ' snippets are inactive and will be included but disabled.'
      );
    }

    return result;
  }

  private static Set<Id> collectBundleProductIds() {
    Set<Id> allProductIds = new Set<Id>();

    Map<Id, Set<Id>> parentToPcgIds = new Map<Id, Set<Id>>();
    for (ProductComponentGroup pcg : [
      SELECT Id, ParentProductId
      FROM ProductComponentGroup
    ]) {
      allProductIds.add(pcg.ParentProductId);
      if (!parentToPcgIds.containsKey(pcg.ParentProductId)) {
        parentToPcgIds.put(pcg.ParentProductId, new Set<Id>());
      }
      parentToPcgIds.get(pcg.ParentProductId).add(pcg.Id);
    }

    Set<Id> currentLevelIds = new Set<Id>(allProductIds);

    for (Integer depth = 0; depth < MAX_HIERARCHY_DEPTH; depth++) {
      if (currentLevelIds.isEmpty()) {
        break;
      }

      Set<Id> pcgIdsForLevel = new Set<Id>();
      for (Id parentId : currentLevelIds) {
        if (parentToPcgIds.containsKey(parentId)) {
          pcgIdsForLevel.addAll(parentToPcgIds.get(parentId));
        }
      }

      if (pcgIdsForLevel.isEmpty()) {
        break;
      }

      Set<Id> nextLevelIds = new Set<Id>();
      for (ProductRelatedComponent prc : [
        SELECT ChildProductId, ProductComponentGroupId
        FROM ProductRelatedComponent
        WHERE ProductComponentGroupId IN :pcgIdsForLevel
      ]) {
        if (!allProductIds.contains(prc.ChildProductId)) {
          nextLevelIds.add(prc.ChildProductId);
          allProductIds.add(prc.ChildProductId);
        }
      }

      // Fetch PCGs for newly discovered child products (they may be bundles too)
      if (!nextLevelIds.isEmpty()) {
        for (ProductComponentGroup pcg : [
          SELECT Id, ParentProductId
          FROM ProductComponentGroup
          WHERE ParentProductId IN :nextLevelIds
        ]) {
          if (!parentToPcgIds.containsKey(pcg.ParentProductId)) {
            parentToPcgIds.put(pcg.ParentProductId, new Set<Id>());
          }
          parentToPcgIds.get(pcg.ParentProductId).add(pcg.Id);
        }
      }

      currentLevelIds = nextLevelIds;
    }

    return allProductIds;
  }
}
