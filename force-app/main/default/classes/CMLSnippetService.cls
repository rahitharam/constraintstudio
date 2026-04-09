public with sharing class CMLSnippetService {
  private static final Pattern EXPRESSION_PATTERN = Pattern.compile(
    '^(parent|sum|min|max|cardinality)\\s*\\(|^this\\.'
  );

  public static List<CMLSnippet__c> getCMLSnippets(
    String recordId,
    String objectApiName,
    String searchTerm,
    String cacheBuster
  ) {
    String query = 'SELECT Id, Name, Label__c, Description__c, CML__c, Type__c FROM CMLSnippet__c WHERE Type__c = \'constraint\'';

    if (objectApiName == 'Product2') {
      query += ' AND ParentProduct2__c = :recordId';
    } else if (objectApiName == 'ProductClassification') {
      query += ' AND ParentProductClassification__c = :recordId';
    }

    String actualSearchTerm = searchTerm;
    if (String.isNotBlank(searchTerm) && searchTerm.contains('|')) {
      actualSearchTerm = searchTerm.substringBefore('|');
    }

    if (String.isNotBlank(actualSearchTerm)) {
      String searchPattern = '%' + actualSearchTerm + '%';
      query += ' AND (Label__c LIKE :searchPattern OR Name LIKE :searchPattern)';
    }

    query += ' ORDER BY Label__c ASC NULLS LAST, Name ASC';

    List<CMLSnippet__c> snippets = Database.query(query);

    for (CMLSnippet__c snippet : snippets) {
      if (String.isNotBlank(snippet.CML__c)) {
        snippet.CML__c = transformProduct2IdsToNames(snippet.CML__c);
      }
    }

    return snippets;
  }

  public static void deleteCMLSnippet(String snippetId) {
    CMLSnippet__c snippet = [
      SELECT Id
      FROM CMLSnippet__c
      WHERE Id = :snippetId
      LIMIT 1
    ];
    delete snippet;
  }

  public static CMLSnippet__c saveCMLSnippet(
    String snippetId,
    String label,
    String description,
    String cml
  ) {
    CMLSnippet__c snippet = [
      SELECT Id, Label__c, Description__c, CML__c
      FROM CMLSnippet__c
      WHERE Id = :snippetId
      LIMIT 1
    ];
    snippet.Label__c = label;
    snippet.Description__c = description;
    snippet.CML__c = cml;
    update snippet;
    return snippet;
  }

  public static CMLSnippet__c createCMLSnippet(
    String recordId,
    String objectApiName,
    String keyword,
    String label,
    String description
  ) {
    CMLSnippet__c snippet = new CMLSnippet__c();

    // Generate proper label: "Undefined Constraint", "Undefined Preference", etc.
    String defaultLabel = 'Undefined ';
    if (keyword == 'constraint')
      defaultLabel += 'Constraint';
    else if (keyword == 'preference')
      defaultLabel += 'Preference';
    else if (keyword == 'rule')
      defaultLabel += 'Rule';
    else if (keyword == 'recommend')
      defaultLabel += 'Recommend Rule';
    else if (keyword == 'require')
      defaultLabel += 'Require Rule';
    else if (keyword == 'exclude')
      defaultLabel += 'Exclude Rule';
    else if (keyword == 'message')
      defaultLabel += 'Message Rule';
    else if (keyword == 'setdefault')
      defaultLabel += 'SetDefault Rule';
    else if (keyword == 'table')
      defaultLabel += 'Table Constraint';
    else
      defaultLabel += keyword;

    snippet.Label__c = String.isBlank(label) ? defaultLabel : label;
    snippet.Description__c = description;
    snippet.Type__c = keyword == 'global' ? 'global' : 'constraint';
    snippet.Object__c = objectApiName;
    // Start all new snippets as inactive by default
    if (keyword == 'recommend') {
      snippet.CML__c = '@(active=false)\nrule(true, "RECOMMEND");';
    } else if (keyword == 'table') {
      snippet.CML__c = '@(active=false)\nconstraint(\n    table(column1, column2,\n        {value1, value2}\n    )\n);';
    } else {
      snippet.CML__c = keyword == 'global'
        ? ''
        : '@(active=false)\n' + keyword + '();';
    }

    if (objectApiName == 'Product2') {
      snippet.ParentProduct2__c = recordId;
    } else if (objectApiName == 'ProductClassification') {
      snippet.ParentProductClassification__c = recordId;
    }

    insert snippet;

    return [
      SELECT Id, Name, Label__c, Description__c, CML__c, Type__c
      FROM CMLSnippet__c
      WHERE Id = :snippet.Id
      LIMIT 1
    ];
  }

  public static CMLSnippet__c getSharedGlobalSnippet() {
    List<CMLSnippet__c> results = [
      SELECT Id, Name, Label__c, CML__c, Type__c
      FROM CMLSnippet__c
      WHERE
        Type__c = 'global'
        AND ParentProduct2__c = NULL
        AND ParentProductClassification__c = NULL
      ORDER BY CreatedDate ASC
      LIMIT 1
    ];
    return results.isEmpty() ? null : results[0];
  }

  public static CMLSnippet__c saveSharedGlobalSnippet(String cml) {
    List<CMLSnippet__c> results = [
      SELECT Id
      FROM CMLSnippet__c
      WHERE
        Type__c = 'global'
        AND ParentProduct2__c = NULL
        AND ParentProductClassification__c = NULL
      ORDER BY CreatedDate ASC
      LIMIT 1
    ];

    CMLSnippet__c snippet;
    if (results.isEmpty()) {
      snippet = new CMLSnippet__c();
      snippet.Type__c = 'global';
      snippet.Label__c = '__SHARED_GLOBAL__';
    } else {
      snippet = results[0];
    }
    snippet.CML__c = cml;
    upsert snippet;
    return snippet;
  }

  public static CMLSnippet__c getTypeAnnotationSnippet(
    String recordId,
    String objectApiName
  ) {
    String query = 'SELECT Id, Name, Label__c, CML__c, Type__c FROM CMLSnippet__c WHERE Type__c = \'annotation\'';
    if (objectApiName == 'Product2') {
      query += ' AND ParentProduct2__c = :recordId';
    } else if (objectApiName == 'ProductClassification') {
      query += ' AND ParentProductClassification__c = :recordId';
    }
    query += ' LIMIT 1';
    List<CMLSnippet__c> results = Database.query(query);
    return results.isEmpty() ? null : results[0];
  }

  public static void saveTypeAnnotationSnippet(
    String recordId,
    String objectApiName,
    String annotationCML
  ) {
    String query = 'SELECT Id FROM CMLSnippet__c WHERE Type__c = \'annotation\'';
    if (objectApiName == 'Product2') {
      query += ' AND ParentProduct2__c = :recordId';
    } else if (objectApiName == 'ProductClassification') {
      query += ' AND ParentProductClassification__c = :recordId';
    }
    query += ' LIMIT 1';
    List<CMLSnippet__c> results = Database.query(query);

    CMLSnippet__c snippet;
    if (results.isEmpty()) {
      snippet = new CMLSnippet__c();
      snippet.Type__c = 'annotation';
      snippet.Label__c = 'Type Annotation';
      snippet.Object__c = objectApiName;
      if (objectApiName == 'Product2') {
        snippet.ParentProduct2__c = recordId;
      } else if (objectApiName == 'ProductClassification') {
        snippet.ParentProductClassification__c = recordId;
      }
    } else {
      snippet = results[0];
    }
    snippet.CML__c = annotationCML;
    upsert snippet;
  }

  public static CMLSnippet__c saveRelationBodyVariable(
    String parentProductId,
    String pcgId,
    String snippetId,
    String varName,
    String expression,
    String annotationCml,
    String objectApiName
  ) {
    String cml = '';
    if (String.isNotBlank(annotationCml)) {
      cml += annotationCml + '\n';
    }
    cml += varName + ' = ' + expression + ';';

    CMLSnippet__c snippet;
    if (String.isNotBlank(snippetId)) {
      snippet = [SELECT Id FROM CMLSnippet__c WHERE Id = :snippetId LIMIT 1];
      snippet.Label__c = varName;
      snippet.CML__c = cml;
      update snippet;
    } else {
      snippet = new CMLSnippet__c();
      snippet.Label__c = varName;
      snippet.CML__c = cml;
      snippet.Type__c = 'rel_variable';
      if (objectApiName == 'ProductClassification') {
        snippet.ParentProductClassification__c = parentProductId;
        snippet.Object__c = 'ProductClassification';
      } else {
        snippet.ParentProduct2__c = parentProductId;
        snippet.Object__c = 'Product2';
      }
      snippet.ParentProductComponentGroup__c = pcgId;
      insert snippet;
    }
    return [
      SELECT Id, Name, Label__c, CML__c, Type__c
      FROM CMLSnippet__c
      WHERE Id = :snippet.Id
      LIMIT 1
    ];
  }

  public static void saveRelationAnnotationSnippet(
    String recordId,
    String pcgId,
    String childProductId,
    String snippetId,
    String annotationCML
  ) {
    CMLSnippet__c snippet;
    if (String.isNotBlank(snippetId)) {
      snippet = [SELECT Id FROM CMLSnippet__c WHERE Id = :snippetId LIMIT 1];
    } else {
      List<CMLSnippet__c> existing = [
        SELECT Id
        FROM CMLSnippet__c
        WHERE
          Type__c = 'relAnnotation'
          AND ParentProduct2__c = :recordId
          AND ParentProductComponentGroup__c = :pcgId
          AND Label__c = :childProductId
        LIMIT 1
      ];
      if (!existing.isEmpty()) {
        snippet = existing[0];
      } else {
        snippet = new CMLSnippet__c(
          Type__c = 'relAnnotation',
          ParentProduct2__c = recordId,
          ParentProductComponentGroup__c = pcgId,
          Label__c = childProductId
        );
      }
    }
    snippet.CML__c = annotationCML;
    upsert snippet;
  }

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
    String cml = '';
    if (String.isNotBlank(annotationCml)) {
      cml += annotationCml + '\n';
    }
    cml += varType + ' ' + varName;
    if (String.isNotBlank(defaultValue)) {
      Boolean isExpression = EXPRESSION_PATTERN.matcher(defaultValue.trim())
        .find();
      Boolean needsQuotes =
        !isExpression && (varType == 'string' || varType == 'date');
      cml += needsQuotes ? ' = "' + defaultValue + '"' : ' = ' + defaultValue;
    } else if (String.isNotBlank(domainValues)) {
      cml += ' = [' + domainValues + ']';
    }
    cml += ';';

    CMLSnippet__c snippet;
    if (String.isNotBlank(snippetId)) {
      snippet = [SELECT Id FROM CMLSnippet__c WHERE Id = :snippetId LIMIT 1];
      snippet.Label__c = varName;
      snippet.CML__c = cml;
      update snippet;
    } else {
      snippet = new CMLSnippet__c();
      snippet.Label__c = varName;
      snippet.CML__c = cml;
      snippet.Type__c = 'variable';
      snippet.Object__c = objectApiName;
      if (objectApiName == 'Product2') {
        snippet.ParentProduct2__c = recordId;
      } else if (objectApiName == 'ProductClassification') {
        snippet.ParentProductClassification__c = recordId;
      }
      insert snippet;
    }
    return [
      SELECT Id, Name, Label__c, CML__c, Type__c
      FROM CMLSnippet__c
      WHERE Id = :snippet.Id
      LIMIT 1
    ];
  }

  public static List<CMLSnippet__c> getSharedExternVariables(
    String cacheBuster
  ) {
    return [
      SELECT Id, Name, Label__c, CML__c, Type__c
      FROM CMLSnippet__c
      WHERE
        Type__c = 'extern_variable'
        AND ParentProduct2__c = NULL
        AND ParentProductClassification__c = NULL
      ORDER BY Label__c ASC
    ];
  }

  public static CMLSnippet__c saveSharedExternVariableSnippet(
    String snippetId,
    String varName,
    String varType,
    String annotationCml
  ) {
    String cml = '';
    if (String.isNotBlank(annotationCml)) {
      cml += annotationCml + '\n';
    }
    cml += 'extern ' + varType + ' ' + varName + ';';

    CMLSnippet__c snippet;
    if (String.isNotBlank(snippetId)) {
      snippet = [SELECT Id FROM CMLSnippet__c WHERE Id = :snippetId LIMIT 1];
      snippet.Label__c = varName;
      snippet.CML__c = cml;
      update snippet;
    } else {
      snippet = new CMLSnippet__c();
      snippet.Label__c = varName;
      snippet.CML__c = cml;
      snippet.Type__c = 'extern_variable';
      insert snippet;
    }
    return [
      SELECT Id, Name, Label__c, CML__c, Type__c
      FROM CMLSnippet__c
      WHERE Id = :snippet.Id
      LIMIT 1
    ];
  }

  public static List<CMLSnippet__c> getSharedGlobalConstants(
    String cacheBuster
  ) {
    return [
      SELECT Id, Name, Label__c, CML__c, Type__c
      FROM CMLSnippet__c
      WHERE
        Type__c = 'global_constant'
        AND ParentProduct2__c = NULL
        AND ParentProductClassification__c = NULL
      ORDER BY Label__c ASC
    ];
  }

  public static CMLSnippet__c saveSharedGlobalConstantSnippet(
    String snippetId,
    String constName,
    String constValue
  ) {
    CMLSnippet__c snippet;
    if (String.isNotBlank(snippetId)) {
      snippet = [SELECT Id FROM CMLSnippet__c WHERE Id = :snippetId LIMIT 1];
      snippet.Label__c = constName;
      snippet.CML__c = constValue;
      update snippet;
    } else {
      snippet = new CMLSnippet__c();
      snippet.Label__c = constName;
      snippet.CML__c = constValue;
      snippet.Type__c = 'global_constant';
      insert snippet;
    }
    return [
      SELECT Id, Name, Label__c, CML__c, Type__c
      FROM CMLSnippet__c
      WHERE Id = :snippet.Id
      LIMIT 1
    ];
  }

  public static CMLSnippet__c saveAnnotationSnippet(
    String recordId,
    String objectApiName,
    String snippetId,
    String attributeName,
    String annotationCml
  ) {
    CMLSnippet__c snippet;
    if (String.isNotBlank(snippetId)) {
      snippet = [SELECT Id FROM CMLSnippet__c WHERE Id = :snippetId LIMIT 1];
      snippet.Label__c = attributeName;
      snippet.CML__c = annotationCml;
      snippet.Object__c = objectApiName;
      snippet.ParentProduct2__c = null;
      snippet.ParentProductClassification__c = null;
      if (objectApiName == 'Product2') {
        snippet.ParentProduct2__c = recordId;
      } else if (objectApiName == 'ProductClassification') {
        snippet.ParentProductClassification__c = recordId;
      }
      update snippet;
    } else {
      snippet = new CMLSnippet__c();
      snippet.Label__c = attributeName;
      snippet.CML__c = annotationCml;
      snippet.Type__c = 'annotation';
      snippet.Object__c = objectApiName;
      if (objectApiName == 'Product2') {
        snippet.ParentProduct2__c = recordId;
      } else if (objectApiName == 'ProductClassification') {
        snippet.ParentProductClassification__c = recordId;
      }
      insert snippet;
    }
    return [
      SELECT Id, Name, Label__c, CML__c, Type__c
      FROM CMLSnippet__c
      WHERE Id = :snippet.Id
      LIMIT 1
    ];
  }

  public static List<CMLSnippet__c> importBundleProducts(String recordId) {
    List<ProductComponentGroup> pcgList = [
      SELECT Id, Name, MinBundleComponents, MaxBundleComponents
      FROM ProductComponentGroup
      WHERE ParentProductId = :recordId
      ORDER BY Name ASC
    ];

    if (pcgList.isEmpty()) {
      throw new AuraHandledException(
        'No ProductComponentGroups found for this product bundle.'
      );
    }

    Set<Id> pcgIds = new Set<Id>();
    for (ProductComponentGroup pcg : pcgList) {
      pcgIds.add(pcg.Id);
    }

    List<ProductRelatedComponent> prcList = [
      SELECT
        Id,
        ProductComponentGroupId,
        ProductComponentGroup.Name,
        ChildProductId,
        ChildProduct.Name,
        ChildProduct.BasedOnId,
        MinQuantity,
        MaxQuantity
      FROM ProductRelatedComponent
      WHERE ProductComponentGroupId IN :pcgIds AND IsDefaultComponent = TRUE
      ORDER BY ProductComponentGroup.Name, ChildProduct.Name
    ];

    Map<Id, List<ProductRelatedComponent>> prcByPcg = new Map<Id, List<ProductRelatedComponent>>();
    for (ProductRelatedComponent prc : prcList) {
      if (!prcByPcg.containsKey(prc.ProductComponentGroupId)) {
        prcByPcg.put(
          prc.ProductComponentGroupId,
          new List<ProductRelatedComponent>()
        );
      }
      prcByPcg.get(prc.ProductComponentGroupId).add(prc);
    }

    List<CMLSnippet__c> existingSnippets = [
      SELECT Id, Label__c
      FROM CMLSnippet__c
      WHERE ParentProduct2__c = :recordId AND Type__c = 'constraint'
    ];
    Set<String> existingLabels = new Set<String>();
    for (CMLSnippet__c s : existingSnippets) {
      if (s.Label__c != null)
        existingLabels.add(s.Label__c);
    }

    List<CMLSnippet__c> newSnippets = new List<CMLSnippet__c>();

    for (ProductComponentGroup pcg : pcgList) {
      List<ProductRelatedComponent> prcs = prcByPcg.get(pcg.Id);
      if (prcs == null || prcs.isEmpty())
        continue;

      String groupCleanName = CMLNameUtils.sanitizeCmlName(pcg.Name);

      if (existingLabels.contains(groupCleanName))
        continue;

      String cml = '// Group: ' + pcg.Name;
      if (pcg.MinBundleComponents != null || pcg.MaxBundleComponents != null) {
        cml +=
          ' [' +
          (pcg.MinBundleComponents != null ? pcg.MinBundleComponents : 0) +
          '..' +
          (pcg.MaxBundleComponents != null
            ? String.valueOf(pcg.MaxBundleComponents)
            : '*') +
          ']';
      }
      cml += '\n';

      for (ProductRelatedComponent prc : prcs) {
        String productCleanName = CMLNameUtils.sanitizeCmlName(
          prc.ChildProduct.Name
        );
        cml +=
          'constraint(' +
          groupCleanName +
          '[' +
          productCleanName +
          ']);\n';
      }

      CMLSnippet__c snippet = new CMLSnippet__c();
      snippet.Label__c = groupCleanName;
      snippet.CML__c = cml;
      snippet.Type__c = 'constraint';
      snippet.Object__c = 'Product2';
      snippet.ParentProduct2__c = recordId;
      newSnippets.add(snippet);
    }

    if (!newSnippets.isEmpty()) {
      insert newSnippets;
    }

    return [
      SELECT Id, Name, Label__c, Description__c, CML__c, Type__c
      FROM CMLSnippet__c
      WHERE ParentProduct2__c = :recordId AND Type__c = 'constraint'
      ORDER BY Label__c ASC NULLS LAST, Name ASC
    ];
  }

  /**
   * Transforms Product2 IDs and ProductRelatedComponent IDs in CML back to names for display.
   */
  private static String transformProduct2IdsToNames(String cml) {
    String result = cml;

    Pattern pcgPattern = Pattern.compile(
      'REL_ProductComponentGroup_([a-zA-Z0-9]{15,18})\\[Product2_([a-zA-Z0-9]{15,18})\\]'
    );
    Matcher pcgMatcher = pcgPattern.matcher(cml);

    Set<Id> pcgIds = new Set<Id>();
    Set<Id> product2IdsInPcg = new Set<Id>();
    while (pcgMatcher.find()) {
      try {
        pcgIds.add(pcgMatcher.group(1));
        product2IdsInPcg.add(pcgMatcher.group(2));
      } catch (Exception e) {
        // Invalid ID, skip
      }
    }

    if (!pcgIds.isEmpty()) {
      Map<Id, String> pcgNameMap = new Map<Id, String>();
      for (ProductComponentGroup pcg : [
        SELECT Id, Name
        FROM ProductComponentGroup
        WHERE Id IN :pcgIds
      ]) {
        pcgNameMap.put(pcg.Id, CMLNameUtils.sanitizeCmlName(pcg.Name));
      }

      Map<Id, String> product2NameMap = new Map<Id, String>();
      for (Product2 p : [
        SELECT Id, Name
        FROM Product2
        WHERE Id IN :product2IdsInPcg
      ]) {
        product2NameMap.put(p.Id, CMLNameUtils.sanitizeCmlName(p.Name));
      }

      pcgMatcher.reset();
      while (pcgMatcher.find()) {
        String pcgId = pcgMatcher.group(1);
        String product2Id = pcgMatcher.group(2);
        if (
          pcgNameMap.containsKey(pcgId) &&
          product2NameMap.containsKey(product2Id)
        ) {
          String replacement =
            pcgNameMap.get(pcgId) +
            '[' +
            product2NameMap.get(product2Id) +
            ']';
          String pattern =
            'REL_ProductComponentGroup_' +
            pcgId +
            '\\[Product2_' +
            product2Id +
            '\\]';
          result = result.replaceAll(pattern, replacement);
        }
      }
    }

    Pattern prcPattern = Pattern.compile(
      'REL_ProductRelatedComponent_([a-zA-Z0-9]{15,18})\\[Product2_([a-zA-Z0-9]{15,18})\\]'
    );
    Matcher prcMatcher = prcPattern.matcher(result);

    Set<Id> prcIds = new Set<Id>();
    while (prcMatcher.find()) {
      try {
        prcIds.add(prcMatcher.group(1));
      } catch (Exception e) {
        // Invalid ID, skip
      }
    }

    if (!prcIds.isEmpty()) {
      Map<Id, Map<String, String>> prcDataMap = new Map<Id, Map<String, String>>();
      for (ProductRelatedComponent prc : [
        SELECT Id, ProductComponentGroup.Name, ChildProduct.Name
        FROM ProductRelatedComponent
        WHERE Id IN :prcIds
      ]) {
        prcDataMap.put(
          prc.Id,
          new Map<String, String>{
            'groupName' => CMLNameUtils.sanitizeCmlName(
              prc.ProductComponentGroup.Name
            ),
            'productName' => CMLNameUtils.sanitizeCmlName(prc.ChildProduct.Name)
          }
        );
      }

      prcMatcher.reset();
      while (prcMatcher.find()) {
        String prcId = prcMatcher.group(1);
        String product2Id = prcMatcher.group(2);
        if (prcDataMap.containsKey(prcId)) {
          Map<String, String> data = prcDataMap.get(prcId);
          String replacement =
            data.get('groupName') +
            '[' +
            data.get('productName') +
            ']';
          String pattern =
            'REL_ProductRelatedComponent_' +
            prcId +
            '\\[Product2_' +
            product2Id +
            '\\]';
          result = result.replaceAll(pattern, replacement);
        }
      }
    }

    Pattern product2Pattern = Pattern.compile('Product2_([a-zA-Z0-9]{15,18})');
    Matcher product2Matcher = product2Pattern.matcher(result);

    Set<Id> product2Ids = new Set<Id>();
    while (product2Matcher.find()) {
      try {
        product2Ids.add(product2Matcher.group(1));
      } catch (Exception e) {
        // Invalid ID, skip
      }
    }

    if (!product2Ids.isEmpty()) {
      Map<Id, String> idToNameMap = new Map<Id, String>();
      for (Product2 p : [
        SELECT Id, Name
        FROM Product2
        WHERE Id IN :product2Ids
      ]) {
        idToNameMap.put(p.Id, CMLNameUtils.sanitizeCmlName(p.Name));
      }

      for (Id productId : idToNameMap.keySet()) {
        result = result.replaceAll(
          'Product2_' + productId,
          idToNameMap.get(productId)
        );
      }
    }

    return result;
  }

  public static Map<String, Object> getModelOverview(String cacheBuster) {
    List<CMLSnippet__c> allSnippets = [
      SELECT
        Id,
        Label__c,
        Type__c,
        CML__c,
        ParentProduct2__c,
        ParentProduct2__r.Name,
        ParentProductClassification__c,
        ParentProductClassification__r.Name
      FROM CMLSnippet__c
      ORDER BY Type__c, Label__c
      LIMIT 5000
    ];

    Map<Id, List<Map<String, Object>>> snippetsByProduct = new Map<Id, List<Map<String, Object>>>();
    Map<Id, List<Map<String, Object>>> snippetsByClassification = new Map<Id, List<Map<String, Object>>>();
    List<Map<String, Object>> globalItems = new List<Map<String, Object>>();
    Map<Id, String> productNameMap = new Map<Id, String>();
    Map<Id, String> classificationNameMap = new Map<Id, String>();

    for (CMLSnippet__c s : allSnippets) {
      Boolean isActive = true;
      if (String.isNotBlank(s.CML__c) && s.CML__c.contains('active=false')) {
        isActive = false;
      }
      Map<String, Object> info = new Map<String, Object>{
        'id' => s.Id,
        'label' => String.isNotBlank(s.Label__c) ? s.Label__c : '(unnamed)',
        'type' => s.Type__c,
        'isActive' => isActive
      };
      if (s.ParentProduct2__c != null) {
        productNameMap.put(s.ParentProduct2__c, s.ParentProduct2__r.Name);
        if (!snippetsByProduct.containsKey(s.ParentProduct2__c)) {
          snippetsByProduct.put(
            s.ParentProduct2__c,
            new List<Map<String, Object>>()
          );
        }
        snippetsByProduct.get(s.ParentProduct2__c).add(info);
      } else if (s.ParentProductClassification__c != null) {
        classificationNameMap.put(
          s.ParentProductClassification__c,
          s.ParentProductClassification__r.Name
        );
        if (
          !snippetsByClassification.containsKey(
            s.ParentProductClassification__c
          )
        ) {
          snippetsByClassification.put(
            s.ParentProductClassification__c,
            new List<Map<String, Object>>()
          );
        }
        snippetsByClassification.get(s.ParentProductClassification__c)
          .add(info);
      } else {
        globalItems.add(info);
      }
    }

    Set<Id> snippetProductIds = new Set<Id>(snippetsByProduct.keySet());
    Set<Id> bundleProductIds = new Set<Id>();
    Map<Id, Id> childToParent = new Map<Id, Id>();

    if (!snippetProductIds.isEmpty()) {
      for (ProductComponentGroup pcg : [
        SELECT ParentProductId
        FROM ProductComponentGroup
        WHERE ParentProductId IN :snippetProductIds
      ]) {
        bundleProductIds.add(pcg.ParentProductId);
      }

      for (ProductRelatedComponent prc : [
        SELECT
          ChildProductId,
          ProductComponentGroup.ParentProductId,
          ProductComponentGroup.ParentProduct.Name
        FROM ProductRelatedComponent
        WHERE ChildProductId IN :snippetProductIds
      ]) {
        Id childId = prc.ChildProductId;
        Id parentId = prc.ProductComponentGroup.ParentProductId;
        if (childId == parentId) {
          continue;
        }
        if (
          snippetProductIds.contains(parentId) &&
          !childToParent.containsKey(childId)
        ) {
          childToParent.put(childId, parentId);
          bundleProductIds.add(parentId);
        }
      }
    }

    Map<Id, List<String>> productAttrs = new Map<Id, List<String>>();
    if (!snippetProductIds.isEmpty()) {
      for (ProductAttributeDefinition pad : [
        SELECT Product2Id, AttributeDefinition.DeveloperName
        FROM ProductAttributeDefinition
        WHERE
          Product2Id IN :snippetProductIds
          AND AttributeDefinition.IsActive = TRUE
        ORDER BY AttributeDefinition.DeveloperName
      ]) {
        if (!productAttrs.containsKey(pad.Product2Id)) {
          productAttrs.put(pad.Product2Id, new List<String>());
        }
        productAttrs.get(pad.Product2Id)
          .add(pad.AttributeDefinition.DeveloperName);
      }
    }

    Set<Id> allProductIds = new Set<Id>(snippetProductIds);

    List<Map<String, Object>> productNodes = new List<Map<String, Object>>();
    for (Id pid : allProductIds) {
      productNodes.add(
        new Map<String, Object>{
          'id' => pid,
          'name' => productNameMap.get(pid),
          'isBundle' => bundleProductIds.contains(pid),
          'parentProductId' => childToParent.get(pid),
          'snippets' => snippetsByProduct.containsKey(pid)
            ? snippetsByProduct.get(pid)
            : new List<Map<String, Object>>(),
          'attributes' => productAttrs.containsKey(pid)
            ? productAttrs.get(pid)
            : new List<String>()
        }
      );
    }

    List<Map<String, Object>> classificationNodes = new List<Map<String, Object>>();
    for (Id cid : snippetsByClassification.keySet()) {
      classificationNodes.add(
        new Map<String, Object>{
          'id' => cid,
          'name' => classificationNameMap.get(cid),
          'snippets' => snippetsByClassification.get(cid)
        }
      );
    }

    return new Map<String, Object>{
      'products' => productNodes,
      'classifications' => classificationNodes,
      'globals' => globalItems,
      'totalSnippetCount' => allSnippets.size()
    };
  }
}
